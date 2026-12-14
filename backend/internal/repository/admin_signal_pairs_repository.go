package repository

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"ila/backend/internal/model"
)

// canonicalTF menyamakan penulisan timeframe dari engine, DB, dan UI (mis. 4H == H4, D1 == D).
func canonicalTF(raw string) string {
	n := strings.ToUpper(strings.TrimSpace(raw))
	n = strings.ReplaceAll(n, " ", "")
	n = strings.ReplaceAll(n, "-", "")
	n = strings.ReplaceAll(n, "_", "")
	switch n {
	case "W", "W1", "1W":
		return "W"
	case "D", "D1", "1D":
		return "D1"
	case "4H", "H4":
		return "H4"
	case "1H", "H1":
		return "H1"
	case "15M", "M15":
		return "M15"
	case "5M", "M5":
		return "M5"
	case "1M", "M1":
		return "M1"
	default:
		return n
	}
}

// timeframeAliases mengembalikan variasi penulisan umum untuk satu timeframe agar query IN selalu cocok.
func timeframeAliases(raw string) []string {
	c := canonicalTF(raw)
	switch c {
	case "":
		return nil
	case "W":
		return []string{"W", "W1", "1W"}
	case "D1":
		return []string{"D", "D1", "1D"}
	case "H4":
		return []string{"H4", "4H"}
	case "H1":
		return []string{"H1", "1H"}
	case "M15":
		return []string{"M15", "15M"}
	case "M5":
		return []string{"M5", "5M"}
	case "M1":
		return []string{"M1", "1M"}
	default:
		return []string{c}
	}
}

type pairFeedKey struct {
	symbol string
	feed   string
}

type cycleKey struct {
	symbol   string
	feed     string
	strategy string
	htf      string
	ltf      string
}

// PairOverviews menggabungkan jumlah subscriber aktif, auto-trade per cycle,
// dan progres sinyal terbaru dalam beberapa query agregasi terpisah (tanpa N+1).
func (r *adminSignalRepository) PairOverviews(ctx context.Context, filter AdminSignalPairFilter) ([]AdminSignalPairRow, error) {
	// 1. Baca katalog pair untuk display_name dan feed default (serta daftar kosong jika include_empty=true).
	type catalogMeta struct {
		Symbol      string
		FeedSource  string
		DisplayName string
		IsEnabled   bool
	}
	var catalogRows []catalogMeta
	if err := r.db.WithContext(ctx).
		Table("trading_pair").
		Select("UPPER(symbol) AS symbol, UPPER(COALESCE(feed_source, '')) AS feed_source, COALESCE(display_name, '') AS display_name, is_enabled").
		Where("deleted_at IS NULL").
		Order("sort_order ASC, symbol ASC").
		Scan(&catalogRows).Error; err != nil {
		return nil, fmt.Errorf("membaca katalog pair: %w", err)
	}

	defaultFeedBySym := make(map[string]string, len(catalogRows))
	displayByKey := make(map[pairFeedKey]string, len(catalogRows))
	displayBySym := make(map[string]string, len(catalogRows))
	for _, c := range catalogRows {
		if c.FeedSource != "" && defaultFeedBySym[c.Symbol] == "" {
			defaultFeedBySym[c.Symbol] = c.FeedSource
		}
		if c.DisplayName != "" {
			displayByKey[pairFeedKey{c.Symbol, c.FeedSource}] = c.DisplayName
			if displayBySym[c.Symbol] == "" {
				displayBySym[c.Symbol] = c.DisplayName
			}
		}
	}

	resolveFeed := func(sym, feed string) string {
		f := strings.ToUpper(strings.TrimSpace(feed))
		if f != "" {
			return f
		}
		return defaultFeedBySym[sym]
	}

	// 2. Hitung subscriber aktif per (symbol, feed_source) dari tabel subscription.
	type subCountRow struct {
		Symbol           string
		FeedSource       string
		TotalSubscribers int64
	}
	var subRows []subCountRow
	if err := r.db.WithContext(ctx).
		Table("subscription").
		Select("UPPER(symbol) AS symbol, UPPER(COALESCE(feed_source, '')) AS feed_source, COUNT(DISTINCT user_id) AS total_subscribers").
		Where("is_active = ? AND deleted_at IS NULL", true).
		Group("UPPER(symbol), UPPER(COALESCE(feed_source, ''))").
		Scan(&subRows).Error; err != nil {
		return nil, fmt.Errorf("menghitung subscriber pair: %w", err)
	}

	pairsMap := make(map[pairFeedKey]*AdminSignalPairRow)
	ensurePair := func(sym, rawFeed string) *AdminSignalPairRow {
		feed := resolveFeed(sym, rawFeed)
		k := pairFeedKey{sym, feed}
		if existing, ok := pairsMap[k]; ok {
			return existing
		}
		name := displayByKey[k]
		if name == "" {
			name = displayBySym[sym]
		}
		entry := &AdminSignalPairRow{
			Symbol:      sym,
			FeedSource:  feed,
			DisplayName: name,
		}
		pairsMap[k] = entry
		return entry
	}

	for _, s := range subRows {
		entry := ensurePair(s.Symbol, s.FeedSource)
		entry.TotalSubscribers += s.TotalSubscribers
	}

	if filter.IncludeEmpty {
		for _, c := range catalogRows {
			if !c.IsEnabled {
				continue
			}
			ensurePair(c.Symbol, c.FeedSource)
		}
	}

	// Terapkan filter simbol / feed / pencarian sebelum query lanjutan.
	targetSym := strings.ToUpper(strings.TrimSpace(filter.Symbol))
	targetFeed := strings.ToUpper(strings.TrimSpace(filter.FeedSource))
	targetQuery := strings.ToUpper(strings.TrimSpace(filter.Query))
	targetStrategy := strings.ToLower(strings.TrimSpace(filter.Strategy))

	matchedSymbolsMap := make(map[string]struct{})
	for k, entry := range pairsMap {
		if !filter.IncludeEmpty && entry.TotalSubscribers == 0 {
			delete(pairsMap, k)
			continue
		}
		if targetSym != "" && entry.Symbol != targetSym {
			delete(pairsMap, k)
			continue
		}
		if targetFeed != "" && entry.FeedSource != targetFeed {
			delete(pairsMap, k)
			continue
		}
		if targetQuery != "" {
			haystack := strings.ToUpper(entry.Symbol + " " + entry.FeedSource + " " + entry.DisplayName)
			if !strings.Contains(haystack, targetQuery) {
				delete(pairsMap, k)
				continue
			}
		}
		matchedSymbolsMap[entry.Symbol] = struct{}{}
	}

	if len(pairsMap) == 0 {
		return []AdminSignalPairRow{}, nil
	}

	symbols := make([]string, 0, len(matchedSymbolsMap))
	for sym := range matchedSymbolsMap {
		symbols = append(symbols, sym)
	}

	// 3. Hitung total akun auto-trade unik per (symbol, feed_source).
	type autoTotalRow struct {
		Symbol            string
		FeedSource        string
		TotalAutoAccounts int64
	}
	var autoRows []autoTotalRow
	if err := r.db.WithContext(ctx).
		Table("account_pair_timeframe AS apt").
		Select("UPPER(apt.symbol) AS symbol, UPPER(COALESCE(s.feed_source, '')) AS feed_source, COUNT(DISTINCT apt.broker_account_id) AS total_auto_accounts").
		Joins("INNER JOIN subscription AS s ON s.user_id = apt.user_id AND UPPER(s.symbol) = UPPER(apt.symbol) AND s.is_active = ? AND s.deleted_at IS NULL", true).
		Joins("INNER JOIN broker_account AS ba ON ba.id = apt.broker_account_id AND ba.deleted_at IS NULL").
		Where("apt.is_watch = ? AND apt.is_auto = ? AND apt.deleted_at IS NULL AND UPPER(apt.symbol) IN ?", true, true, symbols).
		Group("UPPER(apt.symbol), UPPER(COALESCE(s.feed_source, ''))").
		Scan(&autoRows).Error; err != nil {
		return nil, fmt.Errorf("menghitung akun auto pair: %w", err)
	}
	for _, row := range autoRows {
		k := pairFeedKey{row.Symbol, resolveFeed(row.Symbol, row.FeedSource)}
		if p, ok := pairsMap[k]; ok {
			p.TotalAutoAccounts += row.TotalAutoAccounts
		}
	}

	// 4. Hitung subscriber & akun auto per (symbol, feed_source, strategy, htf, ltf).
	// Termasuk user tanpa broker yang memakai scope virtual "u:<userID>".
	type cycleSubRow struct {
		Symbol           string
		FeedSource       string
		Strategy         string
		Htf              string
		Ltf              string
		SubscriberCount  int64
		AutoAccountCount int64
	}
	var cycleRows []cycleSubRow
	cycleQuery := r.db.WithContext(ctx).
		Table("account_pair_timeframe AS apt").
		Select(`UPPER(apt.symbol) AS symbol,
			UPPER(COALESCE(s.feed_source, '')) AS feed_source,
			LOWER(COALESCE(apt.strategy, 'ila-2.0')) AS strategy,
			UPPER(apt.htf) AS htf,
			UPPER(apt.ltf) AS ltf,
			COUNT(DISTINCT apt.user_id) AS subscriber_count,
			COUNT(DISTINCT CASE WHEN ba.id IS NOT NULL AND apt.is_auto = true THEN apt.broker_account_id END) AS auto_account_count`).
		Joins("INNER JOIN subscription AS s ON s.user_id = apt.user_id AND UPPER(s.symbol) = UPPER(apt.symbol) AND s.is_active = ? AND s.deleted_at IS NULL", true).
		Joins("LEFT JOIN broker_account AS ba ON ba.id = apt.broker_account_id AND ba.deleted_at IS NULL").
		Where("apt.is_watch = ? AND apt.deleted_at IS NULL AND (apt.broker_account_id LIKE 'u:%' OR ba.id IS NOT NULL) AND UPPER(apt.symbol) IN ?", true, symbols)
	if targetStrategy != "" {
		cycleQuery = cycleQuery.Where("LOWER(COALESCE(apt.strategy, 'ila-2.0')) = ?", targetStrategy)
	}
	if err := cycleQuery.
		Group("UPPER(apt.symbol), UPPER(COALESCE(s.feed_source, '')), LOWER(COALESCE(apt.strategy, 'ila-2.0')), UPPER(apt.htf), UPPER(apt.ltf)").
		Scan(&cycleRows).Error; err != nil {
		return nil, fmt.Errorf("menghitung subscriber cycle: %w", err)
	}

	cyclesMap := make(map[cycleKey]*AdminSignalCycleRow)
	ensureCycle := func(sym, rawFeed, strat, rawHtf, rawLtf string) *AdminSignalCycleRow {
		feed := resolveFeed(sym, rawFeed)
		st := strings.ToLower(strings.TrimSpace(strat))
		if st == "" {
			st = "ila-2.0"
		}
		htf := canonicalTF(rawHtf)
		ltf := canonicalTF(rawLtf)
		if htf == "" || ltf == "" {
			return nil
		}
		if _, ok := pairsMap[pairFeedKey{sym, feed}]; !ok {
			return nil
		}
		ck := cycleKey{sym, feed, st, htf, ltf}
		if existing, ok := cyclesMap[ck]; ok {
			return existing
		}
		slot := &AdminSignalCycleRow{Strategy: st, Htf: htf, Ltf: ltf}
		cyclesMap[ck] = slot
		return slot
	}

	for _, c := range cycleRows {
		slot := ensureCycle(c.Symbol, c.FeedSource, c.Strategy, c.Htf, c.Ltf)
		if slot == nil {
			continue
		}
		slot.SubscriberCount += c.SubscriberCount
		slot.AutoAccountCount += c.AutoAccountCount
	}

	// 5. Ambil sinyal terbaru dalam 14 hari terakhir untuk simbol terpilih dan pilih satu terbaru per slot.
	since := time.Now().UTC().AddDate(0, 0, -14)
	var recentSignals []model.Signal
	sigQuery := r.db.WithContext(ctx).
		Model(&model.Signal{}).
		Where("UPPER(symbol) IN ? AND (updated_at >= ? OR published_at >= ?)", symbols, since, since)
	if targetStrategy != "" {
		sigQuery = sigQuery.Where("LOWER(strategy_version) = ?", targetStrategy)
	}
	if err := sigQuery.
		Order("updated_at DESC, published_at DESC").
		Limit(2000).
		Find(&recentSignals).Error; err != nil {
		return nil, fmt.Errorf("membaca sinyal terbaru pair: %w", err)
	}

	selectedSignalIDs := make([]string, 0, len(cyclesMap))
	latestBySlot := make(map[cycleKey]*AdminSignalRow)
	for i := range recentSignals {
		sig := recentSignals[i]
		sym := strings.ToUpper(strings.TrimSpace(sig.Symbol))
		feed := resolveFeed(sym, sig.FeedSource)
		st := strings.ToLower(strings.TrimSpace(sig.StrategyVersion))
		if st == "" {
			st = "ila-2.0"
		}
		htf := canonicalTF(sig.Htf)
		ltf := canonicalTF(sig.Ltf)
		if htf == "" || ltf == "" {
			continue
		}
		if _, ok := pairsMap[pairFeedKey{sym, feed}]; !ok {
			continue
		}
		ck := cycleKey{sym, feed, st, htf, ltf}
		if _, exists := latestBySlot[ck]; exists {
			continue
		}
		row := &AdminSignalRow{Signal: sig}
		latestBySlot[ck] = row
		selectedSignalIDs = append(selectedSignalIDs, sig.SignalID)
		slot := ensureCycle(sym, feed, st, htf, ltf)
		if slot != nil {
			slot.LatestSignal = row
		}
	}

	// Isi recipients & executed untuk sinyal terpilih dalam 1 batch query.
	if len(selectedSignalIDs) > 0 {
		type sigCountRow struct {
			SignalID   string
			Recipients int64
			Executed   int64
		}
		var counts []sigCountRow
		if err := r.db.WithContext(ctx).
			Table("user_signal").
			Select(`signal_id, COUNT(*) AS recipients,
				SUM(CASE WHEN status = ? THEN 1 ELSE 0 END) AS executed`, model.SignalStatusConsumed).
			Where("signal_id IN ? AND deleted_at IS NULL", selectedSignalIDs).
			Group("signal_id").
			Scan(&counts).Error; err != nil {
			return nil, fmt.Errorf("menghitung distribusi sinyal terbaru: %w", err)
		}
		countMap := make(map[string]sigCountRow, len(counts))
		for _, c := range counts {
			countMap[c.SignalID] = c
		}
		for _, row := range latestBySlot {
			if c, ok := countMap[row.SignalID]; ok {
				row.Recipients = c.Recipients
				row.Executed = c.Executed
			}
		}
	}

	// 6. Hitung order tereksekusi 7 hari terakhir per pair.
	execSince := time.Now().UTC().AddDate(0, 0, -7)
	type execRecentRow struct {
		Symbol     string
		FeedSource string
		Executed   int64
	}
	var execRows []execRecentRow
	execQuery := r.db.WithContext(ctx).
		Table("user_signal AS us").
		Select("UPPER(s.symbol) AS symbol, UPPER(COALESCE(s.feed_source, '')) AS feed_source, COUNT(*) AS executed").
		Joins("INNER JOIN signal AS s ON s.signal_id = us.signal_id").
		Where("us.status = ? AND us.deleted_at IS NULL AND s.deleted_at IS NULL AND us.created_at >= ? AND UPPER(s.symbol) IN ?",
			model.SignalStatusConsumed, execSince, symbols)
	if targetStrategy != "" {
		execQuery = execQuery.Where("LOWER(s.strategy_version) = ?", targetStrategy)
	}
	if err := execQuery.
		Group("UPPER(s.symbol), UPPER(COALESCE(s.feed_source, ''))").
		Scan(&execRows).Error; err != nil {
		return nil, fmt.Errorf("menghitung order tereksekusi pair: %w", err)
	}
	for _, row := range execRows {
		k := pairFeedKey{row.Symbol, resolveFeed(row.Symbol, row.FeedSource)}
		if p, ok := pairsMap[k]; ok {
			p.ExecutedRecent += row.Executed
		}
	}

	// Gabungkan cycle ke masing-masing pair dan urutkan secara deterministik.
	for ck, slot := range cyclesMap {
		if p, ok := pairsMap[pairFeedKey{ck.symbol, ck.feed}]; ok {
			p.Cycles = append(p.Cycles, *slot)
		}
	}

	out := make([]AdminSignalPairRow, 0, len(pairsMap))
	for _, p := range pairsMap {
		sort.Slice(p.Cycles, func(i, j int) bool {
			if p.Cycles[i].Strategy != p.Cycles[j].Strategy {
				return p.Cycles[i].Strategy < p.Cycles[j].Strategy
			}
			if p.Cycles[i].SubscriberCount != p.Cycles[j].SubscriberCount {
				return p.Cycles[i].SubscriberCount > p.Cycles[j].SubscriberCount
			}
			if p.Cycles[i].Htf != p.Cycles[j].Htf {
				return p.Cycles[i].Htf < p.Cycles[j].Htf
			}
			return p.Cycles[i].Ltf < p.Cycles[j].Ltf
		})
		out = append(out, *p)
	}

	sort.Slice(out, func(i, j int) bool {
		if out[i].TotalSubscribers != out[j].TotalSubscribers {
			return out[i].TotalSubscribers > out[j].TotalSubscribers
		}
		if out[i].ExecutedRecent != out[j].ExecutedRecent {
			return out[i].ExecutedRecent > out[j].ExecutedRecent
		}
		if out[i].Symbol != out[j].Symbol {
			return out[i].Symbol < out[j].Symbol
		}
		return out[i].FeedSource < out[j].FeedSource
	})

	return out, nil
}
