package repository

import (
	"context"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

func TestSignalSetupIsolationAndBackfill(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:signal_setup_isolation?mode=memory&cache=shared"), &gorm.Config{
		Logger: logger.Discard,
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&model.Signal{}, &model.SignalSetupILA2{}, &model.SignalSetupILA3{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	sig2 := model.Signal{
		SignalID:        "sig-2-a",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		Direction:       "SELL",
		EntryPrice:      3604.5,
		StopLoss:        3610.0,
		TakeProfit:      3593.5,
		RiskReward:      2.0,
		Status:          model.SignalStatusReadyToEntry,
		HtfSweepJSON:    `{"detected":true,"direction":"SELL","fvg":{"type":"SIBI","top":3615,"bottom":3610},"details":"SIBI H4: C2 closure aktif"}`,
		CisdJSON:        `{"detected":true,"direction":"SELL","cisd_level":3605,"extreme_sl":3610,"details":"-CISD terkonfirmasi (CISD Model 1)"}`,
		PublishedAt:     now,
		ExpiresAt:       now.Add(time.Hour),
	}
	sig3 := model.Signal{
		SignalID:        "sig-3-a",
		Symbol:          "EURUSD",
		StrategyVersion: "ila-3.0",
		Htf:             "H1",
		Ltf:             "M5",
		Direction:       "BUY",
		EntryPrice:      1.0850,
		StopLoss:        1.0830,
		TakeProfit:      1.0890,
		RiskReward:      2.0,
		Status:          model.SignalStatusReadyToEntry,
		SetupType:       "ENTRY_1_REVERSAL",
		QuarterInfo:     "Q2",
		SSMTResult:      "SSMT valid",
		HtfSweepJSON:    `{"detected":true,"direction":"BUY","details":"Swing Low H1"}`,
		CisdJSON:        `{"detected":true,"direction":"BUY","cisd_level":1.0848,"extreme_sl":1.0830,"details":"+CISD terkonfirmasi (CISD Model 3)"}`,
		PublishedAt:     now,
		ExpiresAt:       now.Add(time.Hour),
	}
	if err := db.Create(&sig2).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&sig3).Error; err != nil {
		t.Fatal(err)
	}

	c2, c3, err := BackfillSignalSetups(ctx, db)
	if err != nil {
		t.Fatalf("backfill: %v", err)
	}
	if c2 != 1 || c3 != 1 {
		t.Fatalf("expected backfill counts (1, 1), got (%d, %d)", c2, c3)
	}

	// Idempotent re-run must keep exactly 1 row in each table.
	if _, _, err := BackfillSignalSetups(ctx, db); err != nil {
		t.Fatalf("second backfill: %v", err)
	}

	repo := NewSignalSetupRepository(db)
	got2, err := repo.FindILA2BySignalID(ctx, "sig-2-a")
	if err != nil || got2.HtfKeyLevelSubtype != "SIBI" || got2.CisdModel != "MODEL_1" {
		t.Fatalf("unexpected ila2 row: %+v err=%v", got2, err)
	}
	if _, err := repo.FindILA3BySignalID(ctx, "sig-2-a"); err == nil {
		t.Fatalf("ila2 signal must not exist in signal_setup_ila3")
	}

	got3, err := repo.FindILA3BySignalID(ctx, "sig-3-a")
	if err != nil || got3.SetupType != "ENTRY_1_REVERSAL" || got3.CisdModel != "MODEL_3" {
		t.Fatalf("unexpected ila3 row: %+v err=%v", got3, err)
	}
	if _, err := repo.FindILA2BySignalID(ctx, "sig-3-a"); err == nil {
		t.Fatalf("ila3 signal must not exist in signal_setup_ila2")
	}

	// Outcome sync updates only the matching strategy table.
	evalAt := now.Add(30 * time.Minute)
	if err := syncSignalSetupOutcome(ctx, db, "ila-2.0", "sig-2-a", &model.UserSignalEval{
		Status: model.EvalTP,
		RLower: 2.0,
		Price:  3593.5,
		At:     &evalAt,
	}); err != nil {
		t.Fatalf("sync outcome: %v", err)
	}
	updated2, err := repo.FindILA2BySignalID(ctx, "sig-2-a")
	if err != nil || updated2.OutcomeStatus != model.EvalTP || updated2.OutcomeR != 2.0 {
		t.Fatalf("expected TP outcome on ila2: %+v err=%v", updated2, err)
	}
	unchanged3, err := repo.FindILA3BySignalID(ctx, "sig-3-a")
	if err != nil || unchanged3.OutcomeStatus != "" {
		t.Fatalf("ila3 outcome must stay untouched: %+v err=%v", unchanged3, err)
	}
}
