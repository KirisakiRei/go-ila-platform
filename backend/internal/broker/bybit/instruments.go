package bybit

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/broker"
)

const instrumentsTTL = 30 * time.Minute

type instrumentsEntry struct {
	specs     map[string]broker.SymbolSpec
	expiresAt time.Time
}

// sharedInstrumentsCache adalah singleton cache ringan di level package agar semua
// akun Bybit berbagi satu peta symbol -> SymbolSpec (~200 KB) dan menjaga RAM runner rendah.
var sharedInstrumentsCache = struct {
	mu      sync.RWMutex
	entries map[string]instrumentsEntry
}{
	entries: make(map[string]instrumentsEntry),
}

// ResetInstrumentsCacheForTest mengosongkan cache instruments (khusus unit test).
func ResetInstrumentsCacheForTest() {
	sharedInstrumentsCache.mu.Lock()
	sharedInstrumentsCache.entries = make(map[string]instrumentsEntry)
	sharedInstrumentsCache.mu.Unlock()
}

// NormalizeSymbol memetakan simbol kanonik ILA (mis. BTCUSD, BTC/USDT, ETHUSDT)
// ke format kontrak Linear Perpetual Bybit (BTCUSDT, ETHUSDT).
func NormalizeSymbol(symbol string) string {
	s := strings.ToUpper(strings.TrimSpace(symbol))
	s = strings.NewReplacer("/", "", "-", "", "_", "", ".P", "").Replace(s)
	if s == "" {
		return ""
	}
	if strings.HasSuffix(s, "USDT") {
		return s
	}
	if strings.HasSuffix(s, "USD") && len(s) > 3 {
		return strings.TrimSuffix(s, "USD") + "USDT"
	}
	return s
}

func getInstrumentSpec(ctx context.Context, tr *transport, rawSymbol string) (string, broker.SymbolSpec, error) {
	norm := NormalizeSymbol(rawSymbol)
	if norm == "" {
		return "", broker.SymbolSpec{}, fmt.Errorf("%w: simbol kosong", broker.ErrUnsupported)
	}
	specs, err := loadInstruments(ctx, tr)
	if err != nil {
		return "", broker.SymbolSpec{}, err
	}
	spec, ok := specs[norm]
	if !ok {
		return norm, broker.SymbolSpec{}, fmt.Errorf("%w: simbol %s tidak tersedia di Bybit V5 Linear", broker.ErrUnsupported, norm)
	}
	return norm, spec, nil
}

func loadInstruments(ctx context.Context, tr *transport) (map[string]broker.SymbolSpec, error) {
	now := tr.now()
	sharedInstrumentsCache.mu.RLock()
	if entry, ok := sharedInstrumentsCache.entries[tr.baseURL]; ok && now.Before(entry.expiresAt) {
		sharedInstrumentsCache.mu.RUnlock()
		return entry.specs, nil
	}
	sharedInstrumentsCache.mu.RUnlock()

	specs := make(map[string]broker.SymbolSpec, 256)
	cursor := ""
	for page := 0; page < 10; page++ {
		params := url.Values{
			"category": {"linear"},
			"limit":    {"1000"},
		}
		if cursor != "" {
			params.Set("cursor", cursor)
		}
		var resp struct {
			List []struct {
				Symbol         string `json:"symbol"`
				ContractType   string `json:"contractType"`
				Status         string `json:"status"`
				QuoteCoin      string `json:"quoteCoin"`
				LeverageFilter struct {
					MaxLeverage string `json:"maxLeverage"`
				} `json:"leverageFilter"`
				PriceFilter struct {
					TickSize string `json:"tickSize"`
				} `json:"priceFilter"`
				LotSizeFilter struct {
					MaxOrderQty      string `json:"maxOrderQty"`
					MaxMktOrderQty   string `json:"maxMktOrderQty"`
					MinOrderQty      string `json:"minOrderQty"`
					QtyStep          string `json:"qtyStep"`
					MinNotionalValue string `json:"minNotionalValue"`
				} `json:"lotSizeFilter"`
			} `json:"list"`
			NextPageCursor string `json:"nextPageCursor"`
		}
		if err := tr.doPublic(ctx, http.MethodGet, "/v5/market/instruments-info", params, &resp); err != nil {
			return nil, fmt.Errorf("membaca instruments-info bybit: %w", err)
		}
		for _, item := range resp.List {
			if item.QuoteCoin != "USDT" || item.Status != "Trading" {
				continue
			}
			if item.ContractType != "" && item.ContractType != "LinearPerpetual" {
				continue
			}
			tickSize, _ := strconv.ParseFloat(item.PriceFilter.TickSize, 64)
			minQty, _ := strconv.ParseFloat(item.LotSizeFilter.MinOrderQty, 64)
			maxQty, _ := strconv.ParseFloat(item.LotSizeFilter.MaxMktOrderQty, 64)
			if maxQty <= 0 {
				maxQty, _ = strconv.ParseFloat(item.LotSizeFilter.MaxOrderQty, 64)
			}
			qtyStep, _ := strconv.ParseFloat(item.LotSizeFilter.QtyStep, 64)
			if qtyStep <= 0 {
				qtyStep = 0.001
			}
			minNotional, _ := strconv.ParseFloat(item.LotSizeFilter.MinNotionalValue, 64)
			maxLevF, _ := strconv.ParseFloat(item.LeverageFilter.MaxLeverage, 64)

			spec := broker.SymbolSpec{
				Symbol:        item.Symbol,
				Digits:        stepDecimals(tickSize),
				PipSize:       tickSize,
				TickSize:      tickSize,
				ValuePerLot:   1,
				MinLot:        minQty,
				MaxLot:        maxQty,
				LotStep:       qtyStep,
				ContractSize:  1,
				ContractValue: 1,
				MinNotional:   minNotional,
				MaxLeverage:   int(maxLevF),
			}
			specs[item.Symbol] = spec
		}
		if strings.TrimSpace(resp.NextPageCursor) == "" {
			break
		}
		cursor = resp.NextPageCursor
	}

	sharedInstrumentsCache.mu.Lock()
	sharedInstrumentsCache.entries[tr.baseURL] = instrumentsEntry{
		specs:     specs,
		expiresAt: now.Add(instrumentsTTL),
	}
	sharedInstrumentsCache.mu.Unlock()
	return specs, nil
}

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

// RoundToTick membulatkan harga ke kelipatan TickSize terdekat agar presisi valid di Bybit.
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

// RoundQtyToStep membulatkan kuantitas ke bawah mengikuti QtyStep Bybit.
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

func formatByStep(val, step float64) string {
	d := stepDecimals(step)
	return strconv.FormatFloat(val, 'f', d, 64)
}
