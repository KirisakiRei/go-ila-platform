package engine

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"ila/backend/internal/broker"
	"ila/backend/internal/desktopconnector/store"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

type fakeDesktopBroker struct {
	mu        sync.Mutex
	connected bool
	opened    []broker.OpenRequest
	positions []broker.PositionState
	closed    []broker.ClosedPosition
}

func (f *fakeDesktopBroker) Platform() string  { return "matchtrader" }
func (f *fakeDesktopBroker) AccountID() string { return "fake-1" }
func (f *fakeDesktopBroker) Connected() bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.connected
}
func (f *fakeDesktopBroker) Connect(_ context.Context, _ broker.Credentials) error {
	f.mu.Lock()
	f.connected = true
	f.mu.Unlock()
	return nil
}
func (f *fakeDesktopBroker) Close() error {
	f.mu.Lock()
	f.connected = false
	f.mu.Unlock()
	return nil
}
func (f *fakeDesktopBroker) Account(_ context.Context) (broker.AccountSnapshot, error) {
	return broker.AccountSnapshot{Balance: 10000, Equity: 10000, FreeMargin: 10000}, nil
}
func (f *fakeDesktopBroker) Symbol(_ context.Context, sym string) (broker.SymbolSpec, error) {
	return broker.SymbolSpec{Symbol: sym, ValuePerLot: 100, MinLot: 0.01, MaxLot: 100, LotStep: 0.01}, nil
}
func (f *fakeDesktopBroker) CurrentPrice(_ context.Context, _ string) (float64, error) {
	return 2650.0, nil
}
func (f *fakeDesktopBroker) OpenPosition(_ context.Context, req broker.OpenRequest) (broker.OpenResult, error) {
	f.mu.Lock()
	f.opened = append(f.opened, req)
	f.positions = append(f.positions, broker.PositionState{
		Ticket:       "TICKET-9001",
		Symbol:       req.Symbol,
		Side:         req.Side,
		Lots:         req.Lots,
		OpenPrice:    2650.5,
		CurrentPrice: 2650.5,
		StopLoss:     req.StopLoss,
		TakeProfit:   req.TakeProfit,
	})
	f.mu.Unlock()
	return broker.OpenResult{
		Ticket:        "TICKET-9001",
		Lots:          req.Lots,
		ExecutedPrice: 2650.5,
		StopLoss:      req.StopLoss,
		TakeProfit:    req.TakeProfit,
	}, nil
}
func (f *fakeDesktopBroker) ListPositions(_ context.Context) ([]broker.PositionState, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]broker.PositionState(nil), f.positions...), nil
}
func (f *fakeDesktopBroker) ClosedSince(_ context.Context, _ int64) ([]broker.ClosedPosition, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]broker.ClosedPosition(nil), f.closed...), nil
}

func TestDesktopManager_WSExecuteAckReportAndCleanStop(t *testing.T) {
	var (
		hbCount   atomic.Int32
		ackCount  atomic.Int32
		repStatus atomic.Value
		repTicket atomic.Value
		reported  = make(chan struct{}, 1)
	)

	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/connector/heartbeat", func(w http.ResponseWriter, r *http.Request) {
		hbCount.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": dto.ConnectorHeartbeatResponse{ServerTime: time.Now()}})
	})
	mux.HandleFunc("/api/v1/connector/positions/sync", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]int{"closed_synced": 0}})
	})
	mux.HandleFunc("/api/v1/connector/commands/cmd-1/ack", func(w http.ResponseWriter, r *http.Request) {
		ackCount.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true})
	})
	mux.HandleFunc("/api/v1/connector/commands/cmd-1/report", func(w http.ResponseWriter, r *http.Request) {
		var body dto.ConnectorCommandReportRequest
		_ = json.NewDecoder(r.Body).Decode(&body)
		repStatus.Store(body.Status)
		repTicket.Store(body.Ticket)
		select {
		case reported <- struct{}{}:
		default:
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true})
	})
	mux.HandleFunc("/api/v1/connector/ws", func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		// Dorong 1 perintah OPEN real-time lewat WebSocket.
		_ = conn.WriteJSON(map[string]any{
			"type": "commands",
			"data": []dto.ConnectorCommandResponse{
				{
					CommandID:      "cmd-1",
					IdempotencyKey: "exec:sig-1:acc-1",
					SignalID:       "sig-1",
					Action:         model.ConnectorActionOpen,
					Payload: dto.ConnectorOpenPayload{
						SignalID:    "sig-1",
						Symbol:      "XAUUSD",
						Side:        "BUY",
						RiskMode:    "percent",
						RiskPercent: 0.5,
						EntryRef:    2650.0,
						StopLoss:    2640.0,
						TakeProfit:  2670.0,
					},
					ExpiresAt: time.Now().Add(time.Minute),
				},
			},
		})
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	})

	srv := httptest.NewServer(mux)
	defer srv.Close()

	vault, err := store.Open(filepath.Join(t.TempDir(), "vault.enc"))
	if err != nil {
		t.Fatalf("Open vault: %v", err)
	}
	if err := vault.SetServerURL(srv.URL); err != nil {
		t.Fatalf("SetServerURL: %v", err)
	}
	if _, err := vault.UpsertAccount(store.AccountConfig{
		Label:            "Prop Test",
		BrokerType:       "matchtrader",
		ConnectorToken:   "rkv_test_token_12345",
		MatchTraderToken: "mt_test_token_1234567890123456",
		Enabled:          true,
	}); err != nil {
		t.Fatalf("UpsertAccount: %v", err)
	}

	fb := &fakeDesktopBroker{}
	mgr := NewManager(vault, func(acc store.AccountConfig, _ func(string, string)) (broker.Client, broker.Credentials, error) {
		return fb, broker.Credentials{Platform: "matchtrader", Token: acc.MatchTraderToken}, nil
	}, NewRingLog(""))

	mgr.Start(context.Background())

	select {
	case <-reported:
	case <-time.After(3 * time.Second):
		t.Fatal("timeout menunggu report eksekusi dari Desktop Connector")
	}

	mgr.Stop()

	if hbCount.Load() < 1 {
		t.Fatal("heartbeat awal seharusnya terkirim")
	}
	if ackCount.Load() != 1 {
		t.Fatalf("ackCount=%d, want 1", ackCount.Load())
	}
	if repStatus.Load() != model.ConnectorCmdExecuted || repTicket.Load() != "TICKET-9001" {
		t.Fatalf("report tidak sesuai: status=%v ticket=%v", repStatus.Load(), repTicket.Load())
	}
	if fb.Connected() {
		t.Fatal("broker client seharusnya ditutup bersih saat Stop()")
	}
}

func TestWorkerDisconnectGracePeriodAndSilentReconnect(t *testing.T) {
	origGrace := disconnectGracePeriod
	disconnectGracePeriod = 80 * time.Millisecond
	t.Cleanup(func() { disconnectGracePeriod = origGrace })

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var (
		mu     sync.Mutex
		alerts []AlertEvent
	)
	w := newAccountWorker(
		"https://example.test", "dev-1", "PC", "desktop",
		store.AccountConfig{ID: "acc-1", Label: "Demo", BrokerType: "matchtrader", Enabled: true},
		nil, NewRingLog(""), &atomic.Bool{}, nil,
		func(ev AlertEvent) {
			mu.Lock()
			alerts = append(alerts, ev)
			mu.Unlock()
		},
	)
	defer func() {
		w.mu.Lock()
		w.cancelDisconnectTimerLocked()
		w.mu.Unlock()
	}()

	// 1. Awal terhubung -> 1 alert "Terhubung".
	w.mu.Lock()
	w.status.ServerConnected = true
	w.status.BrokerConnected = true
	w.notifyConnChangeLocked(ctx, true, "")
	w.mu.Unlock()

	// 2. Blip singkat (< grace period) lalu nyambung lagi -> tidak boleh ada alert "Terputus" / "Terhubung" ulang.
	w.mu.Lock()
	w.status.ServerConnected = false
	w.notifyConnChangeLocked(ctx, false, "blip")
	w.mu.Unlock()
	time.Sleep(25 * time.Millisecond)
	w.mu.Lock()
	w.status.ServerConnected = true
	w.notifyConnChangeLocked(ctx, true, "")
	w.mu.Unlock()
	time.Sleep(100 * time.Millisecond)

	mu.Lock()
	if len(alerts) != 1 || alerts[0].Tag != "conn:acc-1:up" {
		t.Fatalf("blip singkat seharusnya senyap, dapat alerts=%+v", alerts)
	}
	mu.Unlock()

	// 3. Putus lebih lama dari grace period -> kirim "Terputus", lalu setelah balik -> kirim "Terhubung".
	w.mu.Lock()
	w.status.ServerConnected = false
	w.notifyConnChangeLocked(ctx, false, "offline lama")
	w.mu.Unlock()
	time.Sleep(130 * time.Millisecond)

	w.mu.Lock()
	w.status.ServerConnected = true
	w.notifyConnChangeLocked(ctx, true, "")
	w.mu.Unlock()

	mu.Lock()
	defer mu.Unlock()
	if len(alerts) != 3 {
		t.Fatalf("seharusnya 3 alert (up, down, up), dapat %d: %+v", len(alerts), alerts)
	}
	if alerts[1].Tag != "conn:acc-1:down" || alerts[2].Tag != "conn:acc-1:up" {
		t.Fatalf("urutan alert tidak sesuai: %+v", alerts)
	}
}

func TestWorkerRehydratesOpenPositionWithoutProtectionAndRetriesDelayedBrokerHistory(t *testing.T) {
	origRetry := missingSyncRetryInterval
	missingSyncRetryInterval = 20 * time.Millisecond
	t.Cleanup(func() { missingSyncRetryInterval = origRetry })

	var (
		mu       sync.Mutex
		syncReqs []dto.ConnectorPositionsSyncRequest
	)
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/connector/positions/sync", func(w http.ResponseWriter, r *http.Request) {
		var body dto.ConnectorPositionsSyncRequest
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		syncReqs = append(syncReqs, body)
		mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]int{"closed_synced": len(body.Closed)}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	fb := &fakeDesktopBroker{connected: true}
	w := newAccountWorker(
		srv.URL, "dev-1", "PC", "desktop",
		store.AccountConfig{ID: "acc-1", Label: "90min cycle", BrokerType: "ctrader", ConnectorToken: "tok", Enabled: true},
		func(_ store.AccountConfig, _ func(string, string)) (broker.Client, broker.Credentials, error) {
			return fb, broker.Credentials{Platform: "ctrader"}, nil
		},
		NewRingLog(""), &atomic.Bool{}, nil, nil,
	)

	// 1. Rehydrate posisi OPEN tanpa SL/Partial rules tetap harus dipantau penutupannya.
	initialChk := w.lastClosedChk
	w.mu.Lock()
	w.rehydrateTrackedLocked([]dto.ConnectorTrackedPosition{{
		Ticket:      "TICKET-TP-1",
		Symbol:      "XAUUSD",
		Side:        "BUY",
		OpenPrice:   3590.74,
		InitialSL:   3587.13,
		InitialLots: 0.15,
		CurrentLots: 0.15,
	}})
	if _, ok := w.tracked["TICKET-TP-1"]; !ok {
		w.mu.Unlock()
		t.Fatal("posisi OPEN tanpa SL/Partial rules wajib tetap masuk w.tracked")
	}
	w.mu.Unlock()

	// 2. Posisi sudah hilang dari live broker, tapi history broker masih lag (kosong).
	ctx := context.Background()
	w.monitorOpenPositions(ctx)

	w.mu.Lock()
	_, stillTracked := w.tracked["TICKET-TP-1"]
	chkAfterMiss := w.lastClosedChk
	w.mu.Unlock()
	if !stillTracked {
		t.Fatal("tiket tidak boleh dihapus dari w.tracked saat history broker belum mengindeks deal tutupnya")
	}
	if chkAfterMiss != initialChk {
		t.Fatalf("lastClosedChk bergeser terlalu cepat (%d != %d) saat deal tutup belum ditemukan", chkAfterMiss, initialChk)
	}

	// 3. Setelah jeda singkat, broker history mengembalikan deal tutup (Reason: CloseReasonOther -> kirim "" agar backend infer TP/SL).
	fb.mu.Lock()
	fb.closed = []broker.ClosedPosition{{
		Ticket:    "TICKET-TP-1",
		ExitPrice: 3597.36,
		Profit:    99.30,
		Reason:    broker.CloseReasonOther,
		ClosedAt:  time.Now().Unix(),
	}}
	fb.mu.Unlock()

	time.Sleep(30 * time.Millisecond)
	w.monitorOpenPositions(ctx)

	w.mu.Lock()
	_, stillTrackedAfterClose := w.tracked["TICKET-TP-1"]
	w.mu.Unlock()
	if stillTrackedAfterClose {
		t.Fatal("tiket seharusnya dibersihkan dari w.tracked setelah deal tutup berhasil dikirim")
	}

	mu.Lock()
	defer mu.Unlock()
	if len(syncReqs) < 2 {
		t.Fatalf("seharusnya ada minimal 2 panggilan SyncPositions (awal + retry), dapat %d", len(syncReqs))
	}
	lastReq := syncReqs[len(syncReqs)-1]
	if len(lastReq.Closed) != 1 || lastReq.Closed[0].Ticket != "TICKET-TP-1" {
		t.Fatalf("payload closed terakhir tidak sesuai: %+v", lastReq.Closed)
	}
	if lastReq.Closed[0].Reason != "" {
		t.Fatalf("CloseReasonOther seharusnya dikirim kosong agar backend infer TP/SL, dapat %q", lastReq.Closed[0].Reason)
	}
}
