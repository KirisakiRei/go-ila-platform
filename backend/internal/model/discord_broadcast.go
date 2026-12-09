package model

import "time"

// DiscordBroadcast mencatat sinyal yang telah dikirim ke channel Discord
// komunitas untuk penegakan kuota harian (WIB), anti-duplikat lintas feed,
// dan bahan penyusunan rekap harian otomatis.
type DiscordBroadcast struct {
	ID              string    `gorm:"type:uuid;primaryKey" json:"id"`
	SignalID        string    `gorm:"type:varchar(64);uniqueIndex;not null" json:"signal_id"`
	Symbol          string    `gorm:"type:varchar(20);index;not null" json:"symbol"`
	FeedSource      string    `gorm:"type:varchar(30);not null;default:''" json:"feed_source"`
	StrategyVersion string    `gorm:"type:varchar(20);not null" json:"strategy_version"`
	Htf             string    `gorm:"type:varchar(10);not null;default:''" json:"htf"`
	Ltf             string    `gorm:"type:varchar(10);not null;default:''" json:"ltf"`
	Direction       string    `gorm:"type:varchar(10);not null" json:"direction"`
	EntryPrice      float64   `json:"entry_price"`
	StopLoss        float64   `json:"stop_loss"`
	TakeProfit      float64   `json:"take_profit"`
	RiskReward      float64   `json:"risk_reward"`
	MessageID       string    `gorm:"type:varchar(40);not null;default:''" json:"message_id"`
	SentDate        string    `gorm:"type:varchar(10);index;not null" json:"sent_date"`
	SentAt          time.Time `gorm:"index" json:"sent_at"`
}

// TableName menetapkan nama tabel database.
func (DiscordBroadcast) TableName() string {
	return "discord_broadcast"
}
