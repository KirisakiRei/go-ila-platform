package model

import "strings"

// Filter arah (bias) dan tipe key level HTF per time cycle.
const (
	BiasFilterBoth    = "both"
	BiasFilterBullish = "bullish"
	BiasFilterBearish = "bearish"

	HTFTypeFilterBoth = "both"
	HTFTypeFilterERL  = "erl"
	HTFTypeFilterIRL  = "irl"
)

// NormalizeBiasFilter menormalkan nilai filter bias. Nilai kosong dianggap "both".
func NormalizeBiasFilter(v string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "", BiasFilterBoth:
		return BiasFilterBoth, true
	case BiasFilterBullish:
		return BiasFilterBullish, true
	case BiasFilterBearish:
		return BiasFilterBearish, true
	default:
		return "", false
	}
}

// NormalizeHTFTypeFilter menormalkan nilai filter tipe key level HTF. Nilai kosong dianggap "both".
func NormalizeHTFTypeFilter(v string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "", HTFTypeFilterBoth:
		return HTFTypeFilterBoth, true
	case HTFTypeFilterERL:
		return HTFTypeFilterERL, true
	case HTFTypeFilterIRL:
		return HTFTypeFilterIRL, true
	default:
		return "", false
	}
}

// UserWatchScopePrefix menandai baris pantauan khusus pengguna yang belum
// memiliki akun broker. Begitu pengguna menghubungkan minimal satu akun broker,
// runner dan UI sepenuhnya beralih ke pengaturan per akun broker.
const UserWatchScopePrefix = "u:"

// UserWatchScopeID membentuk ID virtual deterministik (maks 34 karakter, muat
// di kolom varchar(36)) untuk menyimpan setelan pantau user tanpa akun broker.
func UserWatchScopeID(userID string) string {
	clean := strings.ReplaceAll(strings.TrimSpace(userID), "-", "")
	if len(clean) > 34 {
		clean = clean[:34]
	}
	return UserWatchScopePrefix + clean
}

// IsUserWatchScope melaporkan apakah sebuah ID adalah scope pantau tanpa broker.
func IsUserWatchScope(accountID string) bool {
	return strings.HasPrefix(accountID, UserWatchScopePrefix)
}

// AccountPairTimeframe adalah pengaturan pantau dan auto-eksekusi untuk satu
// pasangan timeframe pada satu akun.
//
// Latar belakang: satu pair dipantau oleh beberapa pasangan timeframe yang
// sudah pakem dari aturan trading ILA 2.0 (mis. W-H4, H4-M15). Platform tidak
// pernah menentukan pasangannya — ia hanya mencatat pilihan user mana yang
// dipantau dan mana yang boleh dieksekusi otomatis.
//
// Semua kolom saklar bersifat sengaja:
//   - IsWatch=false berarti sinyal pasangan ini tidak relevan bagi akun itu dan
//     tidak diproses sama sekali.
//   - IsAuto=false berarti sinyalnya tetap ditampilkan sebagai peluang, tetapi
//     tidak dieksekusi otomatis. User dapat memutuskan lewat tombol eksekusi.
//
// IsAuto hanya sah bila IsWatch ikut menyala: tanpa dipantau, sinyalnya tidak
// pernah datang sehingga auto tidak akan pernah berjalan. Batasan ini ditegakkan
// di service, bukan hanya di UI.
type AccountPairTimeframe struct {
	Base
	BrokerAccountID string `gorm:"type:varchar(36);index:idx_account_pair_timeframe,unique,priority:1;not null" json:"broker_account_id"`
	UserID          string `gorm:"type:varchar(36);index;not null" json:"user_id"`
	// Symbol adalah kunci kanonik yang dipakai engine.
	Symbol string `gorm:"type:varchar(20);index:idx_account_pair_timeframe,unique,priority:2;not null" json:"symbol"`
	// Strategy berisi "ila-2.0" atau "ila-3.0". Pasangan timeframe ILA 3.0
	// berbeda dari ILA 2.0, jadi metode ikut menjadi bagian kunci.
	Strategy string `gorm:"type:varchar(20);index:idx_account_pair_timeframe,unique,priority:3;not null" json:"strategy"`
	// Htf dan Ltf mengikuti penulisan baku dari NormalizeTimeframe.
	Htf string `gorm:"type:varchar(10);index:idx_account_pair_timeframe,unique,priority:4;not null" json:"htf"`
	Ltf string `gorm:"type:varchar(10);index:idx_account_pair_timeframe,unique,priority:5;not null" json:"ltf"`
	// IsWatch menandai pasangan ini dipantau (sinyalnya diminta ke engine dan
	// ditampilkan ke user).
	IsWatch bool `gorm:"not null;default:false" json:"is_watch"`
	// IsAuto menandai pasangan ini boleh dieksekusi otomatis.
	IsAuto bool `gorm:"not null;default:false" json:"is_auto"`
	// BiasFilter menyaring arah setup yang dipantau/dieksekusi: "both", "bullish", atau "bearish".
	BiasFilter string `gorm:"column:bias_filter;type:varchar(16);not null;default:'both'" json:"bias_filter"`
	// HTFTypeFilter menyaring tipe key level HTF: "both", "erl", atau "irl".
	HTFTypeFilter string `gorm:"column:htf_type_filter;type:varchar(16);not null;default:'both'" json:"htf_type_filter"`

	// Override Trade Management opsional khusus pair & time cycle ini.
	// Nilai nil berarti mewarisi setelan Default Akun (BrokerAccount).
	TargetRR         *float64 `gorm:"column:target_rr;type:numeric(4,2)" json:"target_rr,omitempty"`
	SLRulesJSON      *string  `gorm:"column:sl_rules_json;type:text" json:"-"`
	PartialRulesJSON *string  `gorm:"column:partial_rules_json;type:text" json:"-"`
}

// TradeManagementOverride mengembalikan struct override bila minimal satu field
// kustom terpasang; nil jika cycle ini mewarisi Default Akun.
func (a *AccountPairTimeframe) TradeManagementOverride() *TradeManagementOverride {
	if a == nil {
		return nil
	}
	if a.TargetRR == nil && a.SLRulesJSON == nil && a.PartialRulesJSON == nil {
		return nil
	}
	return &TradeManagementOverride{
		TargetRR:         a.TargetRR,
		SLRulesJSON:      a.SLRulesJSON,
		PartialRulesJSON: a.PartialRulesJSON,
	}
}

// HasTradeManagementOverride melaporkan apakah baris ini punya override khusus.
func (a *AccountPairTimeframe) HasTradeManagementOverride() bool {
	return a.TradeManagementOverride() != nil
}

// TableName menetapkan nama tabel.
func (AccountPairTimeframe) TableName() string {
	return "account_pair_timeframe"
}
