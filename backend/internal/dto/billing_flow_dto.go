package dto

import "ila/backend/internal/payment"

// CheckoutRequest adalah permintaan membuat tagihan.
type CheckoutRequest struct {
	PlanCode      string `json:"plan_code" binding:"required,max=20"`
	CouponCode    string `json:"coupon_code" binding:"omitempty,max=40"`
	UseCredit     bool   `json:"use_credit"`
	PaymentMethod string `json:"payment_method" binding:"omitempty,max=30"`
}

// CheckoutResult adalah data pembayaran yang dikembalikan ke pengguna.
// Untuk QRIS/VA direct API (Duitku), UI menampilkan qr_string atau va_number
// langsung tanpa redirect ke halaman luar. Untuk Crypto (OxaPay Hosted Invoice),
// UI mengarahkan atau menyediakan tombol ke payment_url.
type CheckoutResult struct {
	InvoiceNumber   string   `json:"invoice_number"`
	Rail            string   `json:"rail"`
	PayableCurrency string   `json:"payable_currency"`
	TotalUSDCents   int64    `json:"total_usd_cents"`
	FXRate          float64  `json:"fx_rate,omitempty"`
	TotalIDR        int64    `json:"total_idr,omitempty"`
	FeeIDR          int64    `json:"fee_idr,omitempty"`
	PaymentMethod   string   `json:"payment_method,omitempty"`
	Reference       string   `json:"reference,omitempty"`
	PaymentURL      string   `json:"payment_url,omitempty"`
	VANumber        string   `json:"va_number,omitempty"`
	QRString        string   `json:"qr_string,omitempty"`
	ExpiresAt       TimePair `json:"expires_at"`
	Status          string   `json:"status"`
}

// InvoiceItem adalah satu tagihan di riwayat pengguna.
type InvoiceItem struct {
	ID                string    `json:"id"`
	Number            string    `json:"number"`
	PlanCode          string    `json:"plan_code"`
	BillingAction     string    `json:"billing_action,omitempty"`
	ReplacedPlanCode  string    `json:"replaced_plan_code,omitempty"`
	Rail              string    `json:"rail"`
	PayableCurrency   string    `json:"payable_currency"`
	AmountUSDCents    int64     `json:"amount_usd_cents"`
	ProrationUSDCents int64     `json:"proration_usd_cents,omitempty"`
	DiscountUSDCents  int64     `json:"discount_usd_cents"`
	CreditUSDCents    int64     `json:"credit_usd_cents"`
	TotalUSDCents     int64     `json:"total_usd_cents"`
	FXRate            float64   `json:"fx_rate,omitempty"`
	TotalIDR          int64     `json:"total_idr,omitempty"`
	FeeIDR            int64     `json:"fee_idr,omitempty"`
	Status            string    `json:"status"`
	CouponCode        string    `json:"coupon_code,omitempty"`
	Gateway           string    `json:"gateway,omitempty"`
	GatewayRef        string    `json:"gateway_ref,omitempty"`
	PaymentMethod     string    `json:"payment_method,omitempty"`
	PaymentURL        string    `json:"payment_url,omitempty"`
	VANumber          string    `json:"va_number,omitempty"`
	QRString          string    `json:"qr_string,omitempty"`
	PeriodStart       *TimePair `json:"period_start,omitempty"`
	PeriodEnd         *TimePair `json:"period_end,omitempty"`
	CreatedAt         TimePair  `json:"created_at"`
	PaidAt            *TimePair `json:"paid_at,omitempty"`
	ExpiresAt         TimePair  `json:"expires_at"`
}

// SubscriptionItem adalah langganan aktif pengguna.
type SubscriptionItem struct {
	PlanCode          string    `json:"plan_code"`
	Status            string    `json:"status"`
	PeriodStart       TimePair  `json:"period_start"`
	PeriodEnd         TimePair  `json:"period_end"`
	CancelAtEnd       bool      `json:"cancel_at_period_end"`
	ScheduledPlanCode string    `json:"scheduled_plan_code,omitempty"`
	ScheduledPlanName string    `json:"scheduled_plan_name,omitempty"`
	ScheduledAt       *TimePair `json:"scheduled_at,omitempty"`
}

// ScheduleDowngradeRequest menjadwalkan perpindahan ke paket lebih rendah
// setelah periode langganan berjalan selesai.
type ScheduleDowngradeRequest struct {
	PlanCode string `json:"plan_code" binding:"required,max=20"`
}

// ManualPaymentRequest mencatat pembayaran manual oleh admin (dalam sen USD).
type ManualPaymentRequest struct {
	AmountUSDCents int64  `json:"amount_usd_cents" binding:"required,min=1"`
	Note           string `json:"note" binding:"required,max=500"`
}

// RefundRequest mencatat refund manual (dalam sen USD).
type RefundRequest struct {
	PaymentID      string `json:"payment_id" binding:"max=36"`
	AmountUSDCents int64  `json:"amount_usd_cents" binding:"required,min=1"`
	Reason         string `json:"reason" binding:"required,max=500"`
	// GatewayRef adalah nomor bukti transfer balik dari gateway/bank.
	GatewayRef string `json:"gateway_ref" binding:"max=120"`
}

// AdminInvoiceItem adalah tagihan sebagaimana dilihat admin.
type AdminInvoiceItem struct {
	ID                string    `json:"id"`
	Number            string    `json:"number"`
	UserID            string    `json:"user_id"`
	UserName          string    `json:"user_name,omitempty"`
	UserEmail         string    `json:"user_email"`
	PlanCode          string    `json:"plan_code"`
	BillingAction     string    `json:"billing_action,omitempty"`
	ReplacedPlanCode  string    `json:"replaced_plan_code,omitempty"`
	Rail              string    `json:"rail"`
	PayableCurrency   string    `json:"payable_currency"`
	AmountUSDCents    int64     `json:"amount_usd_cents"`
	ProrationUSDCents int64     `json:"proration_usd_cents,omitempty"`
	DiscountUSDCents  int64     `json:"discount_usd_cents"`
	CreditUSDCents    int64     `json:"credit_usd_cents"`
	TotalUSDCents     int64     `json:"total_usd_cents"`
	FXRate            float64   `json:"fx_rate,omitempty"`
	AmountIDR         int64     `json:"amount_idr,omitempty"`
	DiscountIDR       int64     `json:"discount_idr,omitempty"`
	CreditIDR         int64     `json:"credit_idr,omitempty"`
	FeeIDR            int64     `json:"fee_idr,omitempty"`
	TotalIDR          int64     `json:"total_idr,omitempty"`
	Status            string    `json:"status"`
	CouponCode        string    `json:"coupon_code,omitempty"`
	Gateway           string    `json:"gateway,omitempty"`
	GatewayRef        string    `json:"gateway_ref,omitempty"`
	PaymentMethod     string    `json:"payment_method,omitempty"`
	PaymentURL        string    `json:"payment_url,omitempty"`
	VANumber          string    `json:"va_number,omitempty"`
	PaymentID         string    `json:"payment_id,omitempty"`
	PeriodStart       TimePair  `json:"period_start"`
	PeriodEnd         TimePair  `json:"period_end"`
	CreatedAt         TimePair  `json:"created_at"`
	PaidAt            *TimePair `json:"paid_at,omitempty"`
	ExpiresAt         TimePair  `json:"expires_at"`
}

// AdminRailStatus menampilkan status satu rail pembayaran (fiat atau crypto).
type AdminRailStatus struct {
	Rail        string `json:"rail"`
	Provider    string `json:"provider"`
	Env         string `json:"env"`
	Ready       bool   `json:"ready"`
	IsSandbox   bool   `json:"is_sandbox"`
	CallbackURL string `json:"callback_url,omitempty"`
}

// AdminGatewayOverview menampilkan status gateway aktif (fiat & crypto), kurs live,
// dan daftar kanal bayar di panel admin.
type AdminGatewayOverview struct {
	Provider    string                        `json:"provider"`
	Env         string                        `json:"env"`
	Ready       bool                          `json:"ready"`
	IsSandbox   bool                          `json:"is_sandbox"`
	CallbackURL string                        `json:"callback_url,omitempty"`
	FXRate      float64                       `json:"fx_rate,omitempty"`
	FXSource    string                        `json:"fx_source,omitempty"`
	Fiat        *AdminRailStatus              `json:"fiat,omitempty"`
	Crypto      *AdminRailStatus              `json:"crypto,omitempty"`
	Methods     []payment.PaymentMethodOption `json:"methods"`
}

// AdminSandboxCheckoutRequest membuat transaksi uji coba sandbox khusus dari panel admin
// untuk rail fiat (Duitku) maupun crypto (OxaPay).
type AdminSandboxCheckoutRequest struct {
	Rail           string `json:"rail" binding:"omitempty,oneof=fiat crypto"`
	AmountUSDCents int64  `json:"amount_usd_cents" binding:"omitempty,min=100,max=500000"`
	AmountIDR      int64  `json:"amount_idr" binding:"omitempty,min=10000,max=50000000"`
	PaymentMethod  string `json:"payment_method" binding:"required,max=30"`
	CustomerEmail  string `json:"customer_email" binding:"omitempty,email,max=160"`
	CustomerName   string `json:"customer_name" binding:"omitempty,max=100"`
}

// AdminSandboxStatusResponse melaporkan hasil cek status transaksi sandbox langsung dari gateway.
type AdminSandboxStatusResponse struct {
	Rail           string `json:"rail"`
	OrderID        string `json:"order_id"`
	Reference      string `json:"reference,omitempty"`
	AmountUSDCents int64  `json:"amount_usd_cents,omitempty"`
	AmountIDR      int64  `json:"amount_idr,omitempty"`
	FeeIDR         int64  `json:"fee_idr,omitempty"`
	Status         string `json:"status"`
	RawStatus      string `json:"raw_status"`
	StatusMessage  string `json:"status_message,omitempty"`
}
