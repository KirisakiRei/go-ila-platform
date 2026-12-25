package dto

// PreRegisterPlanOption adalah satu pilihan paket Plus pada Pre-Launch Lobby
// (mis. Plus 2 akun atau Plus 3 akun) dengan bulan pertama $0 dan harga normal bulan berikutnya.
type PreRegisterPlanOption struct {
	Code                 string             `json:"code"`
	Name                 string             `json:"name"`
	MaxAccounts          int                `json:"max_accounts"`
	PromoPriceUSDCents   int64              `json:"promo_price_usd_cents"`
	RenewalPriceUSDCents int64              `json:"renewal_price_usd_cents"`
	Interval             string             `json:"interval"`
	Eligible             bool               `json:"eligible"`
	Eligibility          *CouponEligibility `json:"eligibility,omitempty"`
}

// PreRegisterStatusResponse menyajikan seluruh keadaan Pre-Launch Lobby untuk user yang login.
type PreRegisterStatusResponse struct {
	AccessMode         string                  `json:"access_mode"`
	ServerTime         TimePair                `json:"server_time"`
	LaunchAt           *TimePair               `json:"launch_at,omitempty"`
	CouponConfigured   bool                    `json:"coupon_configured"`
	CouponCode         string                  `json:"coupon_code,omitempty"`
	PromoBadge         string                  `json:"promo_badge,omitempty"`
	PromoDescription   string                  `json:"promo_description,omitempty"`
	MaxRedemptions     int                     `json:"max_redemptions"`
	RemainingQuota     int                     `json:"remaining_quota"`
	ActivationStartsAt *TimePair               `json:"activation_starts_at,omitempty"`
	ActivationEndsAt   *TimePair               `json:"activation_ends_at,omitempty"`
	EmailVerified      bool                    `json:"email_verified"`
	Discord            *DiscordLinkStatus      `json:"discord,omitempty"`
	Claimed            bool                    `json:"claimed"`
	ClaimedPlanCode    string                  `json:"claimed_plan_code,omitempty"`
	ClaimedPlanName    string                  `json:"claimed_plan_name,omitempty"`
	ClaimedPeriodStart *TimePair               `json:"claimed_period_start,omitempty"`
	ClaimedPeriodEnd   *TimePair               `json:"claimed_period_end,omitempty"`
	Plans              []PreRegisterPlanOption `json:"plans"`
}

// PreRegisterClaimRequest memilih paket Plus yang ingin dikunci slot gratis 1 bulannya.
type PreRegisterClaimRequest struct {
	PlanCode string `json:"plan_code" binding:"required,max=32"`
}

// PreRegisterClaimResponse mengembalikan konfirmasi slot pra-peluncuran yang sudah terkunci.
type PreRegisterClaimResponse struct {
	AlreadyClaimed bool      `json:"already_claimed"`
	PlanCode       string    `json:"plan_code"`
	PlanName       string    `json:"plan_name"`
	InvoiceNumber  string    `json:"invoice_number,omitempty"`
	PeriodStart    *TimePair `json:"period_start,omitempty"`
	PeriodEnd      *TimePair `json:"period_end,omitempty"`
}
