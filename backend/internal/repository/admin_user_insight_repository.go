package repository

import (
	"context"
	"fmt"
	"time"

	"gorm.io/gorm"

	"ila/backend/internal/model"
)

// AdminUserProfileExtras menyimpan data pelengkap profil user dari tabel terkait.
type AdminUserProfileExtras struct {
	TwoFactorEnabled   bool
	RecoveryCodesLeft  int64
	ActiveSessionCount int64
	InviteCodeUsed     string
	Subscription       *model.SubscriptionRecord
	DailySummary       *model.DailySummary
}

// AdminAccountRuntime menyimpan status runtime non-saldo untuk satu akun broker.
// Balance/Equity sengaja tidak pernah dimuat di sini (plans/07 §2 tingkat 3).
type AdminAccountRuntime struct {
	Connected          bool
	StateLastError     string
	ConnectorOnline    bool
	ConnectorDevice    string
	ConnectorVersion   string
	BrokerServer       string
	LatencyMS          int
	LastHeartbeatAt    *time.Time
	OpenPositionsCount int
	Daily              *model.AccountDailySummary
}

// AdminUserSignalRow adalah hasil join user_signal dengan metadata tabel signal.
type AdminUserSignalRow struct {
	SignalID        string
	Symbol          string
	StrategyVersion string
	Htf             string
	Ltf             string
	Direction       string
	BrokerAccountID string
	Status          string
	RejectReason    string
	EvalStatus      string
	EvalRLower      float64
	DecidedAt       *time.Time
	CreatedAt       time.Time
}

// AdminUserInsightRepository mengumpulkan data lintas tabel untuk halaman
// detail pelanggan admin tanpa menyentuh tabel kredensial maupun saldo.
type AdminUserInsightRepository struct {
	db *gorm.DB
}

// NewAdminUserInsightRepository membuat pembaca data pelengkap pelanggan.
func NewAdminUserInsightRepository(db *gorm.DB) *AdminUserInsightRepository {
	return &AdminUserInsightRepository{db: db}
}

func (r *AdminUserInsightRepository) ProfileExtras(ctx context.Context, userID string, now time.Time) (*AdminUserProfileExtras, error) {
	out := &AdminUserProfileExtras{}

	var tfCount int64
	if err := r.db.WithContext(ctx).Model(&model.TwoFactor{}).
		Where("user_id = ? AND activated_at IS NOT NULL", userID).
		Count(&tfCount).Error; err == nil {
		out.TwoFactorEnabled = tfCount > 0
	}

	if out.TwoFactorEnabled {
		var rcCount int64
		if err := r.db.WithContext(ctx).Model(&model.RecoveryCode{}).
			Where("user_id = ? AND used_at IS NULL", userID).
			Count(&rcCount).Error; err == nil {
			out.RecoveryCodesLeft = rcCount
		}
	}

	var sessCount int64
	if err := r.db.WithContext(ctx).Model(&model.Session{}).
		Where("user_id = ? AND revoked_at IS NULL AND expires_at > ?", userID, now).
		Count(&sessCount).Error; err == nil {
		out.ActiveSessionCount = sessCount
	}

	var sub model.SubscriptionRecord
	if err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("current_period_end DESC, updated_at DESC").
		Limit(1).Find(&sub).Error; err == nil && sub.ID != "" {
		out.Subscription = &sub
	}

	var invitePrefix struct {
		Prefix string
	}
	if err := r.db.WithContext(ctx).Table("invite_redemption AS ir").
		Select("COALESCE(ic.prefix, '') AS prefix").
		Joins("LEFT JOIN invite_code ic ON ic.id = ir.invite_id").
		Where("ir.user_id = ? AND ir.deleted_at IS NULL", userID).
		Limit(1).Scan(&invitePrefix).Error; err == nil {
		out.InviteCodeUsed = invitePrefix.Prefix
	}

	var daily model.DailySummary
	if err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("day DESC, updated_at DESC").
		Limit(1).Find(&daily).Error; err == nil && daily.Day != "" {
		out.DailySummary = &daily
	}

	return out, nil
}

func (r *AdminUserInsightRepository) AccountRuntimeMap(ctx context.Context, userID string, now time.Time) (map[string]AdminAccountRuntime, error) {
	out := map[string]AdminAccountRuntime{}

	// Hanya baca status koneksi & error, bukan balance/equity.
	var states []struct {
		BrokerAccountID string
		Connected       bool
		LastError       string
	}
	if err := r.db.WithContext(ctx).Model(&model.BrokerAccountState{}).
		Select("broker_account_id, connected, last_error").
		Where("user_id = ?", userID).
		Scan(&states).Error; err != nil {
		return nil, fmt.Errorf("membaca status koneksi akun: %w", err)
	}
	for _, st := range states {
		entry := out[st.BrokerAccountID]
		entry.Connected = st.Connected
		entry.StateLastError = st.LastError
		out[st.BrokerAccountID] = entry
	}

	// Hanya baca metadata konektor non-saldo dan non-FCM token.
	var connectors []struct {
		BrokerAccountID    string
		DeviceName         string
		ClientType         string
		ClientVersion      string
		BrokerServer       string
		LastHeartbeatAt    time.Time
		LatencyMS          int
		OpenPositionsCount int
	}
	if err := r.db.WithContext(ctx).Model(&model.ConnectorSession{}).
		Select("broker_account_id, device_name, client_type, client_version, broker_server, last_heartbeat_at, latency_ms, open_positions_count").
		Where("user_id = ?", userID).
		Scan(&connectors).Error; err != nil {
		return nil, fmt.Errorf("membaca sesi konektor: %w", err)
	}
	for _, c := range connectors {
		entry := out[c.BrokerAccountID]
		hb := c.LastHeartbeatAt
		entry.LastHeartbeatAt = &hb
		entry.ConnectorOnline = !hb.IsZero() && now.Sub(hb) <= model.ConnectorLeaseTTL
		entry.ConnectorDevice = c.DeviceName
		if entry.ConnectorDevice == "" {
			entry.ConnectorDevice = c.ClientType
		}
		entry.ConnectorVersion = c.ClientVersion
		entry.BrokerServer = c.BrokerServer
		entry.LatencyMS = c.LatencyMS
		entry.OpenPositionsCount = c.OpenPositionsCount
		out[c.BrokerAccountID] = entry
	}

	var dailies []model.AccountDailySummary
	if err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("day DESC, updated_at DESC").
		Scan(&dailies).Error; err == nil {
		seen := map[string]bool{}
		for i := range dailies {
			d := dailies[i]
			if seen[d.BrokerAccountID] {
				continue
			}
			seen[d.BrokerAccountID] = true
			entry := out[d.BrokerAccountID]
			copyDaily := d
			entry.Daily = &copyDaily
			out[d.BrokerAccountID] = entry
		}
	}

	return out, nil
}

func (r *AdminUserInsightRepository) Watchlist(ctx context.Context, userID string) (
	[]model.Subscription,
	[]model.AccountPairStrategy,
	[]model.AccountPairTimeframe,
	error,
) {
	var subs []model.Subscription
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND deleted_at IS NULL", userID).
		Order("symbol ASC").
		Find(&subs).Error; err != nil {
		return nil, nil, nil, fmt.Errorf("membaca daftar pantau pair: %w", err)
	}

	var strategies []model.AccountPairStrategy
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND deleted_at IS NULL", userID).
		Order("symbol ASC, strategy ASC").
		Find(&strategies).Error; err != nil {
		return nil, nil, nil, fmt.Errorf("membaca saklar strategi: %w", err)
	}

	var timeframes []model.AccountPairTimeframe
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND deleted_at IS NULL", userID).
		Order("symbol ASC, strategy ASC, htf ASC, ltf ASC").
		Find(&timeframes).Error; err != nil {
		return nil, nil, nil, fmt.Errorf("membaca pengaturan timeframe: %w", err)
	}

	return subs, strategies, timeframes, nil
}

func (r *AdminUserInsightRepository) TradingEvents(ctx context.Context, userID string, limit int) (
	[]AdminUserSignalRow,
	[]model.ExecutionRecord,
	error,
) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}

	var signals []AdminUserSignalRow
	err := r.db.WithContext(ctx).Table("user_signal AS us").
		Select(`us.signal_id, COALESCE(s.symbol, '') AS symbol, COALESCE(s.strategy_version, '') AS strategy_version,
			COALESCE(s.htf, '') AS htf, COALESCE(s.ltf, '') AS ltf, COALESCE(s.direction, '') AS direction,
			us.broker_account_id, us.status, us.reject_reason, us.eval_status, us.eval_r_lower, us.decided_at, us.created_at`).
		Joins("LEFT JOIN signal s ON s.signal_id = us.signal_id").
		Where("us.user_id = ? AND us.deleted_at IS NULL", userID).
		Order("us.created_at DESC").
		Limit(limit).
		Scan(&signals).Error
	if err != nil {
		return nil, nil, fmt.Errorf("membaca sinyal pelanggan: %w", err)
	}

	var executions []model.ExecutionRecord
	if err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("created_at DESC").
		Limit(limit).
		Find(&executions).Error; err != nil {
		return nil, nil, fmt.Errorf("membaca riwayat eksekusi pelanggan: %w", err)
	}

	return signals, executions, nil
}
