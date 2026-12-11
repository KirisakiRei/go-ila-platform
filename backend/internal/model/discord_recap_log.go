package model

import "time"

const (
	RecapPeriodDaily     = "daily"
	RecapPeriodWeekly    = "weekly"
	RecapPeriodMonthly   = "monthly"
	RecapPeriodQuarterly = "quarterly"
	RecapPeriodYearly    = "yearly"
)

// DiscordRecapLog menyimpan arsip snapshot rekap performa sinyal #ila-signals
// per periode (harian, mingguan, bulanan, quarterly, tahunan) sekaligus menjadi
// penjaga idempoten agar rekap untuk periode yang sama tidak dikirim ganda.
type DiscordRecapLog struct {
	ID            string    `gorm:"type:uuid;primaryKey;column:id" json:"id"`
	PeriodType    string    `gorm:"type:varchar(16);uniqueIndex:idx_discord_recap_period;column:period_type;not null" json:"period_type"`
	PeriodKey     string    `gorm:"type:varchar(20);uniqueIndex:idx_discord_recap_period;column:period_key;not null" json:"period_key"`
	StartDate     string    `gorm:"type:varchar(10);column:start_date;not null" json:"start_date"`
	EndDate       string    `gorm:"type:varchar(10);column:end_date;not null" json:"end_date"`
	TotalSignals  int       `gorm:"column:total_signals;not null;default:0" json:"total_signals"`
	TPCount       int       `gorm:"column:tp_count;not null;default:0" json:"tp_count"`
	SLCount       int       `gorm:"column:sl_count;not null;default:0" json:"sl_count"`
	RunningCount  int       `gorm:"column:running_count;not null;default:0" json:"running_count"`
	NoEntryCount  int       `gorm:"column:no_entry_count;not null;default:0" json:"no_entry_count"`
	WinRate       float64   `gorm:"column:win_rate;not null;default:0" json:"win_rate"`
	NetR          float64   `gorm:"column:net_r;not null;default:0" json:"net_r"`
	MaxWinStreak  int       `gorm:"column:max_win_streak;not null;default:0" json:"max_win_streak"`
	MaxLossStreak int       `gorm:"column:max_loss_streak;not null;default:0" json:"max_loss_streak"`
	MaxDrawdownR  float64   `gorm:"column:max_drawdown_r;not null;default:0" json:"max_drawdown_r"`
	BreakdownJSON string    `gorm:"type:text;column:breakdown_json;not null;default:'{}'" json:"breakdown_json"`
	MessageID     string    `gorm:"type:varchar(40);column:message_id;not null;default:''" json:"message_id"`
	SentAt        time.Time `gorm:"index;column:sent_at" json:"sent_at"`
}

// TableName menetapkan nama tabel database.
func (DiscordRecapLog) TableName() string {
	return "discord_recap_log"
}
