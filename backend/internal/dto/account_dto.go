package dto

import (
	"time"

	"ila/backend/internal/model"
)

// CreateAccountRequest mendaftarkan akun broker user.
// Kredensial dikirim sekali, dienkripsi, lalu tidak pernah dikembalikan.
type CreateAccountRequest struct {
	BrokerType     string  `json:"broker_type" binding:"required,oneof=matchtrader ctrader binance_futures bybit_futures okx_futures"`
	Label          string  `json:"label" binding:"max=60"`
	Mode           string  `json:"mode" binding:"omitempty,oneof=manual auto"`
	RiskMode       string  `json:"risk_mode" binding:"omitempty,oneof=percent lot"`
	RiskPercent    float64 `json:"risk_percent"`
	RiskBasis      string  `json:"risk_basis" binding:"omitempty,oneof=dynamic initial_equity"`
	RiskBaseEquity float64 `json:"risk_base_equity"`
	// LotSize dipakai bila RiskMode=lot. Kosong berarti bawaan 0.01.
	LotSize float64 `json:"lot_size"`
	// MaxDailyTrades adalah batas eksekusi harian per akun broker (default mengikuti tier).
	MaxDailyTrades int  `json:"max_daily_trades"`
	MaxWinStop     *int `json:"max_win_stop"`
	IsDryRun       bool `json:"is_dry_run"`

	// Token hanya untuk Match-Trader / cTrader; disimpan terenkripsi.
	Token string `json:"token"`
	// Kredensial & pengaturan khusus Crypto Perpetual Futures (Binance/Bybit/OKX).
	APIKey          string `json:"api_key"`
	APISecret       string `json:"api_secret"`
	Passphrase      string `json:"passphrase"`
	DefaultLeverage int    `json:"default_leverage"`
	MarginMode      string `json:"margin_mode" binding:"omitempty,oneof=isolated cross"`
	// BaseURL opsional bila broker memakai domain sendiri.
	BaseURL string `json:"base_url" binding:"omitempty,url"`
	// Penanda akun Prop Firm & jalur eksekusi (cloud / connector / connector_fallback_cloud).
	IsPropFirm   bool   `json:"is_prop_firm"`
	ExecutionVia string `json:"execution_via" binding:"omitempty,oneof=cloud connector connector_fallback_cloud"`
}

// UpdateAccountRequest mengubah pengaturan akun tanpa menyentuh kredensial.
type UpdateAccountRequest struct {
	Label          *string  `json:"label" binding:"omitempty,max=60"`
	Mode           *string  `json:"mode" binding:"omitempty,oneof=manual auto"`
	RiskMode       *string  `json:"risk_mode" binding:"omitempty,oneof=percent lot"`
	RiskPercent    *float64 `json:"risk_percent"`
	RiskBasis      *string  `json:"risk_basis" binding:"omitempty,oneof=dynamic initial_equity"`
	RiskBaseEquity *float64 `json:"risk_base_equity"`
	// LotSize dipakai bila RiskMode=lot.
	LotSize        *float64 `json:"lot_size"`
	MaxDailyTrades *int     `json:"max_daily_trades"`
	MaxWinStop     *int     `json:"max_win_stop"`
	// ApplyMaxWinStopGlobal bila true menerapkan MaxWinStop ke seluruh akun broker
	// milik user serta menyimpannya sebagai bawaan untuk akun broker baru.
	ApplyMaxWinStopGlobal bool                      `json:"apply_max_win_stop_global"`
	BreakevenEnabled      *bool                     `json:"breakeven_enabled"`
	BreakevenTriggerR     *float64                  `json:"breakeven_trigger_r"`
	PartialCloseEnabled   *bool                     `json:"partial_close_enabled"`
	PartialClosePercent   *int                      `json:"partial_close_percent"`
	PartialCloseTriggerR  *float64                  `json:"partial_close_trigger_r"`
	TargetRR              *float64                  `json:"target_rr"`
	SLRules               *[]model.SLMoveRule       `json:"sl_rules"`
	PartialRules          *[]model.PartialCloseRule `json:"partial_rules"`
	IsActive              *bool                     `json:"is_active"`
	IsDryRun              *bool                     `json:"is_dry_run"`
	// Token bersifat opsional: diisi hanya saat kredensial broker berganti
	// (mis. token MatchTrader kedaluwarsa). Kosong berarti token lama dipakai.
	Token           *string `json:"token" binding:"omitempty,max=4000"`
	APIKey          *string `json:"api_key" binding:"omitempty,max=256"`
	APISecret       *string `json:"api_secret" binding:"omitempty,max=256"`
	Passphrase      *string `json:"passphrase" binding:"omitempty,max=128"`
	DefaultLeverage *int    `json:"default_leverage"`
	MarginMode      *string `json:"margin_mode" binding:"omitempty,oneof=isolated cross"`
	BaseURL         *string `json:"base_url" binding:"omitempty,max=200"`
	IsPropFirm      *bool   `json:"is_prop_firm"`
	ExecutionVia    *string `json:"execution_via" binding:"omitempty,oneof=cloud connector connector_fallback_cloud"`
}

// AccountResponse adalah tampilan akun broker untuk dashboard.
// Tidak pernah memuat token atau password.
type AccountResponse struct {
	ID                   string                   `json:"id"`
	BrokerType           string                   `json:"broker_type"`
	Label                string                   `json:"label"`
	ExternalAccountID    string                   `json:"external_account_id"`
	Mode                 string                   `json:"mode"`
	RiskMode             string                   `json:"risk_mode"`
	RiskPercent          float64                  `json:"risk_percent"`
	RiskBasis            string                   `json:"risk_basis"`
	RiskBaseEquity       float64                  `json:"risk_base_equity"`
	LotSize              float64                  `json:"lot_size"`
	MaxDailyTrades       int                      `json:"max_daily_trades"`
	MaxWinStop           int                      `json:"max_win_stop"`
	BreakevenEnabled     bool                     `json:"breakeven_enabled"`
	BreakevenTriggerR    float64                  `json:"breakeven_trigger_r"`
	PartialCloseEnabled  bool                     `json:"partial_close_enabled"`
	PartialClosePercent  int                      `json:"partial_close_percent"`
	PartialCloseTriggerR float64                  `json:"partial_close_trigger_r"`
	TargetRR             *float64                 `json:"target_rr,omitempty"`
	SLRules              []model.SLMoveRule       `json:"sl_rules"`
	PartialRules         []model.PartialCloseRule `json:"partial_rules"`
	IsActive             bool                     `json:"is_active"`
	IsFrozen             bool                     `json:"is_frozen"`
	IsDryRun             bool                     `json:"is_dry_run"`
	HasCredential        bool                     `json:"has_credential"`
	LastVerifiedAt       *time.Time               `json:"last_verified_at"`
	LastError            string                   `json:"last_error"`

	// Telemetry terakhir dari Runner.
	Connected       bool                     `json:"connected"`
	Balance         float64                  `json:"balance"`
	Equity          float64                  `json:"equity"`
	FreeMargin      float64                  `json:"free_margin"`
	Currency        string                   `json:"currency"`
	LastSyncedAt    *time.Time               `json:"last_synced_at"`
	ExecutionVia    string                   `json:"execution_via"`
	IsPropFirm      bool                     `json:"is_prop_firm"`
	ConnectorType   string                   `json:"connector_type,omitempty"`
	ConnectorMagic  int64                    `json:"connector_magic,omitempty"`
	ConnectorHealth *ConnectorHealthResponse `json:"connector_health,omitempty"`
	// Pengaturan khusus akun Crypto Perpetual Futures.
	DefaultLeverage int    `json:"default_leverage,omitempty"`
	MarginMode      string `json:"margin_mode,omitempty"`
	// SlotExceeded menandai akun berada di luar batas slot paket aktif saat ini
	// (misal pasca downgrade/expired) sehingga eksekusinya dijeda tanpa menghapus akun.
	SlotExceeded bool `json:"slot_exceeded,omitempty"`
}

// CryptoExchangeOption menjelaskan ketersediaan satu bursa Crypto Futures di UI.
type CryptoExchangeOption struct {
	BrokerType string `json:"broker_type"`
	Label      string `json:"label"`
	Enabled    bool   `json:"enabled"`
}

// CryptoConfigResponse menyajikan IP Whitelist server dan batas leverage untuk onboarding crypto.
type CryptoConfigResponse struct {
	EgressIP        string                 `json:"egress_ip"`
	DefaultLeverage int                    `json:"default_leverage"`
	MinLeverage     int                    `json:"min_leverage"`
	MaxLeverage     int                    `json:"max_leverage"`
	MarginModes     []string               `json:"margin_modes"`
	Exchanges       []CryptoExchangeOption `json:"exchanges"`
}

// CreateSubscriptionRequest mengaktifkan satu pasangan (symbol, strategy).
type CreateSubscriptionRequest struct {
	Symbol          string `json:"symbol" binding:"required,min=3,max=20"`
	FeedSource      string `json:"feed_source" binding:"omitempty,max=30"`
	Strategy        string `json:"strategy" binding:"omitempty,oneof=ila-2.0 ila-3.0"`
	BrokerAccountID string `json:"broker_account_id"`
}

// SubscriptionResponse adalah tampilan langganan simbol user.
//
// Metode analisis tidak lagi dilaporkan di sini: satu pair dipantau seluruh
// metode, dan pilihan per akun dibaca lewat matriks saklar
// GET /pairs/:symbol/strategies.
type SubscriptionResponse struct {
	ID              string `json:"id"`
	Symbol          string `json:"symbol"`
	FeedSource      string `json:"feed_source,omitempty"`
	BrokerAccountID string `json:"broker_account_id,omitempty"`
	IsActive        bool   `json:"is_active"`
}

// StrategyResponse menjelaskan ketersediaan satu strategi bagi user.
type StrategyResponse struct {
	Version     string `json:"version"`
	Name        string `json:"name"`
	Status      string `json:"status"`
	Available   bool   `json:"available"`
	Allowed     bool   `json:"allowed"`
	Selected    bool   `json:"selected"`
	Description string `json:"description"`
}

// CTraderAuthURLResponse mengembalikan URL otorisasi cTrader OAuth.
type CTraderAuthURLResponse struct {
	AuthURL     string `json:"auth_url"`
	RedirectURI string `json:"redirect_uri,omitempty"`
}

// CTraderCallbackRequest memproses authorization code dari cTrader.
type CTraderCallbackRequest struct {
	Code         string  `json:"code" binding:"required"`
	Mode         string  `json:"mode" binding:"omitempty,oneof=manual auto"`
	RiskMode     string  `json:"risk_mode" binding:"omitempty,oneof=percent lot"`
	RiskPercent  float64 `json:"risk_percent"`
	LotSize      float64 `json:"lot_size"`
	ClientID     string  `json:"client_id" binding:"omitempty,max=160"`
	ClientSecret string  `json:"client_secret" binding:"omitempty,max=160"`
}

// CTraderCallbackResponse mengembalikan ringkasan akun cTrader yang terhubung.
type CTraderCallbackResponse struct {
	TotalConnected int               `json:"total_connected"`
	Accounts       []AccountResponse `json:"accounts"`
}
