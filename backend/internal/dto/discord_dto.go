package dto

import "ila/backend/internal/discord"

// DiscordBroadcastItem merepresentasikan satu entri riwayat kiriman Discord untuk panel admin.
type DiscordBroadcastItem struct {
	ID              string  `json:"id"`
	SignalID        string  `json:"signal_id"`
	Symbol          string  `json:"symbol"`
	FeedSource      string  `json:"feed_source"`
	StrategyVersion string  `json:"strategy_version"`
	Htf             string  `json:"htf"`
	Ltf             string  `json:"ltf"`
	Direction       string  `json:"direction"`
	EntryPrice      float64 `json:"entry_price"`
	StopLoss        float64 `json:"stop_loss"`
	TakeProfit      float64 `json:"take_profit"`
	RiskReward      float64 `json:"risk_reward"`
	SentDate        string  `json:"sent_date"`
	SentAt          string  `json:"sent_at"`
	EvalStatus      string  `json:"eval_status"`
	EvalRLower      float64 `json:"eval_r_lower"`
}

// DiscordSignalConfigResponse adalah state lengkap panel Discord Signal di Admin.
type DiscordSignalConfigResponse struct {
	Enabled             bool                   `json:"enabled"`
	HasWebhook          bool                   `json:"has_webhook"`
	WebhookURLMasked    string                 `json:"webhook_url_masked"`
	MaxDailySignals     int                    `json:"max_daily_signals"`
	SentToday           int64                  `json:"sent_today"`
	SentTodayByCycle    map[string]int64       `json:"sent_today_by_cycle"`
	TodayWIB            string                 `json:"today_wib"`
	Symbols             []string               `json:"symbols"`
	Strategies          []string               `json:"strategies"`
	Cycles              []string               `json:"cycles"`
	CycleLimits         map[string]int         `json:"cycle_limits"`
	FeedSources         []string               `json:"feed_sources"`
	OutcomeAlertEnabled bool                   `json:"outcome_alert_enabled"`
	RecapEnabled        bool                   `json:"recap_enabled"`
	RecapHourWIB        int                    `json:"recap_hour_wib"`
	AIWindowHours       int                    `json:"ai_window_hours"`
	AIWindowLimit       int                    `json:"ai_window_limit"`
	AIUserWindowLimit   int                    `json:"ai_user_window_limit"`
	AIUserCooldownSec   int                    `json:"ai_user_cooldown_sec"`
	AIQuotaStatus       *discord.AIQuotaStatus `json:"ai_quota_status,omitempty"`
	RoleSyncEnabled     bool                   `json:"role_sync_enabled"`
	TierRoleIDs         map[string]string      `json:"tier_role_ids"`
	LastRecapDate       string                 `json:"last_recap_date"`
	AvailableSymbols    []string               `json:"available_symbols"`
	AvailableFeeds      []string               `json:"available_feeds"`
	AvailableCycles     []discord.CycleOption  `json:"available_cycles"`
	RecentBroadcasts    []DiscordBroadcastItem `json:"recent_broadcasts"`
}

// UpdateDiscordSignalConfigRequest adalah payload pembaruan konfigurasi Discord dari Admin.
type UpdateDiscordSignalConfigRequest struct {
	Enabled             bool           `json:"enabled"`
	WebhookURL          string         `json:"webhook_url"`
	ClearWebhook        bool           `json:"clear_webhook"`
	MaxDailySignals     int            `json:"max_daily_signals" binding:"min=0,max=50"`
	Symbols             []string       `json:"symbols"`
	Strategies          []string       `json:"strategies"`
	Cycles              []string       `json:"cycles"`
	CycleLimits         map[string]int `json:"cycle_limits"`
	FeedSources         []string       `json:"feed_sources"`
	OutcomeAlertEnabled bool           `json:"outcome_alert_enabled"`
	RecapEnabled        bool           `json:"recap_enabled"`
	RecapHourWIB        int            `json:"recap_hour_wib" binding:"min=0,max=23"`
	AIWindowHours       *int              `json:"ai_window_hours" binding:"omitempty,min=1,max=24"`
	AIWindowLimit       *int              `json:"ai_window_limit" binding:"omitempty,min=10,max=2000"`
	AIUserWindowLimit   *int              `json:"ai_user_window_limit" binding:"omitempty,min=0,max=500"`
	AIUserCooldownSec   *int              `json:"ai_user_cooldown_sec" binding:"omitempty,min=5,max=300"`
	RoleSyncEnabled     *bool             `json:"role_sync_enabled"`
	TierRoleIDs         map[string]string `json:"tier_role_ids"`
}

// DiscordRoleSyncReport merangkum hasil sinkronisasi massal role tier Discord dari panel Admin.
type DiscordRoleSyncReport struct {
	TotalLinked      int `json:"total_linked"`
	Synced           int `json:"synced"`
	Updated          int `json:"updated"`
	SkippedNotMember int `json:"skipped_not_member"`
	Failed           int `json:"failed"`
}
