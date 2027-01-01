package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/assistant"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/httpx"
)

// AssistantHandler menangani endpoint ILA AI Assistant untuk dashboard user.
type AssistantHandler struct {
	svc service.AssistantService
}

// NewAssistantHandler membuat handler ILA AI Assistant.
func NewAssistantHandler(svc service.AssistantService) *AssistantHandler {
	return &AssistantHandler{svc: svc}
}

// Register memasang route asisten pada grup terautentikasi user.
func (h *AssistantHandler) Register(me *gin.RouterGroup, chatLimiter gin.HandlerFunc) {
	group := me.Group("/assistant")
	group.GET("/session", h.GetSession)
	group.POST("/compact", h.Compact)
	if chatLimiter != nil {
		group.POST("/chat", chatLimiter, h.Chat)
	} else {
		group.POST("/chat", h.Chat)
	}
}

// GetSession menangani GET /api/v1/assistant/session.
func (h *AssistantHandler) GetSession(c *gin.Context) {
	if h.svc == nil {
		httpx.OK(c, "Status asisten", &service.AssistantSessionView{
			Enabled:  false,
			Messages: []service.AssistantMessageView{},
		})
		return
	}
	beforeSeq, _ := strconv.ParseInt(c.Query("before_seq"), 10, 64)
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))

	res, err := h.svc.GetSession(c.Request.Context(), middleware.CurrentUserID(c), beforeSeq, limit)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Sesi ILA AI", res)
}

// Compact menangani POST /api/v1/assistant/compact.
func (h *AssistantHandler) Compact(c *gin.Context) {
	if h.svc == nil || !h.svc.Enabled() {
		httpx.Error(c, http.StatusServiceUnavailable, "ASSISTANT_UNAVAILABLE", "ILA AI belum diaktifkan.", nil)
		return
	}
	rc := http.NewResponseController(c.Writer)
	// Perpanjang deadline melebihi WriteTimeout server HTTP (30s) karena
	// proses compaction memanggil LLM reasoning yang bisa memakan > 30 detik.
	_ = rc.SetWriteDeadline(time.Now().Add(95 * time.Second))

	res, err := h.svc.CompactSession(c.Request.Context(), middleware.CurrentUserID(c))
	if err != nil {
		if assistant.IsTimeoutError(err) {
			httpx.Error(c, http.StatusGatewayTimeout, "ASSISTANT_TIMEOUT", sanitizeAssistantError(err), nil)
			return
		}
		if assistant.IsRateLimitError(err) {
			httpx.Error(c, http.StatusTooManyRequests, "ASSISTANT_RATE_LIMITED", sanitizeAssistantError(err), nil)
			return
		}
		if assistant.IsUpstreamAuthOrBillingError(err) || assistant.IsUpstreamTransportError(err) {
			httpx.Error(c, http.StatusBadGateway, "ASSISTANT_UPSTREAM_ERROR", sanitizeAssistantError(err), nil)
			return
		}
		c.Error(err)
		return
	}
	httpx.OK(c, "Konteks percakapan berhasil diringkas", res)
}

type chatRequestBody struct {
	Message string                `json:"message" binding:"max=2000"`
	Images  []assistant.ImagePart `json:"images"`
}

// Chat menangani POST /api/v1/assistant/chat dengan output SSE streaming.
func (h *AssistantHandler) Chat(c *gin.Context) {
	if h.svc == nil || !h.svc.Enabled() {
		httpx.Error(c, http.StatusServiceUnavailable, "ASSISTANT_UNAVAILABLE", "ILA AI belum dikonfigurasi oleh admin.", nil)
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, assistant.MaxVisionRequestBodyBytes)

	var req chatRequestBody
	if err := c.ShouldBindJSON(&req); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.Error(c, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "Ukuran total gambar terlalu besar (maksimal 2 gambar, 5 MB per gambar).", nil)
			return
		}
		httpx.Error(c, http.StatusBadRequest, "BAD_REQUEST", "Pesan tidak valid (maksimal 2000 karakter).", nil)
		return
	}
	msg := strings.TrimSpace(req.Message)
	if msg == "" && len(req.Images) == 0 {
		httpx.Error(c, http.StatusBadRequest, "BAD_REQUEST", "Pesan atau gambar tidak boleh kosong.", nil)
		return
	}
	if len(req.Images) > assistant.MaxVisionImages {
		httpx.Error(c, http.StatusBadRequest, "BAD_REQUEST", fmt.Sprintf("Maksimal %d gambar per pesan.", assistant.MaxVisionImages), nil)
		return
	}

	rc := http.NewResponseController(c.Writer)
	// Perpanjang deadline melebihi WriteTimeout server HTTP (30s) agar proses
	// compaction + thinking + tool calling tidak terputus di tengah jalan.
	_ = rc.SetWriteDeadline(time.Now().Add(120 * time.Second))

	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)
	c.Writer.Flush()

	writeEvent := func(ev assistant.StreamEvent) error {
		_ = rc.SetWriteDeadline(time.Now().Add(60 * time.Second))
		payload, err := json.Marshal(ev)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", ev.Type, payload); err != nil {
			return err
		}
		c.Writer.Flush()
		return nil
	}

	var err error
	if len(req.Images) > 0 {
		err = h.svc.ChatStreamWithImages(c.Request.Context(), middleware.CurrentUserID(c), msg, req.Images, writeEvent)
	} else {
		err = h.svc.ChatStream(c.Request.Context(), middleware.CurrentUserID(c), msg, writeEvent)
	}
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return
		}
		code := "ASSISTANT_ERROR"
		ev := assistant.StreamEvent{
			Type:    "error",
			Message: sanitizeAssistantError(err),
		}
		var quotaErr *service.AssistantQuotaError
		switch {
		case errors.As(err, &quotaErr):
			code = "TOO_MANY_REQUESTS"
			ev.QuotaExhausted = true
			if !quotaErr.ResetsAt.IsZero() {
				ts := quotaErr.ResetsAt
				ev.QuotaResetsAt = &ts
			}
		case errors.Is(err, apperror.ErrForbidden):
			code = "FORBIDDEN"
		case errors.Is(err, apperror.ErrTooManyRequests):
			code = "TOO_MANY_REQUESTS"
			ev.QuotaExhausted = true
		case errors.Is(err, apperror.ErrBadRequest):
			code = "BAD_REQUEST"
		case errors.Is(err, service.ErrAssistantEmptyResponse):
			code = "ASSISTANT_EMPTY"
		case assistant.IsTimeoutError(err):
			code = "ASSISTANT_TIMEOUT"
		case assistant.IsRateLimitError(err):
			code = "ASSISTANT_RATE_LIMITED"
		}
		ev.Code = code
		_ = writeEvent(ev)
	}
}

func sanitizeAssistantError(err error) string {
	if err == nil {
		return "Terjadi gangguan sementara pada ILA AI. Silakan coba lagi sebentar."
	}
	if errors.Is(err, service.ErrAssistantEmptyResponse) {
		return "Maaf, ILA AI sedang sedikit gangguan saat menyusun jawaban tadi. Kuota harian Anda tidak terpotong — silakan kirim ulang pertanyaan Anda."
	}
	msg := err.Error()
	for _, sentinel := range []error{apperror.ErrForbidden, apperror.ErrTooManyRequests, apperror.ErrBadRequest} {
		prefix := sentinel.Error() + ": "
		if strings.HasPrefix(msg, prefix) {
			return strings.TrimPrefix(msg, prefix)
		}
	}
	if assistant.IsTimeoutError(err) {
		return "Respons ILA AI melebihi batas waktu. Silakan coba lagi sebentar atau perpendek pertanyaan Anda."
	}
	if assistant.IsRateLimitError(err) {
		return "Layanan AI sedang sangat sibuk. Silakan coba lagi beberapa saat lagi."
	}
	if assistant.IsUpstreamAuthOrBillingError(err) {
		return "Terjadi gangguan koneksi ke layanan AI. Silakan coba lagi sebentar."
	}
	if assistant.IsUpstreamTransportError(err) {
		return "Layanan AI sedang sibuk atau mengalami gangguan sementara. Silakan coba lagi sebentar."
	}
	return "Terjadi gangguan sementara pada ILA AI. Silakan coba lagi sebentar."
}
