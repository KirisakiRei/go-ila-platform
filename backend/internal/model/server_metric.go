package model

import "time"

// ServerMetric menyimpan satu potret pemakaian resource (CPU, RAM, Disk, Swap, Load)
// per server VPS pada interval 5 menit.
//
// Tabel ini dijaga tetap ringkas lewat pemangkasan otomatis (>31 hari) sehingga
// kapasitas penyimpanan maks ~8.640 baris per VPS (~1 MB total di PostgreSQL).
type ServerMetric struct {
	ID          uint64    `gorm:"primaryKey;autoIncrement" json:"id"`
	Node        string    `gorm:"type:varchar(16);not null;index:idx_server_metrics_node_time,priority:1" json:"node"`
	SampledAt   time.Time `gorm:"not null;index:idx_server_metrics_node_time,priority:2" json:"sampled_at"`
	CPUPercent  float32   `gorm:"not null" json:"cpu_percent"`
	RAMUsedMB   uint32    `gorm:"not null" json:"ram_used_mb"`
	RAMTotalMB  uint32    `gorm:"not null" json:"ram_total_mb"`
	RAMPercent  float32   `gorm:"not null" json:"ram_percent"`
	SwapUsedMB  uint32    `gorm:"not null" json:"swap_used_mb"`
	SwapTotalMB uint32    `gorm:"not null" json:"swap_total_mb"`
	DiskUsedGB  float32   `gorm:"not null" json:"disk_used_gb"`
	DiskTotalGB float32   `gorm:"not null" json:"disk_total_gb"`
	DiskPercent float32   `gorm:"not null" json:"disk_percent"`
	Load1       float32   `gorm:"not null" json:"load_1"`
	Load5       float32   `gorm:"not null" json:"load_5"`
	Load15      float32   `gorm:"not null" json:"load_15"`
	UptimeSec   uint64    `gorm:"not null" json:"uptime_sec"`
	CPUCores    uint16    `gorm:"not null" json:"cpu_cores"`
	Goroutines  uint32    `gorm:"not null" json:"goroutines"`
}

func (ServerMetric) TableName() string {
	return "server_metrics"
}
