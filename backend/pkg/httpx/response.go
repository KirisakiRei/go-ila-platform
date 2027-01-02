package httpx

import (
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"ila/backend/pkg/apperror"
)

// Response adalah bentuk tunggal semua balasan API.
type Response struct {
	Success bool   `json:"success"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
	Meta    any    `json:"meta,omitempty"`
	Error   string `json:"error,omitempty"`
	Details any    `json:"details,omitempty"`
}

// OK mengirim balasan sukses 200.
func OK(c *gin.Context, message string, data any) {
	c.JSON(http.StatusOK, Response{Success: true, Message: message, Data: data})
}

// OKWithMeta mengirim balasan sukses 200 beserta metadata (dipakai untuk pagination).
func OKWithMeta(c *gin.Context, message string, data, meta any) {
	c.JSON(http.StatusOK, Response{Success: true, Message: message, Data: data, Meta: meta})
}

// Created mengirim balasan sukses 201.
func Created(c *gin.Context, message string, data any) {
	c.JSON(http.StatusCreated, Response{Success: true, Message: message, Data: data})
}

// NoContent mengirim balasan sukses tanpa isi.
func NoContent(c *gin.Context, message string) {
	c.JSON(http.StatusOK, Response{Success: true, Message: message})
}

// Error mengirim balasan gagal dengan kode error eksplisit.
func Error(c *gin.Context, httpStatus int, errCode string, message string, details any) {
	c.JSON(httpStatus, Response{Success: false, Message: message, Error: errCode, Details: details})
}

// sentinelDomain mencantumkan teks bawaan error domain agar tidak bocor sebagai
// prefix mentah ke layar pengguna (mis. "service temporarily unavailable: ...").
var sentinelDomain = []string{
	apperror.ErrNotFound.Error(),
	apperror.ErrAlreadyExists.Error(),
	apperror.ErrConflict.Error(),
	apperror.ErrUnauthorized.Error(),
	apperror.ErrForbidden.Error(),
	apperror.ErrBadRequest.Error(),
	apperror.ErrInternalServer.Error(),
	apperror.ErrServiceUnavailable.Error(),
	apperror.ErrTooManyRequests.Error(),
	apperror.ErrGone.Error(),
}

func pesanBawaanKode(code string) string {
	switch code {
	case "NOT_FOUND":
		return "Data tidak ditemukan."
	case "ALREADY_EXISTS":
		return "Data sudah terdaftar."
	case "CONFLICT":
		return "Permintaan tidak dapat diproses saat ini karena bentrok dengan status sebelumnya."
	case "UNAUTHORIZED":
		return "Sesi tidak valid atau telah berakhir. Silakan masuk kembali."
	case "FORBIDDEN":
		return "Anda tidak memiliki akses untuk tindakan ini."
	case "BAD_REQUEST":
		return "Data yang dikirim tidak valid. Periksa kembali isian Anda."
	case "TOO_MANY_REQUESTS":
		return "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi."
	case "GONE":
		return "Tautan atau sesi verifikasi sudah kedaluwarsa. Silakan ulangi proses dari awal."
	case "SERVICE_UNAVAILABLE":
		return "Layanan sedang tidak tersedia sementara. Silakan coba lagi beberapa saat."
	default:
		return "Terjadi kesalahan internal. Silakan coba lagi."
	}
}

// BersihkanPesan menghapus prefix sentinel domain dan detail teknis berlebih
// agar yang diterima klien hanyalah pesan yang bisa dipahami pengguna.
func BersihkanPesan(raw, code string) string {
	if code == "INTERNAL_SERVER_ERROR" {
		return pesanBawaanKode(code)
	}

	pesan := strings.TrimSpace(raw)
	for _, s := range sentinelDomain {
		if pesan == s {
			return pesanBawaanKode(code)
		}
		if strings.HasPrefix(pesan, s+": ") {
			pesan = strings.TrimSpace(strings.TrimPrefix(pesan, s+": "))
			break
		}
		if strings.HasPrefix(pesan, s+"\n") {
			pesan = strings.TrimSpace(strings.TrimPrefix(pesan, s+"\n"))
			break
		}
	}

	// Untuk errors.Join(ErrServiceUnavailable, errors.New("pesan"), errUpstream),
	// baris pertama setelah sentinel adalah pesan aman untuk pengguna, sedangkan
	// baris berikutnya bisa berisi detail jaringan/upstream.
	if code == "SERVICE_UNAVAILABLE" {
		if idx := strings.Index(pesan, "\n"); idx >= 0 {
			pesan = strings.TrimSpace(pesan[:idx])
		}
		pesan = strings.TrimSpace(strings.TrimRight(pesan, ":"))
	} else if idx := strings.LastIndex(pesan, "\n"); idx >= 0 {
		pesan = strings.TrimSpace(pesan[idx+1:])
	}

	if code == "BAD_REQUEST" {
		pesan = PesanValidasi(pesan)
	}
	if pesan == "" {
		return pesanBawaanKode(code)
	}
	return pesan
}

// Fail memetakan domain error ke status HTTP lalu mengirimkannya.
// Pesan mentah err tidak diteruskan ke klien untuk error internal, agar detail
// implementasi tidak bocor. Detail asli tetap dikembalikan agar bisa dicatat log.
func Fail(c *gin.Context, err error) error {
	status, code := apperror.MapHTTPStatus(err)
	message := BersihkanPesan(err.Error(), code)

	Error(c, status, code, message, nil)

	if code == "INTERNAL_SERVER_ERROR" {
		return err
	}
	return nil
}

// IsInternal menandai apakah error termasuk kegagalan internal.
func IsInternal(err error) bool {
	status, _ := apperror.MapHTTPStatus(err)
	return status >= http.StatusInternalServerError
}

// WrapValidation membungkus satu pesan validasi menjadi error BAD_REQUEST.
//
// Pesan keluaran validator (mis. "Key: 'RegisterRequest.Username' Error:Field
// validation for 'Username' failed on the 'alphanum' tag") diterjemahkan lebih
// dulu lewat PesanValidasi supaya pengguna membaca kalimat biasa, bukan nama
// struct Go. Pesan yang sudah ditulis manusia dibiarkan apa adanya.
func WrapValidation(message string) error {
	return errors.Join(apperror.ErrBadRequest, errors.New(PesanValidasi(message)))
}
