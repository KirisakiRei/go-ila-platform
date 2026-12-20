package repository

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"ila/backend/internal/model"
)

func TestDiscordRepositoryListCarryOverClosedInRange(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "discord.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Signal{}, &model.DiscordBroadcast{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if sqlDB, dbErr := db.DB(); dbErr == nil {
			_ = sqlDB.Close()
		}
	})

	repo := NewDiscordRepository(db)
	ctx := context.Background()

	// 1. Carry-over 14 Des yang TP Selasa 22 Des 07:00 UTC (trading day 2026-12-22) -> HARUS MASUK.
	evalTue := time.Date(2026, 12, 22, 7, 0, 0, 0, time.UTC)
	if err := db.Create(&model.Signal{
		SignalID:        "sig-carry-tp",
		Symbol:          "XAUUSD",
		Direction:       "SELL",
		Htf:             "W",
		Ltf:             "H4",
		StrategyVersion: "ila-2.0",
		SetupEvalStatus: model.EvalTP,
		SetupEvalRLower: 2.0,
		SetupEvalAt:     &evalTue,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.RecordBroadcast(ctx, &model.DiscordBroadcast{
		SignalID: "sig-carry-tp", Symbol: "XAUUSD", Direction: "SELL",
		StrategyVersion: "ila-2.0", Htf: "W", Ltf: "H4", RiskReward: 2.0,
		DailySeq: 3, CycleSeq: 1, CycleLimit: 2,
		GuildID: "111", ChannelID: "222", MessageID: "333",
		SentDate: "2026-12-14", SentAt: time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC),
	}); err != nil {
		t.Fatal(err)
	}

	// 2. Carry-over 15 Des tanpa row signal.setup_eval_at, fallback outcome_notified_at 22 Des -> HARUS MASUK.
	notifTue := time.Date(2026, 12, 22, 14, 0, 0, 0, time.UTC)
	if err := repo.RecordBroadcast(ctx, &model.DiscordBroadcast{
		SignalID: "sig-carry-fallback", Symbol: "XAUUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", Htf: "D", Ltf: "H1", RiskReward: 2.0,
		DailySeq: 2, CycleSeq: 1, OutcomeStatus: model.EvalSL, OutcomeNotifiedAt: &notifTue,
		SentDate: "2026-12-15", SentAt: time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC),
	}); err != nil {
		t.Fatal(err)
	}

	// 3. Sinyal periode sama (22 Des) yang TP di hari sama -> BUKAN carry-over (tidak boleh masuk).
	if err := db.Create(&model.Signal{
		SignalID:        "sig-same-period",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		SetupEvalStatus: model.EvalTP,
		SetupEvalRLower: 2.0,
		SetupEvalAt:     &evalTue,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.RecordBroadcast(ctx, &model.DiscordBroadcast{
		SignalID: "sig-same-period", Symbol: "XAUUSD", Direction: "BUY",
		StrategyVersion: "ila-2.0", Htf: "H4", Ltf: "M15", RiskReward: 2.0,
		SentDate: "2026-12-22", SentAt: time.Date(2026, 12, 22, 2, 0, 0, 0, time.UTC),
	}); err != nil {
		t.Fatal(err)
	}

	// 4. Carry-over 14 Des yang masih RUNNING -> tidak boleh masuk.
	if err := db.Create(&model.Signal{
		SignalID:        "sig-still-running",
		Symbol:          "XAUUSD",
		Direction:       "SELL",
		SetupEvalStatus: model.EvalRunning,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.RecordBroadcast(ctx, &model.DiscordBroadcast{
		SignalID: "sig-still-running", Symbol: "XAUUSD", Direction: "SELL",
		StrategyVersion: "ila-2.0", Htf: "W", Ltf: "H4", RiskReward: 2.0,
		SentDate: "2026-12-14", SentAt: time.Date(2026, 12, 14, 15, 0, 0, 0, time.UTC),
	}); err != nil {
		t.Fatal(err)
	}

	// Cek rentang Mingguan W52 (2026-12-21..2026-12-26).
	rows, err := repo.ListCarryOverClosedInRange(ctx, "2026-12-21", "2026-12-26")
	if err != nil {
		t.Fatalf("ListCarryOverClosedInRange error: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("diharapkan 2 carry-over (sig-carry-tp + sig-carry-fallback), dapat %d: %+v", len(rows), rows)
	}
	if rows[0].SignalID != "sig-carry-tp" || rows[0].DailySeq != 3 || rows[0].CycleSeq != 1 || rows[0].EvalStatus != model.EvalTP {
		t.Fatalf("baris carry-over #1 tidak sesuai: %+v", rows[0])
	}
	if rows[1].SignalID != "sig-carry-fallback" || rows[1].EvalStatus != model.EvalSL {
		t.Fatalf("baris carry-over #2 fallback tidak sesuai: %+v", rows[1])
	}

	// Cek rentang Bulanan Desember (2026-12-01..2026-12-31): semua entry masih di Des -> 0 carry-over.
	monthly, err := repo.ListCarryOverClosedInRange(ctx, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatalf("ListCarryOverClosedInRange bulanan error: %v", err)
	}
	if len(monthly) != 0 {
		t.Fatalf("bulanan Des tidak boleh punya carry-over dari Des sendiri, dapat %d", len(monthly))
	}
}
