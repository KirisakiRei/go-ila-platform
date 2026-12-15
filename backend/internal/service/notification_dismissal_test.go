package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/pkg/apperror"
)

type fakeNotifDismissalRepo struct {
	rows map[string]map[string]time.Time
}

func newFakeNotifDismissalRepo() *fakeNotifDismissalRepo {
	return &fakeNotifDismissalRepo{rows: map[string]map[string]time.Time{}}
}

func (f *fakeNotifDismissalRepo) ListRecentKeys(_ context.Context, userID string, since time.Time, limit int) ([]string, error) {
	userRows := f.rows[userID]
	out := make([]string, 0, len(userRows))
	for k, at := range userRows {
		if !at.Before(since) {
			out = append(out, k)
			if len(out) >= limit {
				break
			}
		}
	}
	return out, nil
}

func (f *fakeNotifDismissalRepo) Dismiss(_ context.Context, userID string, keys []string, at time.Time) error {
	if f.rows[userID] == nil {
		f.rows[userID] = map[string]time.Time{}
	}
	for _, k := range keys {
		if _, exists := f.rows[userID][k]; !exists {
			f.rows[userID][k] = at
		}
	}
	return nil
}

func TestNotificationDismissalService_SyncAndIdempotent(t *testing.T) {
	repo := newFakeNotifDismissalRepo()
	svc := NewNotificationDismissalService(repo).(*notificationDismissalService)
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return now }
	ctx := context.Background()

	// Awalnya kosong (slice kosong, bukan nil).
	res, err := svc.ListDismissed(ctx, "u1")
	if err != nil {
		t.Fatalf("ListDismissed: %v", err)
	}
	if len(res.DismissedKeys) != 0 {
		t.Fatalf("ingin kosong, dapat %+v", res.DismissedKeys)
	}

	// Dismiss dengan duplikat + spasi tetap idempoten & bersih.
	res, err = svc.Dismiss(ctx, "u1", dto.DismissNotificationsRequest{
		EventKeys: []string{" pos-1:OPEN ", "pos-1:OPEN", "pos-2:CLOSED_TP"},
	})
	if err != nil {
		t.Fatalf("Dismiss gagal: %v", err)
	}
	if len(res.DismissedKeys) != 2 {
		t.Fatalf("ingin 2 kunci unik, dapat %+v", res.DismissedKeys)
	}

	// Isolasi antar user: user u2 tidak ikut ter-dismiss.
	u2Res, err := svc.ListDismissed(ctx, "u2")
	if err != nil || len(u2Res.DismissedKeys) != 0 {
		t.Fatalf("user lain tidak boleh terpengaruh: %+v err=%v", u2Res, err)
	}

	// Input tidak valid ditolak dengan ErrBadRequest.
	if _, err := svc.Dismiss(ctx, "u1", dto.DismissNotificationsRequest{EventKeys: []string{"  "}}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("kunci kosong harus ErrBadRequest, dapat %v", err)
	}
}
