package mobilecore

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/desktopconnector/store"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

type stubMobileBroker struct {
	mu        sync.Mutex
	connected bool
}

func (s *stubMobileBroker) Platform() string  { return "matchtrader" }
func (s *stubMobileBroker) AccountID() string { return "mobile-demo-1" }
func (s *stubMobileBroker) Connected() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.connected
}
func (s *stubMobileBroker) Connect(_ context.Context, _ broker.Credentials) error {
	s.mu.Lock()
	s.connected = true
	s.mu.Unlock()
	return nil
}
func (s *stubMobileBroker) Close() error {
	s.mu.Lock()
	s.connected = false
	s.mu.Unlock()
	return nil
}
func (s *stubMobileBroker) Account(_ context.Context) (broker.AccountSnapshot, error) {
	return broker.AccountSnapshot{Balance: 5000, Equity: 5025, FreeMargin: 5000}, nil
}
func (s *stubMobileBroker) Symbol(_ context.Context, sym string) (broker.SymbolSpec, error) {
	return broker.SymbolSpec{Symbol: sym, ValuePerLot: 100, MinLot: 0.01, MaxLot: 100, LotStep: 0.01}, nil
}
func (s *stubMobileBroker) CurrentPrice(_ context.Context, _ string) (float64, error) {
	return 2650.5, nil
}
func (s *stubMobileBroker) OpenPosition(_ context.Context, req broker.OpenRequest) (broker.OpenResult, error) {
	return broker.OpenResult{
		Ticket:        "mob-ord-1",
		Lots:          req.Lots,
		ExecutedPrice: 2650.5,
		StopLoss:      req.StopLoss,
		TakeProfit:    req.TakeProfit,
	}, nil
}
func (s *stubMobileBroker) ListPositions(_ context.Context) ([]broker.PositionState, error) {
	return nil, nil
}
func (s *stubMobileBroker) ClosedSince(_ context.Context, _ int64) ([]broker.ClosedPosition, error) {
	return nil, nil
}

func TestMobileCoreLifecycleAndIdentity(t *testing.T) {
	t.Cleanup(Stop)

	var seenClientType atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/connector/heartbeat":
			seenClientType.Store(r.Header.Get("X-Client-Type"))
			_ = json.NewEncoder(w).Encode(map[string]any{
				"success": true,
				"data": dto.ConnectorHeartbeatResponse{
					ServerTime: time.Now().UTC(),
				},
			})
		case "/api/v1/connector/positions/sync":
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	keyHex := strings.Repeat("ab", 32) // 32 byte key

	factory := func(_ store.AccountConfig, _ func(string, string)) (broker.Client, broker.Credentials, error) {
		return &stubMobileBroker{}, broker.Credentials{}, nil
	}

	if err := startInternal(dir, srv.URL, "Pixel-9-Ryan", keyHex, factory); err != nil {
		t.Fatalf("startInternal gagal: %v", err)
	}
	if !IsRunning() {
		t.Fatalf("harus dalam kondisi running")
	}

	// Tambah 1 akun Match-Trader via JSON bridge
	savedJSON, err := UpsertAccountJSON(`{
		"label": "FTMO Mobile",
		"broker_type": "matchtrader",
		"connector_token": "tok_mobile_test_1",
		"matchtrader_token": "mt_secret_xyz",
		"enabled": true
	}`)
	if err != nil {
		t.Fatalf("UpsertAccountJSON gagal: %v", err)
	}

	var saved accountSummary
	if err := json.Unmarshal([]byte(savedJSON), &saved); err != nil {
		t.Fatalf("unmarshal hasil upsert: %v", err)
	}
	if saved.ID == "" || saved.BrokerType != "matchtrader" {
		t.Fatalf("hasil upsert tidak valid: %+v", saved)
	}
	if strings.Contains(savedJSON, "mt_secret_xyz") || strings.Contains(savedJSON, "tok_mobile_test_1") {
		t.Fatalf("ringkasan upsert tidak boleh membocorkan token rahasia: %s", savedJSON)
	}

	// Tunggu worker mengirim minimal 1 heartbeat dengan client_type="android"
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		if v, ok := seenClientType.Load().(string); ok && v == model.ConnectorTypeAndroid {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if got, _ := seenClientType.Load().(string); got != model.ConnectorTypeAndroid {
		t.Fatalf("client_type heartbeat seharusnya %q, dapat %q", model.ConnectorTypeAndroid, got)
	}

	// Uji Pause / Resume & OnNetworkChanged
	SetPaused(true)
	if !IsPaused() {
		t.Fatalf("status paused seharusnya true")
	}
	OnNetworkChanged()

	var st statusPayload
	if err := json.Unmarshal([]byte(StatusJSON()), &st); err != nil {
		t.Fatalf("StatusJSON tidak valid: %v", err)
	}
	if !st.Running || !st.Paused || len(st.Accounts) != 1 {
		t.Fatalf("status tidak sesuai: %+v", st)
	}

	// Hapus akun lalu matikan engine secara bersih
	if err := DeleteAccount(saved.ID); err != nil {
		t.Fatalf("DeleteAccount gagal: %v", err)
	}
	Stop()
	if IsRunning() {
		t.Fatalf("setelah Stop() IsRunning() harus false")
	}
}
