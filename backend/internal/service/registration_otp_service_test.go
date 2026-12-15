package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/utils"
)

type fakeRegOTPStore struct {
	rows       []*model.RegistrationOTP
	lastRawOTP string
}

func (f *fakeRegOTPStore) CreateRegistrationOTP(_ context.Context, row *model.RegistrationOTP) error {
	if row.ID == "" {
		row.ID = "otp-" + time.Now().Format("150405.000000")
	}
	for _, existing := range f.rows {
		if existing.Email == row.Email && existing.UsedAt == nil {
			t := row.CreatedAt
			existing.UsedAt = &t
		}
	}
	cp := *row
	f.rows = append(f.rows, &cp)
	return nil
}

func (f *fakeRegOTPStore) FindLatestRegistrationOTP(_ context.Context, email string) (*model.RegistrationOTP, error) {
	for i := len(f.rows) - 1; i >= 0; i-- {
		if f.rows[i].Email == email && f.rows[i].UsedAt == nil {
			cp := *f.rows[i]
			return &cp, nil
		}
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeRegOTPStore) CountRegistrationOTPsSince(_ context.Context, email string, since time.Time) (int64, error) {
	var n int64
	for _, r := range f.rows {
		if r.Email == email && !r.CreatedAt.Before(since) {
			n++
		}
	}
	return n, nil
}

func (f *fakeRegOTPStore) IncrementRegistrationOTPAttempts(_ context.Context, id string) error {
	for _, r := range f.rows {
		if r.ID == id {
			r.Attempts++
		}
	}
	return nil
}

func (f *fakeRegOTPStore) MarkRegistrationOTPVerified(_ context.Context, id string, verifiedAt time.Time, signupTokenHash string, signupExpiresAt time.Time) error {
	for _, r := range f.rows {
		if r.ID == id && r.UsedAt == nil {
			t := verifiedAt
			e := signupExpiresAt
			r.VerifiedAt = &t
			r.SignupTokenHash = signupTokenHash
			r.SignupExpiresAt = &e
		}
	}
	return nil
}

func (f *fakeRegOTPStore) ConsumeRegistrationSignupToken(_ context.Context, email, signupTokenHash string, now time.Time) (bool, error) {
	for _, r := range f.rows {
		if r.Email == email && r.SignupTokenHash == signupTokenHash && r.VerifiedAt != nil && r.UsedAt == nil && r.SignupExpiresAt != nil && r.SignupExpiresAt.After(now) {
			t := now
			r.UsedAt = &t
			return true, nil
		}
	}
	return false, nil
}

func (f *fakeRegOTPStore) EnqueueWithToken(_ context.Context, _ *model.EmailOutbox, rawToken string) error {
	f.lastRawOTP = rawToken
	return nil
}

func TestRegistrationOTPFlowAndPasswordPolicy(t *testing.T) {
	ctx := context.Background()
	users := newFakeUserRepo()
	audit := &fakeAuditRepo{}
	otpStore := &fakeRegOTPStore{}

	// Seed akun lama dengan password lemah tanpa huruf besar/simbol untuk memastikan login tetap aman.
	legacyHash, err := utils.HashPassword("passwordlama123")
	if err != nil {
		t.Fatalf("hash legacy: %v", err)
	}
	legacyUser := &model.User{
		Name:         "Pengguna Lama",
		Username:     "penggunalama",
		Email:        "lama@example.com",
		PasswordHash: legacyHash,
		Role:         "user",
		Tier:         "free",
		Status:       "active",
	}
	legacyUser.ID = "legacy-1"
	_ = users.Create(ctx, legacyUser)

	otpSvc := NewRegistrationOTPService(otpStore, users)
	authSvc := WithRegistrationOTP(NewAuthService(users, audit, fakeTokenIssuer{}), otpSvc)

	// 1. Akun lama tetap bisa login walau password tidak memenuhi syarat baru.
	if _, err := authSvc.Login(ctx, dto.LoginRequest{
		Identifier: "lama@example.com",
		Password:   "passwordlama123",
	}); err != nil {
		t.Fatalf("login akun lama seharusnya tetap berhasil: %v", err)
	}

	// 2. Request OTP email baru.
	reqRes, err := otpSvc.RequestOTP(ctx, "baru@example.com")
	if err != nil {
		t.Fatalf("request OTP gagal: %v", err)
	}
	if reqRes.ResendAfterSecond != 60 || len(otpStore.lastRawOTP) != 6 {
		t.Fatalf("hasil OTP tidak sesuai: res=%+v raw=%q", reqRes, otpStore.lastRawOTP)
	}

	// 3. Salah OTP ditolak dan menambah percobaan.
	if _, err := otpSvc.VerifyOTP(ctx, "baru@example.com", "000000"); err == nil {
		t.Fatal("OTP salah seharusnya ditolak")
	}

	// 4. Verifikasi OTP benar menghasilkan signup_token.
	verifyRes, err := otpSvc.VerifyOTP(ctx, "baru@example.com", otpStore.lastRawOTP)
	if err != nil || verifyRes.SignupToken == "" {
		t.Fatalf("verify OTP benar gagal: res=%+v err=%v", verifyRes, err)
	}

	// 5. Password tanpa huruf besar/angka/simbol ditolak, dan signup_token tidak hangus.
	if _, err := authSvc.Register(ctx, dto.RegisterRequest{
		Username:    "userbaru",
		Email:       "baru@example.com",
		Password:    "hanyaHurufBesar",
		SignupToken: verifyRes.SignupToken,
		AcceptTerms: true,
	}); err == nil || !strings.Contains(err.Error(), "angka") || !strings.Contains(err.Error(), "simbol") {
		t.Fatalf("password lemah harus ditolak dengan detail kekurangan, got: %v", err)
	}

	// 6. Username bentrok ditolak tanpa menghanguskan signup_token.
	if _, err := authSvc.Register(ctx, dto.RegisterRequest{
		Username:    "penggunalama",
		Email:       "baru@example.com",
		Password:    "Kuat123!",
		SignupToken: verifyRes.SignupToken,
		AcceptTerms: true,
	}); !errors.Is(err, apperror.ErrAlreadyExists) {
		t.Fatalf("username bentrok harus ditolak AlreadyExists, got: %v", err)
	}

	// 7. Pendaftaran valid tanpa Name sukses, EmailVerifiedAt otomatis terisi, Name fallback ke username.
	created, err := authSvc.Register(ctx, dto.RegisterRequest{
		Username:    "ryan_baru",
		Email:       "baru@example.com",
		Password:    "Kuat123!",
		SignupToken: verifyRes.SignupToken,
		AcceptTerms: true,
	})
	if err != nil {
		t.Fatalf("register valid gagal: %v", err)
	}
	if created.Username != "ryan_baru" || created.Name != "ryan_baru" {
		t.Fatalf("username/name tidak sesuai: %+v", created)
	}
	if created.EmailVerifiedAt == nil {
		t.Fatal("akun hasil OTP harus langsung berstatus email terverifikasi")
	}

	// 8. Signup token sekali pakai tidak bisa dipakai ulang.
	if err := otpSvc.ConsumeSignupToken(ctx, "baru@example.com", verifyRes.SignupToken); err == nil {
		t.Fatal("signup token bekas harus ditolak")
	}
}
