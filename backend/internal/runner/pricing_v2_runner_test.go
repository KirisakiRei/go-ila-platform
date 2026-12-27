package runner_test

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
	"ila/backend/internal/settings"
)

type staticFlags struct {
	bools map[string]bool
	ints  map[string]int
}

func (f staticFlags) Bool(_ context.Context, key string, fallback bool) bool {
	if v, ok := f.bools[key]; ok {
		return v
	}
	return fallback
}

func (f staticFlags) Int(_ context.Context, key string, fallback int) int {
	if v, ok := f.ints[key]; ok {
		return v
	}
	return fallback
}

func TestPricingV2_EvaluateDailyUnlimitedAndBlocked(t *testing.T) {
	// Free (MaxTrades == 0): selalu ditolak.
	if got := runner.EvaluateDaily(runner.DailyStatus{}, runner.DailyPolicy{MaxTrades: 0}); got != runner.RejectDailyQuota {
		t.Fatalf("MaxTrades=0 harus RejectDailyQuota, dapat %q", got)
	}
	// Paid unlimited (MaxTrades == -1): 25 trade/hari tetap lolos selama tidak ada posisi terbuka & tidak kena win stop.
	unlimited := runner.DailyPolicy{MaxTrades: model.UnlimitedMaxDailyTrades, StopAfterWin: false, MaxWinStop: 0, MaxLosses: 0}
	if got := runner.EvaluateDaily(runner.DailyStatus{TotalTrades: 25, LossCount: 10}, unlimited); got != runner.RejectNone {
		t.Fatalf("MaxTrades=-1 harus lolos 25 trade, dapat %q", got)
	}
	// Tetap menghormati OpenCount > 0 dan MaxWinStop.
	if got := runner.EvaluateDaily(runner.DailyStatus{OpenCount: 1}, unlimited); got != runner.RejectOpenPosition {
		t.Fatalf("OpenCount=1 harus RejectOpenPosition, dapat %q", got)
	}
	winStop := runner.DailyPolicy{MaxTrades: model.UnlimitedMaxDailyTrades, StopAfterWin: true, MaxWinStop: 2}
	if got := runner.EvaluateDaily(runner.DailyStatus{WinCount: 2, TotalTrades: 2}, winStop); got != runner.RejectDailyWin {
		t.Fatalf("WinCount=2 dengan MaxWinStop=2 harus RejectDailyWin, dapat %q", got)
	}
}

func TestPricingV2_FreeUserQuotaTwoReadySignalsPerCyclePerWIBDay(t *testing.T) {
	now := time.Date(2026, 12, 9, 8, 0, 0, 0, time.UTC) // Rabu 15:00 WIB
	store := newFakeStore()
	store.users["u-free"] = &model.User{
		Base:   model.Base{ID: "u-free"},
		Tier:   model.TierFree,
		Role:   "user",
		Status: model.UserStatusActive,
	}
	store.subs = append(store.subs, model.Subscription{
		UserID:   "u-free",
		Symbol:   "XAUUSD",
		IsActive: true,
	})

	pub := &fakePublisher{}
	svc := newWeekdayService(store, pub, func() time.Time { return now })

	// 3 sinyal READY_TO_ENTRY pada cycle H4/M15 di hari WIB yang sama:
	// hanya 2 pertama yang boleh masuk ke user_signal user Free.
	for i, id := range []string{"sig-h4-1", "sig-h4-2", "sig-h4-3"} {
		sig := weekdaySignal(id, "XAUUSD", now.Add(time.Duration(i)*time.Minute), float64(i))
		sig.Htf = "H4"
		sig.Ltf = "M15"
		svc.HandleSignal(context.Background(), sig)
	}

	gotH4 := 0
	for _, id := range []string{"sig-h4-1", "sig-h4-2", "sig-h4-3"} {
		if _, ok := store.userSignals["u-free|"+id]; ok {
			gotH4++
		}
	}
	if gotH4 != 2 {
		t.Fatalf("Free user harus menerima tepat 2 sinyal H4/M15 per hari WIB, dapat %d", gotH4)
	}

	// Cycle lain (M15/M1) di hari yang sama tetap punya kuota 2 sendiri.
	sigM15 := weekdaySignal("sig-m15-1", "XAUUSD", now.Add(10*time.Minute), 10)
	sigM15.Htf = "M15"
	sigM15.Ltf = "M1"
	svc.HandleSignal(context.Background(), sigM15)
	if _, ok := store.userSignals["u-free|sig-m15-1"]; !ok {
		t.Fatal("Free user harus tetap menerima sinyal pada cycle lain (M15/M1)")
	}
}

func TestPricingV2_SlotLimitExceededBlocksSecondAccountOnBasic(t *testing.T) {
	now := time.Date(2026, 12, 9, 8, 0, 0, 0, time.UTC)
	store := newFakeStore()
	store.users["u-basic"] = &model.User{
		Base:   model.Base{ID: "u-basic"},
		Tier:   model.TierBasic,
		Role:   "user",
		Status: model.UserStatusActive,
	}
	// User punya 2 akun aktif (misal bekas downgrade dari Plus ke Basic yang slotnya 1).
	store.accounts["acc-1"] = &model.BrokerAccount{
		Base:        model.Base{ID: "acc-1", CreatedAt: now.Add(-48 * time.Hour)},
		UserID:      "u-basic",
		BrokerType:  "paper",
		Mode:        "manual",
		RiskPercent: 0.5,
		IsActive:    true,
		IsDryRun:    true,
	}
	store.accounts["acc-2"] = &model.BrokerAccount{
		Base:        model.Base{ID: "acc-2", CreatedAt: now.Add(-24 * time.Hour)},
		UserID:      "u-basic",
		BrokerType:  "paper",
		Mode:        "manual",
		RiskPercent: 0.5,
		IsActive:    true,
		IsDryRun:    true,
	}
	store.subs = append(store.subs, model.Subscription{UserID: "u-basic", Symbol: "XAUUSD", IsActive: true})

	pub := &fakePublisher{}
	svc := newWeekdayService(store, pub, func() time.Time { return now })

	sig := weekdaySignal("sig-slot-1", "XAUUSD", now, 0)
	sig.Htf = "H4"
	sig.Ltf = "M15"
	svc.HandleSignal(context.Background(), sig)

	// Akun kedua (acc-2) melebihi slot -> Approve ditolak RejectSlotLimitExceeded.
	r2, err := svc.Approve(context.Background(), "u-basic", sig.SignalId, "acc-2")
	if err != nil {
		t.Fatalf("Approve acc-2 error: %v", err)
	}
	if r2 != runner.RejectSlotLimitExceeded {
		t.Fatalf("acc-2 (melebihi slot Basic) harus ditolak RejectSlotLimitExceeded, dapat %q", r2)
	}
	// Akun pertama (acc-1) masuk slot 1 -> Approve lolos.
	if r1, err := svc.Approve(context.Background(), "u-basic", sig.SignalId, "acc-1"); err != nil || r1 != runner.RejectNone {
		t.Fatalf("acc-1 (dalam slot Basic) harus lolos Approve, dapat reason=%q err=%v", r1, err)
	}
}

func TestPricingV2_ILA3UnderDevelopmentBlocksPlusAllowsPioneerAndAdmin(t *testing.T) {
	now := time.Date(2026, 12, 9, 8, 0, 0, 0, time.UTC)
	store := newFakeStore()
	store.users["u-plus"] = &model.User{Base: model.Base{ID: "u-plus"}, Tier: model.TierPlus, Role: "user", Status: model.UserStatusActive}
	store.users["u-pioneer"] = &model.User{Base: model.Base{ID: "u-pioneer"}, Tier: model.TierPioneer, Role: "user", Status: model.UserStatusActive}
	store.users["u-pioneer-beta"] = &model.User{Base: model.Base{ID: "u-pioneer-beta"}, Tier: model.TierPioneer, Role: "user", Status: model.UserStatusActive, ILA3BetaAllowed: true}
	store.users["u-admin"] = &model.User{Base: model.Base{ID: "u-admin"}, Tier: model.TierPlus, Role: "admin", Status: model.UserStatusActive}
	store.accounts["acc-plus"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-plus", CreatedAt: now.Add(-time.Hour)}, UserID: "u-plus", BrokerType: "paper", Mode: "manual", RiskPercent: 0.5, IsActive: true, IsDryRun: true,
	}
	store.accounts["acc-pioneer"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-pioneer", CreatedAt: now.Add(-time.Hour)}, UserID: "u-pioneer", BrokerType: "paper", Mode: "manual", RiskPercent: 0.5, IsActive: true, IsDryRun: true,
	}
	store.accounts["acc-pioneer-beta"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-pioneer-beta", CreatedAt: now.Add(-time.Hour)}, UserID: "u-pioneer-beta", BrokerType: "paper", Mode: "manual", RiskPercent: 0.5, IsActive: true, IsDryRun: true,
	}
	store.accounts["acc-admin"] = &model.BrokerAccount{
		Base: model.Base{ID: "acc-admin", CreatedAt: now.Add(-time.Hour)}, UserID: "u-admin", BrokerType: "paper", Mode: "manual", RiskPercent: 0.5, IsActive: true, IsDryRun: true,
	}
	store.subs = append(store.subs,
		model.Subscription{UserID: "u-plus", Symbol: "EURUSD", IsActive: true},
		model.Subscription{UserID: "u-plus", Symbol: "XAUUSD", IsActive: true},
		model.Subscription{UserID: "u-pioneer", Symbol: "GBPUSD", IsActive: true},
		model.Subscription{UserID: "u-pioneer", Symbol: "XAUUSD", IsActive: true},
		model.Subscription{UserID: "u-pioneer-beta", Symbol: "XAUUSD", IsActive: true},
		model.Subscription{UserID: "u-admin", Symbol: "XAUUSD", IsActive: true},
	)
	store.switches["EURUSD|acc-plus"] = map[string]bool{"ila-3.0": true}
	store.switches["XAUUSD|acc-plus"] = map[string]bool{"ila-3.0": true}
	store.switches["GBPUSD|acc-pioneer"] = map[string]bool{"ila-3.0": true}
	store.switches["XAUUSD|acc-pioneer"] = map[string]bool{"ila-3.0": true}
	store.switches["XAUUSD|acc-pioneer-beta"] = map[string]bool{"ila-3.0": true}
	store.switches["XAUUSD|acc-admin"] = map[string]bool{"ila-3.0": true}

	reg := broker.NewRegistry()
	reg.Register("paper", func(accountID, brokerType string) (broker.Client, error) {
		return broker.NewPaperClient(accountID, brokerType), nil
	})
	svc := runner.NewService(store, reg, &fakePublisher{}, discardLogger(), runner.Options{
		Policy:          runner.DefaultDailyPolicy(),
		AutoExecute:     true,
		MarketOpenCheck: false,
		Settings:        ila3General(),
		Clock:           func() time.Time { return now },
		Flags: staticFlags{bools: map[string]bool{
			settings.KeyILA3UnderDevelopment: true,
			settings.KeyAutoExecute:          true,
		}},
	})

	// ComputeRequirements hanya boleh meminta simbol ILA 3.0 milik Pioneer/Admin (XAUUSD), bukan milik Plus saja (EURUSD).
	reqs, err := svc.ComputeRequirements(context.Background(), []runner.StrategyLocation{{Strategy: "ila-3.0", Addr: "ila3:9444"}})
	if err != nil {
		t.Fatalf("ComputeRequirements: %v", err)
	}
	if len(reqs["ila-3.0"]) != 1 || reqs["ila-3.0"][0] != "XAUUSD" {
		t.Fatalf("ComputeRequirements ila-3.0 = %v, ingin hanya [XAUUSD]", reqs["ila-3.0"])
	}

	sig := weekdaySignal("sig-ila3-dev", "XAUUSD", now, 0)
	sig.StrategyVersion = "ila-3.0"
	sig.Htf = "H4"
	sig.Ltf = "M15"
	svc.HandleSignal(context.Background(), sig)

	if rUser, err := svc.Approve(context.Background(), "u-plus", sig.SignalId, "acc-plus"); err != nil || rUser != runner.RejectEntitlement {
		t.Fatalf("user Plus harus ditolak RejectEntitlement saat ILA 3.0 under development, dapat reason=%q err=%v", rUser, err)
	}
	if rPioneer, err := svc.Approve(context.Background(), "u-pioneer", sig.SignalId, "acc-pioneer"); err != nil || rPioneer != runner.RejectEntitlement {
		t.Fatalf("user Pioneer tanpa allowlist harus ditolak RejectEntitlement saat under development, dapat reason=%q err=%v", rPioneer, err)
	}
	if rPioneerBeta, err := svc.Approve(context.Background(), "u-pioneer-beta", sig.SignalId, "acc-pioneer-beta"); err != nil || rPioneerBeta != runner.RejectNone {
		t.Fatalf("user allowlist beta harus boleh Approve ILA 3.0 saat under development, dapat reason=%q err=%v", rPioneerBeta, err)
	}
	if rAdmin, err := svc.Approve(context.Background(), "u-admin", sig.SignalId, "acc-admin"); err != nil || rAdmin != runner.RejectNone {
		t.Fatalf("admin harus tetap boleh Approve ILA 3.0 saat under development, dapat reason=%q err=%v", rAdmin, err)
	}
}
