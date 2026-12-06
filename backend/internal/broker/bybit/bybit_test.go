package bybit

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
)

func verifyBybitSignature(r *http.Request, body []byte, secret string) bool {
	ts := r.Header.Get("X-BAPI-TIMESTAMP")
	key := r.Header.Get("X-BAPI-API-KEY")
	win := r.Header.Get("X-BAPI-RECV-WINDOW")
	got := r.Header.Get("X-BAPI-SIGN")
	var payload string
	if r.Method == http.MethodGet {
		payload = ts + key + win + r.URL.RawQuery
	} else {
		payload = ts + key + win + string(body)
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(payload))
	want := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(got), []byte(want))
}

func TestAuditAPIKey_SafetyRules(t *testing.T) {
	type apiCfg struct {
		readOnly    int
		ips         []string
		permissions map[string][]string
		hedgeMode   bool
	}

	cases := []struct {
		name      string
		cfg       apiCfg
		wantErr   bool
		errSubstr string
	}{
		{
			name: "lolos dengan IP whitelist, ContractTrade Order+Position, One-Way Mode",
			cfg: apiCfg{
				readOnly: 0,
				ips:      []string{"13.237.200.218"},
				permissions: map[string][]string{
					"ContractTrade": {"Order", "Position"},
				},
			},
		},
		{
			name: "lolos dengan DerivativesTrade",
			cfg: apiCfg{
				readOnly: 0,
				ips:      []string{"13.237.200.218"},
				permissions: map[string][]string{
					"Derivatives": {"DerivativesTrade"},
				},
			},
		},
		{
			name: "tolak ReadOnly",
			cfg: apiCfg{
				readOnly:    1,
				ips:         []string{"13.237.200.218"},
				permissions: map[string][]string{"ContractTrade": {"Order", "Position"}},
			},
			wantErr:   true,
			errSubstr: "Read-Only",
		},
		{
			name: "tolak IP wildcard",
			cfg: apiCfg{
				readOnly:    0,
				ips:         []string{"*"},
				permissions: map[string][]string{"ContractTrade": {"Order", "Position"}},
			},
			wantErr:   true,
			errSubstr: "IP Whitelist",
		},
		{
			name: "tolak IP kosong",
			cfg: apiCfg{
				readOnly:    0,
				ips:         nil,
				permissions: map[string][]string{"ContractTrade": {"Order", "Position"}},
			},
			wantErr:   true,
			errSubstr: "IP Whitelist",
		},
		{
			name: "tolak izin Withdraw",
			cfg: apiCfg{
				readOnly: 0,
				ips:      []string{"13.237.200.218"},
				permissions: map[string][]string{
					"ContractTrade": {"Order", "Position"},
					"Wallet":        {"Withdraw"},
				},
			},
			wantErr:   true,
			errSubstr: "Withdraw",
		},
		{
			name: "tolak izin Transfer",
			cfg: apiCfg{
				readOnly: 0,
				ips:      []string{"13.237.200.218"},
				permissions: map[string][]string{
					"ContractTrade": {"Order", "Position"},
					"Wallet":        {"AccountTransfer"},
				},
			},
			wantErr:   true,
			errSubstr: "Transfer",
		},
		{
			name: "tolak tanpa ContractTrade",
			cfg: apiCfg{
				readOnly:    0,
				ips:         []string{"13.237.200.218"},
				permissions: map[string][]string{"Spot": {"SpotTrade"}},
			},
			wantErr:   true,
			errSubstr: "Contract Trade",
		},
		{
			name: "tolak Hedge Mode",
			cfg: apiCfg{
				readOnly:    0,
				ips:         []string{"13.237.200.218"},
				permissions: map[string][]string{"ContractTrade": {"Order", "Position"}},
				hedgeMode:   true,
			},
			wantErr:   true,
			errSubstr: "Hedge Mode",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			const secret = "test-bybit-secret"
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, _ := io.ReadAll(r.Body)
				if r.URL.Path != "/v5/market/time" && !verifyBybitSignature(r, body, secret) {
					w.WriteHeader(http.StatusUnauthorized)
					_, _ = w.Write([]byte(`{"retCode":10004,"retMsg":"invalid sign"}`))
					return
				}
				switch r.URL.Path {
				case "/v5/market/time":
					_, _ = w.Write([]byte(`{"retCode":0,"retMsg":"OK","result":{"timeSecond":"1700000000","timeNano":"1700000000000000000"}}`))
				case "/v5/user/query-api":
					_ = json.NewEncoder(w).Encode(map[string]any{
						"retCode": 0,
						"retMsg":  "OK",
						"result": map[string]any{
							"readOnly":    tc.cfg.readOnly,
							"ips":         tc.cfg.ips,
							"permissions": tc.cfg.permissions,
						},
					})
				case "/v5/account/wallet-balance":
					_, _ = w.Write([]byte(`{"retCode":0,"retMsg":"OK","result":{"list":[{"accountType":"UNIFIED","totalWalletBalance":"1000.0","totalEquity":"1005.0","totalAvailableBalance":"950.0"}]}}`))
				case "/v5/position/list":
					posIdx := 0
					sz := "0"
					if tc.cfg.hedgeMode {
						posIdx = 1
						sz = "0.01"
					}
					_ = json.NewEncoder(w).Encode(map[string]any{
						"retCode": 0,
						"retMsg":  "OK",
						"result": map[string]any{
							"list": []map[string]any{
								{"symbol": "BTCUSDT", "size": sz, "positionIdx": posIdx},
							},
						},
					})
				default:
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			defer srv.Close()

			res, err := AuditAPIKey(context.Background(), "bybit-key", secret, AuditOptions{BaseURL: srv.URL})
			if tc.wantErr {
				if err == nil {
					t.Fatalf("ingin error mengandung %q, dapat nil", tc.errSubstr)
				}
				if !errors.Is(err, ErrUnsafePermissions) {
					t.Fatalf("error = %v, ingin ErrUnsafePermissions", err)
				}
				if tc.errSubstr != "" && !strings.Contains(err.Error(), tc.errSubstr) {
					t.Fatalf("error = %q, tidak mengandung %q", err.Error(), tc.errSubstr)
				}
				return
			}
			if err != nil {
				t.Fatalf("AuditAPIKey gagal tak terduga: %v", err)
			}
			if res.AccountType != "UNIFIED" || res.WalletBalance != 1000 || res.AvailableBalance != 950 {
				t.Fatalf("AuditResult tidak sesuai: %+v", res)
			}
		})
	}
}

func TestClient_SharedInstrumentsCache(t *testing.T) {
	ResetInstrumentsCacheForTest()
	var mu sync.Mutex
	hits := 0

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v5/market/instruments-info" {
			mu.Lock()
			hits++
			mu.Unlock()
			_, _ = w.Write([]byte(`{
				"retCode": 0,
				"retMsg": "OK",
				"result": {
					"list": [{
						"symbol": "BTCUSDT",
						"contractType": "LinearPerpetual",
						"status": "Trading",
						"quoteCoin": "USDT",
						"leverageFilter": {"maxLeverage": "100.00"},
						"priceFilter": {"tickSize": "0.10"},
						"lotSizeFilter": {"maxOrderQty": "100", "maxMktOrderQty": "50", "minOrderQty": "0.001", "qtyStep": "0.001", "minNotionalValue": "5"}
					}],
					"nextPageCursor": ""
				}
			}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	c1 := New("acc-1", WithBaseURL(srv.URL))
	c2 := New("acc-2", WithBaseURL(srv.URL))

	spec1, err := c1.Symbol(context.Background(), "BTCUSD")
	if err != nil {
		t.Fatalf("c1.Symbol: %v", err)
	}
	spec2, err := c2.Symbol(context.Background(), "BTCUSDT")
	if err != nil {
		t.Fatalf("c2.Symbol: %v", err)
	}
	if spec1.Symbol != "BTCUSDT" || spec1.TickSize != 0.1 || spec1.LotStep != 0.001 || spec1.MinNotional != 5 || spec1.MaxLeverage != 100 {
		t.Fatalf("spec1 tidak sesuai: %+v", spec1)
	}
	if spec2.Symbol != "BTCUSDT" {
		t.Fatalf("spec2 tidak sesuai: %+v", spec2)
	}
	if hits != 1 {
		t.Fatalf("instruments-info dipanggil %d kali, ingin tepat 1 (shared cache)", hits)
	}
}

func TestClient_FullLifecycleRestartAndClosedSince(t *testing.T) {
	ResetInstrumentsCacheForTest()
	const secret = "bybit-lifecycle-secret"

	var (
		mu             sync.Mutex
		posSize        float64
		posSide        string
		posEntry       float64
		posSL          float64
		posTP          float64
		entryOrderID   = "ord-entry-1"
		entryLinkID    string
		marginModeSet  string
		leverageSet    string
		tradingStopHit int
		driftTriggered bool
		closedOrders   []map[string]any
		closedPnlRows  []map[string]any
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if !strings.HasPrefix(r.URL.Path, "/v5/market/") {
			if !verifyBybitSignature(r, body, secret) {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"retCode":10004,"retMsg":"invalid sign"}`))
				return
			}
		}

		mu.Lock()
		defer mu.Unlock()

		switch r.URL.Path {
		case "/v5/market/time":
			_, _ = w.Write([]byte(`{"retCode":0,"retMsg":"OK","result":{"timeSecond":"1700000000","timeNano":"1700000000000000000"}}`))
		case "/v5/market/instruments-info":
			_, _ = w.Write([]byte(`{
				"retCode": 0, "retMsg": "OK",
				"result": {"list": [{
					"symbol": "BTCUSDT", "contractType": "LinearPerpetual", "status": "Trading", "quoteCoin": "USDT",
					"leverageFilter": {"maxLeverage": "100"},
					"priceFilter": {"tickSize": "0.10"},
					"lotSizeFilter": {"maxOrderQty": "100", "minOrderQty": "0.001", "qtyStep": "0.001", "minNotionalValue": "5"}
				}]}
			}`))
		case "/v5/market/tickers":
			_, _ = w.Write([]byte(`{"retCode":0,"retMsg":"OK","result":{"list":[{"symbol":"BTCUSDT","bid1Price":"65000.0","ask1Price":"65001.0","lastPrice":"65000.5"}]}}`))
		case "/v5/account/wallet-balance":
			// Uji retry 1x saat 10002 (timestamp drift).
			if !driftTriggered {
				driftTriggered = true
				_, _ = w.Write([]byte(`{"retCode":10002,"retMsg":"invalid timestamp"}`))
				return
			}
			_, _ = w.Write([]byte(`{"retCode":0,"retMsg":"OK","result":{"list":[{"accountType":"UNIFIED","totalWalletBalance":"2000","totalEquity":"2010","totalAvailableBalance":"1800"}]}}`))
		case "/v5/account/set-margin-mode":
			var req map[string]any
			_ = json.Unmarshal(body, &req)
			marginModeSet, _ = req["setMarginMode"].(string)
			_, _ = w.Write([]byte(`{"retCode":0,"retMsg":"OK","result":{}}`))
		case "/v5/position/set-leverage":
			var req map[string]any
			_ = json.Unmarshal(body, &req)
			leverageSet, _ = req["buyLeverage"].(string)
			_, _ = w.Write([]byte(`{"retCode":0,"retMsg":"OK","result":{}}`))
		case "/v5/position/list":
			var list []map[string]any
			if posSize > 0 {
				list = append(list, map[string]any{
					"symbol":        "BTCUSDT",
					"side":          posSide,
					"size":          strconv.FormatFloat(posSize, 'f', 3, 64),
					"avgPrice":      strconv.FormatFloat(posEntry, 'f', 1, 64),
					"markPrice":     "66000.0",
					"stopLoss":      strconv.FormatFloat(posSL, 'f', 1, 64),
					"takeProfit":    strconv.FormatFloat(posTP, 'f', 1, 64),
					"unrealisedPnl": "25.0",
					"positionIdx":   0,
				})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"retCode": 0, "retMsg": "OK", "result": map[string]any{"list": list}})
		case "/v5/order/create":
			var req map[string]any
			_ = json.Unmarshal(body, &req)
			qty, _ := strconv.ParseFloat(req["qty"].(string), 64)
			reduceOnly, _ := req["reduceOnly"].(bool)
			if !reduceOnly {
				posSide = req["side"].(string)
				posSize = qty
				posEntry = 65001.0
				posSL, _ = strconv.ParseFloat(req["stopLoss"].(string), 64)
				posTP, _ = strconv.ParseFloat(req["takeProfit"].(string), 64)
				entryLinkID = req["orderLinkId"].(string)
				closedOrders = append(closedOrders, map[string]any{
					"orderId":     entryOrderID,
					"orderLinkId": entryLinkID,
					"symbol":      "BTCUSDT",
					"side":        posSide,
					"orderType":   "Market",
					"orderStatus": "Filled",
					"avgPrice":    "65001.0",
					"cumExecQty":  strconv.FormatFloat(qty, 'f', 3, 64),
					"reduceOnly":  false,
					"createdTime": "1700000100000",
				})
				_ = json.NewEncoder(w).Encode(map[string]any{
					"retCode": 0, "retMsg": "OK",
					"result": map[string]any{"orderId": entryOrderID, "orderLinkId": entryLinkID},
				})
				return
			}
			// Partial / full close.
			posSize -= qty
			if posSize < 1e-9 {
				posSize = 0
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"retCode": 0, "retMsg": "OK",
				"result": map[string]any{"orderId": "ord-close-1", "orderLinkId": req["orderLinkId"]},
			})
		case "/v5/order/realtime":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"retCode": 0, "retMsg": "OK",
				"result": map[string]any{"list": []map[string]any{{
					"orderId":    entryOrderID,
					"avgPrice":   "65001.0",
					"cumExecQty": strconv.FormatFloat(posSize, 'f', 3, 64),
				}}},
			})
		case "/v5/position/trading-stop":
			tradingStopHit++
			var req map[string]any
			_ = json.Unmarshal(body, &req)
			if slStr, ok := req["stopLoss"].(string); ok {
				posSL, _ = strconv.ParseFloat(slStr, 64)
			}
			_, _ = w.Write([]byte(`{"retCode":0,"retMsg":"OK","result":{}}`))
		case "/v5/order/history":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"retCode": 0, "retMsg": "OK",
				"result": map[string]any{"list": closedOrders},
			})
		case "/v5/position/closed-pnl":
			st, _ := strconv.ParseInt(r.URL.Query().Get("startTime"), 10, 64)
			et, _ := strconv.ParseInt(r.URL.Query().Get("endTime"), 10, 64)
			if st <= 0 || et <= 0 || et-st > 7*24*3600*1000 {
				_, _ = w.Write([]byte(`{"retCode":10001,"retMsg":"startTime and endTime exceed 7 days"}`))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"retCode": 0, "retMsg": "OK",
				"result": map[string]any{"list": closedPnlRows},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	ctx := context.Background()
	client := New("acc-bybit", WithBaseURL(srv.URL))
	if err := client.Connect(ctx, broker.Credentials{Token: "bybit-key", Password: secret}); err != nil {
		t.Fatalf("Connect: %v", err)
	}
	if client.Platform() != model.BrokerTypeBybitFutures {
		t.Fatalf("Platform = %q", client.Platform())
	}

	q, err := client.Quote(ctx, "BTCUSD")
	if err != nil || q.Bid != 65000 || q.Ask != 65001 {
		t.Fatalf("Quote tidak sesuai: %+v err=%v", q, err)
	}

	// Open posisi pertama -> sukses dengan SL/TP native dibulatkan ke TickSize 0.1.
	opened, err := client.OpenPosition(ctx, broker.OpenRequest{
		Symbol:     "BTCUSD",
		Side:       "BUY",
		Lots:       0.0254, // harus dibulatkan ke bawah -> 0.025
		StopLoss:   64000.06,
		TakeProfit: 67000.04,
		ClientID:   "sig-bybit-1",
		Leverage:   5,
		MarginMode: model.MarginModeIsolated,
	})
	if err != nil {
		t.Fatalf("OpenPosition: %v", err)
	}
	if marginModeSet != "ISOLATED_MARGIN" || leverageSet != "5" {
		t.Fatalf("margin/leverage salah: mm=%q lev=%q", marginModeSet, leverageSet)
	}
	if opened.Lots != 0.025 || opened.StopLoss != 64000.1 || opened.TakeProfit != 67000.0 {
		t.Fatalf("hasil open tidak sesuai: %+v", opened)
	}
	if !strings.HasPrefix(opened.Ticket, "BTCUSDT:ila") || len(opened.Ticket) > 64 {
		t.Fatalf("format ticket tidak sesuai: %q", opened.Ticket)
	}

	// Guard posisi aktif: buka posisi kedua pada simbol sama wajib ErrExistingPosition.
	if _, err := client.OpenPosition(ctx, broker.OpenRequest{
		Symbol: "BTCUSD", Side: "BUY", Lots: 0.01, StopLoss: 64000, TakeProfit: 67000,
	}); !errors.Is(err, broker.ErrExistingPosition) {
		t.Fatalf("buka posisi ganda = %v, ingin ErrExistingPosition", err)
	}

	// Simulasi restart runner: buat Client baru dengan cache memori kosong -> tiket tetap sama!
	restarted := New("acc-bybit", WithBaseURL(srv.URL))
	if err := restarted.Connect(ctx, broker.Credentials{Token: "bybit-key", Password: secret}); err != nil {
		t.Fatalf("Connect pasca restart: %v", err)
	}
	live, err := restarted.ListPositions(ctx)
	if err != nil || len(live) != 1 {
		t.Fatalf("ListPositions pasca restart: len=%d err=%v", len(live), err)
	}
	if live[0].Ticket != opened.Ticket {
		t.Fatalf("tiket pasca restart = %q, ingin %q", live[0].Ticket, opened.Ticket)
	}

	// Break-Even via ModifyPositionSLTP (1 panggilan /v5/position/trading-stop).
	bePrice := 65001.04
	if err := restarted.ModifyPositionSLTP(ctx, broker.ModifySLTPRequest{
		Ticket:   opened.Ticket,
		Symbol:   "BTCUSD",
		StopLoss: &bePrice,
	}); err != nil {
		t.Fatalf("ModifyPositionSLTP: %v", err)
	}
	if tradingStopHit != 1 || posSL != 65001.0 {
		t.Fatalf("trading-stop tidak sesuai: hits=%d sl=%.2f", tradingStopHit, posSL)
	}

	// Partial close 0.01 dari 0.025 -> sisa 0.015.
	partRes, err := restarted.ClosePositionPartial(ctx, broker.PartialCloseRequest{
		Ticket:         opened.Ticket,
		Symbol:         "BTCUSD",
		Side:           "BUY",
		Lots:           0.01,
		IdempotencyKey: "part-1",
	})
	if err != nil || partRes.FullClosed || partRes.ClosedLots != 0.01 {
		t.Fatalf("partial close: %+v err=%v", partRes, err)
	}

	// Simulasi posisi sisanya kena TP -> cek ClosedSince.
	mu.Lock()
	posSize = 0
	closedOrders = append(closedOrders, map[string]any{
		"orderId":       "ord-tp-99",
		"symbol":        "BTCUSDT",
		"stopOrderType": "TakeProfit",
		"orderStatus":   "Filled",
		"reduceOnly":    true,
		"createdTime":   "1700000500000",
	})
	closedPnlRows = append(closedPnlRows, map[string]any{
		"symbol":       "BTCUSDT",
		"orderId":      "ord-tp-99",
		"side":         "Sell",
		"qty":          "0.015",
		"avgExitPrice": "67000.0",
		"closedPnl":    "28.75",
		"updatedTime":  "1700000500000",
		"execType":     "Trade",
	})
	mu.Unlock()

	closed, err := restarted.ClosedSince(ctx, 1700000000)
	if err != nil || len(closed) != 1 {
		t.Fatalf("ClosedSince: len=%d err=%v", len(closed), err)
	}
	if closed[0].Ticket != opened.Ticket || closed[0].Reason != broker.CloseReasonTP || closed[0].Profit != 28.75 || closed[0].ExitPrice != 67000 {
		t.Fatalf("ClosedPosition tidak sesuai: %+v", closed[0])
	}
}
