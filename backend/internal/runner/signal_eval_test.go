package runner_test

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/runner"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestForwardMonitorRestartGroupedFetchAndFailureRetry(t *testing.T) {
	path := filepath.Join(t.TempDir(), "monitor.db")
	open := func() *gorm.DB {
		db, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		sqlDB, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := sqlDB.Close(); err != nil {
				t.Error(err)
			}
		})
		return db
	}
	db := open()
	if err := db.AutoMigrate(&model.Signal{}, &model.UserSignal{}, &model.Position{}, &model.ExecutionRecord{}); err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 11, 16, 10, 0, 0, 0, time.UTC)
	now := start.Add(2 * time.Minute)
	signal := model.Signal{SignalID: "forward", Symbol: "EURUSD", FeedSource: "test", Ltf: "M1", Direction: "BUY", EntryPrice: 100, StopLoss: 90, TakeProfit: 120, RiskReward: 2, PublishedAt: start, ExpiresAt: start.Add(time.Minute)}
	if err := db.Create(&signal).Error; err != nil {
		t.Fatal(err)
	}
	for _, user := range []string{"u1", "u2"} {
		if err := db.Create(&model.UserSignal{UserID: user, SignalID: signal.SignalID, Status: model.SignalStatusSkipped}).Error; err != nil {
			t.Fatal(err)
		}
	}
	calls := 0
	failing := true
	candles := []market.Candle{{Time: start.Unix(), Open: 101, High: 105, Low: 101, Close: 102}}
	fetch := func(ctx context.Context, symbol, feed, tf string, limit int) ([]market.Candle, error) {
		calls++
		if _, ok := ctx.Deadline(); !ok {
			t.Fatal("missing fetch timeout")
		}
		if limit != runner.EvalCandleLimit || symbol != "EURUSD" || feed != "test" || tf != "M1" {
			t.Fatal("wrong feed contract")
		}
		if failing {
			return nil, errors.New("offline")
		}
		return candles, nil
	}
	run := func(db *gorm.DB) {
		svc := runner.NewService(newFakeStore(), nil, &fakePublisher{}, discardLogger(), runner.Options{Clock: func() time.Time { return now }, CandleFetcher: fetch, Evaluations: repository.NewSignalEvalRepository(db)})
		svc.MonitorSignalEvaluations(context.Background())
	}
	rows := func() []model.UserSignal {
		var out []model.UserSignal
		if err := db.Order("user_id").Find(&out).Error; err != nil {
			t.Fatal(err)
		}
		return out
	}
	run(db)
	if calls != 1 {
		t.Fatalf("fetch not grouped: %d", calls)
	}
	for _, row := range rows() {
		if row.EvalStatus != "" || row.EvalCheckedAt != nil {
			t.Fatal("feed failure fabricated result")
		}
	}
	now = now.Add(3 * time.Minute)
	failing = false
	run(db)
	for _, row := range rows() {
		if row.EvalStatus != model.EvalRunning || row.EvalEntryAt == nil || !row.EvalEntryAt.Equal(start) || row.EvalCheckedAt == nil {
			t.Fatalf("running not persisted: %+v", row)
		}
	}
	// Theoretical entry is at publication, even though no candle retested its price.
	// A new runner resumes after TTL without needing the original candle.
	db = open()
	now = now.Add(3 * time.Minute)
	candles = []market.Candle{{Time: start.Add(time.Minute).Unix(), Open: 102, High: 121, Low: 101, Close: 120}}
	run(db)
	for _, row := range rows() {
		if row.EvalStatus != model.EvalTP || row.EvalEntryAt == nil || !row.EvalEntryAt.Equal(start) {
			t.Fatalf("restart lost entry/outcome: %+v", row)
		}
	}
	if calls != 3 {
		t.Fatalf("expected one fetch per batch, got %d", calls)
	}
	// OHLC from the publication's partial candle cannot establish whether TP
	// happened before or after publication. It must not become a fake win.
	partialStart := start.Add(30 * time.Second)
	partial := model.Signal{SignalID: "partial", Symbol: "EURUSD", FeedSource: "test", Ltf: "M1", Direction: "BUY", EntryPrice: 101, StopLoss: 90, TakeProfit: 120, PublishedAt: partialStart, ExpiresAt: start.Add(time.Minute)}
	if err := db.Create(&partial).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.UserSignal{UserID: "partial-user", SignalID: partial.SignalID, Status: model.SignalStatusSkipped}).Error; err != nil {
		t.Fatal(err)
	}
	candles = []market.Candle{{Time: start.Unix(), Open: 101, High: 121, Low: 100, Close: 102}}
	run(db)
	var unsafe model.UserSignal
	if err := db.Where("user_id = ?", "partial-user").First(&unsafe).Error; err != nil {
		t.Fatal(err)
	}
	if unsafe.EvalStatus != model.EvalUnknown {
		t.Fatalf("partial publication candle produced unsafe result: %+v", unsafe)
	}
}

func TestForwardMonitorDrillDownResolvesAmbiguousCandle(t *testing.T) {
	path := filepath.Join(t.TempDir(), "drilldown.db")
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&model.Signal{}, &model.UserSignal{}, &model.Position{}, &model.ExecutionRecord{}); err != nil {
		t.Fatal(err)
	}

	// Kasus 1: Sinyal H1/M5, candle M5 13:30 menyentuh SL (3773) dan TP (3809) bersamaan.
	// Di M1, menit 13:31 kena SL lebih dulu, baru menit 13:33 naik ke TP -> wajib SL.
	pub := time.Date(2026, 12, 10, 13, 25, 0, 0, time.UTC)
	now := pub.Add(25 * time.Minute)
	sigM5 := model.Signal{
		SignalID: "sig-m5-ambig", Symbol: "XAUUSD", FeedSource: "FOREXCOM",
		Htf: "H1", Ltf: "M5", Direction: "BUY",
		EntryPrice: 3785, StopLoss: 3773, TakeProfit: 3809, RiskReward: 2,
		PublishedAt: pub, ExpiresAt: pub.Add(5 * time.Minute),
	}
	// Kasus 2: Sinyal H4/M15, candle M15 ambigu, candle M5 pertama juga ambigu, baru M1 yang jelas kena TP.
	sigM15 := model.Signal{
		SignalID: "sig-m15-ladder", Symbol: "XAUUSD", FeedSource: "FOREXCOM",
		Htf: "H4", Ltf: "M15", Direction: "BUY",
		EntryPrice: 3785, StopLoss: 3773, TakeProfit: 3809, RiskReward: 2,
		PublishedAt: pub.Add(-10 * time.Minute), ExpiresAt: pub,
	}
	// Kasus 3: Sinyal H1/M5 yang beneran kena TP & SL di 1 menit M1 yang sama -> tetap UNKNOWN.
	sigM1Both := model.Signal{
		SignalID: "sig-m1-still-ambig", Symbol: "EURUSD", FeedSource: "FOREXCOM",
		Htf: "H1", Ltf: "M5", Direction: "BUY",
		EntryPrice: 1.1000, StopLoss: 1.0980, TakeProfit: 1.1040, RiskReward: 2,
		PublishedAt: pub, ExpiresAt: pub.Add(5 * time.Minute),
	}
	for _, s := range []model.Signal{sigM5, sigM15, sigM1Both} {
		if err := db.Create(&s).Error; err != nil {
			t.Fatal(err)
		}
	}

	bar1330 := pub.Add(5 * time.Minute) // 13:30 UTC
	fetch := func(_ context.Context, symbol, _, tf string, _ int) ([]market.Candle, error) {
		if symbol == "EURUSD" {
			if tf == "M5" {
				return []market.Candle{
					{Time: pub.Unix(), Open: 1.1000, High: 1.1010, Low: 1.0990, Close: 1.1005},
					{Time: bar1330.Unix(), Open: 1.1005, High: 1.1050, Low: 1.0970, Close: 1.1010},
				}, nil
			}
			// Di M1 menit 13:30 juga kena keduanya sekaligus.
			return []market.Candle{
				{Time: bar1330.Unix(), Open: 1.1005, High: 1.1050, Low: 1.0970, Close: 1.1010},
			}, nil
		}
		switch tf {
		case "M15":
			return []market.Candle{
				{Time: pub.Add(-10 * time.Minute).Unix(), Open: 3785, High: 3790, Low: 3780, Close: 3786},
				{Time: bar1330.Unix(), Open: 3786, High: 3812, Low: 3770, Close: 3800},
			}, nil
		case "M5":
			return []market.Candle{
				{Time: pub.Unix(), Open: 3785, High: 3790, Low: 3780, Close: 3786},
				{Time: bar1330.Unix(), Open: 3786, High: 3812, Low: 3770, Close: 3800},
			}, nil
		case "M1":
			// Untuk XAUUSD: 13:30 aman, 13:31 kena SL dulu (3770), 13:32 kena TP (3812).
			return []market.Candle{
				{Time: bar1330.Unix(), Open: 3786, High: 3790, Low: 3782, Close: 3784},
				{Time: bar1330.Add(time.Minute).Unix(), Open: 3784, High: 3788, Low: 3770, Close: 3775},
				{Time: bar1330.Add(2 * time.Minute).Unix(), Open: 3775, High: 3812, Low: 3775, Close: 3810},
			}, nil
		}
		return nil, nil
	}

	svc := runner.NewService(newFakeStore(), nil, &fakePublisher{}, discardLogger(), runner.Options{
		Clock:         func() time.Time { return now },
		CandleFetcher: fetch,
		Evaluations:   repository.NewSignalEvalRepository(db),
	})
	svc.MonitorSignalEvaluations(context.Background())

	var gotM5, gotM15, gotM1Both model.Signal
	if err := db.Where("signal_id = ?", sigM5.SignalID).First(&gotM5).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Where("signal_id = ?", sigM15.SignalID).First(&gotM15).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Where("signal_id = ?", sigM1Both.SignalID).First(&gotM1Both).Error; err != nil {
		t.Fatal(err)
	}

	if gotM5.SetupEvalStatus != model.EvalSL || gotM5.SetupEvalAt == nil || !gotM5.SetupEvalAt.Equal(bar1330.Add(time.Minute)) {
		t.Fatalf("M5->M1 drill-down harus SL di 13:31, dapat status=%q at=%v note=%q",
			gotM5.SetupEvalStatus, gotM5.SetupEvalAt, gotM5.SetupEvalNote)
	}
	if gotM15.SetupEvalStatus != model.EvalSL || gotM15.SetupEvalAt == nil || !gotM15.SetupEvalAt.Equal(bar1330.Add(time.Minute)) {
		t.Fatalf("M15->M5->M1 ladder harus SL di 13:31, dapat status=%q at=%v note=%q",
			gotM15.SetupEvalStatus, gotM15.SetupEvalAt, gotM15.SetupEvalNote)
	}
	if gotM1Both.SetupEvalStatus != model.EvalUnknown {
		t.Fatalf("ambigu di level M1 tetap harus UNKNOWN, dapat %q", gotM1Both.SetupEvalStatus)
	}
}

func TestForwardMonitorRealtimeM1ResolvesBeforeM5Closes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "realtime-m1.db")
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&model.Signal{}, &model.UserSignal{}, &model.Position{}, &model.ExecutionRecord{}); err != nil {
		t.Fatal(err)
	}

	// Signal H1/M5 published 8s after 10:00 open; M5 candle hasn't closed yet at 10:01:30,
	// but closed M1 candle 10:00..10:01 already hit TP.
	open := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	now := open.Add(90 * time.Second)
	sig := model.Signal{
		SignalID: "sig-h1-m5-rt", Symbol: "XAUUSD", FeedSource: "FOREXCOM",
		Htf: "H1", Ltf: "M5", Direction: "BUY",
		EntryPrice: 3700, StopLoss: 3695, TakeProfit: 3710, RiskReward: 2,
		PublishedAt: open.Add(8 * time.Second), ExpiresAt: open.Add(5 * time.Minute),
	}
	if err := db.Create(&sig).Error; err != nil {
		t.Fatal(err)
	}
	fetch := func(_ context.Context, _, _, tf string, _ int) ([]market.Candle, error) {
		switch tf {
		case "M5":
			return []market.Candle{
				{Time: open.Add(-5 * time.Minute).Unix(), Open: 3698, High: 3701, Low: 3697, Close: 3700},
				{Time: open.Unix(), Open: 3700, High: 3711, Low: 3699, Close: 3710}, // still forming at 10:01:30
			}, nil
		case "M1":
			return []market.Candle{
				{Time: open.Unix(), Open: 3700, High: 3711, Low: 3699, Close: 3710}, // closed at 10:01:00
			}, nil
		}
		return nil, nil
	}

	svc := runner.NewService(newFakeStore(), nil, &fakePublisher{}, discardLogger(), runner.Options{
		Clock:         func() time.Time { return now },
		CandleFetcher: fetch,
		Evaluations:   repository.NewSignalEvalRepository(db),
	})
	svc.MonitorSignalEvaluations(context.Background())

	var got model.Signal
	if err := db.Where("signal_id = ?", sig.SignalID).First(&got).Error; err != nil {
		t.Fatal(err)
	}
	if got.SetupEvalStatus != model.EvalTP {
		t.Fatalf("realtime M1 harus langsung resolve TP sebelum M5 tutup, dapat status=%q note=%q",
			got.SetupEvalStatus, got.SetupEvalNote)
	}
}

func TestSignalEvalRefreshesEarlierPositionArchive(t *testing.T) {
	path := filepath.Join(t.TempDir(), "snapshot-refresh.db")
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&model.Signal{}, &model.UserSignal{}, &model.Position{}, &model.ExecutionRecord{}, &model.SignalCandleSnapshot{}); err != nil {
		t.Fatal(err)
	}

	pub := time.Date(2026, 12, 14, 11, 0, 0, 0, time.UTC)
	earlyBEClose := pub.Add(4 * time.Hour)
	actualTPAt := pub.Add(8 * time.Hour)
	now := pub.Add(16 * time.Hour)

	sig := model.Signal{
		SignalID:         "sig-be-then-tp",
		SetupCanonicalID: "sig-be-then-tp",
		Symbol:           "XAUUSD",
		FeedSource:       "FOREXCOM",
		Htf:              "W",
		Ltf:              "H4",
		Direction:        "SELL",
		EntryPrice:       3680.89,
		StopLoss:         3747.70,
		TakeProfit:       3547.29,
		RiskReward:       2.0,
		PublishedAt:      pub,
		ExpiresAt:        pub.Add(4 * time.Hour),
	}
	if err := db.Create(&sig).Error; err != nil {
		t.Fatal(err)
	}

	snapRepo := repository.NewSignalSnapshotRepository(db)
	// Simulasikan arsip lebih awal dari posisi BE akun user (tutup 4 jam setelah entry, CLOSED_SL).
	if err := snapRepo.Upsert(context.Background(), &model.SignalCandleSnapshot{
		SetupCanonicalID: sig.SetupCanonicalID,
		SignalID:         sig.SignalID,
		Symbol:           sig.Symbol,
		FeedSource:       sig.FeedSource,
		HTF:              sig.Htf,
		LTF:              sig.Ltf,
		OutcomeStatus:    model.PositionStatusClosedSL,
		EntryAt:          &pub,
		ClosedAt:         &earlyBEClose,
		PayloadGzip:      []byte{1, 2, 3},
	}); err != nil {
		t.Fatal(err)
	}

	fetch := func(_ context.Context, _, _, tf string, _ int) ([]market.Candle, error) {
		switch tf {
		case "4H", "H4":
			return []market.Candle{
				{Time: pub.Unix(), Open: 3685, High: 3700, Low: 3675, Close: 3680},
				{Time: earlyBEClose.Unix(), Open: 3680, High: 3705, Low: 3660, Close: 3670},
				{Time: actualTPAt.Unix(), Open: 3670, High: 3675, Low: 3540, Close: 3545},
			}, nil
		case "W", "W1", "1W":
			return []market.Candle{
				{Time: pub.Add(-7 * 24 * time.Hour).Unix(), Open: 3700, High: 3750, Low: 3540, Close: 3545},
			}, nil
		}
		return nil, nil
	}

	svc := runner.NewService(newFakeStore(), nil, &fakePublisher{}, discardLogger(), runner.Options{
		Clock:         func() time.Time { return now },
		CandleFetcher: fetch,
		Evaluations:   repository.NewSignalEvalRepository(db),
		Snapshots:     snapRepo,
	})
	svc.MonitorSignalEvaluations(context.Background())

	gotSnap, err := snapRepo.FindBySignalOrCanonical(context.Background(), sig.SignalID, sig.SetupCanonicalID)
	if err != nil || gotSnap == nil {
		t.Fatalf("snapshot harus ada, err=%v", err)
	}
	if gotSnap.OutcomeStatus != model.EvalTP {
		t.Fatalf("snapshot harus diperbarui ke TP saat runner resolve, dapat %q", gotSnap.OutcomeStatus)
	}
	if gotSnap.ClosedAt == nil || !gotSnap.ClosedAt.Equal(actualTPAt) {
		t.Fatalf("ClosedAt snapshot harus diperpanjang ke %v, dapat %v", actualTPAt, gotSnap.ClosedAt)
	}
}

func TestForwardMonitorSharesM1AcrossTimeframesAndAvoidsBatchStarvation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "batch-share.db")
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&model.Signal{}, &model.UserSignal{}, &model.Position{}, &model.ExecutionRecord{}); err != nil {
		t.Fatal(err)
	}

	// Buat 25 sinyal aktif (> batas lama 20) dengan timeframe berbeda di XAUUSD
	// agar teruji: (1) seluruh >20 sinyal langsung dievaluasi dalam 1 tick, dan
	// (2) M1 untuk XAUUSD|FOREXCOM hanya di-fetch 1 kali meski ada M5 & M15.
	pub := time.Date(2026, 12, 29, 2, 0, 0, 0, time.UTC)
	now := pub.Add(4 * time.Minute)
	for i := 0; i < 25; i++ {
		ltf := "M5"
		if i%2 == 1 {
			ltf = "M15"
		}
		sig := model.Signal{
			SignalID:    fmt.Sprintf("sig-batch-%02d", i),
			Symbol:      "XAUUSD",
			FeedSource:  "FOREXCOM",
			Htf:         "H1",
			Ltf:         ltf,
			Direction:   "BUY",
			EntryPrice:  3590.0 + float64(i)*0.01,
			StopLoss:    3585.0,
			TakeProfit:  3597.0,
			RiskReward:  2.0,
			PublishedAt: pub,
			ExpiresAt:   pub.Add(5 * time.Minute),
		}
		if err := db.Create(&sig).Error; err != nil {
			t.Fatal(err)
		}
	}

	var mu sync.Mutex
	m1Calls := 0
	ltfCalls := 0
	fetch := func(_ context.Context, _, _, tf string, _ int) ([]market.Candle, error) {
		mu.Lock()
		defer mu.Unlock()
		if tf == "M1" {
			m1Calls++
			return []market.Candle{
				{Time: pub.Unix(), Open: 3590.5, High: 3594.0, Low: 3589.5, Close: 3593.0},
				{Time: pub.Add(time.Minute).Unix(), Open: 3593.0, High: 3599.0, Low: 3592.5, Close: 3598.5},
			}, nil
		}
		ltfCalls++
		return []market.Candle{
			{Time: pub.Add(-15 * time.Minute).Unix(), Open: 3588, High: 3591, Low: 3587, Close: 3590},
		}, nil
	}

	svc := runner.NewService(newFakeStore(), nil, &fakePublisher{}, discardLogger(), runner.Options{
		Clock:         func() time.Time { return now },
		CandleFetcher: fetch,
		Evaluations:   repository.NewSignalEvalRepository(db),
	})
	svc.MonitorSignalEvaluations(context.Background())

	var tpCount int64
	if err := db.Model(&model.Signal{}).Where("setup_eval_status = ?", model.EvalTP).Count(&tpCount).Error; err != nil {
		t.Fatal(err)
	}
	if tpCount != 25 {
		t.Fatalf("semua 25 sinyal seharusnya langsung resolved TP dalam 1 tick, dapat %d", tpCount)
	}
	if m1Calls != 1 {
		t.Fatalf("fetch M1 untuk XAUUSD|FOREXCOM seharusnya dibagi pakai (1 kali), dapat %d kali", m1Calls)
	}
	if ltfCalls != 0 {
		t.Fatalf("LTF tidak perlu di-fetch saat M1 sudah menuntaskan evaluasi, dapat %d kali", ltfCalls)
	}
}
