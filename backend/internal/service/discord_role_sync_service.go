package service

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

// DiscordRoleSyncer adalah kontrak minimal sinkronisasi role Discord per pengguna
// yang dipasang ke layanan billing, user admin, dan tautan Discord.
type DiscordRoleSyncer interface {
	SyncUser(ctx context.Context, userID string)
	RevokeDiscordUser(ctx context.Context, discordUserID string)
}

// DiscordRoleBulkSyncer menjalankan sinkronisasi massal seluruh akun yang sudah menautkan Discord.
type DiscordRoleBulkSyncer interface {
	DiscordRoleSyncer
	SyncAllLinked(ctx context.Context) (*dto.DiscordRoleSyncReport, error)
}

// DiscordRoleConfigReader membaca konfigurasi DISCORD_SIGNAL_CONFIG dari system_setting.
type DiscordRoleConfigReader interface {
	LoadSetting(ctx context.Context, key string) (string, error)
}

// DiscordRoleUserStore menyediakan akses baca akun untuk sinkronisasi role.
type DiscordRoleUserStore interface {
	FindByID(ctx context.Context, id string) (*model.User, error)
	ListDiscordLinked(ctx context.Context, limit, offset int) ([]model.User, error)
}

type discordNewlyActivatedStore interface {
	ListDiscordNewlyActivated(ctx context.Context, since, until time.Time) ([]model.User, error)
}

// DiscordGuildRoleClient adalah kontrak Bot API untuk membaca dan mengubah role anggota server.
type DiscordGuildRoleClient interface {
	GuildConfigured() bool
	GetGuildMemberRoles(ctx context.Context, discordUserID string) ([]string, bool, error)
	AddGuildMemberRole(ctx context.Context, discordUserID, roleID, auditReason string) error
	RemoveGuildMemberRole(ctx context.Context, discordUserID, roleID, auditReason string) error
}

type discordRoleSyncService struct {
	settings  DiscordRoleConfigReader
	users     DiscordRoleUserStore
	client    DiscordGuildRoleClient
	now       func() time.Time
	paceDelay time.Duration
}

// NewDiscordRoleSyncService merangkai layanan sinkronisasi otomatis role tier Discord.
func NewDiscordRoleSyncService(
	settings DiscordRoleConfigReader,
	users DiscordRoleUserStore,
	client DiscordGuildRoleClient,
) DiscordRoleBulkSyncer {
	return &discordRoleSyncService{
		settings:  settings,
		users:     users,
		client:    client,
		now:       func() time.Time { return time.Now().UTC() },
		paceDelay: 120 * time.Millisecond,
	}
}

func (s *discordRoleSyncService) loadRoleConfig(ctx context.Context) (discord.SignalConfig, bool) {
	if s == nil || s.settings == nil || s.client == nil || !s.client.GuildConfigured() {
		return discord.SignalConfig{}, false
	}
	raw, err := s.settings.LoadSetting(ctx, discord.SettingKeyConfig)
	if err != nil {
		slog.Warn("gagal membaca konfigurasi sync role discord", "error", err.Error())
		return discord.SignalConfig{}, false
	}
	cfg := discord.ParseConfig(raw)
	if !cfg.RoleSyncEnabled || len(cfg.TierRoleIDs) == 0 {
		return cfg, false
	}
	return cfg, true
}

// targetRoleKeyForUser menghitung role tier target ("early_access", "basic", "plus", "pioneer", atau "").
// Akun non-aktif (suspended/banned) atau yang masa tier-nya sudah lewat selalu mendapat "".
// Pendaftar Pre-Register (TierStartedAt masih di masa depan) mendapat "early_access" bila Role ID-nya diisi.
func (s *discordRoleSyncService) targetRoleKeyForUser(user *model.User, now time.Time, tierRoleIDs map[string]string) string {
	if user == nil || strings.ToLower(strings.TrimSpace(user.Status)) != model.UserStatusActive {
		return ""
	}
	if user.TierExpiresAt != nil && !now.Before(*user.TierExpiresAt) {
		return ""
	}
	baseKey := discord.CanonicalTierRoleKey(user.Tier)
	if baseKey == "" {
		return ""
	}
	if user.TierStartedAt != nil && now.Before(*user.TierStartedAt) {
		if strings.TrimSpace(tierRoleIDs["early_access"]) != "" {
			return "early_access"
		}
	}
	return baseKey
}

// SyncUser menyamakan role Discord milik satu user dengan status tier aktifnya.
// Selalu best-effort: error Discord hanya dicatat di log agar tidak memblokir alur utama.
func (s *discordRoleSyncService) SyncUser(ctx context.Context, userID string) {
	if s == nil || s.users == nil || strings.TrimSpace(userID) == "" {
		return
	}
	syncCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	cfg, active := s.loadRoleConfig(syncCtx)
	if !active {
		return
	}
	user, err := s.users.FindByID(syncCtx, userID)
	if err != nil || user == nil || user.DiscordUserID == nil || strings.TrimSpace(*user.DiscordUserID) == "" {
		return
	}
	targetKey := s.targetRoleKeyForUser(user, s.now(), cfg.TierRoleIDs)
	_, _, _ = s.applyTierRoleDiff(syncCtx, strings.TrimSpace(*user.DiscordUserID), targetKey, cfg.TierRoleIDs, "auto-sync tier web")
}

// SyncNewlyActivated mempromosikan akun Early Access yang tanggal mulainya (TierStartedAt)
// baru saja tiba dalam jendela waktu window agar otomatis naik ke role tier aktifnya (mis. Plus).
func (s *discordRoleSyncService) SyncNewlyActivated(ctx context.Context, window time.Duration) {
	if s == nil || s.users == nil || window <= 0 {
		return
	}
	reader, ok := s.users.(discordNewlyActivatedStore)
	if !ok {
		return
	}
	cfg, active := s.loadRoleConfig(ctx)
	if !active || strings.TrimSpace(cfg.TierRoleIDs["early_access"]) == "" {
		return
	}
	now := s.now()
	users, err := reader.ListDiscordNewlyActivated(ctx, now.Add(-window), now)
	if err != nil {
		slog.Warn("gagal membaca akun baru aktif untuk promosi role discord", "error", err.Error())
		return
	}
	for i := range users {
		u := &users[i]
		if u.DiscordUserID == nil || strings.TrimSpace(*u.DiscordUserID) == "" {
			continue
		}
		targetKey := s.targetRoleKeyForUser(u, now, cfg.TierRoleIDs)
		_, mutated, _ := s.applyTierRoleDiff(ctx, strings.TrimSpace(*u.DiscordUserID), targetKey, cfg.TierRoleIDs, "promosi otomatis saat peluncuran")
		if mutated && s.paceDelay > 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(s.paceDelay):
			}
		}
	}
}

// RevokeDiscordUser mencopot seluruh role tier terkelola dari discordUserID tertentu
// (dipakai saat user memutuskan tautan Discord atau akun dihapus).
func (s *discordRoleSyncService) RevokeDiscordUser(ctx context.Context, discordUserID string) {
	dcID := strings.TrimSpace(discordUserID)
	if s == nil || dcID == "" {
		return
	}
	syncCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	cfg, active := s.loadRoleConfig(syncCtx)
	if !active {
		return
	}
	_, _, _ = s.applyTierRoleDiff(syncCtx, dcID, "", cfg.TierRoleIDs, "tautan discord diputus")
}

// SyncAllLinked menyinkronkan ulang semua user yang sudah menautkan akun Discord.
func (s *discordRoleSyncService) SyncAllLinked(ctx context.Context) (*dto.DiscordRoleSyncReport, error) {
	report := &dto.DiscordRoleSyncReport{}
	if s == nil || s.users == nil || s.client == nil || !s.client.GuildConfigured() {
		return report, nil
	}
	raw, err := s.settings.LoadSetting(ctx, discord.SettingKeyConfig)
	if err != nil {
		return nil, err
	}
	cfg := discord.ParseConfig(raw)
	if len(cfg.TierRoleIDs) == 0 {
		return report, nil
	}

	const batchSize = 100
	now := s.now()
	for offset := 0; ; offset += batchSize {
		users, err := s.users.ListDiscordLinked(ctx, batchSize, offset)
		if err != nil {
			return report, err
		}
		if len(users) == 0 {
			break
		}
		for i := range users {
			u := &users[i]
			if u.DiscordUserID == nil || strings.TrimSpace(*u.DiscordUserID) == "" {
				continue
			}
			report.TotalLinked++
			targetKey := s.targetRoleKeyForUser(u, now, cfg.TierRoleIDs)
			isMember, mutated, hadErr := s.applyTierRoleDiff(ctx, strings.TrimSpace(*u.DiscordUserID), targetKey, cfg.TierRoleIDs, "sinkronisasi massal admin")
			switch {
			case hadErr:
				report.Failed++
			case !isMember:
				report.SkippedNotMember++
			default:
				report.Synced++
				if mutated {
					report.Updated++
					if s.paceDelay > 0 {
						select {
						case <-ctx.Done():
							return report, ctx.Err()
						case <-time.After(s.paceDelay):
						}
					}
				}
			}
		}
		if len(users) < batchSize {
			break
		}
	}
	return report, nil
}

// applyTierRoleDiff membandingkan role saat ini dengan role target, lalu hanya mengubah
// role yang terdaftar di managedRoleIDs (role Admin/Mod/komunitas lain tidak disentuh).
func (s *discordRoleSyncService) applyTierRoleDiff(
	ctx context.Context,
	discordUserID string,
	targetKey string,
	tierRoleIDs map[string]string,
	reason string,
) (isMember bool, mutated bool, hadErr bool) {
	currentRoles, member, err := s.client.GetGuildMemberRoles(ctx, discordUserID)
	if err != nil {
		slog.Warn("gagal membaca role anggota discord", "discord_user_id", discordUserID, "error", err.Error())
		return false, false, true
	}
	if !member {
		return false, false, false
	}

	hasRole := make(map[string]bool, len(currentRoles))
	for _, rid := range currentRoles {
		hasRole[strings.TrimSpace(rid)] = true
	}

	targetRoleID := ""
	if targetKey != "" {
		targetRoleID = strings.TrimSpace(tierRoleIDs[targetKey])
	}

	// Kumpulkan seluruh Role ID terkelola yang unik.
	managed := make(map[string]struct{}, len(tierRoleIDs))
	for _, rid := range tierRoleIDs {
		if id := strings.TrimSpace(rid); id != "" {
			managed[id] = struct{}{}
		}
	}

	// 1. Pasang role target bila belum dimiliki.
	if targetRoleID != "" && !hasRole[targetRoleID] {
		if err := s.client.AddGuildMemberRole(ctx, discordUserID, targetRoleID, reason); err != nil {
			slog.Warn("gagal memasang role tier discord", "discord_user_id", discordUserID, "role_id", targetRoleID, "error", err.Error())
			hadErr = true
		} else {
			mutated = true
		}
	}

	// 2. Copot role tier terkelola lainnya yang tidak sesuai target.
	for rid := range managed {
		if rid == targetRoleID || !hasRole[rid] {
			continue
		}
		if err := s.client.RemoveGuildMemberRole(ctx, discordUserID, rid, reason); err != nil {
			slog.Warn("gagal mencopot role tier discord", "discord_user_id", discordUserID, "role_id", rid, "error", err.Error())
			hadErr = true
		} else {
			mutated = true
		}
	}

	return true, mutated, hadErr
}
