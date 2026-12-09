package handler

import (
	"ila/backend/internal/dto"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"

	"github.com/gin-gonic/gin"
)

// TradeManagementPresetHandler melayani rekomendasi setelan Trade Management komunitas.
type TradeManagementPresetHandler struct {
	presets service.TradeManagementPresetService
}

// NewTradeManagementPresetHandler merangkai handler rekomendasi setelan Trade Management.
func NewTradeManagementPresetHandler(presets service.TradeManagementPresetService) *TradeManagementPresetHandler {
	return &TradeManagementPresetHandler{presets: presets}
}

// Register memasang route pada grup pengguna terautentikasi.
func (h *TradeManagementPresetHandler) Register(me *gin.RouterGroup) {
	me.GET("/trade-management/presets", h.List)
}

// List menangani GET /api/v1/trade-management/presets.
func (h *TradeManagementPresetHandler) List(c *gin.Context) {
	var q dto.TradeManagementPresetsQuery
	if err := c.ShouldBindQuery(&q); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, meta, err := h.presets.ListPresets(c.Request.Context(), q)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OKWithMeta(c, "Rekomendasi setelan trade management", res, meta)
}
