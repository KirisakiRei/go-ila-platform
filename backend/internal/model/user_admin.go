package model

import (
	"strings"
	"time"
)

// Status akun pengguna. Nilainya dipakai middleware sesi dan Runner.
const (
	UserStatusActive    = "active"
	UserStatusSuspended = "suspended"
	UserStatusBanned    = "banned"
	UserStatusDeleted   = "deleted"
)

// Tier langganan: Free bawaan, Basic dan varian Plus (2/3/5/10 akun) paket
// publik, Ultimate dipertahankan sebagai legacy non-publik, dan Pioneer paket
// privat khusus undangan (inner circle).
const (
	TierFree     = "free"
	TierBasic    = "basic"
	TierPlus     = "plus"
	TierPlus3    = "plus_3"
	TierPlus5    = "plus_5"
	TierPlus10   = "plus_10"
	TierUltimate = "ultimate"
	TierPioneer  = "pioneer"
)

// AllTiers adalah urutan baku seluruh tier yang dikenali platform.
var AllTiers = []string{TierFree, TierBasic, TierPlus, TierPlus3, TierPlus5, TierPlus10, TierUltimate, TierPioneer}

// KnownTier memeriksa apakah nilai tier termasuk salah satu tier resmi.
func KnownTier(tier string) bool {
	switch tier {
	case TierFree, TierBasic, TierPlus, TierPlus3, TierPlus5, TierPlus10, TierUltimate, TierPioneer:
		return true
	default:
		return false
	}
}

// IsPlusTier menandai seluruh varian bundling paket Plus (2/3/5/10 akun).
func IsPlusTier(tier string) bool {
	switch tier {
	case TierPlus, TierPlus3, TierPlus5, TierPlus10:
		return true
	default:
		return false
	}
}

// TierRank mengembalikan peringkat hierarki tier untuk menentukan arah
// upgrade vs downgrade pada billing.
func TierRank(tier string) int {
	switch tier {
	case TierFree:
		return 0
	case TierBasic:
		return 1
	case TierPlus:
		return 2
	case TierPlus3:
		return 3
	case TierPlus5, TierUltimate:
		return 4
	case TierPlus10:
		return 5
	case TierPioneer:
		return 99
	default:
		return 0
	}
}

// TierFamily mengelompokkan varian Plus ke keluarga "plus".
func TierFamily(tier string) string {
	if IsPlusTier(tier) || tier == TierUltimate {
		return TierPlus
	}
	return tier
}

// TierDisplayName mengembalikan label tampilan paket yang ramah pengguna.
func TierDisplayName(tier string) string {
	switch tier {
	case TierFree:
		return "Free"
	case TierBasic:
		return "Basic"
	case TierPlus:
		return "Plus (2 Akun)"
	case TierPlus3:
		return "Plus (3 Akun)"
	case TierPlus5:
		return "Plus (5 Akun)"
	case TierPlus10:
		return "Plus (10 Akun)"
	case TierUltimate:
		return "Ultimate (Legacy)"
	case TierPioneer:
		return "Pioneer"
	default:
		return tier
	}
}

// TierAllowsAutoExecute menandai tier yang mendukung eksekusi otomatis.
func TierAllowsAutoExecute(tier string) bool {
	return tier == TierBasic || IsPlusTier(tier) || tier == TierUltimate || tier == TierPioneer
}

// TierAllowsILA3 menandai tier yang dapat memilih strategi ILA 3.0.
func TierAllowsILA3(tier string) bool {
	return IsPlusTier(tier) || tier == TierUltimate || tier == TierPioneer
}

// UserCanBypassILA3UnderDev menandai pengguna yang tetap boleh mengakses ILA 3.0
// saat flag ILA3_UNDER_DEVELOPMENT aktif (Admin, Superadmin, dan pengguna
// yang diizinkan secara eksplisit lewat allowlist beta).
func UserCanBypassILA3UnderDev(role string, betaAllowed bool) bool {
	r := strings.ToLower(strings.TrimSpace(role))
	if r == "admin" || r == "superadmin" {
		return true
	}
	return betaAllowed
}

// DefaultTierAccountLimit mengembalikan cadangan batas slot akun broker per tier.
func DefaultTierAccountLimit(tier string) int {
	switch tier {
	case TierPioneer, TierPlus10:
		return 10
	case TierPlus5, TierUltimate:
		return 5
	case TierPlus3:
		return 3
	case TierPlus:
		return 2
	case TierBasic:
		return 1
	default:
		return 0
	}
}

// DefaultTierMaxSymbols mengembalikan cadangan batas pair ILA 2.0 per tier.
// Nilai -1 berarti semua pair katalog terbuka tanpa batas.
func DefaultTierMaxSymbols(tier string) int {
	switch {
	case tier == TierPioneer || IsPlusTier(tier) || tier == TierUltimate:
		return 30
	case tier == TierBasic:
		return 5
	default:
		return 1
	}
}

// DefaultTierMaxSymbolsILA3 mengembalikan cadangan batas pair ILA 3.0 per tier.
// Nilai -1 berarti semua pair katalog terbuka tanpa batas; 0 berarti tertutup.
func DefaultTierMaxSymbolsILA3(tier string) int {
	if IsPlusTier(tier) || tier == TierUltimate || tier == TierPioneer {
		return 30
	}
	return 0
}

// DefaultTierMaxCycles mengembalikan cadangan batas cycle aktif per pair (0 = bebas semua cycle).
func DefaultTierMaxCycles(_ string) int {
	return 0
}

// DefaultTierMaxDailySignalsPerCycle mengembalikan batas sinyal READY_TO_ENTRY
// per cycle per hari WIB (0 = tanpa batas).
func DefaultTierMaxDailySignalsPerCycle(tier string) int {
	if tier == TierFree {
		return 2
	}
	return 0
}

// DefaultTierMaxDailyTrades mengembalikan cadangan kuota trade harian per akun per tier.
// Nilai 0 berarti eksekusi diblokir (Free); nilai -1 berarti bebas mengikuti preferensi trader.
func DefaultTierMaxDailyTrades(tier string) int {
	if tier == TierBasic || IsPlusTier(tier) || tier == TierUltimate || tier == TierPioneer {
		return -1
	}
	return 0
}

// DefaultTierDailyTradeWarnAt mengembalikan ambang peringatan soft trade harian (0 = nonaktif).
func DefaultTierDailyTradeWarnAt(_ string) int {
	return 0
}

// DefaultTierLocalConnector menandai tier yang berhak memakai konektor lokal
// (MT5 EA, Desktop Windows, dan Android APK).
func DefaultTierLocalConnector(tier string) bool {
	return tier == TierBasic || IsPlusTier(tier) || tier == TierUltimate || tier == TierPioneer
}

// DefaultTierBacktestEnabled menandai tier publik yang berhak menjalankan backtest.
// Sejak Pricing v2, backtest dipindahkan khusus admin/superadmin (bypass lewat role).
func DefaultTierBacktestEnabled(_ string) bool {
	return false
}

// DefaultTierBacktestDailyQuota mengembalikan jatah run backtest harian (WIB) per tier.
func DefaultTierBacktestDailyQuota(_ string) int {
	return 0
}

// DefaultTierReasonAI menandai tier yang berhak mengakses ILA AI.
func DefaultTierReasonAI(tier string) bool {
	return tier == TierBasic || IsPlusTier(tier) || tier == TierUltimate || tier == TierPioneer
}

// DefaultTierAIDailyQuota mengembalikan jatah pesan chat ILA AI harian (WIB) per tier.
func DefaultTierAIDailyQuota(tier string) int {
	switch {
	case tier == TierPioneer:
		return 100
	case IsPlusTier(tier) || tier == TierUltimate:
		return 50
	case tier == TierBasic:
		return 15
	default:
		return 0
	}
}

// TierTrial adalah paket yang berlaku selama uji coba 7 hari.
// Trial memberi Basic, bukan Plus: uji coba menilai kualitas sinyal, dan
// fitur eksekusi otomatis memang sudah dimatikan selama trial.
const TierTrial = TierBasic

// MaxAccountsDuringTrial membatasi akun broker selama trial menjadi satu.
// Trial adalah gerbang pertama penyalahgunaan: satu akun cukup untuk menilai
// produk, dan penambahan akun menjadi alasan beralih ke paket berbayar.
const MaxAccountsDuringTrial = 1

// UserAdminNote adalah catatan internal yang hanya terlihat staf.
// Dipisah dari user agar setiap catatan punya penulis dan waktu.
type UserAdminNote struct {
	Base
	UserID   string `gorm:"type:varchar(36);index;not null" json:"user_id"`
	AuthorID string `gorm:"type:varchar(36);index;not null" json:"author_id"`
	Body     string `gorm:"type:varchar(2000);not null" json:"body"`
}

// TableName menetapkan nama tabel.
func (UserAdminNote) TableName() string {
	return "user_admin_note"
}

// Kategori alasan aksi admin. Kategori dipakai untuk laporan penyalahgunaan
// tanpa harus membaca teks bebas (plans/07 §4.3).
const (
	ReasonToS         = "tos"
	ReasonTrialAbuse  = "trial_abuse"
	ReasonUnpaid      = "unpaid"
	ReasonUserRequest = "user_request"
	ReasonFraud       = "fraud"
	ReasonOther       = "other"
)

// ReasonCategories adalah pilihan kategori yang dikenali sistem.
var ReasonCategories = []string{
	ReasonToS, ReasonTrialAbuse, ReasonUnpaid, ReasonUserRequest, ReasonFraud, ReasonOther,
}

// KnownReasonCategory menandai kategori alasan yang sah.
func KnownReasonCategory(value string) bool {
	for _, item := range ReasonCategories {
		if item == value {
			return true
		}
	}
	return false
}

// AccountFreeze menambahkan jejak waktu dan alasan pada pembekuan akun broker.
type AccountFreezeFields struct {
	FrozenAt     *time.Time `json:"frozen_at"`
	FrozenReason string     `gorm:"type:varchar(255)" json:"frozen_reason"`
}
