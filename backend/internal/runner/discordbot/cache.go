package discordbot

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"net/http"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

const (
	maxImageEdgePx          = 1600
	resizeThresholdBytes    = 400 * 1024  // 400 KB
	maxRawFallbackImageSize = 1536 * 1024 // 1.5 MB jika format tidak bisa didecode (mis. WebP)
	imageJPEGQuality        = 82
)

type cacheEntry[V any] struct {
	val       V
	expiresAt time.Time
	storedAt  time.Time
}

// boundedTTLCache menggabungkan TTL cache terbatas dengan singleflight agar
// banyak worker serentak tidak memicu permintaan duplikat ke sumber eksternal.
type boundedTTLCache[V any] struct {
	mu          sync.Mutex
	entries     map[string]cacheEntry[V]
	ttl         time.Duration
	maxEntries  int
	loadTimeout time.Duration
	sf          singleflight.Group
	now         func() time.Time
}

func newBoundedTTLCache[V any](ttl time.Duration, maxEntries int, loadTimeout time.Duration, now func() time.Time) *boundedTTLCache[V] {
	if maxEntries <= 0 {
		maxEntries = 64
	}
	if loadTimeout <= 0 {
		loadTimeout = 8 * time.Second
	}
	if now == nil {
		now = time.Now
	}
	return &boundedTTLCache[V]{
		entries:     make(map[string]cacheEntry[V], maxEntries),
		ttl:         ttl,
		maxEntries:  maxEntries,
		loadTimeout: loadTimeout,
		now:         now,
	}
}

// GetOrLoad mengembalikan nilai dari cache bila masih segar, atau memuatnya sekali
// lintas goroutine via singleflight dengan context independen agar cancel satu caller
// tidak membatalkan fetch yang sedang ditunggu worker lain.
func (c *boundedTTLCache[V]) GetOrLoad(
	ctx context.Context,
	key string,
	loader func(context.Context) (V, error),
) (V, bool, error) {
	var zero V
	now := c.now()

	c.mu.Lock()
	if item, ok := c.entries[key]; ok && now.Before(item.expiresAt) {
		c.mu.Unlock()
		return item.val, true, nil
	}
	c.mu.Unlock()

	ch := c.sf.DoChan(key, func() (any, error) {
		loadCtx, cancel := context.WithTimeout(context.Background(), c.loadTimeout)
		defer cancel()

		val, err := loader(loadCtx)
		if err != nil {
			return zero, err
		}
		c.store(key, val)
		return val, nil
	})

	select {
	case <-ctx.Done():
		return zero, false, ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return zero, false, res.Err
		}
		val, _ := res.Val.(V)
		return val, res.Shared, nil
	}
}

func (c *boundedTTLCache[V]) store(key string, val V) {
	now := c.now()
	c.mu.Lock()
	defer c.mu.Unlock()

	if len(c.entries) >= c.maxEntries {
		var oldestKey string
		var oldestTime time.Time
		for k, e := range c.entries {
			if !now.Before(e.expiresAt) {
				delete(c.entries, k)
				continue
			}
			if oldestKey == "" || e.storedAt.Before(oldestTime) {
				oldestKey = k
				oldestTime = e.storedAt
			}
		}
		if len(c.entries) >= c.maxEntries && oldestKey != "" {
			delete(c.entries, oldestKey)
		}
	}

	c.entries[key] = cacheEntry[V]{
		val:       val,
		expiresAt: now.Add(c.ttl),
		storedAt:  now,
	}
}

type preparedImage struct {
	DataURI    string
	MimeType   string
	OrigBytes  int
	FinalBytes int
	Resized    bool
}

// prepareDiscordImage memvalidasi MIME gambar dan mengecilkan resolusi/ukuran
// gambar besar ke <=1600px JPEG agar hemat RAM di container runner (GOMEMLIMIT 135MiB).
func prepareDiscordImage(raw []byte) (preparedImage, error) {
	if len(raw) == 0 {
		return preparedImage{}, errors.New("gambar kosong")
	}
	mimeType := http.DetectContentType(raw)
	if !strings.HasPrefix(mimeType, "image/") {
		return preparedImage{}, fmt.Errorf("konten bukan gambar (%s)", mimeType)
	}

	src, _, decErr := image.Decode(bytes.NewReader(raw))
	if decErr != nil {
		// Format yang tidak punya decoder stdlib (mis. WebP): izinkan bila ukurannya masih aman.
		if len(raw) > maxRawFallbackImageSize {
			return preparedImage{}, fmt.Errorf("gambar %s terlalu besar (%d KB) untuk diproses", mimeType, len(raw)/1024)
		}
		return preparedImage{
			DataURI:    fmt.Sprintf("data:%s;base64,%s", mimeType, base64.StdEncoding.EncodeToString(raw)),
			MimeType:   mimeType,
			OrigBytes:  len(raw),
			FinalBytes: len(raw),
			Resized:    false,
		}, nil
	}

	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	needsResize := len(raw) > resizeThresholdBytes || w > maxImageEdgePx || h > maxImageEdgePx
	if !needsResize {
		return preparedImage{
			DataURI:    fmt.Sprintf("data:%s;base64,%s", mimeType, base64.StdEncoding.EncodeToString(raw)),
			MimeType:   mimeType,
			OrigBytes:  len(raw),
			FinalBytes: len(raw),
			Resized:    false,
		}, nil
	}

	targetW, targetH := fitImageDimensions(w, h, maxImageEdgePx)
	dst := src
	if targetW != w || targetH != h {
		dst = scaleImageBilinear(src, targetW, targetH)
	}

	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: imageJPEGQuality}); err != nil {
		return preparedImage{}, fmt.Errorf("encode gambar JPEG: %w", err)
	}
	encoded := buf.Bytes()
	return preparedImage{
		DataURI:    "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(encoded),
		MimeType:   "image/jpeg",
		OrigBytes:  len(raw),
		FinalBytes: len(encoded),
		Resized:    true,
	}, nil
}

func fitImageDimensions(w, h, maxEdge int) (int, int) {
	if w <= 0 || h <= 0 || maxEdge <= 0 {
		return w, h
	}
	if w <= maxEdge && h <= maxEdge {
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

// scaleImageBilinear melakukan downscale proporsional dengan interpolasi bilinear
// menggunakan stdlib murni agar teks harga pada chart TradingView tetap terbaca jelas.
func scaleImageBilinear(src image.Image, dstW, dstH int) *image.RGBA {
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
