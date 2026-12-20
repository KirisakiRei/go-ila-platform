package discordnotify

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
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
func (f *fakeStore) ListCarryOverClosedInRange(_ context.Context, startDateWIB, endDateWIB string) ([]repository.DiscordBroadcastView, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []repository.DiscordBroadcastView
	for d, rows := range f.recapRows {
		if d >= startDateWIB {
			continue
		}
		for _, r := range rows {
			st := strings.ToUpper(strings.TrimSpace(r.EvalStatus))
			if st != model.EvalTP && st != model.EvalSL {
				continue
			}
			var closedAt time.Time
			if r.EvalAt != nil && !r.EvalAt.IsZero() {
				closedAt = *r.EvalAt
			} else if r.OutcomeNotifiedAt != nil && !r.OutcomeNotifiedAt.IsZero() {
				closedAt = *r.OutcomeNotifiedAt
			} else {
				continue
			}
			closedDay := discord.TradingDateKey(closedAt)
			if closedDay >= startDateWIB && closedDay <= endDateWIB {
				out = append(out, r)
			}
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

func (f *fakeStore) ListOpenRecapLogs(_ context.Context, since time.Time, _ int) ([]model.DiscordRecapLog, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []model.DiscordRecapLog
	for _, rec := range f.recapLogs {
		if rec.RunningCount > 0 && !rec.SentAt.Before(since) {
			out = append(out, rec)
		}
	}
	return out, nil
}

func (f *fakeStore) UpdateRecapLog(_ context.Context, rec *model.DiscordRecapLog) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	key := rec.PeriodType + "|" + rec.PeriodKey
	prev := f.recapLogs[key]
	updated := *rec
	if updated.MessageID == "" {
		updated.MessageID = prev.MessageID
	}
	if updated.SentAt.IsZero() {
		updated.SentAt = prev.SentAt
	}
	f.recapLogs[key] = updated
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
	editErrByID map[string]error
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
	if err, ok := s.editErrByID[messageID]; ok {
		return err
	}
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

func TestNotifierAutoRefreshOpenDailyWeeklyMonthlyRecapsAndLongSwing(t *testing.T) {
	cfg := discord.SignalConfig{
		Enabled:       true,
		WebhookURLEnc: "plain:https://discord.com/api/webhooks/1/tok",
		RecapEnabled:  true,
		RecapHourWIB:  6,
	}
	store := newFakeStore(cfg)
	// Simulasi 14 Des Call #03 (W/H4) yang baru TP 14 hari kemudian (> 7 hari lookback lama).
	sentAt := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	now := time.Date(2026, 12, 28, 8, 0, 0, 0, time.UTC)

	store.recapRows["2026-12-14"] = []repository.DiscordBroadcastView{
		{ID: "bc-1", SignalID: "sig-1", Symbol: "XAUUSD", Direction: "BUY", Htf: "M15", Ltf: "M1", RiskReward: 2, SentDate: "2026-12-14", EvalStatus: model.EvalTP, EvalRLower: 2},
		{ID: "bc-2", SignalID: "sig-2", Symbol: "XAUUSD", Direction: "BUY", Htf: "M15", Ltf: "M1", RiskReward: 2, SentDate: "2026-12-14", EvalStatus: model.EvalSL, EvalRLower: -1},
		{ID: "bc-3", SignalID: "sig-3", Symbol: "XAUUSD", Direction: "SELL", Htf: "W", Ltf: "H4", RiskReward: 2, SentDate: "2026-12-14", EvalStatus: model.EvalRunning},
	}
	store.recapLogs["daily|2026-12-14"] = model.DiscordRecapLog{
		PeriodType: model.RecapPeriodDaily, PeriodKey: "2026-12-14",
		StartDate: "2026-12-14", EndDate: "2026-12-14",
		TotalSignals: 3, TPCount: 1, SLCount: 1, RunningCount: 1, NetR: 1,
		MessageID: "msg-daily-14", SentAt: sentAt.Add(11 * time.Hour),
	}
	store.recapLogs["weekly|2026-W51"] = model.DiscordRecapLog{
		PeriodType: model.RecapPeriodWeekly, PeriodKey: "2026-W51",
		StartDate: "2026-12-14", EndDate: "2026-12-19",
		TotalSignals: 3, TPCount: 1, SLCount: 1, RunningCount: 1, NetR: 1,
		MessageID: "msg-weekly-51", SentAt: sentAt.Add(5 * 24 * time.Hour),
	}
	store.recapLogs["monthly|2026-12"] = model.DiscordRecapLog{
		PeriodType: model.RecapPeriodMonthly, PeriodKey: "2026-12",
		StartDate: "2026-12-01", EndDate: "2026-12-31",
		TotalSignals: 3, TPCount: 1, SLCount: 1, RunningCount: 1, NetR: 1,
		MessageID: "msg-monthly-12", SentAt: sentAt.Add(10 * 24 * time.Hour),
	}
	// Juga taruh satu rekap dengan pesan Discord yang sudah dihapus (HTTP 404) agar DB tetap sinkron.
	store.recapRows["2026-12-15"] = []repository.DiscordBroadcastView{
		{ID: "bc-4", SignalID: "sig-4", Symbol: "XAUUSD", Direction: "SELL", Htf: "H4", Ltf: "M15", RiskReward: 2, SentDate: "2026-12-15", EvalStatus: model.EvalTP, EvalRLower: 2},
	}
	store.recapLogs["daily|2026-12-15"] = model.DiscordRecapLog{
		PeriodType: model.RecapPeriodDaily, PeriodKey: "2026-12-15",
		StartDate: "2026-12-15", EndDate: "2026-12-15",
		TotalSignals: 1, TPCount: 0, SLCount: 0, RunningCount: 1, NetR: 0,
		MessageID: "msg-deleted-404", SentAt: sentAt.Add(35 * time.Hour),
	}

	sender := &fakeSender{
		editErrByID: map[string]error{"msg-deleted-404": errors.New("HTTP 404 Unknown Message")},
	}
	n := New(store, sender, nil, nil)
	defer n.Close()
	n.clock = func() time.Time { return now }
	// Tandai daily today sudah terkirim agar tidak memicu send harian baru.
	store.settings[discord.SettingKeyLastRecapDate] = discord.RecapTargetDate(now, 6)

	// 1. Saat Call #03 masih RUNNING -> daily/weekly/monthly 14 Des tidak di-edit;
	//    hanya 2026-12-15 (yg sudah TP) yang coba di-edit lalu sinkron ke DB walau 404.
	n.MaybeSendDailyRecap(context.Background())
	if store.recapLogs["daily|2026-12-15"].TPCount != 1 || store.recapLogs["daily|2026-12-15"].RunningCount != 0 {
		t.Fatalf("arsip 2026-12-15 harus tetap tersinkron walau pesan 404: %+v", store.recapLogs["daily|2026-12-15"])
	}
	if store.recapLogs["weekly|2026-W51"].RunningCount != 1 {
		t.Fatalf("weekly 2026-W51 belum boleh berubah saat Call #03 masih RUNNING")
	}

	// 2. Call #03 akhirnya hit TP setelah 14 hari!
	store.recapRows["2026-12-14"][2].EvalStatus = model.EvalTP
	store.recapRows["2026-12-14"][2].EvalRLower = 2.0
	store.pendingOut = []repository.DiscordBroadcastView{{
		ID:         "bc-3",
		SignalID:   "sig-3",
		Symbol:     "XAUUSD",
		MessageID:  "msg-sig-3",
		ChannelID:  "ch-1",
		SentAt:     sentAt, // 14 hari lalu!
		EvalStatus: model.EvalTP,
		EvalRLower: 2.0,
	}}
	// Reset throttle via MaybeSendOutcomeUpdates (pakai outcomeAlertEnabled=true agar proses tanpa bot token)
	cfg.OutcomeAlertEnabled = true
	rawOn, _ := json.Marshal(cfg)
	store.settings[discord.SettingKeyConfig] = string(rawOn)
	n.cachedExp = time.Time{}

	n.MaybeSendOutcomeUpdates(context.Background())
	if store.notifiedIDs["bc-3"] != model.EvalTP {
		t.Fatalf("swing >7 hari (14 hari) wajib tetap terdeteksi outcome TP, dapat %q", store.notifiedIDs["bc-3"])
	}

	// 3. Tick rekap langsung berjalan tanpa menunggu 5 menit karena di-trigger outcome!
	n.MaybeSendDailyRecap(context.Background())

	for _, key := range []string{"daily|2026-12-14", "weekly|2026-W51", "monthly|2026-12"} {
		rec := store.recapLogs[key]
		if rec.RunningCount != 0 {
			t.Fatalf("%s harus punya RunningCount=0 setelah Call #03 TP: %+v", key, rec)
		}
	}
	if store.recapLogs["daily|2026-12-14"].TPCount != 2 || store.recapLogs["daily|2026-12-14"].NetR != 3 {
		t.Fatalf("daily 2026-12-14 harus 2 TP / +3R: %+v", store.recapLogs["daily|2026-12-14"])
	}
	if store.recapLogs["weekly|2026-W51"].TPCount != 3 || store.recapLogs["weekly|2026-W51"].NetR != 5 {
		t.Fatalf("weekly 2026-W51 harus 3 TP / +5R (termasuk 15 Des): %+v", store.recapLogs["weekly|2026-W51"])
	}

	editedSet := map[string]discord.Embed{}
	for i, id := range sender.editedIDs {
		editedSet[id] = sender.editedEmbed[i]
	}
	for _, msgID := range []string{"msg-daily-14", "msg-weekly-51", "msg-monthly-12"} {
		emb, ok := editedSet[msgID]
		if !ok {
			t.Fatalf("pesan rekap %s wajib di-edit in-place via EditEmbed, edited=%v", msgID, sender.editedIDs)
		}
		if emb.Footer == nil || !strings.Contains(emb.Footer.Text, "Diperbarui ") {
			t.Fatalf("embed %s harus memiliki stamp pembaruan di footer: %+v", msgID, emb.Footer)
		}
	}
}

func TestNotifierRecapsIncludeCarryOverWithoutDoubleCounting(t *testing.T) {
	cfg := discord.SignalConfig{
		Enabled:       true,
		WebhookURLEnc: "plain:https://discord.com/api/webhooks/1/tok",
		RecapEnabled:  true,
		RecapHourWIB:  6,
	}
	store := newFakeStore(cfg)
	closedTue := time.Date(2026, 12, 22, 14, 0, 0, 0, discord.WIBLocation)

	// Sinyal minggu lalu (14 Des W51, Call #03 W/H4 #1) baru TP hari Selasa 22 Des (W52).
	store.recapRows["2026-12-14"] = []repository.DiscordBroadcastView{
		{
			ID: "bc-carry", SignalID: "sig-carry", Symbol: "XAUUSD", Direction: "SELL",
			Htf: "W", Ltf: "H4", RiskReward: 2, DailySeq: 3, CycleSeq: 1,
			GuildID: "999", ChannelID: "888", MessageID: "777",
			SentDate: "2026-12-14", EvalStatus: model.EvalTP, EvalRLower: 2, EvalAt: &closedTue,
		},
	}
	// Sinyal baru minggu W52 (Selasa 22 Des): 1 SL.
	store.recapRows["2026-12-22"] = []repository.DiscordBroadcastView{
		{
			ID: "bc-w52", SignalID: "sig-w52", Symbol: "XAUUSD", Direction: "BUY",
			Htf: "H4", Ltf: "M15", RiskReward: 2, DailySeq: 1, CycleSeq: 1,
			SentDate: "2026-12-22", EvalStatus: model.EvalSL, EvalRLower: -1,
		},
	}

	sender := &fakeSender{}
	n := New(store, sender, nil, nil)
	defer n.Close()

	// 1. Rabu 23 Des 06:10 WIB -> kirim Rekap Harian 22 Des beserta carry-over 14 Des.
	n.clock = func() time.Time { return time.Date(2026, 12, 23, 6, 10, 0, 0, discord.WIBLocation) }
	n.MaybeSendDailyRecap(context.Background())
	if len(sender.embeds) != 1 {
		t.Fatalf("diharapkan 1 embed harian, dapat %d", len(sender.embeds))
	}
	daily := sender.embeds[0]
	if !strings.Contains(daily.Description, "📌 **Update Sinyal Hari Sebelumnya**") ||
		!strings.Contains(daily.Description, "[Call #03](https://discord.com/channels/999/888/777)") ||
		!strings.Contains(daily.Description, "Entry 14 Des · `W/H4` #1") {
		t.Fatalf("rekap harian 22 Des tidak memuat carry-over yang benar:\n%s", daily.Description)
	}
	if rec := store.recapLogs["daily|2026-12-22"]; rec.TotalSignals != 1 || rec.TPCount != 0 || rec.SLCount != 1 || rec.NetR != -1 {
		t.Fatalf("arsip harian 22 Des tidak boleh dobel hitung carry-over: %+v", rec)
	}

	// 2. Sabtu 26 Des 06:10 WIB -> kirim Rekap Mingguan W52 beserta carry-over 14 Des + Tutup Sel 22 Des.
	store.settings[discord.SettingKeyLastRecapDate] = "2026-12-25"
	n.clock = func() time.Time { return time.Date(2026, 12, 26, 6, 10, 0, 0, discord.WIBLocation) }
	n.MaybeSendDailyRecap(context.Background())
	if len(sender.embeds) != 2 {
		t.Fatalf("diharapkan total 2 embed (daily + weekly W52), dapat %d", len(sender.embeds))
	}
	weekly := sender.embeds[1]
	if !strings.Contains(weekly.Description, "📌 **Update Sinyal Minggu Sebelumnya**") ||
		!strings.Contains(weekly.Description, "Entry 14 Des · `W/H4` #1 · Tutup Sel 22 Des") {
		t.Fatalf("rekap mingguan W52 tidak memuat carry-over yang benar:\n%s", weekly.Description)
	}
	if rec := store.recapLogs["weekly|2026-W52"]; rec.TotalSignals != 1 || rec.TPCount != 0 || rec.SLCount != 1 || rec.NetR != -1 {
		t.Fatalf("arsip W52 tidak boleh dobel hitung carry-over: %+v", rec)
	}
}
