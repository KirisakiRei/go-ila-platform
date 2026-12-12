package matchtrader

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ila/backend/internal/broker"
)

func TestMapSymbol(t *testing.T) {
	cases := map[string]string{
		"USTEC": "US100", "NAS100": "US100", "NDX": "US100", "US100": "US100",
		"GOLD": "XAUUSD", "XAUUSD": "XAUUSD", "xau/usd": "XAUUSD",
		"EURUSD": "EURUSD", "eur/usd": "EURUSD",
	}
	for in, want := range cases {
		if got := mapSymbol(in); got != want {
			t.Errorf("mapSymbol(%q)=%q, want %q", in, got, want)
		}
	}
}

func TestValuePerLot(t *testing.T) {
	// Nilai terverifikasi dari PnL nyata akun demo.
	if got := valuePerLot(symbolInfo{Multiplier: 20}); got != 20 {
		t.Errorf("US100 valuePerLot=%v, want 20", got)
	}
	if got := valuePerLot(symbolInfo{Multiplier: 100}); got != 100 {
		t.Errorf("XAUUSD valuePerLot=%v, want 100", got)
	}
	if got := valuePerLot(symbolInfo{ContractSize: 100000}); got != 100000 {
		t.Errorf("EURUSD valuePerLot=%v, want 100000", got)
	}
}

func TestRoundToStep(t *testing.T) {
	if got := roundToStep(0.07, 0.01, 2); got != 0.07 {
		t.Errorf("got %v, want 0.07", got)
	}
	if got := roundToStep(0.067, 0.01, 2); got != 0.06 {
		t.Errorf("got %v, want 0.06", got)
	}
	if got := roundToStep(1.234, 0.1, 1); got != 1.2 {
		t.Errorf("got %v, want 1.2", got)
	}
}

func TestCloseReason(t *testing.T) {
	cases := map[string]broker.CloseReason{
		"CLOSE_REASON_TAKE_PROFIT": broker.CloseReasonTP,
		"CLOSE_REASON_STOP_LOSS":   broker.CloseReasonSL,
		"CLOSE_REASON_CLOSE":       broker.CloseReasonManual,
		"WHATEVER":                 broker.CloseReasonOther,
	}
	for in, want := range cases {
		if got := closeReason(in); got != want {
			t.Errorf("closeReason(%q)=%q, want %q", in, got, want)
		}
	}
}

// newTestServer menyiapkan broker tiruan dengan bentuk response asli.
func newTestServer(t *testing.T, openPrice float64, capture *openPositionRequest) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()

	mux.HandleFunc("/v1/account-summary", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer good" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"balance":10610.33,"equity":11100.27,"freeFunds":8937.58,"profit":483.52}`))
	})

	mux.HandleFunc("/v1/symbols", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"symbols":[
			{"symbol":"US100","alias":"US100","multiplier":20,"contractSize":1,"pricePrecision":2,"sizeOfOnePoint":0.01,"volumeMin":0.01,"volumeMax":1000000,"volumeStep":0.01,"volumePrecision":2}
		]}`))
	})

	mux.HandleFunc("/v1/quotes", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"quotes":[{"symbol":"US100","alias":"US100","bid":26971.18,"ask":26973.17}]}`))
	})

	mux.HandleFunc("/v1/positions", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			var body openPositionRequest
			_ = json.NewDecoder(r.Body).Decode(&body)
			if capture != nil {
				*capture = body
			}
			// Sengaja tanpa openPrice untuk menguji fallback.
			_, _ = w.Write([]byte(`{"id":"W525654572930137","symbol":"US100","side":"SELL","volume":0.4,"openPrice":0}`))
			return
		}
		_, _ = w.Write([]byte(`{"positions":[{"id":"W525654572930137","symbol":"US100","alias":"US100","side":"SELL","volume":0.4,"openPrice":` +
			jsonFloat(openPrice) + `,"currentPrice":26973.17,"slPrice":27151.35,"tpPrice":26792.64,"profit":483.52,"netProfit":489.94,"openTime":1793997975079}]}`))
	})

	mux.HandleFunc("/v1/closed-positions", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"closedPositions":[{"id":"W1","symbol":"XAUUSD","side":"BUY","volume":0.06,"openPrice":4102.89,"closePrice":4098.21,"profit":-28.08,"netProfit":-28.08,"closeReason":"CLOSE_REASON_STOP_LOSS","openTime":1793911011813,"closeTime":1793911595287}]}`))
	})

	return httptest.NewServer(mux)
}

func jsonFloat(v float64) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func connectTest(t *testing.T, srv *httptest.Server, token string) *Client {
	t.Helper()
	c := New("acc-1")
	err := c.Connect(context.Background(), broker.Credentials{
		Platform: "matchtrader", AccountID: "acc-1", Token: token,
		Extra: map[string]string{"base_url": srv.URL},
	})
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	return c
}

func TestConnectInvalidToken(t *testing.T) {
	srv := newTestServer(t, 27033.61, nil)
	defer srv.Close()

	c := New("acc-1")
	err := c.Connect(context.Background(), broker.Credentials{
		Token: "bad", Extra: map[string]string{"base_url": srv.URL},
	})
	if err == nil {
		t.Fatal("token salah seharusnya ditolak")
	}
	if c.Connected() {
		t.Fatal("sesi seharusnya tidak hidup")
	}
}

func TestConnectEmptyToken(t *testing.T) {
	c := New("acc-1")
	if err := c.Connect(context.Background(), broker.Credentials{}); err == nil {
		t.Fatal("token kosong seharusnya ditolak")
	}
}

func TestAccountAndSymbol(t *testing.T) {
	srv := newTestServer(t, 27033.61, nil)
	defer srv.Close()
	c := connectTest(t, srv, "good")
	defer c.Close()

	acc, err := c.Account(context.Background())
	if err != nil {
		t.Fatalf("account: %v", err)
	}
	if acc.Equity != 11100.27 || acc.FreeMargin != 8937.58 {
		t.Errorf("snapshot tidak sesuai: %+v", acc)
	}

	spec, err := c.Symbol(context.Background(), "USTEC")
	if err != nil {
		t.Fatalf("symbol: %v", err)
	}
	if spec.ValuePerLot != 20 || spec.Digits != 2 || spec.LotStep != 0.01 {
		t.Errorf("spec tidak sesuai: %+v", spec)
	}
}

// TestOpenPositionUsesRealFillPrice menjaga bug lama: harga isi harus dari
// broker, bukan dari permintaan.
func TestOpenPositionUsesRealFillPrice(t *testing.T) {
	var captured openPositionRequest
	srv := newTestServer(t, 27035.5, &captured)
	defer srv.Close()
	c := connectTest(t, srv, "good")
	defer c.Close()

	res, err := c.OpenPosition(context.Background(), broker.OpenRequest{
		Symbol: "USTEC", Side: "sell", Lots: 0.4,
		StopLoss: 27151.345, TakeProfit: 26792.641, Comment: "ILA H4->M15",
	})
	if err != nil {
		t.Fatalf("open: %v", err)
	}

	if res.Ticket != "W525654572930137" {
		t.Errorf("ticket=%q", res.Ticket)
	}
	if res.ExecutedPrice != 27035.5 {
		t.Errorf("ExecutedPrice=%v, harus dari broker (27035.5)", res.ExecutedPrice)
	}
	if captured.Side != "SELL" {
		t.Errorf("side harus dinormalisasi jadi SELL, dapat %q", captured.Side)
	}
	if captured.SLPrice == nil || *captured.SLPrice != 27151.35 {
		t.Errorf("SL harus dibulatkan ke 2 digit: %v", captured.SLPrice)
	}
	if captured.TPPrice == nil || *captured.TPPrice != 26792.64 {
		t.Errorf("TP harus dibulatkan ke 2 digit: %v", captured.TPPrice)
	}
	if captured.Comment != "" {
		t.Errorf("Comment harus kosong agar tidak membawa penanda bot, dapat %q", captured.Comment)
	}
}

func TestCurrentPriceMid(t *testing.T) {
	srv := newTestServer(t, 27033.61, nil)
	defer srv.Close()
	c := connectTest(t, srv, "good")
	defer c.Close()

	got, err := c.CurrentPrice(context.Background(), "US100")
	if err != nil {
		t.Fatalf("price: %v", err)
	}
	want := (26971.18 + 26973.17) / 2
	if got != want {
		t.Errorf("price=%v, want %v", got, want)
	}
}

func TestListPositionsAndClosed(t *testing.T) {
	srv := newTestServer(t, 27033.61, nil)
	defer srv.Close()
	c := connectTest(t, srv, "good")
	defer c.Close()

	open, err := c.ListPositions(context.Background())
	if err != nil {
		t.Fatalf("positions: %v", err)
	}
	if len(open) != 1 || open[0].Side != "SELL" || open[0].Profit != 489.94 {
		t.Errorf("posisi tidak sesuai: %+v", open)
	}

	closed, err := c.ClosedSince(context.Background(), 0)
	if err != nil {
		t.Fatalf("closed: %v", err)
	}
	if len(closed) != 1 || closed[0].Reason != broker.CloseReasonSL {
		t.Errorf("closed tidak sesuai: %+v", closed)
	}
	if closed[0].ClosedAt != 1793911595 {
		t.Errorf("ClosedAt harus detik, dapat %d", closed[0].ClosedAt)
	}
}

func TestSymbolUnavailable(t *testing.T) {
	srv := newTestServer(t, 27033.61, nil)
	defer srv.Close()
	c := connectTest(t, srv, "good")
	defer c.Close()

	if _, err := c.Symbol(context.Background(), "GBPJPY"); err == nil {
		t.Fatal("simbol tidak tersedia seharusnya error")
	}
}

func TestClientIDOfOpaqueAndIdempotent(t *testing.T) {
	keyA := "exec:sig-2026-12-05-xauusd-buy-1234567890:acc-alpha-001"
	keyB := "exec:sig-2026-12-05-xauusd-buy-1234567890:acc-beta-002"

	idA1 := clientIDOf(broker.OpenRequest{ClientID: keyA})
	idA2 := clientIDOf(broker.OpenRequest{ClientID: keyA})
	idB := clientIDOf(broker.OpenRequest{ClientID: keyB})

	if idA1 == "" || idA1 != idA2 {
		t.Fatalf("clientIDOf harus deterministik: %q vs %q", idA1, idA2)
	}
	if len(idA1) > maxClientIDLen {
		t.Fatalf("panjang clientId=%d melebihi batas %d", len(idA1), maxClientIDLen)
	}
	if idA1 == idB {
		t.Fatalf("dua akun pada sinyal sama tidak boleh menghasilkan clientId identik: %q", idA1)
	}
	if strings.Contains(idA1, "exec:") || strings.Contains(idA1, "sig-") {
		t.Fatalf("clientId tidak boleh membocorkan pola sinyal: %q", idA1)
	}
	if got := clientIDOf(broker.OpenRequest{}); got != "" {
		t.Fatalf("clientId kosong harus tetap kosong, dapat %q", got)
	}
}

func TestTransportSetsNeutralUserAgent(t *testing.T) {
	var gotUA string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUA = r.Header.Get("User-Agent")
		_, _ = w.Write([]byte(`{"balance":1000,"equity":1000,"freeFunds":1000}`))
	}))
	defer srv.Close()

	c := connectTest(t, srv, "good")
	defer c.Close()

	if gotUA == "" || strings.Contains(gotUA, "Go-http-client") {
		t.Fatalf("User-Agent tidak boleh default Go-http-client, dapat %q", gotUA)
	}
}

func TestSymbolKonversiNonUSDQuoteDanMataUangAkun(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/account-summary", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"currency":"EUR","balance":5000,"equity":5000,"freeFunds":5000}`))
	})
	mux.HandleFunc("/v1/symbols", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"symbols":[
			{"symbol":"EURUSD","baseCurrency":"EUR","quoteCurrency":"USD","contractSize":100000,"pricePrecision":5,"volumeMin":0.01,"volumeMax":100,"volumeStep":0.01},
			{"symbol":"USDJPY","baseCurrency":"USD","quoteCurrency":"JPY","contractSize":100000,"pricePrecision":3,"volumeMin":0.01,"volumeMax":100,"volumeStep":0.01}
		]}`))
	})
	mux.HandleFunc("/v1/quotes", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("symbol") == "USDJPY" {
			_, _ = w.Write([]byte(`{"quotes":[{"symbol":"USDJPY","bid":154.99,"ask":155.01}]}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	c := connectTest(t, srv, "good")
	defer c.Close()

	acc, err := c.Account(context.Background())
	if err != nil {
		t.Fatalf("Account: %v", err)
	}
	if acc.Currency != "EUR" {
		t.Fatalf("Currency = %q, ingin EUR", acc.Currency)
	}

	eurSpec, err := c.Symbol(context.Background(), "EURUSD")
	if err != nil {
		t.Fatalf("Symbol EURUSD: %v", err)
	}
	if eurSpec.ValuePerLot != 100000 {
		t.Fatalf("EURUSD ValuePerLot = %v, harus tetap 100000", eurSpec.ValuePerLot)
	}

	jpySpec, err := c.Symbol(context.Background(), "USDJPY")
	if err != nil {
		t.Fatalf("Symbol USDJPY: %v", err)
	}
	// 100000 / 155.00 = ~645.16129 USD per 1.0 gerak harga
	want := 100000.0 / 155.0
	if jpySpec.ValuePerLot < want-0.5 || jpySpec.ValuePerLot > want+0.5 {
		t.Fatalf("USDJPY ValuePerLot = %v, ingin sekitar %v", jpySpec.ValuePerLot, want)
	}
}

func TestModifyPositionSLTPDanPartialClose(t *testing.T) {
	var (
		patchPath      string
		patchRawBody   map[string]any
		closePath      string
		closeIdempKey  string
		closeRawBody   string
		closeCallCount int
	)

	mux := http.NewServeMux()
	mux.HandleFunc("/v1/account-summary", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"currency":"USD","balance":10000,"equity":10000,"freeFunds":10000}`))
	})
	mux.HandleFunc("/v1/symbols", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"symbols":[
			{"symbol":"XAUUSD","baseCurrency":"XAU","quoteCurrency":"USD","contractSize":100,"pricePrecision":2,"volumeMin":0.01,"volumeMax":50,"volumeStep":0.01}
		]}`))
	})
	mux.HandleFunc("/v1/positions", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"positions":[
			{"id":"P99","symbol":"XAUUSD","side":"BUY","volume":0.20,"openPrice":3000.00,"currentPrice":3010.00,"slPrice":2990.00,"tpPrice":3030.00,"netProfit":200}
		]}`))
	})
	mux.HandleFunc("/v1/positions/P99", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPatch {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		patchPath = r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(&patchRawBody)
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("/v1/positions/P99/close", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		closeCallCount++
		closePath = r.URL.Path
		closeIdempKey = r.Header.Get("Idempotency-Key")
		var raw map[string]any
		if err := json.NewDecoder(r.Body).Decode(&raw); err == nil && len(raw) > 0 {
			b, _ := json.Marshal(raw)
			closeRawBody = string(b)
		} else {
			closeRawBody = ""
		}
		w.WriteHeader(http.StatusNoContent)
	})

	srv := httptest.NewServer(mux)
	defer srv.Close()

	c := connectTest(t, srv, "good")
	defer c.Close()

	// Pastikan ListPositions memetakan CurrentPrice dari Match-Trader.
	positions, err := c.ListPositions(context.Background())
	if err != nil {
		t.Fatalf("ListPositions: %v", err)
	}
	if len(positions) != 1 || positions[0].CurrentPrice != 3010.00 {
		t.Fatalf("CurrentPrice=%v, want 3010.00", positions[0].CurrentPrice)
	}

	// 1. Modify SL ke exact openPrice — tpPrice harus omitted agar tidak dihapus broker.
	beSL := 3000.004
	if err := c.ModifyPositionSLTP(context.Background(), broker.ModifySLTPRequest{
		Ticket:   "P99",
		Symbol:   "XAUUSD",
		StopLoss: &beSL,
	}); err != nil {
		t.Fatalf("ModifyPositionSLTP: %v", err)
	}
	if patchPath != "/v1/positions/P99" {
		t.Errorf("patchPath=%q, want /v1/positions/P99", patchPath)
	}
	if gotSL, ok := patchRawBody["slPrice"].(float64); !ok || gotSL != 3000.00 {
		t.Errorf("slPrice=%v, want 3000.00", patchRawBody["slPrice"])
	}
	if _, hasTP := patchRawBody["tpPrice"]; hasTP {
		t.Errorf("tpPrice seharusnya tidak dikirim saat TakeProfit nil, dapat: %v", patchRawBody)
	}

	// 2. Partial Close 0.10 lot dengan Idempotency-Key.
	res, err := c.ClosePositionPartial(context.Background(), broker.PartialCloseRequest{
		Ticket:         "P99",
		Symbol:         "XAUUSD",
		Side:           "BUY",
		Lots:           0.104,
		IdempotencyKey: "11111111-1111-5111-8111-111111111111",
	})
	if err != nil {
		t.Fatalf("ClosePositionPartial partial: %v", err)
	}
	if closePath != "/v1/positions/P99/close" {
		t.Errorf("closePath=%q", closePath)
	}
	if closeIdempKey != "11111111-1111-5111-8111-111111111111" {
		t.Errorf("Idempotency-Key=%q", closeIdempKey)
	}
	if closeRawBody != `{"volume":0.1}` {
		t.Errorf("body=%q, want {\"volume\":0.1}", closeRawBody)
	}
	if res.ClosedLots != 0.10 {
		t.Errorf("ClosedLots=%v, want 0.10", res.ClosedLots)
	}

	// 3. Partial Close di bawah volumeMin ditolak sebelum kirim ke broker.
	if _, err := c.ClosePositionPartial(context.Background(), broker.PartialCloseRequest{
		Ticket: "P99",
		Symbol: "XAUUSD",
		Side:   "BUY",
		Lots:   0.004,
	}); err == nil {
		t.Fatal("lot di bawah volumeMin harus ditolak")
	}

	// 4. Full Close (Lots == 0) mengirim body kosong.
	if _, err := c.ClosePositionPartial(context.Background(), broker.PartialCloseRequest{
		Ticket:         "P99",
		Symbol:         "XAUUSD",
		Side:           "BUY",
		Lots:           0,
		IdempotencyKey: "22222222-2222-5222-8222-222222222222",
	}); err != nil {
		t.Fatalf("ClosePositionPartial full: %v", err)
	}
	if closeRawBody != "" {
		t.Errorf("full close body seharusnya kosong, dapat %q", closeRawBody)
	}
	if closeCallCount != 2 {
		t.Errorf("closeCallCount=%d, want 2", closeCallCount)
	}
}

func TestDynamicSymbolAndCentAccountCurrency(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/account-summary", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"currency":"USC","balance":10000,"equity":10000,"freeFunds":10000}`))
	})
	mux.HandleFunc("/v1/symbols", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"symbols":[
			{"symbol":"XAUUSDc","baseCurrency":"XAU","quoteCurrency":"USD","contractSize":100,"pricePrecision":2,"volumeMin":0.01,"volumeMax":50,"volumeStep":0.01},
			{"symbol":"NAS100.cash","multiplier":1,"pricePrecision":2,"volumeMin":0.1,"volumeMax":50,"volumeStep":0.1}
		]}`))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	c := connectTest(t, srv, "good")
	defer c.Close()

	acc, err := c.Account(context.Background())
	if err != nil {
		t.Fatalf("Account: %v", err)
	}
	if acc.Currency != "USC" {
		t.Fatalf("Currency = %q, ingin USC", acc.Currency)
	}

	xau, err := c.Symbol(context.Background(), "XAUUSD")
	if err != nil {
		t.Fatalf("Symbol XAUUSD: %v", err)
	}
	// Kontrak ValuePerLot tetap dalam ekuivalen USD (runner mengonversi equity USC -> USD saat hitung lot).
	if xau.ValuePerLot != 100 {
		t.Fatalf("XAUUSDc ValuePerLot = %v, ingin 100", xau.ValuePerLot)
	}

	nas, err := c.Symbol(context.Background(), "USTEC")
	if err != nil {
		t.Fatalf("Symbol USTEC -> NAS100.cash: %v", err)
	}
	if nas.ValuePerLot != 1 {
		t.Fatalf("NAS100.cash ValuePerLot = %v, ingin 1", nas.ValuePerLot)
	}
}
