package model

import "time"

// UserNotificationDismissal menyimpan kunci notifikasi eksekusi posisi
// ("<position_id>:<status>") yang sudah dibaca atau ditutup oleh user
// agar status lonceng notifikasi sinkron di seluruh perangkat.
type UserNotificationDismissal struct {
	UserID      string    `gorm:"type:varchar(36);primaryKey;not null" json:"user_id"`
	EventKey    string    `gorm:"type:varchar(96);primaryKey;not null" json:"event_key"`
	DismissedAt time.Time `gorm:"index;not null" json:"dismissed_at"`
}

// TableName menetapkan nama tabel.
func (UserNotificationDismissal) TableName() string {
	return "user_notification_dismissal"
}
