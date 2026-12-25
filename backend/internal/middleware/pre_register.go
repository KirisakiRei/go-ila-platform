package middleware

import (
	"context"
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/model"
	"ila/backend/internal/settings"
	"ila/backend/pkg/apperror"
)

// AccessModeReader membaca mode akses efektif saat ini ("invite_only" | "pre_register" | "open").
type AccessModeReader interface {
	EffectiveAccessMode(ctx context.Context) string
}

// RequireLaunchedOrBypass menahan akses API dashboard/trading bagi pengguna
// umum selama mode akses masih "pre_register", serta menahan pendaftar
// pra-peluncuran (registration_source="pre_register") meski admin mengembalikan
// mode ke "invite_only". Admin, superadmin, dan akun tier "pioneer" selalu lolos.
func RequireLaunchedOrBypass(reader AccessModeReader) gin.HandlerFunc {
	return func(c *gin.Context) {
		if reader == nil {
			c.Next()
			return
		}
		mode := reader.EffectiveAccessMode(c.Request.Context())
		if mode != settings.AccessModePreRegister && mode != settings.AccessModeInviteOnly {
			c.Next()
			return
		}

		role := strings.ToLower(strings.TrimSpace(c.GetString(ContextRole)))
		if role == "admin" || role == "superadmin" {
			c.Next()
			return
		}

		if account, ok := SessionAccount(c); ok && account != nil {
			accRole := strings.ToLower(strings.TrimSpace(account.Role))
			accTier := strings.ToLower(strings.TrimSpace(account.Tier))
			accSource := strings.ToLower(strings.TrimSpace(account.RegistrationSource))
			if accRole == "admin" || accRole == "superadmin" || accTier == "pioneer" ||
				accSource == model.RegistrationSourceInvite || account.CanGenerateInvites {
				c.Next()
				return
			}
			if mode == settings.AccessModeInviteOnly &&
				accSource != model.RegistrationSourcePreRegister {
				c.Next()
				return
			}
		} else if mode == settings.AccessModeInviteOnly {
			c.Next()
			return
		}

		c.Error(fmt.Errorf("%w: platform belum diluncurkan; selesaikan Pre-Register di Lobby terlebih dahulu", apperror.ErrForbidden))
		c.Abort()
	}
}
