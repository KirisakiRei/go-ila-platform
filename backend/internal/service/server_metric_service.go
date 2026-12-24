package service

import (
	"context"
	"log/slog"
	"math"
	"strings"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/sysmetrics"
)

const (
	// ServerMetricInterval menentukan jeda antar pengambilan metrik server.
	// 5 menit menghasilkan 288 sampel/hari/node (~8.640 baris untuk 30 hari ≈ 1 MB).
	ServerMetricInterval = 5 * time.Minute
	// ServerMetricRetentionDays membatasi umur data agar tabel tetap ringkas.
	ServerMetricRetentionDays = 31
	// ServerMetricStaleAfter menandai server "Kedaluwarsa" bila tidak melapor >12 menit.
	ServerMetricStaleAfter = 12 * time.Minute
)

type serverNodeMeta struct {
	node  string
	label string
	role  string
}

var monitoredServerNodes = []serverNodeMeta{
	{
		node:  "vps1",
		label: "VPS 1",
		role:  "Engine Analisis (ILA 2.0 & 3.0)",
	},
	{
		node:  "vps2",
		label: "VPS 2",
		role:  "Platform, API, Runner & Database",
	},
}

// ServerMetricService mengelola penyimpanan, pemangkasan, dan pembacaan metrik VPS 1 & VPS 2.
type ServerMetricService interface {
	RecordSample(ctx context.Context, s sysmetrics.Sample) error
	PruneExpired(ctx context.Context) (int64, error)
	Query(ctx context.Context, rangeKey string) (*dto.ServerMetricsResponse, error)
}

type serverMetricService struct {
	repo  repository.ServerMetricRepository
	clock func() time.Time
}

func NewServerMetricService(repo repository.ServerMetricRepository) ServerMetricService {
	return &serverMetricService{
		repo:  repo,
		clock: func() time.Time { return time.Now().UTC() },
	}
}

func (s *serverMetricService) RecordSample(ctx context.Context, sample sysmetrics.Sample) error {
	node := strings.ToLower(strings.TrimSpace(sample.Node))
	if node != "vps1" && node != "vps2" {
		return nil
	}
	sampledAt := sample.SampledAt.UTC()
	if sampledAt.IsZero() {
		sampledAt = s.clock()
	}
	row := &model.ServerMetric{
		Node:        node,
		SampledAt:   sampledAt,
		CPUPercent:  clampPct(sample.CPUPercent),
		RAMUsedMB:   sample.RAMUsedMB,
		RAMTotalMB:  sample.RAMTotalMB,
		RAMPercent:  clampPct(sample.RAMPercent),
		SwapUsedMB:  sample.SwapUsedMB,
		SwapTotalMB: sample.SwapTotalMB,
		DiskUsedGB:  sample.DiskUsedGB,
		DiskTotalGB: sample.DiskTotalGB,
		DiskPercent: clampPct(sample.DiskPercent),
		Load1:       sample.Load1,
		Load5:       sample.Load5,
		Load15:      sample.Load15,
		UptimeSec:   sample.UptimeSec,
		CPUCores:    sample.CPUCores,
		Goroutines:  sample.Goroutines,
	}
	return s.repo.Insert(ctx, row)
}

func (s *serverMetricService) PruneExpired(ctx context.Context) (int64, error) {
	cutoff := s.clock().AddDate(0, 0, -ServerMetricRetentionDays)
	return s.repo.PruneBefore(ctx, cutoff)
}

func (s *serverMetricService) Query(ctx context.Context, rangeKey string) (*dto.ServerMetricsResponse, error) {
	now := s.clock()
	normRange, window, bucket, bucketLabel := resolveServerRange(rangeKey)
	since := now.Add(-window)

	nodes := make([]dto.ServerNodeReport, 0, len(monitoredServerNodes))
	for _, meta := range monitoredServerNodes {
		latestRow, err := s.repo.LatestByNode(ctx, meta.node)
		if err != nil {
			return nil, err
		}
		rows, err := s.repo.ListRange(ctx, meta.node, since, 10000)
		if err != nil {
			return nil, err
		}

		report := dto.ServerNodeReport{
			Node:    meta.node,
			Label:   meta.label,
			Role:    meta.role,
			Status:  "offline",
			Stale:   true,
			Summary: summarizeMetrics(rows),
			Series:  downsampleMetrics(rows, bucket),
		}
		if latestRow != nil {
			age := now.Sub(latestRow.SampledAt)
			stale := age > ServerMetricStaleAfter
			report.Stale = stale
			if stale {
				report.Status = "stale"
			} else {
				report.Status = "online"
			}
			report.Latest = &dto.ServerMetricSnapshot{
				SampledAt:   latestRow.SampledAt,
				CPUPercent:  latestRow.CPUPercent,
				RAMUsedMB:   latestRow.RAMUsedMB,
				RAMTotalMB:  latestRow.RAMTotalMB,
				RAMPercent:  latestRow.RAMPercent,
				SwapUsedMB:  latestRow.SwapUsedMB,
				SwapTotalMB: latestRow.SwapTotalMB,
				DiskUsedGB:  latestRow.DiskUsedGB,
				DiskTotalGB: latestRow.DiskTotalGB,
				DiskPercent: latestRow.DiskPercent,
				Load1:       latestRow.Load1,
				Load5:       latestRow.Load5,
				Load15:      latestRow.Load15,
				UptimeSec:   latestRow.UptimeSec,
				CPUCores:    latestRow.CPUCores,
				Goroutines:  latestRow.Goroutines,
			}
		}
		nodes = append(nodes, report)
	}

	return &dto.ServerMetricsResponse{
		Range:             normRange,
		BucketLabel:       bucketLabel,
		SampleIntervalSec: int(ServerMetricInterval / time.Second),
		RetentionDays:     ServerMetricRetentionDays,
		ServerTime:        now,
		Nodes:             nodes,
	}, nil
}

// StartLocalMetricCollector menjalankan pengumpul metrik lokal (mis. vps2) di latar belakang
// sekaligus membersihkan data metrik yang lebih lama dari retensi (31 hari).
func StartLocalMetricCollector(ctx context.Context, svc ServerMetricService, node string, logger *slog.Logger) {
	if svc == nil {
		return
	}
	if logger == nil {
		logger = slog.Default()
	}

	sampleOnce := func() {
		collectCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		sample := sysmetrics.Collect(collectCtx, node, "/")
		if err := svc.RecordSample(collectCtx, sample); err != nil {
			logger.Warn("gagal menyimpan metrik server lokal", "node", node, "error", err.Error())
		}
	}

	pruneOnce := func() {
		pruneCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		deleted, err := svc.PruneExpired(pruneCtx)
		if err != nil {
			logger.Warn("gagal memangkas metrik server lama", "error", err.Error())
		} else if deleted > 0 {
			logger.Info("metrik server lama dipangkas", "deleted", deleted)
		}
	}

	// Sampel awal langsung diambil supaya dashboard tidak kosong setelah restart.
	sampleOnce()
	pruneOnce()

	sampleTicker := time.NewTicker(ServerMetricInterval)
	pruneTicker := time.NewTicker(6 * time.Hour)
	defer sampleTicker.Stop()
	defer pruneTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-sampleTicker.C:
			sampleOnce()
		case <-pruneTicker.C:
			pruneOnce()
		}
	}
}

func resolveServerRange(raw string) (key string, window time.Duration, bucket time.Duration, label string) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "7d":
		return "7d", 7 * 24 * time.Hour, time.Hour, "Rata-rata per 1 jam"
	case "30d":
		return "30d", 30 * 24 * time.Hour, 4 * time.Hour, "Rata-rata per 4 jam"
	default:
		return "1d", 24 * time.Hour, 0, "Interval 5 menit"
	}
}

func summarizeMetrics(rows []model.ServerMetric) dto.ServerMetricSummary {
	n := len(rows)
	if n == 0 {
		return dto.ServerMetricSummary{}
	}
	var sumCPU, sumRAM, sumDisk float64
	var peakCPU, peakRAM, peakDisk float32
	for _, r := range rows {
		sumCPU += float64(r.CPUPercent)
		sumRAM += float64(r.RAMPercent)
		sumDisk += float64(r.DiskPercent)
		if r.CPUPercent > peakCPU {
			peakCPU = r.CPUPercent
		}
		if r.RAMPercent > peakRAM {
			peakRAM = r.RAMPercent
		}
		if r.DiskPercent > peakDisk {
			peakDisk = r.DiskPercent
		}
	}
	return dto.ServerMetricSummary{
		AvgCPU:   round1f(sumCPU / float64(n)),
		PeakCPU:  round1f(float64(peakCPU)),
		AvgRAM:   round1f(sumRAM / float64(n)),
		PeakRAM:  round1f(float64(peakRAM)),
		AvgDisk:  round1f(sumDisk / float64(n)),
		PeakDisk: round1f(float64(peakDisk)),
		Samples:  n,
	}
}

func downsampleMetrics(rows []model.ServerMetric, bucket time.Duration) []dto.ServerMetricPoint {
	if len(rows) == 0 {
		return []dto.ServerMetricPoint{}
	}
	if bucket <= 0 {
		pts := make([]dto.ServerMetricPoint, 0, len(rows))
		for _, r := range rows {
			pts = append(pts, dto.ServerMetricPoint{
				Timestamp:   r.SampledAt,
				CPUPercent:  r.CPUPercent,
				RAMPercent:  r.RAMPercent,
				RAMUsedMB:   r.RAMUsedMB,
				DiskPercent: r.DiskPercent,
				DiskUsedGB:  r.DiskUsedGB,
				Load1:       r.Load1,
			})
		}
		return pts
	}

	type acc struct {
		bucketTime time.Time
		count      int
		cpu        float64
		ramPct     float64
		ramMB      uint64
		diskPct    float64
		diskGB     float64
		load1      float64
	}
	var buckets []acc
	for _, r := range rows {
		bt := r.SampledAt.UTC().Truncate(bucket)
		if len(buckets) == 0 || !buckets[len(buckets)-1].bucketTime.Equal(bt) {
			buckets = append(buckets, acc{bucketTime: bt})
		}
		cur := &buckets[len(buckets)-1]
		cur.count++
		cur.cpu += float64(r.CPUPercent)
		cur.ramPct += float64(r.RAMPercent)
		cur.ramMB += uint64(r.RAMUsedMB)
		cur.diskPct += float64(r.DiskPercent)
		cur.diskGB += float64(r.DiskUsedGB)
		cur.load1 += float64(r.Load1)
	}

	pts := make([]dto.ServerMetricPoint, 0, len(buckets))
	for _, b := range buckets {
		c := float64(b.count)
		pts = append(pts, dto.ServerMetricPoint{
			Timestamp:   b.bucketTime,
			CPUPercent:  round1f(b.cpu / c),
			RAMPercent:  round1f(b.ramPct / c),
			RAMUsedMB:   uint32(b.ramMB / uint64(b.count)),
			DiskPercent: round1f(b.diskPct / c),
			DiskUsedGB:  round2f(b.diskGB / c),
			Load1:       round2f(b.load1 / c),
		})
	}
	return pts
}

func clampPct(v float32) float32 {
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

func round1f(v float64) float32 {
	return float32(math.Round(v*10) / 10)
}

func round2f(v float64) float32 {
	return float32(math.Round(v*100) / 100)
}
