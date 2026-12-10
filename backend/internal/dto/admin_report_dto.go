package dto

// RevenueDay adalah pendapatan satu hari dalam sen USD.
type RevenueDay struct {
	Date           string `json:"date"`
	PaidUSDCents   int64  `json:"paid_usd_cents"`
	RefundUSDCents int64  `json:"refund_usd_cents"`
	Count          int64  `json:"count"`
}

// RevenueReport adalah laporan pendapatan pada satu rentang dalam sen USD.
type RevenueReport struct {
	From           TimePair     `json:"from"`
	To             TimePair     `json:"to"`
	GrossUSDCents  int64        `json:"gross_usd_cents"`
	RefundUSDCents int64        `json:"refund_usd_cents"`
	NetUSDCents    int64        `json:"net_usd_cents"`
	Daily          []RevenueDay `json:"daily"`
}

// CustomerReport adalah ringkasan pelanggan.
type CustomerReport struct {
	From         TimePair `json:"from"`
	To           TimePair `json:"to"`
	NewUsers     int64    `json:"new_users"`
	PaidUsers    int64    `json:"paid_users"`
	Canceled     int64    `json:"canceled"`
	TrialStarted int64    `json:"trial_started"`
}

// CouponUsageItem adalah pemakaian satu kupon.
type CouponUsageItem struct {
	Code             string `json:"code"`
	Uses             int64  `json:"uses"`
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
