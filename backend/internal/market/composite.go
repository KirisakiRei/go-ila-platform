package market

import (
	"context"
	"strings"
	"sync"
	"time"
)

const binanceFallbackCooldown = 5 * time.Minute

// CompositeProvider mengarahkan instrumen kripto (BINANCE / BINANCE_FUTURES)
// langsung ke API resmi Binance dan instrumen lainnya (FOREXCOM, OANDA, dll.)
// ke TradingViewProvider bermultipleks.
//
// Bila endpoint Binance gagal (mis. pembatasan regional HTTP 451 pada VPS),
// CompositeProvider otomatis jatuh kembali ke TradingViewProvider dengan cooldown
// 5 menit agar permintaan berikutnya tidak membuang latensi sebelum fallback.
type CompositeProvider struct {
	tv             *TradingViewProvider
	binanceSpot    *BinanceProvider
	binanceFutures *BinanceProvider
	binanceDirect  bool

	cbMu                sync.Mutex
	spotBlockedUntil    time.Time
	futuresBlockedUntil time.Time
}

// NewCompositeProvider merangkai provider pasar produksi.
// Env MARKET_BINANCE_DIRECT (default true) menjadi kill-switch rollback instan.
func NewCompositeProvider() *CompositeProvider {
	return &CompositeProvider{
		tv:             NewTradingViewProvider(),
		binanceSpot:    NewBinanceSpotProvider(),
		binanceFutures: NewBinanceFuturesProvider(),
		binanceDirect:  envBoolDefault("MARKET_BINANCE_DIRECT", true),
	}
}

// Close menutup koneksi persisten yang dikelola provider.
func (p *CompositeProvider) Close() {
	if p == nil || p.tv == nil {
		return
	}
	p.tv.Close()
}

func effectiveFeedName(symbol, feed string) string {
	f := strings.ToUpper(strings.TrimSpace(feed))
	if f != "" {
		return f
	}
	sym := strings.ToUpper(strings.TrimSpace(symbol))
	if idx := strings.IndexByte(sym, ':'); idx > 0 {
		prefix := sym[:idx]
		rest := sym[idx+1:]
		if prefix == "BINANCE" && strings.HasSuffix(rest, ".P") {
			return "BINANCE_FUTURES"
		}
		return prefix
	}
	return DefaultFeed(sym)
}

func (p *CompositeProvider) binanceFor(symbol, feed string) (*BinanceProvider, bool) {
	if !p.binanceDirect {
		return nil, false
	}
	now := time.Now()
	switch effectiveFeedName(symbol, feed) {
	case "BINANCE_FUTURES":
		p.cbMu.Lock()
		blocked := now.Before(p.futuresBlockedUntil)
		p.cbMu.Unlock()
		if blocked {
			return nil, false
		}
		return p.binanceFutures, true
	case "BINANCE":
		p.cbMu.Lock()
		blocked := now.Before(p.spotBlockedUntil)
		p.cbMu.Unlock()
		if blocked {
			return nil, false
		}
		return p.binanceSpot, false
	default:
		return nil, false
	}
}

func (p *CompositeProvider) markBinanceFailed(isFutures bool) {
	until := time.Now().Add(binanceFallbackCooldown)
	p.cbMu.Lock()
	if isFutures {
		p.futuresBlockedUntil = until
	} else {
		p.spotBlockedUntil = until
	}
	p.cbMu.Unlock()
}

// FetchCandles mengambil candle dari Binance untuk kripto, atau TradingView untuk lainnya.
func (p *CompositeProvider) FetchCandles(ctx context.Context, symbol, feed, timeframe string, limit int) ([]Candle, error) {
	if bp, isFutures := p.binanceFor(symbol, feed); bp != nil {
		candles, err := bp.FetchCandles(ctx, symbol, feed, timeframe, limit)
		if err == nil && len(candles) > 0 {
			return candles, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		p.markBinanceFailed(isFutures)
		// Fallback aman ke TradingView bila Binance gagal/diblokir regional.
	}
	return p.tv.FetchCandles(ctx, symbol, feed, timeframe, limit)
}

// StreamCandles mengalirkan bar live dari Binance WS untuk kripto, atau TradingView WS pool.
func (p *CompositeProvider) StreamCandles(ctx context.Context, symbol, feed, timeframe string, onBars func([]Candle)) error {
	if bp, isFutures := p.binanceFor(symbol, feed); bp != nil {
		err := bp.StreamCandles(ctx, symbol, feed, timeframe, onBars)
		if err == nil || ctx.Err() != nil {
			return err
		}
		p.markBinanceFailed(isFutures)
		// Fallback aman ke TradingView WS bila stream Binance gagal/diblokir.
	}
	return p.tv.StreamCandles(ctx, symbol, feed, timeframe, onBars)
}
