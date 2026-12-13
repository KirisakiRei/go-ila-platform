package service_test

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
	"ila/backend/pkg/apperror"
)

type memorySessionRepo struct {
	rows []*model.Session
	seq  int
}

func (m *memorySessionRepo) Create(_ context.Context, s *model.Session) error {
	m.seq++
	if s.ID == "" {
		s.ID = "sess-" + string(rune('0'+m.seq))
	}
	cp := *s
	m.rows = append(m.rows, &cp)
	return nil
}

func (m *memorySessionRepo) FindByTokenID(_ context.Context, tokenID string) (*model.Session, error) {
	for _, r := range m.rows {
		if r.TokenID == tokenID {
			return r, nil
		}
	}
	return nil, apperror.ErrNotFound
}

func (m *memorySessionRepo) ListByUser(_ context.Context, userID, scope string) ([]model.Session, error) {
	now := time.Now().UTC()
	var out []model.Session
	for _, r := range m.rows {
		if r.UserID == userID && (scope == "" || r.Scope == scope) && r.RevokedAt == nil && r.ExpiresAt.After(now) {
			out = append(out, *r)
		}
	}
	return out, nil
}

func (m *memorySessionRepo) Touch(_ context.Context, _ string, _ time.Time) error { return nil }
func (m *memorySessionRepo) Extend(_ context.Context, _, _ string, _ time.Time) error {
	return nil
}

func (m *memorySessionRepo) Revoke(_ context.Context, id, userID string) error {
	now := time.Now().UTC()
	for _, r := range m.rows {
		if r.ID == id && r.UserID == userID && r.RevokedAt == nil {
			r.RevokedAt = &now
			return nil
		}
	}
	return apperror.ErrNotFound
}

func (m *memorySessionRepo) RevokeByDevice(_ context.Context, userID, scope, deviceID string) error {
	if deviceID == "" {
		return nil
	}
	now := time.Now().UTC()
	for _, r := range m.rows {
		if r.UserID == userID && (scope == "" || r.Scope == scope) && r.DeviceID == deviceID && r.RevokedAt == nil {
			r.RevokedAt = &now
		}
	}
	return nil
}

func (m *memorySessionRepo) RevokeOthers(_ context.Context, userID, scope, keepSessionID string) error {
	now := time.Now().UTC()
	for _, r := range m.rows {
		if r.UserID == userID && (scope == "" || r.Scope == scope) && r.ID != keepSessionID && r.RevokedAt == nil {
			r.RevokedAt = &now
		}
	}
	return nil
}

func (m *memorySessionRepo) RevokeAll(_ context.Context, userID, scope string) error {
	now := time.Now().UTC()
	for _, r := range m.rows {
		if r.UserID == userID && (scope == "" || r.Scope == scope) && r.RevokedAt == nil {
			r.RevokedAt = &now
		}
	}
	return nil
}

var _ repository.SessionRepository = (*memorySessionRepo)(nil)

func TestSessionRecorderDeduplikasiPerPerangkat(t *testing.T) {
	repo := &memorySessionRepo{}
	rec := service.NewSessionRecorder(repo)
	dr, ok := rec.(interface {
		RecordDevice(ctx context.Context, in service.SessionRecordInput) (string, error)
	})
	if !ok {
		t.Fatal("sessionRecorder wajib mendukung RecordDevice")
	}

	exp := time.Now().UTC().Add(24 * time.Hour)
	ctx := context.Background()

	// Login 3x dari laptop web yang sama -> tetap 1 sesi aktif.
	for i := 0; i < 3; i++ {
		if _, err := dr.RecordDevice(ctx, service.SessionRecordInput{
			UserID:    "u1",
			Scope:     "user",
			DeviceID:  "dev-laptop-web-1234",
			UserAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36",
			ExpiresAt: exp,
		}); err != nil {
			t.Fatalf("RecordDevice ke-%d galat: %v", i+1, err)
		}
	}

	// Tambah 3 perangkat berbeda: desktop app, HP android webview, dan RDP.
	devices := []struct {
		id string
		ua string
	}{
		{"dev-desktop-app-1234", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/126.0.0.0"},
		{"dev-hp-android-12345", "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) Chrome/126.0.0.0 Mobile Safari/537.36"},
		{"dev-rdp-windows-1234", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36"},
	}
	for _, d := range devices {
		if _, err := dr.RecordDevice(ctx, service.SessionRecordInput{
			UserID:    "u1",
			Scope:     "user",
			DeviceID:  d.id,
			UserAgent: d.ua,
			ExpiresAt: exp,
		}); err != nil {
			t.Fatalf("RecordDevice %s galat: %v", d.id, err)
		}
	}

	active, err := repo.ListByUser(ctx, "u1", "user")
	if err != nil {
		t.Fatalf("ListByUser galat: %v", err)
	}
	if len(active) != 4 {
		t.Fatalf("jumlah sesi aktif = %d, ingin 4 (1 laptop web + 1 desktop + 1 HP + 1 RDP)", len(active))
	}

	// Cabut semua sesi lain selain sesi pertama -> tersisa tepat 1.
	svc := service.NewSessionService(repo, nil, nil)
	keepID := active[0].ID
	if err := svc.RevokeOthers(ctx, "u1", "user", keepID); err != nil {
		t.Fatalf("RevokeOthers galat: %v", err)
	}
	remaining, _ := repo.ListByUser(ctx, "u1", "user")
	if len(remaining) != 1 || remaining[0].ID != keepID {
		t.Fatalf("sisa sesi setelah RevokeOthers = %+v, ingin hanya %s", remaining, keepID)
	}
}
