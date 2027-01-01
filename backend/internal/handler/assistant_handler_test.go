package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/assistant"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
)

type stubAssistantService struct {
	enabled    bool
	chatErr    error
	compactErr error
	lastImages int
}

func (s *stubAssistantService) Enabled() bool { return s.enabled }

func (s *stubAssistantService) GetSession(_ context.Context, _ string, _ int64, _ int) (*service.AssistantSessionView, error) {
	return &service.AssistantSessionView{
		Enabled:  s.enabled,
		Messages: []service.AssistantMessageView{},
	}, nil
}

func (s *stubAssistantService) CompactSession(_ context.Context, _ string) (*service.AssistantSessionView, error) {
	if s.compactErr != nil {
		return nil, s.compactErr
	}
	return &service.AssistantSessionView{
		Enabled:    s.enabled,
		HasSummary: true,
		Messages:   []service.AssistantMessageView{},
	}, nil
}

func (s *stubAssistantService) ChatStream(ctx context.Context, userID, text string, emit func(assistant.StreamEvent) error) error {
	return s.ChatStreamWithImages(ctx, userID, text, nil, emit)
}

func (s *stubAssistantService) ChatStreamWithImages(_ context.Context, _, text string, images []assistant.ImagePart, emit func(assistant.StreamEvent) error) error {
	s.lastImages = len(images)
	if s.chatErr != nil {
		return s.chatErr
	}
	_ = emit(assistant.StreamEvent{Type: "status", Stage: "thinking", Label: "Sedang berpikir..."})
	_ = emit(assistant.StreamEvent{Type: "delta", Text: "Balasan: " + text})
	return emit(assistant.StreamEvent{Type: "done", MsgID: "m1", Seq: 2})
}

func TestAssistantHandler_SessionAndSSEChat(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(middleware.ContextUserID, "user-1")
		c.Next()
	})

	h := NewAssistantHandler(&stubAssistantService{enabled: true})
	h.Register(r.Group("/api/v1"), nil)

	// GET /session
	req := httptest.NewRequest(http.MethodGet, "/api/v1/assistant/session", nil)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET session status=%d body=%s", rec.Code, rec.Body.String())
	}
	var sessResp struct {
		Success bool                         `json:"success"`
		Data    service.AssistantSessionView `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &sessResp); err != nil {
		t.Fatalf("unmarshal session: %v", err)
	}
	if !sessResp.Success || !sessResp.Data.Enabled {
		t.Fatalf("session response tak sesuai: %+v", sessResp)
	}

	// POST /chat SSE
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"message":"halo"}`))
	req2.Header.Set("Content-Type", "application/json")
	rec2 := httptest.NewRecorder()
	r.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("POST chat status=%d body=%s", rec2.Code, rec2.Body.String())
	}
	if ct := rec2.Header().Get("Content-Type"); !strings.Contains(ct, "text/event-stream") {
		t.Fatalf("content-type bukan SSE: %q", ct)
	}
	body := rec2.Body.String()
	for _, want := range []string{"event: status", "event: delta", "Balasan: halo", "event: done"} {
		if !strings.Contains(body, want) {
			t.Fatalf("SSE tidak memuat %q: %s", want, body)
		}
	}
}

func TestAssistantHandler_DisabledReturns503OnChat(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(middleware.ContextUserID, "user-1")
		c.Next()
	})
	h := NewAssistantHandler(&stubAssistantService{enabled: false})
	h.Register(r.Group("/api/v1"), nil)

	req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"message":"halo"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when disabled, got %d", rec.Code)
	}
}

func TestAssistantHandler_SanitizesTimeoutAndCommandCodeErrors(t *testing.T) {
	gin.SetMode(gin.TestMode)

	t.Run("SSE timeout emits ASSISTANT_TIMEOUT without raw error", func(t *testing.T) {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set(middleware.ContextUserID, "user-1")
			c.Next()
		})
		h := NewAssistantHandler(&stubAssistantService{
			enabled: true,
			chatErr: errors.New("menghubungi commandcode: context deadline exceeded (Client.Timeout exceeded)"),
		})
		h.Register(r.Group("/api/v1"), nil)

		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"message":"cek"}`))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)

		body := rec.Body.String()
		if !strings.Contains(body, `"code":"ASSISTANT_TIMEOUT"`) {
			t.Fatalf("diharapkan code ASSISTANT_TIMEOUT, dapat: %s", body)
		}
		if strings.Contains(body, "commandcode") || strings.Contains(body, "Client.Timeout") {
			t.Fatalf("error internal bocor ke klien: %s", body)
		}
	})

	t.Run("Compact timeout returns 504", func(t *testing.T) {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set(middleware.ContextUserID, "user-1")
			c.Next()
		})
		h := NewAssistantHandler(&stubAssistantService{
			enabled:    true,
			compactErr: context.DeadlineExceeded,
		})
		h.Register(r.Group("/api/v1"), nil)

		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/compact", nil)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)

		if rec.Code != http.StatusGatewayTimeout {
			t.Fatalf("diharapkan 504, dapat %d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("Sanitize masks upstream commandcode and raw go errors", func(t *testing.T) {
		for _, raw := range []error{
			errors.New("upstream commandcode status 503: bad gateway"),
			errors.New("upstream commandcode status 401: invalid bearer token"),
			errors.New("dial tcp 10.0.0.1:443: connection refused"),
		} {
			got := sanitizeAssistantError(raw)
			if strings.Contains(strings.ToLower(got), "commandcode") || strings.Contains(got, "dial tcp") || strings.Contains(got, "bearer") {
				t.Fatalf("detail internal masih bocor: %q", got)
			}
		}
	})
}

func TestAssistantHandler_VisionImagesAndQuotaExhaustedEvent(t *testing.T) {
	gin.SetMode(gin.TestMode)

	t.Run("Rejects more than 2 images with 400", func(t *testing.T) {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set(middleware.ContextUserID, "user-1")
			c.Next()
		})
		h := NewAssistantHandler(&stubAssistantService{enabled: true})
		h.Register(r.Group("/api/v1"), nil)

		body := `{"message":"cek","images":[{"data_uri":"data:image/png;base64,AA=="},{"data_uri":"data:image/png;base64,AA=="},{"data_uri":"data:image/png;base64,AA=="}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("diharapkan 400 untuk >2 gambar, dapat %d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("Allows image-only message without text", func(t *testing.T) {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set(middleware.ContextUserID, "user-1")
			c.Next()
		})
		stub := &stubAssistantService{enabled: true}
		h := NewAssistantHandler(stub)
		h.Register(r.Group("/api/v1"), nil)

		body := `{"message":"","images":[{"data_uri":"data:image/png;base64,AA=="}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK || stub.lastImages != 1 {
			t.Fatalf("pesan gambar saja seharusnya lolos, code=%d images=%d", rec.Code, stub.lastImages)
		}
	})

	t.Run("Emits quota_exhausted and quota_resets_at on AssistantQuotaError", func(t *testing.T) {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set(middleware.ContextUserID, "user-1")
			c.Next()
		})
		resetAt := time.Date(2027, 1, 2, 14, 0, 0, 0, time.UTC)
		h := NewAssistantHandler(&stubAssistantService{
			enabled: true,
			chatErr: &service.AssistantQuotaError{
				Limit:    15,
				ResetsAt: resetAt,
				Message:  "Limit penggunaan ILA AI Anda saat ini sudah tercapai.",
			},
		})
		h.Register(r.Group("/api/v1"), nil)

		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"message":"cek"}`))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)

		sse := rec.Body.String()
		for _, want := range []string{`"code":"TOO_MANY_REQUESTS"`, `"quota_exhausted":true`, `"quota_resets_at":"2027-01-02T14:00:00Z"`} {
			if !strings.Contains(sse, want) {
				t.Fatalf("SSE error kuota kurang %q: %s", want, sse)
			}
		}
	})
}
