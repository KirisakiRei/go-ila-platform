package dto

import "time"

// ServerMetricPoint adalah satu titik deret waktu hasil downsampling untuk grafik.
type ServerMetricPoint struct {
	Timestamp   time.Time `json:"timestamp"`
	CPUPercent  float32   `json:"cpu_percent"`
	RAMPercent  float32   `json:"ram_percent"`
	RAMUsedMB   uint32    `json:"ram_used_mb"`
	DiskPercent float32   `json:"disk_percent"`
	DiskUsedGB  float32   `json:"disk_used_gb"`
	Load1       float32   `json:"load_1"`
}

// ServerMetricSnapshot adalah potret terakhir kondisi satu VPS.
type ServerMetricSnapshot struct {
	SampledAt   time.Time `json:"sampled_at"`
	CPUPercent  float32   `json:"cpu_percent"`
	RAMUsedMB   uint32    `json:"ram_used_mb"`
	RAMTotalMB  uint32    `json:"ram_total_mb"`
	RAMPercent  float32   `json:"ram_percent"`
	SwapUsedMB  uint32    `json:"swap_used_mb"`
	SwapTotalMB uint32    `json:"swap_total_mb"`
	DiskUsedGB  float32   `json:"disk_used_gb"`
	DiskTotalGB float32   `json:"disk_total_gb"`
	DiskPercent float32   `json:"disk_percent"`
	Load1       float32   `json:"load_1"`
	Load5       float32   `json:"load_5"`
	Load15      float32   `json:"load_15"`
	UptimeSec   uint64    `json:"uptime_sec"`
	CPUCores    uint16    `json:"cpu_cores"`
	Goroutines  uint32    `json:"goroutines"`
}

// ServerMetricSummary meringkas rata-rata dan puncak resource sepanjang rentang terpilih.
type ServerMetricSummary struct {
	AvgCPU   float32 `json:"avg_cpu"`
	PeakCPU  float32 `json:"peak_cpu"`
	AvgRAM   float32 `json:"avg_ram"`
	PeakRAM  float32 `json:"peak_ram"`
	AvgDisk  float32 `json:"avg_disk"`
	PeakDisk float32 `json:"peak_disk"`
	Samples  int     `json:"samples"`
}

// ServerNodeReport menggabungkan identitas node, potret terkini, ringkasan, dan deret grafik.
type ServerNodeReport struct {
	Node        string                `json:"node"`
	Label       string                `json:"label"`
	Role        string                `json:"role"`
	Status      string                `json:"status"` // online | stale | offline
	Stale       bool                  `json:"stale"`
	Latest      *ServerMetricSnapshot `json:"latest,omitempty"`
	Summary     ServerMetricSummary   `json:"summary"`
	Series      []ServerMetricPoint   `json:"series"`
}

// ServerMetricsResponse adalah payload endpoint GET /api/v1/admin/system/servers.
type ServerMetricsResponse struct {
	Range             string             `json:"range"` // 1d | 7d | 30d
	BucketLabel       string             `json:"bucket_label"`
	SampleIntervalSec int                `json:"sample_interval_sec"`
	RetentionDays     int                `json:"retention_days"`
	ServerTime        time.Time          `json:"server_time"`
	Nodes             []ServerNodeReport `json:"nodes"`
}
