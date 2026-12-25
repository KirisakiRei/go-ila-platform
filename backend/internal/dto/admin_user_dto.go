package dto

import "ila/backend/internal/model"

// UserListItem adalah satu baris di daftar pelanggan admin.
// Hanya memuat data tingkat 1: tanpa saldo dan tanpa kredensial.
type UserListItem struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Email          string `json:"email"`
	Tier           string `json:"tier"`
	Status         string `json:"status"`
	Role           string `json:"role"`
	RoleCode       string `json:"role_code,omitempty"`
	TelegramLinked bool   `json:"telegram_linked"`
	// IsProtected menandai akun pengelola utama yang tidak boleh dihapus.
	// Panel memakai penanda ini untuk mematikan tombol hapus.
	IsProtected   bool      `json:"is_protected"`
	AccountCount  int64     `json:"account_count"`
	CreatedAt     TimePair  `json:"created_at"`
	LastLoginAt   *TimePair `json:"last_login_at,omitempty"`
	TierExpiresAt *TimePair `json:"tier_expires_at,omitempty"`
}

// UserDetail adalah profil lengkap satu pelanggan untuk halaman admin.
type UserDetail struct {
	UserListItem
	Username           string                  `json:"username,omitempty"`
	Phone              string                  `json:"phone,omitempty"`
	EmailVerifiedAt    *TimePair               `json:"email_verified_at,omitempty"`
	TierStartedAt      *TimePair               `json:"tier_started_at,omitempty"`
	TrialUsed          bool                    `json:"trial_used"`
	TrialStartedAt     *TimePair               `json:"trial_started_at,omitempty"`
	TrialExpires       *TimePair               `json:"trial_expires_at,omitempty"`
	GraceUntil         *TimePair               `json:"grace_until,omitempty"`
	SuspendedAt        *TimePair               `json:"suspended_at,omitempty"`
	BannedAt           *TimePair               `json:"banned_at,omitempty"`
	BanReason          string                  `json:"ban_reason,omitempty"`
	BanCategory        string                  `json:"ban_category,omitempty"`
	InternalNote       string                  `json:"internal_note,omitempty"`
	IdleWarning        bool                    `json:"idle_warning"`
	NotifyEnabled      bool                    `json:"notify_enabled"`
	OnboardingDone     bool                    `json:"onboarding_done"`
	CanGenerateInvites bool                    `json:"can_generate_invites"`
	TelegramLinkedAt   *TimePair               `json:"telegram_linked_at,omitempty"`
	TwoFactorOn        bool                    `json:"two_factor_enabled"`
	RecoveryCodesLeft  int64                   `json:"recovery_codes_left"`
	ActiveSessionCount int64                   `json:"active_session_count"`
	InviteCodeUsed     string                  `json:"invite_code_used,omitempty"`
	DailySummary       *AdminDailySummaryBrief `json:"daily_summary,omitempty"`
	// Subscription ringkas agar admin tahu sumber tier: langganan atau manual.
	Subscription *AdminSubscriptionBrief `json:"subscription,omitempty"`
}

// AdminDailySummaryBrief adalah ringkasan aktivitas trading hari ini (hari akuntansi).
type AdminDailySummaryBrief struct {
	Day         string    `json:"day"`
	WinCount    int       `json:"win_count"`
	LossCount   int       `json:"loss_count"`
	TotalTrades int       `json:"total_trades"`
	LockedAt    *TimePair `json:"locked_at,omitempty"`
	LockReason  string    `json:"lock_reason,omitempty"`
}

// AdminSubscriptionBrief adalah ringkasan langganan aktif.
type AdminSubscriptionBrief struct {
	PlanCode          string   `json:"plan_code"`
	Status            string   `json:"status"`
	PeriodStart       TimePair `json:"period_start"`
	PeriodEnd         TimePair `json:"period_end"`
	CancelAtEnd       bool     `json:"cancel_at_period_end"`
	ScheduledPlanCode string   `json:"scheduled_plan_code,omitempty"`
}

// AdminAccountItem adalah akun broker dari sudut pandang admin.
// Kredensial dan angka saldo TIDAK PERNAH ada di sini (plans/07 §2).
type AdminAccountItem struct {
	ID                 string                   `json:"id"`
	Label              string                   `json:"label"`
	BrokerType         string                   `json:"broker_type"`
	ExternalAccountID  string                   `json:"external_account_id"`
	Mode               string                   `json:"mode"`
	RiskMode           string                   `json:"risk_mode"`
	RiskPercent        float64                  `json:"risk_percent"`
	LotSize            float64                  `json:"lot_size"`
	MaxDailyTrades     int                      `json:"max_daily_trades"`
	MaxWinStop         int                      `json:"max_win_stop"`
	TargetRR           float64                  `json:"target_rr"`
	SLRules            []model.SLMoveRule       `json:"sl_rules"`
	PartialRules       []model.PartialCloseRule `json:"partial_rules"`
	ExecutionVia       string                   `json:"execution_via"`
	IsPropFirm         bool                     `json:"is_prop_firm"`
	ConnectorType      string                   `json:"connector_type,omitempty"`
	ConnectorMagic     int64                    `json:"connector_magic,omitempty"`
	DefaultLeverage    int                      `json:"default_leverage,omitempty"`
	MarginMode         string                   `json:"margin_mode,omitempty"`
	IsActive           bool                     `json:"is_active"`
	IsFrozen           bool                     `json:"is_frozen"`
	IsDryRun           bool                     `json:"is_dry_run"`
	FrozenAt           *TimePair                `json:"frozen_at,omitempty"`
	FrozenReason       string                   `json:"frozen_reason,omitempty"`
	LastVerifiedAt     *TimePair                `json:"last_verified_at,omitempty"`
	LastError          string                   `json:"last_error,omitempty"`
	Connected          bool                     `json:"connected"`
	ConnectorOnline    bool                     `json:"connector_online"`
	ConnectorDevice    string                   `json:"connector_device,omitempty"`
	ConnectorVersion   string                   `json:"connector_version,omitempty"`
	BrokerServer       string                   `json:"broker_server,omitempty"`
	LatencyMS          int                      `json:"latency_ms,omitempty"`
	LastHeartbeatAt    *TimePair                `json:"last_heartbeat_at,omitempty"`
	OpenPositionsCount int                      `json:"open_positions_count"`
	Daily              *AdminDailySummaryBrief  `json:"daily,omitempty"`
}

// AdminAccountBalanceItem adalah telemetri saldo satu akun.
// Hanya keluar lewat GET /admin/users/:id/account-balances (account.balance).
type AdminAccountBalanceItem struct {
	AccountID  string   `json:"account_id"`
	Balance    float64  `json:"balance"`
	Equity     float64  `json:"equity"`
	FreeMargin float64  `json:"free_margin"`
	Currency   string   `json:"currency"`
	Source     string   `json:"source,omitempty"`
	ObservedAt TimePair `json:"observed_at"`
}

// AdminPositionItem adalah satu posisi dalam riwayat pelanggan.
type AdminPositionItem struct {
	ID                 string    `json:"id"`
	UserID             string    `json:"user_id,omitempty"`
	UserName           string    `json:"user_name,omitempty"`
	UserEmail          string    `json:"user_email,omitempty"`
	BrokerAccountID    string    `json:"broker_account_id"`
	BrokerAccountLabel string    `json:"broker_account_label,omitempty"`
	BrokerType         string    `json:"broker_type,omitempty"`
	SourceSignalID     string    `json:"source_signal_id,omitempty"`
	TicketNumber     string    `json:"ticket_number,omitempty"`
	Symbol           string    `json:"symbol"`
	Direction        string    `json:"direction"`
	StrategyVersion  string    `json:"strategy_version"`
	Htf              string    `json:"htf,omitempty"`
	Ltf              string    `json:"ltf,omitempty"`
	Status           string    `json:"status"`
	LotSize          float64   `json:"lot_size"`
	RiskPercent      float64   `json:"risk_percent"`
	OpenPrice        float64   `json:"open_price"`
	StopLoss         float64   `json:"stop_loss"`
	TakeProfit       float64   `json:"take_profit"`
	ExitPrice        float64   `json:"exit_price"`
	ProfitLoss       float64   `json:"profit_loss"`
	Currency         string    `json:"currency,omitempty"`
	OutcomeR         float64   `json:"outcome_r"`
	IsDryRun         bool      `json:"is_dry_run"`
	BreakevenMovedAt *TimePair `json:"breakeven_moved_at,omitempty"`
	PartialClosedAt  *TimePair `json:"partial_closed_at,omitempty"`
	OpenedAt         TimePair  `json:"opened_at"`
	ClosedAt         *TimePair `json:"closed_at,omitempty"`
}

// AdminUserWatchlist memuat daftar pair, saklar strategi, dan konfigurasi
// pantau vs auto-eksekusi per time cycle milik satu pelanggan.
type AdminUserWatchlist struct {
	Subscriptions []AdminSubscriptionPair     `json:"subscriptions"`
	Strategies    []AdminAccountPairStrategy  `json:"strategies"`
	Timeframes    []AdminAccountPairTimeframe `json:"timeframes"`
}

type AdminSubscriptionPair struct {
	Symbol          string `json:"symbol"`
	FeedSource      string `json:"feed_source,omitempty"`
	IsActive        bool   `json:"is_active"`
	BrokerAccountID string `json:"broker_account_id,omitempty"`
}

type AdminAccountPairStrategy struct {
	BrokerAccountID string `json:"broker_account_id"`
	Symbol          string `json:"symbol"`
	Strategy        string `json:"strategy"`
	IsEnabled       bool   `json:"is_enabled"`
}

type AdminAccountPairTimeframe struct {
	BrokerAccountID string                   `json:"broker_account_id"`
	Symbol          string                   `json:"symbol"`
	Strategy        string                   `json:"strategy"`
	Htf             string                   `json:"htf"`
	Ltf             string                   `json:"ltf"`
	IsWatch         bool                     `json:"is_watch"`
	IsAuto          bool                     `json:"is_auto"`
	BiasFilter      string                   `json:"bias_filter"`
	HTFTypeFilter   string                   `json:"htf_type_filter"`
	TargetRR        *float64                 `json:"target_rr,omitempty"`
	SLRules         []model.SLMoveRule       `json:"sl_rules,omitempty"`
	PartialRules    []model.PartialCloseRule `json:"partial_rules,omitempty"`
}

// AdminUserTradingEvents memuat sinyal yang ditolak/dilewati serta catatan eksekusi
// order milik satu pelanggan (baca sensitif, dicatat audit).
type AdminUserTradingEvents struct {
	Signals    []AdminUserSignalItem      `json:"signals"`
	Executions []AdminExecutionRecordItem `json:"executions"`
}

type AdminUserSignalItem struct {
	SignalID        string    `json:"signal_id"`
	Symbol          string    `json:"symbol"`
	StrategyVersion string    `json:"strategy_version,omitempty"`
	Htf             string    `json:"htf,omitempty"`
	Ltf             string    `json:"ltf,omitempty"`
	Direction       string    `json:"direction,omitempty"`
	BrokerAccountID string    `json:"broker_account_id,omitempty"`
	Status          string    `json:"status"`
	RejectReason    string    `json:"reject_reason,omitempty"`
	EvalStatus      string    `json:"eval_status,omitempty"`
	EvalRLower      float64   `json:"eval_r_lower,omitempty"`
	DecidedAt       *TimePair `json:"decided_at,omitempty"`
	CreatedAt       TimePair  `json:"created_at"`
}

type AdminExecutionRecordItem struct {
	ID              string    `json:"id"`
	SignalID        string    `json:"signal_id"`
	BrokerAccountID string    `json:"broker_account_id"`
	PositionID      string    `json:"position_id,omitempty"`
	Status          string    `json:"status"`
	FailureReason   string    `json:"failure_reason,omitempty"`
	CreatedAt       TimePair  `json:"created_at"`
	CompletedAt     *TimePair `json:"completed_at,omitempty"`
}

// AdminNoteItem adalah catatan internal beserta penulisnya.
type AdminNoteItem struct {
	ID         string   `json:"id"`
	AuthorID   string   `json:"author_id"`
	AuthorName string   `json:"author_name"`
	Body       string   `json:"body"`
	CreatedAt  TimePair `json:"created_at"`
}

// AdminLegalAcceptance adalah bukti persetujuan dokumen oleh user.
type AdminLegalAcceptance struct {
	Slug       string   `json:"slug"`
	Title      string   `json:"title"`
	Version    string   `json:"version"`
	AcceptedAt TimePair `json:"accepted_at"`
	IPHash     string   `json:"ip_hash"`
}

// UserActionRequest adalah permintaan aksi terhadap pengguna.
// Konfirmasi berlapis dilakukan di klien, tetapi server tetap memeriksa nilai
// yang wajib agar tidak bisa dilewati (plans/07 §4.4).
type UserActionRequest struct {
	Reason   string `json:"reason" binding:"required,max=500"`
	Category string `json:"category" binding:"omitempty,max=40"`
	// ConfirmEmail wajib sama persis dengan email akun untuk ban dan hapus.
	ConfirmEmail string `json:"confirm_email" binding:"omitempty,max=150"`
	// Acknowledge wajib benar untuk hapus akun.
	Acknowledge bool `json:"acknowledge"`
}

// UserTierRequest mengubah tier manual.
type UserTierRequest struct {
	Tier   string `json:"tier" binding:"required,oneof=free basic plus plus_3 plus_5 plus_10 ultimate pioneer"`
	Reason string `json:"reason" binding:"required,max=500"`
	// Days mengisi masa berlaku bila tier bukan free. 0 berarti tanpa batas.
	Days int `json:"days" binding:"omitempty,min=0,max=3650"`
}

// UserInviteAccessRequest mengatur hak akses generator tautan undangan untuk satu pengguna.
type UserInviteAccessRequest struct {
	Enabled bool   `json:"enabled"`
	Reason  string `json:"reason" binding:"required,min=3,max=500"`
}

// UserNoteRequest menambah catatan internal.
type UserNoteRequest struct {
	Body string `json:"body" binding:"required,max=2000"`
}

// AccountFreezeRequest membekukan atau membuka pembekuan akun broker.
type AccountFreezeRequest struct {
	Reason string `json:"reason" binding:"required,max=500"`
}

// AdminAccountLabelRequest mengganti label tampilan akun.
//
// Hanya label. Mode, risk_percent, is_dry_run, dan kredensial sengaja tidak
// ada di sini: semuanya milik pelanggan dan tidak boleh diubah admin.
type AdminAccountLabelRequest struct {
	Label string `json:"label" binding:"required,min=2,max=60"`
}

// AdminTrialExtendRequest menambah hari uji coba yang masih berjalan.
type AdminTrialExtendRequest struct {
	Days   int    `json:"days" binding:"required,min=1,max=30"`
	Reason string `json:"reason" binding:"required,max=255"`
}

// AdminCreateUserRequest adalah payload pembuatan akun pelanggan baru oleh admin.
type AdminCreateUserRequest struct {
	Name     string `json:"name" binding:"required,min=2,max=100"`
	Email    string `json:"email" binding:"required,email,max=150"`
	Username string `json:"username" binding:"omitempty,min=3,max=32"`
	Password string `json:"password" binding:"required,min=8,max=72"`
	Tier     string `json:"tier" binding:"required,oneof=free basic plus ultimate pioneer"`
}

// AdminTrialItem adalah satu baris halaman uji coba admin.
type AdminTrialItem struct {
	UserID        string    `json:"user_id"`
	Email         string    `json:"email"`
	Name          string    `json:"name"`
	Tier          string    `json:"tier"`
	TrialUsed     bool      `json:"trial_used"`
	Status        string    `json:"status"`
	StartedAt     *TimePair `json:"started_at,omitempty"`
	ExpiresAt     *TimePair `json:"expires_at,omitempty"`
	DaysRemaining int       `json:"days_remaining"`
	// TrialSelalu memberi Basic dan satu akun; dikirim agar panel tidak menebak.
	TierDuringTrial string `json:"tier_during_trial"`
	AccountLimit    int    `json:"account_limit"`
}
