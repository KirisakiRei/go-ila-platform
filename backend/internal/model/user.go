package model

import "time"

// Sumber pendaftaran akun agar pendaftar pra-peluncuran tetap terisolasi di Lobby
// meski admin mengembalikan ACCESS_MODE ke invite_only.
const (
	RegistrationSourcePublic      = "public"
	RegistrationSourceInvite      = "invite"
	RegistrationSourcePreRegister = "pre_register"
)

// User adalah akun pengguna platform.
// Tier dan status trial menentukan apa yang boleh dilakukan Runner atas namanya.
type User struct {
	Base
	Name string `gorm:"type:varchar(100);not null" json:"name"`
	// Username dipakai untuk masuk sebagai alternatif email. Disimpan huruf
	// kecil agar `Budi` dan `budi` tidak menjadi dua akun berbeda.
	Username          string     `gorm:"type:varchar(32);uniqueIndex" json:"username"`
	UsernameUpdatedAt *time.Time `json:"username_updated_at,omitempty"`
	// Phone belum diverifikasi; hanya dipakai admin untuk menghubungi akun.
	Phone        string `gorm:"type:varchar(24)" json:"phone"`
	Email        string `gorm:"type:varchar(150);uniqueIndex;not null" json:"email"`
	PasswordHash string `gorm:"type:varchar(255);not null" json:"-"`
	Role         string `gorm:"type:varchar(20);not null;default:user" json:"role"`
	// RoleID menunjuk role RBAC. Kosong berarti akun tanpa kewenangan admin.
	RoleID *string `gorm:"type:varchar(36);index" json:"role_id,omitempty"`
	Tier   string  `gorm:"type:varchar(20);not null;default:free" json:"tier"`

	TierStartedAt *time.Time `json:"tier_started_at"`
	TierExpiresAt *time.Time `json:"tier_expires_at"`
	GraceUntil    *time.Time `json:"grace_until"`
	SuspendedAt   *time.Time `json:"suspended_at"`

	TrialUsed      bool       `gorm:"not null;default:false" json:"trial_used"`
	TrialStartedAt *time.Time `json:"trial_started_at"`
	TrialExpiresAt *time.Time `json:"trial_expires_at"`

	// Anti-abuse trial: disimpan sebagai hash, bukan plaintext (plans/14 §5.5.5).
	DeviceFingerprintHash string `gorm:"type:varchar(64);index" json:"-"`
	SignupIPHash          string `gorm:"type:varchar(64)" json:"-"`

	// Flags menyimpan fitur tambahan per user, mis. akses uji strategi.
	Flags string `gorm:"type:varchar(255)" json:"-"`

	TelegramChatID   *string    `gorm:"type:varchar(64);index" json:"telegram_chat_id"`
	TelegramLinkedAt *time.Time `json:"telegram_linked_at"`

	NotifyEnabled bool `gorm:"not null;default:true" json:"notify_enabled"`
	// DefaultMaxWinStop menyimpan preferensi global batas win-stop yang diwarisi
	// akun broker baru saat user menerapkan setelan global (nil = bawaan 1).
	DefaultMaxWinStop  *int       `json:"default_max_win_stop,omitempty"`
	LastLoginAt        *time.Time `json:"last_login_at"`
	Status             string     `gorm:"type:varchar(20);not null;default:active" json:"status"`
	RegistrationSource string     `gorm:"type:varchar(24);not null;default:public" json:"registration_source"`

	// BannedAt dan BanReason dicatat saat akun diblokir. Alasan ditampilkan
	// ke pengguna, jadi ditulis dengan bahasa yang pantas dibaca (plans/07 §4.3).
	BannedAt    *time.Time `json:"banned_at"`
	BanReason   string     `gorm:"type:varchar(255)" json:"ban_reason"`
	BanCategory string     `gorm:"type:varchar(40)" json:"ban_category"`

	// InternalNote hanya untuk staf; tidak pernah dikirim dalam respons user.
	InternalNote string `gorm:"type:text" json:"-"`

	// DeletedAtUser menandai akun yang dihapus lewat anonimisasi. Barisnya
	// tetap ada karena invoice wajib disimpan untuk keperluan pajak.
	DeletedAtUser *time.Time `json:"deleted_at_user"`

	// RunnerDirtyAt dicatat setiap tier, status, atau kredensial berubah.
	// Runner membaca ulang user di setiap sinyal, tetapi kolom ini tetap
	// berguna untuk menelusuri kapan konfigurasi terakhir kali berubah.
	RunnerDirtyAt *time.Time `gorm:"index" json:"-"`

	// SessionVersion dinaikkan saat sesi harus dicabut seketika: ganti password,
	// ban, ubah role, atau 2FA berubah. Token yang membawa nilai lama ditolak.
	SessionVersion int `gorm:"not null;default:1" json:"-"`

	// IdleWarning menentukan apakah modal peringatan "masih di sini?" muncul.
	// Batas diam di server tidak ikut berubah (plans/23 §5).
	IdleWarning bool `gorm:"not null;default:true" json:"idle_warning"`

	// EmailVerifiedAt kosong berarti alamat belum terbukti milik pengguna.
	// Login tetap boleh; yang dikunci trial, broker, dan checkout (plans/17 §2.5).
	EmailVerifiedAt *time.Time `json:"email_verified_at"`

	// Identitas Discord tertaut via OAuth2 untuk syarat klaim voucher promo.
	DiscordUserID   *string    `gorm:"type:varchar(32);uniqueIndex" json:"discord_user_id,omitempty"`
	DiscordUsername string     `gorm:"type:varchar(80);not null;default:''" json:"discord_username,omitempty"`
	DiscordLinkedAt *time.Time `json:"discord_linked_at,omitempty"`

	// OnboardingStep mencatat langkah terakhir yang selesai, sehingga alur
	// bisa dilanjutkan setelah keluar-tengah-jalan (plans/17 §5).
	OnboardingStep int  `gorm:"not null;default:0" json:"onboarding_step"`
	OnboardingDone bool `gorm:"not null;default:false" json:"onboarding_done"`

	// IsProtected menandai akun pengelola utama yang tidak boleh dihapus,
	// dicabut role-nya, atau diblokir. Tujuannya menjaga agar selalu ada satu
	// pintu masuk yang tidak bisa ditutup oleh siapa pun — termasuk oleh
	// pemegang role superadmin lain.
	//
	// Hanya akun superadmin tertua yang ditandai, dan penandanya dipasang
	// sekali oleh migrasi (lihat ProtectPrimarySuperadmin).
	IsProtected bool `gorm:"not null;default:false;index" json:"is_protected"`

	// CanGenerateInvites memberi izin khusus agar akun pengguna tertentu dapat
	// membuat dan mencabut tautan undangan sendiri dari dashboard pengguna.
	CanGenerateInvites bool `gorm:"not null;default:false" json:"can_generate_invites"`

	// ManagedVPSSlotOverride memberi kuota slot Managed VPS MT5 khusus per pengguna
	// (tahap beta / whitelist admin) sementara fitur masih disembunyikan dari publik.
	ManagedVPSSlotOverride int `gorm:"not null;default:0" json:"managed_vps_slot_override"`

	// ILA3BetaAllowed memberi izin akses strategi ILA 3.0 khusus per pengguna
	// (whitelist admin) sementara flag ILA3_UNDER_DEVELOPMENT masih aktif.
	ILA3BetaAllowed bool `gorm:"not null;default:false" json:"ila3_beta_allowed"`
}

// TableName menetapkan nama tabel tanpa bentuk jamak.
func (User) TableName() string {
	return "user"
}
