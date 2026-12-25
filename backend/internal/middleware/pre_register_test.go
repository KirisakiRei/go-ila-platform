package middleware

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/authstate"
	"ila/backend/internal/model"
	"ila/backend/internal/settings"
)

type stubAccessModeReader struct {
	mode string
}

func (s stubAccessModeReader) EffectiveAccessMode(context.Context) string {
	return s.mode
}

func TestRequireLaunchedOrBypass(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cases := []struct {
		name               string
		mode               string
		role               string
		tier               string
		source             string
		canGenerateInvites bool
		wantCode           int
	}{
		{
			name:     "menolak user biasa saat pre_register",
			mode:     settings.AccessModePreRegister,
			role:     "user",
			tier:     "free",
			source:   model.RegistrationSourcePreRegister,
			wantCode: http.StatusForbidden,
		},
		{
			name:     "menolak user pre_register meski mode kembali ke invite_only",
			mode:     settings.AccessModeInviteOnly,
			role:     "user",
			tier:     "free",
			source:   model.RegistrationSourcePreRegister,
			wantCode: http.StatusForbidden,
		},
		{
			name:     "mengizinkan user undangan saat invite_only",
			mode:     settings.AccessModeInviteOnly,
			role:     "user",
			tier:     "plus",
			source:   model.RegistrationSourceInvite,
			wantCode: http.StatusOK,
		},
		{
			name:     "mengizinkan user undangan saat pre_register meski bukan pioneer",
			mode:     settings.AccessModePreRegister,
			role:     "user",
			tier:     "basic",
			source:   model.RegistrationSourceInvite,
			wantCode: http.StatusOK,
		},
		{
			name:               "mengizinkan user dengan flag can_generate_invites saat pre_register",
			mode:               settings.AccessModePreRegister,
			role:               "user",
			tier:               "plus",
			source:             model.RegistrationSourcePreRegister,
			canGenerateInvites: true,
			wantCode:           http.StatusOK,
		},
		{
			name:     "mengizinkan pioneer saat pre_register",
			mode:     settings.AccessModePreRegister,
			role:     "user",
			tier:     "pioneer",
			source:   model.RegistrationSourcePreRegister,
			wantCode: http.StatusOK,
		},
		{
			name:     "mengizinkan admin saat pre_register",
			mode:     settings.AccessModePreRegister,
			role:     "admin",
			tier:     "free",
			source:   model.RegistrationSourcePreRegister,
			wantCode: http.StatusOK,
		},
		{
			name:     "mengizinkan user pre_register saat open",
			mode:     settings.AccessModeOpen,
			role:     "user",
			tier:     "free",
			source:   model.RegistrationSourcePreRegister,
			wantCode: http.StatusOK,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := gin.New()
			r.Use(ErrorHandler(slog.Default()))
			r.Use(func(c *gin.Context) {
				c.Set(ContextUserID, "u1")
				c.Set(ContextRole, tc.role)
				c.Set(ctxKeySessionUser, &authstate.User{
					ID:                 "u1",
					Role:               tc.role,
					Tier:               tc.tier,
					Status:             authstate.StatusActive,
					RegistrationSource: tc.source,
					CanGenerateInvites: tc.canGenerateInvites,
				})
				c.Next()
			})
			r.Use(RequireLaunchedOrBypass(stubAccessModeReader{mode: tc.mode}))
			r.GET("/api/v1/signals", func(c *gin.Context) {
				c.Status(http.StatusOK)
			})

			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/v1/signals", nil)
			r.ServeHTTP(rec, req)

			if rec.Code != tc.wantCode {
				t.Fatalf("status=%d, want %d (body=%s)", rec.Code, tc.wantCode, rec.Body.String())
			}
		})
	}
}
