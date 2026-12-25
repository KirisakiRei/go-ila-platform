package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

// DiscordLinkStore adalah kebutuhan penyimpanan akun untuk tautan Discord.
type DiscordLinkStore interface {
	FindByID(ctx context.Context, id string) (*model.User, error)
	FindByDiscordID(ctx context.Context, discordID string) (*model.User, error)
	Update(ctx context.Context, user *model.User) error
}

// DiscordOAuthClient adalah kontrak minimal klien Discord OAuth2 & cek member.
type DiscordOAuthClient interface {
	Configured() bool
	GuildConfigured() bool
	ServerInviteURL() string
	AuthorizeURL(state string) string
	ExchangeCode(ctx context.Context, code string) (string, error)
	FetchUser(ctx context.Context, accessToken string) (*discord.OAuthUser, error)
	IsGuildMember(ctx context.Context, discordUserID string, forceRefresh bool) (bool, error)
	InvalidateMemberCache(discordUserID string)
}

// DiscordInviteURLResolver membaca tautan server Discord dari konfigurasi atau CMS sosial.
type DiscordInviteURLResolver func(ctx context.Context) string

// DiscordLinkService mengelola tautan akun Discord per pengguna.
type DiscordLinkService interface {
	Status(ctx context.Context, userID string, forceCheckMember bool) (*dto.DiscordLinkStatus, error)
	AuthorizeURL(state string) (string, error)
	CompleteLink(ctx context.Context, userID, code string) (*dto.DiscordLinkStatus, error)
	Unlink(ctx context.Context, userID string) error
	CheckMember(ctx context.Context, discordUserID string, forceRefresh bool) (bool, error)
	ServerInviteURL(ctx context.Context) string
}

type discordLinkService struct {
	users          DiscordLinkStore
	oauth          DiscordOAuthClient
	inviteResolver DiscordInviteURLResolver
	roleSync       DiscordRoleSyncer
	now            func() time.Time
}

// SetDiscordRoleSync memasang penyinkron role tier Discord (opsional).
func (s *discordLinkService) SetDiscordRoleSync(syncer DiscordRoleSyncer) {
	s.roleSync = syncer
}

// SetDiscordLinkRoleSync memasang penyinkron role Discord ke DiscordLinkService.
func SetDiscordLinkRoleSync(svc DiscordLinkService, syncer DiscordRoleSyncer) {
	if setter, ok := svc.(interface{ SetDiscordRoleSync(DiscordRoleSyncer) }); ok {
		setter.SetDiscordRoleSync(syncer)
	}
}

// NewDiscordLinkService merangkai layanan tautan akun Discord.
func NewDiscordLinkService(users DiscordLinkStore, oauth DiscordOAuthClient, inviteResolver DiscordInviteURLResolver) DiscordLinkService {
	return &discordLinkService{
		users:          users,
		oauth:          oauth,
		inviteResolver: inviteResolver,
		now:            func() time.Time { return time.Now().UTC() },
	}
}

func (s *discordLinkService) ServerInviteURL(ctx context.Context) string {
	if s.oauth != nil {
		if u := strings.TrimSpace(s.oauth.ServerInviteURL()); u != "" {
			return u
		}
	}
	if s.inviteResolver != nil {
		return strings.TrimSpace(s.inviteResolver(ctx))
	}
	return ""
}

func (s *discordLinkService) AuthorizeURL(state string) (string, error) {
	if s.oauth == nil || !s.oauth.Configured() {
		return "", errors.Join(apperror.ErrServiceUnavailable, errors.New("tautan akun Discord belum tersedia saat ini"))
	}
	return s.oauth.AuthorizeURL(state), nil
}

func (s *discordLinkService) Status(ctx context.Context, userID string, forceCheckMember bool) (*dto.DiscordLinkStatus, error) {
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := s.buildStatus(ctx, user, forceCheckMember)
	if forceCheckMember && out.IsGuildMember && s.roleSync != nil {
		s.roleSync.SyncUser(ctx, user.ID)
	}
	return out, nil
}

func (s *discordLinkService) CompleteLink(ctx context.Context, userID, code string) (*dto.DiscordLinkStatus, error) {
	if s.oauth == nil || !s.oauth.Configured() {
		return nil, errors.Join(apperror.ErrServiceUnavailable, errors.New("tautan akun Discord belum tersedia saat ini"))
	}
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	accessToken, err := s.oauth.ExchangeCode(ctx, code)
	if err != nil {
		return nil, validation("kode otorisasi Discord tidak valid atau sudah kedaluwarsa, silakan coba tautkan ulang")
	}
	dcUser, err := s.oauth.FetchUser(ctx, accessToken)
	if err != nil {
		return nil, validation("gagal membaca profil Discord Anda, silakan coba lagi")
	}

	// Tolak bila akun Discord sudah dipakai akun Rekavia lain.
	if existing, findErr := s.users.FindByDiscordID(ctx, dcUser.ID); findErr == nil && existing != nil && existing.ID != user.ID {
		return nil, errors.Join(apperror.ErrConflict, errors.New("akun Discord ini sudah tertaut ke akun lain"))
	} else if findErr != nil && !errors.Is(findErr, apperror.ErrNotFound) {
		return nil, findErr
	}

	now := s.now()
	dcID := strings.TrimSpace(dcUser.ID)
	user.DiscordUserID = &dcID
	user.DiscordUsername = dcUser.DisplayName()
	user.DiscordLinkedAt = &now
	if err := s.users.Update(ctx, user); err != nil {
		return nil, err
	}
	s.oauth.InvalidateMemberCache(dcID)
	out := s.buildStatus(ctx, user, true)
	if out.IsGuildMember && s.roleSync != nil {
		// Jalankan sinkronisasi role di latar belakang agar callback OAuth segera selesai
		// dan tidak rentan putus koneksi di jaringan seluler.
		go s.roleSync.SyncUser(context.WithoutCancel(ctx), user.ID)
	}
	return out, nil
}

func (s *discordLinkService) Unlink(ctx context.Context, userID string) error {
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return err
	}
	var oldDiscordID string
	if user.DiscordUserID != nil {
		oldDiscordID = strings.TrimSpace(*user.DiscordUserID)
		if s.oauth != nil {
			s.oauth.InvalidateMemberCache(oldDiscordID)
		}
	}
	user.DiscordUserID = nil
	user.DiscordUsername = ""
	user.DiscordLinkedAt = nil
	if err := s.users.Update(ctx, user); err != nil {
		return err
	}
	if oldDiscordID != "" && s.roleSync != nil {
		s.roleSync.RevokeDiscordUser(ctx, oldDiscordID)
	}
	return nil
}

func (s *discordLinkService) CheckMember(ctx context.Context, discordUserID string, forceRefresh bool) (bool, error) {
	if s.oauth == nil || !s.oauth.GuildConfigured() {
		return false, nil
	}
	return s.oauth.IsGuildMember(ctx, discordUserID, forceRefresh)
}

func (s *discordLinkService) buildStatus(ctx context.Context, user *model.User, forceCheckMember bool) *dto.DiscordLinkStatus {
	out := &dto.DiscordLinkStatus{
		Configured:      s.oauth != nil && s.oauth.Configured(),
		ServerInviteURL: s.ServerInviteURL(ctx),
	}
	if user == nil || user.DiscordUserID == nil || strings.TrimSpace(*user.DiscordUserID) == "" {
		return out
	}
	dcID := strings.TrimSpace(*user.DiscordUserID)
	out.Linked = true
	out.DiscordUserID = dcID
	out.DiscordUsername = user.DiscordUsername
	out.LinkedAt = dto.NewTimePairPtr(user.DiscordLinkedAt)
	if age, err := discord.SnowflakeAgeDays(dcID, s.now()); err == nil {
		out.AccountAgeDays = age
	}
	if s.oauth != nil && s.oauth.GuildConfigured() {
		if member, err := s.oauth.IsGuildMember(ctx, dcID, forceCheckMember); err == nil {
			out.IsGuildMember = member
		}
	}
	return out
}
