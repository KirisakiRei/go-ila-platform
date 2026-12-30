package repository

import (
	"context"
	"fmt"
	"testing"
	"time"

	"ila/backend/internal/model"
)

func TestGlobalSignalCohortClassificationAndOutcomePropagation(t *testing.T) {
	db, _ := evalTestDB(t)
	ctx := context.Background()
	repo := NewSignalEvalRepository(db)

	t1 := time.Date(2026, 11, 18, 1, 35, 0, 0, time.UTC)
	t2 := time.Date(2026, 11, 18, 2, 0, 0, 0, time.UTC)

	// Dua terbitan identik TANPA baris user_signal sama sekali (meniru pair watchlist).
	s1 := model.Signal{
		SignalID:        "sig-XAG-1",
		Symbol:          "XAGUSD",
		StrategyVersion: "ila-3.0",
		FeedSource:      "FOREXCOM",
		Htf:             "4H",
		Ltf:             "5M",
		Direction:       "BUY",
		EntryPrice:      46.967,
		StopLoss:        46.4585,
		TakeProfit:      48.23825,
		RiskReward:      2.5,
		Status:          model.SignalStatusExpired,
		PublishedAt:     t1,
		ExpiresAt:       t1.Add(5 * time.Minute),
	}
	s2 := s1
	s2.SignalID = "sig-XAG-2"
	s2.Htf = "H4" // alias timeframe yang sama tetap harus satu kohort
	s2.Ltf = "M5"
	s2.PublishedAt = t2
	s2.ExpiresAt = t2.Add(5 * time.Minute)

	if err := db.Create(&s1).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&s2).Error; err != nil {
		t.Fatal(err)
	}

	now := t2.Add(10 * time.Minute)
	jobs, err := repo.ClaimSignals(ctx, now, 10)
	if err != nil {
		t.Fatalf("ClaimSignals gagal: %v", err)
	}
	if len(jobs) != 1 {
		t.Fatalf("seharusnya hanya 1 akar setup yang diklaim, dapat %d", len(jobs))
	}
	if jobs[0].Signal.SignalID != "sig-XAG-1" {
		t.Fatalf("akar kanonik seharusnya terbitan pertama sig-XAG-1, dapat %q", jobs[0].Signal.SignalID)
	}

	tpAt := t2.Add(25 * time.Minute)
	checked := t2.Add(30 * time.Minute)
	out := &model.UserSignalEval{
		Status:    model.EvalTP,
		EntryAt:   &t1,
		At:        &tpAt,
		Price:     48.23825,
		RLower:    2.5,
		CheckedAt: &checked,
		Evidence:  `{"method":"signal_forward_v1"}`,
	}
	if err := repo.SaveSignal(ctx, jobs[0], out); err != nil {
		t.Fatalf("SaveSignal gagal: %v", err)
	}

	var stored []model.Signal
	if err := db.Order("published_at ASC").Find(&stored).Error; err != nil {
		t.Fatal(err)
	}
	if len(stored) != 2 {
		t.Fatalf("jumlah baris signal = %d, ingin 2", len(stored))
	}
	for _, row := range stored {
		if row.SetupCanonicalID != "sig-XAG-1" {
			t.Fatalf("signal %s punya canonical %q, ingin sig-XAG-1", row.SignalID, row.SetupCanonicalID)
		}
		if row.SetupEvalStatus != model.EvalTP || row.SetupEvalRLower != 2.5 {
			t.Fatalf("signal %s belum tersinkron status TP: %+v", row.SignalID, row)
		}
	}
}

func TestGlobalSignalCohortSkipsCancelledRootSoActiveSignalIsClaimed(t *testing.T) {
	db, _ := evalTestDB(t)
	ctx := context.Background()
	repo := NewSignalEvalRepository(db)

	t1 := time.Date(2026, 12, 29, 2, 0, 0, 0, time.UTC)
	t2 := t1.Add(5 * time.Minute)

	cancelled := model.Signal{
		SignalID:        "sig-cancelled-first",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-3.0",
		FeedSource:      "FOREXCOM",
		Htf:             "H1",
		Ltf:             "M5",
		Direction:       "SELL",
		EntryPrice:      3609.44,
		StopLoss:        3616.88,
		TakeProfit:      3594.56,
		RiskReward:      2.0,
		Status:          model.SignalStatusCancelled,
		PublishedAt:     t1,
		ExpiresAt:       t1.Add(5 * time.Minute),
	}
	active := cancelled
	active.SignalID = "sig-active-second"
	active.Status = model.SignalStatusExpired
	active.PublishedAt = t2
	active.ExpiresAt = t2.Add(5 * time.Minute)

	if err := db.Create(&cancelled).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&active).Error; err != nil {
		t.Fatal(err)
	}

	jobs, err := repo.ClaimSignals(ctx, t2.Add(2*time.Minute), 10)
	if err != nil {
		t.Fatalf("ClaimSignals gagal: %v", err)
	}
	if len(jobs) != 1 {
		t.Fatalf("sinyal aktif wajib diklaim meski terbitan lebih awal CANCELLED, dapat %d job", len(jobs))
	}
	if jobs[0].Signal.SignalID != active.SignalID {
		t.Fatalf("akar kanonik harus sinyal aktif %q, dapat %q", active.SignalID, jobs[0].Signal.SignalID)
	}
}

func TestGlobalSignalContinuesEvaluatingCancelledSignalAlreadyRunning(t *testing.T) {
	db, _ := evalTestDB(t)
	ctx := context.Background()
	repo := NewSignalEvalRepository(db)

	pub := time.Date(2026, 12, 29, 4, 30, 0, 0, time.UTC)
	checked := pub.Add(4 * time.Minute)
	cancelledRunning := model.Signal{
		SignalID:         "sig-ila3-cancelled-after-running",
		SetupCanonicalID: "sig-ila3-cancelled-after-running",
		Symbol:           "XAUUSD",
		StrategyVersion:  "ila-3.0",
		FeedSource:       "FOREXCOM",
		Htf:              "H1",
		Ltf:              "M5",
		Direction:        "SELL",
		EntryPrice:       3609.44,
		StopLoss:         3616.875,
		TakeProfit:       3594.57,
		RiskReward:       2.0,
		Status:           model.SignalStatusCancelled,
		SetupEvalStatus:  model.EvalRunning,
		SetupEntryAt:     &pub,
		SetupCheckedAt:   &checked,
		PublishedAt:      pub,
		ExpiresAt:        pub.Add(5 * time.Minute),
	}
	if err := db.Create(&cancelledRunning).Error; err != nil {
		t.Fatal(err)
	}

	now := pub.Add(30 * time.Minute)
	jobs, err := repo.ClaimSignals(ctx, now, 10)
	if err != nil {
		t.Fatalf("ClaimSignals gagal: %v", err)
	}
	if len(jobs) != 1 || jobs[0].Signal.SignalID != cancelledRunning.SignalID {
		t.Fatalf("sinyal CANCELLED yang sudah RUNNING wajib tetap diklaim, dapat %+v", jobs)
	}

	slAt := pub.Add(20 * time.Minute)
	slChecked := pub.Add(21 * time.Minute)
	if err := repo.SaveSignal(ctx, jobs[0], &model.UserSignalEval{
		Status:    model.EvalSL,
		EntryAt:   &pub,
		At:        &slAt,
		Price:     3616.875,
		RLower:    -1,
		CheckedAt: &slChecked,
		Evidence:  `{"method":"signal_forward_v1"}`,
	}); err != nil {
		t.Fatalf("SaveSignal gagal: %v", err)
	}

	var got model.Signal
	if err := db.Where("signal_id = ?", cancelledRunning.SignalID).First(&got).Error; err != nil {
		t.Fatal(err)
	}
	if got.SetupEvalStatus != model.EvalSL {
		t.Fatalf("sinyal CANCELLED+RUNNING harus tersimpan SL, dapat %q", got.SetupEvalStatus)
	}
}

func TestClaimSignalsByStrategyIsolatesBatchQuotaBetweenILA2AndILA3(t *testing.T) {
	db, _ := evalTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC)

	// Masukkan 120 sinyal ILA 3.0 (melebihi SignalEvalBatchLimit=100) dengan published_at
	// lebih lama daripada sinyal ILA 2.0. Tanpa isolasi, 100 jatah klaim akan habis
	// dimakan ILA 3.0 dan sinyal ILA 2.0 tidak kebagian.
	for i := 0; i < 120; i++ {
		pub := now.Add(-time.Duration(200-i) * time.Minute)
		s := model.Signal{
			Base:            model.Base{ID: fmt.Sprintf("ila3-%03d", i)},
			SignalID:        fmt.Sprintf("sig-ila3-%03d", i),
			Symbol:          "XAUUSD",
			FeedSource:      "FOREXCOM",
			StrategyVersion: "ila-3.0",
			Htf:             "H1",
			Ltf:             "M5",
			Direction:       "BUY",
			EntryPrice:      3500 + float64(i),
			StopLoss:        3490 + float64(i),
			TakeProfit:      3520 + float64(i),
			Status:          "READY_TO_ENTRY",
			PublishedAt:     pub,
			ExpiresAt:       pub.Add(time.Hour),
		}
		if err := db.Create(&s).Error; err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 3; i++ {
		pub := now.Add(-time.Duration(10-i) * time.Minute)
		s := model.Signal{
			Base:            model.Base{ID: fmt.Sprintf("ila2-%03d", i)},
			SignalID:        fmt.Sprintf("sig-ila2-%03d", i),
			Symbol:          "EURUSD",
			FeedSource:      "FOREXCOM",
			StrategyVersion: "ila-2.0",
			Htf:             "M15",
			Ltf:             "M1",
			Direction:       "SELL",
			EntryPrice:      1.1000 + float64(i)*0.001,
			StopLoss:        1.1050 + float64(i)*0.001,
			TakeProfit:      1.0900 + float64(i)*0.001,
			Status:          "READY_TO_ENTRY",
			PublishedAt:     pub,
			ExpiresAt:       pub.Add(time.Hour),
		}
		if err := db.Create(&s).Error; err != nil {
			t.Fatal(err)
		}
	}

	repo := NewSignalEvalRepository(db)

	ila2Jobs, err := repo.ClaimSignalsByStrategy(ctx, now, SignalEvalBatchLimit, "ila-2.0")
	if err != nil {
		t.Fatalf("ClaimSignalsByStrategy(ila-2.0): %v", err)
	}
	if len(ila2Jobs) != 3 {
		t.Fatalf("klaim ILA 2.0 = %d, ingin 3 (tidak boleh termakan backlog 120 sinyal ILA 3.0)", len(ila2Jobs))
	}
	for _, j := range ila2Jobs {
		if j.Signal.StrategyVersion != "ila-2.0" {
			t.Fatalf("klaim ILA 2.0 bocor strategi lain: %+v", j.Signal)
		}
	}

	ila3Jobs, err := repo.ClaimSignalsByStrategy(ctx, now, SignalEvalBatchLimit, "ila-3.0")
	if err != nil {
		t.Fatalf("ClaimSignalsByStrategy(ila-3.0): %v", err)
	}
	if len(ila3Jobs) != SignalEvalBatchLimit {
		t.Fatalf("klaim ILA 3.0 = %d, ingin %d", len(ila3Jobs), SignalEvalBatchLimit)
	}
	for _, j := range ila3Jobs {
		if j.Signal.StrategyVersion != "ila-3.0" {
			t.Fatalf("klaim ILA 3.0 bocor strategi lain: %+v", j.Signal)
		}
	}
}
