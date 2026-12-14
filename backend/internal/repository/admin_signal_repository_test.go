package repository

import (
	"context"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"ila/backend/internal/model"
	"ila/backend/internal/pagination"
)

func openAdminSignalTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })

	if err := db.AutoMigrate(
		&model.User{},
		&model.BrokerAccount{},
		&model.PairCategory{},
		&model.TradingPair{},
		&model.Subscription{},
		&model.AccountPairTimeframe{},
		&model.Signal{},
		&model.UserSignal{},
		&model.SignalEvent{},
		&model.ExecutionRecord{},
		&model.Position{},
	); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestAdminSignalRepositoryListPartialAndTimeframeFilter(t *testing.T) {
	db := openAdminSignalTestDB(t)
	ctx := context.Background()
	now := time.Now().UTC()

	for _, s := range []model.Signal{
		{
			SignalID: "sig-xau-1", Symbol: "XAUUSD", FeedSource: "FOREXCOM",
			StrategyVersion: "ila-2.0", Htf: "H4", Ltf: "M15", Direction: "BUY",
			Status: model.SignalStatusReadyToEntry, PublishedAt: now, ExpiresAt: now.Add(time.Hour),
		},
		{
			SignalID: "sig-btc-1", Symbol: "BTCUSD", FeedSource: "BINANCE_FUTURES",
			StrategyVersion: "ila-2.0", Htf: "H1", Ltf: "M5", Direction: "SELL",
			Status: model.SignalStatusWaitLTFCISD, PublishedAt: now, ExpiresAt: now.Add(time.Hour),
		},
	} {
		if err := db.Create(&s).Error; err != nil {
			t.Fatal(err)
		}
	}

	repo := NewAdminSignalRepository(db)
	rows, err := repo.List(ctx, AdminSignalFilter{
		Symbol: "xau",
		Htf:    "4H",
		Ltf:    "15M",
	}, pagination.Params{Page: 1, PerPage: 20})
	if err != nil {
		t.Fatalf("List gagal: %v", err)
	}
	if len(rows) != 1 || rows[0].SignalID != "sig-xau-1" {
		t.Fatalf("harap 1 baris sig-xau-1, dapat %+v", rows)
	}
}

func TestAdminSignalRepositoryPairOverviewsAndTraceEnrichment(t *testing.T) {
	db := openAdminSignalTestDB(t)
	ctx := context.Background()
	now := time.Now().UTC()

	u1 := model.User{Base: model.Base{ID: "u-1"}, Name: "Budi Trader", Username: "budi", Email: "budi@example.com", PasswordHash: "x"}
	u2 := model.User{Base: model.Base{ID: "u-2"}, Name: "Siti Watch", Username: "siti", Email: "siti@example.com", PasswordHash: "x"}
	if err := db.Create(&u1).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&u2).Error; err != nil {
		t.Fatal(err)
	}

	ba1 := model.BrokerAccount{
		Base: model.Base{ID: "ba-1"}, UserID: u1.ID, BrokerType: "mt5", Label: "Exness Pro", Mode: "auto",
	}
	if err := db.Create(&ba1).Error; err != nil {
		t.Fatal(err)
	}

	cat := model.PairCategory{Base: model.Base{ID: "cat-1"}, Key: "commodity", Label: "Komoditas", IsEnabled: true}
	if err := db.Create(&cat).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.TradingPair{
		Symbol: "XAUUSD", DisplayName: "Emas", CategoryID: cat.ID, FeedSource: "FOREXCOM", IsEnabled: true,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.TradingPair{
		Symbol: "EURUSD", DisplayName: "Euro", CategoryID: cat.ID, FeedSource: "FOREXCOM", IsEnabled: true,
	}).Error; err != nil {
		t.Fatal(err)
	}

	// u1 & u2 subscribe XAUUSD (FOREXCOM); tidak ada yang subscribe EURUSD.
	for _, sub := range []model.Subscription{
		{UserID: u1.ID, Symbol: "XAUUSD", FeedSource: "FOREXCOM", IsActive: true},
		{UserID: u2.ID, Symbol: "XAUUSD", FeedSource: "FOREXCOM", IsActive: true},
	} {
		if err := db.Create(&sub).Error; err != nil {
			t.Fatal(err)
		}
	}

	// u1 pakai akun broker (watch+auto); u2 pakai virtual watch scope tanpa broker.
	for _, apt := range []model.AccountPairTimeframe{
		{BrokerAccountID: ba1.ID, UserID: u1.ID, Symbol: "XAUUSD", Strategy: "ila-2.0", Htf: "H4", Ltf: "M15", IsWatch: true, IsAuto: true},
		{BrokerAccountID: model.UserWatchScopeID(u2.ID), UserID: u2.ID, Symbol: "XAUUSD", Strategy: "ila-2.0", Htf: "H4", Ltf: "M15", IsWatch: true, IsAuto: false},
	} {
		if err := db.Create(&apt).Error; err != nil {
			t.Fatal(err)
		}
	}

	sig := model.Signal{
		SignalID: "sig-xau-trace", Symbol: "XAUUSD", FeedSource: "FOREXCOM",
		StrategyVersion: "ila-2.0", Htf: "H4", Ltf: "M15", Direction: "BUY",
		EntryPrice: 2650.5, StopLoss: 2640, TakeProfit: 2671.5, RiskReward: 2.0,
		Status: model.SignalStatusReadyToEntry, PublishedAt: now, ExpiresAt: now.Add(time.Hour),
	}
	if err := db.Create(&sig).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.UserSignal{
		UserID: u1.ID, SignalID: sig.SignalID, BrokerAccountID: ba1.ID,
		Status: model.SignalStatusConsumed, RejectReason: "",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.SignalEvent{
		UserID: u1.ID, SignalID: sig.SignalID, FromStatus: "READY_TO_ENTRY",
		ToStatus: model.SignalStatusConsumed, Reason: "", CreatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.ExecutionRecord{
		UserID: u1.ID, SignalID: sig.SignalID, BrokerAccountID: ba1.ID,
		IdempotencyKey: "k-1", Status: "FILLED", CreatedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Position{
		UserID: u1.ID, BrokerAccountID: ba1.ID, SourceSignalID: sig.SignalID,
		Symbol: "XAUUSD", Direction: "BUY", StrategyVersion: "ila-2.0",
		LotSize: 0.1, OpenPrice: 2650.5, Status: model.PositionStatusOpen, OpenedAt: now,
	}).Error; err != nil {
		t.Fatal(err)
	}

	repo := NewAdminSignalRepository(db)

	// 1. PairOverviews default menyaring pair tanpa subscriber (EURUSD tidak ikut).
	pairs, err := repo.PairOverviews(ctx, AdminSignalPairFilter{})
	if err != nil {
		t.Fatalf("PairOverviews gagal: %v", err)
	}
	if len(pairs) != 1 || pairs[0].Symbol != "XAUUSD" {
		t.Fatalf("harap 1 pair XAUUSD, dapat %+v", pairs)
	}
	if pairs[0].TotalSubscribers != 2 || pairs[0].TotalAutoAccounts != 1 || pairs[0].ExecutedRecent != 1 {
		t.Fatalf("statistik pair tidak sesuai: %+v", pairs[0])
	}
	if len(pairs[0].Cycles) != 1 || pairs[0].Cycles[0].SubscriberCount != 2 || pairs[0].Cycles[0].AutoAccountCount != 1 {
		t.Fatalf("statistik cycle tidak sesuai: %+v", pairs[0].Cycles)
	}
	if pairs[0].Cycles[0].LatestSignal == nil || pairs[0].Cycles[0].LatestSignal.SignalID != "sig-xau-trace" {
		t.Fatalf("latest signal cycle tidak terpasang: %+v", pairs[0].Cycles[0])
	}

	// 2. IncludeEmpty=true menampilkan EURUSD juga.
	allPairs, err := repo.PairOverviews(ctx, AdminSignalPairFilter{IncludeEmpty: true})
	if err != nil {
		t.Fatalf("PairOverviews includeEmpty gagal: %v", err)
	}
	if len(allPairs) != 2 {
		t.Fatalf("harap 2 pair dengan includeEmpty=true, dapat %d", len(allPairs))
	}

	// 3. Trace mengembalikan nama user dan label akun broker di semua tabel.
	trace, err := repo.Trace(ctx, sig.SignalID)
	if err != nil {
		t.Fatalf("Trace gagal: %v", err)
	}
	if len(trace.Recipients) != 1 || trace.Recipients[0].BrokerAccountLabel != "Exness Pro" {
		t.Fatalf("recipient tidak punya label broker: %+v", trace.Recipients)
	}
	if len(trace.Events) != 1 || trace.Events[0].UserName != "Budi Trader" {
		t.Fatalf("event tidak punya nama user: %+v", trace.Events)
	}
	if len(trace.Executions) != 1 || trace.Executions[0].BrokerAccountLabel != "Exness Pro" || trace.Executions[0].UserName != "Budi Trader" {
		t.Fatalf("execution tidak lengkap: %+v", trace.Executions)
	}
	if len(trace.Positions) != 1 || trace.Positions[0].BrokerAccountLabel != "Exness Pro" || trace.Positions[0].UserName != "Budi Trader" {
		t.Fatalf("position tidak lengkap: %+v", trace.Positions)
	}
}
