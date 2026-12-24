package handler

import (
	"strings"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

// PreRegisterHandler melayani Pre-Launch Lobby untuk user yang sudah masuk.
type PreRegisterHandler struct {
	svc service.PreRegisterService
}

// NewPreRegisterHandler merangkai handler Pre-Launch Lobby.
func NewPreRegisterHandler(svc service.PreRegisterService) *PreRegisterHandler {
	return &PreRegisterHandler{svc: svc}
}

// Status menangani GET /api/v1/pre-register/status.
func (h *PreRegisterHandler) Status(c *gin.Context) {
	refresh := strings.EqualFold(strings.TrimSpace(c.Query("refresh_discord")), "true") ||
		strings.TrimSpace(c.Query("refresh_discord")) == "1"
	res, err := h.svc.Status(c.Request.Context(), middleware.CurrentUserID(c), refresh)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Status pra-peluncuran", res)
}

// Claim menangani POST /api/v1/pre-register/claim.
func (h *PreRegisterHandler) Claim(c *gin.Context) {
	var req dto.PreRegisterClaimRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation("pilih paket yang ingin diklaim"))
		return
	}
	res, err := h.svc.Claim(c.Request.Context(), middleware.CurrentUserID(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	msg := "Slot gratis 1 bulan berhasil dikunci"
	if res.AlreadyClaimed {
		msg = "Slot pra-peluncuran Anda sudah terkunci"
	}
	httpx.OK(c, msg, res)
}
