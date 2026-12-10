package runner_test

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
)

type telemetryTrackingStore struct {
	*fakeStore
	upserted []string
}

func (s *telemetryTrackingStore) UpsertAccountState(_ context.Context, state *model.BrokerAccountState) error {
	s.upserted = append(s.upserted, state.BrokerAccountID)
	return nil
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
