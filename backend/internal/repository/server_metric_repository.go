package repository

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"ila/backend/internal/model"
)

// ServerMetricRepository menyimpan dan membaca riwayat metrik server VPS secara ringkas.
type ServerMetricRepository interface {
	Insert(ctx context.Context, metric *model.ServerMetric) error
	LatestByNode(ctx context.Context, node string) (*model.ServerMetric, error)
	ListRange(ctx context.Context, node string, since time.Time, limit int) ([]model.ServerMetric, error)
	PruneBefore(ctx context.Context, cutoff time.Time) (int64, error)
}

type serverMetricRepository struct {
	db *gorm.DB
}

func NewServerMetricRepository(db *gorm.DB) ServerMetricRepository {
	return &serverMetricRepository{db: db}
}

func (r *serverMetricRepository) Insert(ctx context.Context, metric *model.ServerMetric) error {
	return r.db.WithContext(ctx).Create(metric).Error
}

func (r *serverMetricRepository) LatestByNode(ctx context.Context, node string) (*model.ServerMetric, error) {
	var row model.ServerMetric
	err := r.db.WithContext(ctx).
		Where("node = ?", node).
		Order("sampled_at DESC").
		First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &row, nil
}

func (r *serverMetricRepository) ListRange(ctx context.Context, node string, since time.Time, limit int) ([]model.ServerMetric, error) {
	if limit <= 0 || limit > 10000 {
		limit = 10000
	}
	var rows []model.ServerMetric
	err := r.db.WithContext(ctx).
		Where("node = ? AND sampled_at >= ?", node, since).
		Order("sampled_at ASC").
		Limit(limit).
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	return rows, nil
}

func (r *serverMetricRepository) PruneBefore(ctx context.Context, cutoff time.Time) (int64, error) {
	res := r.db.WithContext(ctx).
		Where("sampled_at < ?", cutoff).
		Delete(&model.ServerMetric{})
	return res.RowsAffected, res.Error
}
