package runner

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestRefreshTradeManagementStatsAggregationAndDryRunExclusion(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file::memory:?cache=shared"), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(
		&model.BrokerAccount{},
		&model.AccountPairTimeframe{},
		&model.Position{},
		&model.TradeManagementStat{},
		&model.TradingPair{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	rr3 := 3.0
	acct1 := model.BrokerAccount{
		Base:       model.Base{ID: "acct-1"},
		UserID:     "u-1",
		BrokerType: "matchtrader",
		Mode:       "auto",
		IsActive:   true,
		TargetRR:   &rr3,
	}
	acct1.SetSLRules([]model.SLMoveRule{{TriggerR: 1, MoveSLToR: 0}, {TriggerR: 2, MoveSLToR: 1}})
	acct1.SetPartialRules([]model.PartialCloseRule{{TriggerR: 1.5, Percent: 50}})
	acct2 := model.BrokerAccount{
		Base:       model.Base{ID: "acct-2"},
		UserID:     "u-2",
		BrokerType: "ctrader",
		Mode:       "auto",
		IsActive:   true,
		TargetRR:   &rr3,
	}
	acct2.SetSLRules([]model.SLMoveRule{{TriggerR: 1, MoveSLToR: 0}, {TriggerR: 2, MoveSLToR: 1}})
	acct2.SetPartialRules([]model.PartialCloseRule{{TriggerR: 1.5, Percent: 50}})

	if err := db.Create(&acct1).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&acct2).Error; err != nil {
		t.Fatal(err)
	}

	resolved := model.ResolveAccountTradeManagement(&acct1, nil)
	now := time.Date(2026, 4, 20, 12, 0, 0, 0, time.UTC)

	// 16 trade real (10 win @ +2R, 2 BE @ 0R, 4 loss @ -1R) dari 2 akun berbeda + 3 dry-run (harus diabaikan).
	for i := 0; i < 16; i++ {
		acctID := "acct-1"
		if i%2 == 1 {
			acctID = "acct-2"
		}
		outcome := 2.0
		status := model.PositionStatusClosedTP
		if i >= 10 && i < 12 {
			outcome = 0.0
			status = model.PositionStatusClosedManual
		} else if i >= 12 {
			outcome = -1.0
			status = model.PositionStatusClosedSL
		}
		if err := db.Create(&model.Position{
			UserID:                "u-1",
			BrokerAccountID:       acctID,
			Symbol:                "XAUUSD",
			Htf:                   "H4",
			Ltf:                   "M15",
			Direction:             "BUY",
			OutcomeR:              outcome,
			Status:                status,
			IsDryRun:              false,
			TradeMgmtHash:         resolved.Hash,
			TradeMgmtSnapshotJSON: resolved.CanonicalJSON,
			OpenedAt:              now,
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	// Dry-run harus tidak masuk statistik.
	if err := db.Create(&model.Position{
		UserID:                "u-1",
		BrokerAccountID:       "acct-1",
		Symbol:                "XAUUSD",
		Htf:                   "H4",
		Ltf:                   "M15",
		Direction:             "BUY",
		OutcomeR:              10.0,
		Status:                model.PositionStatusClosedTP,
		IsDryRun:              true,
		TradeMgmtHash:         resolved.Hash,
		TradeMgmtSnapshotJSON: resolved.CanonicalJSON,
		OpenedAt:              now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	repo := repository.NewTradeManagementStatRepository(db)
	rowsCount, err := RefreshTradeManagementStats(context.Background(), repo, now)
	if err != nil {
		t.Fatalf("RefreshTradeManagementStats: %v", err)
	}
	// 4 scope: Global, XAUUSD, H4-M15, XAUUSD+H4-M15
	if rowsCount != 4 {
		t.Fatalf("rowsCount = %d, want 4", rowsCount)
	}

	st, err := repo.FindByScopeAndHash(context.Background(), "XAUUSD", "H4", "M15", resolved.Hash)
	if err != nil {
		t.Fatalf("FindByScopeAndHash: %v", err)
	}
	if st.TotalTrades != 16 || st.WinTrades != 10 || st.BreakevenTrades != 2 || st.LossTrades != 4 {
		t.Fatalf("unexpected trade counts: %+v", st)
	}
	if st.UniqueAccountCount != 2 {
		t.Fatalf("unique accounts = %d, want 2", st.UniqueAccountCount)
	}
	if !st.IsOfficial || st.OfficialLabel != "Safe Runner 3R" {
		t.Fatalf("expected official preset Safe Runner 3R, got is_official=%v label=%q", st.IsOfficial, st.OfficialLabel)
	}
	if st.WinRate != 62.5 || st.TotalR != 16.0 || st.AvgR != 1.0 {
		t.Fatalf("got wr=%.2f total_r=%.2f avg_r=%.3f, want 62.5 / 16.0 / 1.0", st.WinRate, st.TotalR, st.AvgR)
	}
}
