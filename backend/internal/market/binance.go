package market

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	binanceSpotKlinesPrimary = "https://api.binance.com/api/v3/klines"
	binanceSpotKlinesMirror  = "https://data-api.binance.vision/api/v3/klines"
	binanceFuturesKlinesURL  = "https://fapi.binance.com/fapi/v1/klines"
	binanceSpotWSBasePrimary = "wss://stream.binance.com:9443/ws"
	binanceSpotWSBaseMirror  = "wss://data-stream.binance.vision/ws"
	binanceFuturesWSBase     = "wss://fstream.binance.com/ws"
)

// BinanceProvider mengambil candle historis dan live stream langsung dari
// API resmi Binance (Spot atau USD-M Perpetual Futures) agar instrumen kripto
// tidak membebani kuota WebSocket TradingView.
type BinanceProvider struct {
	client     *http.Client
	restURLs   []string
	wsBaseURLs []string
	futures    bool
}

// NewBinanceSpotProvider menyiapkan klien Binance Spot (REST + WS dengan mirror resmi).
func NewBinanceSpotProvider() *BinanceProvider {
	return &BinanceProvider{
		client:     &http.Client{Timeout: 10 * time.Second},
		restURLs:   []string{binanceSpotKlinesPrimary, binanceSpotKlinesMirror},
		wsBaseURLs: []string{binanceSpotWSBasePrimary, binanceSpotWSBaseMirror},
		futures:    false,
	}
}

// NewBinanceFuturesProvider menyiapkan klien Binance USD-M Perpetual Futures (REST + WS).
func NewBinanceFuturesProvider() *BinanceProvider {
	return &BinanceProvider{
		client:     &http.Client{Timeout: 10 * time.Second},
		restURLs:   []string{binanceFuturesKlinesURL},
		wsBaseURLs: []string{binanceFuturesWSBase},
		futures:    true,
	}
}

func mapBinanceSymbol(symbol string) string {
	s := strings.ToUpper(strings.TrimSpace(symbol))
	if idx := strings.LastIndex(s, ":"); idx >= 0 {
		s = s[idx+1:]
	}
	s = strings.TrimSuffix(s, ".P")
	s = strings.ReplaceAll(s, "/", "")
	if strings.HasSuffix(s, "USDT") {
		return s
	}
	if strings.HasSuffix(s, "USD") {
		return strings.TrimSuffix(s, "USD") + "USDT"
	}
	return s + "USDT"
}

func mapBinanceInterval(timeframe string) (interval string, quarterly bool) {
	switch strings.ToUpper(strings.TrimSpace(timeframe)) {
	case "1M", "M1", "1":
		return "1m", false
	case "3M", "M3", "3":
		return "3m", false
	case "5M", "M5", "5":
		return "5m", false
	case "15M", "M15", "15":
		return "15m", false
	case "30M", "M30", "30":
		return "30m", false
	case "1H", "H1", "60M", "60":
		return "1h", false
	case "2H", "H2", "120M", "120":
		return "2h", false
	case "4H", "H4", "240M", "240":
		return "4h", false
	case "1D", "D1", "D":
		return "1d", false
	case "1W", "W1", "W":
		return "1w", false
	case "MN", "MN1", "MONTHLY", "1MO":
		return "1M", false
	case "Q", "Q1", "QUARTERLY", "3MO":
		return "1M", true
	default:
		return "", false
	}
}

// FetchCandles mengambil klines dari Binance REST API (mencakup lilin berjalan
// agar konsisten dengan perilaku TradingViewProvider untuk chart & evaluasi).
func (p *BinanceProvider) FetchCandles(ctx context.Context, symbol, _ string, timeframe string, limit int) ([]Candle, error) {
	interval, quarterly := mapBinanceInterval(timeframe)
	if interval == "" {
		return nil, fmt.Errorf("timeframe Binance tidak dikenal: %q", timeframe)
	}
	if limit <= 0 {
		limit = 200
	}
	if quarterly {
		fetchLimit := limit*3 + 2
		if fetchLimit > 1000 {
			fetchLimit = 1000
		}
		monthly, err := p.FetchCandles(ctx, symbol, "", "MN1", fetchLimit)
		if err != nil {
			return nil, err
		}
		return aggregateQuarterlyCandles(monthly, limit), nil
	}
	if limit > 1000 {
		limit = 1000
	}

	bSym := mapBinanceSymbol(symbol)
	var lastErr error
	for _, base := range p.restURLs {
		candles, err := p.fetchFromURL(ctx, base, bSym, interval, limit)
		if err == nil {
			return candles, nil
		}
		lastErr = err
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	}
	return nil, lastErr
}

func (p *BinanceProvider) fetchFromURL(ctx context.Context, baseURL, bSym, interval string, limit int) ([]Candle, error) {
	endpoint := fmt.Sprintf("%s?symbol=%s&interval=%s&limit=%d", baseURL, bSym, interval, limit)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("membuat permintaan Binance: %w", err)
	}
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("memanggil Binance (%s): %w", bSym, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("binance api status %d (%s)", resp.StatusCode, bSym)
	}

	var raw [][]any
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, fmt.Errorf("decode respons Binance (%s): %w", bSym, err)
	}

	byTime := make(map[int64]Candle, len(raw))
	for _, item := range raw {
		if len(item) < 6 {
			continue
		}
		openTimeMs, ok := item[0].(float64)
		if !ok || openTimeMs <= 0 {
			continue
		}
		open, err1 := parseBinanceFloat(item[1])
		high, err2 := parseBinanceFloat(item[2])
		low, err3 := parseBinanceFloat(item[3])
		closePrice, err4 := parseBinanceFloat(item[4])
		volume, _ := parseBinanceFloat(item[5])
		if err1 != nil || err2 != nil || err3 != nil || err4 != nil {
			continue
		}
		ts := int64(openTimeMs) / 1000
		byTime[ts] = Candle{
			Time:   ts,
			Open:   open,
			High:   high,
			Low:    low,
			Close:  closePrice,
			Volume: volume,
		}
	}
	if len(byTime) == 0 {
		return nil, fmt.Errorf("binance mengembalikan 0 candle (%s %s)", bSym, interval)
	}
	out := make([]Candle, 0, len(byTime))
	for _, c := range byTime {
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Time < out[j].Time })
	if len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out, nil
}

// StreamCandles membuka WebSocket kline resmi Binance hingga ctx dibatalkan.
func (p *BinanceProvider) StreamCandles(ctx context.Context, symbol, _ string, timeframe string, onBars func([]Candle)) error {
	interval, quarterly := mapBinanceInterval(timeframe)
	if interval == "" || quarterly {
		return fmt.Errorf("stream Binance tidak mendukung timeframe: %q", timeframe)
	}
	streamPath := fmt.Sprintf("%s@kline_%s", strings.ToLower(mapBinanceSymbol(symbol)), interval)

	var (
		conn    *websocket.Conn
		dialErr error
	)
	for _, base := range p.wsBaseURLs {
		wsURL := strings.TrimRight(base, "/") + "/" + streamPath
		c, _, err := websocket.DefaultDialer.DialContext(ctx, wsURL, nil)
		if err == nil {
			conn = c
			break
		}
		dialErr = err
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
	if conn == nil {
		return fmt.Errorf("gagal menyambung stream Binance (%s): %w", streamPath, dialErr)
	}

	var closeOnce sync.Once
	closeConn := func() {
		closeOnce.Do(func() { _ = conn.Close() })
	}
	defer closeConn()

	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			closeConn()
		case <-done:
		}
	}()

	type klineEvent struct {
		K struct {
			StartTime int64  `json:"t"`
			Open      string `json:"o"`
			High      string `json:"h"`
			Low       string `json:"l"`
			Close     string `json:"c"`
			Volume    string `json:"v"`
		} `json:"k"`
	}

	const batasBaca = 45 * time.Second
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		_ = conn.SetReadDeadline(time.Now().Add(batasBaca))
		_, msg, err := conn.ReadMessage()
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("membaca stream Binance (%s): %w", streamPath, err)
		}
		var ev klineEvent
		if err := json.Unmarshal(msg, &ev); err != nil || ev.K.StartTime <= 0 {
			continue
		}
		open, err1 := strconv.ParseFloat(ev.K.Open, 64)
		high, err2 := strconv.ParseFloat(ev.K.High, 64)
		low, err3 := strconv.ParseFloat(ev.K.Low, 64)
		closePrice, err4 := strconv.ParseFloat(ev.K.Close, 64)
		volume, _ := strconv.ParseFloat(ev.K.Volume, 64)
		if err1 != nil || err2 != nil || err3 != nil || err4 != nil {
			continue
		}
		onBars([]Candle{{
			Time:   ev.K.StartTime / 1000,
			Open:   open,
			High:   high,
			Low:    low,
			Close:  closePrice,
			Volume: volume,
		}})
	}
}

func parseBinanceFloat(v any) (float64, error) {
	switch val := v.(type) {
	case string:
		return strconv.ParseFloat(val, 64)
	case float64:
		return val, nil
	default:
		return 0, fmt.Errorf("tipe angka Binance tidak valid: %T", v)
	}
}

func aggregateQuarterlyCandles(monthly []Candle, limit int) []Candle {
	if len(monthly) == 0 {
		return nil
	}
	var out []Candle
	var cur *Candle
	var curKey int
	for _, m := range monthly {
		t := time.Unix(m.Time, 0).UTC()
		qStartMonth := ((int(t.Month())-1)/3)*3 + 1
		key := t.Year()*10 + qStartMonth
		qOpenTime := time.Date(t.Year(), time.Month(qStartMonth), 1, 0, 0, 0, 0, time.UTC).Unix()
		if cur == nil || key != curKey {
			if cur != nil {
				out = append(out, *cur)
			}
			c := Candle{
				Time:   qOpenTime,
				Open:   m.Open,
				High:   m.High,
				Low:    m.Low,
				Close:  m.Close,
				Volume: m.Volume,
			}
			cur = &c
			curKey = key
			continue
		}
		if m.High > cur.High {
			cur.High = m.High
		}
		if m.Low < cur.Low {
			cur.Low = m.Low
		}
		cur.Close = m.Close
		cur.Volume += m.Volume
	}
	if cur != nil {
		out = append(out, *cur)
	}
	if limit > 0 && len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out
}
