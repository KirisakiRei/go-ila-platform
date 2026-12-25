package service

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

type stubDiscordLinkStore struct {
	user *model.User
}

func (s *stubDiscordLinkStore) FindByID(_ context.Context, id string) (*model.User, error) {
	if s.user != nil && s.user.ID == id {
		return s.user, nil
	}
	return nil, apperror.ErrNotFound
}

func (s *stubDiscordLinkStore) FindByDiscordID(_ context.Context, _ string) (*model.User, error) {
	return nil, apperror.ErrNotFound
}

func (s *stubDiscordLinkStore) Update(_ context.Context, user *model.User) error {
	s.user = user
	return nil
}

type stubDiscordOAuthClient struct{}

func (stubDiscordOAuthClient) Configured() bool                        { return true }
func (stubDiscordOAuthClient) GuildConfigured() bool                   { return true }
func (stubDiscordOAuthClient) ServerInviteURL() string                 { return "https://discord.gg/test" }
func (stubDiscordOAuthClient) AuthorizeURL(state string) string        { return "https://discord.com/oauth2?state=" + state }
func (stubDiscordOAuthClient) InvalidateMemberCache(string)            {}
func (stubDiscordOAuthClient) ExchangeCode(context.Context, string) (string, error) {
	return "tok", nil
}
func (stubDiscordOAuthClient) FetchUser(context.Context, string) (*discord.OAuthUser, error) {
	return &discord.OAuthUser{ID: "643160505472647199", Username: "imaginarytrades"}, nil
}
func (stubDiscordOAuthClient) IsGuildMember(context.Context, string, bool) (bool, error) {
	return true, nil
}

type blockingDiscordRoleSyncer struct {
	started chan struct{}
	release chan struct{}
	done    chan error
}

func (b *blockingDiscordRoleSyncer) SyncUser(ctx context.Context, _ string) {
	close(b.started)
	<-b.release
	b.done <- ctx.Err()
}

func (b *blockingDiscordRoleSyncer) RevokeDiscordUser(context.Context, string) {}

func TestDiscordLinkService_CompleteLinkRunsRoleSyncAsyncWithoutCancel(t *testing.T) {
	store := &stubDiscordLinkStore{
		user: &model.User{Base: model.Base{ID: "u-1"}, Email: "user@example.com"},
	}
	syncer := &blockingDiscordRoleSyncer{
		started: make(chan struct{}),
		release: make(chan struct{}),
		done:    make(chan error, 1),
	}

	svc := NewDiscordLinkService(store, stubDiscordOAuthClient{}, nil)
	SetDiscordLinkRoleSync(svc, syncer)

	reqCtx, cancel := context.WithCancel(context.Background())
	out, err := svc.CompleteLink(reqCtx, "u-1", "oauth-code")
	if err != nil {
		t.Fatalf("CompleteLink gagal: %v", err)
	}
	if !out.Linked || !out.IsGuildMember {
		t.Fatalf("status tidak sesuai: %+v", out)
	}

	// Batalkan context HTTP seperti saat handler selesai mengirim respons.
	cancel()

	select {
	case <-syncer.started:
	case <-time.After(time.Second):
		t.Fatal("SyncUser tidak pernah terpanggil di latar belakang")
	}

	close(syncer.release)

	select {
	case ctxErr := <-syncer.done:
		if ctxErr != nil {
			t.Fatalf("context SyncUser ikut ter-cancel saat request selesai: %v", ctxErr)
		}
	case <-time.After(time.Second):
		t.Fatal("SyncUser tidak selesai tepat waktu")
	}
}
