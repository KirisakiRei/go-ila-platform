package handler

import (
	"context"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"ila/backend/internal/authz"
	"ila/backend/internal/dto"
	"ila/backend/internal/middleware"
	"ila/backend/internal/service"
	"ila/backend/pkg/httpx"
)

// AdminBillingHandler adalah pintu HTTP pengelolaan uang.
type AdminBillingHandler struct {
	billing service.AdminBillingService
}

// NewAdminBillingHandler merangkai handler uang.
func NewAdminBillingHandler(billing service.AdminBillingService) *AdminBillingHandler {
	return &AdminBillingHandler{billing: billing}
}

func (h *AdminBillingHandler) actor(c *gin.Context) service.AdminActor {
	return service.AdminActor{
		ID:        middleware.CurrentUserID(c),
		RequestID: c.GetString(middleware.ContextRequestID),
	}
}

// Register memasang route paket, kupon, dan kredit.
func (h *AdminBillingHandler) Register(g *gin.RouterGroup, guard AdminGuard) {
	g.GET("/plans", guard(http.MethodGet, "/plans", authz.BillingView), h.Plans)
	g.PATCH("/plans/:code", guard(http.MethodPatch, "/plans/:code", authz.BillingPlan), h.UpdatePlan)
	g.PUT("/plans/:code/guard", guard(http.MethodPut, "/plans/:code/guard", authz.BillingPlan), h.SetGuard)

	g.GET("/coupons", guard(http.MethodGet, "/coupons", authz.BillingView), h.Coupons)
	g.POST("/coupons", guard(http.MethodPost, "/coupons", authz.BillingVoucher), h.CreateCoupon)
	g.PATCH("/coupons/:id", guard(http.MethodPatch, "/coupons/:id", authz.BillingVoucher), h.UpdateCoupon)
	g.POST("/coupons/:id/disable", guard(http.MethodPost, "/coupons/:id/disable", authz.BillingVoucher), h.DisableCoupon)

	g.GET("/users/:id/credit", guard(http.MethodGet, "/users/:id/credit", authz.BillingView), h.Credit)
	g.POST("/users/:id/credit", guard(http.MethodPost, "/users/:id/credit", authz.BillingVoucher), h.AdjustCredit)

	g.GET("/credit-codes", guard(http.MethodGet, "/credit-codes", authz.BillingView), h.CreditCodes)
	g.POST("/credit-codes", guard(http.MethodPost, "/credit-codes", authz.BillingVoucher), h.CreateCreditCode)
	g.POST("/credit-codes/:id/disable", guard(http.MethodPost, "/credit-codes/:id/disable", authz.BillingVoucher), h.DisableCreditCode)

	g.GET("/invoices", guard(http.MethodGet, "/invoices", authz.BillingView), h.Invoices)
	g.POST("/invoices/:id/mark-paid", guard(http.MethodPost, "/invoices/:id/mark-paid", authz.BillingManual), h.MarkPaid)
	g.POST("/invoices/:id/refund", guard(http.MethodPost, "/invoices/:id/refund", authz.BillingRefund), h.Refund)
	g.GET("/payment-gateway/overview", guard(http.MethodGet, "/payment-gateway/overview", authz.BillingView), h.GatewayOverview)
	g.POST("/payment-gateway/sandbox-checkout", guard(http.MethodPost, "/payment-gateway/sandbox-checkout", authz.BillingManual), h.SandboxCheckout)
	g.GET("/payment-gateway/sandbox-status/:orderId", guard(http.MethodGet, "/payment-gateway/sandbox-status/:orderId", authz.BillingView), h.SandboxStatus)
}

// Plans menangani GET /api/v1/admin/plans.
func (h *AdminBillingHandler) Plans(c *gin.Context) {
	plans, err := h.billing.Plans(c.Request.Context())
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Daftar paket", plans)
}

// UpdatePlan menangani PATCH /api/v1/admin/plans/:code.
func (h *AdminBillingHandler) UpdatePlan(c *gin.Context) {
	var req dto.PlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.billing.UpdatePlan(c.Request.Context(), h.actor(c), c.Param("code"), req); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Paket diperbarui", nil)
}

// SetGuard menangani PUT /api/v1/admin/plans/:code/guard.
func (h *AdminBillingHandler) SetGuard(c *gin.Context) {
	var req dto.GuardRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.billing.SetGuard(c.Request.Context(), h.actor(c), c.Param("code"), req); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Batas bawah harga diperbarui", nil)
}

// Coupons menangani GET /api/v1/admin/coupons.
func (h *AdminBillingHandler) Coupons(c *gin.Context) {
	q := parseAdminPagination(c)
	items, err := h.billing.Coupons(c.Request.Context(), c.Query("status"), c.Query("q"))
	if err != nil {
		c.Error(err)
		return
	}
	paged, meta := paginateSlice(items, q)
	httpx.OKWithMeta(c, "Daftar kupon", paged, meta)
}

// CreateCoupon menangani POST /api/v1/admin/coupons.
func (h *AdminBillingHandler) CreateCoupon(c *gin.Context) {
	var req dto.CouponRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	item, err := h.billing.CreateCoupon(c.Request.Context(), h.actor(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.Created(c, "Kupon dibuat", item)
}

// UpdateCoupon menangani PATCH /api/v1/admin/coupons/:id.
func (h *AdminBillingHandler) UpdateCoupon(c *gin.Context) {
	var req dto.CouponRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.billing.UpdateCoupon(c.Request.Context(), h.actor(c), c.Param("id"), req); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kupon diperbarui", nil)
}

// DisableCoupon menangani POST /api/v1/admin/coupons/:id/disable.
func (h *AdminBillingHandler) DisableCoupon(c *gin.Context) {
	var req struct {
		Reason string `json:"reason" binding:"max=500"`
	}
	_ = c.ShouldBindJSON(&req)
	if err := h.billing.DisableCoupon(c.Request.Context(), h.actor(c), c.Param("id"), req.Reason); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kupon dihentikan", nil)
}

// Credit menangani GET /api/v1/admin/users/:id/credit.
func (h *AdminBillingHandler) Credit(c *gin.Context) {
	summary, err := h.billing.CreditSummary(c.Request.Context(), h.actor(c), c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Saldo kredit", summary)
}

// AdjustCredit menangani POST /api/v1/admin/users/:id/credit.
func (h *AdminBillingHandler) AdjustCredit(c *gin.Context) {
	var req dto.CreditRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	summary, err := h.billing.AdjustCredit(c.Request.Context(), h.actor(c), c.Param("id"), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kredit disesuaikan", summary)
}

// CreditCodes menangani GET /api/v1/admin/credit-codes.
func (h *AdminBillingHandler) CreditCodes(c *gin.Context) {
	q := parseAdminPagination(c)
	items, err := h.billing.CreditCodes(c.Request.Context(), c.Query("status"), c.Query("q"))
	if err != nil {
		c.Error(err)
		return
	}
	paged, meta := paginateSlice(items, q)
	httpx.OKWithMeta(c, "Daftar kode kredit", paged, meta)
}

// CreateCreditCode menangani POST /api/v1/admin/credit-codes.
func (h *AdminBillingHandler) CreateCreditCode(c *gin.Context) {
	var req dto.CreditCodeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	item, err := h.billing.CreateCreditCode(c.Request.Context(), h.actor(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.Created(c, "Kode kredit dibuat", item)
}

// DisableCreditCode menangani POST /api/v1/admin/credit-codes/:id/disable.
func (h *AdminBillingHandler) DisableCreditCode(c *gin.Context) {
	var req struct {
		Reason string `json:"reason" binding:"max=500"`
	}
	_ = c.ShouldBindJSON(&req)
	if err := h.billing.DisableCreditCode(c.Request.Context(), h.actor(c), c.Param("id"), req.Reason); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Kode kredit dihentikan", nil)
}

// Invoices menangani GET /api/v1/admin/invoices.
func (h *AdminBillingHandler) Invoices(c *gin.Context) {
	q := parseAdminPagination(c)
	if pagedSvc, ok := h.billing.(interface {
		InvoicesPaged(ctx context.Context, status, q string, page dto.PaginationQuery) ([]dto.AdminInvoiceItem, dto.PaginationMeta, error)
	}); ok {
		items, meta, err := pagedSvc.InvoicesPaged(c.Request.Context(), c.Query("status"), c.Query("q"), q)
		if err != nil {
			c.Error(err)
			return
		}
		httpx.OKWithMeta(c, "Daftar invoice", items, meta)
		return
	}
	items, err := h.billing.Invoices(c.Request.Context(), c.Query("status"), c.Query("q"), 100)
	if err != nil {
		c.Error(err)
		return
	}
	paged, meta := paginateSlice(items, q)
	httpx.OKWithMeta(c, "Daftar invoice", paged, meta)
}

// MarkPaid menangani POST /api/v1/admin/invoices/:id/mark-paid.
func (h *AdminBillingHandler) MarkPaid(c *gin.Context) {
	var req dto.ManualPaymentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.billing.MarkInvoicePaid(c.Request.Context(), h.actor(c), c.Param("id"), req); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Pembayaran manual dicatat", nil)
}

// Refund menangani POST /api/v1/admin/invoices/:id/refund.
func (h *AdminBillingHandler) Refund(c *gin.Context) {
	var req dto.RefundRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	if err := h.billing.RefundPayment(c.Request.Context(), h.actor(c), c.Param("id"), req); err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Refund dicatat", nil)
}

// GatewayOverview menangani GET /api/v1/admin/payment-gateway/overview?amount_usd_cents=300.
func (h *AdminBillingHandler) GatewayOverview(c *gin.Context) {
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
	out, err := h.billing.PaymentGatewayOverview(c.Request.Context(), amountUSDCents)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Ringkasan gateway pembayaran", out)
}

// SandboxCheckout menangani POST /api/v1/admin/payment-gateway/sandbox-checkout.
func (h *AdminBillingHandler) SandboxCheckout(c *gin.Context) {
	var req dto.AdminSandboxCheckoutRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.Error(httpx.WrapValidation(err.Error()))
		return
	}
	res, err := h.billing.CreateSandboxPayment(c.Request.Context(), h.actor(c), req)
	if err != nil {
		c.Error(err)
		return
	}
	httpx.Created(c, "Transaksi sandbox dibuat", res)
}

// SandboxStatus menangani GET /api/v1/admin/payment-gateway/sandbox-status/:orderId?rail=fiat|crypto.
func (h *AdminBillingHandler) SandboxStatus(c *gin.Context) {
	res, err := h.billing.CheckSandboxStatus(c.Request.Context(), c.Param("orderId"), c.Query("rail"))
	if err != nil {
		c.Error(err)
		return
	}
	httpx.OK(c, "Status transaksi sandbox", res)
}
