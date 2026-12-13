package service

import (
	"context"
	"errors"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

// sessionRecorder menyimpan sesi baru ke tabel session.
type sessionRecorder struct {
	repo repository.SessionRepository
	now  func() time.Time
}

// NewSessionRecorder membuat pencatat sesi di atas repository.
func NewSessionRecorder(repo repository.SessionRepository) SessionRecorder {
	return &sessionRecorder{
		repo: repo,
		now:  func() time.Time { return time.Now().UTC() },
	}
}

// SessionRecordInput membawa detail perangkat untuk pencatatan sesi baru.
type SessionRecordInput struct {
	UserID            string
	TokenID           string
	Scope             string
	DeviceID          string
	PreviousSessionID string
	UserAgent         string
	IPHash            string
	ExpiresAt         time.Time
}

// Record menyimpan satu sesi. Bila tokenID kosong, penanda dibuat acak.
func (r *sessionRecorder) Record(ctx context.Context, userID, tokenID, scope, userAgent, ipHash string, expiresAt time.Time) (string, error) {
	return r.RecordDevice(ctx, SessionRecordInput{
		UserID:    userID,
		TokenID:   tokenID,
		Scope:     scope,
		UserAgent: userAgent,
		IPHash:    ipHash,
		ExpiresAt: expiresAt,
	})
}

// RecordDevice menyimpan sesi baru sekaligus mencabut sesi aktif lama pada
// perangkat yang sama (device_id / cookie sesi sebelumnya) agar satu perangkat
// hanya memiliki satu baris sesi aktif.
func (r *sessionRecorder) RecordDevice(ctx context.Context, in SessionRecordInput) (string, error) {
	tokenID := in.TokenID
	if tokenID == "" {
		generated, err := repository.NewTokenID()
		if err != nil {
			return "", err
		}
		tokenID = generated
	}

	if in.DeviceID != "" {
		if err := r.repo.RevokeByDevice(ctx, in.UserID, in.Scope, in.DeviceID); err != nil {
			return "", errors.Join(err)
		}
	}
	if in.PreviousSessionID != "" {
		// Best-effort: bersihkan sesi lama dari cookie sebelum device_id ada.
		_ = r.repo.Revoke(ctx, in.PreviousSessionID, in.UserID)
	}

	ua := truncate(in.UserAgent, 255)
	record := &model.Session{
		UserID:      in.UserID,
		Scope:       in.Scope,
		TokenID:     tokenID,
		DeviceID:    truncate(in.DeviceID, 64),
		IPHash:      in.IPHash,
		UserAgent:   ua,
		DeviceLabel: truncate(detectDevice(ua), 80),
		LastSeenAt:  r.now(),
		ExpiresAt:   in.ExpiresAt,
	}

	if err := r.repo.Create(ctx, record); err != nil {
		return "", errors.Join(err)
	}
	return record.ID, nil
}

// RevokeAll mencabut seluruh baris sesi aktif milik user pada scope tertentu.
func (r *sessionRecorder) RevokeAll(ctx context.Context, userID, scope string) error {
	return r.repo.RevokeAll(ctx, userID, scope)
}

func truncate(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return value[:limit]
}
