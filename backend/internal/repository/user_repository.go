package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"

	"ila/backend/internal/authstate"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

const sessionAppVersionCacheCap = 4096

type userRepository struct {
	db              *gorm.DB
	appVerMu        sync.Mutex
	appVerBySession map[string]string
}

// NewUserRepository membuat repository akun di atas koneksi GORM.
func NewUserRepository(db *gorm.DB) UserRepository {
	return &userRepository{
		db:              db,
		appVerBySession: make(map[string]string),
	}
}

func (r *userRepository) Create(ctx context.Context, user *model.User) error {
	if err := r.db.WithContext(ctx).Create(user).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			return apperror.ErrAlreadyExists
		}
		return fmt.Errorf("membuat user: %w", err)
	}
	return nil
}

func (r *userRepository) FindByID(ctx context.Context, id string) (*model.User, error) {
	return r.findOne(ctx, "id = ?", id)
}

func (r *userRepository) FindByEmail(ctx context.Context, email string) (*model.User, error) {
	return r.findOne(ctx, "email = ?", email)
}

// FindByUsername memakai kolom yang sudah diindeks unik sehingga tetap satu baris.
func (r *userRepository) FindByUsername(ctx context.Context, username string) (*model.User, error) {
	return r.findOne(ctx, "username = ?", username)
}

// FindByIdentifier menerima email atau username pada satu kolom masuk.
// Email dicocokkan lebih dulu karena kolomnya wajib, sehingga akun lama
// tanpa username tetap bisa masuk.
func (r *userRepository) FindByIdentifier(ctx context.Context, identifier string) (*model.User, error) {
	return r.findOne(ctx, "email = ? OR username = ?", identifier, identifier)
}

func (r *userRepository) FindByTelegramChatID(ctx context.Context, chatID string) (*model.User, error) {
	return r.findOne(ctx, "telegram_chat_id = ?", chatID)
}

func (r *userRepository) FindByDiscordID(ctx context.Context, discordID string) (*model.User, error) {
	return r.findOne(ctx, "discord_user_id = ?", discordID)
}

// ListDiscordLinked mengambil daftar akun aktif/nonaktif yang memiliki tautan Discord secara berpaginasi.
func (r *userRepository) ListDiscordLinked(ctx context.Context, limit, offset int) ([]model.User, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}
	var rows []model.User
	err := r.db.WithContext(ctx).
		Model(&model.User{}).
		Where("discord_user_id IS NOT NULL AND discord_user_id <> ''").
		Order("created_at ASC").
		Limit(limit).
		Offset(offset).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca daftar akun tertaut Discord: %w", err)
	}
	return rows, nil
}

// ListDiscordNewlyActivated mengambil akun tertaut Discord yang masa aktif tier-nya
// baru dimulai dalam rentang (since, until] untuk promosi otomatis Early Access ke tier penuh.
func (r *userRepository) ListDiscordNewlyActivated(ctx context.Context, since, until time.Time) ([]model.User, error) {
	var rows []model.User
	err := r.db.WithContext(ctx).
		Model(&model.User{}).
		Where("discord_user_id IS NOT NULL AND discord_user_id <> ''").
		Where("status = ?", model.UserStatusActive).
		Where("tier_started_at IS NOT NULL AND tier_started_at > ? AND tier_started_at <= ?", since, until).
		Order("tier_started_at ASC").
		Limit(500).
		Find(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca akun baru aktif untuk promosi role Discord: %w", err)
	}
	return rows, nil
}

func (r *userRepository) findOne(ctx context.Context, query string, args ...any) (*model.User, error) {
	var user model.User
	err := r.db.WithContext(ctx).Where(query, args...).First(&user).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca user: %w", err)
	}
	return &user, nil
}

// ListTrialsPaged membaca pengguna yang pernah atau sedang memakai uji coba
// dengan pagination SQL penuh (COUNT + LIMIT/OFFSET) serta pencarian opsional.
func (r *userRepository) ListTrialsPaged(ctx context.Context, status, q string, limit, offset int) ([]model.User, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}
	query := r.db.WithContext(ctx).Model(&model.User{}).Where("trial_used = ?", true)
	now := time.Now().UTC()
	switch status {
	case "active":
		query = query.Where("trial_expires_at > ?", now)
	case "ended":
		query = query.Where("trial_expires_at <= ?", now)
	}
	if q = strings.TrimSpace(q); q != "" {
		like := "%" + strings.ToLower(q) + "%"
		query = query.Where("LOWER(email) LIKE ? OR LOWER(name) LIKE ?", like, like)
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, fmt.Errorf("menghitung daftar uji coba: %w", err)
	}

	var rows []model.User
	if err := query.Order("trial_expires_at DESC").Limit(limit).Offset(offset).Find(&rows).Error; err != nil {
		return nil, 0, fmt.Errorf("membaca daftar uji coba: %w", err)
	}
	return rows, total, nil
}

// ListTrials membaca pengguna yang sedang atau pernah memakai uji coba.
// status: active (masih berjalan), ended (sudah lewat), kosong berarti semua.
func (r *userRepository) ListTrials(ctx context.Context, status string, limit int) ([]model.User, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	query := r.db.WithContext(ctx).Model(&model.User{}).Where("trial_used = ?", true)
	now := time.Now().UTC()
	switch status {
	case "active":
		query = query.Where("trial_expires_at > ?", now)
	case "ended":
		query = query.Where("trial_expires_at <= ?", now)
	}

	var rows []model.User
	if err := query.Order("trial_expires_at DESC").Limit(limit).Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("membaca daftar trial: %w", err)
	}
	return rows, nil
}

func (r *userRepository) UpdateLastLogin(ctx context.Context, id string, at time.Time) error {
	err := r.db.WithContext(ctx).Model(&model.User{}).
		Where("id = ?", id).
		Update("last_login_at", at).Error
	if err != nil {
		return fmt.Errorf("memperbarui last login: %w", err)
	}
	return nil
}

func (r *userRepository) Update(ctx context.Context, user *model.User) error {
	if err := r.db.WithContext(ctx).Save(user).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			return apperror.ErrAlreadyExists
		}
		return fmt.Errorf("memperbarui user: %w", err)
	}
	return nil
}

func (r *userRepository) CountByTier(ctx context.Context, tier string) (int64, error) {
	var total int64
	err := r.db.WithContext(ctx).Model(&model.User{}).
		Where("tier = ?", tier).
		Count(&total).Error
	if err != nil {
		return 0, fmt.Errorf("menghitung user per tier: %w", err)
	}
	return total, nil
}

// FindSessionUser membaca kolom yang dibutuhkan middleware sesi saja.
// Query ringan agar pemeriksaan tiap request tetap murah.
func (r *userRepository) FindSessionUser(ctx context.Context, id string) (*authstate.User, error) {
	var row struct {
		ID                 string
		Role               string
		Tier               string
		Status             string
		RegistrationSource string
		CanGenerateInvites bool
		SessionVersion     int
	}
	err := r.db.WithContext(ctx).
		Model(&model.User{}).
		Select("id, role, tier, status, registration_source, can_generate_invites, session_version").
		Where("id = ?", id).
		Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("membaca sesi user: %w", err)
	}
	return &authstate.User{
		ID:                 row.ID,
		Role:               row.Role,
		Tier:               row.Tier,
		Status:             row.Status,
		RegistrationSource: row.RegistrationSource,
		CanGenerateInvites: row.CanGenerateInvites,
		SessionVersion:     row.SessionVersion,
	}, nil
}

// sessionTouchInterval membatasi pembaruan last_seen_at agar tidak menulis ke
// database pada setiap permintaan HTTP.
const sessionTouchInterval = 5 * time.Minute

// IsSessionActive memeriksa apakah baris sesi perangkat masih hidup dan belum
// dicabut lewat halaman Perangkat, sekaligus memperbarui last_seen_at bila
// sudah melewati jeda throttle.
func (r *userRepository) IsSessionActive(ctx context.Context, sessionID, userID string) (bool, error) {
	now := time.Now().UTC()
	var row struct {
		LastSeenAt time.Time
	}
	err := r.db.WithContext(ctx).
		Model(&model.Session{}).
		Select("last_seen_at").
		Where("id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?", sessionID, userID, now).
		Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, nil
		}
		return false, fmt.Errorf("memeriksa status sesi perangkat: %w", err)
	}
	if now.Sub(row.LastSeenAt) >= sessionTouchInterval {
		// Pembaruan jejak aktif bersifat best-effort agar tidak menolak sesi sah.
		_ = r.db.WithContext(ctx).
			Model(&model.Session{}).
			Where("id = ? AND revoked_at IS NULL", sessionID).
			UpdateColumn("last_seen_at", now).Error
	}
	return true, nil
}

// TouchSessionAppVersion mencatat versi aplikasi native (mis. Android APK) pada
// sesi aktif. Pembaruan dide-duplikasi di memori sehingga tidak menulis DB berulang
// pada setiap permintaan HTTP.
func (r *userRepository) TouchSessionAppVersion(ctx context.Context, sessionID, userID, appClient, appVersion string) {
	if sessionID == "" || userID == "" || appClient == "" || appVersion == "" {
		return
	}
	stamp := appClient + "|" + appVersion
	r.appVerMu.Lock()
	if r.appVerBySession != nil && r.appVerBySession[sessionID] == stamp {
		r.appVerMu.Unlock()
		return
	}
	r.appVerMu.Unlock()

	err := r.db.WithContext(ctx).
		Model(&model.Session{}).
		Where("id = ? AND user_id = ? AND revoked_at IS NULL AND (app_client <> ? OR app_version <> ?)",
			sessionID, userID, appClient, appVersion).
		Updates(map[string]any{
			"app_client":  appClient,
			"app_version": appVersion,
		}).Error
	if err != nil {
		// Best-effort: kegagalan tulis telemetry versi tidak boleh memutus request user.
		return
	}

	r.appVerMu.Lock()
	if r.appVerBySession == nil || len(r.appVerBySession) >= sessionAppVersionCacheCap {
		// shortcut: reset penuh saat cap tercapai, cukup sampai concurrent session >4096.
		r.appVerBySession = make(map[string]string)
	}
	r.appVerBySession[sessionID] = stamp
	r.appVerMu.Unlock()
}

// RevokeSessions menaikkan session_version sehingga seluruh token lama ditolak.
// Dipakai saat ganti password, ban, atau perubahan role.
func (r *userRepository) RevokeSessions(ctx context.Context, id string) error {
	err := r.db.WithContext(ctx).Model(&model.User{}).
		Where("id = ?", id).
		UpdateColumn("session_version", gorm.Expr("session_version + 1")).Error
	if err != nil {
		return fmt.Errorf("mencabut sesi: %w", err)
	}
	return nil
}

// UpdatePassword menyimpan hash baru sekaligus menaikkan session_version
// dalam satu pernyataan agar tidak ada celah antara keduanya.
func (r *userRepository) UpdatePassword(ctx context.Context, id, passwordHash string) error {
	err := r.db.WithContext(ctx).Model(&model.User{}).
		Where("id = ?", id).
		Updates(map[string]any{
			"password_hash":   passwordHash,
			"session_version": gorm.Expr("session_version + 1"),
		}).Error
	if err != nil {
		return fmt.Errorf("memperbarui password: %w", err)
	}
	return nil
}

// ListILA3BetaUsers mengembalikan daftar pengguna yang diizinkan mengakses beta ILA 3.0.
func (r *userRepository) ListILA3BetaUsers(ctx context.Context) ([]model.User, error) {
	var users []model.User
	err := r.db.WithContext(ctx).
		Where("ila3_beta_allowed = ?", true).
		Order("updated_at DESC").
		Limit(200).
		Find(&users).Error
	if err != nil {
		return nil, fmt.Errorf("membaca daftar beta ILA 3.0: %w", err)
	}
	return users, nil
}

// SetILA3BetaByEmail menyalakan atau mencabut izin beta ILA 3.0 satu pengguna berdasarkan email.
func (r *userRepository) SetILA3BetaByEmail(ctx context.Context, email string, allowed bool) (*model.User, error) {
	var u model.User
	err := r.db.WithContext(ctx).
		Where("LOWER(email) = ?", strings.ToLower(strings.TrimSpace(email))).
		First(&u).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, apperror.ErrNotFound
		}
		return nil, fmt.Errorf("mencari user beta ILA 3.0: %w", err)
	}
	if err := r.db.WithContext(ctx).Model(&model.User{}).
		Where("id = ?", u.ID).
		Updates(map[string]any{
			"ila3_beta_allowed": allowed,
			"updated_at":        time.Now().UTC(),
		}).Error; err != nil {
		return nil, fmt.Errorf("memperbarui izin beta ILA 3.0: %w", err)
	}
	u.ILA3BetaAllowed = allowed
	return &u, nil
}
