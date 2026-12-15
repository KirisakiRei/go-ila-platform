package repository

import (
	"context"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
)

// NotificationDismissalRepository mengelola penyimpanan status tutup notifikasi posisi per user.
type NotificationDismissalRepository interface {
	ListRecentKeys(ctx context.Context, userID string, since time.Time, limit int) ([]string, error)
	Dismiss(ctx context.Context, userID string, keys []string, at time.Time) error
}

type notificationDismissalRepository struct {
	db *gorm.DB
}

// NewNotificationDismissalRepository membuat repository dismissal notifikasi berbasis GORM.
func NewNotificationDismissalRepository(db *gorm.DB) NotificationDismissalRepository {
	return &notificationDismissalRepository{db: db}
}

func (r *notificationDismissalRepository) ListRecentKeys(
	ctx context.Context,
	userID string,
	since time.Time,
	limit int,
) ([]string, error) {
	if limit <= 0 || limit > 200 {
		limit = 200
	}
	var keys []string
	err := r.db.WithContext(ctx).
		Model(&model.UserNotificationDismissal{}).
		Where("user_id = ? AND dismissed_at >= ?", userID, since).
		Order("dismissed_at DESC").
		Limit(limit).
		Pluck("event_key", &keys).Error
	if err != nil {
		return nil, fmt.Errorf("membaca dismissal notifikasi: %w", err)
	}
	return keys, nil
}

func (r *notificationDismissalRepository) Dismiss(
	ctx context.Context,
	userID string,
	keys []string,
	at time.Time,
) error {
	rows := make([]model.UserNotificationDismissal, 0, len(keys))
	seen := make(map[string]struct{}, len(keys))
	for _, raw := range keys {
		k := strings.TrimSpace(raw)
		if k == "" {
			continue
		}
		if _, dup := seen[k]; dup {
			continue
		}
		seen[k] = struct{}{}
		rows = append(rows, model.UserNotificationDismissal{
			UserID:      userID,
			EventKey:    k,
			DismissedAt: at,
		})
	}
	if len(rows) == 0 {
		return nil
	}

	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rows).Error; err != nil {
			return fmt.Errorf("menyimpan dismissal notifikasi: %w", err)
		}
		// Bersihkan catatan lebih dari 30 hari milik user agar tabel tetap kecil.
		cutoff := at.AddDate(0, 0, -30)
		_ = tx.Where("user_id = ? AND dismissed_at < ?", userID, cutoff).
			Delete(&model.UserNotificationDismissal{}).Error
		return nil
	})
}
