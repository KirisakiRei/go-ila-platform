package repository

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

func TestListForUserFilteredIsolatesCycleAndSupportsTimeframeAliases(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "signals_filter.db")), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Signal{}, &model.Subscription{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if sqlDB, dbErr := db.DB(); dbErr == nil {
			_ = sqlDB.Close()
		}
	})

	ctx := context.Background()
	now := time.Now().UTC()
	userID := uuid.NewString()

	if err := db.Create(&model.Subscription{
		Base:       model.Base{ID: uuid.NewString()},
		UserID:     userID,
		Symbol:     "XAUUSD",
		FeedSource: "FOREXCOM",
		IsActive:   true,
	}).Error; err != nil {
		t.Fatal(err)
	}

	// 1. Sinyal Monthly Cycle (W/H4) lama yang masih RUNNING (7 hari lalu).
	if err := db.Create(&model.Signal{
		Base:            model.Base{ID: uuid.NewString()},
		SignalID:        "sig-xau-w-h4-old",
		Symbol:          "XAUUSD",
		FeedSource:      "FOREXCOM",
		StrategyVersion: "ila-2.0",
		Htf:             "W",
		Ltf:             "H4",
		Direction:       "SELL",
		Status:          model.SignalStatusExpired,
		SetupEvalStatus: model.EvalRunning,
		PublishedAt:     now.Add(-7 * 24 * time.Hour),
		ExpiresAt:       now.Add(-6 * 24 * time.Hour),
	}).Error; err != nil {
		t.Fatal(err)
	}

	// 2. 120 sinyal Micro Cycle (M15/M1) lebih baru yang akan menggusur sinyal W/H4 di query global.
	for i := 0; i < 120; i++ {
		if err := db.Create(&model.Signal{
			Base:            model.Base{ID: uuid.NewString()},
			SignalID:        fmt.Sprintf("sig-xau-m15-%03d", i),
			Symbol:          "XAUUSD",
			FeedSource:      "FOREXCOM",
			StrategyVersion: "ila-2.0",
			Htf:             "M15",
			Ltf:             "M1",
			Direction:       "BUY",
			Status:          model.SignalStatusExpired,
			SetupEvalStatus: model.EvalSL,
			PublishedAt:     now.Add(-time.Duration(i+1) * time.Minute),
			ExpiresAt:       now.Add(-time.Duration(i) * time.Minute),
		}).Error; err != nil {
			t.Fatal(err)
		}
	}

	// 3. Sinyal ILA 3.0 dengan alias 4H/5M + legacy feed kosong agar tetap lolos filter feed.
	if err := db.Create(&model.Signal{
		Base:            model.Base{ID: uuid.NewString()},
		SignalID:        "sig-xau-ila3-4h",
		Symbol:          "XAUUSD",
		FeedSource:      "",
		StrategyVersion: "ila-3.0",
		Htf:             "4H",
		Ltf:             "5M",
		Direction:       "BUY",
		Status:          model.SignalStatusExpired,
		SetupEvalStatus: model.EvalTP,
		PublishedAt:     now.Add(-2 * time.Hour),
		ExpiresAt:       now.Add(-1 * time.Hour),
	}).Error; err != nil {
		t.Fatal(err)
	}

	repo := NewSignalRepository(db)

	// Query khusus Monthly Cycle (W/H4) harus langsung menemukan sig-xau-w-h4-old walau ada 120 M15/M1.
	monthly, err := repo.ListForUserFiltered(ctx, userID, now.Add(-30*24*time.Hour), 24, SignalListFilter{
		Symbol:     "XAUUSD",
		FeedSource: "FOREXCOM",
		Strategy:   "ila-2.0",
		Htf:        "1W", // sengaja kirim alias "1W" / "4H" untuk uji TimeframeAliases
		Ltf:        "4H",
	})
	if err != nil {
		t.Fatalf("ListForUserFiltered W/H4 error: %v", err)
	}
	if len(monthly) != 1 || monthly[0].SignalID != "sig-xau-w-h4-old" {
		t.Fatalf("diharapkan 1 sinyal W/H4 (sig-xau-w-h4-old), dapat %d: %+v", len(monthly), monthly)
	}

	// Query ILA 3.0 pakai alias H4/M5 harus tetap cocok dengan baris 4H/5M ber-feed kosong.
	ila3, err := repo.ListForUserFiltered(ctx, userID, now.Add(-30*24*time.Hour), 24, SignalListFilter{
		Symbol:     "XAUUSD",
		FeedSource: "FOREXCOM",
		Strategy:   "ila-3.0",
		Htf:        "H4",
		Ltf:        "M5",
	})
	if err != nil {
		t.Fatalf("ListForUserFiltered ILA 3.0 error: %v", err)
	}
	if len(ila3) != 1 || ila3[0].SignalID != "sig-xau-ila3-4h" {
		t.Fatalf("diharapkan 1 sinyal ILA 3.0 (sig-xau-ila3-4h), dapat %d: %+v", len(ila3), ila3)
	}
}

func TestSignalRadarMicroCacheSharesGlobalRowsWithoutCrossUserLeak(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "radar_cache.db")), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Signal{}, &model.Subscription{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})

	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	ctx := context.Background()

	// Dua user memantau simbol berbeda.
	if err := db.Create(&model.Subscription{
		Base: model.Base{ID: uuid.NewString()}, UserID: "user-a", Symbol: "XAUUSD", FeedSource: "FOREXCOM", IsActive: true,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Subscription{
		Base: model.Base{ID: uuid.NewString()}, UserID: "user-b", Symbol: "BTCUSD", FeedSource: "BINANCE", IsActive: true,
	}).Error; err != nil {
		t.Fatal(err)
	}

	// Baris radar global untuk kedua simbol + satu feed lain yang tidak cocok.
	for _, s := range []model.Signal{
		{
			Base: model.Base{ID: uuid.NewString(), UpdatedAt: now}, SignalID: "status-XAUUSD-H4-M15",
			Symbol: "XAUUSD", FeedSource: "FOREXCOM", StrategyVersion: "ila-2.0", Status: "WAIT_HTF_SWEEP",
			PublishedAt: now, ExpiresAt: now.Add(time.Hour),
		},
		{
			Base: model.Base{ID: uuid.NewString(), UpdatedAt: now.Add(-time.Minute)}, SignalID: "status-XAUUSD-OANDA-H4-M15",
			Symbol: "XAUUSD", FeedSource: "OANDA", StrategyVersion: "ila-2.0", Status: "WAIT_HTF_SWEEP",
			PublishedAt: now, ExpiresAt: now.Add(time.Hour),
		},
		{
			Base: model.Base{ID: uuid.NewString(), UpdatedAt: now.Add(-2 * time.Minute)}, SignalID: "status-BTCUSD-H4-M15",
			Symbol: "BTCUSD", FeedSource: "BINANCE", StrategyVersion: "ila-2.0", Status: "WAIT_LTF_BOS",
			PublishedAt: now, ExpiresAt: now.Add(time.Hour),
		},
	} {
		if err := db.Create(&s).Error; err != nil {
			t.Fatal(err)
		}
	}

	signalQueries := 0
	if err := db.Callback().Query().After("gorm:query").Register("test:count_signal_radar_sql", func(d *gorm.DB) {
		if d.Statement.Table == "signal" {
			signalQueries++
		}
	}); err != nil {
		t.Fatal(err)
	}

	repo := WithSignalRadarCache(NewSignalRepository(db), 3*time.Second)
	rawRepo := repo.(*signalRepository)
	curNow := now
	rawRepo.radarClock = func() time.Time { return curNow }

	radarA, err := repo.ListRadarForUser(ctx, "user-a", 50)
	if err != nil {
		t.Fatalf("ListRadarForUser user-a: %v", err)
	}
	radarB, err := repo.ListRadarForUser(ctx, "user-b", 50)
	if err != nil {
		t.Fatalf("ListRadarForUser user-b: %v", err)
	}

	if signalQueries != 1 {
		t.Fatalf("query tabel signal = %d, ingin 1 (dibagi lewat micro-cache 3s)", signalQueries)
	}
	if len(radarA) != 1 || radarA[0].SignalID != "status-XAUUSD-H4-M15" {
		t.Fatalf("radar user-a salah / bocor feed: %+v", radarA)
	}
	if len(radarB) != 1 || radarB[0].SignalID != "status-BTCUSD-H4-M15" {
		t.Fatalf("radar user-b salah / bocor pair: %+v", radarB)
	}

	// Lewati TTL 3 detik -> query tabel signal harus refresh ulang.
	curNow = curNow.Add(4 * time.Second)
	if _, err := repo.ListRadarForUser(ctx, "user-a", 50); err != nil {
		t.Fatalf("ListRadarForUser after TTL: %v", err)
	}
	if signalQueries != 2 {
		t.Fatalf("query tabel signal setelah TTL = %d, ingin 2", signalQueries)
	}
}

func TestListForUserFilteredMicroCacheSharesAcrossUsersAndRespectsSince(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "list_cache.db")), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Signal{}, &model.Subscription{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	for _, sub := range []model.Subscription{
		{Base: model.Base{ID: uuid.NewString()}, UserID: "user-a", Symbol: "XAUUSD", FeedSource: "FOREXCOM", IsActive: true},
		{Base: model.Base{ID: uuid.NewString()}, UserID: "user-b", Symbol: "XAUUSD", FeedSource: "FOREXCOM", IsActive: true},
		{Base: model.Base{ID: uuid.NewString()}, UserID: "user-c", Symbol: "BTCUSD", FeedSource: "BINANCE", IsActive: true},
	} {
		if err := db.Create(&sub).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, s := range []model.Signal{
		{
			Base: model.Base{ID: uuid.NewString()}, SignalID: "sig-xau-new", Symbol: "XAUUSD", FeedSource: "FOREXCOM",
			StrategyVersion: "ila-2.0", Htf: "15M", Ltf: "1M", Status: "READY_TO_ENTRY",
			PublishedAt: now.Add(-2 * time.Hour), ExpiresAt: now.Add(time.Hour),
		},
		{
			Base: model.Base{ID: uuid.NewString()}, SignalID: "sig-xau-old", Symbol: "XAUUSD", FeedSource: "FOREXCOM",
			StrategyVersion: "ila-2.0", Htf: "15M", Ltf: "1M", Status: "READY_TO_ENTRY",
			PublishedAt: now.Add(-48 * time.Hour), ExpiresAt: now.Add(-47 * time.Hour),
		},
	} {
		if err := db.Create(&s).Error; err != nil {
			t.Fatal(err)
		}
	}

	signalQueries := 0
	if err := db.Callback().Query().After("gorm:query").Register("test:count_signal_list_sql", func(d *gorm.DB) {
		if d.Statement.Table == "signal" {
			signalQueries++
		}
	}); err != nil {
		t.Fatal(err)
	}

	repo := WithSignalRadarCache(NewSignalRepository(db), 3*time.Second)
	rawRepo := repo.(*signalRepository)
	curNow := now
	rawRepo.radarClock = func() time.Time { return curNow }

	filter := SignalListFilter{Symbol: "XAUUSD", Strategy: "ila-2.0", Htf: "M15", Ltf: "M1"}
	gotA, err := repo.ListForUserFiltered(ctx, "user-a", now.Add(-72*time.Hour), 20, filter)
	if err != nil {
		t.Fatalf("user-a: %v", err)
	}
	gotB, err := repo.ListForUserFiltered(ctx, "user-b", now.Add(-24*time.Hour), 20, filter)
	if err != nil {
		t.Fatalf("user-b: %v", err)
	}
	gotC, err := repo.ListForUserFiltered(ctx, "user-c", now.Add(-72*time.Hour), 20, filter)
	if err != nil {
		t.Fatalf("user-c: %v", err)
	}

	if signalQueries != 1 {
		t.Fatalf("query tabel signal = %d, ingin 1 (dibagi lewat micro-cache 3s)", signalQueries)
	}
	if len(gotA) != 2 {
		t.Fatalf("user-a (72h) dapat %d sinyal, ingin 2", len(gotA))
	}
	if len(gotB) != 1 || gotB[0].SignalID != "sig-xau-new" {
		t.Fatalf("user-b (24h) dapat %+v, ingin hanya sig-xau-new", gotB)
	}
	if len(gotC) != 0 {
		t.Fatalf("user-c tidak berlangganan XAUUSD, tapi dapat %d sinyal", len(gotC))
	}

	// Upsert sinyal baru harus segera menginvalidasi cache.
	if err := repo.Upsert(ctx, &model.Signal{
		Base: model.Base{ID: uuid.NewString()}, SignalID: "sig-xau-fresh", Symbol: "XAUUSD", FeedSource: "FOREXCOM",
		StrategyVersion: "ila-2.0", Htf: "15M", Ltf: "1M", Status: "READY_TO_ENTRY",
		PublishedAt: now.Add(-1 * time.Minute), ExpiresAt: now.Add(time.Hour),
	}); err != nil {
		t.Fatalf("Upsert: %v", err)
	}
	gotA2, err := repo.ListForUserFiltered(ctx, "user-a", now.Add(-72*time.Hour), 20, filter)
	if err != nil {
		t.Fatalf("user-a after upsert: %v", err)
	}
	if len(gotA2) != 3 || signalQueries != 2 {
		t.Fatalf("setelah Upsert dapat %d sinyal (queries=%d), ingin 3 sinyal & 2 query", len(gotA2), signalQueries)
	}
}
