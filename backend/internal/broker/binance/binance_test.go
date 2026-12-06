package binance

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/broker"
)

func sampleExchangeInfoJSON() string {
	return `{
		"symbols": [
			{
				"symbol": "BTCUSDT",
				"status": "TRADING",
				"contractType": "PERPETUAL",
				"quoteAsset": "USDT",
				"filters": [
					{"filterType": "PRICE_FILTER", "tickSize": "0.10"},
					{"filterType": "LOT_SIZE", "minQty": "0.001", "maxQty": "1000", "stepSize": "0.001"},
					{"filterType": "MIN_NOTIONAL", "notional": "100"}
				]
			},
			{
				"symbol": "DOGEUSDT",
				"status": "TRADING",
				"contractType": "PERPETUAL",
				"quoteAsset": "USDT",
				"filters": [
					{"filterType": "PRICE_FILTER", "tickSize": "0.00001"},
					{"filterType": "LOT_SIZE", "minQty": "1", "maxQty": "1000000", "stepSize": "1"},
					{"filterType": "MIN_NOTIONAL", "notional": "5"}
				]
			}
		]
	}`
}

func TestAuditAPIKeySecurityRules(t *testing.T) {
	cases := []struct {
		name         string
		restrictions map[string]any
		dualSide     bool
		wantErr      bool
		errContains  string
	}{
		{
			name: "valid futures + ipRestrict + one-way",
			restrictions: map[string]any{
				"ipRestrict":               true,
				"enableWithdrawals":        false,
				"enableInternalTransfer":   false,
				"permitsUniversalTransfer": false,
				"enableFutures":            true,
				"enableReading":            true,
			},
		},
		{
			name: "tolak withdraw aktif",
			restrictions: map[string]any{
				"ipRestrict":        true,
				"enableWithdrawals": true,
				"enableFutures":     true,
			},
			wantErr:     true,
			errContains: "Withdrawals",
		},
		{
			name: "tolak universal transfer aktif",
			restrictions: map[string]any{
				"ipRestrict":               true,
				"permitsUniversalTransfer": true,
				"enableFutures":            true,
			},
			wantErr:     true,
			errContains: "Transfer",
		},
		{
			name: "tolak internal transfer aktif",
			restrictions: map[string]any{
				"ipRestrict":             true,
				"enableInternalTransfer": true,
				"enableFutures":          true,
			},
			wantErr:     true,
			errContains: "Transfer",
		},
		{
			name: "tolak futures tidak aktif",
			restrictions: map[string]any{
				"ipRestrict":    true,
				"enableFutures": false,
			},
			wantErr:     true,
			errContains: "Enable Futures",
		},
		{
			name: "tolak tanpa ip whitelist",
			restrictions: map[string]any{
				"ipRestrict":    false,
				"enableFutures": true,
			},
			wantErr:     true,
			errContains: "IP Whitelist",
		},
		{
			name: "tolak hedge mode",
			restrictions: map[string]any{
				"ipRestrict":    true,
				"enableFutures": true,
			},
			dualSide:    true,
			wantErr:     true,
			errContains: "One-Way Mode",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/fapi/v1/time":
					_ = json.NewEncoder(w).Encode(map[string]any{"serverTime": time.Now().UnixMilli()})
				case "/sapi/v1/account/apiRestrictions":
					if r.Header.Get("X-MBX-APIKEY") != "key-1" {
						w.WriteHeader(http.StatusUnauthorized)
						return
					}
					_ = json.NewEncoder(w).Encode(tc.restrictions)
				case "/fapi/v2/account":
					_ = json.NewEncoder(w).Encode(map[string]any{
						"totalWalletBalance": "1250.50",
						"totalMarginBalance": "1260.00",
						"availableBalance":   "1100.25",
					})
				case "/fapi/v1/positionSide/dual":
					_ = json.NewEncoder(w).Encode(map[string]any{"dualSidePosition": tc.dualSide})
				default:
					http.NotFound(w, r)
				}
			}))
			defer srv.Close()

			res, err := AuditAPIKey(context.Background(), "key-1", "secret-1", AuditOptions{
				FAPIBaseURL: srv.URL,
				SpotBaseURL: srv.URL,
				HTTPClient:  srv.Client(),
			})
			if tc.wantErr {
				if err == nil {
					t.Fatalf("diharapkan error mengandung %q, dapat nil", tc.errContains)
				}
				if !errors.Is(err, ErrUnsafePermissions) {
					t.Fatalf("error = %v, ingin ErrUnsafePermissions", err)
				}
				if !strings.Contains(err.Error(), tc.errContains) {
					t.Fatalf("error = %q, ingin mengandung %q", err.Error(), tc.errContains)
				}
				return
			}
			if err != nil {
				t.Fatalf("AuditAPIKey gagal tak terduga: %v", err)
			}
			if res.WalletBalance != 1250.50 || res.AvailableBalance != 1100.25 {
				t.Fatalf("saldo tidak sesuai: %+v", res)
			}
		})
	}
}

func TestClientSharedExchangeInfoCacheAndLifecycle(t *testing.T) {
	ClearSharedExchangeInfoCache()

	var (
		mu                 sync.Mutex
		exchangeHits       atomic.Int32
		nextOrderID        int64 = 5000
		positionAmt              = 0.0
		openOrders               = make(map[int64]binanceOrder)
		usedClientOrderIDs       = make(map[string]bool)
		orderEvents        []string
		failSLCondition    bool
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v1/time":
			_ = json.NewEncoder(w).Encode(map[string]any{"serverTime": time.Now().UnixMilli()})
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v1/exchangeInfo":
			exchangeHits.Add(1)
			_, _ = w.Write([]byte(sampleExchangeInfoJSON()))
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v1/leverageBracket":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"symbol": "BTCUSDT", "brackets": []map[string]any{{"initialLeverage": 125}}},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v2/account":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"totalWalletBalance": "2000.00",
				"totalMarginBalance": "2050.00",
				"availableBalance":   "1800.00",
			})
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v1/positionSide/dual":
			_ = json.NewEncoder(w).Encode(map[string]any{"dualSidePosition": false})
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v1/ticker/bookTicker":
			_ = json.NewEncoder(w).Encode(map[string]any{"bidPrice": "99999.5", "askPrice": "100000.5", "time": time.Now().UnixMilli()})
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v1/ticker/price":
			_ = json.NewEncoder(w).Encode(map[string]any{"price": "100000.0"})
		case r.Method == http.MethodPost && r.URL.Path == "/fapi/v1/marginType":
			// Simulasikan -4046 (sudah ISOLATED): harus diabaikan dengan bersih.
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]any{"code": -4046, "msg": "No need to change margin type."})
		case r.Method == http.MethodPost && r.URL.Path == "/fapi/v1/leverage":
			mu.Lock()
			orderEvents = append(orderEvents, "LEVERAGE:"+q.Get("leverage"))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"leverage": 5})
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v2/positionRisk":
			mu.Lock()
			amt := positionAmt
			mu.Unlock()
			if amt == 0 {
				_ = json.NewEncoder(w).Encode([]any{})
				return
			}
			_ = json.NewEncoder(w).Encode([]map[string]any{{
				"symbol":           "BTCUSDT",
				"positionAmt":      strconv.FormatFloat(amt, 'f', 3, 64),
				"entryPrice":       "100000.0",
				"markPrice":        "100800.0",
				"unRealizedProfit": "8.0",
			}})
		case r.Method == http.MethodGet && r.URL.Path == "/fapi/v1/openOrders":
			mu.Lock()
			list := make([]binanceOrder, 0, len(openOrders))
			for _, o := range openOrders {
				list = append(list, o)
			}
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(list)
		case r.Method == http.MethodPost && r.URL.Path == "/fapi/v1/order":
			mu.Lock()
			defer mu.Unlock()
			ordType := q.Get("type")
			cid := q.Get("newClientOrderId")
			if len(cid) > 36 {
				w.WriteHeader(http.StatusBadRequest)
				_ = json.NewEncoder(w).Encode(map[string]any{"code": -1100, "msg": "clientOrderId too long"})
				return
			}
			// Simulasikan penolakan Binance -4116 bila newClientOrderId dipakai ulang.
			if cid != "" && usedClientOrderIDs[cid] {
				w.WriteHeader(http.StatusBadRequest)
				_ = json.NewEncoder(w).Encode(map[string]any{"code": -4116, "msg": "ClientOrderId is duplicated."})
				return
			}
			if cid != "" {
				usedClientOrderIDs[cid] = true
			}
			if ordType == "STOP_MARKET" && failSLCondition {
				w.WriteHeader(http.StatusBadRequest)
				_ = json.NewEncoder(w).Encode(map[string]any{"code": -2021, "msg": "Order would immediately trigger"})
				return
			}
			// Tolak -4130 bila mencoba create closePosition STOP_MARKET kedua tanpa cancel dulu.
			if ordType == "STOP_MARKET" {
				for _, existing := range openOrders {
					if existing.Type == "STOP_MARKET" && existing.ClosePosition {
						w.WriteHeader(http.StatusBadRequest)
						_ = json.NewEncoder(w).Encode(map[string]any{"code": -4130, "msg": "An open stop or take profit order with closePosition exists"})
						return
					}
				}
			}
			nextOrderID++
			oid := nextOrderID
			orderEvents = append(orderEvents, "POST:"+ordType+":"+cid+":"+q.Get("stopPrice"))
			switch ordType {
			case "MARKET":
				qty, _ := strconv.ParseFloat(q.Get("quantity"), 64)
				if q.Get("reduceOnly") == "true" {
					if positionAmt > 0 {
						positionAmt = math.Max(0, positionAmt-qty)
					} else {
						positionAmt = math.Min(0, positionAmt+qty)
					}
				} else if q.Get("side") == "BUY" {
					positionAmt += qty
				} else {
					positionAmt -= qty
				}
				_ = json.NewEncoder(w).Encode(binanceOrder{
					OrderID:       oid,
					ClientOrderID: cid,
					Symbol:        q.Get("symbol"),
					Side:          q.Get("side"),
					Type:          "MARKET",
					Status:        "FILLED",
					AvgPrice:      "100000.0",
					ExecutedQty:   q.Get("quantity"),
				})
			default:
				ord := binanceOrder{
					OrderID:       oid,
					ClientOrderID: cid,
					Symbol:        q.Get("symbol"),
					Side:          q.Get("side"),
					Type:          ordType,
					Status:        "NEW",
					StopPrice:     q.Get("stopPrice"),
					ClosePosition: q.Get("closePosition") == "true",
				}
				openOrders[oid] = ord
				_ = json.NewEncoder(w).Encode(ord)
			}
		case r.Method == http.MethodDelete && r.URL.Path == "/fapi/v1/order":
			mu.Lock()
			oid, _ := strconv.ParseInt(q.Get("orderId"), 10, 64)
			delete(openOrders, oid)
			orderEvents = append(orderEvents, "DELETE:"+strconv.FormatInt(oid, 10))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"orderId": oid, "status": "CANCELED"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ctx := context.Background()
	c1 := New("acct-1", WithBaseURLs(srv.URL, srv.URL), WithHTTPClient(srv.Client()))
	if err := c1.Connect(ctx, broker.Credentials{Token: "k1", Password: "s1"}); err != nil {
		t.Fatalf("Connect c1: %v", err)
	}
	c2 := New("acct-2", WithBaseURLs(srv.URL, srv.URL), WithHTTPClient(srv.Client()))
	if err := c2.Connect(ctx, broker.Credentials{Token: "k2", Password: "s2"}); err != nil {
		t.Fatalf("Connect c2: %v", err)
	}

	// Shared package cache: 2 akun berbeda hanya memanggil /fapi/v1/exchangeInfo 1 kali.
	spec1, err := c1.Symbol(ctx, "BTCUSD")
	if err != nil {
		t.Fatalf("Symbol c1: %v", err)
	}
	spec2, err := c2.Symbol(ctx, "BTC/USDT")
	if err != nil {
		t.Fatalf("Symbol c2: %v", err)
	}
	if exchangeHits.Load() != 1 {
		t.Fatalf("exchangeInfo hits = %d, ingin 1 (shared singleton cache)", exchangeHits.Load())
	}
	if spec1.TickSize != 0.1 || spec1.LotStep != 0.001 || spec1.MinNotional != 100 || spec1.MaxLeverage != 125 || spec2.Symbol != "BTCUSDT" {
		t.Fatalf("spec tidak sesuai: %+v / %+v", spec1, spec2)
	}

	// OpenPosition: SL/TP dibulatkan ke TickSize 0.1, marginType -4046 diabaikan, leverage dikirim.
	openRes, err := c1.OpenPosition(ctx, broker.OpenRequest{
		Symbol:     "BTCUSD",
		Side:       "BUY",
		Lots:       0.01,
		StopLoss:   99499.94,
		TakeProfit: 101500.06,
		ClientID:   "exec:550e8400-e29b-41d4-a716-446655440000:acct-1",
		Leverage:   5,
		MarginMode: "isolated",
	})
	if err != nil {
		t.Fatalf("OpenPosition: %v", err)
	}
	if openRes.Ticket != "BTCUSDT:5001" {
		t.Fatalf("Ticket = %q, ingin BTCUSDT:5001", openRes.Ticket)
	}
	if openRes.StopLoss != 99499.9 || openRes.TakeProfit != 101500.1 {
		t.Fatalf("pembulatan TickSize gagal: SL=%v TP=%v", openRes.StopLoss, openRes.TakeProfit)
	}

	// Guard posisi aktif: OpenPosition kedua pada simbol sama wajib ditolak ErrExistingPosition.
	_, err = c1.OpenPosition(ctx, broker.OpenRequest{
		Symbol: "BTCUSD", Side: "BUY", Lots: 0.01, StopLoss: 99000, TakeProfit: 102000,
	})
	if !errors.Is(err, broker.ErrExistingPosition) {
		t.Fatalf("OpenPosition saat posisi aktif = %v, ingin ErrExistingPosition", err)
	}

	// Simulasi restart runner: instance Client BARU tanpa memori tickets harus tetap merekonstruksi Ticket "BTCUSDT:5001".
	cRestarted := New("acct-1", WithBaseURLs(srv.URL, srv.URL), WithHTTPClient(srv.Client()))
	if err := cRestarted.Connect(ctx, broker.Credentials{Token: "k1", Password: "s1"}); err != nil {
		t.Fatalf("Connect cRestarted: %v", err)
	}
	livePos, err := cRestarted.ListPositions(ctx)
	if err != nil || len(livePos) != 1 {
		t.Fatalf("ListPositions setelah restart = (%d, %v), ingin 1", len(livePos), err)
	}
	if livePos[0].Ticket != "BTCUSDT:5001" || livePos[0].StopLoss != 99499.9 || livePos[0].TakeProfit != 101500.1 {
		t.Fatalf("rekonstruksi Ticket/SL/TP gagal: %+v", livePos[0])
	}

	// ModifyPositionSLTP (Break-Even): wajib DELETE lama dulu baru POST baru (server akan menolak -4130 bila salah urutan).
	newSL := 100000.04
	if err := cRestarted.ModifyPositionSLTP(ctx, broker.ModifySLTPRequest{
		Ticket:   "BTCUSDT:5001",
		Symbol:   "BTCUSD",
		StopLoss: &newSL,
	}); err != nil {
		t.Fatalf("ModifyPositionSLTP: %v", err)
	}
	liveAfterBE, _ := cRestarted.ListPositions(ctx)
	if len(liveAfterBE) != 1 || liveAfterBE[0].StopLoss != 100000.0 || liveAfterBE[0].Ticket != "BTCUSDT:5001" {
		t.Fatalf("SL setelah BE tidak sesuai: %+v", liveAfterBE)
	}

	// Partial close 50% (0.005 dari 0.01): SL & TP harus tetap hidup melindungi sisa 0.005.
	partRes, err := cRestarted.ClosePositionPartial(ctx, broker.PartialCloseRequest{
		Ticket:         "BTCUSDT:5001",
		Symbol:         "BTCUSD",
		Lots:           0.005,
		IdempotencyKey: "part:5001:50",
	})
	if err != nil || partRes.FullClosed || math.Abs(partRes.ClosedLots-0.005) > 1e-9 {
		t.Fatalf("Partial close 50%% = (%+v, %v)", partRes, err)
	}
	mu.Lock()
	remainingOrdersAfterPartial := len(openOrders)
	mu.Unlock()
	if remainingOrdersAfterPartial != 2 {
		t.Fatalf("open conditional orders setelah partial 50%% = %d, ingin 2", remainingOrdersAfterPartial)
	}

	// Full close (Lots <= 0): wajib membersihkan semua orphan conditional orders (ila_sl_* & ila_tp_*).
	fullRes, err := cRestarted.ClosePositionPartial(ctx, broker.PartialCloseRequest{
		Ticket: "BTCUSDT:5001",
		Symbol: "BTCUSD",
		Lots:   0,
	})
	if err != nil || !fullRes.FullClosed {
		t.Fatalf("Full close = (%+v, %v)", fullRes, err)
	}
	mu.Lock()
	remainingOrdersAfterFull := len(openOrders)
	mu.Unlock()
	if remainingOrdersAfterFull != 0 {
		t.Fatalf("orphan conditional orders tersisa setelah full close = %d, ingin 0", remainingOrdersAfterFull)
	}

	// Emergency close saat pemasangan SL gagal setelah entry terisi.
	mu.Lock()
	failSLCondition = true
	mu.Unlock()
	_, err = cRestarted.OpenPosition(ctx, broker.OpenRequest{
		Symbol:     "BTCUSD",
		Side:       "BUY",
		Lots:       0.01,
		StopLoss:   99000,
		TakeProfit: 102000,
		ClientID:   "exec:emergency:1",
	})
	if err == nil || !strings.Contains(err.Error(), "ditutup darurat") {
		t.Fatalf("OpenPosition saat SL gagal = %v, ingin ditutup darurat", err)
	}
	mu.Lock()
	amtAfterEmergency := positionAmt
	mu.Unlock()
	if amtAfterEmergency != 0 {
		t.Fatalf("posisi tidak ditutup darurat setelah SL gagal: amt=%v", amtAfterEmergency)
	}
}

func TestClosedSinceNetPnLAndReason(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/fapi/v1/time":
			_ = json.NewEncoder(w).Encode(map[string]any{"serverTime": time.Now().UnixMilli()})
		case "/fapi/v2/account":
			_ = json.NewEncoder(w).Encode(map[string]any{"totalWalletBalance": "1000", "totalMarginBalance": "1000", "availableBalance": "1000"})
		case "/fapi/v1/positionSide/dual":
			_ = json.NewEncoder(w).Encode(map[string]any{"dualSidePosition": false})
		case "/fapi/v1/income":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"symbol": "BTCUSDT", "income": "15.00", "time": 1700000500000},
			})
		case "/fapi/v1/allOrders":
			_ = json.NewEncoder(w).Encode([]binanceOrder{
				{OrderID: 7001, ClientOrderID: "ila123456", Symbol: "BTCUSDT", Type: "MARKET", Status: "FILLED"},
				{OrderID: 7002, ClientOrderID: "ila_tp_7001", Symbol: "BTCUSDT", Type: "TAKE_PROFIT_MARKET", Status: "FILLED", AvgPrice: "101500.0"},
			})
		case "/fapi/v1/userTrades":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"orderId": 7001, "price": "100000.0", "qty": "0.01", "realizedPnl": "0", "commission": "0.50", "time": 1700000100000},
				{"orderId": 7002, "price": "101500.0", "qty": "0.01", "realizedPnl": "15.00", "commission": "0.50", "time": 1700000500000},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ctx := context.Background()
	c := New("acct-1", WithBaseURLs(srv.URL, srv.URL), WithHTTPClient(srv.Client()))
	if err := c.Connect(ctx, broker.Credentials{Token: "k1", Password: "s1"}); err != nil {
		t.Fatalf("Connect: %v", err)
	}

	closed, err := c.ClosedSince(ctx, 1700000000)
	if err != nil {
		t.Fatalf("ClosedSince: %v", err)
	}
	if len(closed) != 1 {
		t.Fatalf("closed = %d, ingin 1", len(closed))
	}
	got := closed[0]
	if got.Ticket != "BTCUSDT:7001" {
		t.Fatalf("Ticket = %q, ingin BTCUSDT:7001", got.Ticket)
	}
	if got.Reason != broker.CloseReasonTP {
		t.Fatalf("Reason = %q, ingin TP", got.Reason)
	}
	// Net PnL = 15.00 - 0.50 (close fee) - 0.50 (entry fee) = 14.00.
	if math.Abs(got.Profit-14.0) > 1e-9 {
		t.Fatalf("Net Profit = %v, ingin 14.00", got.Profit)
	}
	if got.ExitPrice != 101500.0 {
		t.Fatalf("ExitPrice = %v, ingin 101500.0", got.ExitPrice)
	}
}
