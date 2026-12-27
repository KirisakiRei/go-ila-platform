package dto

// RegisterRequest adalah payload pendaftaran akun.
//
// Name dan Phone bersifat opsional. Pada alur pendaftaran 2 langkah baru,
// pengguna memverifikasi email lewat OTP terlebih dahulu lalu mengirimkan
// SignupToken bersama Username dan Password.
type RegisterRequest struct {
	Name        string `json:"name" binding:"omitempty,max=100"`
	Username    string `json:"username" binding:"omitempty,min=3,max=32"`
	Email       string `json:"email" binding:"required,email,max=150"`
	Phone       string `json:"phone" binding:"omitempty,max=24"`
	Password    string `json:"password" binding:"required,min=8,max=72"`
	SignupToken string `json:"signup_token,omitempty"`
	// AcceptTerms menandai centang Syarat & Ketentuan + Kebijakan Privasi.
	// Registrasi tanpa centang ditolak (plans/09 §3).
	AcceptTerms bool `json:"accept_terms"`
	// InviteCode diisi dari tautan undangan. Wajib bila platform sedang
	// invite only; diabaikan pada pendaftaran mandiri biasa.
	InviteCode string `json:"invite_code,omitempty"`
	// TurnstileToken adalah token verifikasi Cloudflare Turnstile dari frontend.
	TurnstileToken string `json:"turnstile_token,omitempty"`
}

// RegisterOTPRequest meminta pengiriman kode OTP 6 digit ke alamat email calon pengguna.
type RegisterOTPRequest struct {
	Email          string `json:"email" binding:"required,email,max=150"`
	InviteCode     string `json:"invite_code,omitempty"`
	TurnstileToken string `json:"turnstile_token,omitempty"`
}

// RegisterOTPResponse mengembalikan jeda kirim ulang dan masa berlaku OTP.
type RegisterOTPResponse struct {
	Email             string `json:"email"`
	ResendAfterSecond int    `json:"resend_after_seconds"`
	ExpiresInSeconds  int    `json:"expires_in_seconds"`
}

// RegisterOTPVerifyRequest memverifikasi 6 digit OTP untuk membuka langkah buat akun.
type RegisterOTPVerifyRequest struct {
	Email string `json:"email" binding:"required,email,max=150"`
	Code  string `json:"code" binding:"required,min=6,max=10"`
}

// RegisterOTPVerifyResponse membawa token pendaftaran sekali pakai yang valid 15 menit.
type RegisterOTPVerifyResponse struct {
	Email       string `json:"email"`
	SignupToken string `json:"signup_token"`
	ExpiresAt   string `json:"expires_at"`
}

// LoginRequest menerima email ATAU username pada kolom yang sama.
//
// Satu kolom dipakai supaya pengguna tidak perlu memilih jenis identitas,
// dan pesan galatnya tetap seragam sehingga tidak membocorkan akun mana
// yang terdaftar.
type LoginRequest struct {
	Identifier string `json:"identifier" binding:"required,min=3,max=150"`
	Password   string `json:"password" binding:"required"`
	RememberMe bool   `json:"remember_me"`
}

// ChangePasswordRequest meminta verifikasi password lama sebelum berganti.
// Ganti password mencabut seluruh sesi lain (plans/23 §6).
type ChangePasswordRequest struct {
	CurrentPassword string `json:"current_password" binding:"required"`
	NewPassword     string `json:"new_password" binding:"required,min=10,max=72"`
}

// UpdateProfileRequest memperbarui nama pengguna akun (cooldown 30 hari).
type UpdateProfileRequest struct {
	Username string `json:"username" binding:"required,min=3,max=40"`
}

// PromoPairRestrictionResponse menjelaskan pembatasan watchlist sementara yang
// berlaku dari kupon promo hingga masa promo berakhir atau user berlangganan berbayar.
type PromoPairRestrictionResponse struct {
	CouponCode   string   `json:"coupon_code"`
	AllowedPairs []string `json:"allowed_pairs"`
	LockedUntil  *string  `json:"locked_until,omitempty"`
}

// UserResponse adalah representasi akun yang aman dikirim ke klien.
type UserResponse struct {
	ID                   string                        `json:"id"`
	Name                 string                        `json:"name"`
	Username             string                        `json:"username"`
	UsernameUpdatedAt    *string                       `json:"username_updated_at,omitempty"`
	Email                string                        `json:"email"`
	Phone                string                        `json:"phone"`
	Role                 string                        `json:"role"`
	Tier                 string                        `json:"tier"`
	TierExpiresAt        *string                       `json:"tier_expires_at,omitempty"`
	MaxSymbols           int                           `json:"max_symbols,omitempty"`
	PromoPairRestriction *PromoPairRestrictionResponse `json:"promo_pair_restriction,omitempty"`
	RegistrationSource   string                        `json:"registration_source,omitempty"`
	CanGenerateInvites   bool                          `json:"can_generate_invites"`
	// IdleWarning memutuskan apakah modal "masih di sini?" ditampilkan.
	// Batas diam di server tidak terpengaruh nilai ini (plans/23 §5).
	IdleWarning     bool    `json:"idle_warning"`
	EmailVerifiedAt *string `json:"email_verified_at,omitempty"`
	CreatedAt       string  `json:"created_at"`
}

// LoginResponse membawa data akun; token sesi dikirim lewat cookie HttpOnly
// dan sengaja tidak pernah masuk badan balasan.
type LoginResponse struct {
	// Step bernilai "complete" (sesi terbit) atau "two_factor_required".
	Step        string       `json:"step,omitempty"`
	ChallengeID string       `json:"challenge_id,omitempty"`
	ExpiresIn   int          `json:"expires_in_seconds,omitempty"`
	Token       string       `json:"token,omitempty"`
	ExpiresAt   string       `json:"expires_at"`
	User        UserResponse `json:"user"`
	// SessionID menunjuk baris sesi yang baru dibuat.
	SessionID string `json:"session_id,omitempty"`
}

// SessionResponse adalah satu perangkat yang sedang masuk.
type SessionResponse struct {
	ID          string   `json:"id"`
	DeviceLabel string   `json:"device_label"`
	UserAgent   string   `json:"user_agent"`
	LastSeenAt  string   `json:"last_seen_at"`
	LastSeen    TimePair `json:"last_seen_pair"`
	CreatedAt   string   `json:"created_at"`
	Created     TimePair `json:"created_pair"`
	ExpiresAt   string   `json:"expires_at"`
	Expires     TimePair `json:"expires_pair"`
	// Current menandai sesi yang sedang dipakai perangkat ini.
	Current bool `json:"current"`
}
