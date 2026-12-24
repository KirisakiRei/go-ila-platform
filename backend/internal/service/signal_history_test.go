package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

func TestSignalsDeduplikasiKohortDanWariskanPosisi(t *testing.T) {
	now := time.Date(2026, 11, 18, 7, 0, 0, 0, time.UTC)

	// Setup USTEC identik terbit dua kali (05:35 dieksekusi OPEN, 06:00 REJECTED/EXPIRED).
	t1 := time.Date(2026, 11, 18, 5, 35, 5, 0, time.UTC)
	t2 := time.Date(2026, 11, 18, 6, 0, 5, 0, time.UTC)

	sig1 := model.Signal{
		SignalID:        "sig-USTEC-11",
		Symbol:          "USTEC",
		StrategyVersion: "ila-2.0",
		Htf:             "H1",
		Ltf:             "M5",
		Direction:       "SELL",
		EntryPrice:      27146.0,
		StopLoss:        27190.3,
		TakeProfit:      27044.11,
		RiskReward:      2.3,
		Status:          model.SignalStatusExpired,
		PublishedAt:     t1,
		ExpiresAt:       t1.Add(5 * time.Minute),
	}
	sig2 := sig1
	sig2.SignalID = "sig-USTEC-12"
	sig2.PublishedAt = t2
	sig2.ExpiresAt = t2.Add(5 * time.Minute)
	sig2.SetupEvalStatus = model.EvalRunning

	// Empat terbitan ulang XAUUSD identik dalam jendela setup yang sama, tanpa eksekusi, sudah kena TP.
	tpAt := time.Date(2026, 11, 17, 20, 15, 0, 0, time.UTC)
	var xauRows []model.Signal
	for i, menit := range []int{0, 30, 60, 90} {
		pub := time.Date(2026, 11, 17, 15, menit, 0, 0, time.UTC)
		xauRows = append(xauRows, model.Signal{
			SignalID:        "sig-XAU-" + string(rune('1'+i)),
			Symbol:          "XAUUSD",
			StrategyVersion: "ila-2.0",
			Htf:             "H4",
			Ltf:             "M15",
			Direction:       "SELL",
			EntryPrice:      3877.72,
			StopLoss:        3894.865,
			TakeProfit:      3843.43,
			RiskReward:      2.0,
			Status:          model.SignalStatusExpired,
			PublishedAt:     pub,
			ExpiresAt:       pub.Add(15 * time.Minute),
			SetupEvalStatus: model.EvalTP,
			SetupEvalAt:     &tpAt,
			SetupEvalRLower: 2.0,
		})
	}

	// Baris radar tidak boleh ikut digabung atau hilang.
	radar := model.Signal{
		Base:            model.Base{UpdatedAt: now.Add(-time.Minute)},
		SignalID:        "status-USTEC-H1-M5",
		Symbol:          "USTEC",
		StrategyVersion: "ila-2.0",
		Htf:             "H1",
		Ltf:             "M5",
		Direction:       "SELL",
		Status:          model.SignalStatusWaitHTFSweep,
		PublishedAt:     now.Add(-48 * time.Hour),
		ExpiresAt:       now.Add(time.Hour),
	}

	riwayat := append([]model.Signal{sig2, sig1}, xauRows...)

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("plus")

	positions := &fakePositionLister{
		positions: []model.Position{
			{
				Base:            model.Base{ID: "pos-open-1"},
				UserID:          userIDTest,
				SourceSignalID:  "sig-USTEC-11",
				Symbol:          "USTEC",
				StrategyVersion: "ila-2.0",
				Direction:       "SELL",
				OpenPrice:       27139.96,
				StopLoss:        27190.3,
				TakeProfit:      27044.11,
				Status:          model.PositionStatusOpen,
				OpenedAt:        t1.Add(19 * time.Second),
			},
		},
	}

	userSignals := &fakeUserSignalReader{
		status: map[string]*model.UserSignal{
			"sig-USTEC-11": {SignalID: "sig-USTEC-11", UserID: userIDTest, Status: model.SignalStatusConsumed, PositionID: "pos-open-1"},
			"sig-USTEC-12": {SignalID: "sig-USTEC-12", UserID: userIDTest, Status: model.SignalStatusRejected, RejectReason: "Posisi masih berjalan"},
		},
	}

	svc := NewTradingService(users, &fakeSignalLister{signals: riwayat, radar: []model.Signal{radar}}, positions, userSignals)
	svc.clock = func() time.Time { return now }

	got, err := svc.Signals(context.Background(), userIDTest, 50)
	if err != nil {
		t.Fatalf("Signals gagal: %v", err)
	}

	// Harus menghasilkan tepat 3 item: 1 radar + 1 setup USTEC + 1 setup XAUUSD (bukan 1 + 2 + 4 = 7).
	if len(got) != 3 {
		t.Fatalf("jumlah sinyal terdeduplikasi = %d, ingin 3: %+v", len(got), got)
	}

	if got[0].SignalID != radar.SignalID {
		t.Fatalf("radar harus tetap di indeks 0, dapat %q", got[0].SignalID)
	}

	ustec := got[1]
	if ustec.Symbol != "USTEC" || !ustec.IsExecuted || ustec.PositionStatus != model.PositionStatusOpen {
		t.Fatalf("setup USTEC harus mewarisi posisi OPEN: %+v", ustec)
	}
	if ustec.EvalStatus != model.EvalRunning {
		t.Fatalf("setup USTEC harus tetap mewarisi eval_status RUNNING, dapat %q", ustec.EvalStatus)
	}

	xau := got[2]
	if xau.Symbol != "XAUUSD" || xau.EvalStatus != model.EvalTP || xau.EvalRLower != 2.0 {
		t.Fatalf("setup XAUUSD harus berstatus TP +2R: %+v", xau)
	}
}

func TestSignalsSiklusBaruSetelahTPSelesaiTidakDigabung(t *testing.T) {
	now := time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC)
	t1 := time.Date(2026, 11, 18, 6, 0, 0, 0, time.UTC)
	tpDone := time.Date(2026, 11, 18, 7, 0, 0, 0, time.UTC)
	t2 := time.Date(2026, 11, 18, 9, 0, 0, 0, time.UTC)

	s1 := newSignal("sig-awal", t1, t1.Add(15*time.Minute))
	s1.Status = model.SignalStatusExpired
	s1.SetupEvalStatus = model.EvalTP
	s1.SetupEvalAt = &tpDone
	s1.SetupEvalRLower = 3.0

	s2 := newSignal("sig-siklus-baru", t2, t2.Add(15*time.Minute))
	s2.Status = model.SignalStatusExpired
	s2.SetupEvalStatus = model.EvalSL
	s2.SetupEvalRLower = -1.0

	svc := newTradingServiceFor(t, newTestUser("plus"), []model.Signal{s2, s1}, now)
	got, err := svc.Signals(context.Background(), userIDTest, 50)
	if err != nil {
		t.Fatalf("Signals gagal: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("setup baru setelah TP selesai harus tampil terpisah (2 kartu), dapat %d", len(got))
	}
}

func TestSignalsFilteredSkipsRadarAndPreservesRunningBeyondLimit(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)

	// Buat 1 sinyal W/H4 lama yang masih RUNNING + 5 sinyal M15/M1 lebih baru (SL).
	runningOld := newSignal("sig-w-h4-running", now.Add(-7*24*time.Hour), now.Add(-6*24*time.Hour))
	runningOld.Htf = "W"
	runningOld.Ltf = "H4"
	runningOld.Status = model.SignalStatusExpired
	runningOld.SetupEvalStatus = model.EvalRunning

	all := []model.Signal{runningOld}
	for i := 0; i < 5; i++ {
		s := newSignal(fmt.Sprintf("sig-m15-%d", i), now.Add(-time.Duration(i+1)*time.Hour), now.Add(-time.Duration(i)*time.Hour))
		s.Htf = "M15"
		s.Ltf = "M1"
		s.EntryPrice = 3600 + float64(i)*10
		s.StopLoss = s.EntryPrice - 5
		s.TakeProfit = s.EntryPrice + 10
		s.Status = model.SignalStatusExpired
		s.SetupEvalStatus = model.EvalSL
		all = append(all, s)
	}

	radar := model.Signal{
		SignalID:        "status-FOREXCOM:XAUUSD-W-H4",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Htf:             "W",
		Ltf:             "H4",
		Status:          "WAIT_HTF_SWEEP",
		PublishedAt:     now.Add(-24 * time.Hour),
	}

	users := &fakeUserRepo{users: map[string]*model.User{userIDTest: newTestUser("plus")}}
	lister := &fakeSignalLister{signals: all, radar: []model.Signal{radar}}
	svc := NewTradingService(users, lister, &fakePositionLister{}, &fakeUserSignalReader{})
	svc.clock = func() time.Time { return now }

	// 1. Query global dengan limit=3: sinyal W/H4 RUNNING yang jatuh di luar top-3 tetap dipertahankan.
	global, err := svc.Signals(context.Background(), userIDTest, 3)
	if err != nil {
		t.Fatalf("Signals global gagal: %v", err)
	}
	foundRunning := false
	foundRadar := false
	for _, g := range global {
		if g.SignalID == "sig-w-h4-running" {
			foundRunning = true
		}
		if g.SignalID == radar.SignalID {
			foundRadar = true
		}
	}
	if !foundRunning || !foundRadar {
		t.Fatalf("global harus memuat running (%v) dan radar (%v)", foundRunning, foundRadar)
	}

	// 2. Query filtered dengan include_radar=false: hanya mengembalikan riwayat W/H4 tanpa baris radar.
	noRadar := false
	filtered, err := svc.SignalsFiltered(context.Background(), userIDTest, SignalsQuery{
		Limit:        24,
		Symbol:       "XAUUSD",
		Strategy:     "ila-2.0",
		Htf:          "W",
		Ltf:          "H4",
		IncludeRadar: &noRadar,
	})
	if err != nil {
		t.Fatalf("SignalsFiltered gagal: %v", err)
	}
	if len(filtered) != 1 || filtered[0].SignalID != "sig-w-h4-running" {
		t.Fatalf("SignalsFiltered W/H4 include_radar=false harus 1 baris sig-w-h4-running, dapat %d: %+v", len(filtered), filtered)
	}
}

func TestApplyFreeSignalDailyLockRedactsThirdSignal(t *testing.T) {
	base := time.Date(2026, 12, 24, 2, 0, 0, 0, time.UTC) // 09:00 WIB
	items := []dto.SignalResponse{
		// Radar tidak boleh pernah dikunci.
		{
			SignalID:    "radar-1",
			Symbol:      "XAUUSD",
			Htf:         "H1",
			Ltf:         "M5",
			Status:      model.SignalStatusWaitHTFSweep,
			EntryPrice:  0,
			PublishedAt: base.Add(3 * time.Hour),
		},
		// Urutan terbaru lebih dulu (seperti keluaran dedupeSignalViews): sinyal #3 harus dikunci.
		{
			SignalID:    "sig-3",
			Symbol:      "XAUUSD",
			Htf:         "H1",
			Ltf:         "M5",
			Status:      model.SignalStatusReadyToEntry,
			Direction:   "BUY",
			EntryPrice:  2650.0,
			StopLoss:    2640.0,
			TakeProfit:  2680.0,
			RiskReward:  3.0,
			Summary:     "Setup ketiga",
			CanConfirm:  true,
			PublishedAt: base.Add(2 * time.Hour),
		},
		{
			SignalID:    "sig-2",
			Symbol:      "XAUUSD",
			Htf:         "H1",
			Ltf:         "M5",
			Status:      model.SignalStatusReadyToEntry,
			Direction:   "SELL",
			EntryPrice:  2645.0,
			StopLoss:    2655.0,
			TakeProfit:  2615.0,
			PublishedAt: base.Add(1 * time.Hour),
		},
		{
			SignalID:    "sig-1",
			Symbol:      "XAUUSD",
			Htf:         "H1",
			Ltf:         "M5",
			Status:      model.SignalStatusReadyToEntry,
			Direction:   "BUY",
			EntryPrice:  2640.0,
			StopLoss:    2630.0,
			TakeProfit:  2670.0,
			PublishedAt: base,
		},
	}

	applyFreeSignalDailyLock(items, 2)

	if items[0].Locked {
		t.Fatalf("baris radar tidak boleh dikunci")
	}
	if !items[1].Locked {
		t.Fatalf("sig-3 (sinyal ke-3 hari WIB) wajib dikunci")
	}
	if items[1].EntryPrice != 0 || items[1].StopLoss != 0 || items[1].TakeProfit != 0 || items[1].Direction != "" || items[1].Summary != "" || items[1].CanConfirm {
		t.Fatalf("data harga/arah sig-3 masih bocor: %+v", items[1])
	}
	if items[2].Locked || items[3].Locked {
		t.Fatalf("sig-1 dan sig-2 tidak boleh dikunci")
	}
}
