package handler

import (
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/payment"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

// BillingHandler adalah pintu HTTP tagihan pengguna dan webhook gateway.
type BillingHandler struct {
	billing service.BillingService
}

// NewBillingHandler merangkai handler billing.
func NewBillingHandler(billing service.BillingService) *BillingHandler {
	return &BillingHandler{billing: billing}
}

// RegisterUser memasang route billing untuk pengguna yang sudah masuk.
func (h *BillingHandler) RegisterUser(g *gin.RouterGroup, checkoutLimiter ...gin.HandlerFunc) {
	g.GET("/billing/payment-methods", h.PaymentMethods)
	if len(checkoutLimiter) > 0 {
		handlers := append(append([]gin.HandlerFunc{}, checkoutLimiter...), h.Checkout)
		g.POST("/billing/checkout", handlers...)
	} else {
		g.POST("/billing/checkout", h.Checkout)
	}
	g.GET("/billing/invoices", h.Invoices)
	g.GET("/billing/invoices/:number", h.InvoiceDetail)
	g.POST("/billing/invoices/:number/cancel", h.CancelInvoice)
	g.POST("/billing/invoices/:number/sync", h.SyncInvoice)
	g.GET("/billing/subscription", h.Subscription)
	g.POST("/billing/downgrade/schedule", h.ScheduleDowngrade)
	g.DELETE("/billing/downgrade/schedule", h.CancelScheduledDowngrade)
	g.POST("/billing/credit/redeem", h.RedeemCredit)
}

// PaymentMethods menangani GET /api/v1/billing/payment-methods?amount_usd_cents=300.
func (h *BillingHandler) PaymentMethods(c *gin.Context) {
	var amountUSDCents int64
	if raw := c.Query("amount_usd_cents"); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil && parsed > 0 {
			amountUSDCents = parsed
		}
	} else if raw := c.Query("amount"); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil && parsed > 0 {
			amountUSDCents = parsed
		}
	}
	items, err := h.billing.PaymentMethods(c.Request.Context(), amountUSDCents)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Daftar metode pembayaran", items)
}

// InvoiceDetail menangani GET /api/v1/billing/invoices/:number untuk polling status.
func (h *BillingHandler) InvoiceDetail(c *gin.Context) {
	item, err := h.billing.InvoiceByNumber(c.Request.Context(), middleware.CurrentUserID(c), c.Param("number"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Detail tagihan", item)
}

// CancelInvoice menangani POST /api/v1/billing/invoices/:number/cancel saat pengguna ganti metode.
func (h *BillingHandler) CancelInvoice(c *gin.Context) {
	item, err := h.billing.CancelInvoice(c.Request.Context(), middleware.CurrentUserID(c), c.Param("number"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Status tagihan diperbarui", item)
}

// SyncInvoice menangani POST /api/v1/billing/invoices/:number/sync untuk memeriksa status langsung ke gateway.
func (h *BillingHandler) SyncInvoice(c *gin.Context) {
	item, err := h.billing.SyncInvoiceStatus(c.Request.Context(), middleware.CurrentUserID(c), c.Param("number"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Status tagihan diperiksa", item)
}

// Checkout menangani POST /api/v1/billing/checkout.
func (h *BillingHandler) Checkout(c *gin.Context) {
	var req dto.CheckoutRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	result, err := h.billing.Checkout(c.Request.Context(), middleware.CurrentUserID(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.Created(c, "Tagihan dibuat", result)
}

// Invoices menangani GET /api/v1/billing/invoices.
func (h *BillingHandler) Invoices(c *gin.Context) {
	items, err := h.billing.Invoices(c.Request.Context(), middleware.CurrentUserID(c))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Riwayat tagihan", items)
}

// Subscription menangani GET /api/v1/billing/subscription.
func (h *BillingHandler) Subscription(c *gin.Context) {
	item, err := h.billing.Subscription(c.Request.Context(), middleware.CurrentUserID(c))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Langganan aktif", item)
}

func (h *BillingHandler) ScheduleDowngrade(c *gin.Context) {
	var req dto.ScheduleDowngradeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	item, err := h.billing.ScheduleDowngrade(c.Request.Context(), middleware.CurrentUserID(c), req.PlanCode)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Downgrade paket dijadwalkan untuk periode berikutnya", item)
}

func (h *BillingHandler) CancelScheduledDowngrade(c *gin.Context) {
	item, err := h.billing.CancelScheduledDowngrade(c.Request.Context(), middleware.CurrentUserID(c))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Jadwal downgrade dibatalkan", item)
}

// RedeemCredit menangani POST /api/v1/billing/credit/redeem.
func (h *BillingHandler) RedeemCredit(c *gin.Context) {
	var req dto.RedeemCreditRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	result, err := h.billing.RedeemCredit(c.Request.Context(), middleware.CurrentUserID(c), req.Code)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Saldo kredit diperbarui", result)
}

// Webhook menangani POST /api/v1/webhook/payment (alias legacy ke rail fiat).
// Diautentikasi tanda tangan gateway, bukan sesi pengguna.
func (h *BillingHandler) Webhook(c *gin.Context) {
	h.handleWebhookRail(c, payment.RailFiat, false)
}

// WebhookFiat menangani POST /api/v1/webhook/payment/fiat (Duitku).
func (h *BillingHandler) WebhookFiat(c *gin.Context) {
	h.handleWebhookRail(c, payment.RailFiat, false)
}

// WebhookCrypto menangani POST /api/v1/webhook/payment/crypto (OxaPay).
// OxaPay mewajibkan balasan HTTP 200 plain text "ok" agar tidak menganggap pengiriman gagal.
func (h *BillingHandler) WebhookCrypto(c *gin.Context) {
	h.handleWebhookRail(c, payment.RailCrypto, true)
}

func (h *BillingHandler) handleWebhookRail(c *gin.Context, rail string, plainOK bool) {
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
	if err != nil {
		c.Error(httpx.WrapValidation("isi webhook tidak terbaca"))
		return
	}

	header := make(map[string]string, len(c.Request.Header))
	for name := range c.Request.Header {
		header[name] = c.Request.Header.Get(name)
	}

	if err := h.billing.HandleWebhookForRail(c.Request.Context(), rail, header, body); err != nil {
		c.Error(err)
		return
	}
	if plainOK {
		c.String(http.StatusOK, "ok")
		return
	}
	httpx.OK(c, "Webhook diproses", nil)
}
