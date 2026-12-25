package dto

// RevenueDay adalah arus kas satu hari dalam zona waktu WIB.
type RevenueDay struct {
	Date           string `json:"date"`
	PaidUSDCents   int64  `json:"paid_usd_cents"`
	RefundUSDCents int64  `json:"refund_usd_cents"`
	NetUSDCents    int64  `json:"net_usd_cents"`
	Count          int64  `json:"count"`
}

// RevenuePlanRow merangkum pemasukan invoice berbayar per paket.
type RevenuePlanRow struct {
	PlanCode     string `json:"plan_code"`
	Count        int64  `json:"count"`
	PaidUSDCents int64  `json:"paid_usd_cents"`
	TotalIDR     int64  `json:"total_idr"`
}

// RevenueActionRow memisahkan transaksi baru, perpanjangan, upgrade, dan klaim gratis.
type RevenueActionRow struct {
	Action       string `json:"action"`
	Count        int64  `json:"count"`
	PaidUSDCents int64  `json:"paid_usd_cents"`
}

// RevenueRailRow memisahkan transaksi berdasarkan jalur pembayaran (fiat vs kripto).
type RevenueRailRow struct {
	Rail         string `json:"rail"`
	Count        int64  `json:"count"`
	PaidUSDCents int64  `json:"paid_usd_cents"`
	TotalIDR     int64  `json:"total_idr"`
}

// RevenueReport adalah laporan pendapatan dan arus kas pada satu rentang WIB.
type RevenueReport struct {
	From             TimePair           `json:"from"`
	To               TimePair           `json:"to"`
	GrossUSDCents    int64              `json:"gross_usd_cents"`
	RefundUSDCents   int64              `json:"refund_usd_cents"`
	NetUSDCents      int64              `json:"net_usd_cents"`
	GrossIDR         int64              `json:"gross_idr"`
	RefundIDR        int64              `json:"refund_idr"`
	NetIDR           int64              `json:"net_idr"`
	PaidInvoiceCount int64              `json:"paid_invoice_count"`
	FreePromoCount   int64              `json:"free_promo_count"`
	Daily            []RevenueDay       `json:"daily"`
	ByPlan           []RevenuePlanRow   `json:"by_plan"`
	ByAction         []RevenueActionRow `json:"by_action"`
	ByRail           []RevenueRailRow   `json:"by_rail"`
}

// TierBreakdownItem merangkum jumlah pengguna aktif pada satu paket saat ini.
type TierBreakdownItem struct {
	Tier           string `json:"tier"`
	Total          int64  `json:"total"`
	BillingActive  int64  `json:"billing_active"`
	InviteOrManual int64  `json:"invite_or_manual"`
}

// RegistrationSourceBreakdown memecah total pengguna berdasarkan sumber pendaftaran.
type RegistrationSourceBreakdown struct {
	PreRegister        int64 `json:"pre_register"`
	PreRegisterClaimed int64 `json:"pre_register_claimed"`
	Invite             int64 `json:"invite"`
	Public             int64 `json:"public"`
}

// SubscriptionHealthBreakdown menyajikan kesehatan langganan berbayar saat ini.
type SubscriptionHealthBreakdown struct {
	Active             int64   `json:"active"`
	Scheduled          int64   `json:"scheduled"`
	Grace              int64   `json:"grace"`
	ScheduledDowngrade int64   `json:"scheduled_downgrade"`
	NotRenewed         int64   `json:"not_renewed"`
	NotRenewedInPeriod int64   `json:"not_renewed_in_period"`
	ChurnRatePercent   float64 `json:"churn_rate_percent"`
}

// CustomerReport adalah ringkasan basis pengguna, paket, sumber pendaftaran, dan retensi.
type CustomerReport struct {
	From          TimePair                    `json:"from"`
	To            TimePair                    `json:"to"`
	TotalUsers    int64                       `json:"total_users"`
	NewUsers      int64                       `json:"new_users"`
	PaidUsers     int64                       `json:"paid_users"`
	Canceled      int64                       `json:"canceled"`
	TrialStarted  int64                       `json:"trial_started"`
	TierBreakdown []TierBreakdownItem         `json:"tier_breakdown"`
	Sources       RegistrationSourceBreakdown `json:"sources"`
	Subscriptions SubscriptionHealthBreakdown `json:"subscriptions"`
}

// CouponUsageItem adalah pemakaian satu kupon pada periode terpilih.
type CouponUsageItem struct {
	Code             string `json:"code"`
	Uses             int64  `json:"uses"`
	FreeUses         int64  `json:"free_uses"`
	DiscountUSDCents int64  `json:"discount_usd_cents"`
}

// CouponReport adalah laporan pemakaian kupon.
type CouponReport struct {
	From  TimePair          `json:"from"`
	To    TimePair          `json:"to"`
	Items []CouponUsageItem `json:"items"`
}

// OperationReport adalah ringkasan operasional: eksekusi dan notifikasi.
type OperationReport struct {
	From                TimePair `json:"from"`
	To                  TimePair `json:"to"`
	PositionsOpened     int64    `json:"positions_opened"`
	PositionsClosed     int64    `json:"positions_closed"`
	PositionsDryRun     int64    `json:"positions_dry_run"`
	NotificationsSent   int64    `json:"notifications_sent"`
	NotificationsFailed int64    `json:"notifications_failed"`
}
