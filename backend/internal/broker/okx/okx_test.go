package okx

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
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

func verifyOKXSignature(r *http.Request, body []byte, secret, passphrase string) bool {
	if r.Header.Get("OK-ACCESS-PASSPHRASE") != passphrase {
		return false
	}
	ts := r.Header.Get("OK-ACCESS-TIMESTAMP")
	got := r.Header.Get("OK-ACCESS-SIGN")
	reqPath := r.URL.Path
	if r.URL.RawQuery != "" {
		reqPath += "?" + r.URL.RawQuery
	}
	prehash := ts + r.Method + reqPath + string(body)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(prehash))
	want := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(got), []byte(want))
}

func TestAuditAPIKey_SafetyRules(t *testing.T) {
	type cfg struct {
		perm    string
		ip      string
		acctLv  string
		posMode string
	}

	cases := []struct {
		name       string
		passphrase string
		cfg        cfg
		wantErr    bool
		errSubstr  string
	}{
		{
			name:       "lolos dengan trade, IP whitelist, Single-currency margin, net_mode",
			passphrase: "my-okx-passphrase",
			cfg:        cfg{perm: "read_only,trade", ip: "13.237.200.218", acctLv: "2", posMode: "net_mode"},
		},
		{
			name:       "tolak passphrase kosong",
			passphrase: "",
			cfg:        cfg{perm: "read_only,trade", ip: "13.237.200.218", acctLv: "2", posMode: "net_mode"},
			wantErr:    true,
			errSubstr:  "Passphrase",
		},
		{
			name:       "tolak izin withdraw",
			passphrase: "my-okx-passphrase",
			cfg:        cfg{perm: "read_only,trade,withdraw", ip: "13.237.200.218", acctLv: "2", posMode: "net_mode"},
			wantErr:    true,
			errSubstr:  "Withdraw",
		},
		{
			name:       "tolak tanpa izin trade",
			passphrase: "my-okx-passphrase",
			cfg:        cfg{perm: "read_only", ip: "13.237.200.218", acctLv: "2", posMode: "net_mode"},
			wantErr:    true,
			errSubstr:  "Trade",
		},
		{
			name:       "tolak IP kosong",
			passphrase: "my-okx-passphrase",
			cfg:        cfg{perm: "read_only,trade", ip: "", acctLv: "2", posMode: "net_mode"},
			wantErr:    true,
			errSubstr:  "IP Whitelist",
		},
		{
			name:       "tolak akun Spot-only (acctLv 1)",
			passphrase: "my-okx-passphrase",
			cfg:        cfg{perm: "read_only,trade", ip: "13.237.200.218", acctLv: "1", posMode: "net_mode"},
			wantErr:    true,
			errSubstr:  "Simple",
		},
		{
			name:       "tolak Hedge Mode (long_short_mode)",
			passphrase: "my-okx-passphrase",
			cfg:        cfg{perm: "read_only,trade", ip: "13.237.200.218", acctLv: "2", posMode: "long_short_mode"},
			wantErr:    true,
			errSubstr:  "Hedge Mode",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			const secret = "test-okx-secret"
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, _ := io.ReadAll(r.Body)
				if !strings.HasPrefix(r.URL.Path, "/api/v5/public/") {
					if !verifyOKXSignature(r, body, secret, tc.passphrase) {
						w.WriteHeader(http.StatusUnauthorized)
						_, _ = w.Write([]byte(`{"code":"50113","msg":"Invalid Sign","data":[]}`))
						return
					}
				}
				switch r.URL.Path {
				case "/api/v5/public/time":
					_, _ = w.Write([]byte(`{"code":"0","msg":"","data":[{"ts":"1700000000000"}]}`))
				case "/api/v5/account/config":
					_ = json.NewEncoder(w).Encode(map[string]any{
						"code": "0",
						"msg":  "",
						"data": []map[string]any{{
							"uid":     "12345",
							"acctLv":  tc.cfg.acctLv,
							"posMode": tc.cfg.posMode,
							"perm":    tc.cfg.perm,
							"ip":      tc.cfg.ip,
						}},
					})
				case "/api/v5/account/balance":
					_, _ = w.Write([]byte(`{"code":"0","msg":"","data":[{"totalEq":"1500","details":[{"ccy":"USDT","cashBal":"1490","eq":"1500","availBal":"1400"}]}]}`))
				default:
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			defer srv.Close()

			res, err := AuditAPIKey(context.Background(), "okx-key", secret, tc.passphrase, AuditOptions{BaseURL: srv.URL})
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
			if res.WalletBalance != 1490 || res.Equity != 1500 || res.AvailableBalance != 1400 {
				t.Fatalf("AuditResult tidak sesuai: %+v", res)
			}
		})
	}
}

func TestClient_SharedCacheAndContractConversion(t *testing.T) {
	ResetInstrumentsCacheForTest()
	var mu sync.Mutex
	hits := 0

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v5/public/instruments" {
			mu.Lock()
			hits++
			mu.Unlock()
			_, _ = w.Write([]byte(`{
				"code": "0",
				"msg": "",
				"data": [
					{
						"instId": "BTC-USDT-SWAP",
						"settleCcy": "USDT",
						"state": "live",
						"ctVal": "0.01",
						"ctMult": "1",
						"tickSz": "0.1",
						"lotSz": "1",
						"minSz": "1",
						"maxMktSz": "1000",
						"lever": "100"
					},
					{
						"instId": "ETH-USDT-SWAP",
						"settleCcy": "USDT",
						"state": "live",
						"ctVal": "0.1",
						"ctMult": "1",
						"tickSz": "0.01",
						"lotSz": "0.01",
						"minSz": "0.01",
						"maxMktSz": "500",
						"lever": "75"
					}
				]
			}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	c1 := New("acc-1", WithBaseURL(srv.URL))
	c2 := New("acc-2", WithBaseURL(srv.URL))

	btc, err := c1.Symbol(context.Background(), "BTCUSD")
	if err != nil {
		t.Fatalf("c1.Symbol(BTCUSD): %v", err)
	}
	eth, err := c2.Symbol(context.Background(), "ETHUSDT")
	if err != nil {
		t.Fatalf("c2.Symbol(ETHUSDT): %v", err)
	}
	if btc.Symbol != "BTC-USDT-SWAP" || btc.MinLot != 0.01 || btc.LotStep != 0.01 || btc.ContractValue != 0.01 || btc.MaxLeverage != 100 {
		t.Fatalf("btc spec salah: %+v", btc)
	}
	if eth.Symbol != "ETH-USDT-SWAP" || eth.MinLot != 0.001 || eth.LotStep != 0.001 || eth.ContractValue != 0.1 || eth.MaxLeverage != 75 {
		t.Fatalf("eth spec salah: %+v", eth)
	}
	if hits != 1 {
		t.Fatalf("instruments dipanggil %d kali, ingin tepat 1 (shared cache)", hits)
	}
}

func TestClient_FullLifecycleContractsRestartAndClosedSince(t *testing.T) {
	ResetInstrumentsCacheForTest()
	const (
		secret     = "okx-lifecycle-secret"
		passphrase = "okx-lifecycle-pass"
	)

	var (
		mu             sync.Mutex
		posContracts   float64 // dalam satuan kontrak OKX (1 kontrak = 0.01 BTC)
		posEntry       float64
		algoID         = "algo-1"
		algoSL         float64
		algoTP         float64
		algoCanceled   bool
		amendHits      int
		driftTriggered bool
		leverSet       string
		mgnModeSet     string
		entryClOrdID   string
		lastOrderSz    string
		orderHistory   []map[string]any
		closedHistory  []map[string]any
		effectiveAlgos []map[string]any
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if !strings.HasPrefix(r.URL.Path, "/api/v5/public/") && !strings.HasPrefix(r.URL.Path, "/api/v5/market/") {
			if !verifyOKXSignature(r, body, secret, passphrase) {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":"50113","msg":"Invalid Sign","data":[]}`))
				return
			}
		}

		mu.Lock()
		defer mu.Unlock()

		switch r.URL.Path {
		case "/api/v5/public/time":
			_, _ = w.Write([]byte(`{"code":"0","msg":"","data":[{"ts":"1700000000000"}]}`))
		case "/api/v5/public/instruments":
			_, _ = w.Write([]byte(`{"code":"0","msg":"","data":[{
				"instId":"BTC-USDT-SWAP","settleCcy":"USDT","state":"live",
				"ctVal":"0.01","ctMult":"1","tickSz":"0.1","lotSz":"1","minSz":"1","maxMktSz":"1000","lever":"100"
			}]}`))
		case "/api/v5/market/ticker":
			_, _ = w.Write([]byte(`{"code":"0","msg":"","data":[{"instId":"BTC-USDT-SWAP","bidPx":"65000.0","askPx":"65001.0","last":"65000.5","ts":"1700000000000"}]}`))
		case "/api/v5/account/config":
			// Uji retry 1x saat 50102 (timestamp expired).
			if !driftTriggered {
				driftTriggered = true
				_, _ = w.Write([]byte(`{"code":"50102","msg":"Timestamp request expired","data":[]}`))
				return
			}
			_, _ = w.Write([]byte(`{"code":"0","msg":"","data":[{"uid":"u1","acctLv":"2","posMode":"net_mode","perm":"read_only,trade","ip":"13.237.200.218"}]}`))
		case "/api/v5/account/balance":
			_, _ = w.Write([]byte(`{"code":"0","msg":"","data":[{"totalEq":"2000","details":[{"ccy":"USDT","cashBal":"2000","eq":"2000","availBal":"1850"}]}]}`))
		case "/api/v5/account/set-leverage":
			var req map[string]any
			_ = json.Unmarshal(body, &req)
			leverSet, _ = req["lever"].(string)
			mgnModeSet, _ = req["mgnMode"].(string)
			_, _ = w.Write([]byte(`{"code":"0","msg":"","data":[{"instId":"BTC-USDT-SWAP","lever":"5","mgnMode":"isolated"}]}`))
		case "/api/v5/account/positions":
			var data []map[string]any
			if posContracts != 0 {
				data = append(data, map[string]any{
					"instId":  "BTC-USDT-SWAP",
					"mgnMode": "isolated",
					"posSide": "net",
					"pos":     strconv.FormatFloat(posContracts, 'f', 0, 64),
					"avgPx":   strconv.FormatFloat(posEntry, 'f', 1, 64),
					"markPx":  "66000.0",
					"upl":     "30.0",
				})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"code": "0", "msg": "", "data": data})
		case "/api/v5/trade/order":
			if r.Method == http.MethodGet {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": "0", "msg": "",
					"data": []map[string]any{{
						"ordId":     "okx-ord-1",
						"avgPx":     "65001.0",
						"accFillSz": strconv.FormatFloat(posContracts, 'f', 0, 64),
					}},
				})
				return
			}
			var req map[string]any
			_ = json.Unmarshal(body, &req)
			lastOrderSz, _ = req["sz"].(string)
			sz, _ := strconv.ParseFloat(lastOrderSz, 64)
			reduceOnly, _ := req["reduceOnly"].(bool)
			if !reduceOnly {
				posContracts = sz
				posEntry = 65001.0
				entryClOrdID, _ = req["clOrdId"].(string)
				if algos, ok := req["attachAlgoOrds"].([]any); ok && len(algos) > 0 {
					a := algos[0].(map[string]any)
					if s, ok := a["slTriggerPx"].(string); ok {
						algoSL, _ = strconv.ParseFloat(s, 64)
					}
					if s, ok := a["tpTriggerPx"].(string); ok {
						algoTP, _ = strconv.ParseFloat(s, 64)
					}
				}
				orderHistory = append(orderHistory, map[string]any{
					"ordId":      "okx-ord-1",
					"clOrdId":    entryClOrdID,
					"instId":     "BTC-USDT-SWAP",
					"side":       "buy",
					"state":      "filled",
					"avgPx":      "65001.0",
					"accFillSz":  lastOrderSz,
					"reduceOnly": "false",
					"cTime":      "1700000100000",
				})
				_ = json.NewEncoder(w).Encode(map[string]any{
					"code": "0", "msg": "",
					"data": []map[string]any{{"ordId": "okx-ord-1", "clOrdId": entryClOrdID, "sCode": "0", "sMsg": ""}},
				})
				return
			}
			posContracts -= sz
			if posContracts < 1e-9 {
				posContracts = 0
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": "0", "msg": "",
				"data": []map[string]any{{"ordId": "okx-close-1", "sCode": "0", "sMsg": ""}},
			})
		case "/api/v5/trade/orders-algo-pending":
			var data []map[string]any
			if r.URL.Query().Get("ordType") == "oco" && !algoCanceled && (algoSL > 0 || algoTP > 0) {
				data = append(data, map[string]any{
					"algoId":      algoID,
					"instId":      "BTC-USDT-SWAP",
					"ordType":     "oco",
					"state":       "live",
					"slTriggerPx": strconv.FormatFloat(algoSL, 'f', 1, 64),
					"tpTriggerPx": strconv.FormatFloat(algoTP, 'f', 1, 64),
				})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"code": "0", "msg": "", "data": data})
		case "/api/v5/trade/amend-algos":
			amendHits++
			var req map[string]any
			_ = json.Unmarshal(body, &req)
			if s, ok := req["newSlTriggerPx"].(string); ok {
				algoSL, _ = strconv.ParseFloat(s, 64)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": "0", "msg": "",
				"data": []map[string]any{{"algoId": algoID, "sCode": "0", "sMsg": ""}},
			})
		case "/api/v5/trade/cancel-algos":
			algoCanceled = true
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": "0", "msg": "",
				"data": []map[string]any{{"algoId": algoID, "sCode": "0", "sMsg": ""}},
			})
		case "/api/v5/trade/orders-history":
			_ = json.NewEncoder(w).Encode(map[string]any{"code": "0", "msg": "", "data": orderHistory})
		case "/api/v5/trade/orders-algo-history":
			var data []map[string]any
			if r.URL.Query().Get("ordType") == "oco" {
				data = effectiveAlgos
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"code": "0", "msg": "", "data": data})
		case "/api/v5/account/positions-history":
			_ = json.NewEncoder(w).Encode(map[string]any{"code": "0", "msg": "", "data": closedHistory})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	ctx := context.Background()
	creds := broker.Credentials{
		Token:    "okx-key",
		Password: secret,
		Extra:    map[string]string{"passphrase": passphrase},
	}

	client := New("acc-okx", WithBaseURL(srv.URL))
	if err := client.Connect(ctx, creds); err != nil {
		t.Fatalf("Connect: %v", err)
	}
	if client.Platform() != model.BrokerTypeOKXFutures {
		t.Fatalf("Platform = %q", client.Platform())
	}

	// Open 0.03 BTC -> harus terkirim sz = "3" kontrak (ctVal = 0.01) dan kembali Lots = 0.03 BTC!
	opened, err := client.OpenPosition(ctx, broker.OpenRequest{
		Symbol:     "BTCUSD",
		Side:       "BUY",
		Lots:       0.03,
		StopLoss:   64000.06,
		TakeProfit: 67000.04,
		ClientID:   "sig-okx-1",
		Leverage:   5,
		MarginMode: model.MarginModeIsolated,
	})
	if err != nil {
		t.Fatalf("OpenPosition: %v", err)
	}
	if lastOrderSz != "3" || leverSet != "5" || mgnModeSet != "isolated" {
		t.Fatalf("param order OKX salah: sz=%q lever=%q mgnMode=%q", lastOrderSz, leverSet, mgnModeSet)
	}
	if opened.Lots != 0.03 || opened.StopLoss != 64000.1 || opened.TakeProfit != 67000.0 {
		t.Fatalf("OpenResult tidak sesuai: %+v", opened)
	}
	if !strings.HasPrefix(opened.Ticket, "BTC-USDT-SWAP:ila") || len(opened.Ticket) > 64 {
		t.Fatalf("format ticket salah: %q", opened.Ticket)
	}

	// Guard posisi aktif -> ErrExistingPosition.
	if _, err := client.OpenPosition(ctx, broker.OpenRequest{
		Symbol: "BTCUSD", Side: "BUY", Lots: 0.01, StopLoss: 64000, TakeProfit: 67000,
	}); !errors.Is(err, broker.ErrExistingPosition) {
		t.Fatalf("buka posisi ganda = %v, ingin ErrExistingPosition", err)
	}

	// Simulasi restart runner -> tiket pulih dari orders-history & Lots terkonversi balik ke koin!
	restarted := New("acc-okx", WithBaseURL(srv.URL))
	if err := restarted.Connect(ctx, creds); err != nil {
		t.Fatalf("Connect pasca restart: %v", err)
	}
	live, err := restarted.ListPositions(ctx)
	if err != nil || len(live) != 1 {
		t.Fatalf("ListPositions pasca restart: len=%d err=%v", len(live), err)
	}
	if live[0].Ticket != opened.Ticket || live[0].Lots != 0.03 || live[0].StopLoss != 64000.1 || live[0].TakeProfit != 67000.0 {
		t.Fatalf("PositionState pasca restart salah: %+v", live[0])
	}

	// Break-Even via ModifyPositionSLTP -> amend-algos.
	bePrice := 65001.04
	if err := restarted.ModifyPositionSLTP(ctx, broker.ModifySLTPRequest{
		Ticket:   opened.Ticket,
		Symbol:   "BTCUSD",
		StopLoss: &bePrice,
	}); err != nil {
		t.Fatalf("ModifyPositionSLTP: %v", err)
	}
	if amendHits != 1 || algoSL != 65001.0 {
		t.Fatalf("amend-algos salah: hits=%d sl=%.2f", amendHits, algoSL)
	}

	// Partial close 0.01 BTC (= 1 kontrak) -> sisa 2 kontrak (0.02 BTC), algo tetap hidup.
	partRes, err := restarted.ClosePositionPartial(ctx, broker.PartialCloseRequest{
		Ticket:         opened.Ticket,
		Symbol:         "BTCUSD",
		Side:           "BUY",
		Lots:           0.01,
		IdempotencyKey: "okx-part-1",
	})
	if err != nil || partRes.FullClosed || partRes.ClosedLots != 0.01 || lastOrderSz != "1" || algoCanceled {
		t.Fatalf("partial close salah: %+v sz=%q canceled=%v err=%v", partRes, lastOrderSz, algoCanceled, err)
	}

	// Full close sisa 0.02 BTC (= 2 kontrak) -> pending algo wajib dibatalkan!
	fullRes, err := restarted.ClosePositionPartial(ctx, broker.PartialCloseRequest{
		Ticket:         opened.Ticket,
		Symbol:         "BTCUSD",
		Side:           "BUY",
		Lots:           0,
		IdempotencyKey: "okx-full-1",
	})
	if err != nil || !fullRes.FullClosed || fullRes.ClosedLots != 0.02 || lastOrderSz != "2" || !algoCanceled {
		t.Fatalf("full close salah: %+v sz=%q canceled=%v err=%v", fullRes, lastOrderSz, algoCanceled, err)
	}

	// Uji ClosedSince dengan effective algo TP -> CloseReasonTP & net realizedPnl.
	mu.Lock()
	closedHistory = append(closedHistory, map[string]any{
		"instId":      "BTC-USDT-SWAP",
		"type":        "2",
		"closeAvgPx":  "67000.0",
		"realizedPnl": "38.45",
		"uTime":       "1700000500000",
	})
	effectiveAlgos = append(effectiveAlgos, map[string]any{
		"algoId":      algoID,
		"instId":      "BTC-USDT-SWAP",
		"ordType":     "oco",
		"state":       "effective",
		"slTriggerPx": "65001.0",
		"tpTriggerPx": "67000.0",
		"triggerTime": "1700000500000",
	})
	mu.Unlock()

	closed, err := restarted.ClosedSince(ctx, 1700000000)
	if err != nil || len(closed) != 1 {
		t.Fatalf("ClosedSince: len=%d err=%v", len(closed), err)
	}
	if closed[0].Ticket != opened.Ticket || closed[0].Reason != broker.CloseReasonTP || closed[0].Profit != 38.45 || closed[0].ExitPrice != 67000 {
		t.Fatalf("ClosedPosition salah: %+v", closed[0])
	}
}
