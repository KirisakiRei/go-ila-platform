package dto

// AdminSignalFilter menyaring daftar sinyal admin.
// Rentang tanggal wajib agar tabel sinyal tidak dipindai seluruhnya.
type AdminSignalFilter struct {
	Page       int    `form:"page"`
	PerPage    int    `form:"per_page"`
	Query      string `form:"q"`
	Sort       string `form:"sort"`
	Order      string `form:"order"`
	From       string `form:"from"`
	To         string `form:"to"`
	Symbol     string `form:"symbol"`
	FeedSource string `form:"feed_source"`
	Htf        string `form:"htf"`
	Ltf        string `form:"ltf"`
	Status     string `form:"status"`
	Strategy   string `form:"strategy"`
}

// AdminSignalPairFilter menyaring ringkasan radar pair dari sudut pandang admin.
type AdminSignalPairFilter struct {
	Query        string `form:"q"`
	Symbol       string `form:"symbol"`
	FeedSource   string `form:"feed_source"`
	Strategy     string `form:"strategy"`
	IncludeEmpty bool   `form:"include_empty"`
}

// AdminSignalItem adalah satu sinyal dari sudut pandang admin.
type AdminSignalItem struct {
	SignalID        string   `json:"signal_id"`
	Symbol          string   `json:"symbol"`
	FeedSource      string   `json:"feed_source,omitempty"`
	Htf             string   `json:"htf,omitempty"`
	Ltf             string   `json:"ltf,omitempty"`
	StrategyVersion string   `json:"strategy_version"`
	EngineVersion   string   `json:"engine_version"`
	Direction       string   `json:"direction"`
	EntryPrice      float64  `json:"entry_price"`
	StopLoss        float64  `json:"stop_loss"`
	TakeProfit      float64  `json:"take_profit"`
	RiskReward      float64  `json:"risk_reward"`
	Status          string   `json:"status"`
	Summary         string   `json:"summary"`
	NextAction      string   `json:"next_action"`
	PublishedAt     TimePair `json:"published_at"`
	UpdatedAt       TimePair `json:"updated_at"`
	ExpiresAt       TimePair `json:"expires_at"`
	CancelReason    string   `json:"cancel_reason,omitempty"`
	// Recipients adalah jumlah user yang menerima sinyal ini.
	Recipients int64 `json:"recipients"`
	// Executed adalah jumlah user yang benar-benar entry.
	Executed int64 `json:"executed"`
}

// AdminSignalCycleSlot adalah ringkasan satu cycle timeframe pada satu pair.
type AdminSignalCycleSlot struct {
	Strategy         string           `json:"strategy"`
	Htf              string           `json:"htf"`
	Ltf              string           `json:"ltf"`
	SubscriberCount  int64            `json:"subscriber_count"`
	AutoAccountCount int64            `json:"auto_account_count"`
	LatestSignal     *AdminSignalItem `json:"latest_signal,omitempty"`
}

// AdminSignalPairOverview merangkum kondisi pantauan dan subscriber satu pair.
type AdminSignalPairOverview struct {
	Symbol            string                 `json:"symbol"`
	FeedSource        string                 `json:"feed_source"`
	DisplayName       string                 `json:"display_name,omitempty"`
	TotalSubscribers  int64                  `json:"total_subscribers"`
	TotalAutoAccounts int64                  `json:"total_auto_accounts"`
	ExecutedRecent    int64                  `json:"executed_recent"`
	Cycles            []AdminSignalCycleSlot `json:"cycles"`
}

// AdminSignalRecipient adalah nasib sinyal pada satu user.
type AdminSignalRecipient struct {
	UserID             string    `json:"user_id"`
	UserName           string    `json:"user_name"`
	UserEmail          string    `json:"user_email"`
	BrokerAccountID    string    `json:"broker_account_id,omitempty"`
	BrokerAccountLabel string    `json:"broker_account_label,omitempty"`
	BrokerType         string    `json:"broker_type,omitempty"`
	Status             string    `json:"status"`
	RejectReason       string    `json:"reject_reason,omitempty"`
	PositionID         string    `json:"position_id,omitempty"`
	DecidedAt          *TimePair `json:"decided_at,omitempty"`
	CreatedAt          TimePair  `json:"created_at"`
}

// AdminSignalEvent adalah satu perubahan status sinyal.
type AdminSignalEvent struct {
	UserID     string   `json:"user_id"`
	UserName   string   `json:"user_name,omitempty"`
	UserEmail  string   `json:"user_email,omitempty"`
	FromStatus string   `json:"from_status,omitempty"`
	ToStatus   string   `json:"to_status"`
	Reason     string   `json:"reason,omitempty"`
	CreatedAt  TimePair `json:"created_at"`
}

// AdminSignalExecution adalah klaim eksekusi satu sinyal pada satu akun.
type AdminSignalExecution struct {
	UserID             string   `json:"user_id"`
	UserName           string   `json:"user_name,omitempty"`
	UserEmail          string   `json:"user_email,omitempty"`
	BrokerAccountID    string   `json:"broker_account_id"`
	BrokerAccountLabel string   `json:"broker_account_label,omitempty"`
	BrokerType         string   `json:"broker_type,omitempty"`
	Status             string   `json:"status"`
	CreatedAt          TimePair `json:"created_at"`
}

// AdminSignalTrace adalah perjalanan lengkap satu sinyal.
type AdminSignalTrace struct {
	Signal     AdminSignalItem        `json:"signal"`
	Recipients []AdminSignalRecipient `json:"recipients"`
	Events     []AdminSignalEvent     `json:"events"`
	Executions []AdminSignalExecution `json:"executions"`
	Positions  []AdminPositionItem    `json:"positions"`
}
