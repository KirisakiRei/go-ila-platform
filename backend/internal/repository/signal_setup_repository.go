package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

// SignalSetupRepository mengelola tabel data mining terpisah untuk ILA 2.0
// (signal_setup_ila2) dan ILA 3.0 (signal_setup_ila3).
type SignalSetupRepository interface {
	UpsertFromSignal(ctx context.Context, sig *model.Signal) error
	FindILA2BySignalID(ctx context.Context, signalID string) (*model.SignalSetupILA2, error)
	FindILA3BySignalID(ctx context.Context, signalID string) (*model.SignalSetupILA3, error)
}

type signalSetupRepository struct {
	db *gorm.DB
}

func NewSignalSetupRepository(db *gorm.DB) SignalSetupRepository {
	return &signalSetupRepository{db: db}
}

func (r *signalSetupRepository) UpsertFromSignal(ctx context.Context, sig *model.Signal) error {
	return upsertSignalSetup(ctx, r.db, sig)
}

func (r *signalSetupRepository) FindILA2BySignalID(ctx context.Context, signalID string) (*model.SignalSetupILA2, error) {
	if strings.TrimSpace(signalID) == "" {
		return nil, apperror.ErrNotFound
	}
	if !r.db.WithContext(ctx).Migrator().HasTable(&model.SignalSetupILA2{}) {
		return nil, apperror.ErrNotFound
	}
	var row model.SignalSetupILA2
	err := r.db.WithContext(ctx).Where("signal_id = ?", signalID).First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca setup ila 2.0: %w", err)
	}
	return &row, nil
}

func (r *signalSetupRepository) FindILA3BySignalID(ctx context.Context, signalID string) (*model.SignalSetupILA3, error) {
	if strings.TrimSpace(signalID) == "" {
		return nil, apperror.ErrNotFound
	}
	if !r.db.WithContext(ctx).Migrator().HasTable(&model.SignalSetupILA3{}) {
		return nil, apperror.ErrNotFound
	}
	var row model.SignalSetupILA3
	err := r.db.WithContext(ctx).Where("signal_id = ?", signalID).First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca setup ila 3.0: %w", err)
	}
	return &row, nil
}

// upsertSignalSetup menyimpan baris setup terstruktur ke tabel sesuai strategi.
// Bila tabel tujuan belum dimigrasikan (mis. uji unit tabel parsial), operasi
// dilewati tanpa mengganggu alur utama.
func upsertSignalSetup(ctx context.Context, db *gorm.DB, sig *model.Signal) error {
	if db == nil || sig == nil {
		return nil
	}
	if setup2, ok := model.ParseILA2Setup(sig); ok {
		if !db.WithContext(ctx).Migrator().HasTable(&model.SignalSetupILA2{}) {
			return nil
		}
		return db.WithContext(ctx).
			Clauses(clause.OnConflict{
				Columns: []clause.Column{{Name: "signal_id"}},
				DoUpdates: clause.AssignmentColumns([]string{
					"feed_source", "engine_version", "cycle_name",
					"htf_key_level_type", "htf_key_level_subtype", "htf_key_level_price",
					"htf_fvg_top", "htf_fvg_bottom", "htf_c2_time", "htf_switched_to_erl",
					"htf_details", "htf_raw_json",
					"cisd_model", "cisd_direction", "cisd_level", "cisd_extreme_sl",
					"ltf_erl_type", "ltf_erl_price", "ltf_erl_status", "cisd_break_time",
					"cisd_details", "cisd_raw_json",
					"outcome_status", "outcome_r", "outcome_price", "outcome_at", "updated_at",
				}),
			}).
			Create(setup2).Error
	}

	if setup3, ok := model.ParseILA3Setup(sig); ok {
		if !db.WithContext(ctx).Migrator().HasTable(&model.SignalSetupILA3{}) {
			return nil
		}
		return db.WithContext(ctx).
			Clauses(clause.OnConflict{
				Columns: []clause.Column{{Name: "signal_id"}},
				DoUpdates: clause.AssignmentColumns([]string{
					"feed_source", "engine_version", "cycle_name",
					"setup_type", "sequence_state",
					"htf_key_level_type", "htf_key_level_subtype", "htf_key_level_price",
					"htf_fvg_top", "htf_fvg_bottom", "quarter_info", "ssmt_result", "ssmt_confirmed",
					"htf_details", "htf_raw_json",
					"cisd_model", "cisd_direction", "cisd_level", "cisd_extreme_sl", "cisd_break_time",
					"cisd_details", "cisd_raw_json",
					"critical_zone_tp", "final_zone_tp",
					"outcome_status", "outcome_r", "outcome_price", "outcome_at", "extra_json", "updated_at",
				}),
			}).
			Create(setup3).Error
	}
	return nil
}

// syncSignalSetupOutcome menyelaraskan hasil evaluasi (TP/SL/RUNNING) ke tabel
// setup ILA 2.0 atau ILA 3.0 untuk seluruh signal_id dalam satu kohort.
func syncSignalSetupOutcome(ctx context.Context, tx *gorm.DB, strategy string, canonicalSignalID string, out *model.UserSignalEval) error {
	if tx == nil || out == nil || strings.TrimSpace(canonicalSignalID) == "" {
		return nil
	}
	var signalIDs []string
	if err := tx.WithContext(ctx).
		Model(&model.Signal{}).
		Where("signal_id = ? OR setup_canonical_id = ?", canonicalSignalID, canonicalSignalID).
		Pluck("signal_id", &signalIDs).Error; err != nil || len(signalIDs) == 0 {
		return err
	}

	updates := map[string]any{
		"outcome_status": out.Status,
		"outcome_r":      out.RLower,
		"outcome_price":  out.Price,
		"outcome_at":     out.At,
		"updated_at":     time.Now().UTC(),
	}

	strat := strings.ToLower(strings.TrimSpace(strategy))
	if strat == "ila-3.0" {
		if !tx.WithContext(ctx).Migrator().HasTable(&model.SignalSetupILA3{}) {
			return nil
		}
		return tx.WithContext(ctx).Model(&model.SignalSetupILA3{}).
			Where("signal_id IN ?", signalIDs).
			Updates(updates).Error
	}
	if !tx.WithContext(ctx).Migrator().HasTable(&model.SignalSetupILA2{}) {
		return nil
	}
	return tx.WithContext(ctx).Model(&model.SignalSetupILA2{}).
		Where("signal_id IN ?", signalIDs).
		Updates(updates).Error
}

// BackfillSignalSetups mengisi ulang tabel signal_setup_ila2 dan signal_setup_ila3
// secara idempoten dari seluruh sinyal entry historis di tabel signal.
func BackfillSignalSetups(ctx context.Context, db *gorm.DB) (ila2Count, ila3Count int, err error) {
	if db == nil {
		return 0, 0, nil
	}
	const batchSize = 200
	var lastID string
	for {
		var rows []model.Signal
		q := db.WithContext(ctx).
			Model(&model.Signal{}).
			Where("signal_id NOT LIKE ?", "status-%").
			Where("entry_price > 0").
			Order("id ASC").
			Limit(batchSize)
		if lastID != "" {
			q = q.Where("id > ?", lastID)
		}
		if err := q.Find(&rows).Error; err != nil {
			return ila2Count, ila3Count, fmt.Errorf("membaca sinyal untuk backfill setup: %w", err)
		}
		if len(rows) == 0 {
			break
		}
		for i := range rows {
			sig := &rows[i]
			lastID = sig.ID
			if _, ok := model.ParseILA2Setup(sig); ok {
				if err := upsertSignalSetup(ctx, db, sig); err != nil {
					return ila2Count, ila3Count, err
				}
				ila2Count++
			} else if _, ok := model.ParseILA3Setup(sig); ok {
				if err := upsertSignalSetup(ctx, db, sig); err != nil {
					return ila2Count, ila3Count, err
				}
				ila3Count++
			}
		}
		if len(rows) < batchSize {
			break
		}
	}
	return ila2Count, ila3Count, nil
}
