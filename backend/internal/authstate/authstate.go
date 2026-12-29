// Package authstate menyimpan bentuk ringkas akun yang dipakai untuk
// memvalidasi sesi tiap permintaan. Diletakkan di paket terpisah agar
// repository, middleware, dan service bisa memakainya tanpa import cycle.
package authstate

import (
	"context"

	"ila/backend/internal/model"
)

// User adalah data akun yang dibutuhkan untuk memvalidasi sesi.
type User struct {
	ID                 string
	Role               string
	Tier               string
	Status             string
	RegistrationSource string
	CanGenerateInvites bool
	SessionVersion     int
}

// Reader membaca akun berdasarkan ID.
type Reader interface {
	FindSessionUser(ctx context.Context, id string) (*User, error)
}

// SessionActiveChecker adalah perluasan opsional Reader untuk memeriksa apakah
// satu sesi perangkat (kolom session.id) belum dicabut dan belum kedaluwarsa.
type SessionActiveChecker interface {
	IsSessionActive(ctx context.Context, sessionID, userID string) (bool, error)
}

// SessionAppVersionUpdater adalah perluasan opsional Reader untuk mencatat
// identitas aplikasi native (mis. "android" + "1.2.5") yang dikirim WebView.
type SessionAppVersionUpdater interface {
	TouchSessionAppVersion(ctx context.Context, sessionID, userID, appClient, appVersion string)
}

// Status akun yang dikenal platform.
const (
	StatusActive    = "active"
	StatusSuspended = "suspended"
	StatusBanned    = "banned"
)

// CanUsePlatform menandai status yang diizinkan masuk. Suspended boleh melihat
// data tetapi tidak bisa eksekusi; pembatasan itu dilakukan Runner.
func CanUsePlatform(status string) bool {
	return status == StatusActive || status == StatusSuspended
}

// FromUser memetakan model user ke bentuk ringkas.
func FromUser(u *model.User) *User {
	if u == nil {
		return nil
	}
	return &User{
		ID:                 u.ID,
		Role:               u.Role,
		Tier:               u.Tier,
		Status:             u.Status,
		RegistrationSource: u.RegistrationSource,
		CanGenerateInvites: u.CanGenerateInvites,
		SessionVersion:     u.SessionVersion,
	}
}
