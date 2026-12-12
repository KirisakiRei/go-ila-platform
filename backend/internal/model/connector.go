package model

import "time"

// Status perintah konektor.
const (
	// Toleransi 75s (~3.75x interval heartbeat 20s) agar jitter/Doze singkat tidak membuat status kedip offline.
	ConnectorLeaseTTL = 75 * time.Second

	ConnectorCmdPending  = "PENDING"
	ConnectorCmdClaimed  = "CLAIMED"
	ConnectorCmdExecuted = "EXECUTED"
	ConnectorCmdRejected = "REJECTED"
	ConnectorCmdExpired  = "EXPIRED"

	// Aksi perintah konektor.
	ConnectorActionOpen         = "OPEN"
	ConnectorActionModifySLTP   = "MODIFY_SLTP"
	ConnectorActionPartialClose = "PARTIAL_CLOSE"
	ConnectorActionClose        = "CLOSE"

	// Jenis event siklus hidup posisi dari konektor.
	ConnectorEventOpened       = "OPENED"
	ConnectorEventBreakeven    = "BREAKEVEN"
	ConnectorEventPartialClose = "PARTIAL_CLOSE"
	ConnectorEventClosedTP     = "CLOSED_TP"
	ConnectorEventClosedSL     = "CLOSED_SL"
	ConnectorEventClosedManual = "CLOSED_MANUAL"
)

// ConnectorSession menyimpan status kesehatan konektor dan mengunci device lease
// agar satu akun broker hanya dieksekusi oleh satu perangkat aktif.
type ConnectorSession struct {
	Base
	BrokerAccountID    string    `gorm:"type:varchar(36);uniqueIndex;not null" json:"broker_account_id"`
	UserID             string    `gorm:"type:varchar(36);index;not null" json:"user_id"`
	DeviceID           string    `gorm:"type:varchar(64);not null" json:"device_id"`
	DeviceName         string    `gorm:"type:varchar(100);not null;default:''" json:"device_name"`
	ClientType         string    `gorm:"type:varchar(20);not null" json:"client_type"`
	ClientVersion      string    `gorm:"type:varchar(24);not null;default:''" json:"client_version"`
	BrokerLoginBound   string    `gorm:"type:varchar(64);not null;default:''" json:"broker_login_bound"`
	BrokerServer       string    `gorm:"type:varchar(120);not null;default:''" json:"broker_server"`
	LastHeartbeatAt    time.Time `gorm:"index;not null" json:"last_heartbeat_at"`
	LatencyMS          int       `gorm:"not null;default:0" json:"latency_ms"`
	Balance            float64   `gorm:"not null;default:0" json:"balance"`
	Equity             float64   `gorm:"not null;default:0" json:"equity"`
	Currency           string    `gorm:"type:varchar(12);not null;default:''" json:"currency,omitempty"`
	OpenPositionsCount int       `gorm:"not null;default:0" json:"open_positions_count"`
	SymbolsJSON        string    `gorm:"type:text;not null;default:'[]'" json:"symbols_json"`
	FCMToken           string    `gorm:"type:text;not null;default:''" json:"-"`
}

func (ConnectorSession) TableName() string {
	return "connector_session"
}

// ConnectorCommand adalah antrean perintah eksekusi idempoten ber-TTL pendek
// yang didorong dari server ke MT5 EA, Desktop Windows, atau Android APK.
type ConnectorCommand struct {
	Base
	BrokerAccountID string     `gorm:"type:varchar(36);index;not null" json:"broker_account_id"`
	UserID          string     `gorm:"type:varchar(36);index;not null" json:"user_id"`
	SignalID        string     `gorm:"type:varchar(64);index;not null" json:"signal_id"`
	IdempotencyKey  string     `gorm:"type:varchar(128);uniqueIndex;not null" json:"idempotency_key"`
	Action          string     `gorm:"type:varchar(24);not null" json:"action"`
	PayloadJSON     string     `gorm:"type:text;not null" json:"payload_json"`
	Status          string     `gorm:"type:varchar(20);index;not null;default:PENDING" json:"status"`
	ClaimedByDevice string     `gorm:"type:varchar(64);not null;default:''" json:"claimed_by_device"`
	ClaimedAt       *time.Time `json:"claimed_at,omitempty"`
	ExpiresAt       time.Time  `gorm:"index;not null" json:"expires_at"`
	ResultJSON      string     `gorm:"type:text;not null;default:''" json:"result_json"`
}

func (ConnectorCommand) TableName() string {
	return "connector_command"
}

// ConnectorEventLog mencegah pencatatan ganda event siklus hidup posisi
// (BE, Partial Close, TP, SL, Manual Close) saat konektor melakukan retry.
type ConnectorEventLog struct {
	Base
	BrokerAccountID string `gorm:"type:varchar(36);index;not null" json:"broker_account_id"`
	EventKey        string `gorm:"type:varchar(128);uniqueIndex;not null" json:"event_key"`
	EventType       string `gorm:"type:varchar(24);not null" json:"event_type"`
	PayloadJSON     string `gorm:"type:text;not null;default:''" json:"payload_json"`
}

func (ConnectorEventLog) TableName() string {
	return "connector_event_log"
}
