package model

import (
	"strings"
	"time"
)

// Status sinyal mengikuti state machine di plans/07 dan disimpan apa adanya
// di kolom signal.status.
const (
	SignalStatusWaitHTFSweep        = "WAIT_HTF_SWEEP"
	SignalStatusWaitHTFCandleClose  = "WAIT_HTF_CANDLE_CLOSE"
	SignalStatusWaitLTFCISD         = "WAIT_LTF_CISD"
	SignalStatusWaitILA3HTFKeyLevel = "WAIT_ILA3_HTF_KEY_LEVEL"
	SignalStatusWaitILA3SSMT        = "WAIT_ILA3_SSMT"
	SignalStatusWaitILA3CISD        = "WAIT_ILA3_CISD"
	SignalStatusReadyToEntry        = "READY_TO_ENTRY"
	SignalStatusInvalidated         = "INVALIDATED"
	SignalStatusAcked               = "ACKED"
	SignalStatusConsumed            = "CONSUMED"
	SignalStatusExpired             = "EXPIRED"
	SignalStatusCancelled           = "CANCELLED"
	SignalStatusSuperseded          = "SUPERSEDED"
	SignalStatusRejected            = "REJECTED"
	// SignalStatusOpportunity menandai sinyal yang TIDAK dieksekusi otomatis
	// tetapi tetap ditampilkan sebagai peluang: user memilih untuk mengeksekusi
	// manual atau melewatinya.
	//
	// Sengaja terpisah dari REJECTED. REJECTED berarti sistem memutuskan sinyal
	// tidak boleh dijalankan (mis. akun dibekukan); OPPORTUNITY berarti sistem
	// hanya menunggu keputusan user. Mencampur keduanya membuat statistik dan
	// tampilan menyesatkan.
	SignalStatusOpportunity = "OPPORTUNITY"
	SignalStatusSkipped     = "SKIPPED"
)

// IsTerminalSignal menandai status sinyal yang tidak bisa dieksekusi lagi.
func IsTerminalSignal(status string) bool {
	switch status {
	case SignalStatusConsumed, SignalStatusExpired, SignalStatusCancelled,
		SignalStatusSuperseded, SignalStatusRejected, SignalStatusSkipped:
		return true
	default:
		return false
	}
}

// IsWaitingSignalStatus menandai status yang hanya untuk menampilkan kemajuan
// radar. Baris dengan status ini memakai identitas tetap per slot (bukan satu
// ID per terbitan), sehingga nilainya wajar diperbarui setiap kali engine
// mengirim kemajuan baru.
func IsWaitingSignalStatus(status string) bool {
	switch status {
	case SignalStatusWaitHTFSweep, SignalStatusWaitHTFCandleClose, SignalStatusWaitLTFCISD:
		return true
	}
	return strings.HasPrefix(status, "WAIT_ILA3_") || strings.HasPrefix(status, "ILA3_")
}

// Signal adalah sinyal yang diterima dari engine.
// Sinyal bisa dibatalkan, ditolak, atau kedaluwarsa; ini bukan posisi.
type Signal struct {
	Base
	SignalID        string `gorm:"type:varchar(64);uniqueIndex;not null" json:"signal_id"`
	Symbol          string `gorm:"type:varchar(20);index;not null" json:"symbol"`
	StrategyVersion string `gorm:"type:varchar(20);not null" json:"strategy_version"`
	EngineVersion   string `gorm:"type:varchar(40)" json:"engine_version"`
	// FeedSource adalah sumber candle yang dipakai engine saat sinyal ini
	// dihitung, mis. "FOREXCOM" atau "ICMARKETS". Dashboard memakai nilai ini
	// agar chart yang digambar berasal dari feed yang sama.
	FeedSource string `gorm:"type:varchar(30);not null;default:''" json:"feed_source"`
	// Htf dan Ltf adalah pasangan timeframe yang menerbitkan sinyal ini, mis.
	// H4/M15. Kosong berarti engine belum mengirimkannya (kontrak menyusul),
	// sehingga konsumen wajib memperlakukannya sebagai tidak diketahui —
	// bukan menebak.
	Htf            string    `gorm:"type:varchar(10);not null;default:''" json:"htf"`
	Ltf            string    `gorm:"type:varchar(10);not null;default:''" json:"ltf"`
	Direction      string    `gorm:"type:varchar(10);not null" json:"direction"`
	EntryPrice     float64   `json:"entry_price"`
	StopLoss       float64   `json:"stop_loss"`
	TakeProfit     float64   `json:"take_profit"`
	RiskReward     float64   `json:"risk_reward"`
	Status         string    `gorm:"type:varchar(24);index;not null" json:"status"`
	Summary        string    `gorm:"type:text" json:"summary"`
	NextAction     string    `gorm:"type:text" json:"next_action"`
	HtfSweepJSON   string    `gorm:"type:text" json:"htf_sweep_json,omitempty"`
	CisdJSON       string    `gorm:"type:text" json:"cisd_json,omitempty"`
	QuarterInfo    string    `gorm:"type:varchar(255);not null;default:''" json:"quarter_info,omitempty"`
	SSMTResult     string    `gorm:"type:varchar(255);not null;default:''" json:"ssmt_result,omitempty"`
	SetupType      string    `gorm:"type:varchar(32);not null;default:''" json:"setup_type,omitempty"`
	SequenceState  string    `gorm:"type:varchar(48);not null;default:''" json:"sequence_state,omitempty"`
	CriticalZoneTP float64   `gorm:"not null;default:0" json:"critical_zone_tp,omitempty"`
	FinalZoneTP    float64   `gorm:"not null;default:0" json:"final_zone_tp,omitempty"`
	PublishedAt    time.Time `json:"published_at"`
	ExpiresAt      time.Time `gorm:"index" json:"expires_at"`
	SupersededBy   string    `gorm:"type:varchar(64)" json:"superseded_by"`
	CancelReason   string    `gorm:"type:varchar(255)" json:"cancel_reason"`

	// Hasil evaluasi harga setup terhadap candle pasar (forward test).
	// Memakai prefiks setup_* agar tidak pernah bertabrakan nama kolom dengan
	// user_signal.eval_* pada query JOIN jurnal.
	SetupCanonicalID string     `gorm:"type:varchar(64);index" json:"-"`
	SetupCohortKey   string     `gorm:"type:varchar(64);index" json:"-"`
	SetupCheckedAt   *time.Time `json:"setup_checked_at,omitempty"`
	SetupNextAt      *time.Time `gorm:"index" json:"-"`
	SetupEvidence    string     `gorm:"type:text" json:"-"`
	SetupEvalStatus  string     `gorm:"type:varchar(16);index" json:"setup_eval_status,omitempty"`
	SetupEntryAt     *time.Time `json:"setup_entry_at,omitempty"`
	SetupEvalAt      *time.Time `json:"setup_eval_at,omitempty"`
	SetupEvalPrice   float64    `json:"setup_eval_price,omitempty"`
	SetupEvalRLower  float64    `json:"setup_eval_r_lower,omitempty"`
	SetupEvalNote    string     `gorm:"type:varchar(255)" json:"setup_eval_note,omitempty"`
}

// TableName menetapkan nama tabel.
func (Signal) TableName() string {
	return "signal"
}

// Status posisi. Posisi hanya berpindah dari OPEN ke salah satu status tutup;
// tidak ada transisi lain, dan engine tidak pernah bisa membatalkannya.
const (
	PositionStatusOpen         = "OPEN"
	PositionStatusClosedTP     = "CLOSED_TP"
	PositionStatusClosedSL     = "CLOSED_SL"
	PositionStatusClosedManual = "CLOSED_MANUAL"
	PositionStatusUntracked    = "UNTRACKED"
)

// Position adalah order nyata yang hidup di server broker.
// Posisi tidak pernah batal; hanya OPEN lalu CLOSED dengan alasan.
type Position struct {
	Base
	UserID           string  `gorm:"type:varchar(36);index;not null" json:"user_id"`
	BrokerAccountID  string  `gorm:"type:varchar(36);index;not null" json:"broker_account_id"`
	SourceSignalID   string  `gorm:"type:varchar(64);index" json:"source_signal_id"`
	Symbol           string  `gorm:"type:varchar(20);index;not null" json:"symbol"`
	StrategyVersion  string  `gorm:"type:varchar(20)" json:"strategy_version"`
	Direction        string  `gorm:"type:varchar(10);not null" json:"direction"`
	TicketNumber     string  `gorm:"type:varchar(64);index" json:"ticket_number"`
	LotSize          float64 `json:"lot_size"`
	OpenPrice        float64 `json:"open_price"`
	SignalEntryPrice float64 `gorm:"not null;default:0" json:"signal_entry_price"`
	StopLoss         float64 `json:"stop_loss"`
	TakeProfit       float64 `json:"take_profit"`
	// Snapshot awal saat posisi dibuka agar R & proteksi tetap akurat
	// setelah Break Even menggeser SL atau Partial Close mengurangi lot.
	InitialStopLoss       float64    `gorm:"not null;default:0" json:"initial_stop_loss"`
	InitialLotSize        float64    `gorm:"not null;default:0" json:"initial_lot_size"`
	BreakevenMovedAt      *time.Time `json:"breakeven_moved_at,omitempty"`
	PartialClosedAt       *time.Time `json:"partial_closed_at,omitempty"`
	PartialClosedLot      float64    `gorm:"not null;default:0" json:"partial_closed_lot"`
	PartialClosePrice     float64    `gorm:"not null;default:0" json:"partial_close_price"`
	PartialClosedProfit   *float64   `json:"partial_closed_profit,omitempty"`
	SLRuleStepDone        int        `gorm:"not null;default:0" json:"sl_rule_step_done"`
	PartialRuleStepDone   int        `gorm:"not null;default:0" json:"partial_rule_step_done"`
	EffectiveTargetRR     float64    `gorm:"type:numeric(4,2);not null;default:0" json:"effective_target_rr"`
	Htf                   string     `gorm:"type:varchar(10);not null;default:''" json:"htf,omitempty"`
	Ltf                   string     `gorm:"type:varchar(10);not null;default:''" json:"ltf,omitempty"`
	TradeMgmtHash         string     `gorm:"column:trade_mgmt_hash;type:varchar(32);index;not null;default:''" json:"trade_mgmt_hash,omitempty"`
	TradeMgmtSnapshotJSON string     `gorm:"column:trade_mgmt_snapshot_json;type:text;not null;default:''" json:"-"`
	ExitPrice             float64    `json:"exit_price"`
	ProfitLoss            float64    `json:"profit_loss"`
	Currency              string     `gorm:"type:varchar(12);not null;default:''" json:"currency,omitempty"`
	OutcomeR              float64    `json:"outcome_r"`
	RiskPercent           float64    `json:"risk_percent"`
	Status                string     `gorm:"type:varchar(24);index;not null" json:"status"`
	IsDryRun              bool       `gorm:"not null;default:false" json:"is_dry_run"`
	OpenedAt              time.Time  `json:"opened_at"`
	ClosedAt              *time.Time `json:"closed_at"`
}

// TableName menetapkan nama tabel.
func (Position) TableName() string {
	return "position"
}
