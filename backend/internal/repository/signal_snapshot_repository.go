package repository

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
)

// SignalSnapshotRepository mengelola penyimpanan snapshot candle terkompresi per setup sinyal.
type SignalSnapshotRepository struct {
	db *gorm.DB
}

func NewSignalSnapshotRepository(db *gorm.DB) *SignalSnapshotRepository {
	return &SignalSnapshotRepository{db: db}
}

func (r *SignalSnapshotRepository) ExistsByCanonical(ctx context.Context, canonicalID string) (bool, error) {
	canonicalID = strings.TrimSpace(canonicalID)
	if canonicalID == "" {
		return false, nil
	}
	var count int64
	err := r.db.WithContext(ctx).
		Model(&model.SignalCandleSnapshot{}).
		Where("setup_canonical_id = ?", canonicalID).
		Count(&count).Error
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

func (r *SignalSnapshotRepository) Upsert(ctx context.Context, snap *model.SignalCandleSnapshot) error {
	if snap == nil {
		return nil
	}
	if strings.TrimSpace(snap.ID) == "" {
		snap.ID = uuid.NewString()
	}
	return r.db.WithContext(ctx).
		Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "setup_canonical_id"}},
			DoUpdates: clause.AssignmentColumns([]string{
				"signal_id", "feed_source", "htf", "ltf",
				"outcome_status", "entry_at", "closed_at",
				"htf_count", "ltf_count", "payload_gzip", "updated_at",
			}),
		}).
		Create(snap).Error
}

func (r *SignalSnapshotRepository) FindBySignalOrCanonical(ctx context.Context, signalID, canonicalID string) (*model.SignalCandleSnapshot, error) {
	signalID = strings.TrimSpace(signalID)
	canonicalID = strings.TrimSpace(canonicalID)
	if signalID == "" && canonicalID == "" {
		return nil, nil
	}
	q := r.db.WithContext(ctx).Model(&model.SignalCandleSnapshot{})
	if canonicalID != "" && signalID != "" {
		q = q.Where("setup_canonical_id = ? OR signal_id = ?", canonicalID, signalID)
	} else if canonicalID != "" {
		q = q.Where("setup_canonical_id = ?", canonicalID)
	} else {
		q = q.Where("signal_id = ?", signalID)
	}
	var snap model.SignalCandleSnapshot
	err := q.Order("updated_at DESC").First(&snap).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &snap, nil
}
