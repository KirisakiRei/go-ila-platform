package discordnotify

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

type fakeStore struct {
	mu          sync.Mutex
	settings    map[string]string
	broadcasts  []model.DiscordBroadcast
	recapRows   map[string][]repository.DiscordBroadcastView
	recapLogs   map[string]model.DiscordRecapLog
	pendingOut  []repository.DiscordBroadcastView
	notifiedIDs map[string]string
}

func newFakeStore(cfg discord.SignalConfig) *fakeStore {
	raw, _ := json.Marshal(cfg)
	return &fakeStore{
		settings:    map[string]string{discord.SettingKeyConfig: string(raw)},
		recapRows:   map[string][]repository.DiscordBroadcastView{},
		recapLogs:   map[string]model.DiscordRecapLog{},
		notifiedIDs: map[string]string{},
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

func (f *fakeStore) CountSentByCycleOnDate(_ context.Context, dateWIB string) (map[string]int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := map[string]int64{}
	for _, b := range f.broadcasts {
		if b.SentDate == dateWIB {
			if k := discord.CanonicalCycle(b.Htf, b.Ltf); k != "" {
				out[k]++
			}
		}
	}
	return out, nil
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
func (f *fakeStore) ListForRecapDateRange(_ context.Context, startDateWIB, endDateWIB string) ([]repository.DiscordBroadcastView, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []repository.DiscordBroadcastView
	for d, rows := range f.recapRows {
		if d >= startDateWIB && d <= endDateWIB {
			out = append(out, rows...)
		}
	}
	return out, nil
}
func (f *fakeStore) HasRecapLog(_ context.Context, periodType, periodKey string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, ok := f.recapLogs[periodType+"|"+periodKey]
	return ok, nil
}
func (f *fakeStore) RecordRecapLog(_ context.Context, rec *model.DiscordRecapLog) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	key := rec.PeriodType + "|" + rec.PeriodKey
	if _, exists := f.recapLogs[key]; !exists {
		f.recapLogs[key] = *rec
	}
	return nil
}

func (f *fakeStore) ListPendingOutcomeAlerts(_ context.Context, since time.Time, _ int) ([]repository.DiscordBroadcastView, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []repository.DiscordBroadcastView
	for _, r := range f.pendingOut {
		if _, done := f.notifiedIDs[r.ID]; done {
			continue
		}
		if !r.SentAt.Before(since) {
			out = append(out, r)
		}
	}
	return out, nil
}

func (f *fakeStore) MarkOutcomeNotified(_ context.Context, id, outcomeStatus string, _ time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.notifiedIDs[id] = outcomeStatus
	return nil
}

type fakeSender struct {
	mu          sync.Mutex
	embeds      []discord.Embed
	editedIDs   []string
	editedEmbed []discord.Embed
	meta        discord.WebhookMeta
}

func (s *fakeSender) SendEmbed(_ context.Context, _ string, embed discord.Embed) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.embeds = append(s.embeds, embed)
	return "msg-1", nil
}

func (s *fakeSender) SendEmbedWithMeta(_ context.Context, _ string, embed discord.Embed) (discord.SendResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.embeds = append(s.embeds, embed)
	return discord.SendResult{
		MessageID: "msg-entry-1",
		ChannelID: s.meta.ChannelID,
	}, nil
}

func (s *fakeSender) EditEmbed(_ context.Context, _, messageID string, embed discord.Embed) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.editedIDs = append(s.editedIDs, messageID)
	s.editedEmbed = append(s.editedEmbed, embed)
	return nil
}

func (s *fakeSender) FetchWebhookMeta(_ context.Context, _ string) (discord.WebhookMeta, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.meta, nil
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

func TestNotifierRespectsPerCycleLimits(t *testing.T) {
	cfg := discord.SignalConfig{
		Enabled:         true,
		WebhookURLEnc:   "plain:https://discord.com/api/webhooks/1/tok",
		MaxDailySignals: 0, // ikuti limit per cycle saja
		Symbols:         []string{"XAUUSD"},
		Strategies:      []string{"ila-2.0"},
		Cycles:          []string{"H4/M15", "H1/M5"},
		CycleLimits: map[string]int{
			"H4/M15": 1,
			"H1/M5":  2,
		},
	}
	store := newFakeStore(cfg)
	sender := &fakeSender{}
	n := New(store, sender, nil, nil)
	base := time.Date(2026, 12, 9, 10, 0, 0, 0, discord.WIBLocation).UTC()
	n.clock = func() time.Time { return base }

	// H4/M15 BUY -> lolos (1/1)
	n.NotifySignal(&model.Signal{
		SignalID: "c1", Symbol: "XAUUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", Htf: "H4", Ltf: "M15",
		EntryPrice: 2650, StopLoss: 2640, TakeProfit: 2670, RiskReward: 2,
	})
	// H4/M15 SELL -> ditahan (kuota H4/M15 sudah 1/1)
	n.NotifySignal(&model.Signal{
		SignalID: "c2", Symbol: "XAUUSD", Direction: "SELL",
		StrategyVersion: "ila-2.0", Htf: "H4", Ltf: "M15",
		EntryPrice: 2660, StopLoss: 2670, TakeProfit: 2640, RiskReward: 2,
	})
	// H1/M5 BUY -> lolos (1/2)
	n.NotifySignal(&model.Signal{
		SignalID: "c3", Symbol: "XAUUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", Htf: "H1", Ltf: "M5",
		EntryPrice: 2652, StopLoss: 2647, TakeProfit: 2662, RiskReward: 2,
	})
	// H1/M5 SELL -> lolos (2/2)
	n.NotifySignal(&model.Signal{
		SignalID: "c4", Symbol: "XAUUSD", Direction: "SELL",
		StrategyVersion: "ila-2.0", Htf: "H1", Ltf: "M5",
		EntryPrice: 2655, StopLoss: 2660, TakeProfit: 2645, RiskReward: 2,
	})

	n.Close()

	if len(sender.embeds) != 3 {
		t.Fatalf("jumlah embed terkirim = %d, ingin 3 (1 H4/M15 + 2 H1/M5)", len(sender.embeds))
	}
}

func TestNotifierCycleCounterAndOutcomeAlert(t *testing.T) {
	cfg := discord.SignalConfig{
		Enabled:             true,
		WebhookURLEnc:       "plain:https://discord.com/api/webhooks/1/tok",
		MaxDailySignals:     0, // tanpa batas harian
		Symbols:             []string{"XAUUSD"},
		CycleLimits:         map[string]int{"H4/M15": 2},
		OutcomeAlertEnabled: true,
	}
	store := newFakeStore(cfg)
	sender := &fakeSender{
		meta: discord.WebhookMeta{GuildID: "999", ChannelID: "888"},
	}

	n := New(store, sender, nil, nil)
	base := time.Date(2026, 12, 9, 10, 0, 0, 0, discord.WIBLocation).UTC()
	n.clock = func() time.Time { return base }

	n.NotifySignal(&model.Signal{
		SignalID: "sig-a", Symbol: "XAUUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", Htf: "H4", Ltf: "M15",
		EntryPrice: 2650, StopLoss: 2640, TakeProfit: 2670, RiskReward: 2,
	})
	n.NotifySignal(&model.Signal{
		SignalID: "sig-b", Symbol: "XAUUSD", Direction: "SELL",
		StrategyVersion: "ila-2.0", Htf: "H4", Ltf: "M15",
		EntryPrice: 2660, StopLoss: 2670, TakeProfit: 2640, RiskReward: 2,
	})
	n.Close()

	if len(sender.embeds) != 2 {
		t.Fatalf("embed entry terkirim = %d, ingin 2", len(sender.embeds))
	}
	// Pastikan entry 1 dan entry 2 menampilkan 1/2 dan 2/2 pada field Sinyal Cycle
	findField := func(e discord.Embed, name string) string {
		for _, f := range e.Fields {
			if f.Name == name {
				return f.Value
			}
		}
		return ""
	}
	if got := findField(sender.embeds[0], "Sinyal Cycle"); got != "`1/2`" {
		t.Fatalf("entry #1 Sinyal Cycle = %q, ingin `1/2`", got)
	}
	if got := findField(sender.embeds[1], "Sinyal Cycle"); got != "`2/2`" {
		t.Fatalf("entry #2 Sinyal Cycle = %q, ingin `2/2`", got)
	}
	if got := findField(sender.embeds[0], "Kuota Harian"); got != "" {
		t.Fatalf("saat MaxDailySignals=0, Kuota Harian tidak boleh muncul, dapat %q", got)
	}

	// Simulasikan sig-a kena TP -> alert outcome terkirim + entry lama di-edit
	closedAt := base.Add(2*time.Hour + 15*time.Minute)
	store.pendingOut = []repository.DiscordBroadcastView{{
		ID:              "bc-1",
		SignalID:        "sig-a",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		EntryPrice:      2650,
		StopLoss:        2640,
		TakeProfit:      2670,
		RiskReward:      2.0,
		DailySeq:        1,
		CycleSeq:        1,
		CycleLimit:      2,
		MessageID:       "msg-entry-1",
		ChannelID:       "888",
		GuildID:         "999",
		SentAt:          base,
		EvalStatus:      model.EvalTP,
		EvalRLower:      2.0,
		EvalAt:          &closedAt,
	}}

	// Jika toggle dimatikan -> tidak mengirim outcome alert
	cfgOff := cfg
	cfgOff.OutcomeAlertEnabled = false
	rawOff, _ := json.Marshal(cfgOff)
	store.settings[discord.SettingKeyConfig] = string(rawOff)
	n.cachedExp = time.Time{}
	n.MaybeSendOutcomeUpdates(context.Background())
	if len(sender.embeds) != 2 {
		t.Fatalf("saat OutcomeAlertEnabled=false tidak boleh mengirim alert TP/SL, total=%d", len(sender.embeds))
	}

	// Nyalakan kembali toggle -> kirim 1 alert TP + edit 1 kartu entry + idempoten
	rawOn, _ := json.Marshal(cfg)
	store.settings[discord.SettingKeyConfig] = string(rawOn)
	n.cachedExp = time.Time{}
	n.MaybeSendOutcomeUpdates(context.Background())
	n.MaybeSendOutcomeUpdates(context.Background()) // idempoten

	if len(sender.embeds) != 3 {
		t.Fatalf("total embed = %d, ingin 3 (2 entry + 1 TP alert)", len(sender.embeds))
	}
	if len(sender.editedIDs) != 1 || sender.editedIDs[0] != "msg-entry-1" {
		t.Fatalf("editedIDs = %v, ingin [msg-entry-1]", sender.editedIDs)
	}
	if store.notifiedIDs["bc-1"] != model.EvalTP {
		t.Fatalf("status tertandai = %q, ingin %q", store.notifiedIDs["bc-1"], model.EvalTP)
	}
}

type fakeFullSender struct {
	fakeSender
	botEnabled  bool
	attachments []*discord.Attachment
	reactions   []string
}

func (s *fakeFullSender) SendEmbedWithAttachment(_ context.Context, _ string, embed discord.Embed, att *discord.Attachment) (discord.SendResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.embeds = append(s.embeds, embed)
	s.attachments = append(s.attachments, att)
	return discord.SendResult{
		MessageID: "msg-chart-1",
		ChannelID: s.meta.ChannelID,
	}, nil
}

func (s *fakeFullSender) HasBotToken() bool { return s.botEnabled }

func (s *fakeFullSender) AddRunningReactions(_ context.Context, channelID, messageID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reactions = append(s.reactions, channelID+":"+messageID+":RUN")
	return nil
}

func (s *fakeFullSender) AddOutcomeReactions(_ context.Context, channelID, messageID, outcomeStatus string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reactions = append(s.reactions, channelID+":"+messageID+":"+outcomeStatus)
	return nil
}

func TestNotifierChartAttachmentAndReactionOnlyOutcome(t *testing.T) {
	cfg := discord.SignalConfig{
		Enabled:             true,
		WebhookURLEnc:       "plain:https://discord.com/api/webhooks/1/tok",
		MaxDailySignals:     0,
		Symbols:             []string{"XAUUSD"},
		CycleLimits:         map[string]int{"H1/M5": 2},
		OutcomeAlertEnabled: false, // reaction-only mode lewat bot ILA AI
	}
	store := newFakeStore(cfg)
	sender := &fakeFullSender{
		fakeSender: fakeSender{meta: discord.WebhookMeta{GuildID: "999", ChannelID: "888"}},
		botEnabled: true,
	}

	n := New(store, sender, nil, nil)
	base := time.Date(2026, 12, 10, 13, 5, 0, 0, time.UTC)
	n.clock = func() time.Time { return base }
	n.SetCandleFetcher(func(_ context.Context, _, _, tf string, _ int) ([]market.Candle, error) {
		step := 5 * time.Minute
		if tf == "H1" {
			step = time.Hour
		}
		out := make([]market.Candle, 10)
		for i := range out {
			out[i] = market.Candle{
				Time:  base.Add(-time.Duration(10-i) * step).Unix(),
				Open:  3780 + float64(i),
				High:  3782 + float64(i),
				Low:   3779 + float64(i),
				Close: 3781 + float64(i),
			}
		}
		return out, nil
	})

	n.NotifySignal(&model.Signal{
		SignalID: "sig-chart", Symbol: "XAUUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", FeedSource: "FOREXCOM", Htf: "H1", Ltf: "M5",
		EntryPrice: 3785.26, StopLoss: 3773.08, TakeProfit: 3809.62, RiskReward: 2.0,
		PublishedAt: base,
	})
	n.Close()

	if len(sender.attachments) != 1 || sender.attachments[0] == nil || len(sender.attachments[0].Data) == 0 {
		t.Fatalf("lampiran chart PNG harus terkirim, dapat %d", len(sender.attachments))
	}

	// Simulasikan kena TP saat OutcomeAlertEnabled=false -> tetap react 🇹 🇵 tanpa spam embed baru.
	store.pendingOut = []repository.DiscordBroadcastView{{
		ID:         "bc-chart",
		SignalID:   "sig-chart",
		Symbol:     "XAUUSD",
		MessageID:  "msg-chart-1",
		ChannelID:  "888",
		SentAt:     base,
		EvalStatus: model.EvalTP,
	}}
	n.MaybeSendOutcomeUpdates(context.Background())
	n.MaybeSendOutcomeUpdates(context.Background()) // idempoten

	if len(sender.embeds) != 1 {
		t.Fatalf("mode reaction-only tidak boleh kirim embed follow-up baru, total=%d", len(sender.embeds))
	}
	if len(sender.reactions) != 2 || sender.reactions[0] != "888:msg-chart-1:RUN" || sender.reactions[1] != "888:msg-chart-1:TP" {
		t.Fatalf("reactions = %v, ingin [888:msg-chart-1:RUN 888:msg-chart-1:TP]", sender.reactions)
	}
	if store.notifiedIDs["bc-chart"] != model.EvalTP {
		t.Fatalf("status tertandai = %q, ingin TP", store.notifiedIDs["bc-chart"])
	}
}

func TestNotifierPeriodicRecapsAndIdempotency(t *testing.T) {
	cfg := discord.SignalConfig{
		Enabled:       true,
		WebhookURLEnc: "plain:https://discord.com/api/webhooks/1/tok",
		RecapEnabled:  true,
		RecapHourWIB:  6,
	}
	store := newFakeStore(cfg)
	// Data sinyal pada 31 Des 2026 (masuk Daily, Monthly Des 2026, Quarterly Q4 2026, Yearly 2026).
	store.recapRows["2026-12-31"] = []repository.DiscordBroadcastView{
		{
			ID: "bc-1", SignalID: "sig-1", Symbol: "XAUUSD", Direction: "BUY",
			Htf: "H4", Ltf: "M15", RiskReward: 2, SentDate: "2026-12-31",
			EvalStatus: model.EvalTP, EvalRLower: 2,
		},
		{
			ID: "bc-2", SignalID: "sig-2", Symbol: "BTCUSDT", Direction: "SELL",
			Htf: "H1", Ltf: "M5", RiskReward: 2, SentDate: "2026-12-31",
			EvalStatus: model.EvalSL, EvalRLower: -1,
		},
	}
	sender := &fakeSender{}
	n := New(store, sender, nil, nil)
	defer n.Close()

	// 1 Januari 2027 jam 06:10 WIB -> jatuh tempo Daily + Monthly + Quarterly + Yearly (4 embed).
	n.clock = func() time.Time { return time.Date(2027, 1, 1, 6, 10, 0, 0, discord.WIBLocation) }
	n.MaybeSendDailyRecap(context.Background())
	// Panggilan kedua harus idempoten (0 embed tambahan).
	n.MaybeSendDailyRecap(context.Background())

	if len(sender.embeds) != 4 {
		t.Fatalf("diharapkan 4 embed rekap (daily+monthly+quarterly+yearly), dapat %d", len(sender.embeds))
	}
	for _, key := range []string{"daily|2026-12-31", "monthly|2026-12", "quarterly|2026-Q4", "yearly|2026"} {
		rec, ok := store.recapLogs[key]
		if !ok {
			t.Fatalf("arsip discord_recap_log %s tidak tercatat", key)
		}
		if rec.TotalSignals != 2 || rec.TPCount != 1 || rec.SLCount != 1 || rec.NetR != 1 {
			t.Fatalf("snapshot arsip %s salah: %+v", key, rec)
		}
	}
}
