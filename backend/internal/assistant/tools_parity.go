package assistant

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

	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/timezone"
)

const (
	toolHistoricalFetchCap = 600
	toolRecapMaxRangeDays  = 93
	toolRecapMaxDetails    = 30
)

var publicToolEnumReplacer = strings.NewReplacer(
	"KONDISI_1", "Model 1",
	"KONDISI_2", "Model 2",
	"KONDISI_3", "Model 3",
	"kondisi_1", "Model 1",
	"kondisi_2", "Model 2",
	"kondisi_3", "Model 3",
)

func sanitizeToolSignalText(s string) string {
	return publicToolEnumReplacer.Replace(s)
}

func fetchCandlesWithOptionalCache(ctx context.Context, deps ToolDeps, symbol, feed, tvTF string, limit int) ([]market.Candle, string, error) {
	if deps.CandleCache == nil {
		return deps.Candles.Candles(ctx, symbol, feed, tvTF, limit)
	}
	key := fmt.Sprintf("%s|%s|%s|%d", strings.ToUpper(symbol), strings.ToUpper(feed), tvTF, limit)
	candles, usedFeed, _, err := deps.CandleCache.GetOrLoad(ctx, key, func(lctx context.Context) ([]market.Candle, string, error) {
		return deps.Candles.Candles(lctx, symbol, feed, tvTF, limit)
	})
	return candles, usedFeed, err
}

func execEvaluateILA2Setup(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	var in struct {
		Symbol string `json:"symbol"`
		HTF    string `json:"htf"`
	}
	if err := json.Unmarshal([]byte(rawArgs), &in); err != nil {
		return toolErr("BAD_ARGS", "Format argumen tidak valid.", "Argumen tidak sah")
	}

	sym := resolveSymbolHint(ctx, deps, in.Symbol)
	if sym == "" {
		return toolErr("BAD_ARGS", "Simbol pair wajib diisi.", "Simbol kosong")
	}
	htfCanon, htfTV, err := normalizeToolTimeframe(in.HTF)
	if err != nil {
		return toolErr("BAD_ARGS", err.Error(), "Timeframe tidak sah")
	}
	cycle, ok := ila.CycleForHTF(htfCanon)
	if !ok {
		return toolErr("BAD_ARGS", fmt.Sprintf("HTF %s tidak ada di tabel Time Cycle ILA 2.0 (gunakan Q, MN, W, D, H4, H1, atau M15).", htfCanon), "HTF tidak valid")
	}
	ltfCanon := ila.CycleSpec[cycle][1]
	_, ltfTV, err := normalizeToolTimeframe(ltfCanon)
	if err != nil {
		return toolErr("BAD_ARGS", err.Error(), "Timeframe LTF tidak sah")
	}

	if denied, _ := requireWatchedSymbol(ctx, deps, userID, sym); denied != nil {
		return *denied
	}
	if deps.Candles == nil {
		return toolErr("UNAVAILABLE", "Penyedia candle pasar tidak aktif.", "Feed candle tidak aktif")
	}

	feed := ""
	if deps.PairMeta != nil {
		if pair, pErr := deps.PairMeta.FindPairBySymbol(ctx, sym); pErr == nil && pair != nil {
			sym = pair.Symbol
			feed = pair.FeedSource
		}
	}

	var (
		htfCandles []market.Candle
		ltfCandles []market.Candle
		usedFeed   string
		htfErr     error
		ltfErr     error
		wg         sync.WaitGroup
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		var f string
		htfCandles, f, htfErr = fetchCandlesWithOptionalCache(ctx, deps, sym, feed, htfTV, 120)
		if f != "" {
			usedFeed = f
		}
	}()
	go func() {
		defer wg.Done()
		ltfCandles, _, ltfErr = fetchCandlesWithOptionalCache(ctx, deps, sym, feed, ltfTV, 200)
	}()
	wg.Wait()

	if htfErr != nil {
		return toolErr("CANDLE_FAILED", fmt.Sprintf("Gagal menarik candle HTF %s %s: %v", sym, htfCanon, htfErr), "Gagal tarik candle HTF")
	}
	if ltfErr != nil {
		return toolErr("CANDLE_FAILED", fmt.Sprintf("Gagal menarik candle LTF %s %s: %v", sym, ltfCanon, ltfErr), "Gagal tarik candle LTF")
	}
	if len(htfCandles) < 5 || len(ltfCandles) < 5 {
		return toolOK(map[string]any{
			"available": false,
			"symbol":    sym,
			"htf":       htfCanon,
			"ltf":       ltfCanon,
			"reason":    "Jumlah candle belum mencukupi untuk evaluasi New ILA 2.0.",
		}, "Candle belum cukup")
	}

	now := time.Now().UTC()
	if deps.Clock != nil {
		now = deps.Clock()
	}

	eval := ila.NewEvaluator()
	setup := eval.EvaluateILA(
		toToolIndicatorCandles(htfCandles, htfCanon, now),
		toToolIndicatorCandles(ltfCandles, ltfCanon, now),
		htfCanon,
		ltfCanon,
		sym,
	)

	res := map[string]any{
		"available":   true,
		"symbol":      sym,
		"feed":        usedFeed,
		"htf":         htfCanon,
		"ltf":         ltfCanon,
		"cycle":       string(cycle),
		"time_cycle":  formatToolCycleLabel(htfCanon, ltfCanon),
		"status":      setup.Status,
		"bias":        setup.Bias,
		"summary":     sanitizeToolSignalText(setup.Summary),
		"next_action": sanitizeToolSignalText(setup.NextAction),
		"entry":       setup.EntryPrice,
		"sl":          setup.StopLoss,
		"tp":          setup.TakeProfit,
		"rr":          setup.RiskReward,
		"htf_latest":  htfCandles[len(htfCandles)-1].Close,
		"ltf_latest":  ltfCandles[len(ltfCandles)-1].Close,
		"eval_wib":    formatWIB(now),
		"eval_ny":     formatNY(now),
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
			"sweep_time_wib": formatWIB(sw.SweepTime),
			"c3_start_ny":    formatNY(sw.C3Start),
			"c3_end_ny":      formatNY(sw.C3End),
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
			"condition":      sanitizeToolSignalText(string(setup.CISD.Condition)),
			"cisd_level":     setup.CISD.CISDLevel,
			"entry_price":    setup.CISD.EntryPrice,
			"extreme_sl":     setup.CISD.ExtremeSL,
			"break_time_wib": formatWIB(setup.CISD.BreakTime),
			"details":        sanitizeToolSignalText(setup.CISD.Details),
		}
	}

	return toolOK(res, fmt.Sprintf("Evaluasi %s %s/%s selesai", sym, htfCanon, ltfCanon))
}

type toolRecapArgs struct {
	Period         string `json:"period"`
	Offset         int    `json:"offset"`
	Date           string `json:"date"`
	Month          string `json:"month"`
	DateFrom       string `json:"date_from"`
	DateTo         string `json:"date_to"`
	Symbol         string `json:"symbol"`
	IncludeDetails bool   `json:"include_details"`
}

func resolveToolRecapDateRange(now time.Time, args toolRecapArgs) (period, startDate, endDate string, clamped bool) {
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
		if int(endT.Sub(startT).Hours()/24)+1 > toolRecapMaxRangeDays {
			startT = endT.AddDate(0, 0, -(toolRecapMaxRangeDays - 1))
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

func execGetSignalsRecap(ctx context.Context, deps ToolDeps, userID, rawArgs string) ToolExecResult {
	var args toolRecapArgs
	_ = json.Unmarshal([]byte(rawArgs), &args)

	targetSym := resolveSymbolHint(ctx, deps, args.Symbol)
	var watched map[string]bool
	if targetSym != "" {
		var denied *ToolExecResult
		denied, watched = requireWatchedSymbol(ctx, deps, userID, targetSym)
		if denied != nil {
			return *denied
		}
	} else {
		var wErr error
		watched, wErr = watchedSymbolSet(ctx, deps, userID)
		if wErr != nil {
			return toolErr("QUERY_FAILED", "Gagal memeriksa daftar pantau Anda.", "Gagal cek watchlist")
		}
	}

	if deps.RecapSignals == nil {
		return toolErr("UNAVAILABLE", "Layanan rekap sinyal belum aktif.", "Rekap tidak tersedia")
	}

	cutoff, cutoffErr := userHistoryCutoff(ctx, deps, userID)
	if cutoffErr != nil {
		return toolErr("QUERY_FAILED", "Gagal memverifikasi batas riwayat akun Anda.", "Gagal cek riwayat")
	}
	cutoffTradingDay := ""
	if !cutoff.IsZero() {
		cutoffTradingDay = timezone.TradingDayKey(cutoff)
	}

	now := time.Now().UTC()
	if deps.Clock != nil {
		now = deps.Clock()
	}

	period, startDate, endDate, clamped := resolveToolRecapDateRange(now, args)
	rows, err := deps.RecapSignals.ListForRecapDateRange(ctx, startDate, endDate)
	if err != nil {
		return toolErr("QUERY_FAILED", "Gagal memuat data rekap sinyal.", "Gagal baca rekap")
	}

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
		if !cutoff.IsZero() {
			if !row.SentAt.IsZero() {
				if row.SentAt.Before(cutoff) {
					continue
				}
			} else if row.SentDate != "" && cutoffTradingDay != "" && row.SentDate < cutoffTradingDay {
				continue
			}
		}
		sym := strings.ToUpper(strings.TrimSpace(row.Symbol))
		if !watched[sym] {
			continue
		}
		if targetSym != "" && sym != targetSym {
			continue
		}
		matched = append(matched, row)
		totalCalls++

		st := normalizeToolEvalStatus(row.EvalStatus, row.OutcomeStatus)
		rVal := resolveToolRecapOutcomeR(st, row.EvalRLower, row.RiskReward)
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
		"period":      period,
		"date_from":   startDate,
		"date_to":     endDate,
		"today_wib":   timezone.TradingDayKey(now),
		"date_basis":  "trading_day_ny_1800_reset",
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
		out["range_clamped_max_days"] = toolRecapMaxRangeDays
	}
	if !cutoff.IsZero() {
		out["history_cutoff_wib"] = formatWIB(cutoff)
		out["history_scope_note"] = fmt.Sprintf(
			"Riwayat sinyal akun ini hanya mencakup sinyal mulai %s; sinyal sebelum waktu tersebut tidak ditampilkan dan tidak dihitung dalam rekap.",
			formatWIB(cutoff),
		)
	}
	if targetSym != "" {
		out["symbol_filter"] = targetSym
	}

	if args.IncludeDetails {
		detailsTruncated := false
		slice := matched
		if len(slice) > toolRecapMaxDetails {
			slice = slice[len(slice)-toolRecapMaxDetails:]
			detailsTruncated = true
		}
		calls := make([]map[string]any, 0, len(slice))
		for _, row := range slice {
			st := normalizeToolEvalStatus(row.EvalStatus, row.OutcomeStatus)
			rVal := resolveToolRecapOutcomeR(st, row.EvalRLower, row.RiskReward)
			calls = append(calls, map[string]any{
				"signal_id":  row.SignalID,
				"date_wib":   row.SentDate,
				"time_wib":   formatWIB(row.SentAt),
				"symbol":     row.Symbol,
				"direction":  strings.ToUpper(row.Direction),
				"time_cycle": formatToolCycleLabel(row.Htf, row.Ltf),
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
			out["details_limit"] = toolRecapMaxDetails
		}
	}

	return toolOK(out, fmt.Sprintf("Rekap %s (%d sinyal)", period, totalCalls))
}

func normalizeToolEvalStatus(evalStatus, outcomeStatus string) string {
	s := strings.ToUpper(strings.TrimSpace(evalStatus))
	if s == "" {
		s = strings.ToUpper(strings.TrimSpace(outcomeStatus))
	}
	if s == "" || s == "PENDING" || s == "UNKNOWN" {
		return "RUNNING"
	}
	return s
}

func resolveToolRecapOutcomeR(status string, evalRLower, riskReward float64) float64 {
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

func normalizeToolTimeframe(raw string) (canonical string, tvInput string, err error) {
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

func formatToolCycleLabel(htf, ltf string) string {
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

func toolTimeframeDuration(canonTF string) time.Duration {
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

func estimateToolHistoricalFetchLimit(canonTF string, around, now time.Time, reqLimit int) int {
	barDur := toolTimeframeDuration(canonTF)
	age := now.UTC().Sub(around.UTC())
	if age < 0 {
		age = 0
	}
	barsBack := int(age/barDur) + reqLimit + 40
	if barsBack < 120 {
		barsBack = 120
	}
	if barsBack > toolHistoricalFetchCap {
		barsBack = toolHistoricalFetchCap
	}
	return barsBack
}

func selectToolCandleWindow(candles []market.Candle, around time.Time, hasAround bool, limit int) []market.Candle {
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

func toolCandleCloseTime(open time.Time, canonTF string) time.Time {
	switch strings.ToUpper(strings.TrimSpace(canonTF)) {
	case ila.TFMonthly:
		return open.UTC().AddDate(0, 1, 0)
	case ila.TFQuarterly:
		return open.UTC().AddDate(0, 3, 0)
	default:
		return open.UTC().Add(toolTimeframeDuration(canonTF))
	}
}

func toToolIndicatorCandles(src []market.Candle, canonTF string, now time.Time) []indicators.Candle {
	out := make([]indicators.Candle, len(src))
	lastIdx := len(src) - 1
	nowUTC := now.UTC()
	for i, c := range src {
		ts := time.Unix(c.Time, 0).UTC()
		isClosed := i < lastIdx
		if !isClosed {
			isClosed = !nowUTC.Before(toolCandleCloseTime(ts, canonTF))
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
