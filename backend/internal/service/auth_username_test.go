package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/pkg/apperror"
)

// Username disimpan huruf kecil supaya satu identitas tidak bisa didaftarkan
// dua kali dengan beda kapitalisasi.
func TestRegisterMenyimpanUsernameHurufKecil(t *testing.T) {
	svc, _, _ := newTestAuth()

	got, err := svc.Register(context.Background(), dto.RegisterRequest{
		Name:     "Budi Santoso",
		Username: "  @BudiS  ",
		Email:    "Budi@Example.com",
		Phone:    "+62 812-3456-7890",
		Password: "rahasia-panjang-123",
	})
	if err != nil {
		t.Fatalf("registrasi gagal: %v", err)
	}
	if got.Username != "budis" {
		t.Errorf("username ingin budis, dapat %q", got.Username)
	}
	if got.Phone != "+6281234567890" {
		t.Errorf("phone ingin +6281234567890, dapat %q", got.Phone)
	}
	if got.Email != "budi@example.com" {
		t.Errorf("email ingin huruf kecil, dapat %q", got.Email)
	}
}

// Dua akun berbeda tidak boleh memakai username yang sama.
func TestRegisterUsernameGandaDitolak(t *testing.T) {
	svc, _, _ := newTestAuth()
	ctx := context.Background()

	_, err := svc.Register(ctx, dto.RegisterRequest{
		Name: "Budi", Username: "budi", Email: "budi@example.com", Password: "rahasia-panjang-123",
	})
	if err != nil {
		t.Fatalf("registrasi pertama gagal: %v", err)
	}

	_, err = svc.Register(ctx, dto.RegisterRequest{
		Name: "Budi Lain", Username: "BUDI", Email: "lain@example.com", Password: "rahasia-panjang-123",
	})
	if err != apperror.ErrAlreadyExists {
		t.Errorf("username sama harus ErrAlreadyExists, dapat %v", err)
	}
}

// Username dengan spasi atau simbol membingungkan saat masuk, jadi ditolak.
func TestRegisterUsernameTidakSahDitolak(t *testing.T) {
	for _, username := range []string{"bu di", "budi!", "a", "budi/santoso"} {
		svc, _, _ := newTestAuth()
		_, err := svc.Register(context.Background(), dto.RegisterRequest{
			Name: "Budi", Username: username, Email: "budi@example.com", Password: "rahasia-panjang-123",
		})
		if err != apperror.ErrBadRequest {
			t.Errorf("username %q ingin ErrBadRequest, dapat %v", username, err)
		}
	}
}

// Tanpa username pun akun tetap sah: klien lama belum mengirim kolom itu.
func TestRegisterTanpaUsernameTetapBerhasil(t *testing.T) {
	svc, _, _ := newTestAuth()

	got, err := svc.Register(context.Background(), dto.RegisterRequest{
		Name: "Budi", Email: "budi@example.com", Password: "rahasia-panjang-123",
	})
	if err != nil {
		t.Fatalf("registrasi tanpa username gagal: %v", err)
	}
	if got.Username != "" {
		t.Errorf("username ingin kosong, dapat %q", got.Username)
	}
}

// Satu kolom masuk harus menerima email maupun username.
func TestLoginMenerimaEmailDanUsername(t *testing.T) {
	svc, _, _ := newTestAuth()
	ctx := context.Background()

	_, err := svc.Register(ctx, dto.RegisterRequest{
		Name: "Budi", Username: "budi", Email: "budi@example.com", Password: "rahasia-panjang-123",
	})
	if err != nil {
		t.Fatalf("registrasi gagal: %v", err)
	}

	for _, identifier := range []string{"budi@example.com", "budi", "BUDI"} {
		got, err := svc.Login(ctx, dto.LoginRequest{Identifier: identifier, Password: "rahasia-panjang-123"})
		if err != nil {
			t.Errorf("login dengan %q gagal: %v", identifier, err)
			continue
		}
		if got.Token == "" {
			t.Errorf("login dengan %q tidak menerbitkan token", identifier)
		}
	}
}

// Username yang tidak terdaftar harus tampak sama seperti password salah.
func TestLoginUsernameTidakAdaTidakMembocorkan(t *testing.T) {
	svc, _, _ := newTestAuth()

	_, err := svc.Login(context.Background(), dto.LoginRequest{Identifier: "siapa-yang-tahu", Password: "apa-saja"})
	if err != apperror.ErrUnauthorized {
		t.Errorf("username tak dikenal harus ErrUnauthorized, dapat %v", err)
	}
}

func TestUpdateProfileUsernameCooldownDanUnik(t *testing.T) {
	svc, _, _ := newTestAuth()
	ctx := context.Background()

	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	svc.(*authService).now = func() time.Time { return now }

	u1, err := svc.Register(ctx, dto.RegisterRequest{
		Name: "Farhan", Username: "farhan", Email: "farhan@example.com", Password: "rahasia-panjang-123",
	})
	if err != nil {
		t.Fatalf("register u1: %v", err)
	}
	_, err = svc.Register(ctx, dto.RegisterRequest{
		Name: "Budi", Username: "budi", Email: "budi@example.com", Password: "rahasia-panjang-123",
	})
	if err != nil {
		t.Fatalf("register u2: %v", err)
	}

	// Username sama: no-op, tidak memicu cooldown.
	same, err := svc.UpdateProfile(ctx, u1.ID, dto.UpdateProfileRequest{Username: "@FARHAN"})
	if err != nil {
		t.Fatalf("update same username should succeed: %v", err)
	}
	if same.UsernameUpdatedAt != nil {
		t.Fatalf("no-op tidak boleh mengisi username_updated_at")
	}

	// Username sudah dipakai orang lain: ditolak.
	if _, err := svc.UpdateProfile(ctx, u1.ID, dto.UpdateProfileRequest{Username: "budi"}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("username duplikat ingin ErrBadRequest, dapat %v", err)
	}

	// Ubah pertama kali: berhasil dan mencatat username_updated_at.
	updated, err := svc.UpdateProfile(ctx, u1.ID, dto.UpdateProfileRequest{Username: "@Farhan_Pro"})
	if err != nil {
		t.Fatalf("update pertama gagal: %v", err)
	}
	if updated.Username != "farhan_pro" {
		t.Fatalf("username ingin farhan_pro, dapat %q", updated.Username)
	}
	if updated.UsernameUpdatedAt == nil {
		t.Fatalf("username_updated_at harus terisi")
	}

	// Hari ke-29: masih cooldown 30 hari, wajib ditolak.
	now = now.Add(29 * 24 * time.Hour)
	if _, err := svc.UpdateProfile(ctx, u1.ID, dto.UpdateProfileRequest{Username: "farhan_baru"}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("ganti username saat cooldown ingin ErrBadRequest, dapat %v", err)
	}

	// Hari ke-30: boleh diubah lagi.
	now = now.Add(24 * time.Hour)
	again, err := svc.UpdateProfile(ctx, u1.ID, dto.UpdateProfileRequest{Username: "farhan_baru"})
	if err != nil {
		t.Fatalf("update setelah 30 hari gagal: %v", err)
	}
	if again.Username != "farhan_baru" {
		t.Fatalf("username ingin farhan_baru, dapat %q", again.Username)
	}
}
