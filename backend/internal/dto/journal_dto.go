package dto

import "time"

// JournalStatsResponse adalah ringkasan angka jurnal eksekusi.
//
// Dihitung dari posisi yang sudah ditutup untuk winrate dan total R; posisi
// yang masih berjalan dipisahkan agar angka tidak berubah setiap halaman
// dimuat dan tetap bisa dipakai menilai strategi.
type JournalStatsResponse struct {
	TotalPositions  int     `json:"total_positions"`
	OpenPositions   int     `json:"open_positions"`
	ClosedTP        int     `json:"closed_tp"`
	ClosedSL        int     `json:"closed_sl"`
	ClosedManual    int     `json:"closed_manual"`
	Untracked       int     `json:"untracked"`
	Wins            int     `json:"wins"`
	Losses          int     `json:"losses"`
	WinRate         float64 `json:"win_rate"`
	TotalR          float64 `json:"total_r"`
	AverageR        float64 `json:"average_r"`
	TotalProfit     float64 `json:"total_profit"`
	Currency        string  `json:"currency,omitempty"`
	MixedCurrencies bool    `json:"mixed_currencies,omitempty"`
	DryRunPositions int     `json:"dry_run_positions"`
}

// JournalSkippedResponse adalah satu sinyal yang tidak berakhir sebagai posisi.
//
// Rincian sinyal ikut dikirim agar pengguna bisa menilai mengapa peluang itu
// terlewat (harga sudah lewat, masa berlaku habis, atau dilewati sendiri),
// bukan hanya melihat hitungannya.
type JournalSkippedResponse struct {
	SignalID        string  `json:"signal_id"`
	Symbol          string  `json:"symbol"`
	StrategyVersion string  `json:"strategy_version"`
	Direction       string  `json:"direction"`
	Htf             string  `json:"htf"`
	Ltf             string  `json:"ltf"`
	EntryPrice      float64 `json:"entry_price"`
	StopLoss        float64 `json:"stop_loss"`
	TakeProfit      float64 `json:"take_profit"`
	RiskReward      float64 `json:"risk_reward"`
	// Status adalah status user, bukan status sinyal: satu sinyal bisa
	// ditolak untuk satu akun dan dieksekusi di akun lain.
	Status       string    `json:"status"`
	Reason       string    `json:"reason,omitempty"`
	OccurredAt   time.Time `json:"occurred_at"`
	OccurredPair TimePair  `json:"occurred_at_pair"`
	// Hasil hipotetis setup ini bila tidak dieksekusi. Kosong berarti belum
	// dinilai; nilainya PENDING, RUNNING, TP, SL, NO_ENTRY, atau UNKNOWN.
	EvalStatus    string     `json:"eval_status,omitempty"`
	EvalCheckedAt *time.Time `json:"eval_checked_at,omitempty"`
	EvalEvidence  string     `json:"eval_evidence,omitempty"`
	// EvalEntryAt adalah waktu entry teoritis pada level sinyal saat publikasi,
	// bukan fill broker atau waktu retest. EvalAt menandai akhir setup.
	EvalEntryAt *time.Time `json:"eval_entry_at,omitempty"`
	EvalAt      *time.Time `json:"eval_at,omitempty"`
	EvalPrice   float64    `json:"eval_price,omitempty"`
	EvalRLower  float64    `json:"eval_r_lower,omitempty"`
	EvalNote    string     `json:"eval_note,omitempty"`
}

// JournalResponse adalah isi satu permintaan jurnal.
type JournalResponse struct {
	Stats     JournalStatsResponse     `json:"stats"`
	Positions []PositionResponse       `json:"positions"`
	Skipped   []JournalSkippedResponse `json:"skipped"`
	// SkippedMeta menjelaskan halaman daftar peluang terlewat. Tanpa ini
	// antarmuka hanya tahu baris yang dikirim, tidak tahu masih ada lagi.
	SkippedMeta JournalMetaResponse `json:"skipped_meta"`
	// Filters mengembalikan pilihan yang benar-benar dipakai server, sehingga
	// antarmuka bisa menampilkan rentang yang berlaku.
	Filters JournalFiltersResponse `json:"filters"`
}

// JournalMetaResponse adalah ringkasan halaman daftar peluang terlewat.
type JournalMetaResponse struct {
	Page       int  `json:"page"`
	PerPage    int  `json:"per_page"`
	Total      int  `json:"total"`
	TotalPages int  `json:"total_pages"`
	HasMore    bool `json:"has_more"`
}

// JournalFiltersResponse adalah filter yang dipakai server.
type JournalFiltersResponse struct {
	From            string `json:"from,omitempty"`
	To              string `json:"to,omitempty"`
	BrokerAccountID string `json:"broker_account_id,omitempty"`
	StrategyVersion string `json:"strategy_version,omitempty"`
	Symbol          string `json:"symbol,omitempty"`
	EvalStatus      string `json:"eval_status,omitempty"`
	Htf             string `json:"htf,omitempty"`
	Ltf             string `json:"ltf,omitempty"`
}

// SignalSetupILA2Response menyajikan struktur alur entry terpisah khusus ILA 2.0.
type SignalSetupILA2Response struct {
	SignalID           string     `json:"signal_id"`
	Symbol             string     `json:"symbol"`
	FeedSource         string     `json:"feed_source,omitempty"`
	EngineVersion      string     `json:"engine_version,omitempty"`
	Htf                string     `json:"htf"`
	Ltf                string     `json:"ltf"`
	CycleName          string     `json:"cycle_name,omitempty"`
	Direction          string     `json:"direction"`
	HtfKeyLevelType    string     `json:"htf_key_level_type,omitempty"`
	HtfKeyLevelSubtype string     `json:"htf_key_level_subtype,omitempty"`
	HtfKeyLevelPrice   float64    `json:"htf_key_level_price,omitempty"`
	HtfFvgTop          float64    `json:"htf_fvg_top,omitempty"`
	HtfFvgBottom       float64    `json:"htf_fvg_bottom,omitempty"`
	HtfC2Time          *time.Time `json:"htf_c2_time,omitempty"`
	HtfSwitchedToERL   bool       `json:"htf_switched_to_erl,omitempty"`
	HtfDetails         string     `json:"htf_details,omitempty"`
	CisdModel          string     `json:"cisd_model,omitempty"`
	CisdDirection      string     `json:"cisd_direction,omitempty"`
	CisdLevel          float64    `json:"cisd_level,omitempty"`
	CisdExtremeSL      float64    `json:"cisd_extreme_sl,omitempty"`
	LtfErlType         string     `json:"ltf_erl_type,omitempty"`
	LtfErlPrice        float64    `json:"ltf_erl_price,omitempty"`
	LtfErlStatus       string     `json:"ltf_erl_status,omitempty"`
	CisdBreakTime      *time.Time `json:"cisd_break_time,omitempty"`
	CisdDetails        string     `json:"cisd_details,omitempty"`
	EntryPrice         float64    `json:"entry_price"`
	StopLoss           float64    `json:"stop_loss"`
	TakeProfit         float64    `json:"take_profit"`
	RiskReward         float64    `json:"risk_reward"`
	EntryAt            time.Time  `json:"entry_at"`
	OutcomeStatus      string     `json:"outcome_status,omitempty"`
	OutcomeR           float64    `json:"outcome_r,omitempty"`
	OutcomePrice       float64    `json:"outcome_price,omitempty"`
	OutcomeAt          *time.Time `json:"outcome_at,omitempty"`
}

// SignalSetupILA3Response menyajikan struktur alur entry terpisah khusus ILA 3.0.
type SignalSetupILA3Response struct {
	SignalID           string     `json:"signal_id"`
	Symbol             string     `json:"symbol"`
	FeedSource         string     `json:"feed_source,omitempty"`
	EngineVersion      string     `json:"engine_version,omitempty"`
	Htf                string     `json:"htf"`
	Ltf                string     `json:"ltf"`
	CycleName          string     `json:"cycle_name,omitempty"`
	Direction          string     `json:"direction"`
	SetupType          string     `json:"setup_type,omitempty"`
	SequenceState      string     `json:"sequence_state,omitempty"`
	HtfKeyLevelType    string     `json:"htf_key_level_type,omitempty"`
	HtfKeyLevelSubtype string     `json:"htf_key_level_subtype,omitempty"`
	HtfKeyLevelPrice   float64    `json:"htf_key_level_price,omitempty"`
	HtfFvgTop          float64    `json:"htf_fvg_top,omitempty"`
	HtfFvgBottom       float64    `json:"htf_fvg_bottom,omitempty"`
	QuarterInfo        string     `json:"quarter_info,omitempty"`
	SSMTResult         string     `json:"ssmt_result,omitempty"`
	SSMTConfirmed      bool       `json:"ssmt_confirmed,omitempty"`
	HtfDetails         string     `json:"htf_details,omitempty"`
	CisdModel          string     `json:"cisd_model,omitempty"`
	CisdDirection      string     `json:"cisd_direction,omitempty"`
	CisdLevel          float64    `json:"cisd_level,omitempty"`
	CisdExtremeSL      float64    `json:"cisd_extreme_sl,omitempty"`
	CisdBreakTime      *time.Time `json:"cisd_break_time,omitempty"`
	CisdDetails        string     `json:"cisd_details,omitempty"`
	EntryPrice         float64    `json:"entry_price"`
	StopLoss           float64    `json:"stop_loss"`
	TakeProfit         float64    `json:"take_profit"`
	CriticalZoneTP     float64    `json:"critical_zone_tp,omitempty"`
	FinalZoneTP        float64    `json:"final_zone_tp,omitempty"`
	RiskReward         float64    `json:"risk_reward"`
	EntryAt            time.Time  `json:"entry_at"`
	OutcomeStatus      string     `json:"outcome_status,omitempty"`
	OutcomeR           float64    `json:"outcome_r,omitempty"`
	OutcomePrice       float64    `json:"outcome_price,omitempty"`
	OutcomeAt          *time.Time `json:"outcome_at,omitempty"`
}

// JournalPositionDetailResponse adalah payload halaman detail satu posisi
// (aktif maupun riwayat) beserta sinyal asal dan struktur setup sesuai strategi.
type JournalPositionDetailResponse struct {
	Position  PositionResponse         `json:"position"`
	Signal    *SignalResponse          `json:"signal,omitempty"`
	SetupILA2 *SignalSetupILA2Response `json:"setup_ila2,omitempty"`
	SetupILA3 *SignalSetupILA3Response `json:"setup_ila3,omitempty"`
}

// JournalSkippedDetailResponse adalah payload halaman detail satu sinyal tidak
// tereksekusi beserta sinyal lengkap (untuk chart HTF+LTF) dan struktur setup.
type JournalSkippedDetailResponse struct {
	Skipped   JournalSkippedResponse   `json:"skipped"`
	Signal    *SignalResponse          `json:"signal,omitempty"`
	SetupILA2 *SignalSetupILA2Response `json:"setup_ila2,omitempty"`
	SetupILA3 *SignalSetupILA3Response `json:"setup_ila3,omitempty"`
}

// SignalDetailResponse adalah payload halaman detail satu riwayat sinyal
// beserta struktur setup terpisah (ILA 2.0 vs ILA 3.0) dan tautan posisi bila
// pengguna ikut mengeksekusi sinyal tersebut.
type SignalDetailResponse struct {
	Signal     SignalResponse           `json:"signal"`
	SetupILA2  *SignalSetupILA2Response `json:"setup_ila2,omitempty"`
	SetupILA3  *SignalSetupILA3Response `json:"setup_ila3,omitempty"`
	PositionID string                   `json:"position_id,omitempty"`
}
