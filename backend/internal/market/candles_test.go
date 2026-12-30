package market

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// TestMapSymbolMemakaiFeedAdmin memastikan prefiks feed pilihan admin dipakai,
// sedangkan feed kosong jatuh ke pemetaan bawaan.
func TestMapSymbolMemakaiFeedAdmin(t *testing.T) {
	cases := []struct {
		symbol string
		feed   string
		want   string
	}{
		{"US30", "ICMARKETS", "ICMARKETS:US30"},
		{"xauusd", "forexcom", "FOREXCOM:XAUUSD"},
		{"EUR/USD", "OANDA", "OANDA:EURUSD"},
		{"BTCUSD", "", "BINANCE:BTCUSDT"},
		{"XAUUSD", "", "FOREXCOM:XAUUSD"},
	}

	for _, c := range cases {
		if got := MapSymbol(c.symbol, c.feed); got != c.want {
			t.Errorf("MapSymbol(%q, %q) = %q, ingin %q", c.symbol, c.feed, got, c.want)
		}
	}
}

// TestMapSymbolAliasFeed menutup kasus yang pernah membuat chart kosong: katalog
// memakai nama yang tidak dikenal feed, sehingga TradingView tidak pernah
// mengirim bar dan permintaan berakhir sebagai galat 500.
//
// Setiap pasangan di bawah sudah diverifikasi langsung ke feed TradingView.
func TestMapSymbolAliasFeed(t *testing.T) {
	cases := []struct {
		symbol string
		feed   string
		want   string
	}{
		// FOREX.com memakai NAS100/SPX500.
		{"USTEC", "FOREXCOM", "FOREXCOM:NAS100"},
		{"USTEC", "", "FOREXCOM:NAS100"},
		{"US500", "FOREXCOM", "FOREXCOM:SPX500"},
		// IC Markets justru memakai USTEC/US500, tapi DE40 dan XTIUSD.
		{"USTEC", "ICMARKETS", "ICMARKETS:USTEC"},
		{"US500", "ICMARKETS", "ICMARKETS:US500"},
		{"GER40", "ICMARKETS", "ICMARKETS:DE40"},
		{"USOIL", "ICMARKETS", "ICMARKETS:XTIUSD"},
		// Simbol yang memang sama di kedua feed.
		{"GER40", "FOREXCOM", "FOREXCOM:GER40"},
		{"USOIL", "FOREXCOM", "FOREXCOM:USOIL"},
		{"US30", "FOREXCOM", "FOREXCOM:US30"},
		{"XAUEUR", "FOREXCOM", "FOREXCOM:XAUEUR"},
		// Kripto hanya memakai pasangan USDT di Binance. Pasangan *USDT bawaan memakai BINANCE_FUTURES (.P).
		{"BTCUSD", "BINANCE", "BINANCE:BTCUSDT"},
		{"BTCUSD", "BINANCE_FUTURES", "BINANCE:BTCUSDT.P"},
		{"ETHUSDT", "BINANCE_FUTURES", "BINANCE:ETHUSDT.P"},
		{"SOL", "BINANCE_FUTURES", "BINANCE:SOLUSDT.P"},
		{"PEPEUSDT", "", "BINANCE:PEPEUSDT.P"},
		{"PEPEUSDT", "BINANCE", "BINANCE:PEPEUSDT"},
		{"BTCUSD", "ICMARKETS", "ICMARKETS:BTCUSD"},
		{"NAS100", "OANDA", "OANDA:NAS100USD"},
		{"US500", "CAPITALCOM", "CAPITALCOM:SPX500"},
	}

	for _, c := range cases {
		if got := MapSymbol(c.symbol, c.feed); got != c.want {
			t.Errorf("MapSymbol(%q, %q) = %q, ingin %q", c.symbol, c.feed, got, c.want)
		}
	}
}

func TestMapResolutionMencakupTimeframeILA(t *testing.T) {
	cases := map[string]string{
		"M5":  "5",
		"M15": "15",
		"H1":  "60",
		"H4":  "240",
		"D1":  "1D",
		"W":   "1W",
	}

	for tf, want := range cases {
		if got := MapResolution(tf); got != want {
			t.Errorf("MapResolution(%q) = %q, ingin %q", tf, got, want)
		}
	}

	if got := MapResolution("X9"); got != "" {
		t.Errorf("MapResolution(X9) = %q, ingin kosong", got)
	}
}

// TestParseBarsTerurutDanUnik memastikan payload TradingView diubah menjadi
// candle menaik tanpa waktu ganda, karena lightweight-charts menolak keduanya.
func TestParseBarsTerurutDanUnik(t *testing.T) {
	raw := map[string]any{
		"m": "timescale_update",
		"p": []any{
			"cs_1",
			map[string]any{
				"sds_1": map[string]any{
					"s": []any{
						map[string]any{"v": []any{float64(300), 2.0, 3.0, 1.5, 2.5, 10.0}},
						map[string]any{"v": []any{float64(100), 1.0, 1.5, 0.5, 1.2, 5.0}},
						// Waktu ganda: nilai terakhir yang dipakai.
						map[string]any{"v": []any{float64(100), 1.0, 1.6, 0.5, 1.3, 6.0}},
						map[string]any{"v": []any{float64(200), 1.5, 2.0, 1.0, 1.8, 7.0}},
						// Baris rusak harus dilewati, bukan menggagalkan semuanya.
						map[string]any{"v": []any{float64(0), 0.0, 0.0, 0.0, 0.0}},
					},
				},
			},
		},
	}

	candles, ok := parseBars(raw)
	if !ok {
		t.Fatal("parseBars menolak payload sah")
	}
	if len(candles) != 3 {
		t.Fatalf("jumlah candle = %d, ingin 3", len(candles))
	}

	wantTimes := []int64{100, 200, 300}
	for i, want := range wantTimes {
		if candles[i].Time != want {
			t.Errorf("candle[%d].Time = %d, ingin %d", i, candles[i].Time, want)
		}
	}
	if candles[0].Close != 1.3 {
		t.Errorf("nilai ganda seharusnya yang terakhir: close = %v, ingin 1.3", candles[0].Close)
	}
}

// TestParseBarsPayloadKosong memastikan payload tanpa baris tidak dipakai.
func TestParseBarsPayloadKosong(t *testing.T) {
	if _, ok := parseBars(map[string]any{"m": "du", "p": []any{}}); ok {
		t.Error("payload tanpa data seharusnya ditolak")
	}
}

// TestServiceCacheMenahanPermintaanBerulang memastikan cache mencegah
// permintaan ke feed untuk permintaan yang sama dalam masa berlaku.
func TestServiceCacheMenahanPermintaanBerulang(t *testing.T) {
	provider := &hitungProvider{candles: []Candle{{Time: 1, Open: 1, High: 2, Low: 1, Close: 2}}}
	svc := NewService(provider, 0)

	for i := 0; i < 3; i++ {
		if _, _, err := svc.Candles(t.Context(), "XAUUSD", "", "H4", 100); err != nil {
			t.Fatalf("Candles: %v", err)
		}
	}

	if provider.calls != 1 {
		t.Errorf("provider dipanggil %d kali, ingin 1 (cache)", provider.calls)
	}
}

func TestServiceCacheEvictsExpiredAndCapsMaxEntries(t *testing.T) {
	now := time.Date(2026, 12, 23, 10, 0, 0, 0, time.UTC)
	provider := &hitungProvider{candles: []Candle{{Time: 1, Open: 1, High: 2, Low: 1, Close: 2}}}
	svc := NewService(provider, 10*time.Second)
	svc.maxEntries = 3
	svc.staleGrace = 30 * time.Second
	svc.clock = func() time.Time { return now }

	// Isi 3 key berbeda.
	for i := 1; i <= 3; i++ {
		if _, _, err := svc.Candles(t.Context(), fmt.Sprintf("PAIR%d", i), "FOREXCOM", "H4", 100); err != nil {
			t.Fatalf("Candles %d: %v", i, err)
		}
		now = now.Add(time.Second)
	}
	// Sentuh PAIR1 agar lastUsed terbaru, sehingga PAIR2 menjadi paling tua.
	if _, _, err := svc.Candles(t.Context(), "PAIR1", "FOREXCOM", "H4", 100); err != nil {
		t.Fatalf("Candles PAIR1 touch: %v", err)
	}
	now = now.Add(time.Second)

	// Tambah PAIR4 -> kapasitas 3 harus membuang PAIR2 (LRU) dan menjaga len <= 3.
	if _, _, err := svc.Candles(t.Context(), "PAIR4", "FOREXCOM", "H4", 100); err != nil {
		t.Fatalf("Candles PAIR4: %v", err)
	}
	svc.mu.Lock()
	if got := len(svc.cache); got != 3 {
		svc.mu.Unlock()
		t.Fatalf("len(cache) = %d, ingin 3", got)
	}
	if _, exists := svc.cache["PAIR2|FOREXCOM|H4|100"]; exists {
		svc.mu.Unlock()
		t.Fatal("PAIR2 seharusnya sudah dievict karena paling lama tidak dipakai")
	}
	if _, exists := svc.locks["PAIR2|FOREXCOM|H4|100"]; exists {
		svc.mu.Unlock()
		t.Fatal("lock PAIR2 yang idle seharusnya ikut dibersihkan")
	}
	// Pegang lock PAIR3 untuk memastikan lock aktif tidak pernah dihapus saat sweep.
	activeKey := "PAIR3|FOREXCOM|H4|100"
	activeLock := svc.locks[activeKey]
	svc.mu.Unlock()

	activeLock.Lock()
	defer activeLock.Unlock()

	// Majukan waktu melewati ttl + staleGrace dan trigger sweep lewat PAIR5.
	now = now.Add(2 * time.Minute)
	if _, _, err := svc.Candles(t.Context(), "PAIR5", "FOREXCOM", "H4", 100); err != nil {
		t.Fatalf("Candles PAIR5: %v", err)
	}

	svc.mu.Lock()
	defer svc.mu.Unlock()
	if got := len(svc.cache); got != 1 {
		t.Fatalf("entri kedaluwarsa seharusnya habis dibersihkan: len(cache) = %d, ingin 1", got)
	}
	if _, ok := svc.cache["PAIR5|FOREXCOM|H4|100"]; !ok {
		t.Fatal("PAIR5 harus tetap ada di cache")
	}
	if _, ok := svc.locks[activeKey]; !ok {
		t.Fatal("lock yang sedang aktif tidak boleh dihapus oleh eviction")
	}
	if _, ok := svc.locks["PAIR1|FOREXCOM|H4|100"]; ok {
		t.Fatal("lock PAIR1 yang sudah expired & idle seharusnya dibersihkan")
	}
}

type hitungProvider struct {
	calls   int
	candles []Candle
	err     error
}

func (p *hitungProvider) FetchCandles(_ context.Context, _, _, _ string, _ int) ([]Candle, error) {
	p.calls++
	if p.err != nil {
		return nil, p.err
	}
	return p.candles, nil
}

// TestFetchCandlesIgnoresPartialLiveDUBeforeTimescaleUpdate memastikan paket
// tick "du" 1 bar yang datang lebih dulu tidak memotong pengambilan seri historis.
func TestFetchCandlesIgnoresPartialLiveDUBeforeTimescaleUpdate(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		// Baca 4 pesan inisialisasi TradingView.
		for i := 0; i < 4; i++ {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
		// Kirim paket "du" 1 bar (forming bar) terlebih dahulu, lalu timescale_update lengkap.
		partialDU := formatMsg("du", []any{
			"cs_1",
			map[string]any{
				"sds_1": map[string]any{
					"s": []any{
						map[string]any{"v": []any{float64(300), 3602.0, 3603.0, 3601.0, 3602.5, 1.0}},
					},
				},
			},
		})
		fullSeries := formatMsg("timescale_update", []any{
			"cs_1",
			map[string]any{
				"sds_1": map[string]any{
					"s": []any{
						map[string]any{"v": []any{float64(180), 3590.0, 3592.0, 3589.0, 3591.0, 10.0}},
						map[string]any{"v": []any{float64(240), 3591.0, 3598.0, 3590.5, 3597.5, 12.0}},
						map[string]any{"v": []any{float64(300), 3597.5, 3603.0, 3597.0, 3602.5, 15.0}},
					},
				},
			},
		})
		_ = conn.WriteMessage(websocket.TextMessage, []byte(partialDU))
		_ = conn.WriteMessage(websocket.TextMessage, []byte(fullSeries))
	}))
	defer srv.Close()

	provider := &TradingViewProvider{
		wsURL:   "ws" + strings.TrimPrefix(srv.URL, "http"),
		headers: http.Header{},
	}
	candles, err := provider.FetchCandles(t.Context(), "XAUUSD", "FOREXCOM", "M1", 50)
	if err != nil {
		t.Fatalf("FetchCandles gagal: %v", err)
	}
	if len(candles) != 3 {
		t.Fatalf("jumlah candle = %d, ingin 3 (harus menunggu timescale_update, bukan du 1-bar)", len(candles))
	}
	if candles[0].Time != 180 || candles[2].Time != 300 {
		t.Fatalf("rentang candle salah: %+v", candles)
	}
}
