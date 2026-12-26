package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"ila/backend/internal/discord"
	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/snapshot"
	"ila/backend/pkg/apperror"
)

type fakeShowcaseStore struct {
	showcases   map[string]model.PublicShowcase
	accounts    map[string]model.BrokerAccount
	states      map[string]*model.BrokerAccountState
	sessions    map[string]*model.ConnectorSession
	openPos     []model.Position
	closedPos   []model.Position
	signals     map[string]*model.Signal
	broadcasts  map[string]*model.DiscordBroadcast
	posts       map[string]model.ShowcaseDiscordPost
	pendingSlot string
	pendingEnc  string
}

func newFakeShowcaseStore() *fakeShowcaseStore {
	return &fakeShowcaseStore{
		showcases:  make(map[string]model.PublicShowcase),
		accounts:   make(map[string]model.BrokerAccount),
		states:     make(map[string]*model.BrokerAccountState),
		sessions:   make(map[string]*model.ConnectorSession),
		signals:    make(map[string]*model.Signal),
		broadcasts: make(map[string]*model.DiscordBroadcast),
		posts:      make(map[string]model.ShowcaseDiscordPost),
	}
}

func (f *fakeShowcaseStore) ListAll(_ context.Context) ([]model.PublicShowcase, error) {
	out := make([]model.PublicShowcase, 0, len(f.showcases))
	for _, sc := range f.showcases {
		out = append(out, sc)
	}
	return out, nil
}

func (f *fakeShowcaseStore) FindByID(_ context.Context, id string) (*model.PublicShowcase, error) {
	sc, ok := f.showcases[id]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return &sc, nil
}

func (f *fakeShowcaseStore) FindBySlug(_ context.Context, slug string) (*model.PublicShowcase, error) {
	for _, sc := range f.showcases {
		if strings.EqualFold(sc.Slug, slug) {
			cp := sc
			return &cp, nil
		}
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeShowcaseStore) FindEnabledByAccountID(_ context.Context, accountID string) ([]model.PublicShowcase, error) {
	var out []model.PublicShowcase
	for _, sc := range f.showcases {
		if sc.BrokerAccountID == accountID && sc.IsEnabled {
			out = append(out, sc)
		}
	}
	return out, nil
}

func (f *fakeShowcaseStore) Create(_ context.Context, row *model.PublicShowcase) error {
	if row.ID == "" {
		row.ID = "sc-" + row.Slug
	}
	f.showcases[row.ID] = *row
	return nil
}

func (f *fakeShowcaseStore) Update(_ context.Context, row *model.PublicShowcase) error {
	f.showcases[row.ID] = *row
	return nil
}

func (f *fakeShowcaseStore) Delete(_ context.Context, id string) error {
	if _, ok := f.showcases[id]; !ok {
		return apperror.ErrNotFound
	}
	delete(f.showcases, id)
	return nil
}

func (f *fakeShowcaseStore) ListAccountOptions(_ context.Context) ([]repository.ShowcaseAccountOptionRow, error) {
	var out []repository.ShowcaseAccountOptionRow
	for _, acc := range f.accounts {
		out = append(out, repository.ShowcaseAccountOptionRow{
			ID:         acc.ID,
			Label:      acc.Label,
			BrokerType: acc.BrokerType,
			Mode:       acc.Mode,
			IsActive:   acc.IsActive,
		})
	}
	return out, nil
}

func (f *fakeShowcaseStore) FindAccountByID(_ context.Context, accountID string) (*model.BrokerAccount, error) {
	acc, ok := f.accounts[accountID]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return &acc, nil
}

func (f *fakeShowcaseStore) FindAccountState(_ context.Context, accountID string) (*model.BrokerAccountState, error) {
	return f.states[accountID], nil
}

func (f *fakeShowcaseStore) FindConnectorSession(_ context.Context, accountID string) (*model.ConnectorSession, error) {
	return f.sessions[accountID], nil
}

func (f *fakeShowcaseStore) ListOpenPositions(_ context.Context, accountID string, startedAt time.Time) ([]model.Position, error) {
	var out []model.Position
	for _, p := range f.openPos {
		if p.BrokerAccountID == accountID && !p.IsDryRun && !p.OpenedAt.Before(startedAt) {
			out = append(out, p)
		}
	}
	return out, nil
}

func (f *fakeShowcaseStore) ListClosedPositionsAll(_ context.Context, accountID string, startedAt time.Time) ([]model.Position, error) {
	var out []model.Position
	for _, p := range f.closedPos {
		if p.BrokerAccountID == accountID && !p.IsDryRun && !p.OpenedAt.Before(startedAt) {
			out = append(out, p)
		}
	}
	return out, nil
}

func (f *fakeShowcaseStore) ListClosedPositionsPaginated(_ context.Context, accountID string, startedAt time.Time, filter repository.ShowcaseTradesFilter) ([]model.Position, int64, error) {
	var filtered []model.Position
	for _, p := range f.closedPos {
		if p.BrokerAccountID != accountID || p.IsDryRun || p.OpenedAt.Before(startedAt) {
			continue
		}
		if filter.Symbol != "" && !strings.EqualFold(p.Symbol, filter.Symbol) {
			continue
		}
		if filter.Status != "" && p.Status != filter.Status {
			continue
		}
		filtered = append(filtered, p)
	}
	return filtered, int64(len(filtered)), nil
}

func (f *fakeShowcaseStore) FindShowcasePositionByID(_ context.Context, accountID string, startedAt time.Time, positionID string) (*model.Position, error) {
	for _, p := range append(append([]model.Position(nil), f.openPos...), f.closedPos...) {
		if p.ID == positionID && p.BrokerAccountID == accountID && !p.IsDryRun && !p.OpenedAt.Before(startedAt) {
			cp := p
			return &cp, nil
		}
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeShowcaseStore) FindSignalBySignalID(_ context.Context, signalID string) (*model.Signal, error) {
	return f.signals[signalID], nil
}

func (f *fakeShowcaseStore) FindDiscordPost(_ context.Context, showcaseID, positionID string) (*model.ShowcaseDiscordPost, error) {
	p, ok := f.posts[showcaseID+":"+positionID]
	if !ok {
		return nil, nil
	}
	return &p, nil
}

func (f *fakeShowcaseStore) UpsertDiscordPost(_ context.Context, post *model.ShowcaseDiscordPost) error {
	f.posts[post.ShowcaseID+":"+post.PositionID] = *post
	return nil
}

func (f *fakeShowcaseStore) FindSignalDiscordBroadcast(_ context.Context, pos model.Position) (*model.DiscordBroadcast, error) {
	if b, ok := f.broadcasts[pos.SourceSignalID]; ok {
		return b, nil
	}
	return nil, nil
}

func (f *fakeShowcaseStore) FindPendingVPSJobPayload(_ context.Context, _ string) (string, string, error) {
	return f.pendingSlot, f.pendingEnc, nil
}

type fakeShowcaseDiscord struct {
	sent        []discord.Embed
	sentButtons [][]discord.LinkButton
	edited      []struct {
		messageID string
		embed     discord.Embed
		buttons   []discord.LinkButton
	}
	nextID int
}

func (d *fakeShowcaseDiscord) SendEmbedWithMeta(_ context.Context, _ string, embed discord.Embed) (discord.SendResult, error) {
	return d.SendEmbedWithButtons(context.Background(), "", embed, nil)
}

func (d *fakeShowcaseDiscord) SendEmbedWithButtons(_ context.Context, _ string, embed discord.Embed, buttons []discord.LinkButton) (discord.SendResult, error) {
	d.nextID++
	d.sent = append(d.sent, embed)
	d.sentButtons = append(d.sentButtons, buttons)
	return discord.SendResult{MessageID: "msg-" + string(rune('0'+d.nextID))}, nil
}

func (d *fakeShowcaseDiscord) EditEmbed(_ context.Context, _ string, messageID string, embed discord.Embed) error {
	return d.EditEmbedWithButtons(context.Background(), "", messageID, embed, nil)
}

func (d *fakeShowcaseDiscord) EditEmbedWithButtons(_ context.Context, _ string, messageID string, embed discord.Embed, buttons []discord.LinkButton) error {
	d.edited = append(d.edited, struct {
		messageID string
		embed     discord.Embed
		buttons   []discord.LinkButton
	}{messageID: messageID, embed: embed, buttons: buttons})
	return nil
}

type fakeShowcaseSealer struct{}

func (fakeShowcaseSealer) SealString(plaintext, ownerID string) (string, error) {
	return ownerID + "|" + plaintext, nil
}

func (fakeShowcaseSealer) OpenString(encoded, ownerID string) (string, error) {
	prefix := ownerID + "|"
	if !strings.HasPrefix(encoded, prefix) {
		return "", errors.New("owner mismatch")
	}
	return strings.TrimPrefix(encoded, prefix), nil
}

type fakeShowcaseSnapshotReader struct {
	snap *model.SignalCandleSnapshot
}

func (r fakeShowcaseSnapshotReader) FindBySignalOrCanonical(_ context.Context, _, _ string) (*model.SignalCandleSnapshot, error) {
	return r.snap, nil
}

func TestShowcaseStatsEquityCurveAndMaxDrawdown(t *testing.T) {
	now := time.Date(2026, 4, 20, 12, 0, 0, 0, time.UTC)
	started := now.Add(-48 * time.Hour)
	t1 := started.Add(4 * time.Hour)
	t2 := started.Add(10 * time.Hour)
	t3 := started.Add(20 * time.Hour)

	store := newFakeShowcaseStore()
	store.showcases["sc-1"] = model.PublicShowcase{
		Base:                model.Base{ID: "sc-1"},
		Slug:                "demo-1k",
		Title:               "Demo MT5 $1,000",
		BrokerAccountID:     "acc-1",
		InitialBalance:      1000,
		Currency:            "USD",
		StartedAt:           started,
		IsEnabled:           true,
		MT5Server:           "Exness-MT5Trial8",
		MT5Login:            "12345678",
		MT5InvestorPassword: "ReadOnly#1",
	}
	store.sessions["acc-1"] = &model.ConnectorSession{
		BrokerAccountID: "acc-1",
		Balance:         1045,
		Equity:          1052.5,
		Currency:        "USD",
		LastHeartbeatAt: now.Add(-30 * time.Second),
	}
	store.closedPos = []model.Position{
		{Base: model.Base{ID: "p1"}, BrokerAccountID: "acc-1", Symbol: "XAUUSD", Direction: "BUY", ProfitLoss: 60, OutcomeR: 3.0, Status: model.PositionStatusClosedTP, OpenedAt: started.Add(time.Hour), ClosedAt: &t1},
		{Base: model.Base{ID: "p2"}, BrokerAccountID: "acc-1", Symbol: "EURUSD", Direction: "SELL", ProfitLoss: -20, OutcomeR: -1.0, Status: model.PositionStatusClosedSL, OpenedAt: started.Add(6 * time.Hour), ClosedAt: &t2},
		{Base: model.Base{ID: "p3"}, BrokerAccountID: "acc-1", Symbol: "XAUUSD", Direction: "BUY", ProfitLoss: 5, OutcomeR: 0.25, Status: model.PositionStatusClosedManual, OpenedAt: started.Add(15 * time.Hour), ClosedAt: &t3},
	}

	svc := NewShowcaseService(ShowcaseServiceDeps{
		Store: store,
		Clock: func() time.Time { return now },
	})

	ov, err := svc.GetPublicOverview(context.Background(), "demo-1k")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !ov.IsLiveConnected {
		t.Fatalf("expected live connected")
	}
	if ov.Stats.NetPnL != 45 || ov.Stats.NetPnLPct != 4.5 {
		t.Fatalf("unexpected net pnl: %+v", ov.Stats)
	}
	if ov.Stats.TotalR != 2.25 || ov.Stats.WinCount != 2 || ov.Stats.LossCount != 1 {
		t.Fatalf("unexpected counts/R: %+v", ov.Stats)
	}
	if ov.Stats.ProfitFactor != 3.25 {
		t.Fatalf("expected PF 3.25, got %.2f", ov.Stats.ProfitFactor)
	}
	// Peak reached 1060, then dropped to 1040 => DD = 20/1060 = 1.89%
	if ov.Stats.MaxDrawdownPct != 1.89 {
		t.Fatalf("expected max DD 1.89%%, got %.2f%%", ov.Stats.MaxDrawdownPct)
	}
	if len(ov.EquityCurve) != 4 || ov.EquityCurve[0].Balance != 1000 || ov.EquityCurve[3].Balance != 1045 {
		t.Fatalf("unexpected equity curve: %+v", ov.EquityCurve)
	}
	if ov.InvestorAccess == nil || ov.InvestorAccess.InvestorPassword != "ReadOnly#1" {
		t.Fatalf("expected investor access populated")
	}
}

func TestShowcaseChartAntiIDORAndOpenVsClosedCandles(t *testing.T) {
	now := time.Date(2026, 4, 20, 12, 0, 0, 0, time.UTC)
	started := now.Add(-24 * time.Hour)
	closedAt := now.Add(-2 * time.Hour)

	store := newFakeShowcaseStore()
	store.showcases["sc-1"] = model.PublicShowcase{
		Base:            model.Base{ID: "sc-1"},
		Slug:            "demo-1k",
		BrokerAccountID: "acc-1",
		InitialBalance:  1000,
		StartedAt:       started,
		IsEnabled:       true,
	}
	store.openPos = []model.Position{
		{Base: model.Base{ID: "pos-open"}, BrokerAccountID: "acc-1", Symbol: "XAUUSD", Htf: "H4", Ltf: "M15", Direction: "BUY", Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Hour)},
		{Base: model.Base{ID: "pos-other-acc"}, BrokerAccountID: "acc-other", Symbol: "XAUUSD", Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Hour)},
	}
	store.closedPos = []model.Position{
		{Base: model.Base{ID: "pos-closed"}, BrokerAccountID: "acc-1", SourceSignalID: "sig-1", Symbol: "XAUUSD", Htf: "H4", Ltf: "M15", Direction: "SELL", Status: model.PositionStatusClosedTP, OpenedAt: now.Add(-5 * time.Hour), ClosedAt: &closedAt},
	}

	blob, err := snapshot.EncodeGzip(
		[]market.Candle{{Time: 1000, Open: 3000, High: 3010, Low: 2990, Close: 3005}},
		[]market.Candle{{Time: 1000, Open: 3000, High: 3008, Low: 2995, Close: 3004}},
	)
	if err != nil {
		t.Fatalf("encode snapshot: %v", err)
	}

	liveFetchCalls := 0
	svc := NewShowcaseService(ShowcaseServiceDeps{
		Store: store,
		Snapshots: fakeShowcaseSnapshotReader{snap: &model.SignalCandleSnapshot{
			SignalID:    "sig-1",
			HTF:         "H4",
			LTF:         "M15",
			PayloadGzip: blob,
		}},
		CandleFetcher: func(_ context.Context, _, _, _ string, _ int) ([]market.Candle, error) {
			liveFetchCalls++
			return []market.Candle{{Time: 2000, Open: 3100, High: 3110, Low: 3095, Close: 3108}}, nil
		},
		Clock: func() time.Time { return now },
	})

	// Anti-IDOR: posisi dari akun lain harus ditolak 404.
	if _, err := svc.GetPublicTradeChart(context.Background(), "demo-1k", "pos-other-acc"); !errors.Is(err, apperror.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for foreign account position, got %v", err)
	}

	// CLOSED position: harus memakai snapshot arsip tanpa menembak live fetcher.
	closedChart, err := svc.GetPublicTradeChart(context.Background(), "demo-1k", "pos-closed")
	if err != nil {
		t.Fatalf("closed chart err: %v", err)
	}
	if closedChart.IsLiveCandles || len(closedChart.HTFCandles) != 1 || liveFetchCalls != 0 {
		t.Fatalf("expected snapshot candles without live fetch, got live=%v htf=%d calls=%d", closedChart.IsLiveCandles, len(closedChart.HTFCandles), liveFetchCalls)
	}

	// OPEN position: harus menarik candle live HTF + LTF.
	openChart, err := svc.GetPublicTradeChart(context.Background(), "demo-1k", "pos-open")
	if err != nil {
		t.Fatalf("open chart err: %v", err)
	}
	if !openChart.IsLiveCandles || len(openChart.HTFCandles) != 1 || len(openChart.LTFCandles) != 1 || liveFetchCalls != 2 {
		t.Fatalf("expected live candles for OPEN position, got live=%v calls=%d", openChart.IsLiveCandles, liveFetchCalls)
	}
}

func TestShowcaseInvestorPasswordRejectsVPSMasterPassword(t *testing.T) {
	store := newFakeShowcaseStore()
	store.accounts["acc-1"] = model.BrokerAccount{Base: model.Base{ID: "acc-1"}, Label: "Demo $1K", BrokerType: model.BrokerTypeMT5}
	sealer := fakeShowcaseSealer{}
	rawPayload, _ := json.Marshal(dto.VPSAgentJobPayload{
		SlotID:         "slot-1",
		BrokerPassword: "SuperMasterPassword!",
	})
	enc, _ := sealer.SealString(string(rawPayload), vpsSealerContextPrefix+"slot-1")
	store.pendingSlot = "slot-1"
	store.pendingEnc = enc

	svc := NewShowcaseService(ShowcaseServiceDeps{
		Store:  store,
		Sealer: sealer,
	})

	_, err := svc.CreateShowcase(context.Background(), AdminActor{ID: "adm-1"}, dto.AdminShowcaseUpsertRequest{
		Slug:                "demo-1k",
		Title:               "Demo $1,000",
		BrokerAccountID:     "acc-1",
		InitialBalance:      1000,
		MT5Server:           "Exness-MT5Trial",
		MT5Login:            "99999",
		MT5InvestorPassword: "SuperMasterPassword!",
	})
	if err == nil || !strings.Contains(err.Error(), "Master Password") {
		t.Fatalf("expected rejection when investor password equals master password, got %v", err)
	}
}

func TestShowcaseDiscordOpsi1LifecycleAndIdempotency(t *testing.T) {
	now := time.Date(2026, 4, 20, 12, 0, 0, 0, time.UTC)
	store := newFakeShowcaseStore()
	sealer := fakeShowcaseSealer{}
	webhookEnc, _ := discord.SealWebhook(sealer, "https://discord.com/api/webhooks/123456/abcdef")

	store.showcases["sc-1"] = model.PublicShowcase{
		Base:              model.Base{ID: "sc-1"},
		Slug:              "demo-1k",
		Title:             "Demo MT5 $1,000",
		BrokerAccountID:   "acc-1",
		InitialBalance:    1000,
		Currency:          "USD",
		StartedAt:         now.Add(-time.Hour),
		IsEnabled:         true,
		DiscordEnabled:    true,
		DiscordWebhookEnc: webhookEnc,
		PublicBaseURL:     "https://app.ilatrading.com",
	}

	dc := &fakeShowcaseDiscord{}
	svc := NewShowcaseService(ShowcaseServiceDeps{
		Store:       store,
		Discord:     dc,
		Sealer:      sealer,
		Clock:       func() time.Time { return now },
		SyncDiscord: true,
	})

	store.broadcasts["sig-xau-1"] = &model.DiscordBroadcast{
		SignalID:  "sig-xau-1",
		GuildID:   "1483874733727678564",
		ChannelID: "1580091750792564787",
		MessageID: "1585601697210695763",
	}

	pos := &model.Position{
		Base:            model.Base{ID: "pos-1"},
		BrokerAccountID: "acc-1",
		SourceSignalID:  "sig-xau-1",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		TicketNumber:    "778899",
		LotSize:         0.05,
		InitialLotSize:  0.05,
		OpenPrice:       3250.5,
		StopLoss:        3240.5,
		TakeProfit:      3280.5,
		Htf:             "H4",
		Ltf:             "M15",
		Status:          model.PositionStatusOpen,
		OpenedAt:        now,
	}

	// 1. OPEN -> kirim 1 kartu OPEN + 2 tombol (sinyal asal + live showcase)
	svc.OnPositionOpened(pos)
	if len(dc.sent) != 1 || !strings.Contains(dc.sent[0].Title, "OPEN BUY") {
		t.Fatalf("expected 1 OPEN embed, got %+v", dc.sent)
	}
	if len(dc.sentButtons[0]) != 2 ||
		dc.sentButtons[0][0].Label != "Lihat Sinyal di #ila-signals" ||
		dc.sentButtons[0][0].URL != "https://discord.com/channels/1483874733727678564/1580091750792564787/1585601697210695763" {
		t.Fatalf("expected signal jump button on OPEN, got %+v", dc.sentButtons[0])
	}

	// 2. BE -> edit kartu OPEN asli
	pos.StopLoss = pos.OpenPrice
	beAt := now.Add(15 * time.Minute)
	pos.BreakevenMovedAt = &beAt
	svc.OnPositionUpdated(pos, model.ConnectorEventBreakeven)
	if len(dc.edited) != 1 || dc.edited[0].messageID != "msg-1" {
		t.Fatalf("expected 1 edit on OPEN message, got %+v", dc.edited)
	}

	// 3. CLOSE -> edit kartu OPEN asli + kirim 1 pesan ringkasan baru
	closedAt := now.Add(45 * time.Minute)
	pos.Status = model.PositionStatusClosedTP
	pos.ExitPrice = 3280.5
	pos.ProfitLoss = 30.0
	pos.OutcomeR = 3.0
	pos.ClosedAt = &closedAt
	store.closedPos = []model.Position{*pos}

	svc.OnPositionClosed(pos)
	if len(dc.edited) != 2 {
		t.Fatalf("expected 2nd edit on OPEN card at CLOSE, got %d", len(dc.edited))
	}
	if len(dc.sent) != 2 || !strings.Contains(dc.sent[1].Title, "HASIL TRADE") {
		t.Fatalf("expected new summary embed on CLOSE, got %+v", dc.sent)
	}
	if len(dc.sentButtons[1]) != 2 || dc.sentButtons[1][0].Label != "Lihat Sinyal Asal" {
		t.Fatalf("expected closed signal jump button, got %+v", dc.sentButtons[1])
	}

	// 4. Duplicate CLOSE -> idempoten, tidak boleh kirim ulang
	svc.OnPositionClosed(pos)
	if len(dc.sent) != 2 || len(dc.edited) != 2 {
		t.Fatalf("expected idempotent CLOSE, got sent=%d edited=%d", len(dc.sent), len(dc.edited))
	}

	// 5. Posisi tanpa broadcast #ila-signals -> tombol sinyal otomatis disembunyikan (hanya 1 tombol showcase)
	posNoSig := &model.Position{
		Base:            model.Base{ID: "pos-2"},
		BrokerAccountID: "acc-1",
		SourceSignalID:  "sig-unbroadcasted",
		Symbol:          "XAUUSD",
		Direction:       "SELL",
		Status:          model.PositionStatusOpen,
		OpenedAt:        now.Add(time.Hour),
	}
	svc.OnPositionOpened(posNoSig)
	if len(dc.sentButtons) != 3 || len(dc.sentButtons[2]) != 1 || dc.sentButtons[2][0].Label != "Pantau Chart & Performa" {
		t.Fatalf("expected only showcase button when signal not broadcasted, got %+v", dc.sentButtons[2])
	}
}
