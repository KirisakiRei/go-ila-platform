package discordbot

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"ila-strategy/ila"
	"ila-strategy/indicators"

	"ila/backend/internal/assistant"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
)

const (
	discordToolTimeout        = 8 * time.Second
	discordCandleFetchLimit   = 40
	discordHistoricalFetchCap = 600
	candleCacheTTL            = 45 * time.Second
	signalsCacheTTL           = 20 * time.Second
	recapCacheTTL             = 30 * time.Second
	pairsCacheTTL             = 5 * time.Minute
	recapMaxRangeDays         = 93
	recapMaxDetailCalls       = 30
)

// CandleFetcher mengambil riwayat candle pasar dari feed TradingView / bursa.
type CandleFetcher func(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error)

// PairCatalog menyediakan daftar pair & feed resmi publik dari database.
type PairCatalog interface {
	ListPairs(ctx context.Context, filter repository.PairFilter) ([]model.TradingPair, error)
}

// SignalDetailLookup adalah ekstensi opsional SignalLookup untuk mengambil detail sinyal penuh by signal_id.
type SignalDetailLookup interface {
	SignalLookup
	FindSignalBySignalID(ctx context.Context, signalID string) (*model.Signal, error)
}

// SignalRecapRangeLookup adalah ekstensi opsional SignalLookup untuk mengambil seluruh
// sinyal Discord pada rentang tanggal trading inklusif (startDateWIB..endDateWIB) dari DB.
type SignalRecapRangeLookup interface {
	SignalLookup
	ListForRecapDateRange(ctx context.Context, startDateWIB, endDateWIB string) ([]repository.DiscordBroadcastView, error)
}

type discordToolExecutor struct {
	signals      SignalLookup
	candles      CandleFetcher
	pairs        PairCatalog
	candleCache  *boundedTTLCache[[]market.Candle]
	signalsCache *boundedTTLCache[[]repository.DiscordBroadcastView]
	recapCache   *boundedTTLCache[[]repository.DiscordBroadcastView]
	pairsCache   *boundedTTLCache[[]model.TradingPair]
	evaluator    *ila.Evaluator
	wib          *time.Location
	now          func() time.Time
}

func newDiscordToolExecutor(signals SignalLookup, candles CandleFetcher, pairs PairCatalog, wib *time.Location, now func() time.Time) *discordToolExecutor {
	if wib == nil {
		wib = timezone.WIB
	}
	if now == nil {
		now = time.Now
	}
	return &discordToolExecutor{
		signals:      signals,
		candles:      candles,
		pairs:        pairs,
		candleCache:  newBoundedTTLCache[[]market.Candle](candleCacheTTL, 64, 7*time.Second, now),
		signalsCache: newBoundedTTLCache[[]repository.DiscordBroadcastView](signalsCacheTTL, 8, 5*time.Second, now),
		recapCache:   newBoundedTTLCache[[]repository.DiscordBroadcastView](recapCacheTTL, 16, 6*time.Second, now),
		pairsCache:   newBoundedTTLCache[[]model.TradingPair](pairsCacheTTL, 2, 5*time.Second, now),
		evaluator:    ila.NewEvaluator(),
		wib:          wib,
		now:          now,
	}
}

// discordToolDefinitions mengembalikan 6 tool read-only publik dengan urutan deterministik
// agar blok system + tools ramah prompt prefix caching.
func discordToolDefinitions() []assistant.ToolDefinition {
	return []assistant.ToolDefinition{
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "get_signals_recap",
				Description: "Rekap performa resmi sinyal #ila-signals (total call, TP, SL, Running, winrate %, total Net R, breakdown per tanggal & per pair, serta opsional daftar call) dalam 1 kali panggil untuk periode harian, mingguan, bulanan, atau rentang tanggal custom. WAJIB digunakan untuk semua pertanyaan performa/rekap harian, minggu ini, minggu lalu, bulan ini, bulan lalu, atau detail rekap.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"period": {"type": "string", "enum": ["daily", "weekly", "monthly", "custom"], "description": "Jenis periode rekap (default weekly bila kosong)."},
						"offset": {"type": "integer", "description": "Geser periode: 0 = periode berjalan (hari ini/minggu ini/bulan ini), -1 = kemarin/minggu lalu/bulan lalu (batas -12..0)."},
						"date": {"type": "string", "description": "Tanggal acuan opsional format YYYY-MM-DD (untuk daily atau memilih minggu/bulan tertentu)."},
						"month": {"type": "string", "description": "Filter bulan tertentu format YYYY-MM, mis. 2026-12 (otomatis mode monthly)."},
						"date_from": {"type": "string", "description": "Tanggal awal inklusif format YYYY-MM-DD (mode custom, maks rentang 93 hari)."},
						"date_to": {"type": "string", "description": "Tanggal akhir inklusif format YYYY-MM-DD (mode custom)."},
						"symbol": {"type": "string", "description": "Filter simbol pair opsional, mis. XAUUSD, BTCUSDT, EURUSD."},
						"include_details": {"type": "boolean", "description": "Set true hanya bila user meminta rincian daftar call (maks 30 call terbaru di periode tersebut). Default false."}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "get_channel_signals",
				Description: "Membaca daftar call terbaru di #ila-signals (maks 15 call terakhir) beserta label Time Cycle resmi. Untuk rekap/performa harian, mingguan, atau bulanan, gunakan get_signals_recap (jangan memanggil get_channel_signals berulang per tanggal).",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"status": {"type": "string", "enum": ["ALL", "TP", "SL", "RUNNING"], "description": "Filter status evaluasi call (default ALL)"},
						"symbol": {"type": "string", "description": "Filter simbol pair opsional, mis. XAUUSD, BTCUSDT, EURUSD"},
						"date_wib": {"type": "string", "description": "Filter tanggal trading (YYYY-MM-DD) opsional; rujuk available_dates dari hasil tool bila ingin cek hari lain"},
						"limit": {"type": "integer", "description": "Maksimal baris hasil (default 10, maks 15)"}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "get_signal_detail",
				Description: "Mengambil detail penuh satu sinyal #ila-signals (Summary, HtfSweep, Cisd, Entry/SL/TP, Time Cycle resmi, waktu WIB & NY).",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"call_number": {"type": "integer", "description": "Nomor urutan harian call, mis. 3 untuk Call #03"},
						"date_wib": {"type": "string", "description": "Tanggal WIB format YYYY-MM-DD bila mencari nomor call di hari tertentu"},
						"signal_id": {"type": "string", "description": "ID sinyal opsional jika sudah diketahui"},
						"symbol": {"type": "string", "description": "Filter simbol opsional untuk mengambil call terbaru pair tersebut"}
					}
				}`),
			},
		},
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "fetch_chart_candles",
				Description: "Menarik candle OHLC pasar nyata (waktu WIB & NY, O/H/L/C, arah candle) untuk verifikasi setup, penyebab SL/TP, atau cross-check gambar chart. PENTING: untuk label TradingView 3M (3 bulan/Quarterly) WAJIB pakai Q, untuk 1M (1 bulan/Monthly) WAJIB pakai MN.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair, mis. XAUUSD, BTCUSDT, EURUSD, USTEC"},
						"timeframe": {"type": "string", "enum": ["Q", "MN", "W", "D", "H4", "H1", "M15", "M5", "M1"], "description": "Timeframe kanonik. Q=Quarterly (TradingView 3M), MN=Monthly (TradingView 1M), W=Weekly, D=Daily, H4, H1, M15, M5, M1."},
						"feed": {"type": "string", "description": "Sumber feed opsional (mis. FOREXCOM, BINANCE, OANDA); kosong = otomatis dari katalog"},
						"around_time_wib": {"type": "string", "description": "Fokus jendela candle sekitar waktu WIB format YYYY-MM-DD HH:MM"},
						"limit": {"type": "integer", "description": "Jumlah candle (default 25, maks 40)"}
					},
					"required": ["symbol", "timeframe"]
				}`),
			},
		},
		{
			Type: "function",
			Function: assistant.ToolFunctionSchema{
				Name:        "evaluate_ila2_setup",
				Description: "Menjalankan evaluator matematis New ILA 2.0 asli pada candle pasar real untuk pasangan HTF->LTF tertentu. Mengembalikan verdict Key Level IRL/ERL, C2 Closure, C3 cycle NY, dan CISD LTF.",
				Parameters: json.RawMessage(`{
					"type": "object",
					"properties": {
						"symbol": {"type": "string", "description": "Simbol pair, mis. XAUUSD, BTCUSDT, EURUSD"},
						"htf": {"type": "string", "enum": ["Q", "MN", "W", "D", "H4", "H1", "M15"], "description": "HTF sesuai tabel Time Cycle ILA 2.0 (Q=Quarterly/3M, MN=Monthly/1M, W, D, H4, H1, M15). LTF ditentukan otomatis."},
						"feed": {"type": "string", "description": "Sumber feed opsional; kosong = otomatis dari katalog"}
					},
					"required": ["symbol", "htf"]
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

func (e *discordToolExecutor) Execute(ctx context.Context, name, rawArgs string) toolExecResult {
	toolCtx, cancel := context.WithTimeout(ctx, discordToolTimeout)
	defer cancel()

	var (
		out      any
		cacheHit bool
		err      error
	)

	switch strings.TrimSpace(name) {
	case "get_signals_recap":
		out, cacheHit, err = e.toolGetSignalsRecap(toolCtx, rawArgs)
	case "get_channel_signals":
		out, cacheHit, err = e.toolGetChannelSignals(toolCtx, rawArgs)
	case "get_signal_detail":
		out, cacheHit, err = e.toolGetSignalDetail(toolCtx, rawArgs)
	case "fetch_chart_candles":
		out, cacheHit, err = e.toolFetchChartCandles(toolCtx, rawArgs)
	case "evaluate_ila2_setup":
		out, cacheHit, err = e.toolEvaluateILA2Setup(toolCtx, rawArgs)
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

func (e *discordToolExecutor) loadRecentSignals(ctx context.Context) ([]repository.DiscordBroadcastView, bool, error) {
	if e.signals == nil {
		return nil, false, fmt.Errorf("sumber data sinyal #ila-signals tidak tersedia")
	}
	return e.signalsCache.GetOrLoad(ctx, "recent|50", func(lctx context.Context) ([]repository.DiscordBroadcastView, error) {
		return e.signals.ListRecent(lctx, 50)
	})
}

func (e *discordToolExecutor) loadSignalsByDateRange(ctx context.Context, startDate, endDate string) ([]repository.DiscordBroadcastView, bool, string, error) {
	if e.signals == nil {
		return nil, false, "", fmt.Errorf("sumber data sinyal #ila-signals tidak tersedia")
	}
	if rangeRepo, ok := e.signals.(SignalRecapRangeLookup); ok {
		key := fmt.Sprintf("range|%s|%s", startDate, endDate)
		rows, hit, err := e.recapCache.GetOrLoad(ctx, key, func(lctx context.Context) ([]repository.DiscordBroadcastView, error) {
			return rangeRepo.ListForRecapDateRange(lctx, startDate, endDate)
		})
		return rows, hit, "db_range", err
	}
	// Fallback aman bila SignalLookup hanya mengimplementasikan ListRecent (mis. test lama).
	recent, hit, err := e.loadRecentSignals(ctx)
	if err != nil {
		return nil, hit, "recent_fallback", err
	}
	filtered := make([]repository.DiscordBroadcastView, 0, len(recent))
	for _, r := range recent {
		if r.SentDate >= startDate && r.SentDate <= endDate {
			filtered = append(filtered, r)
		}
	}
	sort.Slice(filtered, func(i, j int) bool {
		return filtered[i].SentAt.Before(filtered[j].SentAt)
	})
	return filtered, hit, "recent_fallback", nil
}

func (e *discordToolExecutor) loadSupportedPairs(ctx context.Context) ([]model.TradingPair, bool, error) {
	if e.pairs == nil {
		return nil, false, nil
	}
	return e.pairsCache.GetOrLoad(ctx, "pairs|enabled", func(lctx context.Context) ([]model.TradingPair, error) {
		return e.pairs.ListPairs(lctx, repository.PairFilter{OnlyEnabled: true})
	})
}

func (e *discordToolExecutor) resolvePairAndFeed(ctx context.Context, rawSymbol, rawFeed string) (string, string) {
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

func (e *discordToolExecutor) fetchCandlesCached(ctx context.Context, symbol, feed, tf string, limit int) ([]market.Candle, bool, error) {
	if e.candles == nil {
		return nil, false, fmt.Errorf("layanan tarik candle pasar belum aktif")
	}
	key := fmt.Sprintf("%s|%s|%s|%d", symbol, feed, tf, limit)
	return e.candleCache.GetOrLoad(ctx, key, func(lctx context.Context) ([]market.Candle, error) {
		return e.candles(lctx, symbol, feed, tf, limit)
	})
}

func (e *discordToolExecutor) toolGetChannelSignals(ctx context.Context, rawArgs string) (any, bool, error) {
	var args struct {
		Status  string `json:"status"`
		Symbol  string `json:"symbol"`
		DateWIB string `json:"date_wib"`
		Limit   int    `json:"limit"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &args)

	statusFilter := strings.ToUpper(strings.TrimSpace(args.Status))
	if statusFilter == "" {
		statusFilter = "ALL"
	}
	symFilter := strings.ToUpper(strings.TrimSpace(args.Symbol))
	dateFilter := strings.TrimSpace(args.DateWIB)
	limit := args.Limit
	if limit <= 0 {
		limit = 10
	}
	if limit > 15 {
		limit = 15
	}

	rows, cacheHit, err := e.loadRecentSignals(ctx)
	if err != nil {
		return nil, cacheHit, err
	}

	now := e.now()
	todayWIB := timezone.TradingDayKey(now)
	items := make([]map[string]any, 0, limit)
	availableDates := make([]string, 0, 15)
	seenDates := make(map[string]struct{}, 15)
	var (
		tpCount  int
		slCount  int
		runCount int
		todayCnt int
		netR     float64
	)

	for _, row := range rows {
		if row.SentDate != "" {
			if _, seen := seenDates[row.SentDate]; !seen && len(availableDates) < 15 {
				seenDates[row.SentDate] = struct{}{}
				availableDates = append(availableDates, row.SentDate)
			}
		}
		if row.SentDate == todayWIB {
			todayCnt++
		}
		st := normalizeEvalStatus(row.EvalStatus, row.OutcomeStatus)
		if statusFilter != "ALL" && st != statusFilter {
			continue
		}
		if symFilter != "" && !strings.Contains(strings.ToUpper(row.Symbol), symFilter) {
			continue
		}
		if dateFilter != "" && row.SentDate != dateFilter {
			continue
		}

		switch st {
		case "TP":
			tpCount++
			netR += row.EvalRLower
		case "SL":
			slCount++
			netR += row.EvalRLower
		default:
			runCount++
		}

		if len(items) < limit {
			callLabel := "Call"
			if row.DailySeq > 0 {
				callLabel = fmt.Sprintf("Call #%02d", row.DailySeq)
			}
			items = append(items, map[string]any{
				"call":        callLabel,
				"call_number": row.DailySeq,
				"signal_id":   row.SignalID,
				"date_wib":    row.SentDate,
				"time_wib":    row.SentAt.In(e.wib).Format("2006-01-02 15:04 WIB"),
				"time_ny":     row.SentAt.In(timezone.NY).Format("2006-01-02 15:04 NY"),
				"symbol":      row.Symbol,
				"feed":        row.FeedSource,
				"direction":   strings.ToUpper(row.Direction),
				"htf":         row.Htf,
				"ltf":         row.Ltf,
				"time_cycle":  formatCycleLabel(row.Htf, row.Ltf),
				"strategy":    row.StrategyVersion,
				"entry":       row.EntryPrice,
				"sl":          row.StopLoss,
				"tp":          row.TakeProfit,
				"rr":          row.RiskReward,
				"status":      st,
				"outcome_r":   math.Round(row.EvalRLower*100) / 100,
			})
		}
	}

	return map[string]any{
		"ok":              true,
		"today_wib":       todayWIB,
		"today_ny":        now.In(timezone.NY).Format("2006-01-02 15:04 NY"),
		"date_basis":      "trading_day_ny_1800_reset",
		"today_calls":     todayCnt,
		"total_loaded":    len(rows),
		"available_dates": availableDates,
		"matched_total":   tpCount + slCount + runCount,
		"summary": map[string]any{
			"tp":      tpCount,
			"sl":      slCount,
			"running": runCount,
			"net_r":   math.Round(netR*100) / 100,
		},
		"calls": items,
	}, cacheHit, nil
}

type recapRangeArgs struct {
	Period         string `json:"period"`
	Offset         int    `json:"offset"`
	Date           string `json:"date"`
	Month          string `json:"month"`
	DateFrom       string `json:"date_from"`
	DateTo         string `json:"date_to"`
	Symbol         string `json:"symbol"`
	IncludeDetails bool   `json:"include_details"`
}

func resolveRecapDateRange(now time.Time, args recapRangeArgs) (period, startDate, endDate string, clamped bool) {
	todayStr := timezone.TradingDayKey(now)
	todayDate, err := time.Parse("2006-01-02", todayStr)
	if err != nil {
		todayDate = now.In(timezone.WIB)
		todayStr = todayDate.Format("2006-01-02")
	}

	offset := args.Offset
	if offset < -12 {
		offset = -12
	}
	if offset > 0 {
		offset = 0
	}

	rawPeriod := strings.ToLower(strings.TrimSpace(args.Period))
	rawFrom := strings.TrimSpace(args.DateFrom)
	rawTo := strings.TrimSpace(args.DateTo)
	rawMonth := strings.TrimSpace(args.Month)
	rawDate := strings.TrimSpace(args.Date)

	if rawFrom != "" || rawTo != "" || rawPeriod == "custom" {
		startT, errFrom := time.Parse("2006-01-02", rawFrom)
		endT, errTo := time.Parse("2006-01-02", rawTo)
		switch {
		case errFrom == nil && errTo == nil:
		case errFrom == nil:
			endT = startT
		case errTo == nil:
			startT = endT
		default:
			startT = todayDate.AddDate(0, 0, -6)
			endT = todayDate
		}
		if startT.After(endT) {
			startT, endT = endT, startT
		}
		if int(endT.Sub(startT).Hours()/24)+1 > recapMaxRangeDays {
			startT = endT.AddDate(0, 0, -(recapMaxRangeDays - 1))
			clamped = true
		}
		return "custom", startT.Format("2006-01-02"), endT.Format("2006-01-02"), clamped
	}

	if rawMonth != "" {
		if mT, errM := time.Parse("2006-01", rawMonth); errM == nil {
			first := time.Date(mT.Year(), mT.Month(), 1, 0, 0, 0, 0, time.UTC)
			last := first.AddDate(0, 1, -1)
			return "monthly", first.Format("2006-01-02"), last.Format("2006-01-02"), false
		}
	}

	if rawPeriod == "" {
		if rawDate != "" {
			rawPeriod = "daily"
		} else {
			rawPeriod = "weekly"
		}
	}

	anchor := todayDate
	if parsedDate, errD := time.Parse("2006-01-02", rawDate); errD == nil {
		anchor = parsedDate
	}

	switch rawPeriod {
	case "daily":
		target := anchor
		if rawDate == "" && offset != 0 {
			target = todayDate.AddDate(0, 0, offset)
		}
		d := target.Format("2006-01-02")
		return "daily", d, d, false
	case "monthly":
		baseMonth := time.Date(anchor.Year(), anchor.Month(), 1, 0, 0, 0, 0, time.UTC)
		if rawDate == "" && offset != 0 {
			baseMonth = baseMonth.AddDate(0, offset, 0)
		}
		last := baseMonth.AddDate(0, 1, -1)
		return "monthly", baseMonth.Format("2006-01-02"), last.Format("2006-01-02"), false
	default:
		target := anchor
		if rawDate == "" && offset != 0 {
			target = todayDate.AddDate(0, 0, offset*7)
		}
		daysSinceMonday := (int(target.Weekday()) + 6) % 7
		monday := target.AddDate(0, 0, -daysSinceMonday)
		sunday := monday.AddDate(0, 0, 6)
		return "weekly", monday.Format("2006-01-02"), sunday.Format("2006-01-02"), false
	}
}

func (e *discordToolExecutor) toolGetSignalsRecap(ctx context.Context, rawArgs string) (any, bool, error) {
	var args recapRangeArgs
	_ = json.Unmarshal([]byte(rawArgs), &args)

	now := e.now()
	period, startDate, endDate, clamped := resolveRecapDateRange(now, args)
	rows, cacheHit, source, err := e.loadSignalsByDateRange(ctx, startDate, endDate)
	if err != nil {
		return nil, cacheHit, err
	}

	symFilter := strings.ToUpper(strings.TrimSpace(args.Symbol))

	type dailyAgg struct {
		Date    string
		Total   int
		TP      int
		SL      int
		NoEntry int
		Running int
		NetR    float64
		PairSet map[string]struct{}
		Pairs   []string
	}
	type pairAgg struct {
		Symbol  string
		Total   int
		TP      int
		SL      int
		NoEntry int
		Running int
		NetR    float64
	}

	dailyMap := make(map[string]*dailyAgg)
	pairMap := make(map[string]*pairAgg)
	var (
		totalCalls   int
		tpCount      int
		slCount      int
		noEntryCount int
		runCount     int
		netR         float64
		matched      []repository.DiscordBroadcastView
	)

	for _, row := range rows {
		if symFilter != "" && !strings.Contains(strings.ToUpper(row.Symbol), symFilter) {
			continue
		}
		matched = append(matched, row)
		totalCalls++

		st := normalizeEvalStatus(row.EvalStatus, row.OutcomeStatus)
		rVal := resolveRecapOutcomeR(st, row.EvalRLower, row.RiskReward)
		switch st {
		case model.EvalTP:
			tpCount++
			netR += rVal
		case model.EvalSL:
			slCount++
			netR += rVal
		case model.EvalNoEntry:
			noEntryCount++
		default:
			runCount++
		}

		dKey := row.SentDate
		if dKey == "" {
			dKey = timezone.TradingDayKey(row.SentAt)
		}
		da, ok := dailyMap[dKey]
		if !ok {
			da = &dailyAgg{Date: dKey, PairSet: make(map[string]struct{})}
			dailyMap[dKey] = da
		}
		da.Total++
		switch st {
		case model.EvalTP:
			da.TP++
			da.NetR += rVal
		case model.EvalSL:
			da.SL++
			da.NetR += rVal
		case model.EvalNoEntry:
			da.NoEntry++
		default:
			da.Running++
		}
		sym := strings.ToUpper(strings.TrimSpace(row.Symbol))
		if sym != "" {
			if _, seen := da.PairSet[sym]; !seen {
				da.PairSet[sym] = struct{}{}
				da.Pairs = append(da.Pairs, sym)
			}
		}

		pa, ok := pairMap[sym]
		if !ok {
			pa = &pairAgg{Symbol: sym}
			pairMap[sym] = pa
		}
		pa.Total++
		switch st {
		case model.EvalTP:
			pa.TP++
			pa.NetR += rVal
		case model.EvalSL:
			pa.SL++
			pa.NetR += rVal
		case model.EvalNoEntry:
			pa.NoEntry++
		default:
			pa.Running++
		}
	}

	dailyDates := make([]string, 0, len(dailyMap))
	for d := range dailyMap {
		dailyDates = append(dailyDates, d)
	}
	sort.Strings(dailyDates)
	dailyBreakdown := make([]map[string]any, 0, len(dailyDates))
	for _, d := range dailyDates {
		da := dailyMap[d]
		sort.Strings(da.Pairs)
		item := map[string]any{
			"date":    da.Date,
			"total":   da.Total,
			"tp":      da.TP,
			"sl":      da.SL,
			"running": da.Running,
			"net_r":   math.Round(da.NetR*100) / 100,
			"pairs":   da.Pairs,
		}
		if da.NoEntry > 0 {
			item["no_entry"] = da.NoEntry
		}
		dailyBreakdown = append(dailyBreakdown, item)
	}

	pairList := make([]*pairAgg, 0, len(pairMap))
	for _, pa := range pairMap {
		pairList = append(pairList, pa)
	}
	sort.Slice(pairList, func(i, j int) bool {
		if pairList[i].Total != pairList[j].Total {
			return pairList[i].Total > pairList[j].Total
		}
		return pairList[i].Symbol < pairList[j].Symbol
	})
	pairBreakdown := make([]map[string]any, 0, len(pairList))
	for _, pa := range pairList {
		pClosed := pa.TP + pa.SL
		pWR := 0.0
		if pClosed > 0 {
			pWR = math.Round(float64(pa.TP)/float64(pClosed)*1000) / 10
		}
		item := map[string]any{
			"symbol":      pa.Symbol,
			"total":       pa.Total,
			"tp":          pa.TP,
			"sl":          pa.SL,
			"running":     pa.Running,
			"winrate_pct": pWR,
			"net_r":       math.Round(pa.NetR*100) / 100,
		}
		if pa.NoEntry > 0 {
			item["no_entry"] = pa.NoEntry
		}
		pairBreakdown = append(pairBreakdown, item)
	}

	closed := tpCount + slCount
	winrate := 0.0
	if closed > 0 {
		winrate = math.Round(float64(tpCount)/float64(closed)*1000) / 10
	}

	out := map[string]any{
		"ok":          true,
		"period":      period,
		"date_from":   startDate,
		"date_to":     endDate,
		"today_wib":   timezone.TradingDayKey(now),
		"date_basis":  "trading_day_ny_1800_reset",
		"source":      source,
		"active_days": len(dailyBreakdown),
		"summary": map[string]any{
			"total_calls": totalCalls,
			"closed":      closed,
			"tp":          tpCount,
			"sl":          slCount,
			"no_entry":    noEntryCount,
			"running":     runCount,
			"winrate_pct": winrate,
			"net_r":       math.Round(netR*100) / 100,
		},
		"daily_breakdown": dailyBreakdown,
		"pair_breakdown":  pairBreakdown,
	}
	if clamped {
		out["range_clamped_max_days"] = recapMaxRangeDays
	}
	if symFilter != "" {
		out["symbol_filter"] = symFilter
	}

	if args.IncludeDetails {
		detailsTruncated := false
		slice := matched
		if len(slice) > recapMaxDetailCalls {
			// Ambil 30 call terbaru pada periode tersebut.
			slice = slice[len(slice)-recapMaxDetailCalls:]
			detailsTruncated = true
		}
		calls := make([]map[string]any, 0, len(slice))
		for _, row := range slice {
			st := normalizeEvalStatus(row.EvalStatus, row.OutcomeStatus)
			rVal := resolveRecapOutcomeR(st, row.EvalRLower, row.RiskReward)
			callLabel := "Call"
			if row.DailySeq > 0 {
				callLabel = fmt.Sprintf("Call #%02d", row.DailySeq)
			}
			calls = append(calls, map[string]any{
				"call":       callLabel,
				"signal_id":  row.SignalID,
				"date_wib":   row.SentDate,
				"time_wib":   row.SentAt.In(e.wib).Format("2006-01-02 15:04 WIB"),
				"symbol":     row.Symbol,
				"direction":  strings.ToUpper(row.Direction),
				"time_cycle": formatCycleLabel(row.Htf, row.Ltf),
				"entry":      row.EntryPrice,
				"sl":         row.StopLoss,
				"tp":         row.TakeProfit,
				"rr":         row.RiskReward,
				"status":     st,
				"outcome_r":  math.Round(rVal*100) / 100,
			})
		}
		out["calls"] = calls
		if detailsTruncated {
			out["details_truncated"] = true
			out["details_limit"] = recapMaxDetailCalls
		}
	}

	return out, cacheHit, nil
}

func (e *discordToolExecutor) toolGetSignalDetail(ctx context.Context, rawArgs string) (any, bool, error) {
	var args struct {
		CallNumber int    `json:"call_number"`
		DateWIB    string `json:"date_wib"`
		SignalID   string `json:"signal_id"`
		Symbol     string `json:"symbol"`
	}
	_ = json.Unmarshal([]byte(rawArgs), &args)

	rows, cacheHit, err := e.loadRecentSignals(ctx)
	if err != nil {
		return nil, cacheHit, err
	}

	var matched *repository.DiscordBroadcastView
	symFilter := strings.ToUpper(strings.TrimSpace(args.Symbol))
	dateFilter := strings.TrimSpace(args.DateWIB)
	sigID := strings.TrimSpace(args.SignalID)

	for i := range rows {
		r := &rows[i]
		if sigID != "" && r.SignalID == sigID {
			matched = r
			break
		}
		if args.CallNumber > 0 && r.DailySeq != args.CallNumber {
			continue
		}
		if dateFilter != "" && r.SentDate != dateFilter {
			continue
		}
		if symFilter != "" && !strings.Contains(strings.ToUpper(r.Symbol), symFilter) {
			continue
		}
		if args.CallNumber > 0 || symFilter != "" || dateFilter != "" {
			matched = r
			break
		}
	}
	if matched == nil && sigID == "" && len(rows) > 0 {
		matched = &rows[0]
	}

	targetSigID := sigID
	if matched != nil && targetSigID == "" {
		targetSigID = matched.SignalID
	}
	if targetSigID == "" {
		return map[string]any{"ok": false, "error": "sinyal yang diminta tidak ditemukan di riwayat #ila-signals"}, cacheHit, nil
	}

	var sig *model.Signal
	if detailRepo, ok := e.signals.(SignalDetailLookup); ok {
		sig, err = detailRepo.FindSignalBySignalID(ctx, targetSigID)
		if err != nil {
			return nil, cacheHit, err
		}
	}
	if sig == nil && matched != nil && matched.MessageID != "" {
		sig, _ = e.signals.FindSignalByBroadcastMessageID(ctx, matched.MessageID)
	}
	if matched == nil && sig == nil {
		return map[string]any{"ok": false, "error": "sinyal yang diminta tidak ditemukan di riwayat #ila-signals"}, cacheHit, nil
	}
	res := map[string]any{
		"ok":        true,
		"signal_id": targetSigID,
	}
	if matched != nil {
		res["call"] = fmt.Sprintf("Call #%02d", matched.DailySeq)
		res["date_wib"] = matched.SentDate
		res["time_wib"] = matched.SentAt.In(e.wib).Format("2006-01-02 15:04 WIB")
		res["time_ny"] = matched.SentAt.In(timezone.NY).Format("2006-01-02 15:04 NY")
		res["symbol"] = matched.Symbol
		res["feed"] = matched.FeedSource
		res["direction"] = strings.ToUpper(matched.Direction)
		res["htf"] = matched.Htf
		res["ltf"] = matched.Ltf
		res["time_cycle"] = formatCycleLabel(matched.Htf, matched.Ltf)
		res["strategy"] = matched.StrategyVersion
		res["entry"] = matched.EntryPrice
		res["sl"] = matched.StopLoss
		res["tp"] = matched.TakeProfit
		res["rr"] = matched.RiskReward
		res["status"] = normalizeEvalStatus(matched.EvalStatus, matched.OutcomeStatus)
		res["outcome_r"] = math.Round(matched.EvalRLower*100) / 100
		if matched.EvalAt != nil {
			res["eval_time_wib"] = matched.EvalAt.In(e.wib).Format("2006-01-02 15:04 WIB")
		}
	}
	if sig != nil {
		res["symbol"] = sig.Symbol
		res["feed"] = sig.FeedSource
		res["direction"] = strings.ToUpper(sig.Direction)
		res["htf"] = sig.Htf
		res["ltf"] = sig.Ltf
		res["time_cycle"] = formatCycleLabel(sig.Htf, sig.Ltf)
		res["strategy"] = sig.StrategyVersion
		res["entry"] = sig.EntryPrice
		res["sl"] = sig.StopLoss
		res["tp"] = sig.TakeProfit
		res["rr"] = sig.RiskReward
		res["summary"] = sanitizePublicSignalText(trimRunes(strings.TrimSpace(sig.Summary), 600))
		if j := strings.TrimSpace(sig.HtfSweepJSON); j != "" {
			res["htf_sweep"] = sanitizePublicSignalText(trimRunes(j, maxSignalJSONRunes))
		}
		if j := strings.TrimSpace(sig.CisdJSON); j != "" {
			res["cisd"] = sanitizePublicSignalText(trimRunes(j, maxSignalJSONRunes))
		}
	}

	return res, cacheHit, nil
}

func (e *discordToolExecutor) toolFetchChartCandles(ctx context.Context, rawArgs string) (any, bool, error) {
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
	if s := strings.TrimSpace(args.AroundTimeWIB); s != "" {
		for _, layout := range []string{"2006-01-02 15:04", "2006-01-02T15:04", "2006-01-02 15:04:05", "2006-01-02"} {
			if parsed, perr := time.ParseInLocation(layout, s, e.wib); perr == nil {
				aroundTime = parsed
				hasAround = true
				fetchLimit = estimateHistoricalFetchLimit(canonTF, aroundTime, e.now(), limit)
				break
			}
		}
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

	first := window[0]
	last := window[len(window)-1]
	firstTime := time.Unix(first.Time, 0).UTC()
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

func (e *discordToolExecutor) toolEvaluateILA2Setup(ctx context.Context, rawArgs string) (any, bool, error) {
	var args struct {
		Symbol string `json:"symbol"`
		HTF    string `json:"htf"`
		Feed   string `json:"feed"`
	}
	if err := json.Unmarshal([]byte(rawArgs), &args); err != nil {
		return nil, false, fmt.Errorf("parameter evaluate_ila2_setup tidak valid")
	}
	if strings.TrimSpace(args.Symbol) == "" {
		return nil, false, fmt.Errorf("parameter symbol wajib diisi")
	}

	htfCanon, htfTV, err := normalizeDiscordTimeframe(args.HTF)
	if err != nil {
		return nil, false, err
	}
	cycle, ok := ila.CycleForHTF(htfCanon)
	if !ok {
		return nil, false, fmt.Errorf("HTF %s tidak ada di tabel Time Cycle ILA 2.0 (gunakan Q, MN, W, D, H4, H1, atau M15)", htfCanon)
	}
	ltfCanon := ila.CycleSpec[cycle][1]
	_, ltfTV, err := normalizeDiscordTimeframe(ltfCanon)
	if err != nil {
		return nil, false, err
	}

	sym, feed := e.resolvePairAndFeed(ctx, args.Symbol, args.Feed)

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
		htfCandles, htfHit, htfErr = e.fetchCandlesCached(ctx, sym, feed, htfTV, 120)
	}()
	go func() {
		defer wg.Done()
		ltfCandles, ltfHit, ltfErr = e.fetchCandlesCached(ctx, sym, feed, ltfTV, 200)
	}()
	wg.Wait()

	cacheHit := htfHit && ltfHit
	if htfErr != nil {
		return nil, cacheHit, fmt.Errorf("gagal menarik candle HTF %s %s: %w", sym, htfCanon, htfErr)
	}
	if ltfErr != nil {
		return nil, cacheHit, fmt.Errorf("gagal menarik candle LTF %s %s: %w", sym, ltfCanon, ltfErr)
	}
	if len(htfCandles) < 5 || len(ltfCandles) < 5 {
		return nil, cacheHit, fmt.Errorf("jumlah candle %s %s/%s belum cukup untuk evaluasi ILA 2.0", sym, htfCanon, ltfCanon)
	}

	now := e.now()
	setup := e.evaluator.EvaluateILA(
		toIndicatorCandles(htfCandles, htfCanon, now),
		toIndicatorCandles(ltfCandles, ltfCanon, now),
		htfCanon,
		ltfCanon,
		sym,
	)

	res := map[string]any{
		"ok":          true,
		"symbol":      sym,
		"feed":        feed,
		"htf":         htfCanon,
		"ltf":         ltfCanon,
		"cycle":       string(cycle),
		"time_cycle":  formatCycleLabel(htfCanon, ltfCanon),
		"status":      setup.Status,
		"bias":        setup.Bias,
		"summary":     sanitizePublicSignalText(setup.Summary),
		"next_action": sanitizePublicSignalText(setup.NextAction),
		"entry":       setup.EntryPrice,
		"sl":          setup.StopLoss,
		"tp":          setup.TakeProfit,
		"rr":          setup.RiskReward,
		"htf_latest":  htfCandles[len(htfCandles)-1].Close,
		"ltf_latest":  ltfCandles[len(ltfCandles)-1].Close,
		"eval_wib":    e.now().In(e.wib).Format("2006-01-02 15:04 WIB"),
		"eval_ny":     e.now().In(timezone.NY).Format("2006-01-02 15:04 NY"),
	}
	if setup.HTFSweep != nil {
		sw := setup.HTFSweep
		sweepInfo := map[string]any{
			"detected":       sw.Detected,
			"in_progress":    sw.SweepInProgress,
			"direction":      sw.Direction,
			"key_level_kind": sw.KeyLevelKind,
			"c2_status":      sw.C2Status,
			"c2_detail":      sw.C2Detail,
			"details":        sw.Details,
			"sweep_time_wib": sw.SweepTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
			"c3_start_ny":    sw.C3Start.In(timezone.NY).Format("2006-01-02 15:04 NY"),
			"c3_end_ny":      sw.C3End.In(timezone.NY).Format("2006-01-02 15:04 NY"),
		}
		if sw.FVG != nil {
			sweepInfo["fvg"] = map[string]any{
				"type":   sw.FVG.Type,
				"top":    sw.FVG.Top,
				"bottom": sw.FVG.Bottom,
				"status": sw.FVG.Status,
			}
		}
		if sw.Swing != nil {
			sweepInfo["swing"] = map[string]any{
				"type":   sw.Swing.Type,
				"level":  sw.Swing.Level,
				"status": sw.Swing.Status,
			}
		}
		res["htf_sweep"] = sweepInfo
	}
	if setup.CISD != nil {
		res["cisd"] = map[string]any{
			"detected":       setup.CISD.Detected,
			"direction":      setup.CISD.Direction,
			"condition":      sanitizePublicSignalText(string(setup.CISD.Condition)),
			"cisd_level":     setup.CISD.CISDLevel,
			"entry_price":    setup.CISD.EntryPrice,
			"extreme_sl":     setup.CISD.ExtremeSL,
			"break_time_wib": setup.CISD.BreakTime.In(e.wib).Format("2006-01-02 15:04 WIB"),
			"details":        sanitizePublicSignalText(setup.CISD.Details),
		}
	}
	return res, cacheHit, nil
}

var publicSignalEnumReplacer = strings.NewReplacer(
	"KONDISI_1", "Model 1",
	"KONDISI_2", "Model 2",
	"KONDISI_3", "Model 3",
	"kondisi_1", "Model 1",
	"kondisi_2", "Model 2",
	"kondisi_3", "Model 3",
)

// sanitizePublicSignalText menerjemahkan kode enum internal engine menjadi
// istilah trading publik sebelum data tool dibaca LLM.
func sanitizePublicSignalText(s string) string {
	return publicSignalEnumReplacer.Replace(s)
}

func (e *discordToolExecutor) toolGetSupportedPairs(ctx context.Context, rawArgs string) (any, bool, error) {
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

func normalizeEvalStatus(evalStatus, outcomeStatus string) string {
	s := strings.ToUpper(strings.TrimSpace(evalStatus))
	if s == "" {
		s = strings.ToUpper(strings.TrimSpace(outcomeStatus))
	}
	if s == "" || s == "PENDING" || s == "UNKNOWN" {
		return "RUNNING"
	}
	return s
}

func resolveRecapOutcomeR(status string, evalRLower, riskReward float64) float64 {
	switch status {
	case model.EvalTP:
		if evalRLower > 0 {
			return evalRLower
		}
		if riskReward > 0 {
			return riskReward
		}
		return 2.0
	case model.EvalSL:
		if evalRLower < 0 {
			return evalRLower
		}
		return -1.0
	default:
		return 0
	}
}

// formatCycleLabel memetakan HTF ke label Time Cycle resmi ILA 2.0 secara deterministik.
func formatCycleLabel(htf, ltf string) string {
	cycle, ok := ila.CycleForHTF(htf)
	if !ok {
		tf := strings.Trim(strings.TrimSpace(htf)+"/"+strings.TrimSpace(ltf), "/")
		if tf == "" {
			return "-"
		}
		return tf
	}
	pair := ila.CycleSpec[cycle]
	switch cycle {
	case ila.CycleYearly:
		return fmt.Sprintf("Yearly (1 tahun, %s/%s)", pair[0], pair[1])
	case ila.CycleQuarterly:
		return fmt.Sprintf("Quarterly (1 kuartal, %s/%s)", pair[0], pair[1])
	case ila.CycleMonthly:
		return fmt.Sprintf("Monthly (1 bulan, %s/%s)", pair[0], pair[1])
	case ila.CycleWeekly:
		return fmt.Sprintf("Weekly (1 minggu, %s/%s)", pair[0], pair[1])
	case ila.CycleDaily:
		return fmt.Sprintf("Daily (24 jam, %s/%s)", pair[0], pair[1])
	case ila.Cycle90M:
		return fmt.Sprintf("90M (durasi 6 jam, %s/%s)", pair[0], pair[1])
	case ila.CycleMicro:
		return fmt.Sprintf("Micro (durasi 90 menit, %s/%s)", pair[0], pair[1])
	default:
		return fmt.Sprintf("%s (%s/%s)", cycle, pair[0], pair[1])
	}
}

// normalizeDiscordTimeframe mencegah jebakan 3M/1M TradingView (bulan) vs menit.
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
		return ila.TFQuarterly, "Q", nil
	case "MN", "MN1", "MONTHLY", "1MO":
		return ila.TFMonthly, "MN", nil
	case "W", "W1", "1W", "WEEKLY":
		return ila.TFWeekly, "W", nil
	case "D", "D1", "1D", "DAILY":
		return ila.TFDaily, "D1", nil
	case "H4", "4H", "240", "240M":
		return ila.TFH4, "H4", nil
	case "H1", "1H", "60", "60M":
		return ila.TFH1, "H1", nil
	case "M15", "15M", "15":
		return ila.TFM15, "M15", nil
	case "M5", "5M", "5":
		return ila.TFM5, "M5", nil
	case "M1", "1M", "1":
		return ila.TFM1, "M1", nil
	default:
		return "", "", fmt.Errorf("timeframe '%s' tidak didukung; gunakan Q, MN, W, D, H4, H1, M15, M5, atau M1", raw)
	}
}

func timeframeDuration(canonTF string) time.Duration {
	switch strings.ToUpper(strings.TrimSpace(canonTF)) {
	case ila.TFM1:
		return time.Minute
	case ila.TFM5:
		return 5 * time.Minute
	case ila.TFM15:
		return 15 * time.Minute
	case ila.TFH1:
		return time.Hour
	case ila.TFH4:
		return 4 * time.Hour
	case ila.TFDaily:
		return 24 * time.Hour
	case ila.TFWeekly:
		return 7 * 24 * time.Hour
	case ila.TFMonthly:
		return 30 * 24 * time.Hour
	case ila.TFQuarterly:
		return 90 * 24 * time.Hour
	default:
		return 15 * time.Minute
	}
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
	case ila.TFMonthly:
		return open.UTC().AddDate(0, 1, 0)
	case ila.TFQuarterly:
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
