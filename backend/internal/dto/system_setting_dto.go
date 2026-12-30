package dto

import "time"

// SystemSettingRequest adalah permintaan ubah atau kembalikan satu flag.
// `confirm` wajib berisi nama flag persis, agar perubahan berisiko tidak
// terjadi karena salah klik (plans/11 I4).
type SystemSettingRequest struct {
	Value   string `json:"value"`
	Reason  string `json:"reason" binding:"required,min=10,max=500"`
	Confirm string `json:"confirm" binding:"required,max=60"`
}

// ILA3BetaUserDTO adalah ringkasan pengguna yang mendapat akses beta ILA 3.0.
type ILA3BetaUserDTO struct {
	UserID  string `json:"user_id"`
	Name    string `json:"name"`
	Email   string `json:"email"`
	Tier    string `json:"tier"`
	Role    string `json:"role"`
	Allowed bool   `json:"allowed"`
}

// SetILA3BetaUserRequest menambah atau mencabut akses beta ILA 3.0 berdasarkan email.
type SetILA3BetaUserRequest struct {
	Email   string `json:"email" binding:"required,email,max=191"`
	Allowed bool   `json:"allowed"`
}

// SystemOverview merangkum kondisi platform untuk halaman admin.
type SystemOverview struct {
	Mode           MaintenanceState `json:"mode"`
	Settings       []SettingRow     `json:"settings"`
	Engines        []EngineOverview `json:"engines"`
	Runner         RunnerOverview   `json:"runner"`
	BrokerHealth   BrokerHealth     `json:"broker_health"`
	Announcements  int              `json:"announcements"`
	LastEngineSeen *time.Time       `json:"last_engine_seen,omitempty"`
	ServerTime     time.Time        `json:"server_time"`
	ServerTimePair TimePair         `json:"server_time_pair"`
}

// SettingRow adalah satu flag pada tabel pengaturan.
type SettingRow struct {
	Key       string     `json:"key"`
	Label     string     `json:"label"`
	Help      string     `json:"help"`
	Kind      string     `json:"kind"`
	Value     string     `json:"value"`
	Source    string     `json:"source"`
	Danger    bool       `json:"danger"`
	Min       int        `json:"min,omitempty"`
	Max       int        `json:"max,omitempty"`
	Reason    string     `json:"reason,omitempty"`
	UpdatedBy string     `json:"updated_by,omitempty"`
	UpdatedAt *time.Time `json:"updated_at,omitempty"`
}

// EngineOverview adalah ringkasan satu engine.
type EngineOverview struct {
	Strategy      string     `json:"strategy"`
	Connected     bool       `json:"connected"`
	EngineVersion string     `json:"engine_version,omitempty"`
	MarketState   string     `json:"market_state,omitempty"`
	LastSeenAt    *time.Time `json:"last_seen_at,omitempty"`
	LastError     string     `json:"last_error,omitempty"`
	Stale         bool       `json:"stale"`
}

// RunnerOverview merangkum laporan terakhir Runner.
type RunnerOverview struct {
	Connected bool       `json:"connected"`
	Version   string     `json:"version,omitempty"`
	LastSeen  *time.Time `json:"last_seen,omitempty"`
	Stale     bool       `json:"stale"`
}

// BrokerHealth merangkum akun broker yang sedang bermasalah.
type BrokerHealth struct {
	Total      int `json:"total"`
	Connected  int `json:"connected"`
	ErrorCount int `json:"error_count"`
	Frozen     int `json:"frozen"`
}

// MaintenanceState adalah mode platform yang berlaku.
type MaintenanceState struct {
	Mode        string     `json:"mode"`
	Label       string     `json:"label"`
	Reason      string     `json:"reason"`
	ExpectedEnd *time.Time `json:"expected_end,omitempty"`
	ChangedAt   time.Time  `json:"changed_at"`
	ChangedBy   string     `json:"changed_by,omitempty"`
}

// MaintenanceRequest adalah permintaan ubah mode platform.
// Konfirmasi untuk mode selain normal wajib mengetik "MAINTENANCE".
type MaintenanceRequest struct {
	Mode        string `json:"mode" binding:"required,oneof=normal read-only maintenance"`
	Reason      string `json:"reason" binding:"required,min=10,max=255"`
	ExpectedEnd string `json:"expected_end,omitempty"`
	Confirm     string `json:"confirm,omitempty"`
}

// MarketWindow adalah jadwal pasar dalam dua zona waktu yang ditampilkan
// berdampingan, sehingga pengguna tidak perlu menghitung sendiri.
type MarketWindow struct {
	Open       bool      `json:"open"`
	Label      string    `json:"label"`
	NextChange time.Time `json:"next_change"`
	NextLabel  string    `json:"next_label"`
	// NextChangePair menyajikan waktu perubahan jadwal dalam WIB dan NY.
	NextChangePair TimePair `json:"next_change_pair"`
}

// SocialLinks menyimpan tautan komunitas publik yang dikelola dari dashboard admin.
type SocialLinks struct {
	Discord  string `json:"discord"`
	X        string `json:"x"`
	Telegram string `json:"telegram"`
}

// PublicStatus adalah status publik untuk ditampilkan di halaman masuk dan
// dashboard pelanggan. Tidak memuat detail internal apa pun.
type PublicStatus struct {
	Mode        string     `json:"mode"`
	Message     string     `json:"message"`
	ExpectedEnd *time.Time `json:"expected_end,omitempty"`
	ServerTime  time.Time  `json:"server_time"`
	TimePair    TimePair   `json:"time_pair"`
	// Market menjelaskan jadwal buka/tutup; dihitung dari aturan sesi NY.
	Market MarketWindow `json:"market"`
	// InviteOnly menandai platform sedang tertutup untuk pendaftar mandiri.
	// Frontend memakainya untuk menyembunyikan pendaftaran, uji coba, dan
	// pembayaran tanpa menebak-nebak.
	InviteOnly bool `json:"invite_only"`
	// AccessMode adalah mode akses 3-state efektif: "invite_only", "pre_register", atau "open".
	AccessMode string `json:"access_mode"`
	// LaunchAt adalah jadwal peluncuran resmi bila tersedia (dipakai countdown pre-register).
	LaunchAt *TimePair `json:"launch_at,omitempty"`
	// PreRegisterPromo adalah ringkasan promo kupon pra-peluncuran (slot tersisa & paket valid).
	PreRegisterPromo *PreRegisterPromoSummary `json:"pre_register_promo,omitempty"`
	// BillingHideUntilDaysLeft menandai ambang hari penyembunyian sementara UI & checkout berbayar
	// selama masa promo awal (0 = tampil normal).
	BillingHideUntilDaysLeft int `json:"billing_hide_until_days_left"`
	// LaunchPromo adalah ringkasan promo kupon fase Open wajib Discord (aktif bila mode open & kupon valid).
	LaunchPromo *PreRegisterPromoSummary `json:"launch_promo,omitempty"`
	// SocialLinks berisi tautan komunitas publik (Discord, X, Telegram).
	SocialLinks SocialLinks `json:"social_links"`
	// TurnstileSiteKey dipakai frontend untuk merender widget Cloudflare Turnstile.
	TurnstileSiteKey string `json:"turnstile_site_key,omitempty"`
}

// PreRegisterPromoSummary merangkum kuota & paket kupon pra-peluncuran untuk publik.
type PreRegisterPromoSummary struct {
	Code               string    `json:"code"`
	Badge              string    `json:"badge,omitempty"`
	Description        string    `json:"description,omitempty"`
	AllowedPlans       []string  `json:"allowed_plans"`
	MaxRedemptions     int       `json:"max_redemptions"`
	RemainingQuota     int       `json:"remaining_quota"`
	ActivationStartsAt *TimePair `json:"activation_starts_at,omitempty"`
	ActivationEndsAt   *TimePair `json:"activation_ends_at,omitempty"`
}
