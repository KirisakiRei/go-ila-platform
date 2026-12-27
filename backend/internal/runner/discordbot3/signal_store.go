package discordbot3

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"gorm.io/gorm"

	"ila/backend/internal/model"
)

// ILA3SignalLookup membaca sinyal dari database yang khusus berasal dari strategi ila-3.0.
type ILA3SignalLookup interface {
	ListILA3Signals(ctx context.Context, symbol, status string, limit int) ([]model.Signal, error)
	FindILA3Signal(ctx context.Context, signalID, symbol string) (*model.Signal, error)
}

type gormILA3SignalStore struct {
	db *gorm.DB
}

// NewSignalStore membuat pembaca read-only tabel signal khusus strategi ila-3.0.
func NewSignalStore(db *gorm.DB) ILA3SignalLookup {
	if db == nil {
		return nil
	}
	return &gormILA3SignalStore{db: db}
}

func (s *gormILA3SignalStore) ListILA3Signals(ctx context.Context, symbol, status string, limit int) ([]model.Signal, error) {
	if limit <= 0 {
		limit = 10
	}
	if limit > 30 {
		limit = 30
	}

	q := s.db.WithContext(ctx).
		Model(&model.Signal{}).
		Where("LOWER(strategy_version) = ?", "ila-3.0")

	if sym := strings.ToUpper(strings.TrimSpace(symbol)); sym != "" {
		q = q.Where("UPPER(symbol) LIKE ?", "%"+sym+"%")
	}
	if st := strings.ToUpper(strings.TrimSpace(status)); st != "" && st != "ALL" {
		q = q.Where("UPPER(status) = ?", st)
	}

	var rows []model.Signal
	if err := q.Order("published_at DESC").Limit(limit).Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("membaca daftar sinyal ILA 3.0: %w", err)
	}
	return rows, nil
}

func (s *gormILA3SignalStore) FindILA3Signal(ctx context.Context, signalID, symbol string) (*model.Signal, error) {
	q := s.db.WithContext(ctx).
		Model(&model.Signal{}).
		Where("LOWER(strategy_version) = ?", "ila-3.0")

	if id := strings.TrimSpace(signalID); id != "" {
		q = q.Where("signal_id = ?", id)
	} else if sym := strings.ToUpper(strings.TrimSpace(symbol)); sym != "" {
		q = q.Where("UPPER(symbol) LIKE ?", "%"+sym+"%")
	}

	var sig model.Signal
	err := q.Order("published_at DESC").First(&sig).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, fmt.Errorf("membaca detail sinyal ILA 3.0: %w", err)
	}
	return &sig, nil
}
