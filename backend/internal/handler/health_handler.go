package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// HealthHandler menyediakan penanda hidup dan kesiapan proses.
type HealthHandler struct {
	serviceName string
	readyCheck  func() error
}

// NewHealthHandler merangkai handler kesehatan.
// readyCheck boleh nil bila pemeriksaan dependensi belum disiapkan.
func NewHealthHandler(serviceName string, readyCheck func() error) *HealthHandler {
	return &HealthHandler{serviceName: serviceName, readyCheck: readyCheck}
}

// Live menangani GET /health: proses hidup tanpa mengekspos detail internal.
func (h *HealthHandler) Live(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// Ready menangani GET /ready: dependensi siap menerima pekerjaan.
func (h *HealthHandler) Ready(c *gin.Context) {
	if h.readyCheck != nil {
		if err := h.readyCheck(); err != nil {
			_ = c.Error(err)
			c.JSON(http.StatusServiceUnavailable, gin.H{"status": "error"})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}
