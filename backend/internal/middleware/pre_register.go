package middleware

import (
	"context"
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/settings"
	"ila/backend/pkg/apperror"
)

// AccessModeReader membaca mode akses efektif saat ini ("invite_only" | "pre_register" | "open").
type AccessModeReader interface {
	EffectiveAccessMode(ctx context.Context) string
}

// RequireLaunchedOrBypass menahan akses API dashboard/trading bagi pengguna
// umum selama mode akses masih "pre_register". Admin, superadmin, dan akun
// tier "pioneer" tetap diizinkan masuk untuk pengujian dan operasional.
func RequireLaunchedOrBypass(reader AccessModeReader) gin.HandlerFunc {
	return func(c *gin.Context) {
		if reader == nil || reader.EffectiveAccessMode(c.Request.Context()) != settings.AccessModePreRegister {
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
			if accRole == "admin" || accRole == "superadmin" || accTier == "pioneer" {
				c.Next()
				return
			}
		}

		c.Error(fmt.Errorf("%w: platform belum diluncurkan; selesaikan Pre-Register di Lobby terlebih dahulu", apperror.ErrForbidden))
		c.Abort()
	}
}
