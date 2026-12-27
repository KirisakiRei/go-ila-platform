package model

import "time"

// SignalCandleSnapshot menyimpan potongan candle HTF dan LTF yang terkompresi gzip
// untuk satu setup sinyal yang sudah selesai (TP/SL/NO_ENTRY/EXPIRED).
// Dipisah dari tabel signal agar query daftar sinyal tetap cepat dan ringan.
type SignalCandleSnapshot struct {
	ID               string     `gorm:"type:uuid;primaryKey"`
	SetupCanonicalID string     `gorm:"type:varchar(80);uniqueIndex;not null"`
	SignalID         string     `gorm:"type:varchar(100);index;not null"`
	Symbol           string     `gorm:"type:varchar(30);index;not null"`
	FeedSource       string     `gorm:"type:varchar(30)"`
	HTF              string     `gorm:"type:varchar(12);not null"`
	LTF              string     `gorm:"type:varchar(12);not null"`
	OutcomeStatus    string     `gorm:"type:varchar(20);not null"`
	EntryAt          *time.Time `gorm:"index"`
	ClosedAt         *time.Time
	HTFCount         int
	LTFCount         int
	PayloadGzip      []byte    `gorm:"type:bytea;not null"`
	CreatedAt        time.Time `gorm:"index"`
	UpdatedAt        time.Time
}

func (SignalCandleSnapshot) TableName() string {
	return "signal_candle_snapshot"
}
