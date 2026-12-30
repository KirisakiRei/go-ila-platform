package market

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestTVPoolMultiplexes20ConcurrentFetchesOverMax2Sockets(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	var dialCount atomic.Int32
	var deleteSessionCount atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		dialCount.Add(1)

		var writeMu sync.Mutex
		sendJSON := func(m string, p []any) {
			writeMu.Lock()
			defer writeMu.Unlock()
			_ = conn.WriteMessage(websocket.TextMessage, []byte(formatMsg(m, p)))
		}

		// Map csID -> resolved symbol price tag agar membuktikan tidak ada cross-talk.
		var symMu sync.Mutex
		sessionPrice := make(map[string]float64)

		for {
			_, msg, err := conn.ReadMessage()
			if err != nil {
				return
			}
			for _, part := range tvMsgRegex.Split(string(msg), -1) {
				part = strings.TrimSpace(part)
				if part == "" || strings.HasPrefix(part, "~h~") {
					continue
				}
				var raw map[string]any
				if err := json.Unmarshal([]byte(part), &raw); err != nil {
					continue
				}
				method, _ := raw["m"].(string)
				params, _ := raw["p"].([]any)
				switch method {
				case "resolve_symbol":
					if len(params) >= 3 {
						csID, _ := params[0].(string)
						spec, _ := params[2].(string)
						price := 100.0
						for i := 0; i < 20; i++ {
							if strings.Contains(spec, fmt.Sprintf("PAIR%02d", i)) {
								price = float64(1000 + i)
								break
							}
						}
						symMu.Lock()
						sessionPrice[csID] = price
						symMu.Unlock()
					}
				case "create_series":
					if len(params) >= 1 {
						csID, _ := params[0].(string)
						symMu.Lock()
						price := sessionPrice[csID]
						symMu.Unlock()
						go func(id string, px float64) {
							time.Sleep(15 * time.Millisecond)
							sendJSON("timescale_update", []any{
								id,
								map[string]any{
									"sds_1": map[string]any{
										"s": []any{
											map[string]any{"v": []any{float64(1700000000), px, px + 1, px - 1, px, 10.0}},
											map[string]any{"v": []any{float64(1700000060), px, px + 2, px - 1, px + 0.5, 12.0}},
										},
									},
								},
							})
						}(csID, price)
					}
				case "chart_delete_session":
					deleteSessionCount.Add(1)
				}
			}
		}
	}))
	defer srv.Close()

	p := NewTradingViewProvider()
	p.wsURL = "ws" + strings.TrimPrefix(srv.URL, "http")
	p.multiplexEnabled = true
	p.poolMaxConns = 2
	p.poolMaxSessions = 12
	defer p.Close()

	const total = 20
	var wg sync.WaitGroup
	errs := make(chan error, total)

	for i := 0; i < total; i++ {
		idx := i
		wg.Add(1)
		go func() {
			defer wg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			sym := fmt.Sprintf("PAIR%02d", idx)
			candles, err := p.FetchCandles(ctx, sym, "FOREXCOM", "M1", 2)
			if err != nil {
				errs <- fmt.Errorf("%s: %w", sym, err)
				return
			}
			wantOpen := float64(1000 + idx)
			if len(candles) != 2 || candles[0].Open != wantOpen {
				errs <- fmt.Errorf("%s: got open=%.1f len=%d, want open=%.1f len=2 (possible cross-talk)", sym, candles[0].Open, len(candles), wantOpen)
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}

	if got := dialCount.Load(); got > 2 {
		t.Fatalf("dialCount = %d, ingin <= 2 socket untuk %d fetch konkuren", got, total)
	}
	// Tunggu sebentar agar pesan chart_delete_session terbaca server.
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) && deleteSessionCount.Load() < total {
		time.Sleep(10 * time.Millisecond)
	}
	if got := deleteSessionCount.Load(); got < total {
		t.Fatalf("chart_delete_session = %d, ingin %d", got, total)
	}
}

func TestTVPoolHeartbeatEchoAndReconnectAfterDrop(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	var heartbeatEchoed atomic.Bool
	var connNum atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		n := connNum.Add(1)

		// Kirim heartbeat ping pada koneksi pertama.
		if n == 1 {
			_ = conn.WriteMessage(websocket.TextMessage, []byte("~m~5~m~~h~42"))
		}

		sentBars := false
		for {
			_, msg, err := conn.ReadMessage()
			if err != nil {
				return
			}
			text := string(msg)
			if strings.Contains(text, "~h~42") {
				heartbeatEchoed.Store(true)
				if n == 1 && sentBars {
					return
				}
			}
			for _, part := range tvMsgRegex.Split(text, -1) {
				part = strings.TrimSpace(part)
				if part == "" || strings.HasPrefix(part, "~h~") {
					continue
				}
				var raw map[string]any
				if err := json.Unmarshal([]byte(part), &raw); err != nil {
					continue
				}
				if method, _ := raw["m"].(string); method == "create_series" {
					params, _ := raw["p"].([]any)
					csID, _ := params[0].(string)
					_ = conn.WriteMessage(websocket.TextMessage, []byte(formatMsg("timescale_update", []any{
						csID,
						map[string]any{
							"sds_1": map[string]any{
								"s": []any{
									map[string]any{"v": []any{float64(1700000000), 2500.0, 2505.0, 2495.0, 2502.0, 1.0}},
								},
							},
						},
					})))
					sentBars = true
					if n == 1 && heartbeatEchoed.Load() {
						return
					}
				}
			}
		}
	}))
	defer srv.Close()

	p := NewTradingViewProvider()
	p.wsURL = "ws" + strings.TrimPrefix(srv.URL, "http")
	p.multiplexEnabled = true
	p.poolMaxConns = 1
	p.poolMaxSessions = 4
	defer p.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if _, err := p.FetchCandles(ctx, "XAUUSD", "FOREXCOM", "M1", 1); err != nil {
		t.Fatalf("FetchCandles 1: %v", err)
	}
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) && !heartbeatEchoed.Load() {
		time.Sleep(10 * time.Millisecond)
	}
	if !heartbeatEchoed.Load() {
		t.Fatal("pool tidak membalas ping heartbeat ~h~42")
	}

	// Tunggu koneksi pertama ditutup server lalu fetch kedua harus reconnect otomatis.
	time.Sleep(80 * time.Millisecond)
	candles, err := p.FetchCandles(ctx, "XAUUSD", "FOREXCOM", "M1", 1)
	if err != nil {
		t.Fatalf("FetchCandles 2 setelah drop: %v", err)
	}
	if len(candles) != 1 || candles[0].Close != 2502.0 {
		t.Fatalf("hasil reconnect tidak sesuai: %+v", candles)
	}
	if connNum.Load() < 2 {
		t.Fatalf("connNum = %d, ingin >= 2 setelah reconnect", connNum.Load())
	}
}

func TestTVPoolPreservesPartialDUGuard(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			_, msg, err := conn.ReadMessage()
			if err != nil {
				return
			}
			for _, part := range tvMsgRegex.Split(string(msg), -1) {
				part = strings.TrimSpace(part)
				if part == "" || strings.HasPrefix(part, "~h~") {
					continue
				}
				var raw map[string]any
				if err := json.Unmarshal([]byte(part), &raw); err != nil {
					continue
				}
				if method, _ := raw["m"].(string); method == "create_series" {
					params, _ := raw["p"].([]any)
					csID, _ := params[0].(string)
					// Kirim 1-bar live "du" lebih dulu, lalu seri lengkap "timescale_update".
					_ = conn.WriteMessage(websocket.TextMessage, []byte(formatMsg("du", []any{
						csID,
						map[string]any{"sds_1": map[string]any{"s": []any{
							map[string]any{"v": []any{float64(1700000120), 10.0, 11.0, 9.0, 10.5, 1.0}},
						}}},
					})))
					_ = conn.WriteMessage(websocket.TextMessage, []byte(formatMsg("timescale_update", []any{
						csID,
						map[string]any{"sds_1": map[string]any{"s": []any{
							map[string]any{"v": []any{float64(1700000000), 10.0, 11.0, 9.0, 10.1, 1.0}},
							map[string]any{"v": []any{float64(1700000060), 10.1, 11.2, 9.5, 10.3, 1.0}},
							map[string]any{"v": []any{float64(1700000120), 10.3, 11.5, 9.8, 10.5, 1.0}},
						}}},
					})))
				}
			}
		}
	}))
	defer srv.Close()

	p := NewTradingViewProvider()
	p.wsURL = "ws" + strings.TrimPrefix(srv.URL, "http")
	p.multiplexEnabled = true
	defer p.Close()

	candles, err := p.FetchCandles(context.Background(), "XAUUSD", "FOREXCOM", "M1", 3)
	if err != nil {
		t.Fatalf("FetchCandles: %v", err)
	}
	if len(candles) != 3 {
		t.Fatalf("len(candles) = %d, ingin 3 (guard du 1-bar wajib tetap aktif di mode pool)", len(candles))
	}
}

func TestCompositeProviderRoutesCryptoToBinanceAndFallsBackOnError(t *testing.T) {
	var binanceSpotHits, binanceFuturesHits, tvHits atomic.Int32

	spotSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		binanceSpotHits.Add(1)
		_ = json.NewEncoder(w).Encode([][]any{
			{float64(1700000000000), "60000", "60500", "59900", "60200", "12.5", float64(1700000059999)},
		})
	}))
	defer spotSrv.Close()

	futuresFailSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		binanceFuturesHits.Add(1)
		w.WriteHeader(http.StatusUnavailableForLegalReasons) // simulasi HTTP 451 geo-block
	}))
	defer futuresFailSrv.Close()

	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	tvSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			_, msg, err := conn.ReadMessage()
			if err != nil {
				return
			}
			for _, part := range tvMsgRegex.Split(string(msg), -1) {
				part = strings.TrimSpace(part)
				if part == "" || strings.HasPrefix(part, "~h~") {
					continue
				}
				var raw map[string]any
				if err := json.Unmarshal([]byte(part), &raw); err != nil {
					continue
				}
				if method, _ := raw["m"].(string); method == "create_series" {
					tvHits.Add(1)
					params, _ := raw["p"].([]any)
					csID, _ := params[0].(string)
					_ = conn.WriteMessage(websocket.TextMessage, []byte(formatMsg("timescale_update", []any{
						csID,
						map[string]any{"sds_1": map[string]any{"s": []any{
							map[string]any{"v": []any{float64(1700000000), 2600.0, 2610.0, 2590.0, 2605.0, 5.0}},
						}}},
					})))
				}
			}
		}
	}))
	defer tvSrv.Close()

	tv := NewTradingViewProvider()
	tv.wsURL = "ws" + strings.TrimPrefix(tvSrv.URL, "http")
	tv.multiplexEnabled = true
	defer tv.Close()

	comp := &CompositeProvider{
		tv: tv,
		binanceSpot: &BinanceProvider{
			client:   spotSrv.Client(),
			restURLs: []string{spotSrv.URL},
		},
		binanceFutures: &BinanceProvider{
			client:   futuresFailSrv.Client(),
			restURLs: []string{futuresFailSrv.URL},
		},
		binanceDirect: true,
	}

	ctx := context.Background()

	// 1. BTCUSD (BINANCE Spot) -> langsung ke Binance Spot, tidak menyentuh TV.
	btc, err := comp.FetchCandles(ctx, "BTCUSD", "BINANCE", "M15", 1)
	if err != nil {
		t.Fatalf("FetchCandles BTCUSD: %v", err)
	}
	if len(btc) != 1 || btc[0].Close != 60200 || binanceSpotHits.Load() != 1 || tvHits.Load() != 0 {
		t.Fatalf("routing Binance Spot salah: btc=%+v spotHits=%d tvHits=%d", btc, binanceSpotHits.Load(), tvHits.Load())
	}

	// 2. XAUUSD (FOREXCOM) -> langsung ke TradingView.
	xau, err := comp.FetchCandles(ctx, "XAUUSD", "FOREXCOM", "M15", 1)
	if err != nil {
		t.Fatalf("FetchCandles XAUUSD: %v", err)
	}
	if len(xau) != 1 || xau[0].Close != 2605 || tvHits.Load() != 1 {
		t.Fatalf("routing FOREXCOM salah: xau=%+v tvHits=%d", xau, tvHits.Load())
	}

	// 3. ETHUSDT (BINANCE_FUTURES) saat kena HTTP 451 -> otomatis fallback ke TradingView!
	eth, err := comp.FetchCandles(ctx, "ETHUSDT", "BINANCE_FUTURES", "M15", 1)
	if err != nil {
		t.Fatalf("FetchCandles ETHUSDT fallback: %v", err)
	}
	if len(eth) != 1 || binanceFuturesHits.Load() != 1 || tvHits.Load() != 2 {
		t.Fatalf("fallback HTTP 451 ke TradingView gagal: eth=%+v futHits=%d tvHits=%d", eth, binanceFuturesHits.Load(), tvHits.Load())
	}

	// 4. Request ETHUSDT berikutnya dalam jendela cooldown -> langsung ke TradingView tanpa hit Binance lagi.
	eth2, err := comp.FetchCandles(ctx, "ETHUSDT", "BINANCE_FUTURES", "M15", 1)
	if err != nil {
		t.Fatalf("FetchCandles ETHUSDT cooldown: %v", err)
	}
	if len(eth2) != 1 || binanceFuturesHits.Load() != 1 || tvHits.Load() != 3 {
		t.Fatalf("circuit-breaker cooldown gagal: futHits=%d (ingin 1) tvHits=%d (ingin 3)", binanceFuturesHits.Load(), tvHits.Load())
	}
}

func TestLiveTVPoolSmoke(t *testing.T) {
	if os.Getenv("LIVE_TV_SMOKE") != "1" {
		t.Skip("set LIVE_TV_SMOKE=1 untuk menguji pool langsung ke wss://data.tradingview.com")
	}
	p := NewTradingViewProvider()
	p.multiplexEnabled = true
	p.poolMaxConns = 2
	p.poolMaxSessions = 4
	defer p.Close()

	symbols := []string{"XAUUSD", "EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USTEC"}
	var wg sync.WaitGroup
	errs := make(chan error, len(symbols))
	for _, s := range symbols {
		sym := s
		wg.Add(1)
		go func() {
			defer wg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			bars, err := p.FetchCandles(ctx, sym, "FOREXCOM", "M15", 10)
			if err != nil {
				errs <- fmt.Errorf("%s: %w", sym, err)
				return
			}
			if len(bars) < 5 {
				errs <- fmt.Errorf("%s: hanya dapat %d bar", sym, len(bars))
				return
			}
			t.Logf("LIVE OK %s: %d bars, last close=%.5f", sym, len(bars), bars[len(bars)-1].Close)
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
}
