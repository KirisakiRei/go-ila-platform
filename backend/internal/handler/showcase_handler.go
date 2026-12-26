package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/authz"
	"ila/backend/internal/dto"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

// PublicShowcaseHandler menyajikan endpoint publik read-only untuk halaman /live/:slug.
type PublicShowcaseHandler struct {
	svc service.ShowcaseService
}

func NewPublicShowcaseHandler(svc service.ShowcaseService) *PublicShowcaseHandler {
	return &PublicShowcaseHandler{svc: svc}
}

func (h *PublicShowcaseHandler) RegisterPublic(g *gin.RouterGroup) {
	sc := g.Group("/showcases")
	{
		sc.GET("/:slug", h.Overview)
		sc.GET("/:slug/trades", h.Trades)
		sc.GET("/:slug/trades/:positionId/chart", h.TradeChart)
	}
}

func (h *PublicShowcaseHandler) Overview(c *gin.Context) {
	res, err := h.svc.GetPublicOverview(c.Request.Context(), c.Param("slug"))
	if err != nil {
		c.Error(err)
		return
	}
	c.Header("Cache-Control", "public, max-age=15")
	httpx.OK(c, "Ringkasan Live Showcase", res)
}

func (h *PublicShowcaseHandler) Trades(c *gin.Context) {
	var q dto.PublicShowcaseTradesQuery
	if err := c.ShouldBindQuery(&q); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	items, meta, err := h.svc.ListPublicTrades(c.Request.Context(), c.Param("slug"), q)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OKWithMeta(c, "Riwayat trade Live Showcase", items, meta)
}

func (h *PublicShowcaseHandler) TradeChart(c *gin.Context) {
	res, err := h.svc.GetPublicTradeChart(c.Request.Context(), c.Param("slug"), c.Param("positionId"))
	if err != nil {
		c.Error(err)
		return
	}
	if res != nil && !res.IsLiveCandles {
		c.Header("Cache-Control", "public, max-age=3600")
	} else {
		c.Header("Cache-Control", "public, max-age=15")
	}
	httpx.OK(c, "Data grafik posisi Live Showcase", res)
}

// AdminShowcaseHandler menyajikan pengelolaan Live Showcase untuk Admin/Head.
type AdminShowcaseHandler struct {
	svc service.ShowcaseService
}

func NewAdminShowcaseHandler(svc service.ShowcaseService) *AdminShowcaseHandler {
	return &AdminShowcaseHandler{svc: svc}
}

func (h *AdminShowcaseHandler) Register(g *gin.RouterGroup, guard AdminGuard) {
	g.GET("/showcases", guard(http.MethodGet, "/showcases", authz.SystemView), h.List)
	g.GET("/showcases/accounts", guard(http.MethodGet, "/showcases/accounts", authz.SystemView), h.Accounts)
	g.POST("/showcases", guard(http.MethodPost, "/showcases", authz.SystemSettings), h.Create)
	g.PUT("/showcases/:id", guard(http.MethodPut, "/showcases/:id", authz.SystemSettings), h.Update)
	g.DELETE("/showcases/:id", guard(http.MethodDelete, "/showcases/:id", authz.SystemSettings), h.Delete)
	g.POST("/showcases/:id/test-discord", guard(http.MethodPost, "/showcases/:id/test-discord", authz.SystemSettings), h.TestDiscord)
}

func (h *AdminShowcaseHandler) List(c *gin.Context) {
	items, err := h.svc.ListAdminShowcases(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Daftar Live Showcase", items)
}

func (h *AdminShowcaseHandler) Accounts(c *gin.Context) {
	items, err := h.svc.ListAccountOptions(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Daftar akun broker untuk showcase", items)
}

func (h *AdminShowcaseHandler) Create(c *gin.Context) {
	var req dto.AdminShowcaseUpsertRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.CreateShowcase(c.Request.Context(), actorOf(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.Created(c, "Live Showcase berhasil dibuat", res)
}

func (h *AdminShowcaseHandler) Update(c *gin.Context) {
	var req dto.AdminShowcaseUpsertRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.svc.UpdateShowcase(c.Request.Context(), actorOf(c), c.Param("id"), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Live Showcase diperbarui", res)
}

func (h *AdminShowcaseHandler) Delete(c *gin.Context) {
	if err := h.svc.DeleteShowcase(c.Request.Context(), actorOf(c), c.Param("id")); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Live Showcase dihapus", nil)
}

func (h *AdminShowcaseHandler) TestDiscord(c *gin.Context) {
	if err := h.svc.TestDiscordWebhook(c.Request.Context(), actorOf(c), c.Param("id")); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Pesan uji terkirim ke channel Discord showcase", nil)
}
