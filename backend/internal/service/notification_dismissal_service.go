package service

import (
	"context"
	"strings"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/repository"
)

const (
	notificationDismissalWindow = 14 * 24 * time.Hour
	notificationDismissalLimit  = 200
)

// NotificationDismissalService menyinkronkan status baca/tutup notifikasi posisi lintas perangkat.
type NotificationDismissalService interface {
	ListDismissed(ctx context.Context, userID string) (*dto.NotificationDismissalsResponse, error)
	Dismiss(ctx context.Context, userID string, req dto.DismissNotificationsRequest) (*dto.NotificationDismissalsResponse, error)
}

type notificationDismissalService struct {
	repo repository.NotificationDismissalRepository
	now  func() time.Time
}

// NewNotificationDismissalService membuat service dismissal notifikasi.
func NewNotificationDismissalService(repo repository.NotificationDismissalRepository) NotificationDismissalService {
	return &notificationDismissalService{
		repo: repo,
		now:  func() time.Time { return time.Now().UTC() },
	}
}

func (s *notificationDismissalService) ListDismissed(ctx context.Context, userID string) (*dto.NotificationDismissalsResponse, error) {
	since := s.now().Add(-notificationDismissalWindow)
	keys, err := s.repo.ListRecentKeys(ctx, userID, since, notificationDismissalLimit)
	if err != nil {
		return nil, err
	}
	if keys == nil {
		keys = []string{}
	}
	return &dto.NotificationDismissalsResponse{DismissedKeys: keys}, nil
}

func (s *notificationDismissalService) Dismiss(
	ctx context.Context,
	userID string,
	req dto.DismissNotificationsRequest,
) (*dto.NotificationDismissalsResponse, error) {
	cleaned := make([]string, 0, len(req.EventKeys))
	seen := make(map[string]struct{}, len(req.EventKeys))
	for _, raw := range req.EventKeys {
		k := strings.TrimSpace(raw)
		if len(k) < 3 || len(k) > 96 {
			continue
		}
		if _, dup := seen[k]; dup {
			continue
		}
		seen[k] = struct{}{}
		cleaned = append(cleaned, k)
	}
	if len(cleaned) == 0 {
		return nil, validation("kunci notifikasi tidak valid")
	}
	if err := s.repo.Dismiss(ctx, userID, cleaned, s.now()); err != nil {
		return nil, err
	}
	return s.ListDismissed(ctx, userID)
}
