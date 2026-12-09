package runner_test

import (
	"context"
	"math"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
)

func TestProtectionMultiStepSLJumpAndInitialLotPartial(t *testing.T) {
	now := time.Date(2026, 4, 15, 10, 0, 0, 0, time.UTC)
	rr5 := 5.0
	acct := &model.BrokerAccount{
		Base:       model.Base{ID: "acct-ms"},
		UserID:     "user-1",
		BrokerType: "matchtrader",
		Mode:       "auto",
		IsActive:   true,
		TargetRR:   &rr5,
	}
	acct.SetSLRules([]model.SLMoveRule{
		{TriggerR: 1.0, MoveSLToR: 0.0},
		{TriggerR: 2.0, MoveSLToR: 1.0},
		{TriggerR: 3.0, MoveSLToR: 2.0},
	})
	acct.SetPartialRules([]model.PartialCloseRule{
		{TriggerR: 1.0, Percent: 30},
		{TriggerR: 2.0, Percent: 40},
	})

	pb := newProtectionBroker(acct.ID)
	pb.live = []broker.PositionState{
		{Ticket: "T-MS", Symbol: "XAUUSD", Side: "BUY", Lots: 1.00, OpenPrice: 3000, StopLoss: 2990, TakeProfit: 3050, CurrentPrice: 3011},
	}

	svc, store := setupProtectionService(t, acct, pb, &now)
	store.positions["p-ms"] = &model.Position{
		Base:            model.Base{ID: "p-ms"},
		UserID:          acct.UserID,
		BrokerAccountID: acct.ID,
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		TicketNumber:    "T-MS",
		LotSize:         1.00,
		InitialLotSize:  1.00,
		OpenPrice:       3000,
		StopLoss:        2990,
		InitialStopLoss: 2990,
		TakeProfit:      3050,
		Status:          model.PositionStatusOpen,
		OpenedAt:        now.Add(-5 * time.Minute),
	}

	// Tick 1: harga +1.1R -> SL tahap 1 (BE 3000) + Partial tahap 1 (30% dari 1.00 = 0.30).
	svc.MonitorPositions(context.Background())

	if len(pb.modifyCalls) != 1 || math.Abs(*pb.modifyCalls[0].StopLoss-3000) > 1e-6 {
		t.Fatalf("tick 1 modifyCalls = %+v, want SL=3000", pb.modifyCalls)
	}
	if len(pb.partialCalls) != 1 || math.Abs(pb.partialCalls[0].Lots-0.30) > 1e-6 {
		t.Fatalf("tick 1 partialCalls = %+v, want 0.30 lot", pb.partialCalls)
	}
	pos := store.positions["p-ms"]
	if pos.SLRuleStepDone != 1 || pos.PartialRuleStepDone != 1 {
		t.Fatalf("tick 1 step done = (sl:%d, pc:%d), want (1, 1)", pos.SLRuleStepDone, pos.PartialRuleStepDone)
	}

	// Tick 2: harga melonjak langsung ke +3.2R (3032), live lots sekarang 0.70.
	// SL harus lompat langsung ke tahap 3 (+2R = 3020) dalam 1 call,
	// dan Partial tahap 2 menutup 40% dari InitialLotSize (1.00) = 0.40 lot, bukan 40% dari 0.70!
	now = now.Add(10 * time.Second)
	pb.live[0].CurrentPrice = 3032
	pb.live[0].StopLoss = 3000
	pb.live[0].Lots = 0.70
	svc.MonitorPositions(context.Background())

	if len(pb.modifyCalls) != 2 || math.Abs(*pb.modifyCalls[1].StopLoss-3020) > 1e-6 {
		t.Fatalf("tick 2 modifyCalls = %+v, want 2nd call SL=3020", pb.modifyCalls)
	}
	if len(pb.partialCalls) != 2 || math.Abs(pb.partialCalls[1].Lots-0.40) > 1e-6 {
		t.Fatalf("tick 2 partialCalls = %+v, want 2nd call 0.40 lot", pb.partialCalls)
	}
	pos = store.positions["p-ms"]
	if pos.SLRuleStepDone != 3 || pos.PartialRuleStepDone != 2 {
		t.Fatalf("tick 2 step done = (sl:%d, pc:%d), want (3, 2)", pos.SLRuleStepDone, pos.PartialRuleStepDone)
	}
	if math.Abs(pos.LotSize-0.30) > 1e-6 || math.Abs(pos.PartialClosedLot-0.70) > 1e-6 {
		t.Fatalf("tick 2 lots = (rem:%.2f, closed:%.2f), want (0.30, 0.70)", pos.LotSize, pos.PartialClosedLot)
	}

	// Tick 3: semua tahap selesai, tidak boleh ada broker call tambahan.
	now = now.Add(10 * time.Second)
	pb.live[0].CurrentPrice = 3040
	pb.live[0].StopLoss = 3020
	pb.live[0].Lots = 0.30
	svc.MonitorPositions(context.Background())

	if len(pb.modifyCalls) != 2 || len(pb.partialCalls) != 2 {
		t.Fatalf("tick 3 unexpected extra calls: modify=%d partial=%d", len(pb.modifyCalls), len(pb.partialCalls))
	}
}

func TestProtectionLegacyOpenPositionSkipsCompletedStep1(t *testing.T) {
	now := time.Date(2026, 4, 15, 10, 0, 0, 0, time.UTC)
	acct := &model.BrokerAccount{
		Base:       model.Base{ID: "acct-leg"},
		UserID:     "user-1",
		BrokerType: "matchtrader",
		Mode:       "auto",
		IsActive:   true,
	}
	acct.SetSLRules([]model.SLMoveRule{
		{TriggerR: 1.0, MoveSLToR: 0.0},
		{TriggerR: 2.0, MoveSLToR: 1.0},
	})

	pb := newProtectionBroker(acct.ID)
	pb.live = []broker.PositionState{
		{Ticket: "T-LEG", Symbol: "XAUUSD", Side: "BUY", Lots: 0.20, OpenPrice: 3000, StopLoss: 3000, TakeProfit: 3030, CurrentPrice: 3015},
	}

	beAt := now.Add(-2 * time.Minute)
	svc, store := setupProtectionService(t, acct, pb, &now)
	store.positions["p-leg"] = &model.Position{
		Base:             model.Base{ID: "p-leg"},
		UserID:           acct.UserID,
		BrokerAccountID:  acct.ID,
		Symbol:           "XAUUSD",
		Direction:        "BUY",
		TicketNumber:     "T-LEG",
		LotSize:          0.20,
		InitialLotSize:   0.20,
		OpenPrice:        3000,
		StopLoss:         3000,
		InitialStopLoss:  2990,
		TakeProfit:       3030,
		BreakevenMovedAt: &beAt, // Legacy BE sudah jalan, SLRuleStepDone masih 0
		Status:           model.PositionStatusOpen,
		OpenedAt:         now.Add(-5 * time.Minute),
	}

	// Harga +1.5R: tahap 1 sudah lewat (legacy), tahap 2 belum tercapai (+2R) -> 0 call.
	svc.MonitorPositions(context.Background())
	if len(pb.modifyCalls) != 0 {
		t.Fatalf("legacy BE position triggered step 1 again: %+v", pb.modifyCalls)
	}

	// Harga +2.1R: tahap 2 harus jalan (+1R = 3010).
	now = now.Add(10 * time.Second)
	pb.live[0].CurrentPrice = 3021
	svc.MonitorPositions(context.Background())
	if len(pb.modifyCalls) != 1 || math.Abs(*pb.modifyCalls[0].StopLoss-3010) > 1e-6 {
		t.Fatalf("expected step 2 SL=3010, got %+v", pb.modifyCalls)
	}
}

func TestProtectionUsesPositionSnapshotOverAccountDefault(t *testing.T) {
	now := time.Date(2026, 4, 20, 10, 0, 0, 0, time.UTC)
	// Akun default TIDAK punya SL rule, tapi posisi punya snapshot override SL 1R -> BE.
	acct := &model.BrokerAccount{
		Base:       model.Base{ID: "acct-snap"},
		UserID:     "user-1",
		BrokerType: "matchtrader",
		Mode:       "auto",
		IsActive:   true,
	}
	acct.SetSLRules(nil)
	acct.SetPartialRules(nil)

	rr3 := 3.0
	_, snapJSON, snapHash := model.CanonicalizeTradeManagement(
		&rr3,
		[]model.SLMoveRule{{TriggerR: 1.0, MoveSLToR: 0.0}},
		nil,
	)

	pb := newProtectionBroker(acct.ID)
	pb.live = []broker.PositionState{
		{Ticket: "T-SNAP", Symbol: "XAUUSD", Side: "BUY", Lots: 0.10, OpenPrice: 3000, StopLoss: 2990, TakeProfit: 3030, CurrentPrice: 3011},
	}
	svc, store := setupProtectionService(t, acct, pb, &now)
	store.positions["pos-snap"] = &model.Position{
		Base:                  model.Base{ID: "pos-snap"},
		UserID:                acct.UserID,
		BrokerAccountID:       acct.ID,
		Symbol:                "XAUUSD",
		Htf:                   "4H",
		Ltf:                   "15M",
		Direction:             "BUY",
		TicketNumber:          "T-SNAP",
		LotSize:               0.10,
		InitialLotSize:        0.10,
		OpenPrice:             3000,
		StopLoss:              2990,
		InitialStopLoss:       2990,
		TakeProfit:            3030,
		TradeMgmtHash:         snapHash,
		TradeMgmtSnapshotJSON: snapJSON,
		Status:                model.PositionStatusOpen,
		OpenedAt:              now.Add(-2 * time.Minute),
	}

	svc.MonitorPositions(context.Background())
	if len(pb.modifyCalls) != 1 || math.Abs(*pb.modifyCalls[0].StopLoss-3000) > 1e-6 {
		t.Fatalf("expected snapshot SL move to BE (3000), got %+v", pb.modifyCalls)
	}
}
