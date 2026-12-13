package runner_test

import (
	"context"
	"testing"
	"time"

	enginev1 "ila/backend/gen/engine/v1"
	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"

	"google.golang.org/protobuf/types/known/timestamppb"
)

type warningCapturePublisher struct {
	fakePublisher
	warnings []struct {
		userID     string
		accountID  string
		tradeCount int
		maxTrades  int
	}
}

func (p *warningCapturePublisher) PublishDailyTradeWarning(_ context.Context, userID, accountID string, tradeCount, maxTrades int) {
	p.warnings = append(p.warnings, struct {
		userID     string
		accountID  string
		tradeCount int
		maxTrades  int
	}{userID, accountID, tradeCount, maxTrades})
}

func weekdaySignal(id, symbol string, at time.Time, offset float64) *enginev1.Signal {
	return &enginev1.Signal{
		SignalId:        id,
		Symbol:          symbol,
		Status:          enginev1.SignalStatus_READY_TO_ENTRY,
		Action:          enginev1.SignalAction_SIGNAL_ACTION_PUBLISH,
		Direction:       enginev1.Direction_BUY,
		EntryPrice:      4120.50 + offset,
		StopLoss:        4112.30 + offset,
		TakeProfit:      4149.20 + offset,
		RiskReward:      2.30,
		PublishedAt:     timestamppb.New(at),
		ExpiresAt:       timestamppb.New(at.Add(time.Hour)),
		StrategyVersion: "ila-2.0",
	}
}

func newWeekdayService(store *fakeStore, pub runner.Publisher, clock func() time.Time) *runner.Service {
	reg := broker.NewRegistry()
	reg.Register("paper", func(accountID, brokerType string) (broker.Client, error) {
		return broker.NewPaperClient(accountID, brokerType), nil
	})
	return runner.NewService(store, reg, pub, discardLogger(), runner.Options{
		Policy:          runner.DefaultDailyPolicy(),
		SlippageGuard:   false,
		AutoExecute:     true,
		MarketOpenCheck: false,
		Settings:        ila3General(),
		Clock:           clock,
	})
}

func TestFase2_ManualQuotaBasicDanBlokirFree(t *testing.T) {
	// Selasa 10:00 UTC (17:00 WIB) — jam pasar aktif.
	cur := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)

	// 1. Free: ditolak eksekusi manual.
	storeFree := newFakeStore()
	pubFree := &fakePublisher{}
	addUser(storeFree, "u-free", model.TierFree, "manual", true)
	svcFree := newWeekdayService(storeFree, pubFree, func() time.Time { return cur })
	sigFree := weekdaySignal("sig-free-1", "XAUUSD", cur, 0)
	svcFree.HandleSignal(context.Background(), sigFree)
	reasonFree, err := svcFree.Approve(context.Background(), "u-free", sigFree.SignalId, "acct-u-free")
	if err != nil {
		t.Fatalf("Approve free error: %v", err)
	}
	if reasonFree != runner.RejectEntitlement {
		t.Fatalf("Free harus ditolak RejectEntitlement, dapat %q", reasonFree)
	}

	// 2. Basic: 1 trade/hari manual; trade kedua hari WIB yang sama ditolak,
	// lalu hari WIB berikutnya (lewat 00:00 WIB) kembali lolos.
	storeBasic := newFakeStore()
	pubBasic := &fakePublisher{}
	addUser(storeBasic, "u-basic", model.TierBasic, "manual", true)
	storeBasic.accounts["acct-u-basic"].MaxDailyTrades = 1
	nol := 0
	storeBasic.accounts["acct-u-basic"].MaxWinStop = &nol

	svcBasic := newWeekdayService(storeBasic, pubBasic, func() time.Time { return cur })
	sig1 := weekdaySignal("sig-basic-1", "XAUUSD", cur, 0)
	svcBasic.HandleSignal(context.Background(), sig1)
	if r, err := svcBasic.Approve(context.Background(), "u-basic", sig1.SignalId, "acct-u-basic"); err != nil || r != runner.RejectNone {
		t.Fatalf("trade ke-1 Basic gagal: reason=%q err=%v", r, err)
	}

	// Tutup posisi pertama agar tidak terhalang RejectOpenPosition.
	openPos, _ := storeBasic.ListOpenPositionsByUser(context.Background(), "u-basic")
	if len(openPos) == 1 {
		svcBasic.ApplyClose(context.Background(), &openPos[0], model.PositionStatusClosedSL, 4112.30, -50)
	}

	sig2 := weekdaySignal("sig-basic-2", "XAUUSD", cur.Add(15*time.Minute), 10)
	svcBasic.HandleSignal(context.Background(), sig2)
	r2, err := svcBasic.Approve(context.Background(), "u-basic", sig2.SignalId, "acct-u-basic")
	if err != nil {
		t.Fatalf("Approve ke-2 Basic error: %v", err)
	}
	if r2 != runner.RejectDailyQuota {
		t.Fatalf("trade ke-2 Basic pada hari WIB sama harus ditolak kuota, dapat %q", r2)
	}

	// Geser jam melewati 18:00 NY / 06:00 WIB (Desember EST -> 23:05 UTC).
	cur = time.Date(2026, 12, 8, 23, 5, 0, 0, time.UTC)
	sig3 := weekdaySignal("sig-basic-3", "XAUUSD", cur, 20)
	svcBasic.HandleSignal(context.Background(), sig3)
	if r3, err := svcBasic.Approve(context.Background(), "u-basic", sig3.SignalId, "acct-u-basic"); err != nil || r3 != runner.RejectNone {
		t.Fatalf("setelah 18:00 NY kuota Basic harus reset, dapat reason=%q err=%v", r3, err)
	}
}

func TestFase2_UltimateWarningTradeKe3DanMaxWinStop2(t *testing.T) {
	cur := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	store := newFakeStore()
	pub := &warningCapturePublisher{}
	addUser(store, "u-ult", model.TierUltimate, "auto", true)
	store.accounts["acct-u-ult"].MaxDailyTrades = 5
	nol := 0
	store.accounts["acct-u-ult"].MaxWinStop = &nol

	svc := newWeekdayService(store, pub, func() time.Time { return cur })

	// Jalankan 5 trade berturut-turut (tutup posisi tiap selesai); warning
	// wajib terpicu tepat sekali saat masuk trade ke-3.
	for i := 1; i <= 5; i++ {
		sig := weekdaySignal("sig-ult-"+string(rune('0'+i)), "XAUUSD", cur.Add(time.Duration(i)*time.Minute), float64(i*10))
		svc.HandleSignal(context.Background(), sig)
		positions, _ := store.ListOpenPositionsByUser(context.Background(), "u-ult")
		if len(positions) != 1 {
			t.Fatalf("trade ke-%d Ultimate harus terbuka, dapat %d posisi", i, len(positions))
		}
		if i == 2 && len(pub.warnings) != 0 {
			t.Fatalf("belum boleh warning sebelum trade ke-3, dapat %d", len(pub.warnings))
		}
		if i == 3 && (len(pub.warnings) != 1 || pub.warnings[0].tradeCount != 3 || pub.warnings[0].maxTrades != 5) {
			t.Fatalf("warning wajib terpicu di trade ke-3 (3/5), dapat %+v", pub.warnings)
		}
		// Tutup sebagai WIN — karena MaxWinStop=0, akun tidak boleh dikunci.
		svc.ApplyClose(context.Background(), &positions[0], model.PositionStatusClosedTP, 4149.20, 100)
	}
	if len(pub.warnings) != 1 {
		t.Fatalf("warning hanya boleh terpicu sekali di trade ke-3, dapat %d", len(pub.warnings))
	}

	// Trade ke-6 harus ditolak kuota habis (maks 5).
	sig6 := weekdaySignal("sig-ult-6", "XAUUSD", cur.Add(10*time.Minute), 60)
	svc.HandleSignal(context.Background(), sig6)
	us6, _ := store.FindUserSignal(context.Background(), "u-ult", sig6.SignalId)
	if us6 == nil || us6.RejectReason != string(runner.RejectDailyQuota) {
		t.Fatalf("trade ke-6 Ultimate harus ditolak RejectDailyQuota, dapat %+v", us6)
	}

	// Uji max_win_stop = 2 pada akun terpisah: win ke-1 belum mengunci, win ke-2 mengunci.
	store2 := newFakeStore()
	pub2 := &fakePublisher{}
	addUser(store2, "u-w2", model.TierUltimate, "auto", true)
	store2.accounts["acct-u-w2"].MaxDailyTrades = 5
	dua := 2
	store2.accounts["acct-u-w2"].MaxWinStop = &dua
	svc2 := newWeekdayService(store2, pub2, func() time.Time { return cur })

	s1 := weekdaySignal("sig-w2-1", "XAUUSD", cur, 0)
	svc2.HandleSignal(context.Background(), s1)
	p1, _ := store2.ListOpenPositionsByUser(context.Background(), "u-w2")
	svc2.ApplyClose(context.Background(), &p1[0], model.PositionStatusClosedTP, 4149.20, 100)
	if len(pub2.closed) != 1 || pub2.closed[0].daily.Locked {
		t.Fatalf("win ke-1 dengan max_win_stop=2 tidak boleh mengunci hari: %+v", pub2.closed)
	}

	s2 := weekdaySignal("sig-w2-2", "XAUUSD", cur.Add(5*time.Minute), 10)
	svc2.HandleSignal(context.Background(), s2)
	p2, _ := store2.ListOpenPositionsByUser(context.Background(), "u-w2")
	if len(p2) != 1 {
		t.Fatalf("trade ke-2 setelah 1 win (max_win_stop=2) harus tetap terbuka, dapat %d", len(p2))
	}
	svc2.ApplyClose(context.Background(), &p2[0], model.PositionStatusClosedTP, 4149.20, 100)
	if len(pub2.closed) != 2 || !pub2.closed[1].daily.Locked {
		t.Fatalf("win ke-2 dengan max_win_stop=2 wajib mengunci hari: %+v", pub2.closed)
	}
}
