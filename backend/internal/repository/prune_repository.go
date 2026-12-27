package repository

import (
	"context"
	"fmt"
	"time"

	"gorm.io/gorm"
)

// PruneConfig mengatur batas umur retensi dan ukuran batch penghapusan.
type PruneConfig struct {
	ApprovalTokenMaxAge  time.Duration
	SignalEventMaxAge    time.Duration
	NotificationMaxAge   time.Duration
	UserSignalMaxAge     time.Duration
	CandleSnapshotMaxAge time.Duration
	BatchSize            int
	MaxBatchesPerTable   int
	BatchPause           time.Duration
}

// DefaultPruneConfig mengembalikan kebijakan retensi aman yang mempertahankan
// seluruh data jurnal eksekusi, posisi nyata, dan peluang terlewat terevaluasi.
func DefaultPruneConfig() PruneConfig {
	return PruneConfig{
		ApprovalTokenMaxAge:  7 * 24 * time.Hour,
		SignalEventMaxAge:    30 * 24 * time.Hour,
		NotificationMaxAge:   30 * 24 * time.Hour,
		UserSignalMaxAge:     60 * 24 * time.Hour,
		CandleSnapshotMaxAge: 45 * 24 * time.Hour,
		BatchSize:            1000,
		MaxBatchesPerTable:   50,
		BatchPause:           100 * time.Millisecond,
	}
}

// PruneReport merangkum jumlah baris yang dibersihkan pada satu siklus pruning.
type PruneReport struct {
	ApprovalTokens  int64
	SignalEvents    int64
	Notifications   int64
	UserSignals     int64
	CandleSnapshots int64
}

// Total mengembalikan total baris yang terhapus dari semua tabel historis.
func (r PruneReport) Total() int64 {
	return r.ApprovalTokens + r.SignalEvents + r.Notifications + r.UserSignals + r.CandleSnapshots
}

// PruneRepository membersihkan data sementara / historis lama secara bertahap
// agar ukuran tabel dan indeks PostgreSQL tetap ramping tanpa table lock panjang.
type PruneRepository interface {
	PruneHistorical(ctx context.Context, now time.Time, cfg PruneConfig) (PruneReport, error)
}

type pruneRepository struct {
	db *gorm.DB
}

// NewPruneRepository membuat repository pembersih tabel historis.
func NewPruneRepository(db *gorm.DB) PruneRepository {
	return &pruneRepository{db: db}
}

func (r *pruneRepository) PruneHistorical(ctx context.Context, now time.Time, cfg PruneConfig) (PruneReport, error) {
	defaults := DefaultPruneConfig()
	if cfg.ApprovalTokenMaxAge <= 0 {
		cfg.ApprovalTokenMaxAge = defaults.ApprovalTokenMaxAge
	}
	if cfg.SignalEventMaxAge <= 0 {
		cfg.SignalEventMaxAge = defaults.SignalEventMaxAge
	}
	if cfg.NotificationMaxAge <= 0 {
		cfg.NotificationMaxAge = defaults.NotificationMaxAge
	}
	if cfg.UserSignalMaxAge <= 0 {
		cfg.UserSignalMaxAge = defaults.UserSignalMaxAge
	}
	if cfg.CandleSnapshotMaxAge <= 0 {
		cfg.CandleSnapshotMaxAge = defaults.CandleSnapshotMaxAge
	}
	if cfg.BatchSize <= 0 {
		cfg.BatchSize = defaults.BatchSize
	}
	if cfg.MaxBatchesPerTable <= 0 {
		cfg.MaxBatchesPerTable = defaults.MaxBatchesPerTable
	}

	var report PruneReport
	var err error

	report.ApprovalTokens, err = r.deleteBatched(ctx, cfg,
		`DELETE FROM approval_token WHERE id IN (
			SELECT id FROM approval_token WHERE expires_at < ? LIMIT ?
		)`,
		now.Add(-cfg.ApprovalTokenMaxAge),
	)
	if err != nil {
		return report, fmt.Errorf("prune approval_token: %w", err)
	}

	report.SignalEvents, err = r.deleteBatched(ctx, cfg,
		`DELETE FROM signal_event WHERE id IN (
			SELECT id FROM signal_event WHERE created_at < ? LIMIT ?
		)`,
		now.Add(-cfg.SignalEventMaxAge),
	)
	if err != nil {
		return report, fmt.Errorf("prune signal_event: %w", err)
	}

	report.Notifications, err = r.deleteBatched(ctx, cfg,
		`DELETE FROM notification_log WHERE id IN (
			SELECT id FROM notification_log WHERE created_at < ? LIMIT ?
		)`,
		now.Add(-cfg.NotificationMaxAge),
	)
	if err != nil {
		return report, fmt.Errorf("prune notification_log: %w", err)
	}

	// Hanya hapus user_signal non-eksekusi yang tidak tertaut ke posisi maupun
	// hasil evaluasi jurnal, sehingga riwayat trade & peluang terlewat tetap utuh.
	report.UserSignals, err = r.deleteBatched(ctx, cfg,
		`DELETE FROM user_signal WHERE id IN (
			SELECT id FROM user_signal
			WHERE updated_at < ?
			  AND status <> 'CONSUMED'
			  AND (position_id IS NULL OR position_id = '')
			  AND (eval_status IS NULL OR eval_status = '')
			  AND NOT EXISTS (
				SELECT 1 FROM position p
				WHERE p.source_signal_id = user_signal.signal_id
				  AND p.user_id = user_signal.user_id
			  )
			LIMIT ?
		)`,
		now.Add(-cfg.UserSignalMaxAge),
	)
	if err != nil {
		return report, fmt.Errorf("prune user_signal: %w", err)
	}

	// Hanya hapus snapshot candle lama yang tidak direferensikan posisi nyata
	// maupun user_signal berstatus CONSUMED / terevaluasi.
	report.CandleSnapshots, err = r.deleteBatched(ctx, cfg,
		`DELETE FROM signal_candle_snapshot WHERE id IN (
			SELECT id FROM signal_candle_snapshot
			WHERE created_at < ?
			  AND NOT EXISTS (
				SELECT 1 FROM position p
				WHERE p.source_signal_id = signal_candle_snapshot.signal_id
			  )
			  AND NOT EXISTS (
				SELECT 1 FROM user_signal us
				WHERE us.signal_id = signal_candle_snapshot.signal_id
				  AND (us.status = 'CONSUMED' OR us.position_id <> '' OR us.eval_status <> '')
			  )
			LIMIT ?
		)`,
		now.Add(-cfg.CandleSnapshotMaxAge),
	)
	if err != nil {
		return report, fmt.Errorf("prune signal_candle_snapshot: %w", err)
	}

	return report, nil
}

func (r *pruneRepository) deleteBatched(ctx context.Context, cfg PruneConfig, query string, cutoff time.Time) (int64, error) {
	var total int64
	for batch := 0; batch < cfg.MaxBatchesPerTable; batch++ {
		if err := ctx.Err(); err != nil {
			return total, err
		}
		res := r.db.WithContext(ctx).Exec(query, cutoff, cfg.BatchSize)
		if res.Error != nil {
			return total, res.Error
		}
		total += res.RowsAffected
		if res.RowsAffected < int64(cfg.BatchSize) {
			break
		}
		if cfg.BatchPause > 0 {
			timer := time.NewTimer(cfg.BatchPause)
			select {
			case <-ctx.Done():
				timer.Stop()
				return total, ctx.Err()
			case <-timer.C:
			}
		}
	}
	return total, nil
}
