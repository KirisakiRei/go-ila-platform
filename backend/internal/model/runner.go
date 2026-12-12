package model

import "time"

// RejectReason panjang maksimal yang ditampilkan di dashboard.
const RejectReasonMaxLen = 255

// SignalEvent menyimpan jejak peralihan status sinyal per user.
// Sinyal global boleh batal; catatan per user wajib tetap ada agar audit jelas.
type SignalEvent struct {
	ID       string `gorm:"primaryKey;type:varchar(36)" json:"id"`
	UserID   string `gorm:"type:varchar(36);index:idx_signal_event_user,priority:1;not null" json:"user_id"`
	SignalID string `gorm:"type:varchar(64);index;not null" json:"signal_id"`
	// Kolom slot dipakai kunci notifikasi. Satu setup memakai dua signal_id
	// berbeda (baris status untuk tahap awal, sinyal baru untuk eksekusi),
	// jadi hanya slot yang menyatukan riwayatnya.
	Symbol     string    `gorm:"type:varchar(20);index:idx_signal_event_slot,priority:1" json:"symbol"`
	Htf        string    `gorm:"type:varchar(10);index:idx_signal_event_slot,priority:2" json:"htf"`
	Ltf        string    `gorm:"type:varchar(10);index:idx_signal_event_slot,priority:3" json:"ltf"`
	Direction  string    `gorm:"type:varchar(10);index:idx_signal_event_slot,priority:4" json:"direction"`
	FromStatus string    `gorm:"type:varchar(24)" json:"from_status"`
	ToStatus   string    `gorm:"type:varchar(24);not null" json:"to_status"`
	Reason     string    `gorm:"type:varchar(255)" json:"reason"`
	CreatedAt  time.Time `gorm:"index" json:"created_at"`
}

// TableName menetapkan nama tabel tanpa bentuk jamak.
func (SignalEvent) TableName() string {
	return "signal_event"
}

// UserSignal adalah status sinyal untuk satu user.
// Satu sinyal engine bisa berbeda nasibnya per user: user A sudah entry,
// user B masih menunggu, user C menolak karena kuota harian.
type UserSignal struct {
	Base
	UserID          string     `gorm:"type:varchar(36);index:idx_user_signal_unique,unique,priority:1;not null" json:"user_id"`
	SignalID        string     `gorm:"type:varchar(64);index:idx_user_signal_unique,unique,priority:2;not null" json:"signal_id"`
	BrokerAccountID string     `gorm:"type:varchar(36);index" json:"broker_account_id"`
	Status          string     `gorm:"type:varchar(24);index;not null" json:"status"`
	RejectReason    string     `gorm:"type:varchar(255)" json:"reject_reason"`
	NotBefore       *time.Time `gorm:"index" json:"not_before"`
	DecidedAt       *time.Time `json:"decided_at"`
	PositionID      string     `gorm:"type:varchar(36)" json:"position_id"`
	// Hasil hipotetis untuk setup yang tidak dieksekusi. Tanpa kolom ini, setup
	// yang terlewat hilang tanpa jejak sehingga strategi tidak bisa dinilai.
	// Posisi nyata tidak memakai kolom ini; hasilnya ada di tabel position.
	EvalCanonicalID string     `gorm:"type:varchar(36);index" json:"-"`
	EvalCohortKey   string     `gorm:"type:varchar(64);index" json:"-"`
	EvalPublishedAt *time.Time `gorm:"index" json:"-"`
	EvalExpiresAt   *time.Time `json:"-"`
	EvalCheckedAt   *time.Time `json:"eval_checked_at"`
	EvalNextAt      *time.Time `gorm:"index" json:"-"`
	EvalEvidence    string     `gorm:"type:text" json:"eval_evidence"`
	EvalSnapshot    string     `gorm:"type:text" json:"-"`
	EvalStatus      string     `gorm:"type:varchar(16);index" json:"eval_status"`
	EvalEntryAt     *time.Time `json:"eval_entry_at"`
	EvalAt          *time.Time `json:"eval_at"`
	EvalPrice       float64    `json:"eval_price"`
	EvalRLower      float64    `json:"eval_r_lower"`
	EvalNote        string     `gorm:"type:varchar(255)" json:"eval_note"`
	// PublishedAt adalah waktu terbit sinyal, dibaca lewat join untuk jurnal.
	// Bukan kolom tabel user_signal; ditandai read-only agar tidak ikut disimpan.
	PublishedAt *time.Time `gorm:"->;-:migration" json:"published_at,omitempty"`
}

// Status hasil hipotetis untuk setup yang tidak dieksekusi.
const (
	// EvalPending menandai setup yang belum punya cukup candle untuk dinilai.
	EvalPending = "PENDING"
	// EvalRunning berarti harga sudah menyentuh level entry tetapi belum
	// mencapai TP maupun SL. Setup ini sedang berjalan, bukan terlewat.
	EvalRunning = "RUNNING"
	// EvalTP berarti harga menyentuh take profit lebih dulu.
	EvalTP = "TP"
	// EvalSL berarti harga menyentuh stop loss lebih dulu.
	EvalSL = "SL"
	// EvalNoEntry berarti harga tidak pernah menyentuh level entry sebelum
	// sinyal kedaluwarsa.
	EvalNoEntry = "NO_ENTRY"
	// EvalUnknown berarti candle tidak tersedia sehingga hasil tidak bisa
	// ditentukan. Sengaja tidak ditebak menjadi NO_ENTRY.
	EvalUnknown = "UNKNOWN"
)

// UserSignalEval adalah hasil hipotetis untuk setup yang tidak dieksekusi.
// Dipisahkan dari UserSignal agar penyimpanan hanya menyentuh kolom evaluasi.
type UserSignalEval struct {
	CheckedAt *time.Time
	Evidence  string
	Status    string
	EntryAt   *time.Time
	At        *time.Time
	Price     float64
	RLower    float64
	Note      string
}

// IsEvaluated menandai hasil hipotetis yang sudah final sehingga tidak dihitung
// ulang pada setiap pembacaan jurnal. RUNNING belum final: statusnya bisa
// berubah menjadi TP atau SL.
func IsEvaluated(status string) bool {
	switch status {
	case EvalTP, EvalSL, EvalNoEntry:
		return true
	}
	return false
}

// TableName menetapkan nama tabel.
func (UserSignal) TableName() string {
	return "user_signal"
}

// ExecutionRecord adalah kunci idempotensi eksekusi.
// Kunci = signal_id + akun broker; satu kombinasi hanya boleh lahir satu order.
type ExecutionRecord struct {
	ID              string     `gorm:"primaryKey;type:varchar(36)" json:"id"`
	UserID          string     `gorm:"type:varchar(36);index;not null" json:"user_id"`
	SignalID        string     `gorm:"type:varchar(64);index:idx_execution_key,unique,priority:1;not null" json:"signal_id"`
	BrokerAccountID string     `gorm:"type:varchar(36);index:idx_execution_key,unique,priority:2;not null" json:"broker_account_id"`
	PositionID      string     `gorm:"type:varchar(36)" json:"position_id"`
	IdempotencyKey  string     `gorm:"type:varchar(120);uniqueIndex;not null" json:"idempotency_key"`
	Status          string     `gorm:"type:varchar(24);not null" json:"status"`
	FailureReason   string     `gorm:"type:varchar(255)" json:"failure_reason"`
	CreatedAt       time.Time  `json:"created_at"`
	CompletedAt     *time.Time `json:"completed_at"`
}

// TableName menetapkan nama tabel.
func (ExecutionRecord) TableName() string {
	return "execution_record"
}

// AccountExecutionLock adalah kunci jangka pendek per akun broker.
//
// Kunci idempotensi eksekusi berbasis (signal_id, akun) tidak cukup: dua
// sinyal BERBEDA untuk akun yang sama — misalnya dua pasangan timeframe pada
// pair yang sama — punya kunci berbeda sehingga keduanya bisa lolos pagar
// "satu posisi terbuka" bila tiba bersamaan. Kunci ini menutup celah itu.
//
// Baris hanya hidup selama proses eksekusi berlangsung; Runner melepasnya
// begitu order selesai, berhasil maupun gagal.
type AccountExecutionLock struct {
	BrokerAccountID string    `gorm:"type:varchar(36);primaryKey" json:"broker_account_id"`
	SignalID        string    `gorm:"type:varchar(64);not null" json:"signal_id"`
	ClaimedAt       time.Time `json:"claimed_at"`
}

// TableName menetapkan nama tabel.
func (AccountExecutionLock) TableName() string {
	return "account_execution_lock"
}

// BrokerAccountState menampung telemetry koneksi dan saldo akun broker.
// Ditulis Runner, dibaca backend-api untuk dashboard.
type BrokerAccountState struct {
	BrokerAccountID string     `gorm:"primaryKey;type:varchar(36)" json:"broker_account_id"`
	UserID          string     `gorm:"type:varchar(36);index;not null" json:"user_id"`
	Connected       bool       `gorm:"not null;default:false" json:"connected"`
	Balance         float64    `json:"balance"`
	Equity          float64    `json:"equity"`
	FreeMargin      float64    `json:"free_margin"`
	Currency        string     `gorm:"type:varchar(12)" json:"currency"`
	LastError       string     `gorm:"type:varchar(255)" json:"last_error"`
	LastSyncedAt    *time.Time `json:"last_synced_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

// TableName menetapkan nama tabel.
func (BrokerAccountState) TableName() string {
	return "broker_account_state"
}

// DailySummary adalah kuota harian per user per hari WIB.
// Diperbarui Runner setiap ada perubahan posisi.
type DailySummary struct {
	UserID      string     `gorm:"type:varchar(36);primaryKey" json:"user_id"`
	Day         string     `gorm:"type:varchar(10);primaryKey" json:"day"`
	WinCount    int        `gorm:"not null;default:0" json:"win_count"`
	LossCount   int        `gorm:"not null;default:0" json:"loss_count"`
	TotalTrades int        `gorm:"not null;default:0" json:"total_trades"`
	LockedAt    *time.Time `json:"locked_at"`
	LockReason  string     `gorm:"type:varchar(255)" json:"lock_reason"`
	UpdatedAt   time.Time  `json:"updated_at"`
}

// TableName menetapkan nama tabel.
func (DailySummary) TableName() string {
	return "daily_summary"
}

// AccountDailySummary adalah kuota harian per akun broker per hari WIB.
// Setiap akun broker memiliki batas dan status lock harian independen.
type AccountDailySummary struct {
	BrokerAccountID string     `gorm:"type:varchar(36);primaryKey" json:"broker_account_id"`
	UserID          string     `gorm:"type:varchar(36);index;not null" json:"user_id"`
	Day             string     `gorm:"type:varchar(10);primaryKey" json:"day"`
	WinCount        int        `gorm:"not null;default:0" json:"win_count"`
	LossCount       int        `gorm:"not null;default:0" json:"loss_count"`
	TotalTrades     int        `gorm:"not null;default:0" json:"total_trades"`
	LockedAt        *time.Time `json:"locked_at"`
	LockReason      string     `gorm:"type:varchar(255)" json:"lock_reason"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

// TableName menetapkan nama tabel.
func (AccountDailySummary) TableName() string {
	return "account_daily_summary"
}

// EngineState mencatat status koneksi Runner ke engine, dipakai health check.
type EngineState struct {
	ID            string `gorm:"primaryKey;type:varchar(40)" json:"id"`
	Connected     bool   `gorm:"not null;default:false" json:"connected"`
	EngineVersion string `gorm:"type:varchar(40)" json:"engine_version"`
	Strategy      string `gorm:"type:varchar(20)" json:"strategy"`
	// MarketState disalin dari Engine agar Console bisa menampilkan status pasar
	// tanpa perlu bertanya langsung ke Engine (plans/06 C9).
	MarketState string     `gorm:"type:varchar(24)" json:"market_state"`
	MarkedAt    *time.Time `json:"marked_at"`
	LastError   string     `gorm:"type:varchar(255)" json:"last_error"`
	LastSeenAt  *time.Time `json:"last_seen_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
}

// TableName menetapkan nama tabel.
func (EngineState) TableName() string {
	return "engine_state"
}
