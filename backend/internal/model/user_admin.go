package model

import "time"

// Status akun pengguna. Nilainya dipakai middleware sesi dan Runner.
const (
	UserStatusActive    = "active"
	UserStatusSuspended = "suspended"
	UserStatusBanned    = "banned"
	UserStatusDeleted   = "deleted"
)

// Tier langganan: Free bawaan, Basic/Plus/Ultimate paket publik, dan Pioneer
// paket privat khusus undangan (inner circle).
const (
	TierFree     = "free"
	TierBasic    = "basic"
	TierPlus     = "plus"
	TierUltimate = "ultimate"
	TierPioneer  = "pioneer"
)

// AllTiers adalah urutan baku seluruh tier yang dikenali platform.
var AllTiers = []string{TierFree, TierBasic, TierPlus, TierUltimate, TierPioneer}

// KnownTier memeriksa apakah nilai tier termasuk salah satu dari 5 tier resmi.
func KnownTier(tier string) bool {
	switch tier {
	case TierFree, TierBasic, TierPlus, TierUltimate, TierPioneer:
		return true
	default:
		return false
	}
}

// TierAllowsAutoExecute menandai tier yang mendukung eksekusi otomatis.
func TierAllowsAutoExecute(tier string) bool {
	return tier == TierPlus || tier == TierUltimate || tier == TierPioneer
}

// TierAllowsILA3 menandai tier yang dapat memilih strategi ILA 3.0.
func TierAllowsILA3(tier string) bool {
	return tier == TierBasic || tier == TierPlus || tier == TierUltimate || tier == TierPioneer
}

// DefaultTierMaxSymbols mengembalikan cadangan batas pair ILA 2.0 per tier.
func DefaultTierMaxSymbols(tier string) int {
	switch tier {
	case TierPioneer:
		return 20
	case TierUltimate:
		return 15
	case TierPlus:
		return 12
	case TierBasic:
		return 6
	default:
		return 1
	}
}

// DefaultTierMaxSymbolsILA3 mengembalikan cadangan batas pair ILA 3.0 per tier.
func DefaultTierMaxSymbolsILA3(tier string) int {
	switch tier {
	case TierPioneer:
		return 20
	case TierUltimate:
		return 15
	case TierPlus:
		return 12
	case TierBasic:
		return 1
	default:
		return 0
	}
}

// DefaultTierMaxCycles mengembalikan cadangan batas cycle aktif per pair (0 = bebas).
func DefaultTierMaxCycles(tier string) int {
	if tier == TierFree {
		return 2
	}
	return 0
}

// DefaultTierMaxDailyTrades mengembalikan cadangan kuota trade harian per akun per tier.
func DefaultTierMaxDailyTrades(tier string) int {
	switch tier {
	case TierPioneer, TierUltimate:
		return 5
	case TierPlus:
		return 3
	case TierBasic:
		return 1
	default:
		return 0
	}
}

// DefaultTierDailyTradeWarnAt mengembalikan ambang peringatan risiko trade harian (0 = nonaktif).
func DefaultTierDailyTradeWarnAt(tier string) int {
	if tier == TierUltimate {
		return 3
	}
	return 0
}

// DefaultTierLocalConnector menandai tier yang berhak memakai konektor lokal
// (MT5 EA, Desktop Windows, dan Android APK).
func DefaultTierLocalConnector(tier string) bool {
	return tier == TierUltimate || tier == TierPioneer
}

// DefaultTierBacktestEnabled menandai tier yang berhak menjalankan backtest.
func DefaultTierBacktestEnabled(tier string) bool {
	return tier == TierPlus || tier == TierUltimate || tier == TierPioneer
}

// DefaultTierBacktestDailyQuota mengembalikan jatah run backtest harian (WIB) per tier.
func DefaultTierBacktestDailyQuota(tier string) int {
	switch tier {
	case TierPioneer:
		return 30
	case TierUltimate:
		return 20
	case TierPlus:
		return 10
	default:
		return 0
	}
}

// DefaultTierReasonAI menandai tier yang berhak mengakses ILA AI.
func DefaultTierReasonAI(tier string) bool {
	return tier == TierBasic || tier == TierPlus || tier == TierUltimate || tier == TierPioneer
}

// DefaultTierAIDailyQuota mengembalikan jatah pesan chat ILA AI harian (WIB) per tier.
func DefaultTierAIDailyQuota(tier string) int {
	switch tier {
	case TierPioneer, TierUltimate:
		return 100
	case TierPlus:
		return 50
	case TierBasic:
		return 20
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
