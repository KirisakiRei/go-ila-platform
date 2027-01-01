package assistant

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"net/http"
	"strings"
)

const (
	// MaxVisionImages membatasi jumlah lampiran gambar per pesan chat.
	MaxVisionImages = 2
	// MaxVisionImageBytes membatasi ukuran biner mentah per gambar (5 MB).
	MaxVisionImageBytes = 5 * 1024 * 1024
	// MaxVisionRequestBodyBytes batas aman HTTP body JSON untuk 2 gambar base64 + teks.
	MaxVisionRequestBodyBytes = 15 * 1024 * 1024

	visionMaxEdgePx          = 1600
	visionResizeThreshold    = 450 * 1024
	visionJPEGQuality        = 82
	visionMaxFallbackRawSize = 2 * 1024 * 1024
)

// PrepareVisionImages memvalidasi data URI base64 (maks 2 gambar, maks 5 MB tiap gambar,
// magic-byte wajib PNG/JPEG/WebP) serta mengecilkan gambar PNG/JPEG beresolusi besar
// agar hemat memori dan cepat diproses model vision.
func PrepareVisionImages(inputs []ImagePart) ([]ImagePart, error) {
	if len(inputs) == 0 {
		return nil, nil
	}
	if len(inputs) > MaxVisionImages {
		return nil, fmt.Errorf("maksimal %d gambar per pesan", MaxVisionImages)
	}

	out := make([]ImagePart, 0, len(inputs))
	for i, part := range inputs {
		raw, err := decodeImageDataURI(part.DataURI)
		if err != nil {
			return nil, fmt.Errorf("gambar ke-%d tidak valid: %w", i+1, err)
		}
		if len(raw) == 0 {
			return nil, fmt.Errorf("gambar ke-%d kosong", i+1)
		}
		if len(raw) > MaxVisionImageBytes {
			return nil, fmt.Errorf("ukuran gambar ke-%d melebihi batas 5 MB", i+1)
		}

		detected := http.DetectContentType(raw)
		if !isAllowedVisionMIME(detected) {
			return nil, fmt.Errorf("format gambar ke-%d tidak didukung (hanya PNG, JPEG, atau WebP)", i+1)
		}

		prepared, err := optimizeVisionImage(raw, detected)
		if err != nil {
			return nil, fmt.Errorf("gambar ke-%d gagal diproses: %w", i+1, err)
		}
		out = append(out, prepared)
	}
	return out, nil
}

func decodeImageDataURI(dataURI string) ([]byte, error) {
	trimmed := strings.TrimSpace(dataURI)
	if trimmed == "" {
		return nil, errors.New("data gambar kosong")
	}
	comma := strings.IndexByte(trimmed, ',')
	if comma < 0 {
		return nil, errors.New("format data URI tidak valid")
	}
	header := strings.ToLower(trimmed[:comma])
	if !strings.HasPrefix(header, "data:image/") || !strings.Contains(header, ";base64") {
		return nil, errors.New("hanya data URI image base64 yang diizinkan")
	}
	b64 := strings.TrimSpace(trimmed[comma+1:])
	// Cek cepat batas panjang base64 sebelum alokasi decode (5 MB -> ~6.99 MB base64).
	if len(b64) > (MaxVisionImageBytes*4/3)+16 {
		return nil, errors.New("ukuran gambar melebihi batas 5 MB")
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return nil, errors.New("isi base64 tidak valid")
	}
	return raw, nil
}

func isAllowedVisionMIME(mime string) bool {
	switch mime {
	case "image/png", "image/jpeg", "image/webp":
		return true
	default:
		return false
	}
}

func optimizeVisionImage(raw []byte, detectedMIME string) (ImagePart, error) {
	src, _, decErr := image.Decode(bytes.NewReader(raw))
	if decErr != nil {
		// Stdlib image tidak memiliki decoder WebP; validasi panjang agar tetap aman.
		if detectedMIME == "image/webp" && len(raw) <= visionMaxFallbackRawSize {
			return ImagePart{
				DataURI:  "data:image/webp;base64," + base64.StdEncoding.EncodeToString(raw),
				MimeType: "image/webp",
			}, nil
		}
		if detectedMIME == "image/webp" {
			return ImagePart{}, errors.New("ukuran WebP melebihi 2 MB; gunakan PNG/JPEG atau perkecil gambar")
		}
		return ImagePart{}, errors.New("berkas gambar rusak atau tidak dapat dibaca")
	}

	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if len(raw) <= visionResizeThreshold && w <= visionMaxEdgePx && h <= visionMaxEdgePx {
		return ImagePart{
			DataURI:  fmt.Sprintf("data:%s;base64,%s", detectedMIME, base64.StdEncoding.EncodeToString(raw)),
			MimeType: detectedMIME,
		}, nil
	}

	targetW, targetH := fitVisionDimensions(w, h, visionMaxEdgePx)
	dst := src
	if targetW != w || targetH != h {
		dst = scaleVisionBilinear(src, targetW, targetH)
	}

	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: visionJPEGQuality}); err != nil {
		return ImagePart{}, err
	}
	encoded := buf.Bytes()
	return ImagePart{
		DataURI:  "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(encoded),
		MimeType: "image/jpeg",
	}, nil
}

func fitVisionDimensions(w, h, maxEdge int) (int, int) {
	if w <= 0 || h <= 0 || maxEdge <= 0 || (w <= maxEdge && h <= maxEdge) {
		return w, h
	}
	if w >= h {
		nh := int(float64(h) * float64(maxEdge) / float64(w))
		if nh < 1 {
			nh = 1
		}
		return maxEdge, nh
	}
	nw := int(float64(w) * float64(maxEdge) / float64(h))
	if nw < 1 {
		nw = 1
	}
	return nw, maxEdge
}

func scaleVisionBilinear(src image.Image, dstW, dstH int) *image.RGBA {
	sb := src.Bounds()
	srcW, srcH := sb.Dx(), sb.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	if srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0 {
		return dst
	}
	xRatio := float64(srcW) / float64(dstW)
	yRatio := float64(srcH) / float64(dstH)
	for y := 0; y < dstH; y++ {
		sy := (float64(y)+0.5)*yRatio - 0.5
		if sy < 0 {
			sy = 0
		}
		y0 := int(sy)
		y1 := y0 + 1
		if y1 >= srcH {
			y1 = srcH - 1
		}
		wy := sy - float64(y0)
		wy0 := 1 - wy
		for x := 0; x < dstW; x++ {
			sx := (float64(x)+0.5)*xRatio - 0.5
			if sx < 0 {
				sx = 0
			}
			x0 := int(sx)
			x1 := x0 + 1
			if x1 >= srcW {
				x1 = srcW - 1
			}
			wx := sx - float64(x0)
			wx0 := 1 - wx

			r00, g00, b00, _ := src.At(sb.Min.X+x0, sb.Min.Y+y0).RGBA()
			r10, g10, b10, _ := src.At(sb.Min.X+x1, sb.Min.Y+y0).RGBA()
			r01, g01, b01, _ := src.At(sb.Min.X+x0, sb.Min.Y+y1).RGBA()
			r11, g11, b11, _ := src.At(sb.Min.X+x1, sb.Min.Y+y1).RGBA()

			w00 := wx0 * wy0
			w10 := wx * wy0
			w01 := wx0 * wy
			w11 := wx * wy

			r := uint8((w00*float64(r00) + w10*float64(r10) + w01*float64(r01) + w11*float64(r11)) / 257.0)
			g := uint8((w00*float64(g00) + w10*float64(g10) + w01*float64(g01) + w11*float64(g11)) / 257.0)
			bl := uint8((w00*float64(b00) + w10*float64(b10) + w01*float64(b01) + w11*float64(b11)) / 257.0)
			dst.SetRGBA(x, y, color.RGBA{R: r, G: g, B: bl, A: 255})
		}
	}
	return dst
}
