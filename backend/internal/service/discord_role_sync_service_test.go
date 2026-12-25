package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/model"
)

type fakeRoleConfigReader struct {
	raw string
}

func (f *fakeRoleConfigReader) LoadSetting(_ context.Context, _ string) (string, error) {
	return f.raw, nil
}

type fakeRoleUserStore struct {
	users map[string]*model.User
	order []string
}

func (f *fakeRoleUserStore) FindByID(_ context.Context, id string) (*model.User, error) {
	u, ok := f.users[id]
	if !ok {
		return nil, errors.New("not found")
	}
	return u, nil
}

func (f *fakeRoleUserStore) ListDiscordLinked(_ context.Context, limit, offset int) ([]model.User, error) {
	var all []model.User
	for _, id := range f.order {
		u := f.users[id]
		if u != nil && u.DiscordUserID != nil && *u.DiscordUserID != "" {
			all = append(all, *u)
		}
	}
	if offset >= len(all) {
		return []model.User{}, nil
	}
	end := offset + limit
	if end > len(all) {
		end = len(all)
	}
	return all[offset:end], nil
}

type fakeGuildRoleClient struct {
	configured bool
	members    map[string]map[string]bool // discordUserID -> set(roleID)
	added      []string                   // "uid:roleID"
	removed    []string                   // "uid:roleID"
	failRoleID string
}

func (f *fakeGuildRoleClient) GuildConfigured() bool { return f.configured }

func (f *fakeGuildRoleClient) GetGuildMemberRoles(_ context.Context, discordUserID string) ([]string, bool, error) {
	set, ok := f.members[discordUserID]
	if !ok {
		return nil, false, nil
	}
	out := make([]string, 0, len(set))
	for rid := range set {
		out = append(out, rid)
	}
	return out, true, nil
}

func (f *fakeGuildRoleClient) AddGuildMemberRole(_ context.Context, discordUserID, roleID, _ string) error {
	if roleID == f.failRoleID {
		return errors.New("403 Missing Permissions")
	}
	if f.members[discordUserID] == nil {
		f.members[discordUserID] = map[string]bool{}
	}
	f.members[discordUserID][roleID] = true
	f.added = append(f.added, discordUserID+":"+roleID)
	return nil
}

func (f *fakeGuildRoleClient) RemoveGuildMemberRole(_ context.Context, discordUserID, roleID, _ string) error {
	if roleID == f.failRoleID {
		return errors.New("403 Missing Permissions")
	}
	delete(f.members[discordUserID], roleID)
	f.removed = append(f.removed, discordUserID+":"+roleID)
	return nil
}

func TestDiscordRoleSyncService_UpgradePreserveNonTierAndRevoke(t *testing.T) {
	const (
		roleBasic   = "1585961424872542308"
		rolePlus    = "1585961421177364511"
		rolePioneer = "1544667738411372565"
		roleAdmin   = "1580087799921516614"
	)

	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	future := now.AddDate(0, 1, 0)
	past := now.Add(-time.Hour)

	cfgRaw := `{"role_sync_enabled":true,"tier_role_ids":{"basic":"` + roleBasic + `","plus":"` + rolePlus + `","pioneer":"` + rolePioneer + `"}}`
	users := &fakeRoleUserStore{
		users: map[string]*model.User{
			"u-plus3": {
				Base: model.Base{ID: "u-plus3"}, Status: model.UserStatusActive,
				Tier: "plus_3", TierStartedAt: &future, TierExpiresAt: &future,
				DiscordUserID: strPtr("dc-1"),
			},
			"u-expired": {
				Base: model.Base{ID: "u-expired"}, Status: model.UserStatusActive,
				Tier: "plus", TierExpiresAt: &past,
				DiscordUserID: strPtr("dc-2"),
			},
			"u-banned": {
				Base: model.Base{ID: "u-banned"}, Status: model.UserStatusBanned,
				Tier: "plus", TierExpiresAt: &future,
				DiscordUserID: strPtr("dc-3"),
			},
			"u-outside": {
				Base: model.Base{ID: "u-outside"}, Status: model.UserStatusActive,
				Tier: "basic",
				DiscordUserID: strPtr("dc-404"),
			},
		},
		order: []string{"u-plus3", "u-expired", "u-banned", "u-outside"},
	}

	client := &fakeGuildRoleClient{
		configured: true,
		members: map[string]map[string]bool{
			// Sebelumnya punya Basic + Admin -> upgrade ke plus_3 harus pasang Plus, copot Basic, pertahankan Admin.
			"dc-1": {roleBasic: true, roleAdmin: true},
			// Expired -> harus copot Plus.
			"dc-2": {rolePlus: true},
			// Banned -> harus copot Plus.
			"dc-3": {rolePlus: true},
		},
	}

	svc := NewDiscordRoleSyncService(&fakeRoleConfigReader{raw: cfgRaw}, users, client).(*discordRoleSyncService)
	svc.now = func() time.Time { return now }
	svc.paceDelay = 0

	// 1. Sync pre-register / plus_3 user
	svc.SyncUser(context.Background(), "u-plus3")
	if !client.members["dc-1"][rolePlus] || client.members["dc-1"][roleBasic] || !client.members["dc-1"][roleAdmin] {
		t.Fatalf("role dc-1 setelah sync tidak sesuai: %+v", client.members["dc-1"])
	}

	// 2. SyncAllLinked memproses expired, banned, dan skip non-member tanpa error
	report, err := svc.SyncAllLinked(context.Background())
	if err != nil {
		t.Fatalf("SyncAllLinked error: %v", err)
	}
	if report.TotalLinked != 4 || report.SkippedNotMember != 1 || report.Updated != 2 || report.Failed != 0 {
		t.Fatalf("laporan sync tidak sesuai: %+v", report)
	}
	if client.members["dc-2"][rolePlus] || client.members["dc-3"][rolePlus] {
		t.Fatalf("role expired/banned seharusnya dicopot: dc-2=%v dc-3=%v", client.members["dc-2"], client.members["dc-3"])
	}

	// 3. Revoke saat unlink Discord -> copot Plus tapi pertahankan role Admin
	svc.RevokeDiscordUser(context.Background(), "dc-1")
	if client.members["dc-1"][rolePlus] || !client.members["dc-1"][roleAdmin] {
		t.Fatalf("revoke unlink gagal menjaga role non-tier: %+v", client.members["dc-1"])
	}
}

func TestDiscordConfig_CanonicalTierAndSnowflakeValidation(t *testing.T) {
	if discord.CanonicalTierRoleKey("plus_10") != "plus" || discord.CanonicalTierRoleKey("early_access") != "early_access" || discord.CanonicalTierRoleKey("free") != "" {
		t.Fatalf("CanonicalTierRoleKey tidak sesuai")
	}
	normalized := discord.NormalizeTierRoleIDs(map[string]string{
		"early_access": "1585989428290256977",
		"basic":        "1585961424872542308",
		"plus":         "not-a-snowflake",
		"pioneer":      "1544667738411372565",
		"unknown":      "1544667738411372565",
	})
	if len(normalized) != 3 || normalized["early_access"] != "1585989428290256977" || normalized["basic"] != "1585961424872542308" || normalized["pioneer"] != "1544667738411372565" {
		t.Fatalf("NormalizeTierRoleIDs gagal menyaring snowflake invalid: %+v", normalized)
	}
}

type fakeNewlyActivatedStore struct {
	*fakeRoleUserStore
}

func (f *fakeNewlyActivatedStore) ListDiscordNewlyActivated(_ context.Context, since, until time.Time) ([]model.User, error) {
	out := make([]model.User, 0)
	for _, id := range f.order {
		u := f.users[id]
		if u == nil || u.DiscordUserID == nil || *u.DiscordUserID == "" || u.Status != model.UserStatusActive || u.TierStartedAt == nil {
			continue
		}
		if u.TierStartedAt.After(since) && !u.TierStartedAt.After(until) {
			out = append(out, *u)
		}
	}
	return out, nil
}

func TestDiscordRoleSyncService_EarlyAccessBeforeLaunchAndPromoteAtLaunch(t *testing.T) {
	const (
		roleEarly   = "1585989428290256977"
		rolePlus    = "1585961421177364511"
		rolePioneer = "1544667738411372565"
	)

	launchAt := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	expiresAt := launchAt.AddDate(0, 1, 0)
	beforeLaunch := launchAt.Add(-7 * 24 * time.Hour)
	afterLaunch := launchAt.Add(30 * time.Minute)

	preUser := &model.User{
		Base:          model.Base{ID: "u-pre"},
		Status:        model.UserStatusActive,
		Tier:          model.TierPlus,
		TierStartedAt: &launchAt,
		TierExpiresAt: &expiresAt,
		DiscordUserID: strPtr("dc-pre"),
	}
	baseUsers := &fakeRoleUserStore{
		users: map[string]*model.User{"u-pre": preUser},
		order: []string{"u-pre"},
	}
	users := &fakeNewlyActivatedStore{fakeRoleUserStore: baseUsers}

	client := &fakeGuildRoleClient{
		configured: true,
		members: map[string]map[string]bool{
			"dc-pre": {},
		},
	}

	rawCfg := `{"role_sync_enabled":true,"tier_role_ids":{"early_access":"` + roleEarly + `","plus":"` + rolePlus + `","pioneer":"` + rolePioneer + `"}}`
	svc := NewDiscordRoleSyncService(&fakeRoleConfigReader{raw: rawCfg}, users, client).(*discordRoleSyncService)
	svc.paceDelay = 0
	svc.now = func() time.Time { return beforeLaunch }

	// 1. Sebelum tanggal launch: user Pre-Register harus dapat role Early Access (bukan Plus).
	svc.SyncUser(context.Background(), "u-pre")
	if !client.members["dc-pre"][roleEarly] || client.members["dc-pre"][rolePlus] {
		t.Fatalf("sebelum launch seharusnya dapat Early Access saja: %+v", client.members["dc-pre"])
	}

	// 2. Setelah tanggal launch tiba: SyncNewlyActivated mencopot Early Access dan memasang Plus.
	svc.now = func() time.Time { return afterLaunch }
	svc.SyncNewlyActivated(context.Background(), 25*time.Hour)
	if client.members["dc-pre"][roleEarly] || !client.members["dc-pre"][rolePlus] {
		t.Fatalf("setelah launch seharusnya promosi ke Plus dan copot Early Access: %+v", client.members["dc-pre"])
	}
}
