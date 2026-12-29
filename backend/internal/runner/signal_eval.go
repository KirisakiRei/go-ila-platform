package runner

import (
	"context"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/evalprice"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/snapshot"
)

type globalSignalEvaluator interface {
	ClaimSignals(context.Context, time.Time, int) ([]repository.GlobalSignalEvalCandidate, error)
	SaveSignal(context.Context, repository.GlobalSignalEvalCandidate, *model.UserSignalEval) error
}

type strategySignalEvaluator interface {
	ClaimByStrategy(context.Context, time.Time, int, string) ([]repository.SignalEvalCandidate, error)
}

type strategyGlobalSignalEvaluator interface {
	ClaimSignalsByStrategy(context.Context, time.Time, int, string) ([]repository.GlobalSignalEvalCandidate, error)
}

type evalFeedKey struct{ symbol, feed, timeframe string }

type evalCachedFetch struct {
	once    sync.Once
	candles []market.Candle
	ok      bool
}

type evalTickCandleCache struct {
	mu      sync.Mutex
	entries map[evalFeedKey]*evalCachedFetch
}

func newEvalTickCandleCache() *evalTickCandleCache {
	return &evalTickCandleCache{entries: make(map[evalFeedKey]*evalCachedFetch)}
}

func (c *evalTickCandleCache) fetchClosed(
	ctx context.Context,
	now time.Time,
	fetcher func(context.Context, string, string, string, int) ([]market.Candle, error),
	logger interface{ Warn(string, ...any) },
	symbol, feed, tf string,
) ([]market.Candle, bool) {
	sec := evalCandleSeconds(tf)
	if sec == 0 {
		return nil, false
	}
	ck := evalFeedKey{
		symbol:    strings.ToUpper(strings.TrimSpace(symbol)),
		feed:      strings.ToUpper(strings.TrimSpace(feed)),
		timeframe: strings.ToUpper(strings.TrimSpace(tf)),
	}
	c.mu.Lock()
	entry, exists := c.entries[ck]
	if !exists {
		entry = &evalCachedFetch{}
		c.entries[ck] = entry
	}
	c.mu.Unlock()

	entry.once.Do(func() {
		fCtx, fStop := context.WithTimeout(ctx, 10*time.Second)
		raw, fErr := fetcher(fCtx, symbol, feed, tf, EvalCandleLimit)
		fStop()
		if fErr != nil || len(raw) == 0 {
			logger.Warn("signal evaluation feed unavailable", "symbol", symbol, "tf", tf, "error", fErr)
			return
		}
		raw = append([]market.Candle(nil), raw...)
		sort.Slice(raw, func(i, j int) bool { return raw[i].Time < raw[j].Time })
		// A forming candle cannot prove entry order or a terminal outcome.
		closed := raw[:0]
		for _, bar := range raw {
			if bar.Time+sec <= now.Unix() {
				closed = append(closed, bar)
			}
		}
		if len(closed) == 0 {
			return
		}
		entry.candles = closed
		entry.ok = true
	})
	return entry.candles, entry.ok
}

// MonitorSignalEvaluations runs on the existing monitor cadence, independently
// of signal expiry and journal reads. Failed fetches leave checkpoints intact.
// Ketika repository mendukung isolasi per strategi, ILA 2.0 dan ILA 3.0 berjalan
// di dua lane terpisah (kuota batch & timeout sendiri) sambil berbagi cache candle
// dalam satu tick agar tidak menggandakan permintaan ke upstream.
func (s *Service) MonitorSignalEvaluations(ctx context.Context) {
	if s.opts.Evaluations == nil || s.opts.CandleFetcher == nil {
		return
	}
	now := s.opts.Clock().UTC().Truncate(time.Microsecond)
	sharedCache := newEvalTickCandleCache()

	_, hasStratEval := s.opts.Evaluations.(strategySignalEvaluator)
	_, hasStratGlobal := s.opts.Evaluations.(strategyGlobalSignalEvaluator)
	if hasStratEval || hasStratGlobal {
		var wg sync.WaitGroup
		for _, strategy := range []string{strategyLaneILA2, strategyLaneILA3} {
			strat := strategy
			wg.Add(1)
			go func() {
				defer wg.Done()
				defer func() {
					if r := recover(); r != nil {
						s.logger.Error("panic pada evaluasi sinyal strategi", "strategy", strat, "recover", r)
					}
				}()
				s.monitorSignalEvaluationsLane(ctx, now, strat, sharedCache)
			}()
		}
		wg.Wait()
		return
	}
	s.monitorSignalEvaluationsLane(ctx, now, "", sharedCache)
}

func (s *Service) monitorSignalEvaluationsLane(ctx context.Context, now time.Time, strategy string, sharedCache *evalTickCandleCache) {
	ctx, cancel := context.WithTimeout(ctx, 55*time.Second)
	defer cancel()

	var (
		jobs []repository.SignalEvalCandidate
		err  error
	)
	if strategy != "" {
		if stratEval, ok := s.opts.Evaluations.(strategySignalEvaluator); ok {
			jobs, err = stratEval.ClaimByStrategy(ctx, now, repository.SignalEvalBatchLimit, strategy)
		} else {
			jobs, err = s.opts.Evaluations.Claim(ctx, now, repository.SignalEvalBatchLimit)
		}
	} else {
		jobs, err = s.opts.Evaluations.Claim(ctx, now, repository.SignalEvalBatchLimit)
	}
	if err != nil {
		s.logger.Warn("claim signal evaluations", "strategy", strategy, "error", err)
		return
	}

	var globalJobs []repository.GlobalSignalEvalCandidate
	globalEval, hasGlobalEval := s.opts.Evaluations.(globalSignalEvaluator)
	if hasGlobalEval {
		var (
			claimedGlobal []repository.GlobalSignalEvalCandidate
			gErr          error
		)
		if strategy != "" {
			if stratGlobal, ok := s.opts.Evaluations.(strategyGlobalSignalEvaluator); ok {
				claimedGlobal, gErr = stratGlobal.ClaimSignalsByStrategy(ctx, now, repository.SignalEvalBatchLimit, strategy)
			} else {
				claimedGlobal, gErr = globalEval.ClaimSignals(ctx, now, repository.SignalEvalBatchLimit)
			}
		} else {
			claimedGlobal, gErr = globalEval.ClaimSignals(ctx, now, repository.SignalEvalBatchLimit)
		}
		if gErr != nil {
			s.logger.Warn("claim global signal evaluations", "strategy", strategy, "error", gErr)
		} else {
			globalJobs = claimedGlobal
		}
	}

	groups := make(map[evalFeedKey][]repository.SignalEvalCandidate)
	globalGroups := make(map[evalFeedKey][]repository.GlobalSignalEvalCandidate)
	seenKeys := make(map[evalFeedKey]struct{})
	var keys []evalFeedKey
	addKey := func(k evalFeedKey) {
		if _, ok := seenKeys[k]; !ok {
			seenKeys[k] = struct{}{}
			keys = append(keys, k)
		}
	}
	for _, job := range jobs {
		key := evalFeedKey{job.Signal.Symbol, job.Signal.FeedSource, job.Signal.Ltf}
		addKey(key)
		groups[key] = append(groups[key], job)
	}
	for _, gjob := range globalJobs {
		key := evalFeedKey{gjob.Signal.Symbol, gjob.Signal.FeedSource, gjob.Signal.Ltf}
		addKey(key)
		globalGroups[key] = append(globalGroups[key], gjob)
	}
	if len(keys) == 0 {
		return
	}

	fetchClosed := func(symbol, feed, tf string) ([]market.Candle, bool) {
		return sharedCache.fetchClosed(ctx, now, s.opts.CandleFetcher, s.logger, symbol, feed, tf)
	}

	// Shared feed fetches cover both per-user journal evaluations and global signal
	// setup outcomes without doubling upstream candle requests.
	var wg sync.WaitGroup
	slots := make(chan struct{}, 5)
	for _, key := range keys {
		key := key
		slots <- struct{}{}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-slots }()
			seconds := evalCandleSeconds(key.timeframe)
			if seconds == 0 {
				return
			}
			fetchLTF := func() ([]market.Candle, bool) {
				return fetchClosed(key.symbol, key.feed, key.timeframe)
			}
			fetchFiner := func(tf string) ([]market.Candle, bool) {
				return fetchClosed(key.symbol, key.feed, tf)
			}

			htfCache := make(map[string][]market.Candle)
			htfFailed := make(map[string]bool)
			for _, job := range groups[key] {
				in := evalprice.InputDariSinyal(&job.Signal)
				in.ResumeEntryAt = job.UserSignal.EvalEntryAt
				in.ResumeAfter = job.UserSignal.EvalCheckedAt
				in.CandleSeconds = seconds
				in.AllowFeedGaps = true
				out, ok := evalRealtime(in, key.timeframe, seconds, now.Unix(), fetchLTF, fetchFiner)
				if !ok {
					continue
				}
				ev := &model.UserSignalEval{Status: out.Status, EntryAt: out.EntryAt, At: out.At, Price: out.Price, RLower: out.RLower, Note: out.Note, CheckedAt: out.CheckedAt, Evidence: out.Evidence}
				if err := s.opts.Evaluations.Save(ctx, job, ev); err != nil {
					s.logger.Warn("save signal evaluation", "signal_id", job.Signal.SignalID, "error", err)
					continue
				}
				if s.opts.Snapshots != nil && isTerminalSnapshotStatus(ev.Status) {
					ltfClosed, _ := fetchLTF()
					s.recordSignalCandleSnapshot(ctx, &job.Signal, ev, ltfClosed, htfCache, htfFailed)
				}
			}
			if hasGlobalEval {
				for _, gjob := range globalGroups[key] {
					in := evalprice.InputDariSinyal(&gjob.Signal)
					in.ResumeEntryAt = gjob.Signal.SetupEntryAt
					in.ResumeAfter = gjob.Signal.SetupCheckedAt
					in.CandleSeconds = seconds
					in.AllowFeedGaps = true
					out, ok := evalRealtime(in, key.timeframe, seconds, now.Unix(), fetchLTF, fetchFiner)
					if !ok {
						continue
					}
					ev := &model.UserSignalEval{Status: out.Status, EntryAt: out.EntryAt, At: out.At, Price: out.Price, RLower: out.RLower, Note: out.Note, CheckedAt: out.CheckedAt, Evidence: out.Evidence}
					if err := globalEval.SaveSignal(ctx, gjob, ev); err != nil {
						s.logger.Warn("save global signal evaluation", "signal_id", gjob.Signal.SignalID, "error", err)
						continue
					}
					if s.opts.Snapshots != nil && isTerminalSnapshotStatus(ev.Status) {
						ltfClosed, _ := fetchLTF()
						s.recordSignalCandleSnapshot(ctx, &gjob.Signal, ev, ltfClosed, htfCache, htfFailed)
					}
				}
			}
		}()
	}
	wg.Wait()
}

// evalRealtime memakai candle M1 tertutup agar sinyal M5/M15/H1 juga terdeteksi
// TP/SL dalam ~1 menit (untuk Radar, Sinyal, Jurnal, dan Discord sekaligus),
// lalu fallback aman ke LTF asli saat M1 tidak mencakup posisi cursor.
func evalRealtime(
	in evalprice.Input,
	timeframe string,
	seconds int64,
	nowUnix int64,
	fetchLTF func() ([]market.Candle, bool),
	fetchFiner func(tf string) ([]market.Candle, bool),
) (evalprice.Outcome, bool) {
	if seconds > 60 {
		cursor := in.PublishedAt.Unix()
		if in.ResumeAfter != nil {
			cursor = in.ResumeAfter.Unix()
		}
		// Skip M1 fetch when cursor is already beyond the ~8h M1 bar window.
		const maxM1SpanSec = int64(EvalCandleLimit-5) * 60
		if nowUnix-cursor <= maxM1SpanSec {
			m1Closed, fetched := fetchFiner("M1")
			if fetched && len(m1Closed) > 0 && m1Closed[0].Time <= cursor {
				m1In := in
				m1In.CandleSeconds = 60
				return evalprice.FromCandles(m1In, m1Closed)
			}
			if !fetched && in.ResumeAfter != nil && in.ResumeAfter.Unix()%seconds != 0 {
				// Jangan timpa checkpoint M1 dengan bar LTF yang tidak sejajar.
				return evalprice.Outcome{}, false
			}
		}
	}
	closed, ok := fetchLTF()
	if !ok || len(closed) == 0 {
		return evalprice.Outcome{}, false
	}
	return evalWithDrillDown(in, timeframe, closed, fetchFiner)
}

// drillDownTimeframe mengembalikan 1 tingkat timeframe lebih kecil untuk
// memecah candle ambigu (TP & SL tersentuh di batang yang sama) tanpa
// menyentuh engine.
func drillDownTimeframe(tf string) string {
	switch strings.ToUpper(strings.TrimSpace(tf)) {
	case "H4", "4H":
		return "H1"
	case "H1", "1H":
		return "M15"
	case "M15", "15M":
		return "M5"
	case "M5", "5M":
		return "M1"
	default:
		return ""
	}
}

// evalWithDrillDown mengevaluasi sinyal pada LTF asalnya; hanya saat muncul
// candle ambigu (UNKNOWN), penilai turun bertahap ke timeframe lebih kecil
// (mis. M15 -> M5 -> M1) pada jendela candle ambigu tersebut.
func evalWithDrillDown(
	in evalprice.Input,
	timeframe string,
	closed []market.Candle,
	fetchFiner func(tf string) ([]market.Candle, bool),
) (evalprice.Outcome, bool) {
	out, ok := evalprice.FromCandles(in, closed)
	if !ok || out.Status != model.EvalUnknown || out.AmbiguousStart == nil || out.AmbiguousEnd == nil {
		return out, ok
	}

	currTF := timeframe
	currOut := out
	for currOut.Status == model.EvalUnknown && currOut.AmbiguousStart != nil && currOut.AmbiguousEnd != nil {
		nextTF := drillDownTimeframe(currTF)
		if nextTF == "" {
			return out, true
		}
		nextSec := evalCandleSeconds(nextTF)
		finerClosed, fetched := fetchFiner(nextTF)
		if !fetched {
			// Gangguan feed sementara saat drill-down: biarkan checkpoint utuh agar dicoba lagi.
			return evalprice.Outcome{}, false
		}
		startUnix := currOut.AmbiguousStart.Unix()
		endUnix := currOut.AmbiguousEnd.Unix()
		window := make([]market.Candle, 0, 16)
		for _, c := range finerClosed {
			if c.Time+nextSec > startUnix && c.Time < endUnix {
				window = append(window, c)
			}
		}
		if len(window) == 0 {
			return out, true
		}
		subIn := in
		subIn.ResumeEntryAt = currOut.EntryAt
		subIn.ResumeAfter = currOut.AmbiguousStart
		subIn.CandleSeconds = nextSec
		subOut, subOK := evalprice.FromCandles(subIn, window)
		if !subOK {
			return out, true
		}
		if subOut.Status == model.EvalTP || subOut.Status == model.EvalSL {
			return subOut, true
		}
		currTF = nextTF
		currOut = subOut
	}
	return out, true
}

func isTerminalSnapshotStatus(status string) bool {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case model.EvalTP, model.EvalSL, model.EvalNoEntry, "EXPIRED":
		return true
	default:
		return false
	}
}

func (s *Service) recordSignalCandleSnapshot(
	ctx context.Context,
	sig *model.Signal,
	ev *model.UserSignalEval,
	ltfCandles []market.Candle,
	htfCache map[string][]market.Candle,
	htfFailed map[string]bool,
) {
	if s.opts.Snapshots == nil || sig == nil || ev == nil {
		return
	}
	canonical := strings.TrimSpace(sig.SetupCanonicalID)
	if canonical == "" {
		canonical = strings.TrimSpace(sig.SignalID)
	}
	if canonical == "" {
		return
	}
	startTime := sig.PublishedAt
	if ev.EntryAt != nil && !ev.EntryAt.IsZero() {
		startTime = *ev.EntryAt
	}
	endTime := sig.ExpiresAt
	if ev.At != nil && !ev.At.IsZero() {
		endTime = *ev.At
	} else if endTime.IsZero() {
		endTime = startTime
	}

	if existing, err := s.opts.Snapshots.FindBySignalOrCanonical(ctx, sig.SignalID, canonical); err == nil && existing != nil {
		// Jangan lewati bila arsip sebelumnya dibuat dari penutupan posisi lebih awal
		// (mis. BE/manual close) yang berakhir sebelum evaluasi setup runner selesai.
		alreadyCoversEval := existing.ClosedAt != nil && !existing.ClosedAt.Before(endTime)
		if alreadyCoversEval {
			return
		}
	}

	ltfSec := evalCandleSeconds(sig.Ltf)
	if ltfSec <= 0 {
		ltfSec = 900
	}
	// Saat evalRealtime mendeteksi TP/SL lewat M1 sebelum bar LTF selesai,
	// ltfCandles (khusus candle tertutup) belum memuat bar terakhir tempat TP/SL tersentuh.
	sourceLTF := ltfCandles
	if s.opts.CandleFetcher != nil && (len(sourceLTF) == 0 || sourceLTF[len(sourceLTF)-1].Time+ltfSec < endTime.Unix()) {
		fCtx, stop := context.WithTimeout(ctx, 10*time.Second)
		fetched, err := s.opts.CandleFetcher(fCtx, sig.Symbol, sig.FeedSource, sig.Ltf, EvalCandleLimit)
		stop()
		if err == nil && len(fetched) > 0 {
			sourceLTF = fetched
		}
	}
	slicedLTF := snapshot.SliceWindow(sourceLTF, startTime.Unix(), endTime.Unix(), ltfSec, 50, 12, 220)

	var slicedHTF []market.Candle
	htfKey := strings.ToUpper(strings.TrimSpace(sig.Htf))
	if htfKey != "" && s.opts.CandleFetcher != nil {
		rawHTF, ok := htfCache[htfKey]
		if !ok && !htfFailed[htfKey] {
			fCtx, stop := context.WithTimeout(ctx, 10*time.Second)
			fetched, err := s.opts.CandleFetcher(fCtx, sig.Symbol, sig.FeedSource, sig.Htf, 140)
			stop()
			if err != nil || len(fetched) == 0 {
				htfFailed[htfKey] = true
				s.logger.Warn("snapshot htf candle fetch unavailable", "symbol", sig.Symbol, "htf", sig.Htf, "error", err)
			} else {
				htfCache[htfKey] = fetched
				rawHTF = fetched
				ok = true
			}
		}
		if ok {
			htfSec := evalCandleSeconds(sig.Htf)
			if htfSec <= 0 {
				htfSec = 14400
			}
			slicedHTF = snapshot.SliceWindow(rawHTF, startTime.Unix(), endTime.Unix(), htfSec, 35, 8, 100)
		}
	}

	if len(slicedHTF) == 0 && len(slicedLTF) == 0 {
		return
	}
	blob, err := snapshot.EncodeGzip(slicedHTF, slicedLTF)
	if err != nil {
		s.logger.Warn("encode signal candle snapshot", "signal_id", sig.SignalID, "error", err)
		return
	}
	entryPtr := ev.EntryAt
	if entryPtr == nil && !sig.PublishedAt.IsZero() {
		t := sig.PublishedAt
		entryPtr = &t
	}
	closedPtr := ev.At
	if closedPtr == nil && !endTime.IsZero() {
		t := endTime
		closedPtr = &t
	}
	rec := &model.SignalCandleSnapshot{
		SetupCanonicalID: canonical,
		SignalID:         sig.SignalID,
		Symbol:           sig.Symbol,
		FeedSource:       sig.FeedSource,
		HTF:              sig.Htf,
		LTF:              sig.Ltf,
		OutcomeStatus:    ev.Status,
		EntryAt:          entryPtr,
		ClosedAt:         closedPtr,
		HTFCount:         len(slicedHTF),
		LTFCount:         len(slicedLTF),
		PayloadGzip:      blob,
	}
	if err := s.opts.Snapshots.Upsert(ctx, rec); err != nil {
		s.logger.Warn("save signal candle snapshot", "signal_id", sig.SignalID, "error", err)
	}
}

func evalCandleSeconds(tf string) int64 {
	tf = strings.ToUpper(strings.TrimSpace(tf))
	if tf == "D" || tf == "W" {
		tf += "1"
	}
	if len(tf) < 2 {
		return 0
	}
	unit, digits := tf[0], tf[1:]
	if unit >= '0' && unit <= '9' {
		unit, digits = tf[len(tf)-1], tf[:len(tf)-1]
	}
	for _, digit := range digits {
		if digit < '0' || digit > '9' {
			return 0
		}
	}
	n, err := strconv.ParseInt(digits, 10, 64)
	if err != nil || n <= 0 || n > 10080 {
		return 0
	}
	switch unit {
	case 'M':
		return n * 60
	case 'H':
		return n * 3600
	case 'D':
		return n * 86400
	case 'W':
		return n * 604800
	}
	return 0
}
