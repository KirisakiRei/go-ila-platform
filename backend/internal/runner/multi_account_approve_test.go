package runner_test

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
)

func TestApproveMultiAccountAllowsSecondAccountAfterFirstConsumedOrRejected(t *testing.T) {
	weekday := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC) // Wednesday
	store := newFakeStore()
	pub := &fakePublisher{}

	store.users["u-multi"] = &model.User{
		Base:   model.Base{ID: "u-multi"},
		Name:   "Multi",
		Tier:   "plus",
		Status: "active",
	}
	store.accounts["acct-A"] = &model.BrokerAccount{
		Base:        model.Base{ID: "acct-A"},
		UserID:      "u-multi",
		BrokerType:  "paper",
		Mode:        "manual",
		IsActive:    true,
		IsDryRun:    true,
		RiskPercent: 0.5,
	}
	store.accounts["acct-B"] = &model.BrokerAccount{
		Base:        model.Base{ID: "acct-B"},
		UserID:      "u-multi",
		BrokerType:  "paper",
		Mode:        "manual",
		IsActive:    true,
		IsDryRun:    true,
		RiskPercent: 0.5,
	}

	sig := &model.Signal{
		SignalID:        "sig-multi-1",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Direction:       "BUY",
		EntryPrice:      4120.50,
		StopLoss:        4112.30,
		TakeProfit:      4149.20,
		RiskReward:      3.5,
		Status:          model.SignalStatusReadyToEntry,
		PublishedAt:     weekday.Add(-1 * time.Minute),
		ExpiresAt:       weekday.Add(15 * time.Minute),
	}
	store.signals[sig.SignalID] = sig

	registry := broker.NewRegistry()
	registry.Register("paper", func(accountID, brokerType string) (broker.Client, error) {
		return broker.NewPaperClient(accountID, brokerType), nil
	})
	svc := runner.NewService(store, registry, pub, discardLogger(), runner.Options{
		Policy:          runner.DefaultDailyPolicy(),
		SlippageGuard:   false,
		AutoExecute:     true,
		MarketOpenCheck: false,
		Clock:           func() time.Time { return weekday },
		Settings:        ila3General(),
	})

	// 1) Eksekusi manual pada Akun A sukses.
	reasonA, err := svc.Approve(context.Background(), "u-multi", sig.SignalID, "acct-A")
	if err != nil {
		t.Fatalf("Approve acct-A error: %v", err)
	}
	if reasonA != runner.RejectNone {
		t.Fatalf("Approve acct-A rejected: %q", reasonA)
	}

	// 2) Ulangi Akun A harus ditolak (duplikat / sudah tereksekusi).
	reasonA2, err := svc.Approve(context.Background(), "u-multi", sig.SignalID, "acct-A")
	if err != nil {
		t.Fatalf("Approve acct-A repeat error: %v", err)
	}
	if reasonA2 == runner.RejectNone {
		t.Fatal("Approve ulang acct-A tidak boleh berhasil")
	}

	// 3) Eksekusi manual pada Akun B tetap berhasil walau user_signal sudah CONSUMED oleh Akun A.
	reasonB, err := svc.Approve(context.Background(), "u-multi", sig.SignalID, "acct-B")
	if err != nil {
		t.Fatalf("Approve acct-B error: %v", err)
	}
	if reasonB != runner.RejectNone {
		t.Fatalf("Approve acct-B harus berhasil, malah ditolak: %q", reasonB)
	}

	// 4) Setelah Akun B sukses, coba ulang Akun A lagi harus tetap RejectDuplicate (bukan lolos).
	reasonA3, err := svc.Approve(context.Background(), "u-multi", sig.SignalID, "acct-A")
	if err != nil {
		t.Fatalf("Approve acct-A third error: %v", err)
	}
	if reasonA3 != runner.RejectDuplicate {
		t.Fatalf("Approve ulang acct-A setelah acct-B harus RejectDuplicate, dapat %q", reasonA3)
	}
}
