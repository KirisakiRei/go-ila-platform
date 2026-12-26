package model

import "time"

// PublicShowcase menautkan satu akun broker terverifikasi (mis. demo MT5 $1,000
// di Managed VPS ILA) ke halaman publik /live/:slug dan channel Discord khusus.
type PublicShowcase struct {
	Base
	Slug              string    `gorm:"type:varchar(64);uniqueIndex;not null" json:"slug"`
	Title             string    `gorm:"type:varchar(120);not null" json:"title"`
	Subtitle          string    `gorm:"type:varchar(240);not null;default:''" json:"subtitle"`
	BrokerAccountID   string    `gorm:"type:varchar(36);index;not null" json:"broker_account_id"`
	BrokerDisplayName string    `gorm:"type:varchar(80);not null;default:''" json:"broker_display_name"`
	AccountTierLabel  string    `gorm:"type:varchar(40);not null;default:'Demo · MT5'" json:"account_tier_label"`
	InitialBalance    float64   `gorm:"not null;default:1000" json:"initial_balance"`
	Currency          string    `gorm:"type:varchar(12);not null;default:'USD'" json:"currency"`
	StartedAt         time.Time `gorm:"not null" json:"started_at"`
	IsEnabled         bool      `gorm:"not null;default:false" json:"is_enabled"`

	// Akses read-only opsional bagi publik untuk memantau langsung di MT5.
	// Hanya boleh diisi Investor Password (read-only), tidak pernah Master Password.
	MT5Server           string `gorm:"type:varchar(120);not null;default:''" json:"mt5_server"`
	MT5Login            string `gorm:"type:varchar(64);not null;default:''" json:"mt5_login"`
	MT5InvestorPassword string `gorm:"type:varchar(120);not null;default:''" json:"mt5_investor_password"`

	// Channel Discord khusus showcase (terpisah dari #ila-signal).
	DiscordEnabled    bool   `gorm:"not null;default:false" json:"discord_enabled"`
	DiscordWebhookEnc string `gorm:"type:text;not null;default:''" json:"-"`
	PublicBaseURL     string `gorm:"type:varchar(200);not null;default:'https://app.ilatrading.com'" json:"public_base_url"`
}

func (PublicShowcase) TableName() string {
	return "public_showcase"
}

// ShowcaseDiscordPost mencatat message_id pesan OPEN untuk tiap posisi showcase
// agar pembaruan BE/Partial/CLOSE dapat mengedit kartu asli (Opsi 1) sekaligus
// menjamin idempotensi pengiriman saat konektor melakukan retry.
type ShowcaseDiscordPost struct {
	Base
	ShowcaseID       string     `gorm:"type:varchar(36);uniqueIndex:idx_showcase_pos,priority:1;not null" json:"showcase_id"`
	PositionID       string     `gorm:"type:varchar(36);uniqueIndex:idx_showcase_pos,priority:2;not null" json:"position_id"`
	OpenMessageID    string     `gorm:"type:varchar(64);not null;default:''" json:"open_message_id"`
	ClosedMessageID  string     `gorm:"type:varchar(64);not null;default:''" json:"closed_message_id"`
	ClosedNotifiedAt *time.Time `json:"closed_notified_at,omitempty"`
}

func (ShowcaseDiscordPost) TableName() string {
	return "showcase_discord_post"
}
