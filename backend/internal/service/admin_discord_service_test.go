package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

type memDiscordStore struct {
	settings map[string]string
	sent     int64
	recent   []repository.DiscordBroadcastView
}

func (m *memDiscordStore) LoadSetting(_ context.Context, key string) (string, error) {
	return m.settings[key], nil
}

func (m *memDiscordStore) SaveSetting(_ context.Context, key, value, _, _ string) error {
	m.settings[key] = value
	return nil
}

func (m *memDiscordStore) CountSentOnDate(_ context.Context, _ string) (int64, error) {
	return m.sent, nil
}

func (m *memDiscordStore) CountSentByCycleOnDate(_ context.Context, _ string) (map[string]int64, error) {
	return map[string]int64{}, nil
}

func (m *memDiscordStore) ListForRecapDate(_ context.Context, _ string) ([]repository.DiscordBroadcastView, error) {
	return m.recent, nil
}

func (m *memDiscordStore) ListRecent(_ context.Context, _ int) ([]repository.DiscordBroadcastView, error) {
	return m.recent, nil
}

func (m *memDiscordStore) ListBroadcastsPaged(_ context.Context, filter repository.DiscordBroadcastFilter) ([]repository.DiscordBroadcastView, int64, error) {
	filtered := make([]repository.DiscordBroadcastView, 0, len(m.recent))
	sym := strings.ToUpper(strings.TrimSpace(filter.Symbol))
	st := strings.ToUpper(strings.TrimSpace(filter.EvalStatus))
	for _, r := range m.recent {
		if sym != "" && strings.ToUpper(r.Symbol) != sym {
			continue
		}
		ev := strings.ToUpper(strings.TrimSpace(r.EvalStatus))
		switch st {
		case "TP", "SL", "NO_ENTRY":
			if ev != st {
				continue
			}
		case "RUNNING":
			if ev == "TP" || ev == "SL" || ev == "NO_ENTRY" {
				continue
			}
		}
		filtered = append(filtered, r)
	}
	total := int64(len(filtered))
	start := (filter.Page - 1) * filter.PerPage
	if start < 0 || start >= len(filtered) {
		return []repository.DiscordBroadcastView{}, total, nil
	}
	end := start + filter.PerPage
	if end > len(filtered) {
		end = len(filtered)
	}
	return filtered[start:end], total, nil
}

type fakeDiscordSender struct {
	embeds []discord.Embed
}

func (f *fakeDiscordSender) SendEmbed(_ context.Context, _ string, embed discord.Embed) (string, error) {
	f.embeds = append(f.embeds, embed)
	return "m1", nil
}

func TestAdminDiscordServiceUpdateAndTests(t *testing.T) {
	store := &memDiscordStore{settings: map[string]string{}}
	sender := &fakeDiscordSender{}
	svc := NewAdminDiscordService(store, nil, sender, nil, nil)
	actor := AdminActor{ID: "admin-1", RequestID: "req-1"}

	// Menyalakan tanpa webhook harus ditolak.
	if _, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		Enabled:         true,
		MaxDailySignals: 3,
		RecapHourWIB:    6,
	}); err == nil {
		t.Fatal("seharusnya ditolak saat enabled=true tanpa webhook")
	}

	// Host non-Discord harus ditolak (anti-SSRF).
	if _, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		Enabled:         true,
		WebhookURL:      "https://evil.test/api/webhooks/1/tok",
		MaxDailySignals: 3,
		RecapHourWIB:    6,
	}); err == nil {
		t.Fatal("host selain discord.com seharusnya ditolak")
	}

	// Simpan konfigurasi valid.
	res, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		Enabled:         true,
		WebhookURL:      "https://discord.com/api/webhooks/123456/supersecrettoken",
		MaxDailySignals: 3,
		Symbols:         []string{"xauusd", "eurusd"},
		Strategies:      []string{"ILA-2.0"},
		Cycles:          []string{"4H/15M"},
		CycleLimits:     map[string]int{"4H/15M": 2},
		RecapEnabled:    true,
		RecapHourWIB:    6,
	})
	if err != nil {
		t.Fatalf("UpdateConfig gagal: %v", err)
	}
	if !res.HasWebhook || strings.Contains(res.WebhookURLMasked, "supersecrettoken") {
		t.Fatalf("webhook tidak dimasking dengan benar: %+v", res)
	}
	if len(res.Cycles) != 1 || res.Cycles[0] != "H4/M15" || res.CycleLimits["H4/M15"] != 2 {
		t.Fatalf("cycle atau cycle_limits tidak dinormalisasi: %+v", res)
	}

	// Kirim test signal & test recap.
	if err := svc.SendTestSignal(context.Background(), actor); err != nil {
		t.Fatalf("SendTestSignal gagal: %v", err)
	}
	if err := svc.SendTestRecap(context.Background(), actor); err != nil {
		t.Fatalf("SendTestRecap gagal: %v", err)
	}
	if len(sender.embeds) != 2 {
		t.Fatalf("jumlah embed terkirim = %d, ingin 2", len(sender.embeds))
	}

	// Update tanpa mengirim webhook_url baru harus mempertahankan webhook lama.
	res2, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		Enabled:         false,
		MaxDailySignals: 5,
		RecapEnabled:    true,
		RecapHourWIB:    22,
	})
	if err != nil || !res2.HasWebhook || res2.MaxDailySignals != 5 {
		t.Fatalf("webhook lama tidak boleh hilang saat update filter: res=%+v err=%v", res2, err)
	}

	// Pastikan riwayat juga terbaca dengan benar.
	store.recent = []repository.DiscordBroadcastView{
		{ID: "b1", SignalID: "s1", Symbol: "XAUUSD", Direction: "BUY", SentAt: time.Now().UTC(), EvalStatus: model.EvalTP, EvalRLower: 2},
	}
	got, err := svc.GetConfig(context.Background())
	if err != nil || len(got.RecentBroadcasts) != 1 {
		t.Fatalf("GetConfig recent gagal: %+v err=%v", got, err)
	}
}

type fakeRichDiscordSender struct {
	fakeDiscordSender
	attCount int
	reacted  []string
}

func (f *fakeRichDiscordSender) SendEmbedWithAttachment(_ context.Context, _ string, embed discord.Embed, att *discord.Attachment) (discord.SendResult, error) {
	f.embeds = append(f.embeds, embed)
	if att != nil && len(att.Data) > 0 {
		f.attCount++
	}
	return discord.SendResult{MessageID: "msg-test-1", ChannelID: "ch-test-1"}, nil
}

func (f *fakeRichDiscordSender) HasBotToken() bool { return true }

func (f *fakeRichDiscordSender) AddRunningReactions(_ context.Context, channelID, messageID string) error {
	f.reacted = append(f.reacted, channelID+":"+messageID)
	return nil
}

func TestAdminDiscordTestSignalSendsChartAndRunningReaction(t *testing.T) {
	store := &memDiscordStore{settings: map[string]string{
		discord.SettingKeyConfig: `{"enabled":true,"webhook_url_enc":"plain:https://discord.com/api/webhooks/1/tok","symbols":["XAUUSD"]}`,
	}}
	sender := &fakeRichDiscordSender{}
	svc := NewAdminDiscordService(store, nil, sender, nil, nil)
	if err := svc.SendTestSignal(context.Background(), AdminActor{ID: "admin-1"}); err != nil {
		t.Fatalf("SendTestSignal gagal: %v", err)
	}
	if sender.attCount != 1 {
		t.Fatalf("chart PNG attachment tidak terkirim: attCount=%d", sender.attCount)
	}
	if len(sender.reacted) != 1 || sender.reacted[0] != "ch-test-1:msg-test-1" {
		t.Fatalf("reaction running tidak dipasang pada test signal: %v", sender.reacted)
	}
}

func TestAdminDiscordService_AIQuotaSettingsDefaultsAndUpdates(t *testing.T) {
	// Config lama tanpa field ai_* harus otomatis mendapat nilai bawaan (5 jam / 200 / 15 / 20s).
	store := &memDiscordStore{settings: map[string]string{
		discord.SettingKeyConfig: `{"enabled":false,"max_daily_signals":3,"symbols":["XAUUSD"],"recap_enabled":true,"recap_hour_wib":6}`,
	}}
	svc := NewAdminDiscordService(store, nil, &fakeDiscordSender{}, nil, nil)
	actor := AdminActor{ID: "admin-1", RequestID: "req-ai-1"}

	got, err := svc.GetConfig(context.Background())
	if err != nil {
		t.Fatalf("GetConfig gagal: %v", err)
	}
	if got.AIWindowHours != 5 || got.AIWindowLimit != 200 || got.AIUserWindowLimit != 15 || got.AIUserCooldownSec != 20 {
		t.Fatalf("default kuota AI tidak sesuai: %+v", got)
	}

	// Admin bisa mengubah ke nilai baru termasuk ai_user_window_limit = 0 (nonaktif batas pribadi).
	hours, limit, userLimit, cooldown := 4, 150, 0, 30
	updated, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		Enabled:           false,
		MaxDailySignals:   3,
		RecapEnabled:      true,
		RecapHourWIB:      6,
		AIWindowHours:     &hours,
		AIWindowLimit:     &limit,
		AIUserWindowLimit: &userLimit,
		AIUserCooldownSec: &cooldown,
	})
	if err != nil {
		t.Fatalf("UpdateConfig kuota AI gagal: %v", err)
	}
	if updated.AIWindowHours != 4 || updated.AIWindowLimit != 150 || updated.AIUserWindowLimit != 0 || updated.AIUserCooldownSec != 30 {
		t.Fatalf("hasil update kuota AI tidak sesuai: %+v", updated)
	}

	// Update field lain tanpa mengirim field ai_* harus mempertahankan nilai terakhir.
	preserved, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		Enabled:         false,
		MaxDailySignals: 4,
		RecapEnabled:    true,
		RecapHourWIB:    7,
	})
	if err != nil {
		t.Fatalf("UpdateConfig preserve gagal: %v", err)
	}
	if preserved.AIWindowHours != 4 || preserved.AIWindowLimit != 150 || preserved.AIUserWindowLimit != 0 || preserved.AIUserCooldownSec != 30 {
		t.Fatalf("nilai kuota AI tertimpa saat field di-omit: %+v", preserved)
	}
}

func TestAdminDiscordService_BroadcastsPaged(t *testing.T) {
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	store := &memDiscordStore{
		settings: map[string]string{},
		recent: []repository.DiscordBroadcastView{
			{ID: "b1", SignalID: "s1", Symbol: "XAUUSD", EvalStatus: "TP", EvalRLower: 2.0, SentAt: now},
			{ID: "b2", SignalID: "s2", Symbol: "XAUUSD", EvalStatus: "", SentAt: now.Add(-time.Hour)},
			{ID: "b3", SignalID: "s3", Symbol: "EURUSD", EvalStatus: "SL", SentAt: now.Add(-2 * time.Hour)},
			{ID: "b4", SignalID: "s4", Symbol: "XAUUSD", EvalStatus: "TP", EvalRLower: 2.5, SentAt: now.Add(-3 * time.Hour)},
		},
	}
	svc := NewAdminDiscordService(store, nil, &fakeDiscordSender{}, nil, nil)

	items, meta, err := svc.BroadcastsPaged(context.Background(), repository.DiscordBroadcastFilter{
		Symbol:     "xauusd",
		EvalStatus: "TP",
		Page:       1,
		PerPage:    1,
	})
	if err != nil {
		t.Fatalf("BroadcastsPaged gagal: %v", err)
	}
	if len(items) != 1 || items[0].ID != "b1" {
		t.Fatalf("hasil halaman 1 tidak sesuai: %+v", items)
	}
	if meta.TotalItems != 2 || meta.TotalPages != 2 || meta.CurrentPage != 1 || meta.PerPage != 1 {
		t.Fatalf("metadata paginasi tidak sesuai: %+v", meta)
	}

	running, runMeta, err := svc.BroadcastsPaged(context.Background(), repository.DiscordBroadcastFilter{
		EvalStatus: "RUNNING",
		Page:       1,
		PerPage:    10,
	})
	if err != nil {
		t.Fatalf("BroadcastsPaged RUNNING gagal: %v", err)
	}
	if len(running) != 1 || running[0].ID != "b2" || runMeta.TotalItems != 1 {
		t.Fatalf("filter RUNNING tidak sesuai: items=%+v meta=%+v", running, runMeta)
	}
}

type fakeDiscordRoleBulkSyncer struct {
	report *dto.DiscordRoleSyncReport
	called int
}

func (f *fakeDiscordRoleBulkSyncer) SyncUser(context.Context, string)          {}
func (f *fakeDiscordRoleBulkSyncer) RevokeDiscordUser(context.Context, string) {}
func (f *fakeDiscordRoleBulkSyncer) SyncAllLinked(context.Context) (*dto.DiscordRoleSyncReport, error) {
	f.called++
	return f.report, nil
}

func TestAdminDiscordService_RoleSyncConfigAndBulkSync(t *testing.T) {
	store := &memDiscordStore{settings: map[string]string{}}
	svc := NewAdminDiscordService(store, nil, &fakeDiscordSender{}, nil, nil)
	actor := AdminActor{ID: "admin-1", RequestID: "req-role-1"}

	// Role ID tidak valid (bukan snowflake 17-20 digit) harus ditolak.
	enabled := true
	if _, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		MaxDailySignals: 3,
		RecapHourWIB:    6,
		RoleSyncEnabled: &enabled,
		TierRoleIDs: map[string]string{
			"plus": "abc-not-snowflake",
		},
	}); err == nil {
		t.Fatal("Role ID bukan snowflake seharusnya ditolak")
	}

	// Simpan role_sync_enabled dan tier_role_ids yang valid.
	res, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		MaxDailySignals: 3,
		RecapHourWIB:    6,
		RoleSyncEnabled: &enabled,
		TierRoleIDs: map[string]string{
			"early_access": "1585989428290256977",
			"basic":        "1585961424872542308",
			"plus":         "1585961421177364511",
			"pioneer":      "1544667738411372565",
		},
	})
	if err != nil {
		t.Fatalf("UpdateConfig role tier gagal: %v", err)
	}
	if !res.RoleSyncEnabled || res.TierRoleIDs["early_access"] != "1585989428290256977" || res.TierRoleIDs["plus"] != "1585961421177364511" || res.TierRoleIDs["basic"] != "1585961424872542308" {
		t.Fatalf("role tier tidak tersimpan dengan benar: %+v", res)
	}

	// Update field lain tanpa mengirim role_sync_enabled/tier_role_ids harus mempertahankan nilai lama.
	preserved, err := svc.UpdateConfig(context.Background(), actor, dto.UpdateDiscordSignalConfigRequest{
		MaxDailySignals: 5,
		RecapHourWIB:    7,
	})
	if err != nil {
		t.Fatalf("UpdateConfig preserve role tier gagal: %v", err)
	}
	if !preserved.RoleSyncEnabled || preserved.TierRoleIDs["pioneer"] != "1544667738411372565" {
		t.Fatalf("role tier hilang saat field di-omit: %+v", preserved)
	}

	// Tanpa roleSyncer terpasang, SyncDiscordRoles mengembalikan error.
	if _, err := svc.SyncDiscordRoles(context.Background(), actor); err == nil {
		t.Fatal("seharusnya gagal bila roleSyncer belum dipasang")
	}

	// Pasang fake bulk syncer dan pastikan laporan diteruskan.
	fakeSyncer := &fakeDiscordRoleBulkSyncer{
		report: &dto.DiscordRoleSyncReport{TotalLinked: 10, Synced: 8, Updated: 3, SkippedNotMember: 2},
	}
	svc.(interface{ SetRoleSyncer(DiscordRoleBulkSyncer) }).SetRoleSyncer(fakeSyncer)
	report, err := svc.SyncDiscordRoles(context.Background(), actor)
	if err != nil {
		t.Fatalf("SyncDiscordRoles gagal: %v", err)
	}
	if fakeSyncer.called != 1 || report.TotalLinked != 10 || report.Updated != 3 {
		t.Fatalf("laporan sync massal tidak sesuai: %+v", report)
	}
}
