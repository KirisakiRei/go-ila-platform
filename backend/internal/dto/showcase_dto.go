package dto

import "time"

// --- Public Showcase DTOs (strict whitelist, tidak pernah memuat data sensitif akun) ---

type PublicShowcaseInvestorAccess struct {
	Server           string `json:"server"`
	Login            string `json:"login"`
	InvestorPassword string `json:"investor_password"`
}

type PublicShowcaseStats struct {
	InitialBalance float64 `json:"initial_balance"`
	Balance        float64 `json:"balance"`
	Equity         float64 `json:"equity"`
	FloatingPnL    float64 `json:"floating_pnl"`
	NetPnL         float64 `json:"net_pnl"`
	NetPnLPct      float64 `json:"net_pnl_pct"`
	TotalR         float64 `json:"total_r"`
	TotalTrades    int     `json:"total_trades"`
	WinCount       int     `json:"win_count"`
	LossCount      int     `json:"loss_count"`
	BreakevenCount int     `json:"breakeven_count"`
	WinRate        float64 `json:"win_rate"`
	ProfitFactor   float64 `json:"profit_factor"`
	MaxDrawdownPct float64 `json:"max_drawdown_pct"`
	OpenCount      int     `json:"open_count"`
}

type PublicShowcaseEquityPoint struct {
	Time    time.Time `json:"time"`
	Balance float64   `json:"balance"`
	PnL     float64   `json:"pnl"`
	R       float64   `json:"r"`
	Symbol  string    `json:"symbol,omitempty"`
}

type PublicShowcasePositionItem struct {
	ID                  string     `json:"id"`
	Symbol              string     `json:"symbol"`
	StrategyVersion     string     `json:"strategy_version"`
	Htf                 string     `json:"htf"`
	Ltf                 string     `json:"ltf"`
	Direction           string     `json:"direction"`
	TicketNumber        string     `json:"ticket_number"`
	LotSize             float64    `json:"lot_size"`
	InitialLotSize      float64    `json:"initial_lot_size"`
	OpenPrice           float64    `json:"open_price"`
	SignalEntryPrice    float64    `json:"signal_entry_price"`
	StopLoss            float64    `json:"stop_loss"`
	InitialStopLoss     float64    `json:"initial_stop_loss"`
	TakeProfit          float64    `json:"take_profit"`
	ExitPrice           float64    `json:"exit_price"`
	ProfitLoss          float64    `json:"profit_loss"`
	Currency            string     `json:"currency"`
	OutcomeR            float64    `json:"outcome_r"`
	RiskPercent         float64    `json:"risk_percent"`
	Status              string     `json:"status"`
	BreakevenMovedAt    *time.Time `json:"breakeven_moved_at,omitempty"`
	PartialClosedAt     *time.Time `json:"partial_closed_at,omitempty"`
	PartialClosedLot    float64    `json:"partial_closed_lot,omitempty"`
	PartialClosedProfit *float64   `json:"partial_closed_profit,omitempty"`
	OpenedAt            time.Time  `json:"opened_at"`
	ClosedAt            *time.Time `json:"closed_at,omitempty"`
}

type PublicShowcaseOverviewResponse struct {
	Slug              string                        `json:"slug"`
	Title             string                        `json:"title"`
	Subtitle          string                        `json:"subtitle"`
	BrokerDisplayName string                        `json:"broker_display_name"`
	AccountTierLabel  string                        `json:"account_tier_label"`
	Currency          string                        `json:"currency"`
	StartedAt         time.Time                     `json:"started_at"`
	IsLiveConnected   bool                          `json:"is_live_connected"`
	LastSyncedAt      *time.Time                    `json:"last_synced_at,omitempty"`
	Stats             PublicShowcaseStats           `json:"stats"`
	EquityCurve       []PublicShowcaseEquityPoint   `json:"equity_curve"`
	OpenPositions     []PublicShowcasePositionItem  `json:"open_positions"`
	Symbols           []string                      `json:"symbols"`
	InvestorAccess    *PublicShowcaseInvestorAccess `json:"investor_access,omitempty"`
	GeneratedAt       time.Time                     `json:"generated_at"`
}

type PublicShowcaseTradesQuery struct {
	Page    int    `form:"page,default=1" binding:"omitempty,min=1"`
	PerPage int    `form:"per_page,default=20" binding:"omitempty,min=1,max=100"`
	Symbol  string `form:"symbol" binding:"omitempty,max=30"`
	Status  string `form:"status" binding:"omitempty,oneof=CLOSED_TP CLOSED_SL CLOSED_MANUAL"`
}

type PublicShowcaseCandle struct {
	Time  int64   `json:"time"`
	Open  float64 `json:"open"`
	High  float64 `json:"high"`
	Low   float64 `json:"low"`
	Close float64 `json:"close"`
}

type PublicShowcaseTradeChartResponse struct {
	Position      PublicShowcasePositionItem `json:"position"`
	FeedSource    string                     `json:"feed_source"`
	HTF           string                     `json:"htf"`
	LTF           string                     `json:"ltf"`
	HTFCandles    []PublicShowcaseCandle     `json:"htf_candles"`
	LTFCandles    []PublicShowcaseCandle     `json:"ltf_candles"`
	IsLiveCandles bool                       `json:"is_live_candles"`
	SignalSummary string                     `json:"signal_summary,omitempty"`
	HtfSweepJSON  string                     `json:"htf_sweep_json,omitempty"`
	CisdJSON      string                     `json:"cisd_json,omitempty"`
	PublishedAt   *time.Time                 `json:"published_at,omitempty"`
}

// --- Admin Showcase DTOs ---

type AdminShowcaseAccountOption struct {
	ID         string  `json:"id"`
	Label      string  `json:"label"`
	BrokerType string  `json:"broker_type"`
	Mode       string  `json:"mode"`
	UserEmail  string  `json:"user_email"`
	IsActive   bool    `json:"is_active"`
	Balance    float64 `json:"balance"`
	Currency   string  `json:"currency"`
}

type AdminShowcaseItem struct {
	ID                       string    `json:"id"`
	Slug                     string    `json:"slug"`
	Title                    string    `json:"title"`
	Subtitle                 string    `json:"subtitle"`
	BrokerAccountID          string    `json:"broker_account_id"`
	BrokerAccountLabel       string    `json:"broker_account_label"`
	BrokerType               string    `json:"broker_type"`
	BrokerDisplayName        string    `json:"broker_display_name"`
	AccountTierLabel         string    `json:"account_tier_label"`
	InitialBalance           float64   `json:"initial_balance"`
	Currency                 string    `json:"currency"`
	StartedAt                time.Time `json:"started_at"`
	IsEnabled                bool      `json:"is_enabled"`
	MT5Server                string    `json:"mt5_server"`
	MT5Login                 string    `json:"mt5_login"`
	MT5InvestorPassword      string    `json:"mt5_investor_password"`
	DiscordEnabled           bool      `json:"discord_enabled"`
	DiscordWebhookConfigured bool      `json:"discord_webhook_configured"`
	PublicBaseURL            string    `json:"public_base_url"`
	PublicURL                string    `json:"public_url"`
	CreatedAt                time.Time `json:"created_at"`
	UpdatedAt                time.Time `json:"updated_at"`
}

type AdminShowcaseUpsertRequest struct {
	Slug                string  `json:"slug" binding:"required,min=2,max=64"`
	Title               string  `json:"title" binding:"required,min=3,max=120"`
	Subtitle            string  `json:"subtitle" binding:"omitempty,max=240"`
	BrokerAccountID     string  `json:"broker_account_id" binding:"required"`
	BrokerDisplayName   string  `json:"broker_display_name" binding:"omitempty,max=80"`
	AccountTierLabel    string  `json:"account_tier_label" binding:"omitempty,max=40"`
	InitialBalance      float64 `json:"initial_balance" binding:"required,gt=0"`
	Currency            string  `json:"currency" binding:"omitempty,max=12"`
	StartedAt           string  `json:"started_at" binding:"omitempty"`
	IsEnabled           bool    `json:"is_enabled"`
	MT5Server           string  `json:"mt5_server" binding:"omitempty,max=120"`
	MT5Login            string  `json:"mt5_login" binding:"omitempty,max=64"`
	MT5InvestorPassword string  `json:"mt5_investor_password" binding:"omitempty,max=120"`
	DiscordEnabled      bool    `json:"discord_enabled"`
	// Kosong = pertahankan webhook lama saat update; isi untuk ganti; kirim "CLEAR" untuk hapus.
	DiscordWebhookURL string `json:"discord_webhook_url" binding:"omitempty,max=500"`
	PublicBaseURL     string `json:"public_base_url" binding:"omitempty,max=200"`
}
