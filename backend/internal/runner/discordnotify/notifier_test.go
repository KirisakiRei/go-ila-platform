package discordnotify

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

type fakeStore struct {
	mu         sync.Mutex
	settings   map[string]string
	broadcasts []model.DiscordBroadcast
	recapRows  map[string][]repository.DiscordBroadcastView
}

func newFakeStore(cfg discord.SignalConfig) *fakeStore {
	raw, _ := json.Marshal(cfg)
	return &fakeStore{
		settings:  map[string]string{discord.SettingKeyConfig: string(raw)},
		recapRows: map[string][]repository.DiscordBroadcastView{},
	}
}

func (f *fakeStore) LoadSetting(_ context.Context, key string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.settings[key], nil
}

func (f *fakeStore) SaveSetting(_ context.Context, key, value, _, _ string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.settings[key] = value
	return nil
}

func (f *fakeStore) CountSentOnDate(_ context.Context, dateWIB string) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var n int64
	for _, b := range f.broadcasts {
		if b.SentDate == dateWIB {
			n++
		}
	}
	return n, nil
}

func (f *fakeStore) HasBroadcast(_ context.Context, signalID string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, b := range f.broadcasts {
		if b.SignalID == signalID {
			return true, nil
		}
	}
	return false, nil
}

func (f *fakeStore) HasRecentDuplicate(_ context.Context, symbol, direction, strategy, htf, ltf string, since time.Time) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	target := discord.CanonicalCycle(htf, ltf)
	for _, b := range f.broadcasts {
		if b.Symbol == symbol && b.Direction == direction && b.StrategyVersion == strategy &&
			!b.SentAt.Before(since) && discord.CanonicalCycle(b.Htf, b.Ltf) == target {
			return true, nil
		}
	}
	return false, nil
}

func (f *fakeStore) RecordBroadcast(_ context.Context, rec *model.DiscordBroadcast) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.broadcasts = append(f.broadcasts, *rec)
	return nil
}

func (f *fakeStore) ListForRecapDate(_ context.Context, dateWIB string) ([]repository.DiscordBroadcastView, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.recapRows[dateWIB], nil
}

type fakeSender struct {
	mu     sync.Mutex
	embeds []discord.Embed
}

func (s *fakeSender) SendEmbed(_ context.Context, _ string, embed discord.Embed) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.embeds = append(s.embeds, embed)
	return "msg-1", nil
}

func TestNotifierRespectsDailyQuotaAndCrossFeedDedup(t *testing.T) {
	cfg := discord.SignalConfig{
		Enabled:         true,
		WebhookURLEnc:   "plain:https://discord.com/api/webhooks/1/tok",
		MaxDailySignals: 2,
		Symbols:         []string{"XAUUSD", "EURUSD", "GBPUSD"},
		Strategies:      []string{"ila-2.0"},
		Cycles:          []string{"H4/M15"},
	}
	store := newFakeStore(cfg)
	sender := &fakeSender{}
	n := New(store, sender, nil, nil)
	n.clock = func() time.Time { return time.Date(2026, 12, 9, 10, 0, 0, 0, discord.WIBLocation).UTC() }

	// 1) XAUUSD dari FOREXCOM -> terkirim
	n.NotifySignal(&model.Signal{
		SignalID: "sig-1", Symbol: "XAUUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", FeedSource: "FOREXCOM", Htf: "H4", Ltf: "M15",
		EntryPrice: 2650, StopLoss: 2640, TakeProfit: 2670, RiskReward: 2,
	})
	// 2) XAUUSD dari ICMARKETS pada waktu sama -> ditahan (dedup lintas feed)
	n.NotifySignal(&model.Signal{
		SignalID: "sig-2", Symbol: "XAUUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", FeedSource: "ICMARKETS", Htf: "H4", Ltf: "M15",
		EntryPrice: 2650.2, StopLoss: 2640.2, TakeProfit: 2670.2, RiskReward: 2,
	})
	// 3) EURUSD -> terkirim (mencapai kuota 2/2)
	n.NotifySignal(&model.Signal{
		SignalID: "sig-3", Symbol: "EURUSD", Direction: "SELL",
		StrategyVersion: "ila-2.0", FeedSource: "FOREXCOM", Htf: "H4", Ltf: "M15",
		EntryPrice: 1.085, StopLoss: 1.088, TakeProfit: 1.079, RiskReward: 2,
	})
	// 4) GBPUSD -> ditahan (melebihi kuota 2/hari)
	n.NotifySignal(&model.Signal{
		SignalID: "sig-4", Symbol: "GBPUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", FeedSource: "FOREXCOM", Htf: "H4", Ltf: "M15",
		EntryPrice: 1.27, StopLoss: 1.265, TakeProfit: 1.28, RiskReward: 2,
	})

	n.Close()

	if len(sender.embeds) != 2 {
		t.Fatalf("jumlah embed terkirim = %d, ingin 2 (dedup lintas feed + kuota harian)", len(sender.embeds))
	}
}

func TestMaybeSendDailyRecapOncePerDate(t *testing.T) {
	cfg := discord.SignalConfig{
		Enabled:       true,
		WebhookURLEnc: "plain:https://discord.com/api/webhooks/1/tok",
		RecapEnabled:  true,
		RecapHourWIB:  6,
	}
	store := newFakeStore(cfg)
	store.recapRows["2026-12-08"] = []repository.DiscordBroadcastView{
		{Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", RiskReward: 2, EvalStatus: model.EvalTP, EvalRLower: 2},
	}
	sender := &fakeSender{}
	n := New(store, sender, nil, nil)
	defer n.Close()

	// Jam 05:30 WIB -> belum waktunya rekap.
	n.clock = func() time.Time { return time.Date(2026, 12, 9, 5, 30, 0, 0, discord.WIBLocation).UTC() }
	n.MaybeSendDailyRecap(context.Background())
	if len(sender.embeds) != 0 {
		t.Fatal("seharusnya belum mengirim rekap sebelum jam jadwal WIB")
	}

	// Jam 06:05 WIB -> kirim sekali saja meski dipanggil berulang.
	n.clock = func() time.Time { return time.Date(2026, 12, 9, 6, 5, 0, 0, discord.WIBLocation).UTC() }
	n.MaybeSendDailyRecap(context.Background())
	n.MaybeSendDailyRecap(context.Background())
	if len(sender.embeds) != 1 {
		t.Fatalf("rekap harus terkirim tepat 1 kali, dapat %d", len(sender.embeds))
	}
}
