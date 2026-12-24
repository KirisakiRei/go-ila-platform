package service

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/model"
)

type fakeServerMetricRepo struct {
	rows []model.ServerMetric
}

func (f *fakeServerMetricRepo) Insert(_ context.Context, m *model.ServerMetric) error {
	f.rows = append(f.rows, *m)
	return nil
}

func (f *fakeServerMetricRepo) LatestByNode(_ context.Context, node string) (*model.ServerMetric, error) {
	var latest *model.ServerMetric
	for i := range f.rows {
		r := &f.rows[i]
		if r.Node != node {
			continue
		}
		if latest == nil || r.SampledAt.After(latest.SampledAt) {
			latest = r
		}
	}
	return latest, nil
}

func (f *fakeServerMetricRepo) ListRange(_ context.Context, node string, since time.Time, _ int) ([]model.ServerMetric, error) {
	var out []model.ServerMetric
	for _, r := range f.rows {
		if r.Node == node && !r.SampledAt.Before(since) {
			out = append(out, r)
		}
	}
	return out, nil
}

func (f *fakeServerMetricRepo) PruneBefore(_ context.Context, cutoff time.Time) (int64, error) {
	var kept []model.ServerMetric
	var removed int64
	for _, r := range f.rows {
		if r.SampledAt.Before(cutoff) {
			removed++
		} else {
			kept = append(kept, r)
		}
	}
	f.rows = kept
	return removed, nil
}

func TestServerMetricServiceQueryAndDownsample(t *testing.T) {
	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	repo := &fakeServerMetricRepo{
		rows: []model.ServerMetric{
			// vps1: 2 sampel di jam 10, 1 sampel di jam 11 (stale >12m)
			{Node: "vps1", SampledAt: now.Add(-2 * time.Hour), CPUPercent: 10, RAMPercent: 40, RAMUsedMB: 400, DiskPercent: 30, DiskUsedGB: 10},
			{Node: "vps1", SampledAt: now.Add(-2*time.Hour + 10*time.Minute), CPUPercent: 20, RAMPercent: 50, RAMUsedMB: 500, DiskPercent: 30, DiskUsedGB: 10},
			{Node: "vps1", SampledAt: now.Add(-30 * time.Minute), CPUPercent: 30, RAMPercent: 60, RAMUsedMB: 600, DiskPercent: 32, DiskUsedGB: 10.5},
			// vps2: baru melapor 2 menit lalu (online)
			{Node: "vps2", SampledAt: now.Add(-2 * time.Minute), CPUPercent: 25, RAMPercent: 72, RAMUsedMB: 650, RAMTotalMB: 909, DiskPercent: 48, DiskUsedGB: 12, DiskTotalGB: 25},
		},
	}

	svc := &serverMetricService{
		repo:  repo,
		clock: func() time.Time { return now },
	}

	// Range 1d: tidak di-bucket (raw)
	res1d, err := svc.Query(context.Background(), "1d")
	if err != nil {
		t.Fatalf("Query 1d: %v", err)
	}
	if res1d.Range != "1d" || len(res1d.Nodes) != 2 {
		t.Fatalf("unexpected response: %+v", res1d)
	}
	vps1 := res1d.Nodes[0]
	vps2 := res1d.Nodes[1]
	if vps1.Status != "stale" || !vps1.Stale {
		t.Fatalf("vps1 harus stale, dapat: %s", vps1.Status)
	}
	if len(vps1.Series) != 3 {
		t.Fatalf("vps1 series 1d = %d, ingin 3", len(vps1.Series))
	}
	if vps1.Summary.AvgCPU != 20 || vps1.Summary.PeakCPU != 30 {
		t.Fatalf("vps1 summary CPU mismatch: %+v", vps1.Summary)
	}
	if vps2.Status != "online" || vps2.Stale {
		t.Fatalf("vps2 harus online, dapat: %s", vps2.Status)
	}

	// Range 7d: bucket per 1 jam → 2 titik jam 10 digabung jadi rata-rata 15%
	res7d, err := svc.Query(context.Background(), "7d")
	if err != nil {
		t.Fatalf("Query 7d: %v", err)
	}
	if len(res7d.Nodes[0].Series) != 2 {
		t.Fatalf("vps1 series 7d = %d, ingin 2", len(res7d.Nodes[0].Series))
	}
	if res7d.Nodes[0].Series[0].CPUPercent != 15 {
		t.Fatalf("bucket jam 10 avg CPU = %v, ingin 15", res7d.Nodes[0].Series[0].CPUPercent)
	}
}
