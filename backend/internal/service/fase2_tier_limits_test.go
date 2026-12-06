package service

import (
	"context"
	"testing"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

func TestFase2_BatasCycleFreeDanBebasDiBasic(t *testing.T) {
	ctx := context.Background()

	// Free: maks 2 cycle aktif per pair.
	svcFree, _, _ := siapkanTimeframe(t)
	svcFree.tierOf = func(context.Context, string) (string, error) { return model.TierFree, nil }
	duaCycle := dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs: []dto.TimeframeSwitchItem{
			{Htf: "H4", Ltf: "M15", Watch: true, Auto: false},
			{Htf: "H1", Ltf: "M5", Watch: true, Auto: false},
		},
	}
	if _, err := svcFree.Set(ctx, "u1", "acc-1", "XAUUSD", duaCycle); err != nil {
		t.Fatalf("2 cycle pada Free harus lolos: %v", err)
	}

	tigaCycle := dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs: []dto.TimeframeSwitchItem{
			{Htf: "H4", Ltf: "M15", Watch: true, Auto: false},
			{Htf: "H1", Ltf: "M5", Watch: true, Auto: false},
			{Htf: "D1", Ltf: "H1", Watch: true, Auto: false},
		},
	}
	if _, err := svcFree.Set(ctx, "u1", "acc-1", "XAUUSD", tigaCycle); err == nil {
		t.Fatal("3 cycle aktif pada Free harus ditolak")
	}

	// Basic: semua cycle terbuka.
	svcBasic, _, _ := siapkanTimeframe(t)
	svcBasic.tierOf = func(context.Context, string) (string, error) { return model.TierBasic, nil }
	if _, err := svcBasic.Set(ctx, "u1", "acc-1", "XAUUSD", tigaCycle); err != nil {
		t.Fatalf("3 cycle pada Basic harus lolos: %v", err)
	}
}

func TestFase2_BasicBatasSatuPairILA3(t *testing.T) {
	ctx := context.Background()
	lister := &fakeStrategyLister{
		accounts: []model.BrokerAccount{{
			Base: model.Base{ID: "acc-1"}, UserID: "u1", Label: "Utama", BrokerType: "matchtrader", IsActive: true,
		}},
		allowed: map[string]bool{"ila-2.0": true, "ila-3.0": true},
	}
	repo := &fakeStrategyRepo{}
	svc := NewStrategySwitchService(lister, repo, nil, lister)
	SetStrategySwitchLimits(svc,
		func(context.Context, string) (string, error) { return model.TierBasic, nil },
		nil,
	)

	// Pair pertama untuk ILA 3.0 di Basic harus lolos.
	if _, err := svc.Set(ctx, "u1", "acc-1", "XAUUSD", dto.UpdateStrategySwitchRequest{
		Strategies: map[string]bool{"ila-3.0": true},
	}); err != nil {
		t.Fatalf("pair pertama ILA 3.0 pada Basic harus lolos: %v", err)
	}

	// Pair kedua untuk ILA 3.0 di Basic harus ditolak.
	if _, err := svc.Set(ctx, "u1", "acc-1", "EURUSD", dto.UpdateStrategySwitchRequest{
		Strategies: map[string]bool{"ila-3.0": true},
	}); err == nil {
		t.Fatal("pair kedua ILA 3.0 pada Basic seharusnya ditolak (batas 1 pair)")
	}

	// Matikan XAUUSD dulu, lalu aktifkan EURUSD harus berhasil.
	if _, err := svc.Set(ctx, "u1", "acc-1", "XAUUSD", dto.UpdateStrategySwitchRequest{
		Strategies: map[string]bool{"ila-3.0": false},
	}); err != nil {
		t.Fatalf("menonaktifkan ILA 3.0 XAUUSD gagal: %v", err)
	}
	if _, err := svc.Set(ctx, "u1", "acc-1", "EURUSD", dto.UpdateStrategySwitchRequest{
		Strategies: map[string]bool{"ila-3.0": true},
	}); err != nil {
		t.Fatalf("memindahkan 1 slot ILA 3.0 ke EURUSD harus lolos: %v", err)
	}
}

func TestFase2_MaxWinStopPerAkunDanGlobal(t *testing.T) {
	ctx := context.Background()
	user := newTestUser(model.TierUltimate)
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "general"})

	acc1, err := svc.Create(ctx, userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken + "-1", Mode: "auto", MaxDailyTrades: 5,
	})
	if err != nil {
		t.Fatalf("create acc1: %v", err)
	}
	if acc1.MaxWinStop != 1 {
		t.Fatalf("default max_win_stop = %d, ingin 1", acc1.MaxWinStop)
	}

	acc2, err := svc.Create(ctx, userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken + "-2", Mode: "auto", MaxDailyTrades: 5,
	})
	if err != nil {
		t.Fatalf("create acc2: %v", err)
	}

	// Validasi: melebihi batas tier (5) harus ditolak.
	enam := 6
	if _, err := svc.Update(ctx, userIDTest, acc1.ID, dto.UpdateAccountRequest{
		MaxWinStop: &enam,
	}); err == nil {
		t.Fatal("max_win_stop > batas trade tier (5) seharusnya ditolak")
	}

	// Set global max_win_stop = 2 -> kedua akun ikut terbarui & akun baru mewarisi 2.
	dua := 2
	updated1, err := svc.Update(ctx, userIDTest, acc1.ID, dto.UpdateAccountRequest{
		MaxWinStop:            &dua,
		ApplyMaxWinStopGlobal: true,
	})
	if err != nil {
		t.Fatalf("update global max_win_stop gagal: %v", err)
	}
	if updated1.MaxWinStop != 2 {
		t.Fatalf("acc1.MaxWinStop = %d, ingin 2", updated1.MaxWinStop)
	}

	list, err := svc.List(ctx, userIDTest)
	if err != nil {
		t.Fatalf("list akun: %v", err)
	}
	for _, a := range list {
		if a.ID == acc2.ID && a.MaxWinStop != 2 {
			t.Fatalf("acc2.MaxWinStop = %d setelah apply global, ingin 2", a.MaxWinStop)
		}
	}

	// Akun baru (acc3) mewarisi preferensi global user (2).
	acc3, err := svc.Create(ctx, userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken + "-3", Mode: "auto", MaxDailyTrades: 5,
	})
	if err != nil {
		t.Fatalf("create acc3: %v", err)
	}
	if acc3.MaxWinStop != 2 {
		t.Fatalf("acc3 seharusnya mewarisi global max_win_stop=2, dapat %d", acc3.MaxWinStop)
	}

	// Override satuan pada acc3 ke 0 (nonaktif) tidak mengubah acc1.
	nol := 0
	updated3, err := svc.Update(ctx, userIDTest, acc3.ID, dto.UpdateAccountRequest{
		MaxWinStop: &nol,
	})
	if err != nil {
		t.Fatalf("override acc3 ke 0 gagal: %v", err)
	}
	if updated3.MaxWinStop != 0 {
		t.Fatalf("acc3.MaxWinStop = %d, ingin 0", updated3.MaxWinStop)
	}
}
