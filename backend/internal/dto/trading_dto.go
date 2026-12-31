package dto

import (
	"time"

	"ila/backend/internal/market"
)

// SignalCandle adalah satu lilin yang menyertai rincian sweep/CISD.
//
// Chart memakai ini untuk menempatkan garis dan panah tepat pada lilin yang
// dimaksud engine, tanpa perlu menebak dari waktu.
type SignalCandle struct {
	Timestamp time.Time `json:"timestamp"`
	Open      float64   `json:"open"`
	High      float64   `json:"high"`
	Low       float64   `json:"low"`
	Close     float64   `json:"close"`
	IsClosed  bool      `json:"is_closed"`
}

// SignalFairValueGap adalah area FVG yang terbentuk pada sweep HTF.
type SignalFairValueGap struct {
	Type      string     `json:"type,omitempty"`
	Top       float64    `json:"top"`
	Bottom    float64    `json:"bottom"`
	Candle3At *time.Time `json:"candle3_time,omitempty"`
	Mitigated bool       `json:"mitigated"`
}

// SignalHtfSweep adalah rincian sweep timeframe besar untuk tampilan radar.
type SignalHtfSweep struct {
	Detected        bool                `json:"detected"`
	SweepInProgress bool                `json:"sweep_in_progress"`
	Direction       string              `json:"direction"`
	FVG             *SignalFairValueGap `json:"fvg,omitempty"`
	SweepCandle     *SignalCandle       `json:"sweep_candle,omitempty"`
	SweptCandle     *SignalCandle       `json:"swept_candle,omitempty"`
	StopLoss        float64             `json:"stop_loss"`
	TargetDOL       float64             `json:"target_dol"`
	Details         string              `json:"details"`
	SweepTime       *time.Time          `json:"sweep_time,omitempty"`
}

// SignalCISD adalah rincian konfirmasi momentum timeframe kecil untuk tampilan radar.
type SignalCISD struct {
	Detected    bool          `json:"detected"`
	Direction   string        `json:"direction"`
	RefCandle   *SignalCandle `json:"ref_candle,omitempty"`
	BreakCandle *SignalCandle `json:"break_candle,omitempty"`
	CISDLevel   float64       `json:"cisd_level"`
	ExtremeSL   float64       `json:"extreme_sl"`
	EntryPrice  float64       `json:"entry_price"`
	Details     string        `json:"details"`
	BreakTime   *time.Time    `json:"break_time,omitempty"`
}

// SignalResponse adalah satu sinyal seperti yang dilihat user.
// Untuk tier Free, sinyal baru muncul setelah delay 15 menit.
type SignalResponse struct {
	SignalID        string `json:"signal_id"`
	Symbol          string `json:"symbol"`
	StrategyVersion string `json:"strategy_version"`
	EngineVersion   string `json:"engine_version"`
	// Htf/Ltf adalah pasangan timeframe sumber sinyal. Kosong bila engine belum
	// mengirimkannya; UI tidak boleh menampilkan apa pun dalam kasus itu.
	Htf string `json:"htf"`
	Ltf string `json:"ltf"`
	// FeedSource adalah sumber candle yang dipakai engine saat sinyal ini
	// dihitung, mis. "FOREXCOM". Dashboard memakai nilai ini sebagai label
	// broker pada chart.
	FeedSource   string          `json:"feed_source,omitempty"`
	Direction    string          `json:"direction"`
	EntryPrice   float64         `json:"entry_price"`
	StopLoss     float64         `json:"stop_loss"`
	TakeProfit   float64         `json:"take_profit"`
	RiskReward   float64         `json:"risk_reward"`
	Status       string          `json:"status"`
	Summary      string          `json:"summary,omitempty"`
	NextAction   string          `json:"next_action,omitempty"`
	RejectReason string          `json:"reject_reason,omitempty"`
	HtfSweep     *SignalHtfSweep `json:"htf_sweep,omitempty"`
	Cisd         *SignalCISD     `json:"cisd,omitempty"`
	QuarterInfo  string          `json:"quarter_info,omitempty"`
	SSMTResult   string          `json:"ssmt_result,omitempty"`
	PublishedAt  time.Time       `json:"published_at"`
	// UpdatedAt adalah kapan baris sinyal terakhir diperbarui (mis. ringkasan
	// dan masa berlaku disegarkan engine). UI memakainya untuk label "Update"
	// agar tidak tampak macet pada waktu terbit pertama.
	UpdatedAt          time.Time `json:"updated_at"`
	ExpiresAt          time.Time `json:"expires_at"`
	IsWatched          bool      `json:"is_watched"`
	CanConfirm         bool      `json:"can_confirm"`
	EligibleAccountIDs []string  `json:"eligible_account_ids,omitempty"`
	ExecutedAccountIDs []string  `json:"executed_account_ids,omitempty"`
	Delayed            bool      `json:"delayed"`
	// Locked menandakan sinyal berada di luar kuota harian tier Free.
	// Seluruh angka harga dan arah dikosongkan di server agar tidak bocor di klien.
	Locked     bool   `json:"locked,omitempty"`
	LockReason string `json:"lock_reason,omitempty"`

	// Hasil akhir / progres setup untuk Histori Setup Sinyal.
	// Bila setup dieksekusi oleh akun user, status posisi nyata disertakan;
	// bila tidak dieksekusi, status evaluasi harga pasar (TP/SL/RUNNING) dipakai.
	EvalStatus       string     `json:"eval_status,omitempty"`
	EvalEntryAt      *time.Time `json:"eval_entry_at,omitempty"`
	EvalAt           *time.Time `json:"eval_at,omitempty"`
	EvalPrice        float64    `json:"eval_price,omitempty"`
	EvalRLower       float64    `json:"eval_r_lower,omitempty"`
	EvalNote         string     `json:"eval_note,omitempty"`
	EvalEvidence     string     `json:"eval_evidence,omitempty"`
	IsExecuted       bool       `json:"is_executed"`
	PositionID       string     `json:"position_id,omitempty"`
	PositionStatus   string     `json:"position_status,omitempty"`
	OutcomeR         float64    `json:"outcome_r,omitempty"`
	ProfitLoss       float64    `json:"profit_loss,omitempty"`
	PositionCurrency string     `json:"position_currency,omitempty"`
	PnLKnown         bool       `json:"pnl_known,omitempty"`
	ClosedAt         *time.Time `json:"closed_at,omitempty"`
}

// PositionResponse adalah posisi hidup atau tertutup milik user.
type PositionResponse struct {
	SourceSignalID      string     `json:"source_signal_id,omitempty"`
	Htf                 string     `json:"htf,omitempty"`
	Ltf                 string     `json:"ltf,omitempty"`
	FeedSource          string     `json:"feed_source,omitempty"`
	ID                  string     `json:"id"`
	BrokerAccountID     string     `json:"broker_account_id,omitempty"`
	Symbol              string     `json:"symbol"`
	StrategyVersion     string     `json:"strategy_version"`
	Direction           string     `json:"direction"`
	TicketNumber        string     `json:"ticket_number"`
	LotSize             float64    `json:"lot_size"`
	OpenPrice           float64    `json:"open_price"`
	SignalEntryPrice    float64    `json:"signal_entry_price,omitempty"`
	StopLoss            float64    `json:"stop_loss"`
	InitialStopLoss     float64    `json:"initial_stop_loss,omitempty"`
	TakeProfit          float64    `json:"take_profit"`
	ExitPrice           float64    `json:"exit_price"`
	ProfitLoss          float64    `json:"profit_loss"`
	Currency            string     `json:"currency,omitempty"`
	OutcomeR            float64    `json:"outcome_r"`
	RiskPercent         float64    `json:"risk_percent"`
	Status              string     `json:"status"`
	IsDryRun            bool       `json:"is_dry_run"`
	BreakevenMovedAt    *time.Time `json:"breakeven_moved_at,omitempty"`
	PartialClosedAt     *time.Time `json:"partial_closed_at,omitempty"`
	PartialClosedLot    float64    `json:"partial_closed_lot,omitempty"`
	PartialClosePrice   float64    `json:"partial_close_price,omitempty"`
	PartialClosedProfit *float64   `json:"partial_closed_profit,omitempty"`
	OpenedAt            time.Time  `json:"opened_at"`
	OpenedAtPair        TimePair   `json:"opened_at_pair"`
	ClosedAt            *time.Time `json:"closed_at,omitempty"`
	ClosedAtPair        *TimePair  `json:"closed_at_pair,omitempty"`
	// PnLKnown=false berarti hasil belum terbaca dari broker. Antarmuka wajib
	// menampilkan "—", bukan US$0,00 yang menyesatkan (plans/19 C9).
	PnLKnown bool `json:"pnl_known"`
}

// DailySummaryResponse menampilkan sisa kuota dan alasan lock hari ini.
type DailySummaryResponse struct {
	Day         string `json:"day"`
	WinCount    int    `json:"win_count"`
	LossCount   int    `json:"loss_count"`
	TotalTrades int    `json:"total_trades"`
	MaxTrades   int    `json:"max_trades"`
	Locked      bool   `json:"locked"`
	LockReason  string `json:"lock_reason,omitempty"`
}

// SignalCandleSnapshotResponse menyajikan arsip potongan candle HTF dan LTF
// untuk satu setup sinyal historis. Available=false bila setup lama belum terekam.
type SignalCandleSnapshotResponse struct {
	Available     bool            `json:"available"`
	SignalID      string          `json:"signal_id,omitempty"`
	Symbol        string          `json:"symbol,omitempty"`
	FeedSource    string          `json:"feed_source,omitempty"`
	HTF           string          `json:"htf,omitempty"`
	LTF           string          `json:"ltf,omitempty"`
	OutcomeStatus string          `json:"outcome_status,omitempty"`
	EntryAt       *time.Time      `json:"entry_at,omitempty"`
	ClosedAt      *time.Time      `json:"closed_at,omitempty"`
	HTFCandles    []market.Candle `json:"htf_candles,omitempty"`
	LTFCandles    []market.Candle `json:"ltf_candles,omitempty"`
}
