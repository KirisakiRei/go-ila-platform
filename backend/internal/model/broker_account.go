package model

import (
	"encoding/json"
	"math"
	"sort"
	"strings"
	"time"
)

// Mode risiko per akun.
const (
	// RiskModePercent memakai persentase ekuitas sebagai batas risiko.
	RiskModePercent = "percent"
	// RiskModeLot memakai ukuran lot tetap yang dipilih user.
	RiskModeLot = "lot"

	// RiskBasisDynamic menghitung risiko % dari ekuitas berjalan saat entry dibuka.
	RiskBasisDynamic = "dynamic"
	// RiskBasisInitialEquity mengunci acuan risiko % ke angka ekuitas awal pilihan user.
	RiskBasisInitialEquity = "initial_equity"

	// Bawaan dan batas proteksi posisi otomatis per akun broker.
	DefaultBreakevenTriggerR    = 1.0
	DefaultPartialClosePercent  = 50
	DefaultPartialCloseTriggerR = 1.0
	MinPartialClosePercent      = 1
	MaxPartialClosePercent      = 100
	MaxTotalPartialClosePercent = 90
	MinTargetRR                 = 1.0
	MaxTargetRR                 = 6.0
	MinProtectionTriggerR       = 0.25
	MinSLMoveGapR               = 0.25
	MaxProtectionSteps          = 4

	// Bawaan dan batas kuota trade harian per akun broker.
	// Nilai UnlimitedMaxDailyTrades (-1) menandakan tanpa batas trade harian.
	DefaultMaxDailyTrades   = 2
	UnlimitedMaxDailyTrades = -1
	MinMaxDailyTrades       = 1
	MaxMaxDailyTrades       = 50
	// DefaultMaxWinStop adalah bawaan jumlah win sebelum akun dikunci untuk sisa hari WIB.
	// Nilai 0 menonaktifkan kunci otomatis berdasarkan win (tetap dibatasi kuota trade harian).
	DefaultMaxWinStop = 1

	// Jalur eksekusi order per akun broker.
	ExecutionViaCloud                  = "cloud"
	ExecutionViaConnector              = "connector"
	ExecutionViaConnectorFallbackCloud = "connector_fallback_cloud"

	// Jenis broker tambahan untuk konektor lokal.
	BrokerTypeMT5 = "mt5"
	BrokerTypeMT4 = "mt4"

	// Jenis broker Crypto Perpetual Futures (eksekusi cloud via API Key + IP Whitelist).
	BrokerTypeBinanceFutures = "binance_futures"
	BrokerTypeBybitFutures   = "bybit_futures"
	BrokerTypeOKXFutures     = "okx_futures"

	// Mode margin dan batas leverage untuk akun Crypto Perpetual Futures.
	MarginModeIsolated    = "isolated"
	MarginModeCross       = "cross"
	DefaultCryptoLeverage = 5
	MinCryptoLeverage     = 1
	MaxCryptoLeverage     = 50

	// Jenis klien konektor yang tersambung ke akun broker.
	ConnectorTypeMT5EA   = "mt5_ea"
	ConnectorTypeMT4EA   = "mt4_ea"
	ConnectorTypeDesktop = "desktop"
	ConnectorTypeAndroid = "android"
)

// SLMoveRule mendefinisikan satu tahap pemindahan Stop Loss otomatis berbasis R.
// MoveSLToR = 0 berarti Break Even (tepat di harga entry); > 0 mengunci profit (mis. +1R).
type SLMoveRule struct {
	TriggerR  float64 `json:"trigger_r"`
	MoveSLToR float64 `json:"move_sl_to_r"`
}

// PartialCloseRule mendefinisikan satu tahap penutupan parsial berbasis % lot awal.
type PartialCloseRule struct {
	TriggerR float64 `json:"trigger_r"`
	Percent  int     `json:"percent"`
}

// BrokerAccount adalah akun broker milik user yang dihubungkan ke platform.
// Kredensial TIDAK disimpan di sini; lihat Credential dengan enkripsi envelope.
type BrokerAccount struct {
	Base
	UserID            string  `gorm:"type:varchar(36);index;not null" json:"user_id"`
	BrokerType        string  `gorm:"type:varchar(20);not null" json:"broker_type"`
	Label             string  `gorm:"type:varchar(60)" json:"label"`
	ExternalAccountID string  `gorm:"type:varchar(64)" json:"external_account_id"`
	Mode              string  `gorm:"type:varchar(10);not null;default:manual" json:"mode"`
	RiskMode          string  `gorm:"type:varchar(20);not null;default=percent" json:"risk_mode"`
	RiskPercent       float64 `gorm:"not null;default:0.5" json:"risk_percent"`
	RiskBasis         string  `gorm:"type:varchar(20);not null;default:dynamic" json:"risk_basis"`
	RiskBaseEquity    float64 `gorm:"not null;default:0" json:"risk_base_equity"`
	// LotSize dipakai saat RiskMode=lot. Nilainya tetap disimpan walau mode
	// sedang persen, supaya user bisa berpindah mode tanpa kehilangan angka.
	LotSize float64 `gorm:"type:numeric(10,2);not null;default:0.01" json:"lot_size"`

	// MaxDailyTrades adalah batas eksekusi harian per akun broker (default 2).
	MaxDailyTrades int `gorm:"not null;default:2" json:"max_daily_trades"`
	// MaxWinStop menghentikan trading akun untuk sisa hari WIB setelah mencapai
	// N kali win (nil = bawaan 1; 0 = nonaktif, tetap terikat batas kuota trade harian).
	MaxWinStop *int `gorm:"column:max_win_stop" json:"max_win_stop,omitempty"`

	// Pengaturan proteksi posisi otomatis (per akun broker).
	// Default nonaktif agar akun eksisting tidak berubah perilakunya.
	BreakevenEnabled     bool    `gorm:"not null;default:false" json:"breakeven_enabled"`
	BreakevenTriggerR    float64 `gorm:"type:numeric(6,2);not null;default:1.0" json:"breakeven_trigger_r"`
	PartialCloseEnabled  bool    `gorm:"not null;default:false" json:"partial_close_enabled"`
	PartialClosePercent  int     `gorm:"not null;default:50" json:"partial_close_percent"`
	PartialCloseTriggerR float64 `gorm:"type:numeric(6,2);not null;default:1.0" json:"partial_close_trigger_r"`

	// TargetRR opsional (nil/0 = ikuti TP bawaan sinyal; 1.0..6.0 = hitung TP dari jarak SL x TargetRR).
	TargetRR *float64 `gorm:"column:target_rr;type:numeric(4,2)" json:"target_rr,omitempty"`
	// Aturan proteksi multi-tahap (JSON array). Kosong ("") berarti fallback ke field legacy di atas.
	SLRulesJSON      string `gorm:"column:sl_rules_json;type:text;not null;default:''" json:"-"`
	PartialRulesJSON string `gorm:"column:partial_rules_json;type:text;not null;default:''" json:"-"`

	IsActive       bool       `gorm:"not null;default:true" json:"is_active"`
	IsFrozen       bool       `gorm:"not null;default:false" json:"is_frozen"`
	FrozenAt       *time.Time `json:"frozen_at,omitempty"`
	FrozenReason   string     `gorm:"type:varchar(255)" json:"frozen_reason,omitempty"`
	IsDryRun       bool       `gorm:"not null;default:false" json:"is_dry_run"`
	LastVerifiedAt *time.Time `json:"last_verified_at"`
	LastError      string     `gorm:"type:varchar(255)" json:"last_error"`

	// Konfigurasi Local Connector (MT5 EA, Desktop Windows, Android APK).
	ExecutionVia       string `gorm:"type:varchar(32);not null;default:cloud" json:"execution_via"`
	IsPropFirm         bool   `gorm:"not null;default:false" json:"is_prop_firm"`
	ConnectorType      string `gorm:"type:varchar(20);not null;default:''" json:"connector_type"`
	ConnectorTokenHash string `gorm:"type:varchar(64);index" json:"-"`
	ConnectorMagic     int64  `gorm:"not null;default:0" json:"connector_magic"`

	// Konfigurasi Crypto Perpetual Futures (diabaikan untuk broker Forex/CFD).
	DefaultLeverage int    `gorm:"not null;default:5" json:"default_leverage"`
	MarginMode      string `gorm:"type:varchar(16);not null;default:isolated" json:"margin_mode"`
}

// EffectiveRiskBasis mengembalikan acuan risiko yang tervalidasi ("dynamic" atau "initial_equity").
func (a BrokerAccount) EffectiveRiskBasis() string {
	if strings.EqualFold(strings.TrimSpace(a.RiskBasis), RiskBasisInitialEquity) {
		return RiskBasisInitialEquity
	}
	return RiskBasisDynamic
}

// EffectiveRiskEquity mengembalikan ekuitas yang dipakai sebagai dasar perhitungan risiko %.
// Bila RiskBasis=initial_equity dengan RiskBaseEquity > 0, angka tetap tersebut dipakai;
// selain itu mengikuti liveEquity aktual.
func (a BrokerAccount) EffectiveRiskEquity(liveEquity float64) float64 {
	if a.EffectiveRiskBasis() == RiskBasisInitialEquity && a.RiskBaseEquity > 0 {
		return a.RiskBaseEquity
	}
	return liveEquity
}

// IsMetaTraderBrokerType mengembalikan true bila brokerType adalah MetaTrader 4 atau 5 (wajib jalur konektor EA).
func IsMetaTraderBrokerType(brokerType string) bool {
	return brokerType == BrokerTypeMT5 || brokerType == BrokerTypeMT4
}

// IsCryptoBrokerType mengembalikan true bila brokerType adalah bursa Crypto Perpetual Futures.
func IsCryptoBrokerType(brokerType string) bool {
	switch brokerType {
	case BrokerTypeBinanceFutures, BrokerTypeBybitFutures, BrokerTypeOKXFutures:
		return true
	default:
		return false
	}
}

// TableName menetapkan nama tabel.
func (BrokerAccount) TableName() string {
	return "broker_account"
}

// EffectiveMaxWinStop mengembalikan batas win-stop efektif (nil -> bawaan 1, 0 -> nonaktif).
func (a *BrokerAccount) EffectiveMaxWinStop() int {
	if a == nil || a.MaxWinStop == nil {
		return DefaultMaxWinStop
	}
	if *a.MaxWinStop < 0 {
		return 0
	}
	return *a.MaxWinStop
}

// EffectiveTargetRR mengembalikan target RR kustom akun (0 berarti mengikuti TP sinyal).
func (a *BrokerAccount) EffectiveTargetRR() float64 {
	if a == nil || a.TargetRR == nil || *a.TargetRR <= 0 {
		return 0
	}
	return math.Round(*a.TargetRR*100) / 100
}

// EffectiveSLRules mengembalikan daftar aturan geser SL terurut berdasarkan TriggerR menaik.
// Jika SLRulesJSON kosong (akun eksisting), otomatis fallback ke pengaturan Break Even legacy.
func (a *BrokerAccount) EffectiveSLRules() []SLMoveRule {
	if a == nil {
		return nil
	}
	raw := strings.TrimSpace(a.SLRulesJSON)
	if raw != "" {
		var rules []SLMoveRule
		if err := json.Unmarshal([]byte(raw), &rules); err == nil {
			out := make([]SLMoveRule, 0, len(rules))
			for _, r := range rules {
				if r.TriggerR > 0 && r.MoveSLToR >= 0 && r.MoveSLToR < r.TriggerR {
					out = append(out, r)
				}
			}
			sort.Slice(out, func(i, j int) bool { return out[i].TriggerR < out[j].TriggerR })
			return out
		}
	}
	if !a.BreakevenEnabled {
		return nil
	}
	tr := a.BreakevenTriggerR
	if tr <= 0 {
		tr = DefaultBreakevenTriggerR
	}
	return []SLMoveRule{{TriggerR: tr, MoveSLToR: 0}}
}

// EffectivePartialRules mengembalikan daftar aturan partial close terurut berdasarkan TriggerR menaik.
// Jika PartialRulesJSON kosong (akun eksisting), otomatis fallback ke pengaturan Partial Close legacy.
func (a *BrokerAccount) EffectivePartialRules() []PartialCloseRule {
	if a == nil {
		return nil
	}
	raw := strings.TrimSpace(a.PartialRulesJSON)
	if raw != "" {
		var rules []PartialCloseRule
		if err := json.Unmarshal([]byte(raw), &rules); err == nil {
			out := make([]PartialCloseRule, 0, len(rules))
			for _, r := range rules {
				if r.TriggerR > 0 && r.Percent >= MinPartialClosePercent && r.Percent <= MaxPartialClosePercent {
					out = append(out, r)
				}
			}
			sort.Slice(out, func(i, j int) bool { return out[i].TriggerR < out[j].TriggerR })
			return out
		}
	}
	if !a.PartialCloseEnabled {
		return nil
	}
	tr := a.PartialCloseTriggerR
	if tr <= 0 {
		tr = DefaultPartialCloseTriggerR
	}
	pct := a.PartialClosePercent
	if pct <= 0 {
		pct = DefaultPartialClosePercent
	}
	return []PartialCloseRule{{TriggerR: tr, Percent: pct}}
}

// SetSLRules menyimpan daftar aturan SL multi-tahap ke JSON dan menyelaraskan
// tahap pertama ke kolom Break Even legacy untuk kompatibilitas konektor lama.
func (a *BrokerAccount) SetSLRules(rules []SLMoveRule) {
	if a == nil {
		return
	}
	if len(rules) == 0 {
		a.SLRulesJSON = "[]"
		a.BreakevenEnabled = false
		return
	}
	sorted := append([]SLMoveRule(nil), rules...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].TriggerR < sorted[j].TriggerR })
	if b, err := json.Marshal(sorted); err == nil {
		a.SLRulesJSON = string(b)
	}
	a.BreakevenEnabled = true
	a.BreakevenTriggerR = sorted[0].TriggerR
}

// SetPartialRules menyimpan daftar aturan partial close multi-tahap ke JSON dan
// menyelaraskan tahap pertama ke kolom Partial Close legacy untuk kompatibilitas konektor lama.
func (a *BrokerAccount) SetPartialRules(rules []PartialCloseRule) {
	if a == nil {
		return
	}
	if len(rules) == 0 {
		a.PartialRulesJSON = "[]"
		a.PartialCloseEnabled = false
		return
	}
	sorted := append([]PartialCloseRule(nil), rules...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].TriggerR < sorted[j].TriggerR })
	if b, err := json.Marshal(sorted); err == nil {
		a.PartialRulesJSON = string(b)
	}
	a.PartialCloseEnabled = true
	a.PartialCloseTriggerR = sorted[0].TriggerR
	a.PartialClosePercent = sorted[0].Percent
}

// ResolveTakeProfit menghitung harga Take Profit dan rasio R efektif untuk satu akun.
// Jika targetRR nil atau <= 0, TP mengikuti angka bawaan sinyal.
func ResolveTakeProfit(direction string, entry, stopLoss, signalTP float64, targetRR *float64) (float64, float64) {
	riskDist := math.Abs(entry - stopLoss)
	if riskDist <= 0 {
		return signalTP, 0
	}
	if targetRR == nil || *targetRR <= 0 {
		rr := 0.0
		if signalTP > 0 {
			rr = math.Round((math.Abs(signalTP-entry)/riskDist)*100) / 100
		}
		return signalTP, rr
	}
	rr := math.Round(*targetRR*100) / 100
	dir := strings.ToUpper(strings.TrimSpace(direction))
	tp := entry + riskDist*rr
	if dir == "SELL" {
		tp = entry - riskDist*rr
	}
	// Pertahankan jumlah desimal yang rapi agar tidak memicu penolakan presisi broker.
	tp = math.Round(tp*100000) / 100000
	return tp, rr
}

// Credential menyimpan blob kredensial yang sudah terenkripsi.
// Plaintext hanya hidup sesaat di memori Runner.
type Credential struct {
	Base
	BrokerAccountID string `gorm:"type:varchar(36);uniqueIndex;not null" json:"broker_account_id"`
	UserID          string `gorm:"type:varchar(36);index;not null" json:"user_id"`
	UserKeyWrapped  []byte `gorm:"type:bytea;not null" json:"-"`
	UserKeyNonce    []byte `gorm:"type:bytea;not null" json:"-"`
	Ciphertext      []byte `gorm:"type:bytea;not null" json:"-"`
	Nonce           []byte `gorm:"type:bytea;not null" json:"-"`
	KeyVersion      int    `gorm:"not null;default:1" json:"key_version"`
	// TokenFingerprint adalah SHA-256 bertanda kunci dari token broker.
	// Dipakai mendeteksi dua akun yang memakai token sama, bukan untuk login.
	TokenFingerprint string    `gorm:"type:varchar(64);index" json:"-"`
	RotatedAt        time.Time `json:"rotated_at"`
}

// TableName menetapkan nama tabel.
func (Credential) TableName() string {
	return "credential"
}

// Subscription memilih simbol yang dipantau user.
//
// Dulu tabel ini juga menyimpan kolom `strategy`. Sejak metode analisis dipilih
// per akun (tabel account_pair_strategy), kolom itu sudah tidak dibaca dan telah
// dihapus lewat migrasi. Satu pair dipantau seluruh metode; Runner menentukan
// metode mana yang dieksekusi dari saklar tiap akun.
type Subscription struct {
	Base
	UserID string `gorm:"type:varchar(36);index;not null" json:"user_id"`
	Symbol string `gorm:"type:varchar(20);not null" json:"symbol"`
	// FeedSource menandai server candle yang dipilih user untuk simbol ini,
	// mis. "OANDA", "ICMARKETS", atau "BINANCE_FUTURES". Kosong berarti data
	// lama sebelum multi-server (fallback ke feed bawaan simbol).
	FeedSource string `gorm:"type:varchar(30);not null;default:''" json:"feed_source"`
	// Tanpa default di tag: GORM akan mengisi true saat nilainya false,
	// sehingga langganan yang dicabut bisa hidup lagi. Pencabutan ditandai
	// is_active=false dan harus bisa tersimpan apa adanya.
	IsActive        bool    `gorm:"not null" json:"is_active"`
	BrokerAccountID *string `gorm:"type:varchar(36);index" json:"broker_account_id"`
	// PairID menautkan langganan ke master pair. Kosong untuk data lama yang
	// dibuat sebelum katalog pair ada; Symbol tetap menjadi kunci eksekusi.
	PairID *string `gorm:"type:varchar(36);index" json:"pair_id"`
}

// TableName menetapkan nama tabel.
func (Subscription) TableName() string {
	return "subscription"
}
