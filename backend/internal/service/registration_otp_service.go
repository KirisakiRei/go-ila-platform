package service

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"
	"unicode"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/emailguard"
)

const (
	registrationOTPTTL            = 10 * time.Minute
	registrationSignupTokenTTL    = 15 * time.Minute
	registrationOTPResendCooldown = 60 * time.Second
	registrationOTPMaxAttempts    = 5
	registrationOTPHourlyLimit    = 5
	templateRegisterOTP           = "register_otp"
)

// RegistrationOTPStore menyediakan persistensi OTP pendaftaran dan antrean email.
type RegistrationOTPStore interface {
	CreateRegistrationOTP(ctx context.Context, row *model.RegistrationOTP) error
	FindLatestRegistrationOTP(ctx context.Context, email string) (*model.RegistrationOTP, error)
	CountRegistrationOTPsSince(ctx context.Context, email string, since time.Time) (int64, error)
	IncrementRegistrationOTPAttempts(ctx context.Context, id string) error
	MarkRegistrationOTPVerified(ctx context.Context, id string, verifiedAt time.Time, signupTokenHash string, signupExpiresAt time.Time) error
	ConsumeRegistrationSignupToken(ctx context.Context, email, signupTokenHash string, now time.Time) (bool, error)
	EnqueueWithToken(ctx context.Context, row *model.EmailOutbox, rawToken string) error
}

// RegistrationOTPUserLookup memeriksa apakah email sudah terdaftar.
type RegistrationOTPUserLookup interface {
	FindByEmail(ctx context.Context, email string) (*model.User, error)
}

// RegistrationOTPService menangani permintaan, verifikasi, dan konsumsi OTP registrasi.
type RegistrationOTPService interface {
	RequestOTP(ctx context.Context, rawEmail string) (*dto.RegisterOTPResponse, error)
	VerifyOTP(ctx context.Context, rawEmail, rawCode string) (*dto.RegisterOTPVerifyResponse, error)
	ConsumeSignupToken(ctx context.Context, rawEmail, rawSignupToken string) error
}

type registrationOTPService struct {
	store RegistrationOTPStore
	users RegistrationOTPUserLookup
	now   func() time.Time
}

// NewRegistrationOTPService merangkai layanan OTP pendaftaran 2 langkah.
func NewRegistrationOTPService(store RegistrationOTPStore, users RegistrationOTPUserLookup) RegistrationOTPService {
	return &registrationOTPService{
		store: store,
		users: users,
		now:   func() time.Time { return time.Now().UTC() },
	}
}

func (s *registrationOTPService) RequestOTP(ctx context.Context, rawEmail string) (*dto.RegisterOTPResponse, error) {
	email := normalizeEmail(rawEmail)
	if email == "" || !strings.Contains(email, "@") {
		return nil, validation("format email tidak sah")
	}
	if emailguard.IsDisposable(email) {
		return nil, validation("gunakan alamat email pribadi yang aktif, bukan layanan email sementara")
	}

	if _, err := s.users.FindByEmail(ctx, email); err == nil {
		return nil, errors.Join(apperror.ErrAlreadyExists, errors.New("Email ini sudah terdaftar. Silakan masuk ke akun Anda."))
	} else if !errors.Is(err, apperror.ErrNotFound) {
		return nil, err
	}

	now := s.now()
	if latest, err := s.store.FindLatestRegistrationOTP(ctx, email); err == nil && latest != nil {
		elapsed := now.Sub(latest.CreatedAt)
		if elapsed < registrationOTPResendCooldown {
			waitSec := int((registrationOTPResendCooldown - elapsed).Seconds())
			if waitSec < 1 {
				waitSec = 1
			}
			return nil, errors.Join(
				apperror.ErrTooManyRequests,
				fmt.Errorf("Tunggu %d detik sebelum meminta kode OTP baru.", waitSec),
			)
		}
	} else if err != nil && !errors.Is(err, apperror.ErrNotFound) {
		return nil, err
	}

	hourlyCount, err := s.store.CountRegistrationOTPsSince(ctx, email, now.Add(-time.Hour))
	if err != nil {
		return nil, err
	}
	if hourlyCount >= registrationOTPHourlyLimit {
		return nil, errors.Join(
			apperror.ErrTooManyRequests,
			errors.New("Terlalu banyak permintaan kode OTP untuk email ini. Coba lagi nanti."),
		)
	}

	rawCode, err := generateSixDigitOTP()
	if err != nil {
		return nil, err
	}

	otpRow := &model.RegistrationOTP{
		Email:     email,
		CodeHash:  hashToken(rawCode),
		ExpiresAt: now.Add(registrationOTPTTL),
		CreatedAt: now,
	}
	if err := s.store.CreateRegistrationOTP(ctx, otpRow); err != nil {
		return nil, err
	}

	payload, _ := json.Marshal(map[string]string{
		"otp_id": otpRow.ID,
	})
	outbox := &model.EmailOutbox{
		ToEmail:     email,
		Template:    templateRegisterOTP,
		Payload:     string(payload),
		Status:      model.EmailPending,
		ScheduledAt: now,
		CreatedAt:   now,
	}
	if err := s.store.EnqueueWithToken(ctx, outbox, rawCode); err != nil {
		return nil, err
	}

	return &dto.RegisterOTPResponse{
		Email:             email,
		ResendAfterSecond: int(registrationOTPResendCooldown.Seconds()),
		ExpiresInSeconds:  int(registrationOTPTTL.Seconds()),
	}, nil
}

func (s *registrationOTPService) VerifyOTP(ctx context.Context, rawEmail, rawCode string) (*dto.RegisterOTPVerifyResponse, error) {
	email := normalizeEmail(rawEmail)
	code := strings.ReplaceAll(strings.TrimSpace(rawCode), " ", "")
	if len(code) != 6 || !isAllDigits(code) {
		return nil, validation("kode OTP harus terdiri dari 6 digit angka")
	}

	row, err := s.store.FindLatestRegistrationOTP(ctx, email)
	if err != nil {
		if errors.Is(err, apperror.ErrNotFound) {
			return nil, validation("kode OTP tidak valid atau sudah kedaluwarsa")
		}
		return nil, err
	}

	now := s.now()
	if now.After(row.ExpiresAt) {
		return nil, validation("kode OTP sudah kedaluwarsa; silakan minta kode baru")
	}
	if row.Attempts >= registrationOTPMaxAttempts {
		return nil, errors.Join(
			apperror.ErrTooManyRequests,
			errors.New("Terlalu banyak percobaan kode salah. Minta kode OTP baru."),
		)
	}

	candidateHash := hashToken(code)
	if subtle.ConstantTimeCompare([]byte(candidateHash), []byte(row.CodeHash)) != 1 {
		_ = s.store.IncrementRegistrationOTPAttempts(ctx, row.ID)
		return nil, validation("kode OTP salah; periksa kembali 6 digit di email Anda")
	}

	signupToken, signupHash, err := newToken()
	if err != nil {
		return nil, err
	}
	signupExpires := now.Add(registrationSignupTokenTTL)
	if err := s.store.MarkRegistrationOTPVerified(ctx, row.ID, now, signupHash, signupExpires); err != nil {
		return nil, err
	}

	return &dto.RegisterOTPVerifyResponse{
		Email:       email,
		SignupToken: signupToken,
		ExpiresAt:   signupExpires.Format(time.RFC3339),
	}, nil
}

func (s *registrationOTPService) ConsumeSignupToken(ctx context.Context, rawEmail, rawSignupToken string) error {
	email := normalizeEmail(rawEmail)
	token := strings.TrimSpace(rawSignupToken)
	if token == "" {
		return validation("verifikasi OTP email diperlukan sebelum membuat akun")
	}
	ok, err := s.store.ConsumeRegistrationSignupToken(ctx, email, hashToken(token), s.now())
	if err != nil {
		return err
	}
	if !ok {
		return validation("sesi verifikasi email sudah kedaluwarsa; ulangi verifikasi OTP")
	}
	return nil
}

// ValidateRegistrationPassword memastikan kata sandi pendaftaran baru memenuhi
// syarat panjang minimal 8 karakter, huruf besar, angka, dan simbol.
// Akun lama tidak terpengaruh karena fungsi ini tidak dipanggil saat login.
func ValidateRegistrationPassword(password string) error {
	if len(password) < 8 || len(password) > 72 {
		return validation("kata sandi harus 8 hingga 72 karakter")
	}
	var hasUpper, hasDigit, hasSymbol bool
	for _, r := range password {
		switch {
		case unicode.IsUpper(r):
			hasUpper = true
		case unicode.IsDigit(r):
			hasDigit = true
		case unicode.IsPunct(r) || unicode.IsSymbol(r):
			hasSymbol = true
		}
	}
	var missing []string
	if !hasUpper {
		missing = append(missing, "huruf besar")
	}
	if !hasDigit {
		missing = append(missing, "angka")
	}
	if !hasSymbol {
		missing = append(missing, "simbol")
	}
	if len(missing) > 0 {
		return validation("kata sandi perlu memuat " + strings.Join(missing, ", "))
	}
	return nil
}

func generateSixDigitOTP() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", fmt.Errorf("membuat kode otp: %w", err)
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func isAllDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}
