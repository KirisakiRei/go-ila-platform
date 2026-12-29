package repository

import (
	"context"
	"fmt"
	"time"

	"gorm.io/gorm"
)

// ConnectorVersionRow adalah baris gabungan connector_session, user, dan broker_account.
type ConnectorVersionRow struct {
	BrokerAccountID string
	UserID          string
	UserEmail       string
	UserName        string
	AccountLabel    string
	BrokerServer    string
	DeviceName      string
	ClientType      string
	ClientVersion   string
	LastHeartbeatAt time.Time
}

// MobileSessionVersionRow adalah baris sesi aktif aplikasi native (mis. Android APK)
// yang tercatat dari header WebView.
type MobileSessionVersionRow struct {
	SessionID   string
	UserID      string
	UserEmail   string
	UserName    string
	DeviceID    string
	DeviceLabel string
	AppClient   string
	AppVersion  string
	LastSeenAt  time.Time
}

// AdminClientVersionRepository membaca data versi klien dari database untuk panel admin.
type AdminClientVersionRepository interface {
	ListConnectorVersions(ctx context.Context) ([]ConnectorVersionRow, error)
	ListActiveAppSessions(ctx context.Context, now time.Time) ([]MobileSessionVersionRow, error)
}

type adminClientVersionRepository struct {
	db *gorm.DB
}

// NewAdminClientVersionRepository membuat repository rekap versi klien.
func NewAdminClientVersionRepository(db *gorm.DB) AdminClientVersionRepository {
	return &adminClientVersionRepository{db: db}
}

func (r *adminClientVersionRepository) ListConnectorVersions(ctx context.Context) ([]ConnectorVersionRow, error) {
	var rows []ConnectorVersionRow
	err := r.db.WithContext(ctx).
		Table("connector_session cs").
		Select(`cs.broker_account_id,
			cs.user_id,
			COALESCE(u.email, '') AS user_email,
			COALESCE(u.name, '') AS user_name,
			COALESCE(ba.label, '') AS account_label,
			COALESCE(cs.broker_server, '') AS broker_server,
			COALESCE(cs.device_name, '') AS device_name,
			COALESCE(cs.client_type, '') AS client_type,
			COALESCE(cs.client_version, '') AS client_version,
			cs.last_heartbeat_at`).
		Joins(`JOIN "user" u ON u.id = cs.user_id AND u.deleted_at IS NULL`).
		Joins(`JOIN broker_account ba ON ba.id = cs.broker_account_id AND ba.deleted_at IS NULL`).
		Where("cs.deleted_at IS NULL").
		Order("cs.last_heartbeat_at DESC").
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca versi konektor: %w", err)
	}
	return rows, nil
}

func (r *adminClientVersionRepository) ListActiveAppSessions(ctx context.Context, now time.Time) ([]MobileSessionVersionRow, error) {
	var rows []MobileSessionVersionRow
	err := r.db.WithContext(ctx).
		Table("session s").
		Select(`s.id AS session_id,
			s.user_id,
			COALESCE(u.email, '') AS user_email,
			COALESCE(u.name, '') AS user_name,
			COALESCE(s.device_id, '') AS device_id,
			COALESCE(s.device_label, '') AS device_label,
			COALESCE(s.app_client, '') AS app_client,
			COALESCE(s.app_version, '') AS app_version,
			s.last_seen_at`).
		Joins(`JOIN "user" u ON u.id = s.user_id AND u.deleted_at IS NULL`).
		Where("s.scope = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND s.app_client = ? AND s.app_version <> ''",
			"user", now, "android").
		Order("s.last_seen_at DESC").
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca versi sesi mobile: %w", err)
	}
	return rows, nil
}
