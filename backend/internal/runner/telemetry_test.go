package runner_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
)

type telemetryTrackingStore struct {
	*fakeStore
	creds    map[string]*model.Credential
	upMu     sync.Mutex
	upserted []string
	states   map[string]model.BrokerAccountState
}

func (s *telemetryTrackingStore) FindCredential(ctx context.Context, accountID string) (*model.Credential, error) {
	if c, ok := s.creds[accountID]; ok {
		return c, nil
	}
	return s.fakeStore.FindCredential(ctx, accountID)
}

func (s *telemetryTrackingStore) UpsertAccountState(_ context.Context, state *model.BrokerAccountState) error {
	s.upMu.Lock()
	defer s.upMu.Unlock()
	s.upserted = append(s.upserted, state.BrokerAccountID)
	if s.states == nil {
		s.states = make(map[string]model.BrokerAccountState)
	}
	s.states[state.BrokerAccountID] = *state
	return nil
}

type blockingBrokerClient struct {
	*broker.PaperClient
	started chan struct{}
}

func (b *blockingBrokerClient) Account(ctx context.Context) (broker.AccountSnapshot, error) {
	select {
	case b.started <- struct{}{}:
	default:
	}
	<-ctx.Done()
	return broker.AccountSnapshot{}, ctx.Err()
}

func TestRefreshTelemetrySkipsMT5AndLocalConnector(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 10, 9, 30, 0, 0, time.UTC)

	connRepo := setupConnectorFallbackRepo(t)
	if err := connRepo.UpsertSession(ctx, &model.ConnectorSession{
		BrokerAccountID: "acc-fallback-online",
		UserID:          "u1",
		DeviceID:        "android-1",
		ClientType:      model.ConnectorTypeAndroid,
		LastHeartbeatAt: now.Add(-5 * time.Second),
	}); err != nil {
		t.Fatalf("upsert session: %v", err)
	}

	base := newFakeStore()
	base.accounts["acc-mt5"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-mt5"}, UserID: "u1", BrokerType: model.BrokerTypeMT5,
		ExecutionVia: model.ExecutionViaConnector, IsActive: true,
	}
	base.accounts["acc-local-only"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-local-only"}, UserID: "u1", BrokerType: "ctrader",
		ExecutionVia: model.ExecutionViaConnector, IsActive: true,
	}
	base.accounts["acc-fallback-online"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-fallback-online"}, UserID: "u1", BrokerType: "ctrader",
		ExecutionVia: model.ExecutionViaConnectorFallbackCloud, IsActive: true,
	}
	base.accounts["acc-cloud"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-cloud"}, UserID: "u1", BrokerType: "paper",
		ExecutionVia: model.ExecutionViaCloud, IsActive: true,
	}
	store := &telemetryTrackingStore{fakeStore: base}

	registry := broker.NewRegistry()
	registry.Register("paper", func(accountID, brokerType string) (broker.Client, error) {
		return broker.NewPaperClient(accountID, brokerType), nil
	})

	svc := runner.NewService(store, registry, &fakePublisher{}, discardLogger(), runner.Options{
		Policy:        runner.DefaultDailyPolicy(),
		Clock:         func() time.Time { return now },
		ConnectorRepo: connRepo,
	})

	svc.RefreshTelemetry(ctx)

	if len(store.upserted) != 1 || store.upserted[0] != "acc-cloud" {
		t.Fatalf("expected only acc-cloud to be refreshed from cloud telemetry, got: %v", store.upserted)
	}
}

func TestRefreshTelemetryIsolatesHungBrokerFromOtherBrokers(t *testing.T) {
	now := time.Date(2026, 12, 10, 9, 30, 0, 0, time.UTC)

	base := newFakeStore()
	base.accounts["acc-ctrader-hung"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-ctrader-hung"}, UserID: "u1", BrokerType: "ctrader",
		ExecutionVia: model.ExecutionViaCloud, IsActive: true,
	}
	base.accounts["acc-matchtrader-ok"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-matchtrader-ok"}, UserID: "u2", BrokerType: "matchtrader",
		ExecutionVia: model.ExecutionViaCloud, IsActive: true,
	}
	kr, credCT := newTestKeyringAndCred(t, "acc-ctrader-hung")
	_, credMT := newTestKeyringAndCred(t, "acc-matchtrader-ok")
	store := &telemetryTrackingStore{
		fakeStore: base,
		creds: map[string]*model.Credential{
			"acc-ctrader-hung":   credCT,
			"acc-matchtrader-ok": credMT,
		},
	}

	hungStarted := make(chan struct{}, 1)
	registry := broker.NewRegistry()
	registry.Register("ctrader", func(accountID, brokerType string) (broker.Client, error) {
		return &blockingBrokerClient{
			PaperClient: broker.NewPaperClient(accountID, brokerType),
			started:     hungStarted,
		}, nil
	})
	registry.Register("matchtrader", func(accountID, brokerType string) (broker.Client, error) {
		return broker.NewPaperClient(accountID, brokerType), nil
	})

	svc := runner.NewService(store, registry, &fakePublisher{}, discardLogger(), runner.Options{
		Policy: runner.DefaultDailyPolicy(),
		Clock:  func() time.Time { return now },
	}).WithKeyring(kr)

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	svc.RefreshTelemetry(ctx)

	store.upMu.Lock()
	mtState, mtOK := store.states["acc-matchtrader-ok"]
	ctState, ctOK := store.states["acc-ctrader-hung"]
	store.upMu.Unlock()

	if !mtOK || !mtState.Connected {
		t.Fatalf("matchtrader seharusnya tetap tersinkron walau ctrader macet, dapat: ok=%v state=%+v", mtOK, mtState)
	}
	if !ctOK || ctState.Connected || ctState.LastError == "" {
		t.Fatalf("ctrader yang timeout seharusnya tercatat error tanpa menggantung, dapat: ok=%v state=%+v", ctOK, ctState)
	}
}
