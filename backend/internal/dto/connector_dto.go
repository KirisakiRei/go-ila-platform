package dto

import (
	"time"

	"ila/backend/internal/model"
)

// ConnectorHealthResponse merangkum status kesehatan konektor lokal per akun.
type ConnectorHealthResponse struct {
	// Status: "online" | "standby" | "offline" | "unconfigured"
	Status             string            `json:"status"`
	ExecutionVia       string            `json:"execution_via"`
	IsPropFirm         bool              `json:"is_prop_firm"`
	HasToken           bool              `json:"has_token"`
	ClientType         string            `json:"client_type,omitempty"`
	DeviceName         string            `json:"device_name,omitempty"`
	ClientVersion      string            `json:"client_version,omitempty"`
	LatestVersion      string            `json:"latest_version,omitempty"`
	UpdateAvailable    bool              `json:"update_available,omitempty"`
	BrokerLoginBound   string            `json:"broker_login_bound,omitempty"`
	BrokerServer       string            `json:"broker_server,omitempty"`
	LatencyMS          int               `json:"latency_ms"`
	Balance            float64           `json:"balance"`
	Equity             float64           `json:"equity"`
	Currency           string            `json:"currency,omitempty"`
	OpenPositionsCount int               `json:"open_positions_count"`
	LastHeartbeatAt    *time.Time        `json:"last_heartbeat_at,omitempty"`
	HasFCM             bool              `json:"has_fcm"`
	ManagedVPS         *VPSSlotHealthDTO `json:"managed_vps,omitempty"`
}

// CreateMT5AccountRequest membuat akun MetaTrader 5 atau 4 yang terhubung lewat EA.
type CreateMT5AccountRequest struct {
	BrokerType     string  `json:"broker_type" binding:"omitempty,oneof=mt5 mt4"`
	Label          string  `json:"label" binding:"required,min=2,max=60"`
	Mode           string  `json:"mode" binding:"omitempty,oneof=manual auto"`
	RiskMode       string  `json:"risk_mode" binding:"omitempty,oneof=percent lot"`
	RiskPercent    float64 `json:"risk_percent"`
	RiskBasis      string  `json:"risk_basis" binding:"omitempty,oneof=dynamic initial_equity"`
	RiskBaseEquity float64 `json:"risk_base_equity"`
	LotSize        float64 `json:"lot_size"`
	MaxDailyTrades int     `json:"max_daily_trades"`
	MaxWinStop     *int    `json:"max_win_stop"`
	IsPropFirm     *bool   `json:"is_prop_firm"`
}

// ConnectorTokenResponse mengembalikan token konektor sekali tampil saat
// pembuatan atau rotasi token.
type ConnectorTokenResponse struct {
	Account        *AccountResponse `json:"account,omitempty"`
	AccountID      string           `json:"account_id"`
	ConnectorToken string           `json:"connector_token"`
	MagicNumber    int64            `json:"magic_number"`
}

// UpdateExecutionModeRequest mengubah jalur eksekusi dan penanda Prop Firm.
type UpdateExecutionModeRequest struct {
	ExecutionVia *string `json:"execution_via" binding:"omitempty,oneof=cloud connector connector_fallback_cloud"`
	IsPropFirm   *bool   `json:"is_prop_firm"`
}

// ConnectorHeartbeatRequest dikirim berkala oleh MT5 EA, Desktop, atau Android APK.
type ConnectorHeartbeatRequest struct {
	DeviceName         string   `json:"device_name" binding:"omitempty,max=100"`
	ClientVersion      string   `json:"client_version,omitempty" binding:"omitempty,max=24"`
	BrokerLogin        string   `json:"broker_login" binding:"omitempty,max=64"`
	BrokerServer       string   `json:"broker_server" binding:"omitempty,max=120"`
	TerminalConnected  *bool    `json:"terminal_connected,omitempty"`
	LatencyMS          int      `json:"latency_ms" binding:"omitempty,min=0,max=60000"`
	Balance            float64  `json:"balance"`
	Equity             float64  `json:"equity"`
	Currency           string   `json:"currency" binding:"omitempty,max=16"`
	OpenPositionsCount int      `json:"open_positions_count" binding:"omitempty,min=0"`
	Symbols            []string `json:"symbols,omitempty"`
}

// ConnectorAccountConfig dikirim balik saat heartbeat agar konektor tahu aturan terbaru.
type ConnectorAccountConfig struct {
	AccountID            string                   `json:"account_id"`
	BrokerType           string                   `json:"broker_type"`
	Mode                 string                   `json:"mode"`
	RiskMode             string                   `json:"risk_mode"`
	RiskPercent          float64                  `json:"risk_percent"`
	RiskBasis            string                   `json:"risk_basis"`
	RiskBaseEquity       float64                  `json:"risk_base_equity"`
	LotSize              float64                  `json:"lot_size"`
	MaxDailyTrades       int                      `json:"max_daily_trades"`
	MagicNumber          int64                    `json:"magic_number"`
	BreakevenEnabled     bool                     `json:"breakeven_enabled"`
	BreakevenTriggerR    float64                  `json:"breakeven_trigger_r"`
	PartialCloseEnabled  bool                     `json:"partial_close_enabled"`
	PartialClosePercent  int                      `json:"partial_close_percent"`
	PartialCloseTriggerR float64                  `json:"partial_close_trigger_r"`
	TargetRR             *float64                 `json:"target_rr,omitempty"`
	SLRules              []model.SLMoveRule       `json:"sl_rules,omitempty"`
	PartialRules         []model.PartialCloseRule `json:"partial_rules,omitempty"`
	IsActive             bool                     `json:"is_active"`
	IsFrozen             bool                     `json:"is_frozen"`
}

// ConnectorTrackedPosition membawa snapshot posisi OPEN beserta aturan proteksinya
// pada balasan Heartbeat agar konektor memulihkan pemantauan Auto Move SL dan
// Partial Close setelah restart (rehydrate).
type ConnectorTrackedPosition struct {
	Ticket           string                   `json:"ticket"`
	Symbol           string                   `json:"symbol"`
	Side             string                   `json:"side"`
	OpenPrice        float64                  `json:"open_price"`
	SignalEntryPrice float64                  `json:"signal_entry_price,omitempty"`
	InitialSL        float64                  `json:"initial_sl"`
	InitialLots      float64                  `json:"initial_lots"`
	CurrentLots      float64                  `json:"current_lots"`
	SLStepDone       int                      `json:"sl_step_done"`
	PartialStepDone  int                      `json:"partial_step_done"`
	SLRules          []model.SLMoveRule       `json:"sl_rules,omitempty"`
	PartialRules     []model.PartialCloseRule `json:"partial_rules,omitempty"`
}

// ConnectorHeartbeatResponse adalah balasan heartbeat beserta konfigurasi akun terkini.
type ConnectorHeartbeatResponse struct {
	ServerTime    time.Time                  `json:"server_time"`
	LeaseTTL      int                        `json:"lease_ttl_seconds"`
	Config        ConnectorAccountConfig     `json:"config"`
	OpenPositions []ConnectorTrackedPosition `json:"open_positions,omitempty"`
}

// ConnectorProtectionPayload adalah snapshot aturan BE/Partial yang disertakan pada perintah OPEN.
type ConnectorProtectionPayload struct {
	BreakevenEnabled     bool                     `json:"breakeven_enabled"`
	BreakevenTriggerR    float64                  `json:"breakeven_trigger_r"`
	PartialCloseEnabled  bool                     `json:"partial_close_enabled"`
	PartialClosePercent  int                      `json:"partial_close_percent"`
	PartialCloseTriggerR float64                  `json:"partial_close_trigger_r"`
	SLRules              []model.SLMoveRule       `json:"sl_rules,omitempty"`
	PartialRules         []model.PartialCloseRule `json:"partial_rules,omitempty"`
}

// ConnectorOpenPayload adalah muatan perintah OPEN untuk MT5 EA / Desktop / Android APK.
type ConnectorOpenPayload struct {
	SignalID              string                     `json:"signal_id"`
	Symbol                string                     `json:"symbol"`
	Side                  string                     `json:"side"`
	StrategyVersion       string                     `json:"strategy_version"`
	RiskMode              string                     `json:"risk_mode"`
	RiskPercent           float64                    `json:"risk_percent"`
	RiskBasis             string                     `json:"risk_basis,omitempty"`
	RiskBaseEquity        float64                    `json:"risk_base_equity,omitempty"`
	FixedLot              float64                    `json:"fixed_lot"`
	EntryRef              float64                    `json:"entry_ref"`
	StopLoss              float64                    `json:"stop_loss"`
	TakeProfit            float64                    `json:"take_profit"`
	MaxSlippagePips       float64                    `json:"max_slippage_pips"`
	MaxSlippagePrice      float64                    `json:"max_slippage_price,omitempty"`
	MagicNumber           int64                      `json:"magic_number"`
	JitterMS              int                        `json:"jitter_ms"`
	Htf                   string                     `json:"htf,omitempty"`
	Ltf                   string                     `json:"ltf,omitempty"`
	EffectiveTargetRR     float64                    `json:"effective_target_rr,omitempty"`
	TradeMgmtHash         string                     `json:"trade_mgmt_hash,omitempty"`
	TradeMgmtSnapshotJSON string                     `json:"trade_mgmt_snapshot_json,omitempty"`
	Protection            ConnectorProtectionPayload `json:"protection"`
}

// ConnectorCommandResponse adalah perintah yang dikirim ke konektor lewat poll/ws.
type ConnectorCommandResponse struct {
	CommandID      string    `json:"command_id"`
	IdempotencyKey string    `json:"idempotency_key"`
	SignalID       string    `json:"signal_id"`
	Action         string    `json:"action"`
	Payload        any       `json:"payload"`
	ExpiresAt      time.Time `json:"expires_at"`
	CreatedAt      time.Time `json:"created_at"`
}

// ConnectorCommandReportRequest dikirim konektor sesudah menembak broker.
type ConnectorCommandReportRequest struct {
	Status        string  `json:"status" binding:"required,oneof=EXECUTED REJECTED"`
	Ticket        string  `json:"ticket" binding:"omitempty,max=64"`
	ExecutedPrice float64 `json:"executed_price"`
	Lots          float64 `json:"lots"`
	StopLoss      float64 `json:"stop_loss"`
	TakeProfit    float64 `json:"take_profit"`
	RiskPercent   float64 `json:"risk_percent"`
	OpenedAt      int64   `json:"opened_at"`
	ErrorCode     string  `json:"error_code" binding:"omitempty,max=64"`
	ErrorMessage  string  `json:"error_message" binding:"omitempty,max=255"`
}

// ConnectorEventRequest melapor perubahan posisi real-time (BE, Partial, TP, SL, Manual).
type ConnectorEventRequest struct {
	EventKey      string   `json:"event_key" binding:"required,min=3,max=128"`
	EventType     string   `json:"event_type" binding:"required,oneof=OPENED BREAKEVEN PARTIAL_CLOSE CLOSED_TP CLOSED_SL CLOSED_MANUAL"`
	Ticket        string   `json:"ticket" binding:"required,max=64"`
	NewTicket     string   `json:"new_ticket,omitempty" binding:"omitempty,max=64"`
	Symbol        string   `json:"symbol" binding:"omitempty,max=20"`
	StopLoss      float64  `json:"stop_loss"`
	TakeProfit    float64  `json:"take_profit"`
	RemainingLots float64  `json:"remaining_lots"`
	PartialLot    float64  `json:"partial_lot"`
	PartialPrice  float64  `json:"partial_price"`
	PartialProfit *float64 `json:"partial_profit,omitempty"`
	ExitPrice     float64  `json:"exit_price"`
	ProfitLoss    float64  `json:"profit_loss"`
	OccurredAt    int64    `json:"occurred_at"`
}

// ConnectorClosedPositionItem adalah satu riwayat posisi tutup untuk rekonsiliasi.
type ConnectorClosedPositionItem struct {
	Ticket     string  `json:"ticket" binding:"required,max=64"`
	Reason     string  `json:"reason" binding:"omitempty,oneof=CLOSED_TP CLOSED_SL CLOSED_MANUAL"`
	ExitPrice  float64 `json:"exit_price"`
	ProfitLoss float64 `json:"profit_loss"`
	ClosedAt   int64   `json:"closed_at"`
}

// ConnectorPositionsSyncRequest menyinkronkan posisi setelah konektor sempat offline.
type ConnectorPositionsSyncRequest struct {
	OpenTickets []string                      `json:"open_tickets"`
	Closed      []ConnectorClosedPositionItem `json:"closed"`
}

// ConnectorFCMTokenRequest mendaftarkan/memperbarui FCM token perangkat Android.
type ConnectorFCMTokenRequest struct {
	FCMToken string `json:"fcm_token" binding:"required,min=10,max=512"`
}

// ConnectorBootstrapResponse mengembalikan konfigurasi siap pakai untuk
// menyambungkan 1 akun cTrader / Match-Trader langsung ke aplikasi desktop/HP user.
type ConnectorBootstrapResponse struct {
	AccountID           string `json:"account_id"`
	Label               string `json:"label"`
	BrokerType          string `json:"broker_type"`
	ConnectorToken      string `json:"connector_token"`
	MatchTraderToken    string `json:"matchtrader_token,omitempty"`
	MatchTraderBaseURL  string `json:"matchtrader_base_url,omitempty"`
	CTraderAccountID    string `json:"ctrader_account_id,omitempty"`
	CTraderAccessToken  string `json:"ctrader_access_token,omitempty"`
	CTraderRefreshToken string `json:"ctrader_refresh_token,omitempty"`
	CTraderLive         bool   `json:"ctrader_live,omitempty"`
	CTraderClientID     string `json:"ctrader_client_id,omitempty"`
	CTraderClientSecret string `json:"ctrader_client_secret,omitempty"`
}
