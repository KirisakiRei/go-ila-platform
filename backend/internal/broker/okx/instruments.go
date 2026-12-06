package okx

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

type instrumentInfo struct {
	spec          broker.SymbolSpec
	ctVal         float64 // nilai 1 kontrak dalam satuan koin base (ctVal * ctMult)
	contractLotSz float64 // kelipatan jumlah kontrak OKX (lotSz)
	contractMinSz float64 // jumlah kontrak minimum OKX (minSz)
}

type instrumentsEntry struct {
	items     map[string]instrumentInfo
	expiresAt time.Time
}

// sharedInstrumentsCache adalah singleton cache ringan di level package agar semua
// akun OKX berbagi satu peta instId -> instrumentInfo (~200 KB) demi efisiensi RAM runner.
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

// NormalizeSymbol memetakan simbol kanonik ILA (mis. BTCUSD, BTCUSDT, BTC/USDT,
// BTC-USDT-SWAP) ke format instrumen OKX V5 USDT-M SWAP (BTC-USDT-SWAP).
func NormalizeSymbol(symbol string) string {
	s := strings.ToUpper(strings.TrimSpace(symbol))
	s = strings.TrimSuffix(s, ".P")
	if s == "" {
		return ""
	}
	if strings.HasSuffix(s, "-USDT-SWAP") {
		return s
	}
	clean := strings.NewReplacer("/", "", "-", "", "_", "").Replace(s)
	clean = strings.TrimSuffix(clean, "SWAP")
	if strings.HasSuffix(clean, "USDT") && len(clean) > 4 {
		base := strings.TrimSuffix(clean, "USDT")
		return base + "-USDT-SWAP"
	}
	if strings.HasSuffix(clean, "USD") && len(clean) > 3 {
		base := strings.TrimSuffix(clean, "USD")
		return base + "-USDT-SWAP"
	}
	return s
}

func getInstrument(ctx context.Context, tr *transport, rawSymbol string) (string, instrumentInfo, error) {
	norm := NormalizeSymbol(rawSymbol)
	if norm == "" {
		return "", instrumentInfo{}, fmt.Errorf("%w: simbol kosong", broker.ErrUnsupported)
	}
	items, err := loadInstruments(ctx, tr)
	if err != nil {
		return "", instrumentInfo{}, err
	}
	info, ok := items[norm]
	if !ok {
		return norm, instrumentInfo{}, fmt.Errorf("%w: simbol %s tidak tersedia di OKX V5 USDT-M SWAP", broker.ErrUnsupported, norm)
	}
	return norm, info, nil
}

func loadInstruments(ctx context.Context, tr *transport) (map[string]instrumentInfo, error) {
	now := tr.now()
	sharedInstrumentsCache.mu.RLock()
	if entry, ok := sharedInstrumentsCache.entries[tr.baseURL]; ok && now.Before(entry.expiresAt) {
		sharedInstrumentsCache.mu.RUnlock()
		return entry.items, nil
	}
	sharedInstrumentsCache.mu.RUnlock()

	var data []struct {
		InstID    string `json:"instId"`
		SettleCcy string `json:"settleCcy"`
		State     string `json:"state"`
		CtVal     string `json:"ctVal"`
		CtMult    string `json:"ctMult"`
		TickSz    string `json:"tickSz"`
		LotSz     string `json:"lotSz"`
		MinSz     string `json:"minSz"`
		MaxMktSz  string `json:"maxMktSz"`
		MaxLmtSz  string `json:"maxLmtSz"`
		Lever     string `json:"lever"`
	}
	err := tr.doPublic(ctx, http.MethodGet, "/api/v5/public/instruments", url.Values{
		"instType": {"SWAP"},
	}, &data)
	if err != nil {
		return nil, fmt.Errorf("membaca instruments okx: %w", err)
	}

	items := make(map[string]instrumentInfo, len(data))
	for _, item := range data {
		if item.State != "live" || item.SettleCcy != "USDT" {
			continue
		}
		if !strings.HasSuffix(item.InstID, "-USDT-SWAP") {
			continue
		}
		ctVal, _ := strconv.ParseFloat(item.CtVal, 64)
		ctMult, _ := strconv.ParseFloat(item.CtMult, 64)
		if ctMult <= 0 {
			ctMult = 1
		}
		coinPerContract := ctVal * ctMult
		if coinPerContract <= 0 {
			coinPerContract = 1
		}
		tickSz, _ := strconv.ParseFloat(item.TickSz, 64)
		lotSz, _ := strconv.ParseFloat(item.LotSz, 64)
		if lotSz <= 0 {
			lotSz = 1
		}
		minSz, _ := strconv.ParseFloat(item.MinSz, 64)
		if minSz <= 0 {
			minSz = lotSz
		}
		maxSz, _ := strconv.ParseFloat(item.MaxMktSz, 64)
		if maxSz <= 0 {
			maxSz, _ = strconv.ParseFloat(item.MaxLmtSz, 64)
		}
		maxLevF, _ := strconv.ParseFloat(item.Lever, 64)

		// Terjemahkan seluruh spesifikasi ke satuan KOIN agar Runner tetap
		// memakai ValuePerLot = 1 secara seragam di semua bursa crypto.
		coinStep := cleanFloat(lotSz * coinPerContract)
		coinMin := cleanFloat(minSz * coinPerContract)
		coinMax := cleanFloat(maxSz * coinPerContract)

		spec := broker.SymbolSpec{
			Symbol:        item.InstID,
			Digits:        stepDecimals(tickSz),
			PipSize:       tickSz,
			TickSize:      tickSz,
			ValuePerLot:   1,
			MinLot:        coinMin,
			MaxLot:        coinMax,
			LotStep:       coinStep,
			ContractSize:  1,
			ContractValue: coinPerContract,
			MaxLeverage:   int(maxLevF),
		}
		items[item.InstID] = instrumentInfo{
			spec:          spec,
			ctVal:         coinPerContract,
			contractLotSz: lotSz,
			contractMinSz: minSz,
		}
	}

	sharedInstrumentsCache.mu.Lock()
	sharedInstrumentsCache.entries[tr.baseURL] = instrumentsEntry{
		items:     items,
		expiresAt: now.Add(instrumentsTTL),
	}
	sharedInstrumentsCache.mu.Unlock()
	return items, nil
}

// coinsToContracts mengonversi kuantitas koin dari Runner menjadi jumlah kontrak OKX
// yang dibulatkan ke bawah mengikuti kelipatan lotSz kontrak.
func (info instrumentInfo) coinsToContracts(coins float64) float64 {
	if coins <= 0 || info.ctVal <= 0 {
		return 0
	}
	raw := coins / info.ctVal
	return RoundQtyToStep(raw, info.contractLotSz)
}

// contractsToCoins mengonversi jumlah kontrak OKX kembali ke satuan koin untuk Runner.
func (info instrumentInfo) contractsToCoins(contracts float64) float64 {
	if contracts <= 0 || info.ctVal <= 0 {
		return 0
	}
	return cleanFloat(contracts * info.ctVal)
}

func cleanFloat(v float64) float64 {
	return math.Round(v*1e10) / 1e10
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

// RoundToTick membulatkan harga ke kelipatan TickSize terdekat agar presisi valid di OKX.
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

// RoundQtyToStep membulatkan kuantitas ke bawah mengikuti kelipatan step.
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
