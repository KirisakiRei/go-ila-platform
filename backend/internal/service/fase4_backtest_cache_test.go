package service

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

// countingBacktestProvider menghasilkan deret candle sintetis yang cukup untuk
// melewati syarat minimal engine (HTF >= 15, LTF >= 30) sekaligus mencatat
// jumlah panggilan & limit terakhir per timeframe.
type countingBacktestProvider struct {
	calls      atomic.Int64
	lastLimits []int
	startUnix  int64
	endUnix    int64
	activeBump float64
}

func (p *countingBacktestProvider) FetchCandles(_ context.Context, _, _, timeframe string, limit int) ([]market.Candle, error) {
	p.calls.Add(1)
	p.lastLimits = append(p.lastLimits, limit)

	step := tfDurationSeconds(timeframe)
	count := int((p.endUnix-p.startUnix)/step) + 1
	if count > limit {
		count = limit
	}
	if count < 60 {
		count = 60
	}
	start := p.endUnix - int64(count-1)*step
	out := make([]market.Candle, 0, count)
	for i := 0; i < count; i++ {
		ts := start + int64(i)*step
		base := 2600.0 + float64(i%7)*1.5
		if i == count-1 {
			base += p.activeBump
		}
		out = append(out, market.Candle{
			Time:   ts,
			Open:   base,
			High:   base + 4.0,
			Low:    base - 3.0,
			Close:  base + 1.0,
			Volume: 100,
		})
	}
	return out, nil
}

func TestFase4_ExactMatchCacheHistorisDanInvalidasiEngineVersion(t *testing.T) {
	db := setupFase3DB(t)
	// Selasa 8 Des 2026 15:00 WIB (= 08:00 UTC). CutoffWIB = 7 Des 2026 17:00 UTC (8 Des 00:00 WIB).
	cur := time.Date(2026, 12, 8, 8, 0, 0, 0, time.UTC)
	ctx := context.Background()

	uA := seedFase3User(t, db, "cache-a@example.com", model.TierPlus, cur)
	uB := seedFase3User(t, db, "cache-b@example.com", model.TierUltimate, cur)
	// Backtest khusus admin sejak Pricing v2.
	_ = db.Model(&model.User{}).Where("id IN ?", []string{uA.ID, uB.ID}).Update("role", "admin").Error

	// Rentang historis lampau yang sudah final (1 Des s.d. 5 Des 2026 UTC < 8 Des 00:00 WIB).
	rangeFrom := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	rangeTo := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)

	rawProv := &countingBacktestProvider{
		startUnix: rangeFrom.AddDate(0, 0, -40).Unix(),
		endUnix:   cur.Unix(),
	}
	cov := NewBacktestCoverageService(rawProv)
	svc := NewBacktestService(BacktestServiceDeps{
		Runs:          repository.NewBacktestRepository(db),
		Users:         repository.NewUserRepository(db),
		Coverage:      cov,
		Provider:      rawProv,
		Clock:         func() time.Time { return cur },
		EngineVersion: "ila-2.0-v2.1.2",
	})

	req := dto.BacktestCreateRequest{
		Symbol: "XAUUSD",
		HTF:    "H4",
		LTF:    "M15",
		Dari:   rangeFrom.Unix(),
		Sampai: rangeTo.Unix(),
		Equity: 10000,
		Risk:   0.5,
	}

	// 1. Run pertama (User A) -> cache miss, engine jalan penuh.
	runA, err := svc.Buat(ctx, uA.ID, req)
	if err != nil {
		t.Fatalf("Buat User A: %v", err)
	}
	callsBeforeWorkerA := rawProv.calls.Load()
	modelA, _ := svc.runs.Ambil(ctx, runA.ID)
	if err := svc.jalankanSatu(ctx, modelA); err != nil {
		t.Fatalf("jalankanSatu A: %v", err)
	}
	if rawProv.calls.Load() <= callsBeforeWorkerA {
		t.Fatal("run pertama wajib memanggil provider candle")
	}
	doneA, err := svc.Ambil(ctx, uA.ID, runA.ID)
	if err != nil || doneA.Status != model.BacktestStatusDone || doneA.CacheHit {
		t.Fatalf("run A seharusnya done & CacheHit=false, dapat %+v err=%v", doneA, err)
	}

	// 2. Run kedua identik (User B) pada rentang historis sama -> exact-match cache HIT (0 call provider).
	runB, err := svc.Buat(ctx, uB.ID, req)
	if err != nil {
		t.Fatalf("Buat User B: %v", err)
	}
	callsBeforeWorkerB := rawProv.calls.Load()
	modelB, _ := svc.runs.Ambil(ctx, runB.ID)
	if err := svc.jalankanSatu(ctx, modelB); err != nil {
		t.Fatalf("jalankanSatu B: %v", err)
	}
	if rawProv.calls.Load() != callsBeforeWorkerB {
		t.Fatalf("exact-match cache hit tidak boleh memanggil provider lagi (sebelum=%d sesudah=%d)",
			callsBeforeWorkerB, rawProv.calls.Load())
	}
	doneB, err := svc.Ambil(ctx, uB.ID, runB.ID)
	if err != nil || doneB.Status != model.BacktestStatusDone || !doneB.CacheHit {
		t.Fatalf("run B seharusnya done & CacheHit=true, dapat %+v err=%v", doneB, err)
	}
	if doneB.Statistik != doneA.Statistik {
		t.Fatalf("statistik cache hit harus identik: A=%+v B=%+v", doneA.Statistik, doneB.Statistik)
	}

	// 3. EngineVersion berubah -> cache lama otomatis terinvalidasi.
	svcV2 := NewBacktestService(BacktestServiceDeps{
		Runs:          repository.NewBacktestRepository(db),
		Users:         repository.NewUserRepository(db),
		Coverage:      cov,
		Provider:      rawProv,
		Clock:         func() time.Time { return cur },
		EngineVersion: "ila-2.0-v3.0.0",
	})
	runV2, err := svcV2.Buat(ctx, uB.ID, req)
	if err != nil {
		t.Fatalf("Buat v2: %v", err)
	}
	callsBeforeV2 := rawProv.calls.Load()
	modelV2, _ := svcV2.runs.Ambil(ctx, runV2.ID)
	if err := svcV2.jalankanSatu(ctx, modelV2); err != nil {
		t.Fatalf("jalankanSatu v2: %v", err)
	}
	if rawProv.calls.Load() <= callsBeforeV2 {
		t.Fatal("perubahan EngineVersion wajib memicu komputasi ulang (invalidasi cache)")
	}
	doneV2, err := svcV2.Ambil(ctx, uB.ID, runV2.ID)
	if err != nil || doneV2.Status != model.BacktestStatusDone || doneV2.CacheHit {
		t.Fatalf("run dengan EngineVersion baru tidak boleh CacheHit=true, dapat %+v err=%v", doneV2, err)
	}
	if doneV2.EngineVersion != "ila-2.0-v3.0.0" {
		t.Fatalf("EngineVersion = %q, ingin ila-2.0-v3.0.0", doneV2.EngineVersion)
	}
}

func TestFase4_RentangHariBerjalanSelaluKomputasiUlang(t *testing.T) {
	db := setupFase3DB(t)
	// Selasa 8 Des 2026 15:00 WIB (= 08:00 UTC).
	cur := time.Date(2026, 12, 8, 8, 0, 0, 0, time.UTC)
	ctx := context.Background()

	uA := seedFase3User(t, db, "aktif-a@example.com", model.TierPlus, cur)
	uB := seedFase3User(t, db, "aktif-b@example.com", model.TierPlus, cur)
	_ = db.Model(&model.User{}).Where("id IN ?", []string{uA.ID, uB.ID}).Update("role", "admin").Error

	// RangeTo menyentuh hari berjalan (8 Des 2026 14:00 WIB > 8 Des 00:00 WIB).
	rangeFrom := time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC)
	rangeTo := time.Date(2026, 12, 8, 7, 0, 0, 0, time.UTC)

	if IsHistoricalRangeFinal(rangeTo, cur, waktuHarian()) {
		t.Fatal("rentang yang menyentuh hari ini tidak boleh dianggap final")
	}

	rawProv := &countingBacktestProvider{
		startUnix: rangeFrom.AddDate(0, 0, -40).Unix(),
		endUnix:   cur.Unix(),
	}
	cov := NewBacktestCoverageService(rawProv)
	svc := NewBacktestService(BacktestServiceDeps{
		Runs:     repository.NewBacktestRepository(db),
		Users:    repository.NewUserRepository(db),
		Coverage: cov,
		Provider: rawProv,
		Clock:    func() time.Time { return cur },
	})

	req := dto.BacktestCreateRequest{
		Symbol: "XAUUSD",
		HTF:    "H4",
		LTF:    "M15",
		Dari:   rangeFrom.Unix(),
		Sampai: rangeTo.Unix(),
	}

	run1, err := svc.Buat(ctx, uA.ID, req)
	if err != nil {
		t.Fatalf("Buat 1: %v", err)
	}
	m1, _ := svc.runs.Ambil(ctx, run1.ID)
	if err := svc.jalankanSatu(ctx, m1); err != nil {
		t.Fatalf("jalankanSatu 1: %v", err)
	}

	// Run ke-2 identik dengan RangeTo di hari aktif -> wajib komputasi ulang (CacheHit=false).
	run2, err := svc.Buat(ctx, uB.ID, req)
	if err != nil {
		t.Fatalf("Buat 2: %v", err)
	}
	callsBefore2 := rawProv.calls.Load()
	m2, _ := svc.runs.Ambil(ctx, run2.ID)
	if err := svc.jalankanSatu(ctx, m2); err != nil {
		t.Fatalf("jalankanSatu 2: %v", err)
	}
	if rawProv.calls.Load() <= callsBefore2 {
		t.Fatal("run hari berjalan tidak boleh memakai exact-match cache permanen")
	}
	done2, _ := svc.Ambil(ctx, uB.ID, run2.ID)
	if done2.CacheHit {
		t.Fatal("run hari berjalan tidak boleh bertanda CacheHit=true")
	}
}

func TestFase4_CachedBacktestProviderFinalVsAktifDanGantiHariWIB(t *testing.T) {
	ctx := context.Background()
	// Selasa 8 Des 2026 15:00 WIB (= 08:00 UTC). CutoffWIB = 7 Des 17:00 UTC.
	cur := time.Date(2026, 12, 8, 8, 0, 0, 0, time.UTC)

	raw := &countingBacktestProvider{
		startUnix: cur.AddDate(0, 0, -20).Unix(),
		endUnix:   cur.Unix(),
	}
	cached := NewCachedBacktestProvider(raw, func() time.Time { return cur }, 2)

	// 1. Fetch pertama (miss) -> full fetch 5000 candle ke upstream.
	pastRangeTo := time.Date(2026, 12, 6, 0, 0, 0, 0, time.UTC)
	if _, err := cached.FetchCandlesForRange(ctx, "XAUUSD", "", "H1", 5000, pastRangeTo); err != nil {
		t.Fatalf("fetch 1: %v", err)
	}
	if raw.calls.Load() != 1 || raw.lastLimits[0] != 5000 {
		t.Fatalf("fetch pertama harus 1 call limit 5000, dapat calls=%d limits=%v", raw.calls.Load(), raw.lastLimits)
	}

	// 2. Fetch kedua pada rentang final lampau -> 0 call upstream (100% cache hit).
	barsPast, err := cached.FetchCandlesForRange(ctx, "XAUUSD", "", "H1", 5000, pastRangeTo)
	if err != nil {
		t.Fatalf("fetch 2: %v", err)
	}
	if raw.calls.Load() != 1 || len(barsPast) == 0 {
		t.Fatalf("fetch historis lampau seharusnya 0 call tambahan & non-empty, calls=%d len=%d", raw.calls.Load(), len(barsPast))
	}

	// 3. Fetch ketiga menyentuh hari aktif -> hanya fetch segmen aktif (H1 = 48 candle) &
	// memantulkan perubahan harga candle aktif terbaru.
	raw.activeBump = 77.5
	barsActive, err := cached.FetchCandlesForRange(ctx, "XAUUSD", "", "H1", 5000, cur)
	if err != nil {
		t.Fatalf("fetch 3: %v", err)
	}
	if raw.calls.Load() != 2 || raw.lastLimits[1] != activeSegmentLimit("H1") {
		t.Fatalf("fetch hari aktif seharusnya pakai activeSegmentLimit(H1)=%d, dapat calls=%d limits=%v",
			activeSegmentLimit("H1"), raw.calls.Load(), raw.lastLimits)
	}
	lastBar := barsActive[len(barsActive)-1]
	if lastBar.Time != cur.Unix() || lastBar.Open < 2670 {
		t.Fatalf("candle aktif terbaru seharusnya tergabung segar (bump 77.5), dapat %+v", lastBar)
	}

	// 4. Geser jam melewati 00:00 WIB hari berikutnya (8 Des 17:05 UTC = 9 Des 00:05 WIB) ->
	// cutoffWIB maju, sehingga cache hari sebelumnya otomatis invalid dan refresh penuh 5000.
	cur = time.Date(2026, 12, 8, 17, 5, 0, 0, time.UTC)
	raw.endUnix = cur.Unix()
	if _, err := cached.FetchCandlesForRange(ctx, "XAUUSD", "", "H1", 5000, pastRangeTo); err != nil {
		t.Fatalf("fetch 4 setelah ganti hari WIB: %v", err)
	}
	if raw.calls.Load() != 3 || raw.lastLimits[2] != 5000 {
		t.Fatalf("setelah ganti hari WIB harus full refresh 5000, dapat calls=%d limits=%v", raw.calls.Load(), raw.lastLimits)
	}
}
