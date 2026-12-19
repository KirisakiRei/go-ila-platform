package handler

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/pkg/apperror"
)

// TestDSMLScenarios_093To100 menjalankan 8 skenario uji (S093-S100) untuk
// HTTP/SSE error mapping & sanitasi pada AssistantHandler.
func TestDSMLScenarios_093To100(t *testing.T) {
	gin.SetMode(gin.TestMode)

	callSSE := func(chatErr error) string {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set(middleware.ContextUserID, "user-1")
			c.Next()
		})
		h := NewAssistantHandler(&stubAssistantService{enabled: true, chatErr: chatErr})
		h.Register(r.Group("/api/v1"), nil)

		req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/chat", strings.NewReader(`{"message":"cek"}`))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec.Body.String()
	}

	t.Run("S093_sse_empty_dsml_emits_ASSISTANT_EMPTY_friendly_no_quota_loss", func(t *testing.T) {
		body := callSSE(service.ErrAssistantEmptyResponse)
		if !strings.Contains(body, `"code":"ASSISTANT_EMPTY"`) || !strings.Contains(strings.ToLower(body), "kuota harian anda tidak terpotong") {
			t.Fatalf("SSE ASSISTANT_EMPTY salah: %s", body)
		}
	})

	t.Run("S094_sse_timeout_emits_ASSISTANT_TIMEOUT", func(t *testing.T) {
		body := callSSE(context.DeadlineExceeded)
		if !strings.Contains(body, `"code":"ASSISTANT_TIMEOUT"`) || strings.Contains(body, "deadline") {
			t.Fatalf("SSE ASSISTANT_TIMEOUT salah: %s", body)
		}
	})

	t.Run("S095_sse_rate_limit_emits_ASSISTANT_RATE_LIMITED", func(t *testing.T) {
		body := callSSE(errors.New("upstream commandcode status 429: too many requests"))
		if !strings.Contains(body, `"code":"ASSISTANT_RATE_LIMITED"`) || strings.Contains(body, "commandcode") {
			t.Fatalf("SSE ASSISTANT_RATE_LIMITED salah: %s", body)
		}
	})

	t.Run("S096_sse_upstream_502_masks_internal_details", func(t *testing.T) {
		body := callSSE(errors.New("upstream commandcode status 502: bad gateway"))
		if strings.Contains(strings.ToLower(body), "commandcode") || strings.Contains(body, "502") {
			t.Fatalf("detail 502 bocor: %s", body)
		}
	})

	t.Run("S097_sse_auth_401_masks_bearer_and_status", func(t *testing.T) {
		body := callSSE(errors.New("upstream commandcode status 401: invalid bearer secret"))
		low := strings.ToLower(body)
		if strings.Contains(low, "bearer") || strings.Contains(low, "401") || strings.Contains(low, "secret") {
			t.Fatalf("detail 401 bocor: %s", body)
		}
	})

	t.Run("S098_sse_forbidden_preserves_domain_upgrade_message", func(t *testing.T) {
		body := callSSE(fmt.Errorf("%w: ILA AI hanya tersedia mulai paket Basic ke atas", apperror.ErrForbidden))
		if !strings.Contains(body, `"code":"FORBIDDEN"`) || !strings.Contains(body, "paket Basic") {
			t.Fatalf("FORBIDDEN salah: %s", body)
		}
	})

	t.Run("S099_sse_daily_quota_exceeded_emits_TOO_MANY_REQUESTS", func(t *testing.T) {
		body := callSSE(fmt.Errorf("%w: jatah chat ILA AI hari ini sudah habis", apperror.ErrTooManyRequests))
		if !strings.Contains(body, `"code":"TOO_MANY_REQUESTS"`) || !strings.Contains(body, "jatah chat") {
			t.Fatalf("TOO_MANY_REQUESTS salah: %s", body)
		}
	})

	t.Run("S100_compact_endpoint_maps_timeout_429_503_to_504_429_502", func(t *testing.T) {
		cases := []struct {
			err  error
			want int
		}{
			{context.DeadlineExceeded, http.StatusGatewayTimeout},
			{errors.New("upstream commandcode status 429: rate limit"), http.StatusTooManyRequests},
			{errors.New("upstream commandcode status 503: service unavailable"), http.StatusBadGateway},
		}
		for _, tc := range cases {
			r := gin.New()
			r.Use(func(c *gin.Context) {
				c.Set(middleware.ContextUserID, "user-1")
				c.Next()
			})
			h := NewAssistantHandler(&stubAssistantService{enabled: true, compactErr: tc.err})
			h.Register(r.Group("/api/v1"), nil)

			req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/compact", nil)
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("err=%v status=%d want=%d body=%s", tc.err, rec.Code, tc.want, rec.Body.String())
			}
			if strings.Contains(strings.ToLower(rec.Body.String()), "commandcode") {
				t.Fatalf("detail internal bocor di compact: %s", rec.Body.String())
			}
		}
	})
}
