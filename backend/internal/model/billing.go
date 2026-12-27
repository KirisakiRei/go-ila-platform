package model

import (
	"strings"
	"time"
)

// Plan adalah paket langganan yang dijual. Harga berbasis USD cents ($3 = 300)
// dan disalin ke invoice saat terbit sehingga perubahan harga tidak mengubah
// invoice lama (plans/08 §3.3, plans/33).
type Plan struct {
	Code              string    `gorm:"primaryKey;type:varchar(20)" json:"code"`
	Name              string    `gorm:"type:varchar(80);not null" json:"name"`
	PriceUSDCents     int64     `gorm:"not null;default:0;column:price_usd_cents" json:"price_usd_cents"`
	CompareAtUSDCents int64     `gorm:"not null;default:0;column:compare_at_usd_cents" json:"compare_at_usd_cents"`
	Interval          string    `gorm:"type:varchar(20);not null;default:monthly" json:"interval"`
	IsActive          bool      `gorm:"not null;default:true" json:"is_active"`
	IsPublic          bool      `gorm:"not null;default:true" json:"is_public"`
	SortOrder         int       `gorm:"not null;default:0" json:"sort_order"`
	Description       string    `gorm:"type:varchar(255);not null;default:''" json:"description"`
	UpdatedAt         time.Time `json:"updated_at"`
}

// ComputeDiscountPercent menghitung persentase diskon tampilan (dibulatkan ke
// bilangan bulat terdekat) dari harga coret terhadap harga jual aktif.
func ComputeDiscountPercent(compareAtUSDCents, priceUSDCents int64) int {
	if compareAtUSDCents <= 0 || priceUSDCents < 0 || compareAtUSDCents <= priceUSDCents {
		return 0
	}
	diff := compareAtUSDCents - priceUSDCents
	pct := (diff*100 + compareAtUSDCents/2) / compareAtUSDCents
	if pct < 0 {
		return 0
	}
	if pct > 99 {
		return 99
	}
	return int(pct)
}

// TableName menetapkan nama tabel.
func (Plan) TableName() string {
	return "plan"
}

// PlanFeature menyimpan batas dan fitur paket sebagai data, bukan kode.
// Dengan begitu menambah paket tidak perlu mengubah biner.
type PlanFeature struct {
	PlanCode   string `gorm:"type:varchar(20);primaryKey" json:"plan_code"`
	FeatureKey string `gorm:"type:varchar(60);primaryKey" json:"feature_key"`
	Value      string `gorm:"type:varchar(120);not null" json:"value"`
}

// TableName menetapkan nama tabel.
func (PlanFeature) TableName() string {
	return "plan_feature"
}

// Kunci fitur yang dikenali. Nilai disimpan sebagai teks lalu dikonversi
// sesuai kunci saat dibaca (plans/08 §3.2).
const (
	FeatureAccountLimit = "account_limit"
	FeatureMaxSymbols   = "max_symbols"
	FeatureAutoExecute  = "auto_execute"
	FeatureSignalDelay  = "signal_delay_minutes"
	FeatureStrategies   = "strategies"
	FeatureILA3Status   = "ila3_status"
	FeatureReasonAI     = "reason_ai"
	// FeatureMaxTotalRisk membatasi jumlah risiko seluruh akun aktif user,
	// dalam persen. Mencegah user memecah risiko ke banyak akun hingga melewati
	// kendali platform.
	FeatureMaxTotalRisk = "max_total_risk"
	// Kunci fitur restrukturisasi 5 tier (plans/30).
	FeatureMaxCycles               = "max_cycles"
	FeatureMaxSymbolsILA3          = "max_symbols_ila3"
	FeatureMaxDailyTrades          = "max_daily_trades"
	FeatureDailyTradeWarnAt        = "daily_trade_warn_at"
	FeatureLocalConnector          = "local_connector"
	FeatureManagedVPSSlots         = "managed_vps_slots"
	FeatureAIDailyQuota            = "ai_daily_quota"
	FeatureMaxDailySignalsPerCycle = "max_daily_signals_per_cycle"
)

// PriceOverride adalah harga kampanye (USD cents) untuk satu paket.
// Maksimal satu kampanye aktif per paket ditegakkan di service.
type PriceOverride struct {
	Base
	PlanCode      string    `gorm:"type:varchar(20);index;not null" json:"plan_code"`
	PriceUSDCents int64     `gorm:"not null;default:0;column:price_usd_cents" json:"price_usd_cents"`
	StartsAt      time.Time `json:"starts_at"`
	EndsAt        time.Time `json:"ends_at"`
	IsActive      bool      `gorm:"not null;default:true" json:"is_active"`
	Label         string    `gorm:"type:varchar(120);not null;default:''" json:"label"`
	CreatedBy     string    `gorm:"type:varchar(36);not null" json:"created_by"`
	CreatedAt     time.Time `json:"created_at"`
}

// TableName menetapkan nama tabel.
func (PriceOverride) TableName() string {
	return "price_override"
}

// PricingGuard adalah batas bawah harga (USD cents): pengaman agar salah ketik
// diskon tidak menjual paket jauh di bawah harga minimum (plans/14 §6, plans/33).
type PricingGuard struct {
	PlanCode         string    `gorm:"primaryKey;type:varchar(20)" json:"plan_code"`
	MinPriceUSDCents int64     `gorm:"not null;default:0;column:min_price_usd_cents" json:"min_price_usd_cents"`
	UpdatedBy        string    `gorm:"type:varchar(36);not null" json:"updated_by"`
	UpdatedAt        time.Time `json:"updated_at"`
}

// TableName menetapkan nama tabel.
func (PricingGuard) TableName() string {
	return "pricing_guard"
}

// Jenis potongan kupon.
const (
	DiscountPercent = "percent"
	DiscountFixed   = "fixed"
)

// Coupon adalah kode potongan sekali pakai per invoice.
// Untuk discount_type="fixed", DiscountValue bernilai USD cents.
type Coupon struct {
	Base
	Code                   string `gorm:"type:varchar(40);uniqueIndex;not null" json:"code"`
	Description            string `gorm:"type:varchar(255);not null;default:''" json:"description"`
	DiscountType           string `gorm:"type:varchar(10);not null" json:"discount_type"`
	DiscountValue          int64  `gorm:"not null" json:"discount_value"`
	MaxDiscountUSDCents    *int64 `gorm:"column:max_discount_usd_cents" json:"max_discount_usd_cents"`
	MinAmountUSDCents      int64  `gorm:"not null;default:0;column:min_amount_usd_cents" json:"min_amount_usd_cents"`
	AppliesToPlans         string `gorm:"type:varchar(120);not null;default:''" json:"applies_to_plans"`
	FirstPurchaseOnly      bool   `gorm:"not null;default:false" json:"first_purchase_only"`
	AllowFreeCheckout      bool   `gorm:"not null;default:false" json:"allow_free_checkout"`
	RequireVerifiedEmail   bool   `gorm:"not null;default:false" json:"require_verified_email"`
	RequireDiscordLink     bool   `gorm:"not null;default:false" json:"require_discord_link"`
	RequireDiscordMember   bool   `gorm:"not null;default:false" json:"require_discord_member"`
	MinDiscordAgeDays      int    `gorm:"not null;default:0" json:"min_discord_age_days"`
	PreventRepeatFreePromo bool   `gorm:"not null;default:false" json:"prevent_repeat_free_promo"`
	ShowOnPricing          bool   `gorm:"not null;default:false" json:"show_on_pricing"`
	PromoBadge             string `gorm:"type:varchar(60);not null;default:''" json:"promo_badge"`
	// AllowedPairs membatasi pair watchlist selama masa aktif paket promo kupon ini
	// (mis. "XAUUSD:FOREXCOM,BTCUSD,BTCUSDT"). Kosong berarti bebas sesuai kuota tier.
	AllowedPairs string `gorm:"type:varchar(500);not null;default:''" json:"allowed_pairs"`
	// ActivationStartsAt menunda mulainya masa aktif paket saat kupon gratis diklaim
	// di fase pre-register (mis. 2027-01-01 00:00 WIB -> aktif 1 Jan s.d. 1 Feb).
	ActivationStartsAt *time.Time `gorm:"column:activation_starts_at" json:"activation_starts_at,omitempty"`
	// ActivationEndsAt mengunci batas akhir masa aktif paket secara serentak
	// (mis. 2027-02-01 00:00 WIB -> klaim 27 Des maupun 15 Jan sama-sama berakhir 1 Feb).
	ActivationEndsAt *time.Time `gorm:"column:activation_ends_at" json:"activation_ends_at,omitempty"`
	StartsAt         time.Time  `json:"starts_at"`
	EndsAt           time.Time  `json:"ends_at"`
	MaxRedemptions   int        `gorm:"not null;default:0" json:"max_redemptions"`
	MaxPerUser       int        `gorm:"not null;default:1" json:"max_per_user"`
	IsActive         bool       `gorm:"not null;default:true" json:"is_active"`
	CreatedBy        string     `gorm:"type:varchar(36);not null" json:"created_by"`
	CreatedAt        time.Time  `json:"created_at"`
}

// TableName menetapkan nama tabel.
func (Coupon) TableName() string {
	return "coupon"
}

// PromoPairRule adalah satu entri aturan pair promo (mis. XAUUSD:FOREXCOM atau BTCUSD).
type PromoPairRule struct {
	Symbol     string
	FeedSource string
}

// PromoPairRestriction merepresentasikan pembatasan watchlist sementara yang
// aktif dari klaim kupon promo hingga masa promo berakhir atau user membeli paket berbayar.
type PromoPairRestriction struct {
	CouponCode   string
	AllowedPairs []string
	LockedUntil  *time.Time
	Rules        []PromoPairRule
}

// ParseAllowedPairs mem-parsing daftar pair dipisah koma ("XAUUSD:FOREXCOM,BTCUSD,BTCUSDT")
// menjadi aturan terstruktur + daftar string kanonik tanpa duplikat.
func ParseAllowedPairs(raw string) ([]PromoPairRule, []string) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	parts := strings.Split(raw, ",")
	rules := make([]PromoPairRule, 0, len(parts))
	canonical := make([]string, 0, len(parts))
	seen := make(map[string]struct{}, len(parts))
	for _, part := range parts {
		token := strings.TrimSpace(part)
		if token == "" {
			continue
		}
		sym := token
		feed := ""
		if idx := strings.Index(token, ":"); idx >= 0 {
			sym = strings.TrimSpace(token[:idx])
			feed = strings.TrimSpace(token[idx+1:])
		}
		sym = strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(sym, "/", ""), "-", ""))
		feed = strings.ToUpper(feed)
		if sym == "" {
			continue
		}
		key := sym
		if feed != "" {
			key = sym + ":" + feed
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		rules = append(rules, PromoPairRule{Symbol: sym, FeedSource: feed})
		canonical = append(canonical, key)
	}
	return rules, canonical
}

// Matches memeriksa apakah pasangan (symbol, feedSource) diizinkan oleh aturan promo.
func (r *PromoPairRestriction) Matches(symbol, feedSource string) bool {
	if r == nil || len(r.Rules) == 0 {
		return true
	}
	sym := strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(symbol), "/", ""), "-", ""))
	feed := strings.ToUpper(strings.TrimSpace(feedSource))
	for _, rule := range r.Rules {
		if rule.Symbol != sym {
			continue
		}
		if rule.FeedSource == "" || feed == "" || strings.EqualFold(rule.FeedSource, feed) {
			return true
		}
	}
	return false
}

// CouponRedemption mencatat pemakaian kupon oleh satu user.
//
// Unik (coupon_id, user_id) menegakkan aturan "satu kali per user" di tingkat
// basis data, bukan hanya lewat hitungan: dua checkout bersamaan tidak bisa
// memakai kupon yang sama dua kali (plans/14 §5).
type CouponRedemption struct {
	ID               string    `gorm:"primaryKey;type:varchar(36)" json:"id"`
	CouponID         string    `gorm:"type:varchar(36);not null;uniqueIndex:uq_coupon_user" json:"coupon_id"`
	UserID           string    `gorm:"type:varchar(36);not null;uniqueIndex:uq_coupon_user" json:"user_id"`
	DiscordUserID    string    `gorm:"type:varchar(32);index;not null;default:''" json:"discord_user_id"`
	IsFreeCheckout   bool      `gorm:"not null;default:false;index" json:"is_free_checkout"`
	InvoiceID        string    `gorm:"type:varchar(36);index;not null" json:"invoice_id"`
	DiscountUSDCents int64     `gorm:"not null;default:0;column:discount_usd_cents" json:"discount_usd_cents"`
	RedeemedAt       time.Time `json:"redeemed_at"`
}

// TableName menetapkan nama tabel.
func (CouponRedemption) TableName() string {
	return "coupon_redemption"
}

// CreditBalance adalah saldo kredit pengguna dalam USD cents. Nilainya tidak boleh negatif.
type CreditBalance struct {
	UserID          string    `gorm:"primaryKey;type:varchar(36)" json:"user_id"`
	BalanceUSDCents int64     `gorm:"not null;default:0;column:balance_usd_cents" json:"balance_usd_cents"`
	UpdatedAt       time.Time `json:"updated_at"`
}

// TableName menetapkan nama tabel.
func (CreditBalance) TableName() string {
	return "credit_balance"
}

// Jenis baris buku besar kredit.
const (
	CreditKindCode   = "code"
	CreditKindManual = "manual"
	CreditKindUsed   = "used"
	CreditKindRefund = "refund"
)

// CreditCode adalah voucher saldo (USD cents) yang bisa ditukar pengguna.
// Nilainya dipakai sekali per kode per pengguna (plans/14 §5).
type CreditCode struct {
	Base
	Code           string    `gorm:"type:varchar(40);uniqueIndex;not null" json:"code"`
	AmountUSDCents int64     `gorm:"not null;default:0;column:amount_usd_cents" json:"amount_usd_cents"`
	MaxRedemptions int       `gorm:"not null;default:1" json:"max_redemptions"`
	MaxPerUser     int       `gorm:"not null;default:1" json:"max_per_user"`
	StartsAt       time.Time `json:"starts_at"`
	EndsAt         time.Time `json:"ends_at"`
	IsActive       bool      `gorm:"not null;default:true" json:"is_active"`
	CreatedBy      string    `gorm:"type:varchar(36);not null" json:"created_by"`
	CreatedAt      time.Time `json:"created_at"`
}

// TableName menetapkan nama tabel.
func (CreditCode) TableName() string {
	return "credit_code"
}

// CreditRedemption mencatat penukaran kode kredit oleh satu pengguna.
// Unik (code_id, user_id) mencegah kode yang sama dipakai dua kali.
type CreditRedemption struct {
	ID             string    `gorm:"primaryKey;type:varchar(36)" json:"id"`
	CodeID         string    `gorm:"type:varchar(36);uniqueIndex:uq_credit_redeem;not null" json:"code_id"`
	UserID         string    `gorm:"type:varchar(36);uniqueIndex:uq_credit_redeem;not null" json:"user_id"`
	AmountUSDCents int64     `gorm:"not null;default:0;column:amount_usd_cents" json:"amount_usd_cents"`
	RedeemedAt     time.Time `json:"redeemed_at"`
}

// TableName menetapkan nama tabel.
func (CreditRedemption) TableName() string {
	return "credit_redemption"
}

// CreditTransaction adalah buku besar kredit (USD cents). Setiap perubahan saldo
// wajib punya baris di sini dalam transaksi DB yang sama (plans/12 §5.7).
type CreditTransaction struct {
	ID                   string    `gorm:"primaryKey;type:varchar(36)" json:"id"`
	UserID               string    `gorm:"type:varchar(36);index;not null" json:"user_id"`
	DeltaUSDCents        int64     `gorm:"not null;default:0;column:delta_usd_cents" json:"delta_usd_cents"`
	BalanceAfterUSDCents int64     `gorm:"not null;default:0;column:balance_after_usd_cents" json:"balance_after_usd_cents"`
	Kind                 string    `gorm:"type:varchar(20);not null" json:"kind"`
	InvoiceID            *string   `gorm:"type:varchar(36)" json:"invoice_id"`
	Reason               string    `gorm:"type:varchar(255);not null;default:''" json:"reason"`
	ActorID              *string   `gorm:"type:varchar(36)" json:"actor_id"`
	CreatedAt            time.Time `json:"created_at"`
}

// TableName menetapkan nama tabel.
func (CreditTransaction) TableName() string {
	return "credit_transaction"
}
