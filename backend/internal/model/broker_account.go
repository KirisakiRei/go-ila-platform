package model

import "time"

// Mode risiko per akun.
const (
	// RiskModePercent memakai persentase ekuitas sebagai batas risiko.
	RiskModePercent = "percent"
	// RiskModeLot memakai ukuran lot tetap yang dipilih user.
	RiskModeLot = "lot"

	// Bawaan dan batas proteksi posisi otomatis per akun broker.
	DefaultBreakevenTriggerR    = 1.0
	DefaultPartialClosePercent  = 50
	DefaultPartialCloseTriggerR = 1.0
	MinPartialClosePercent      = 1
	MaxPartialClosePercent      = 100

	// Bawaan dan batas kuota trade harian per akun broker.
	DefaultMaxDailyTrades = 2
	MinMaxDailyTrades     = 1
	MaxMaxDailyTrades     = 10
	// DefaultMaxWinStop adalah bawaan jumlah win sebelum akun dikunci untuk sisa hari WIB.
	// Nilai 0 menonaktifkan kunci otomatis berdasarkan win (tetap dibatasi kuota trade harian).
	DefaultMaxWinStop = 1

	// Jalur eksekusi order per akun broker.
	ExecutionViaCloud                  = "cloud"
	ExecutionViaConnector              = "connector"
	ExecutionViaConnectorFallbackCloud = "connector_fallback_cloud"

	// Jenis broker tambahan untuk konektor lokal.
	BrokerTypeMT5 = "mt5"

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
	ConnectorTypeDesktop = "desktop"
	ConnectorTypeAndroid = "android"
)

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
