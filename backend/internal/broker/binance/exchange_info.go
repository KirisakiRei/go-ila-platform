package binance

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/broker"
)

const exchangeInfoTTL = 30 * time.Minute

type exchangeInfoEntry struct {
	specs     map[string]broker.SymbolSpec
	expiresAt time.Time
}

// sharedExchangeInfo menyimpan peta tipis symbol -> SymbolSpec di level package
// sehingga ratusan akun Binance berbagi satu salinan (~200 KB total) dan menjaga
// RAM container runner jauh di bawah batas 135MiB.
var sharedExchangeInfo = struct {
	mu      sync.RWMutex
	entries map[string]exchangeInfoEntry
}{
	entries: make(map[string]exchangeInfoEntry),
}

// ClearSharedExchangeInfoCache mengosongkan cache exchangeInfo (berguna untuk pengujian).
func ClearSharedExchangeInfoCache() {
	sharedExchangeInfo.mu.Lock()
	sharedExchangeInfo.entries = make(map[string]exchangeInfoEntry)
	sharedExchangeInfo.mu.Unlock()
}

// NormalizeSymbol menerjemahkan simbol katalog ILA (mis. "BTCUSD", "ETH/USDT")
// ke format pasangan Binance USD-M Perpetual ("BTCUSDT", "ETHUSDT").
func NormalizeSymbol(symbol string) string {
	s := strings.ToUpper(strings.TrimSpace(symbol))
	s = strings.ReplaceAll(s, "/", "")
	s = strings.ReplaceAll(s, "-", "")
	s = strings.TrimSuffix(s, ".P")
	if s == "" {
		return ""
	}
	if strings.HasSuffix(s, "USDT") {
		return s
	}
	if strings.HasSuffix(s, "USD") {
		return s + "T"
	}
	return s + "USDT"
}

func getExchangeSymbolSpec(ctx context.Context, tr *transport, rawSymbol string) (string, broker.SymbolSpec, error) {
	norm := NormalizeSymbol(rawSymbol)
	if norm == "" {
		return "", broker.SymbolSpec{}, fmt.Errorf("%w: simbol kosong", broker.ErrUnsupported)
	}
	specs, err := loadExchangeInfo(ctx, tr)
	if err != nil {
		return norm, broker.SymbolSpec{}, err
	}
	spec, ok := specs[norm]
	if !ok {
		return norm, broker.SymbolSpec{}, fmt.Errorf("%w: simbol %s tidak tersedia di Binance USD-M Futures", broker.ErrUnsupported, norm)
	}
	return norm, spec, nil
}

func loadExchangeInfo(ctx context.Context, tr *transport) (map[string]broker.SymbolSpec, error) {
	now := tr.now()
	sharedExchangeInfo.mu.RLock()
	entry, ok := sharedExchangeInfo.entries[tr.fapiBaseURL]
	sharedExchangeInfo.mu.RUnlock()
	if ok && now.Before(entry.expiresAt) && len(entry.specs) > 0 {
		return entry.specs, nil
	}

	var payload struct {
		Symbols []struct {
			Symbol       string `json:"symbol"`
			Status       string `json:"status"`
			ContractType string `json:"contractType"`
			QuoteAsset   string `json:"quoteAsset"`
			Filters      []struct {
				FilterType string `json:"filterType"`
				TickSize   string `json:"tickSize"`
				MinQty     string `json:"minQty"`
				MaxQty     string `json:"maxQty"`
				StepSize   string `json:"stepSize"`
				Notional   string `json:"notional"`
			} `json:"filters"`
		} `json:"symbols"`
	}
	if err := tr.doPublic(ctx, tr.fapiBaseURL, http.MethodGet, "/fapi/v1/exchangeInfo", nil, &payload); err != nil {
		if ok && len(entry.specs) > 0 {
			return entry.specs, nil
		}
		return nil, fmt.Errorf("membaca exchangeInfo binance: %w", err)
	}

	specs := make(map[string]broker.SymbolSpec, len(payload.Symbols))
	for _, item := range payload.Symbols {
		if item.Status != "TRADING" || (item.ContractType != "" && item.ContractType != "PERPETUAL") {
			continue
		}
		if item.QuoteAsset != "" && item.QuoteAsset != "USDT" {
			continue
		}
		spec := broker.SymbolSpec{
			Symbol:       item.Symbol,
			ValuePerLot:  1,
			ContractSize: 1,
		}
		for _, f := range item.Filters {
			switch f.FilterType {
			case "PRICE_FILTER":
				if v, err := strconv.ParseFloat(f.TickSize, 64); err == nil && v > 0 {
					spec.TickSize = v
					spec.Digits = stepDecimals(v)
					spec.PipSize = v
				}
			case "LOT_SIZE":
				if v, err := strconv.ParseFloat(f.MinQty, 64); err == nil && v > 0 {
					spec.MinLot = v
				}
				if v, err := strconv.ParseFloat(f.MaxQty, 64); err == nil && v > 0 {
					spec.MaxLot = v
				}
				if v, err := strconv.ParseFloat(f.StepSize, 64); err == nil && v > 0 {
					spec.LotStep = v
				}
			case "MIN_NOTIONAL":
				if v, err := strconv.ParseFloat(f.Notional, 64); err == nil && v > 0 {
					spec.MinNotional = v
				}
			}
		}
		if spec.LotStep <= 0 {
			spec.LotStep = 0.001
		}
		specs[item.Symbol] = spec
	}

	sharedExchangeInfo.mu.Lock()
	sharedExchangeInfo.entries[tr.fapiBaseURL] = exchangeInfoEntry{
		specs:     specs,
		expiresAt: now.Add(exchangeInfoTTL),
	}
	sharedExchangeInfo.mu.Unlock()
	return specs, nil
}

// stepDecimals mengembalikan jumlah angka desimal yang dibutuhkan suatu step/tick.
func stepDecimals(step float64) int {
	if step <= 0 || step >= 1 {
		return 0
	}
	s := strconv.FormatFloat(step, 'f', -1, 64)
	dot := strings.IndexByte(s, '.')
	if dot < 0 {
		return 0
	}
	frac := strings.TrimRight(s[dot+1:], "0")
	return len(frac)
}

// RoundToTick membulatkan harga ke kelipatan TickSize terdekat agar tidak
// ditolak Binance dengan galat -1111 (Precision is over the maximum).
func RoundToTick(price, tickSize float64) float64 {
	if price <= 0 || tickSize <= 0 {
		return price
	}
	steps := math.Round(price / tickSize)
	rounded := steps * tickSize
	d := stepDecimals(tickSize)
	factor := math.Pow10(d)
	return math.Round(rounded*factor) / factor
}

// RoundQtyToStep membulatkan kuantitas ke bawah mengikuti LotStep exchange.
func RoundQtyToStep(qty, step float64) float64 {
	if qty <= 0 || step <= 0 {
		return qty
	}
	steps := math.Floor(qty/step + 1e-11)
	rounded := steps * step
	d := stepDecimals(step)
	factor := math.Pow10(d)
	return math.Round(rounded*factor) / factor
}

// formatByStep memformat angka desimal persis sesuai presisi step tanpa trailing
// noise float64 (mis. 0.0010000000000000002).
func formatByStep(val, step float64) string {
	d := stepDecimals(step)
	return strconv.FormatFloat(val, 'f', d, 64)
}
