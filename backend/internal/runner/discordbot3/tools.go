package discordbot3

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	"ila-strategy/ila3"
	"ila-strategy/indicators"

	"ila/backend/internal/assistant"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
)

const (
	discordToolTimeout        = 10 * time.Second
	discordCandleFetchLimit   = 45
	discordHistoricalFetchCap = 600
	candleCacheTTL            = 45 * time.Second
	pairsCacheTTL             = 5 * time.Minute
	signalsCacheTTL           = 20 * time.Second
	maxSignalJSONRunes        = 1600
)

// CandleFetcher mengambil riwayat candle pasar dari feed TradingView / bursa.
type CandleFetcher func(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error)

// PairCatalog menyediakan daftar pair & feed resmi dari database.
type PairCatalog interface {
	ListPairs(ctx context.Context, filter repository.PairFilter) ([]model.TradingPair, error)
}

type discord3ToolExecutor struct {
	signals      ILA3SignalLookup
	candles      CandleFetcher
	pairs        PairCatalog
	candleCache  *boundedTTLCache[[]market.Candle]
	pairsCache   *boundedTTLCache[[]model.TradingPair]
	signalsCache *boundedTTLCache[[]model.Signal]
	evaluator    *ila3.Evaluator
	wib          *time.Location
	now          func() time.Time
}

func newDiscord3ToolExecutor(
	signals ILA3SignalLookup,
	candles CandleFetcher,
	pairs PairCatalog,
	wib *time.Location,
	now func() time.Time,
) *discord3ToolExecutor {
	if wib == nil {
		wib = timezone.WIB
	}
	if now == nil {
		now = time.Now
	}
	return &discord3ToolExecutor{
		signals:      signals,
		candles:      candles,
		pairs:        pairs,
		candleCache:  newBoundedTTLCache[[]market.Candle](candleCacheTTL, 64, 8*time.Second, now),
		pairsCache:   newBoundedTTLCache[[]model.TradingPair](pairsCacheTTL, 2, 5*time.Second, now),
		signalsCache: newBoundedTTLCache[[]model.Signal](signalsCacheTTL, 16, 5*time.Second, now),
		evaluator:    ila3.NewEvaluator(),
		wib:          wib,
		now:          now,
	}
}

// discord3ToolDefinitions mengembalikan 5 tool read-only khusus New ILA 3.0 dengan
// urutan deterministik agar ramah prompt prefix caching.
func discord3ToolDefinitions() []assistant.ToolDefinition {
	return []assistant.ToolDefinition{
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "evaluate_ila3_setup",
				Description: "Menjalankan evaluator matematis New ILA 3.0 resmi (v3.2.1: Quarterly Theory + SSMT Opsi 1A + LTF CISD ERL Model 1/2/3 + reset pasca-CISD) pada candle pasar real untuk pasangan HTF->LTF tertentu (live maupun historis via as_of_time_wib). Mengembalikan status fase, quarter_info, HTF key level (ERL/IRL + q_masuk), detail SSMT, detail CISD, Entry, SL, dan TP RR 1:2.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair, mis. XAUUSD, BTCUSDT, EURUSD, USTEC"},
						"htf": {"type": "string", "enum": ["Q", "MN", "W", "D", "H4", "H1", "M15"], "description": "HTF sesuai tabel Time Cycle New ILA 3.0 (Q=Quarterly/3M, MN=Monthly/1M, W, D, H4, H1, M15). LTF ditentukan otomatis."},
						"feed": {"type": "string", "description": "Sumber feed opsional (mis. FOREXCOM, BINANCE, OANDA); kosong = otomatis dari katalog"},
						"as_of_time_wib": {"type": "string", "description": "Waktu evaluasi historis opsional dalam WIB format YYYY-MM-DD HH:MM (isi jika user menanyakan setup/chart pada jam historis tertentu; kosong = live sekarang)"}
					},
					"required": ["symbol", "htf"]
				}`),
			},
		},
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "fetch_chart_candles",
				Description: "Menarik candle OHLC pasar nyata (waktu WIB & NY, O/H/L/C, arah candle) untuk verifikasi key level, high/low quarter, SSMT, CISD, penyebab SL/TP, atau cross-check screenshot chart historis. PENTING: untuk label TradingView 3M (Quarterly) WAJIB pakai Q, untuk 1M (Monthly) WAJIB pakai MN.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair, mis. XAUUSD, BTCUSDT, EURUSD"},
						"timeframe": {"type": "string", "enum": ["Q", "MN", "W", "D", "H4", "H1", "M15", "M5", "M1"], "description": "Timeframe kanonik. Q=Quarterly (TradingView 3M), MN=Monthly (TradingView 1M), W=Weekly, D=Daily, H4, H1, M15, M5, M1."},
						"feed": {"type": "string", "description": "Sumber feed opsional; kosong = otomatis dari katalog"},
						"around_time_wib": {"type": "string", "description": "Fokus jendela candle sekitar waktu WIB format YYYY-MM-DD HH:MM (wajib untuk screenshot historis)"},
						"limit": {"type": "integer", "description": "Jumlah candle (default 25, maks 45)"}
					},
					"required": ["symbol", "timeframe"]
				}`),
			},
		},
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "get_ila3_signals",
				Description: "Membaca daftar sinyal & status radar terbaru dari database khusus strategi ila-3.0 (termasuk quarter_info, ssmt_result, entry/SL/TP, dan status evaluasi harga).",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Filter simbol pair opsional, mis. XAUUSD, BTCUSDT"},
						"status": {"type": "string", "enum": ["ALL", "READY_TO_ENTRY", "WAIT_LTF_CISD", "WAIT_SSMT", "WAIT_HTF_KEY_LEVEL", "INVALIDATED"], "description": "Filter status sinyal (default ALL)"},
						"limit": {"type": "integer", "description": "Maksimal baris hasil (default 10, maks 20)"}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "get_ila3_signal_detail",
				Description: "Mengambil detail penuh 1 sinyal strategi ila-3.0 dari database (summary, quarter_info, ssmt_result, htf_sweep_json, cisd_json, Entry/SL/TP, dan evaluasi forward test).",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"signal_id": {"type": "string", "description": "ID sinyal spesifik jika diketahui"},
						"symbol": {"type": "string", "description": "Filter simbol pair untuk mengambil sinyal ila-3.0 terbaru pair tersebut"}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "get_supported_pairs",
				Description: "Membaca daftar pair resmi beserta sumber feed aktif yang didukung ILA Platform.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"query": {"type": "string", "description": "Filter opsional nama atau simbol pair, mis. XAU, BTC, EUR"}
					}
				}`),
			},
		},
	}
}

type toolExecResult struct {
	OutputJSON string
	OK         bool
	CacheHit   bool
	ErrMsg     string
}

func (e *discord3ToolExecutor) Execute(ctx context.Context, name, rawArgs string) toolExecResult {
	toolCtx, cancel := context.WithTimeout(ctx, discordToolTimeout)
	defer cancel()

	var (
		out      any
		cacheHit bool
		err      error
	)

	switch strings.TrimSpace(name) {
	case "evaluate_ila3_setup":
		out, cacheHit, err = e.toolEvaluateILA3Setup(toolCtx, rawArgs)
	case "fetch_chart_candles":
		out, cacheHit, err = e.toolFetchChartCandles(toolCtx, rawArgs)
	case "get_ila3_signals":
		out, cacheHit, err = e.toolGetILA3Signals(toolCtx, rawArgs)
	case "get_ila3_signal_detail":
		out, cacheHit, err = e.toolGetILA3SignalDetail(toolCtx, rawArgs)
	case "get_supported_pairs":
		out, cacheHit, err = e.toolGetSupportedPairs(toolCtx, rawArgs)
	default:
		err = fmt.Errorf("tool tidak dikenal: %s", name)
	}

	if err != nil {
		b, _ := json.Marshal(map[string]any{"ok": false, "error": err.Error()})
		return toolExecResult{
			OutputJSON: string(b),
			OK:         false,
			CacheHit:   cacheHit,
			ErrMsg:     err.Error(),
		}
	}

	b, err := json.Marshal(out)
	if err != nil {
		fb, _ := json.Marshal(map[string]any{"ok": false, "error": "gagal serialisasi hasil tool"})
		return toolExecResult{OutputJSON: string(fb), OK: false, CacheHit: cacheHit, ErrMsg: err.Error()}
	}
	return toolExecResult{
		OutputJSON: string(b),
		OK:         true,
		CacheHit:   cacheHit,
	}
}

func (e *discord3ToolExecutor) loadSupportedPairs(ctx context.Context) ([]model.TradingPair, bool, error) {
	if e.pairs == nil {
		return nil, false, nil
	}
	return e.pairsCache.GetOrLoad(ctx, "pairs|enabled", func(lctx context.Context) ([]model.TradingPair, error) {
		return e.pairs.ListPairs(lctx, repository.PairFilter{OnlyEnabled: true})
	})
}

func (e *discord3ToolExecutor) resolvePairAndFeed(ctx context.Context, rawSymbol, rawFeed string) (string, string) {
	sym := strings.ToUpper(strings.TrimSpace(rawSymbol))
	sym = strings.ReplaceAll(sym, "/", "")
	sym = strings.ReplaceAll(sym, "-", "")
	sym = strings.ReplaceAll(sym, " ", "")
	if idx := strings.LastIndex(sym, ":"); idx >= 0 && idx+1 < len(sym) {
		if strings.TrimSpace(rawFeed) == "" {
			rawFeed = sym[:idx]
		}
		sym = sym[idx+1:]
	}
	if sym == "GOLD" || sym == "XAU" {
		sym = "XAUUSD"
	}
	if sym == "NAS100" || sym == "NASDAQ" {
		sym = "USTEC"
	}

	feed := strings.ToUpper(strings.TrimSpace(rawFeed))
	if feed != "" {
		return sym, feed
	}

	if pairs, _, err := e.loadSupportedPairs(ctx); err == nil {
		for _, p := range pairs {
			if strings.EqualFold(p.Symbol, sym) && strings.TrimSpace(p.FeedSource) != "" {
				return strings.ToUpper(p.Symbol), strings.ToUpper(strings.TrimSpace(p.FeedSource))
			}
		}
		for _, p := range pairs {
			for _, alias := range strings.Split(p.Aliases, ",") {
				if strings.EqualFold(strings.TrimSpace(alias), sym) && strings.TrimSpace(p.FeedSource) != "" {
					return strings.ToUpper(p.Symbol), strings.ToUpper(strings.TrimSpace(p.FeedSource))
				}
			}
		}
	}

	if strings.HasSuffix(sym, "USDT") || strings.HasPrefix(sym, "BTC") || strings.HasPrefix(sym, "ETH") || strings.HasPrefix(sym, "SOL") {
		return sym, "BINANCE"
	}
	return sym, "FOREXCOM"
}

func (e *discord3ToolExecutor) fetchCandlesCached(ctx context.Context, symbol, feed, tf string, limit int) ([]market.Candle, bool, error) {
	if e.candles == nil {
		return nil, false, fmt.Errorf("layanan tarik candle pasar belum aktif")
	}
	key := fmt.Sprintf("%s|%s|%s|%d", symbol, feed, tf, limit)
	return e.candleCache.GetOrLoad(ctx, key, func(lctx context.Context) ([]market.Candle, error) {
		return e.candles(lctx, symbol, feed, tf, limit)
	})
}

func (e *discord3ToolExecutor) toolEvaluateILA3Setup(ctx context.Context, rawArgs string) (any, bool, error) {
	var args struct {
		Symbol     string `json:"symbol"`
		HTF        string `json:"htf"`
		Feed       string `json:"feed"`
		AsOfTimeWB string `json:"as_of_time_wib"`
	}
	if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
		return nil, false, fmt.Errorf("parameter evaluate_ila3_setup tidak valid")
	}
	if strings.TrimSpace(args.Symbol) == "" {
		return nil, false, fmt.Errorf("parameter symbol wajib diisi")
	}

	htfCanon, htfTV, err := normalizeDiscordTimeframe(args.HTF)
	if err != nil {
		return nil, false, err
	}
	cycle, ok := ila3.CycleForHTF(htfCanon)
	if !ok {
		return nil, false, fmt.Errorf("HTF %s tidak ada di tabel Time Cycle New ILA 3.0 (gunakan Q, MN, W, D, H4, H1, atau M15)", htfCanon)
	}
	ltfCanon := ila3.CycleSpec[cycle][1]
	_, ltfTV, err := normalizeDiscordTimeframe(ltfCanon)
	if err != nil {
		return nil, false, err
	}

	sym, feed := e.resolvePairAndFeed(ctx, args.Symbol, args.Feed)
	now := e.now()
	evalAt := now
	hasAsOf := false
	htfLimit := 120
	ltfLimit := 240
	if parsed, ok := parseWIBTime(args.AsOfTimeWB, e.wib); ok {
		evalAt = parsed
		hasAsOf = true
		htfLimit = estimateHistoricalFetchLimit(htfCanon, evalAt, now, 120)
		ltfLimit = estimateHistoricalFetchLimit(ltfCanon, evalAt, now, 240)
	}

	var (
		htfCandles []market.Candle
		ltfCandles []market.Candle
		htfHit     bool
		ltfHit     bool
		htfErr     error
		ltfErr     error
		wg         sync.WaitGroup
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		htfCandles, htfHit, htfErr = e.fetchCandlesCached(ctx, sym, feed, htfTV, htfLimit)
	}()
	go func() {
		defer wg.Done()
		ltfCandles, ltfHit, ltfErr = e.fetchCandlesCached(ctx, sym, feed, ltfTV, ltfLimit)
	}()
	wg.Wait()

	cacheHit := htfHit && ltfHit
	if htfErr != nil {
		return nil, cacheHit, fmt.Errorf("gagal menarik candle HTF %s %s: %w", sym, htfCanon, htfErr)
	}
	if ltfErr != nil {
		return nil, cacheHit, fmt.Errorf("gagal menarik candle LTF %s %s: %w", sym, ltfCanon, ltfErr)
	}
	if hasAsOf {
		if len(ltfCandles) > 0 {
			firstLTF := time.Unix(ltfCandles[0].Time, 0).UTC()
			if evalAt.UTC().Before(firstLTF) {
				return map[string]any{
					"ok":                 false,
					"out_of_range":       true,
					"symbol":             sym,
					"feed":               feed,
					"htf":                htfCanon,
					"ltf":                ltfCanon,
					"requested_wib":      evalAt.In(e.wib).Format("2006-01-02 15:04 WIB"),
					"available_from_wib": firstLTF.In(e.wib).Format("2006-01-02 15:04 WIB"),
					"error":              "as_of_time_wib di luar rentang candle LTF yang tersedia dari feed",
				}, cacheHit, nil
			}
		}
		htfCandles = sliceCandlesUpTo(htfCandles, evalAt, 120)
		ltfCandles = sliceCandlesUpTo(ltfCandles, evalAt, 240)
	}
	if len(htfCandles) < 5 || len(ltfCandles) < 5 {
		return nil, cacheHit, fmt.Errorf("jumlah candle %s %s/%s belum cukup untuk evaluasi New ILA 3.0", sym, htfCanon, ltfCanon)
	}

	setup := e.evaluator.EvaluateILA3(
		toIndicatorCandles(htfCandles, htfCanon, evalAt),
		toIndicatorCandles(ltfCandles, ltfCanon, evalAt),
		htfCanon,
		ltfCanon,
		sym,
	)

	res := map[string]any{
		"ok":             true,
		"engine_version": ila3.Version,
		"symbol":         sym,
		"feed":           feed,
		"htf":            htfCanon,
		"ltf":            ltfCanon,
		"cycle":          string(cycle),
		"time_cycle":     formatCycleLabel(htfCanon, ltfCanon),
		"quarter_info":   setup.QuarterInfo,
		"status":         setup.Status,
		"bias":           setup.Bias,
		"ssmt_result":    setup.SSMTResult,
		"summary":        setup.Summary,
		"next_action":    setup.NextAction,
		"entry":          setup.EntryPrice,
		"sl":             setup.StopLoss,
		"tp":             setup.TakeProfit,
		"rr":             setup.RiskReward,
		"htf_latest":     htfCandles[len(htfCandles)-1].Close,
		"ltf_latest":     ltfCandles[len(ltfCandles)-1].Close,
		"eval_wib":       evalAt.In(e.wib).Format("2006-01-02 15:04 WIB"),
		"eval_ny":        evalAt.In(timezone.NY).Format("2006-01-02 15:04 NY"),
		"historical":     hasAsOf,
	}

	if setup.HTFContext != nil {
		hc := setup.HTFContext
		ctxMap := map[string]any{
			"detected":      hc.Detected,
			"kind":          hc.Kind,
			"name":          hc.Name,
			"direction":     hc.Direction,
			"enter_quarter": hc.EnterQuarter,
			"details":       hc.Details,
		}
		if !hc.EnterTime.IsZero() {
			ctxMap["enter_time_wib"] = hc.EnterTime.In(e.wib).Format("2006-01-02 15:04 WIB")
			ctxMap["enter_time_ny"] = hc.EnterTime.In(timezone.NY).Format("2006-01-02 15:04 NY")
		}
		if hc.FVG != nil {
			ctxMap["fvg"] = map[string]any{
				"type":   hc.FVG.Type,
				"top":    hc.FVG.Top,
				"bottom": hc.FVG.Bottom,
				"status": hc.FVG.Status,
			}
		}
		if hc.Swing != nil {
			ctxMap["swing"] = map[string]any{
				"type":   hc.Swing.Type,
				"level":  hc.Swing.Level,
				"status": hc.Swing.Status,
			}
		}
		res["htf_context"] = ctxMap
	}

	if setup.SSMT != nil {
		sm := setup.SSMT
		ssmtMap := map[string]any{
			"cycle":           sm.Cycle,
			"pair":            sm.Pair,
			"label":           sm.Label,
			"direction":       sm.Direction,
			"prev_quarter":    sm.PrevQuarter,
			"curr_quarter":    sm.CurrQuarter,
			"prev_level":      sm.PrevSwing.Level,
			"curr_level":      sm.CurrSwing.Level,
			"prev_mid_ny":     sm.PrevSwing.MidTime.In(timezone.NY).Format("2006-01-02 15:04 NY"),
			"confirm_time_ny": sm.ConfirmTime.In(timezone.NY).Format("2006-01-02 15:04 NY"),
			"confirm_wib":     sm.ConfirmTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
		}
		res["ssmt"] = ssmtMap
	}

	if setup.CISD != nil {
		ci := setup.CISD
		cisdMap := map[string]any{
			"detected":        ci.Detected,
			"direction":       ci.Direction,
			"model":           ci.Model,
			"cisd_level":      ci.Level,
			"entry_price":     ci.EntryPrice,
			"extreme_sl":      ci.ExtremeSL,
			"confirm_wib":     ci.ConfirmTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
			"confirm_time_ny": ci.ConfirmTime.In(timezone.NY).Format("2006-01-02 15:04 NY"),
			"details":         ci.Details,
		}
		if ci.KeyLevel != nil {
			cisdMap["ltf_erl"] = map[string]any{
				"type":   ci.KeyLevel.Type,
				"level":  ci.KeyLevel.Level,
				"status": ci.KeyLevel.Status,
			}
		}
		res["cisd"] = cisdMap
	}

	return res, cacheHit, nil
}

func (e *discord3ToolExecutor) toolFetchChartCandles(ctx context.Context, rawArgs string) (any, bool, error) {
	var args struct {
		Symbol        string `json:"symbol"`
		Timeframe     string `json:"timeframe"`
		Feed          string `json:"feed"`
		AroundTimeWIB string `json:"around_time_wib"`
		Limit         int    `json:"limit"`
	}
	if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
		return nil, false, fmt.Errorf("parameter fetch_chart_candles tidak valid")
	}
	if strings.TrimSpace(args.Symbol) == "" {
		return nil, false, fmt.Errorf("parameter symbol wajib diisi")
	}

	canonTF, tvTF, err := normalizeDiscordTimeframe(args.Timeframe)
	if err != nil {
		return nil, false, err
	}

	limit := args.Limit
	if limit <= 0 {
		limit = 25
	}
	if limit > discordCandleFetchLimit {
		limit = discordCandleFetchLimit
	}

	sym, feed := e.resolvePairAndFeed(ctx, args.Symbol, args.Feed)
	fetchLimit := limit
	var aroundTime time.Time
	hasAround := false
	if parsed, ok := parseWIBTime(args.AroundTimeWIB, e.wib); ok {
		aroundTime = parsed
		hasAround = true
		fetchLimit = estimateHistoricalFetchLimit(canonTF, aroundTime, e.now(), limit)
	}

	rawCandles, cacheHit, err := e.fetchCandlesCached(ctx, sym, feed, tvTF, fetchLimit)
	if err != nil {
		return nil, cacheHit, fmt.Errorf("gagal menarik candle %s %s (%s): %w", sym, canonTF, feed, err)
	}
	if len(rawCandles) == 0 {
		return map[string]any{
			"ok":        false,
			"error":     fmt.Sprintf("tidak ada data candle untuk %s %s (%s)", sym, canonTF, feed),
			"symbol":    sym,
			"feed":      feed,
			"timeframe": canonTF,
		}, cacheHit, nil
	}

	if hasAround {
		firstTime := time.Unix(rawCandles[0].Time, 0).UTC()
		lastTime := time.Unix(rawCandles[len(rawCandles)-1].Time, 0).UTC()
		tol := timeframeDuration(canonTF) * 2
		if tol < 5*time.Minute {
			tol = 5 * time.Minute
		}
		if aroundTime.UTC().Before(firstTime.Add(-tol)) || aroundTime.UTC().After(lastTime.Add(tol)) {
			return map[string]any{
				"ok":                 false,
				"out_of_range":       true,
				"symbol":             sym,
				"feed":               feed,
				"timeframe":          canonTF,
				"requested_wib":      aroundTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
				"available_from_wib": firstTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
				"available_to_wib":   lastTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
				"error":              "waktu chart yang diminta di luar rentang candle yang tersedia dari feed; jangan gunakan candle live sebagai pengganti, analisa langsung dari gambar atau minta detail waktu/level ke user",
			}, cacheHit, nil
		}
	}

	window := selectCandleWindow(rawCandles, aroundTime, hasAround, limit)
	periodHigh := window[0].High
	periodLow := window[0].Low
	rows := make([]map[string]any, 0, len(window))
	for _, c := range window {
		if c.High > periodHigh {
			periodHigh = c.High
		}
		if c.Low < periodLow {
			periodLow = c.Low
		}
		dir := "DOJI"
		if c.Close > c.Open {
			dir = "BULL"
		} else if c.Close < c.Open {
			dir = "BEAR"
		}
		ct := time.Unix(c.Time, 0).UTC()
		rows = append(rows, map[string]any{
			"t_wib": ct.In(e.wib).Format("2006-01-02 15:04"),
			"t_ny":  ct.In(timezone.NY).Format("2006-01-02 15:04"),
			"o":     c.Open,
			"h":     c.High,
			"l":     c.Low,
			"c":     c.Close,
			"dir":   dir,
		})
	}

	firstTime := time.Unix(window[0].Time, 0).UTC()
	last := window[len(window)-1]
	lastTime := time.Unix(last.Time, 0).UTC()
	return map[string]any{
		"ok":              true,
		"symbol":          sym,
		"feed":            feed,
		"timeframe":       canonTF,
		"cycle_if_htf":    formatCycleLabel(canonTF, ""),
		"count":           len(rows),
		"window_from_wib": firstTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
		"window_to_wib":   lastTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
		"period_high":     periodHigh,
		"period_low":      periodLow,
		"latest_close":    last.Close,
		"latest_wib":      lastTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
		"candles":         rows,
	}, cacheHit, nil
}

func (e *discord3ToolExecutor) toolGetILA3Signals(ctx context.Context, rawArgs string) (any, bool, error) {
	if e.signals == nil {
		return nil, false, fmt.Errorf("sumber data sinyal ILA 3.0 tidak tersedia")
	}
	var args struct {
		Symbol string `json:"symbol"`
		Status string `json:"status"`
		Limit  int    `json:"limit"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &args)

	sym := strings.ToUpper(strings.TrimSpace(args.Symbol))
	st := strings.ToUpper(strings.TrimSpace(args.Status))
	if st == "" {
		st = "ALL"
	}
	limit := args.Limit
	if limit <= 0 {
		limit = 10
	}
	if limit > 20 {
		limit = 20
	}

	key := fmt.Sprintf("ila3|%s|%s|%d", sym, st, limit)
	rows, cacheHit, err := e.signalsCache.GetOrLoad(ctx, key, func(lctx context.Context) ([]model.Signal, error) {
		return e.signals.ListILA3Signals(lctx, sym, st, limit)
	})
	if err != nil {
		return nil, cacheHit, err
	}

	items := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		items = append(items, map[string]any{
			"signal_id":      r.SignalID,
			"symbol":         r.Symbol,
			"feed":           r.FeedSource,
			"strategy":       r.StrategyVersion,
			"engine_version": r.EngineVersion,
			"htf":            r.Htf,
			"ltf":            r.Ltf,
			"time_cycle":     formatCycleLabel(r.Htf, r.Ltf),
			"direction":      strings.ToUpper(r.Direction),
			"status":         r.Status,
			"quarter_info":   r.QuarterInfo,
			"ssmt_result":    r.SSMTResult,
			"entry":          r.EntryPrice,
			"sl":             r.StopLoss,
			"tp":             r.TakeProfit,
			"rr":             r.RiskReward,
			"eval_status":    r.SetupEvalStatus,
			"eval_r":         math.Round(r.SetupEvalRLower*100) / 100,
			"time_wib":       r.PublishedAt.In(e.wib).Format("2006-01-02 15:04 WIB"),
			"time_ny":        r.PublishedAt.In(timezone.NY).Format("2006-01-02 15:04 NY"),
			"summary":        trimRunes(strings.TrimSpace(r.Summary), 300),
		})
	}

	return map[string]any{
		"ok":      true,
		"count":   len(items),
		"signals": items,
	}, cacheHit, nil
}

func (e *discord3ToolExecutor) toolGetILA3SignalDetail(ctx context.Context, rawArgs string) (any, bool, error) {
	if e.signals == nil {
		return nil, false, fmt.Errorf("sumber data sinyal ILA 3.0 tidak tersedia")
	}
	var args struct {
		SignalID string `json:"signal_id"`
		Symbol   string `json:"symbol"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &args)

	sig, err := e.signals.FindILA3Signal(ctx, args.SignalID, args.Symbol)
	if err != nil {
		return nil, false, err
	}
	if sig == nil {
		return map[string]any{"ok": false, "error": "sinyal ILA 3.0 yang diminta tidak ditemukan di database"}, false, nil
	}

	res := map[string]any{
		"ok":             true,
		"signal_id":      sig.SignalID,
		"symbol":         sig.Symbol,
		"feed":           sig.FeedSource,
		"strategy":       sig.StrategyVersion,
		"engine_version": sig.EngineVersion,
		"htf":            sig.Htf,
		"ltf":            sig.Ltf,
		"time_cycle":     formatCycleLabel(sig.Htf, sig.Ltf),
		"direction":      strings.ToUpper(sig.Direction),
		"status":         sig.Status,
		"quarter_info":   sig.QuarterInfo,
		"ssmt_result":    sig.SSMTResult,
		"entry":          sig.EntryPrice,
		"sl":             sig.StopLoss,
		"tp":             sig.TakeProfit,
		"rr":             sig.RiskReward,
		"eval_status":    sig.SetupEvalStatus,
		"eval_r":         math.Round(sig.SetupEvalRLower*100) / 100,
		"eval_note":      sig.SetupEvalNote,
		"time_wib":       sig.PublishedAt.In(e.wib).Format("2006-01-02 15:04 WIB"),
		"time_ny":        sig.PublishedAt.In(timezone.NY).Format("2006-01-02 15:04 NY"),
		"summary":        trimRunes(strings.TrimSpace(sig.Summary), 800),
		"next_action":    trimRunes(strings.TrimSpace(sig.NextAction), 400),
	}
	if j := strings.TrimSpace(sig.HtfSweepJSON); j != "" {
		res["htf_context_json"] = trimRunes(j, maxSignalJSONRunes)
	}
	if j := strings.TrimSpace(sig.CisdJSON); j != "" {
		res["cisd_json"] = trimRunes(j, maxSignalJSONRunes)
	}
	return res, false, nil
}

func (e *discord3ToolExecutor) toolGetSupportedPairs(ctx context.Context, rawArgs string) (any, bool, error) {
	var args struct {
		Query string `json:"query"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &args)
	q := strings.ToUpper(strings.TrimSpace(args.Query))

	pairs, cacheHit, err := e.loadSupportedPairs(ctx)
	if err != nil {
		return nil, cacheHit, err
	}
	if len(pairs) == 0 {
		return map[string]any{"ok": true, "count": 0, "pairs": []any{}}, cacheHit, nil
	}

	out := make([]map[string]any, 0, len(pairs))
	for _, p := range pairs {
		if q != "" {
			if !strings.Contains(strings.ToUpper(p.Symbol), q) &&
				!strings.Contains(strings.ToUpper(p.DisplayName), q) &&
				!strings.Contains(strings.ToUpper(p.Aliases), q) {
				continue
			}
		}
		out = append(out, map[string]any{
			"symbol": p.Symbol,
			"name":   p.DisplayName,
			"feed":   p.FeedSource,
		})
		if len(out) >= 30 {
			break
		}
	}
	return map[string]any{
		"ok":    true,
		"count": len(out),
		"pairs": out,
	}, cacheHit, nil
}

func formatCycleLabel(htf, ltf string) string {
	cycle, ok := ila3.CycleForHTF(htf)
	if !ok {
		tf := strings.Trim(strings.TrimSpace(htf)+"/"+strings.TrimSpace(ltf), "/")
		if tf == "" {
			return "-"
		}
		return tf
	}
	pair := ila3.CycleSpec[cycle]
	switch cycle {
	case ila3.CycleYearly:
		return fmt.Sprintf("Yearly (1 tahun, %s/%s)", pair[0], pair[1])
	case ila3.CycleQuarterly:
		return fmt.Sprintf("Quarterly (1 kuartal, %s/%s)", pair[0], pair[1])
	case ila3.CycleMonthly:
		return fmt.Sprintf("Monthly (1 bulan, %s/%s)", pair[0], pair[1])
	case ila3.CycleWeekly:
		return fmt.Sprintf("Weekly (1 minggu, %s/%s)", pair[0], pair[1])
	case ila3.CycleDaily:
		return fmt.Sprintf("Daily (24 jam, %s/%s)", pair[0], pair[1])
	case ila3.Cycle90M:
		return fmt.Sprintf("90M (durasi 6 jam, %s/%s)", pair[0], pair[1])
	case ila3.CycleMicro:
		return fmt.Sprintf("Micro (durasi 90 menit, %s/%s)", pair[0], pair[1])
	default:
		return fmt.Sprintf("%s (%s/%s)", cycle, pair[0], pair[1])
	}
}

func normalizeDiscordTimeframe(raw string) (canonical string, tvInput string, err error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "1M" {
		return "", "", fmt.Errorf("timeframe '1M' ambigu (di TradingView 1M = Monthly/1 bulan, di feed 1m = 1 menit); gunakan 'MN' untuk Monthly atau 'M1' untuk 1 menit")
	}
	u := strings.ToUpper(trimmed)
	switch u {
	case "3M":
		return "", "", fmt.Errorf("timeframe '3M' ambigu (di TradingView 3M = Quarterly/3 bulan, di feed 3M = 3 menit); gunakan 'Q' untuk Quarterly (3 bulan) atau 'M5'/'M1' untuk menit")
	case "Q", "Q1", "QUARTERLY", "3MO":
		return ila3.TFQuarterly, "Q", nil
	case "MN", "MN1", "MONTHLY", "1MO":
		return ila3.TFMonthly, "MN", nil
	case "W", "W1", "1W", "WEEKLY":
		return ila3.TFWeekly, "W", nil
	case "D", "D1", "1D", "DAILY":
		return ila3.TFDaily, "D1", nil
	case "H4", "4H", "240", "240M":
		return ila3.TFH4, "H4", nil
	case "H1", "1H", "60", "60M":
		return ila3.TFH1, "H1", nil
	case "M15", "15M", "15":
		return ila3.TFM15, "M15", nil
	case "M5", "5M", "5":
		return ila3.TFM5, "M5", nil
	case "M1", "1M", "1":
		return ila3.TFM1, "M1", nil
	default:
		return "", "", fmt.Errorf("timeframe '%s' tidak didukung; gunakan Q, MN, W, D, H4, H1, M15, M5, atau M1", raw)
	}
}

func timeframeDuration(canonTF string) time.Duration {
	switch strings.ToUpper(strings.TrimSpace(canonTF)) {
	case ila3.TFM1:
		return time.Minute
	case ila3.TFM5:
		return 5 * time.Minute
	case ila3.TFM15:
		return 15 * time.Minute
	case ila3.TFH1:
		return time.Hour
	case ila3.TFH4:
		return 4 * time.Hour
	case ila3.TFDaily:
		return 24 * time.Hour
	case ila3.TFWeekly:
		return 7 * 24 * time.Hour
	case ila3.TFMonthly:
		return 30 * 24 * time.Hour
	case ila3.TFQuarterly:
		return 90 * 24 * time.Hour
	default:
		return 15 * time.Minute
	}
}

func parseWIBTime(raw string, loc *time.Location) (time.Time, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return time.Time{}, false
	}
	for _, layout := range []string{"2006-01-02 15:04", "2006-01-02T15:04", "2006-01-02 15:04:05", "2006-01-02"} {
		if parsed, err := time.ParseInLocation(layout, s, loc); err == nil {
			return parsed, true
		}
	}
	return time.Time{}, false
}

func sliceCandlesUpTo(candles []market.Candle, cutoff time.Time, maxKeep int) []market.Candle {
	cutoffUnix := cutoff.UTC().Unix()
	end := len(candles)
	for end > 0 && candles[end-1].Time > cutoffUnix {
		end--
	}
	start := 0
	if maxKeep > 0 && end > maxKeep {
		start = end - maxKeep
	}
	return candles[start:end]
}

func estimateHistoricalFetchLimit(canonTF string, around, now time.Time, reqLimit int) int {
	barDur := timeframeDuration(canonTF)
	age := now.UTC().Sub(around.UTC())
	if age < 0 {
		age = 0
	}
	barsBack := int(age/barDur) + reqLimit + 40
	if barsBack < 120 {
		barsBack = 120
	}
	if barsBack > discordHistoricalFetchCap {
		barsBack = discordHistoricalFetchCap
	}
	return barsBack
}

func selectCandleWindow(candles []market.Candle, around time.Time, hasAround bool, limit int) []market.Candle {
	if len(candles) <= limit {
		return candles
	}
	if !hasAround {
		return candles[len(candles)-limit:]
	}
	bestIdx := len(candles) - 1
	bestDiff := time.Duration(math.MaxInt64)
	for i, c := range candles {
		diff := time.Unix(c.Time, 0).UTC().Sub(around)
		if diff < 0 {
			diff = -diff
		}
		if diff < bestDiff {
			bestDiff = diff
			bestIdx = i
		}
	}
	start := bestIdx - limit/2
	if start < 0 {
		start = 0
	}
	end := start + limit
	if end > len(candles) {
		end = len(candles)
		start = end - limit
		if start < 0 {
			start = 0
		}
	}
	return candles[start:end]
}

func candleCloseTime(open time.Time, canonTF string) time.Time {
	switch strings.ToUpper(strings.TrimSpace(canonTF)) {
	case ila3.TFMonthly:
		return open.UTC().AddDate(0, 1, 0)
	case ila3.TFQuarterly:
		return open.UTC().AddDate(0, 3, 0)
	default:
		return open.UTC().Add(timeframeDuration(canonTF))
	}
}

func toIndicatorCandles(src []market.Candle, canonTF string, now time.Time) []indicators.Candle {
	out := make([]indicators.Candle, len(src))
	lastIdx := len(src) - 1
	nowUTC := now.UTC()
	for i, c := range src {
		ts := time.Unix(c.Time, 0).UTC()
		isClosed := i < lastIdx
		if !isClosed {
			isClosed = !nowUTC.Before(candleCloseTime(ts, canonTF))
		}
		out[i] = indicators.Candle{
			Timestamp: ts,
			Open:      c.Open,
			High:      c.High,
			Low:       c.Low,
			Close:     c.Close,
			Volume:    c.Volume,
			IsClosed:  isClosed,
		}
	}
	return out
}
