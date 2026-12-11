package runner_test

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
)

type atomicRaceFakeStore struct {
	*fakeStore
	alreadyClosed bool
}

func (s *atomicRaceFakeStore) ClosePositionIfOpen(_ context.Context, pos *model.Position) (bool, error) {
	if s.alreadyClosed {
		return false, nil
	}
	return true, s.fakeStore.ClosePosition(context.Background(), pos)
}

func TestMonitorPositionsSkipsDailyQuotaWhenAlreadyClosedAtomically(t *testing.T) {
	now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	base := newFakeStore()
	base.users["u-race"] = &model.User{Base: model.Base{ID: "u-race"}, Name: "Ryan", Tier: model.TierUltimate, Status: "active"}
	base.accounts["acc-race"] = &model.BrokerAccount{
		Base:       model.Base{ID: "acc-race"},
		UserID:     "u-race",
		BrokerType: "matchtrader",
		Label:      "MT Fallback",
		IsActive:   true,
	}
	base.positions["pos-race-1"] = &model.Position{
		Base:            model.Base{ID: "pos-race-1"},
		UserID:          "u-race",
		BrokerAccountID: "acc-race",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		LotSize:         0.1,
		InitialLotSize:  0.1,
		OpenPrice:       2650,
		StopLoss:        2645,
		InitialStopLoss: 2645,
		Status:          model.PositionStatusOpen,
		TicketNumber:    "TKT-RACE-1",
		OpenedAt:        now.Add(-5 * time.Minute),
	}

	pb := newProtectionBroker("acc-race")
	pb.closed = []broker.ClosedPosition{{
		Ticket:    "TKT-RACE-1",
		ExitPrice: 2660,
		Profit:    100,
		Reason:    broker.CloseReasonTP,
		ClosedAt:  now.Unix(),
	}}

	reg := broker.NewRegistry()
	reg.Register("matchtrader", func(_, _ string) (broker.Client, error) { return pb, nil })

	// Simulasi race: saat ListOpenPositions masih OPEN, namun sebelum monitor menulis close,
	// konektor lokal sudah lebih dulu menutup posisi (RowsAffected = 0).
	store := &atomicRaceFakeStore{fakeStore: base, alreadyClosed: true}
	svc := runner.NewService(store, reg, &fakePublisher{}, discardLogger(), runner.Options{
		Policy: runner.DefaultDailyPolicy(),
		Clock:  func() time.Time { return now },
	})

	svc.MonitorPositions(context.Background())

	summary, _ := base.GetAccountDailySummary(context.Background(), "acc-race", runner.DayKey(now))
	if summary != nil && (summary.WinCount != 0 || summary.LossCount != 0) {
		t.Fatalf("kuota harian ikut bertambah padahal posisi sudah ditutup proses lain: %+v", summary)
	}
}

func TestApproveReturnsPreviousFailureReasonInsteadOfDuplicate(t *testing.T) {
	store := newFakeStore()
	pub := &fakePublisher{}
	addUser(store, "u-fail", "ultimate", "manual", true)

	svc := newService(store, pub)
	svc.HandleSignal(context.Background(), readySignal("XAUUSD", time.Hour))

	store.executions["exec:sig-XAUUSD:acct-u-fail"] = &model.ExecutionRecord{
		UserID:          "u-fail",
		SignalID:        "sig-XAUUSD",
		BrokerAccountID: "acct-u-fail",
		IdempotencyKey:  "exec:sig-XAUUSD:acct-u-fail",
		Status:          "FAILED",
		FailureReason:   "Slippage lokal 2.88 melewati batas 0.75",
		CreatedAt:       time.Now().Add(-5 * time.Second),
	}

	reason, err := svc.Approve(context.Background(), "u-fail", "sig-XAUUSD", "acct-u-fail")
	if err != nil {
		t.Fatalf("Approve error tak terduga: %v", err)
	}
	if reason != "Slippage lokal 2.88 melewati batas 0.75" {
		t.Fatalf("reason=%q, ingin alasan slippage asli (bukan RejectDuplicate)", reason)
	}
}
