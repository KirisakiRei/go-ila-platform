package engine

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/desktopconnector/store"
	"ila/backend/internal/dto"
)

type delayedPingBroker struct {
	fakeDesktopBroker
	accountDelay   time.Duration
	positionsDelay time.Duration
}

func (b *delayedPingBroker) Account(ctx context.Context) (broker.AccountSnapshot, error) {
	if b.accountDelay > 0 {
		time.Sleep(b.accountDelay)
	}
	return b.fakeDesktopBroker.Account(ctx)
}

func (b *delayedPingBroker) ListPositions(ctx context.Context) ([]broker.PositionState, error) {
	if b.positionsDelay > 0 {
		time.Sleep(b.positionsDelay)
	}
	return b.fakeDesktopBroker.ListPositions(ctx)
}

func TestSendHeartbeatMeasuresBrokerPingNotServerRTT(t *testing.T) {
	var sentLatency int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Simulasikan server RTT lambat (120ms) untuk memastikan tidak ikut terekam ke latency_ms.
		time.Sleep(120 * time.Millisecond)
		var req dto.ConnectorHeartbeatRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		sentLatency = req.LatencyMS
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"success": true,
			"data":    dto.ConnectorHeartbeatResponse{ServerTime: time.Now()},
		})
	}))
	defer srv.Close()

	// Untuk cTrader: Account() sengaja dibuat 80ms sedangkan ListPositions() 15ms.
	// Ping yang dilaporkan harus berasal dari ListPositions (~15ms), bukan Account (~80ms) atau server (~120ms).
	fb := &delayedPingBroker{
		fakeDesktopBroker: fakeDesktopBroker{connected: true},
		accountDelay:      80 * time.Millisecond,
		positionsDelay:    15 * time.Millisecond,
	}

	w := &accountWorker{
		acc: store.AccountConfig{
			ID:         "acc-ct",
			Label:      "cTrader Test",
			BrokerType: "ctrader",
			Enabled:    true,
		},
		api:          newAPIClient(srv.URL, "tok", "dev-1", "PC", "desktop"),
		brokerClient: fb,
		tracked:      make(map[string]*trackedPosition),
		logs:         NewRingLog(""),
	}

	w.sendHeartbeat(context.Background())

	if sentLatency < 10 || sentLatency >= 70 {
		t.Fatalf("sentLatency = %dms, ingin sekitar 15ms (ListPositions 1-RTT, bukan Account 80ms atau Server 120ms)", sentLatency)
	}
	if w.status.LatencyMS != sentLatency {
		t.Fatalf("status.LatencyMS = %dms, ingin %dms (tidak boleh ditimpa HTTP server RTT)", w.status.LatencyMS, sentLatency)
	}
}
