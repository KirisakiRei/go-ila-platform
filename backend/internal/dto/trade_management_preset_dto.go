package dto

import "ila/backend/internal/model"

// TradeManagementPresetsQuery adalah parameter filter & pagination untuk daftar
// rekomendasi setelan Trade Management komunitas.
type TradeManagementPresetsQuery struct {
	Page          int    `form:"page,default=1" binding:"omitempty,min=1"`
	PerPage       int    `form:"per_page,default=10" binding:"omitempty,min=1,max=50"`
	Symbol        string `form:"symbol" binding:"omitempty,max=20"`
	Htf           string `form:"htf" binding:"omitempty,max=10"`
	Ltf           string `form:"ltf" binding:"omitempty,max=10"`
	Style         string `form:"style" binding:"omitempty,oneof=all official conservative balanced runner"`
	Sort          string `form:"sort,default=recommended" binding:"omitempty,oneof=recommended popular winrate total_r avg_r"`
	QualifiedOnly bool   `form:"qualified_only"`
	CurrentHash   string `form:"current_hash" binding:"omitempty,max=32"`
}

// TradeManagementScopeResolved menjelaskan scope data yang dipakai setelah
// mekanisme fallback cold-start bila data spesifik pair/cycle belum cukup.
type TradeManagementScopeResolved struct {
	RequestedSymbol string `json:"requested_symbol,omitempty"`
	RequestedCycle  string `json:"requested_cycle,omitempty"`
	FallbackUsed    bool   `json:"fallback_used"`
	FallbackLabel   string `json:"fallback_label,omitempty"`
}

// TradeManagementCurrentConfig merangkum posisi setelan aktif pengguna dibanding
// statistik komunitas pada scope terkait.
type TradeManagementCurrentConfig struct {
	TradeMgmtHash      string  `json:"trade_mgmt_hash"`
	Rank               int     `json:"rank"`
	TotalRanked        int     `json:"total_ranked"`
	WinRate            float64 `json:"win_rate"`
	TotalR             float64 `json:"total_r"`
	AvgR               float64 `json:"avg_r"`
	TotalTrades        int     `json:"total_trades"`
	ActiveAccountCount int     `json:"active_account_count"`
}

// TradeManagementPresetItem adalah satu baris/kartu setelan Trade Management.
type TradeManagementPresetItem struct {
	Rank               int                      `json:"rank"`
	Badge              string                   `json:"badge"`
	ScopeHint          string                   `json:"scope_hint,omitempty"`
	TradeMgmtHash      string                   `json:"trade_mgmt_hash"`
	Label              string                   `json:"label"`
	Hint               string                   `json:"hint,omitempty"`
	IsOfficial         bool                     `json:"is_official"`
	IsQualified        bool                     `json:"is_qualified"`
	StyleBucket        string                   `json:"style_bucket"`
	TargetRR           *float64                 `json:"target_rr"`
	SLRules            []model.SLMoveRule       `json:"sl_rules"`
	PartialRules       []model.PartialCloseRule `json:"partial_rules"`
	WinRate            float64                  `json:"win_rate"`
	TotalR             float64                  `json:"total_r"`
	AvgR               float64                  `json:"avg_r"`
	TotalTrades        int                      `json:"total_trades"`
	WinTrades          int                      `json:"win_trades"`
	BreakevenTrades    int                      `json:"breakeven_trades"`
	LossTrades         int                      `json:"loss_trades"`
	ActiveAccountCount int                      `json:"active_account_count"`
	UniqueAccountCount int                      `json:"unique_account_count"`
}

// TradeManagementPresetFilterOption menyediakan daftar pair & cycle yang punya data
// untuk dropdown filter pada Modal Lihat Semua.
type TradeManagementPresetFilterOption struct {
	Symbols []string        `json:"symbols"`
	Cycles  []TimeframePair `json:"cycles"`
}

// TradeManagementPresetsResponse adalah isi `data` untuk GET /api/v1/trade-management/presets.
type TradeManagementPresetsResponse struct {
	ScopeResolved TradeManagementScopeResolved      `json:"scope_resolved"`
	CurrentConfig *TradeManagementCurrentConfig     `json:"current_config,omitempty"`
	Filters       TradeManagementPresetFilterOption `json:"filters"`
	Items         []TradeManagementPresetItem       `json:"items"`
}

// UpdatePairTimeframeTradeManagementRequest menyimpan atau mereset override
// Trade Management untuk satu (symbol, strategy, htf, ltf) milik akun broker.
type UpdatePairTimeframeTradeManagementRequest struct {
	Symbol            string                   `json:"symbol" binding:"required,max=20"`
	Strategy          string                   `json:"strategy" binding:"required,oneof=ila-2.0 ila-3.0"`
	Htf               string                   `json:"htf" binding:"required,max=10"`
	Ltf               string                   `json:"ltf" binding:"required,max=10"`
	UseAccountDefault bool                     `json:"use_account_default"`
	TargetRR          *float64                 `json:"target_rr"`
	SLRules           []model.SLMoveRule       `json:"sl_rules"`
	PartialRules      []model.PartialCloseRule `json:"partial_rules"`
}

// AccountCycleOverrideSummary merangkum satu override Trade Management aktif
// pada level pair × time cycle milik sebuah akun broker.
type AccountCycleOverrideSummary struct {
	Symbol       string                   `json:"symbol"`
	Strategy     string                   `json:"strategy"`
	Htf          string                   `json:"htf"`
	Ltf          string                   `json:"ltf"`
	Summary      string                   `json:"summary"`
	TargetRR     *float64                 `json:"target_rr"`
	SLRules      []model.SLMoveRule       `json:"sl_rules"`
	PartialRules []model.PartialCloseRule `json:"partial_rules"`
}
