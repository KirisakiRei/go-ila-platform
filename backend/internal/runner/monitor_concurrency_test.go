package runner_test

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
)

type monitorTestClient struct {
	*broker.PaperClient
	delay       time.Duration
	onListStart func()
	onListEnd   func()
	live        []broker.PositionState
}

func (c *monitorTestClient) ListPositions(ctx context.Context) ([]broker.PositionState, error) {
	if c.onListStart != nil {
		c.onListStart()
	}
	if c.onListEnd != nil {
		defer c.onListEnd()
	}
	if c.delay > 0 {
		select {
		case <-time.After(c.delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return c.live, nil
}

func TestMonitorPositionsParallelPerAccountWithTimeoutAndNoSameAccountOverlap(t *testing.T) {
	now := time.Date(2026, 12, 23, 14, 0, 0, 0, time.UTC)
	store := newFakeStore()
	reg := broker.NewRegistry()

	var (
		globalInFlight atomic.Int32
		maxGlobal      atomic.Int32
		sameAccOverlap atomic.Bool
		fastChecked    atomic.Int32
		mu             sync.Mutex
		accInFlight    = make(map[string]int)
		liveByAcc      = make(map[string][]broker.PositionState)
	)

	recordStart := func(accID string) {
		cur := globalInFlight.Add(1)
		for {
			prev := maxGlobal.Load()
			if cur <= prev || maxGlobal.CompareAndSwap(prev, cur) {
				break
			}
		}
		mu.Lock()
		accInFlight[accID]++
		if accInFlight[accID] > 1 {
			sameAccOverlap.Store(true)
		}
		mu.Unlock()
	}
	recordEnd := func(accID string) {
		mu.Lock()
		accInFlight[accID]--
		mu.Unlock()
		globalInFlight.Add(-1)
	}

	// Akun 0: broker macet total (delay 5 detik -> harus dihentikan oleh MonitorAccountTimeout 120ms).
	stuckAcc := "acc-stuck"
	store.accounts[stuckAcc] = &model.BrokerAccount{
		Base:       model.Base{ID: stuckAcc},
		UserID:     "u-stuck",
		BrokerType: "ctrader",
		IsActive:   true,
	}
	store.positions["pos-stuck"] = &model.Position{
		Base:            model.Base{ID: "pos-stuck"},
		UserID:          "u-stuck",
		BrokerAccountID: stuckAcc,
		Symbol:          "XAUUSD",
		TicketNumber:    "T-STUCK",
		Status:          model.PositionStatusOpen,
		OpenedAt:        now.Add(-time.Minute),
	}

	// 5 akun cepat, masing-masing punya 2 posisi terbuka -> harus paralel antar akun,
	// namun 2 posisi di akun yang sama tetap berurutan (tidak overlap).
	for i := 1; i <= 5; i++ {
		accID := fmt.Sprintf("acc-fast-%d", i)
		uid := fmt.Sprintf("u-fast-%d", i)
		store.accounts[accID] = &model.BrokerAccount{
			Base:       model.Base{ID: accID},
			UserID:     uid,
			BrokerType: "ctrader",
			IsActive:   true,
		}
		var live []broker.PositionState
		for p := 1; p <= 2; p++ {
			ticket := fmt.Sprintf("T-%d-%d", i, p)
			posID := fmt.Sprintf("pos-%d-%d", i, p)
			store.positions[posID] = &model.Position{
				Base:            model.Base{ID: posID},
				UserID:          uid,
				BrokerAccountID: accID,
				Symbol:          "XAUUSD",
				TicketNumber:    ticket,
				Status:          model.PositionStatusOpen,
				OpenedAt:        now.Add(-time.Minute),
			}
			live = append(live, broker.PositionState{Ticket: ticket, Symbol: "XAUUSD"})
		}
		liveByAcc[accID] = live
	}

	svc := runner.NewService(store, reg, &fakePublisher{}, discardLogger(), runner.Options{
		Clock:                 func() time.Time { return now },
		MonitorConcurrency:    3,
		MonitorAccountTimeout: 120 * time.Millisecond,
	})

	stuckPC := broker.NewPaperClient(stuckAcc, "ctrader")
	_ = stuckPC.Connect(context.Background(), broker.Credentials{})
	svc.SetClientForTest(stuckAcc, &monitorTestClient{
		PaperClient: stuckPC,
		delay:       5 * time.Second,
		onListStart: func() { recordStart(stuckAcc) },
		onListEnd:   func() { recordEnd(stuckAcc) },
	})
	for accID, live := range liveByAcc {
		aid := accID
		pc := broker.NewPaperClient(aid, "ctrader")
		_ = pc.Connect(context.Background(), broker.Credentials{})
		svc.SetClientForTest(aid, &monitorTestClient{
			PaperClient: pc,
			delay:       25 * time.Millisecond,
			live:        live,
			onListStart: func() {
				recordStart(aid)
				fastChecked.Add(1)
			},
			onListEnd: func() { recordEnd(aid) },
		})
	}

	start := time.Now()
	svc.MonitorPositions(context.Background())
	elapsed := time.Since(start)

	if sameAccOverlap.Load() {
		t.Fatal("posisi pada akun broker yang sama tidak boleh dipantau secara paralel")
	}
	if got := fastChecked.Load(); got != 10 {
		t.Fatalf("posisi cepat yang dicek = %d, ingin 10 (5 akun x 2 posisi)", got)
	}
	if got := maxGlobal.Load(); got > 3 {
		t.Fatalf("konkurensi maksimum = %d, melebihi batas MonitorConcurrency=3", got)
	}
	if elapsed > 1*time.Second {
		t.Fatalf("MonitorPositions terlalu lambat (%v); akun macet seharusnya terkena timeout 120ms", elapsed)
	}
}
