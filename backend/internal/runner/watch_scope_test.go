package runner

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/settings"
)

type watchScopeFlags struct {
	timeframeSwitch bool
}

func (f watchScopeFlags) Bool(_ context.Context, key string, fallback bool) bool {
	if key == settings.KeyTimeframeSwitch {
		return f.timeframeSwitch
	}
	return fallback
}

func (f watchScopeFlags) Int(_ context.Context, _ string, fallback int) int {
	return fallback
}

type watchScopeStore struct {
	Store
	user        *model.User
	accounts    []model.BrokerAccount
	strategies  map[string]map[string]bool
	timeframes  map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState
	usersBySym  []model.User
	userSignals []*model.UserSignal
}

func (s *watchScopeStore) FindUserByID(_ context.Context, _ string) (*model.User, error) {
	return s.user, nil
}

func (s *watchScopeStore) ListBrokerAccountsByUser(_ context.Context, _ string) ([]model.BrokerAccount, error) {
	return s.accounts, nil
}

func (s *watchScopeStore) ListAccountsBySymbol(_ context.Context, _ string) ([]model.SubscriptionAccount, error) {
	return nil, nil
}

func (s *watchScopeStore) ListUsersBySymbol(_ context.Context, _ string) ([]model.User, error) {
	return s.usersBySym, nil
}

func (s *watchScopeStore) UpsertUserSignal(_ context.Context, us *model.UserSignal) error {
	cp := *us
	s.userSignals = append(s.userSignals, &cp)
	return nil
}

func (s *watchScopeStore) RecordSignalEvent(_ context.Context, _ *model.SignalEvent) error {
	return nil
}

func (s *watchScopeStore) FindUserSignal(_ context.Context, _, _ string) (*model.UserSignal, error) {
	return nil, nil
}

func (s *watchScopeStore) FindSignal(_ context.Context, _ string) (*model.Signal, error) {
	return nil, nil
}

type watchScopePublisher struct {
	published []struct {
		userID   string
		signalID string
		status   string
		reason   string
	}
}

func (p *watchScopePublisher) PublishSignal(_ context.Context, userID, signalID, status, reason string) {
	p.published = append(p.published, struct {
		userID   string
		signalID string
		status   string
		reason   string
	}{userID: userID, signalID: signalID, status: status, reason: reason})
}
func (p *watchScopePublisher) PublishTelemetry(_ context.Context, _ string) {}
func (p *watchScopePublisher) PublishPositionClosed(_ context.Context, _ *model.Position, _ *DailyOutcome) {
}
func (p *watchScopePublisher) PublishPositionOpened(_ context.Context, _ *model.Position, _ *model.Signal, _ bool) {
}
func (p *watchScopePublisher) PublishPositionBreakeven(_ context.Context, _ *model.Position, _ float64) {
}
func (p *watchScopePublisher) PublishPositionPartialClose(_ context.Context, _ *model.Position, _ float64, _ int, _ float64, _ bool) {
}
func (p *watchScopePublisher) PublishDailyTradeWarning(_ context.Context, _, _ string, _, _ int) {}

func (s *watchScopeStore) EnabledAccountStrategies(_ context.Context, _ string) (map[string]map[string]bool, error) {
	return s.strategies, nil
}

func (s *watchScopeStore) TimeframeSwitches(_ context.Context, _ string) (map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState, error) {
	return s.timeframes, nil
}

func (s *watchScopeStore) ConfiguredAccounts(_ context.Context, _ string) (map[string]bool, error) {
	return map[string]bool{}, nil
}

func TestUserWantsSignal_DefaultOffDanTransisiTanpaBrokerKeBroker(t *testing.T) {
	ctx := context.Background()
	userID := "11111111-2222-3333-4444-555555555555"
	scopeID := model.UserWatchScopeID(userID)

	st := &watchScopeStore{
		user:       &model.User{Base: model.Base{ID: userID}, Tier: model.TierPlus},
		timeframes: map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState{},
	}
	svc := &Service{
		store:  st,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		opts: Options{
			Clock: time.Now,
			Flags: watchScopeFlags{timeframeSwitch: true},
		},
	}
	sig := &model.Signal{
		Symbol:          "EURUSD",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
	}

	// 1. User 0 broker, EURUSD baru ditambah (belum nyalakan Pantau) -> default OFF.
	if svc.userWantsSignal(ctx, userID, sig) {
		t.Fatal("pair baru tanpa setelan pantau harus default OFF untuk user 0 broker")
	}

	// 2. User 0 broker menyalakan Pantau pada scope virtual -> aktif.
	st.timeframes[scopeID] = map[string]map[repository.TimeframeKey]repository.TimeframeState{
		"ila-2.0": {
			{Htf: "H4", Ltf: "M15"}: {Watch: true, Auto: false},
		},
	}
	if !svc.userWantsSignal(ctx, userID, sig) {
		t.Fatal("user 0 broker yang menyalakan Pantau seharusnya menerima sinyal")
	}

	// 3. Begitu user menambahkan 1 akun broker nyata (belum menyalakan pantau di broker),
	//    logic pantau tanpa broker tidak lagi jalan -> kembali OFF sampai diatur di broker.
	st.accounts = []model.BrokerAccount{{
		Base:       model.Base{ID: "acc-broker-1"},
		UserID:     userID,
		BrokerType: "matchtrader",
		IsActive:   true,
	}}
	if svc.userWantsSignal(ctx, userID, sig) {
		t.Fatal("setelah user punya akun broker, logic pantau tanpa broker tidak boleh jalan lagi")
	}

	// 4. Setelah akun broker menyalakan Pantau untuk H4/M15 -> kembali aktif.
	st.timeframes["acc-broker-1"] = map[string]map[repository.TimeframeKey]repository.TimeframeState{
		"ila-2.0": {
			{Htf: "H4", Ltf: "M15"}: {Watch: true, Auto: false},
		},
	}
	if !svc.userWantsSignal(ctx, userID, sig) {
		t.Fatal("akun broker yang menyalakan Pantau seharusnya menerima sinyal")
	}
}

func TestFanOutReady_UserTanpaBrokerMenerimaOpportunity(t *testing.T) {
	ctx := context.Background()
	userID := "d5b146b4-bff8-4e7a-a9d5-36468d058b7c"
	scopeID := model.UserWatchScopeID(userID)
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)

	user := model.User{
		Base:   model.Base{ID: userID},
		Tier:   model.TierPioneer,
		Status: "active",
	}
	st := &watchScopeStore{
		user:       &user,
		usersBySym: []model.User{user},
		timeframes: map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState{
			scopeID: {
				"ila-2.0": {
					{Htf: "H4", Ltf: "M15"}: {Watch: true, Auto: false},
				},
			},
		},
	}
	pub := &watchScopePublisher{}
	svc := &Service{
		store:  st,
		pub:    pub,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		opts: Options{
			Clock: func() time.Time { return now },
			Flags: watchScopeFlags{timeframeSwitch: true},
		},
	}

	sig := &model.Signal{
		SignalID:        "sig-xau-1",
		Symbol:          "XAUUSD",
		FeedSource:      "FOREXCOM",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		Direction:       "BUY",
		EntryPrice:      2650,
		StopLoss:        2640,
		TakeProfit:      2670,
		Status:          model.SignalStatusReadyToEntry,
		PublishedAt:     now,
		ExpiresAt:       now.Add(15 * time.Minute),
	}

	// 1. User 0 broker dengan Pantau ON harus menerima OPPORTUNITY (memicu Web Push entry).
	svc.fanOutReady(ctx, sig)
	if len(pub.published) != 1 {
		t.Fatalf("jumlah sinyal terbit = %d, ingin 1", len(pub.published))
	}
	if pub.published[0].status != model.SignalStatusOpportunity {
		t.Fatalf("status = %q, ingin %q", pub.published[0].status, model.SignalStatusOpportunity)
	}
	if pub.published[0].reason == string(RejectEntitlement) {
		t.Fatalf("reason tidak boleh RejectEntitlement agar Web Push tidak diblokir")
	}

	// 2. Cycle yang Pantau-nya OFF tidak boleh diterbitkan.
	pub.published = nil
	sigOff := *sig
	sigOff.SignalID = "sig-xau-2"
	sigOff.Htf = "M15"
	sigOff.Ltf = "M1"
	svc.fanOutReady(ctx, &sigOff)
	if len(pub.published) != 0 {
		t.Fatalf("cycle dengan Pantau OFF tidak boleh menerima sinyal, dapat %d", len(pub.published))
	}

	// 3. Jika user sudah punya akun broker, jalur watch-only tidak boleh bocor.
	st.accounts = []model.BrokerAccount{{
		Base:       model.Base{ID: "acc-1"},
		UserID:     userID,
		BrokerType: "matchtrader",
		IsActive:   true,
	}}
	svc.fanOutReady(ctx, sig)
	if len(pub.published) != 0 {
		t.Fatalf("user yang sudah punya akun broker tidak boleh lewat jalur watch-only, dapat %d", len(pub.published))
	}
}
