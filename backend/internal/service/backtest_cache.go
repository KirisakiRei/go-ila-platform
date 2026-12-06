package service

import (
	"context"
	"sort"
	"strings"
	"sync"
	"time"

	"ila/backend/internal/market"
)

// batasEntriCacheCandle menjaga memori cache candle historis tetap rendah
// untuk VPS 909 MB RAM (16 entri x maks 5000 candle ~ beberapa MB).
const batasEntriCacheCandle = 16

// CutoffWIB mengembalikan awal hari ini pukul 00:00:00 Asia/Jakarta (dalam UTC).
// Seluruh data yang sudah tutup sebelum batas ini bersifat final dan aman dicache.
func CutoffWIB(now time.Time, loc *time.Location) time.Time {
	if loc == nil {
		loc = waktuHarian()
	}
	local := now.In(loc)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc).UTC()
}

// IsHistoricalRangeFinal mengembalikan true bila rentang evaluasi berakhir pada
// atau sebelum 00:00 WIB hari ini (seluruh rentang berada di masa lalu).
func IsHistoricalRangeFinal(rangeTo, now time.Time, loc *time.Location) bool {
	if rangeTo.IsZero() {
		return false
	}
	return !rangeTo.After(CutoffWIB(now, loc))
}

// RangeAwareCandleProvider adalah antarmuka opsional bagi provider yang dapat
// melewati fetch segmen hari berjalan bila rentang run sudah final di masa lalu.
type RangeAwareCandleProvider interface {
	ProviderCandleBacktest
	FetchCandlesForRange(ctx context.Context, symbol, feed, timeframe string, limit int, rangeTo time.Time) ([]market.Candle, error)
}

type cachedCandleEntry struct {
	key             string
	cutoffUnix      int64
	finalBeforeUnix int64
	cachedLimit     int
	finalCandles    []market.Candle
	lastUsed        time.Time
}

// CachedBacktestProvider membungkus ProviderCandleBacktest dengan cache in-memory
// khusus untuk candle historis yang sudah tutup sebelum 00:00 WIB hari ini.
// Candle aktif hari berjalan tidak pernah disimpan di cache dan selalu di-fetch ulang.
type CachedBacktestProvider struct {
	upstream   ProviderCandleBacktest
	clock      func() time.Time
	zonaHari   *time.Location
	maxEntries int

	mu      sync.RWMutex
	entries map[string]*cachedCandleEntry
}

// NewCachedBacktestProvider membungkus provider candle dengan cache historis final.
func NewCachedBacktestProvider(upstream ProviderCandleBacktest, clock func() time.Time, maxEntries int) *CachedBacktestProvider {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if maxEntries <= 0 {
		maxEntries = batasEntriCacheCandle
	}
	return &CachedBacktestProvider{
		upstream:   upstream,
		clock:      clock,
		zonaHari:   waktuHarian(),
		maxEntries: maxEntries,
		entries:    make(map[string]*cachedCandleEntry),
	}
}

// FetchCandles memenuhi ProviderCandleBacktest: menggunakan cache candle final
// dan selalu menggabungkan segmen aktif hari berjalan dari upstream.
func (c *CachedBacktestProvider) FetchCandles(ctx context.Context, symbol, feed, timeframe string, limit int) ([]market.Candle, error) {
	return c.FetchCandlesForRange(ctx, symbol, feed, timeframe, limit, time.Time{})
}

// FetchCandlesForRange mengambil candle historis dari cache untuk bagian final
// (< cutoffWIB - durasiTF) dan hanya mem-fetch segmen aktif bila rangeTo melewati
// batas final (atau kosong).
func (c *CachedBacktestProvider) FetchCandlesForRange(ctx context.Context, symbol, feed, timeframe string, limit int, rangeTo time.Time) ([]market.Candle, error) {
	now := c.clock()
	cutoff := CutoffWIB(now, c.zonaHari)
	cutoffUnix := cutoff.Unix()
	tfDur := tfDurationSeconds(timeframe)
	// Candle dengan open + durasi <= cutoffUnix dipastikan sudah tutup sebelum 00:00 WIB.
	finalBeforeUnix := cutoffUnix - tfDur

	key := candleCacheKey(symbol, feed, timeframe)
	entry := c.getEntry(key, cutoffUnix, limit, now)

	// Rentang murni di masa lalu di bawah batas candle yang masih berjalan: layani penuh dari cache.
	if entry != nil && !rangeTo.IsZero() && rangeTo.Unix() <= finalBeforeUnix {
		return cloneCandles(entry.finalCandles), nil
	}

	// Cache hit untuk bagian historis, tapi rentang menyentuh hari berjalan:
	// cukup fetch segmen aktif kecil lalu gabungkan dengan candle final dari cache.
	if entry != nil {
		activeLimit := activeSegmentLimit(timeframe)
		if activeLimit < limit {
			active, err := c.upstream.FetchCandles(ctx, symbol, feed, timeframe, activeLimit)
			if err != nil {
				return nil, err
			}
			return mergeCandles(entry.finalCandles, active, finalBeforeUnix), nil
		}
	}

	// Cache miss atau hari WIB baru: fetch penuh dari upstream, lalu simpan hanya candle final.
	all, err := c.upstream.FetchCandles(ctx, symbol, feed, timeframe, limit)
	if err != nil {
		return nil, err
	}
	finalOnly := filterFinalCandles(all, finalBeforeUnix)
	c.putEntry(&cachedCandleEntry{
		key:             key,
		cutoffUnix:      cutoffUnix,
		finalBeforeUnix: finalBeforeUnix,
		cachedLimit:     limit,
		finalCandles:    finalOnly,
		lastUsed:        now,
	})
	return all, nil
}

func (c *CachedBacktestProvider) getEntry(key string, cutoffUnix int64, limit int, now time.Time) *cachedCandleEntry {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok || e.cutoffUnix != cutoffUnix || e.cachedLimit < limit {
		return nil
	}
	e.lastUsed = now
	return e
}

func (c *CachedBacktestProvider) putEntry(entry *cachedCandleEntry) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if existing, ok := c.entries[entry.key]; ok {
		if existing.cutoffUnix == entry.cutoffUnix && existing.cachedLimit > entry.cachedLimit {
			return
		}
	} else if len(c.entries) >= c.maxEntries {
		var oldestKey string
		var oldestTime time.Time
		for k, v := range c.entries {
			if oldestKey == "" || v.lastUsed.Before(oldestTime) {
				oldestKey = k
				oldestTime = v.lastUsed
			}
		}
		if oldestKey != "" {
			delete(c.entries, oldestKey)
		}
	}
	c.entries[entry.key] = entry
}

func candleCacheKey(symbol, feed, timeframe string) string {
	return strings.ToUpper(strings.TrimSpace(symbol)) + "|" +
		strings.ToUpper(strings.TrimSpace(feed)) + "|" +
		strings.ToUpper(strings.TrimSpace(timeframe))
}

func tfDurationSeconds(timeframe string) int64 {
	switch strings.ToUpper(strings.TrimSpace(timeframe)) {
	case "M1":
		return 60
	case "M5":
		return 5 * 60
	case "M15":
		return 15 * 60
	case "H1":
		return 3600
	case "H4":
		return 4 * 3600
	case "D1":
		return 24 * 3600
	case "W", "W1":
		return 7 * 24 * 3600
	default:
		return 24 * 3600
	}
}

func activeSegmentLimit(timeframe string) int {
	switch strings.ToUpper(strings.TrimSpace(timeframe)) {
	case "M1":
		return 1600
	case "M5":
		return 360
	case "M15":
		return 140
	case "H1":
		return 48
	case "H4":
		return 18
	case "D1":
		return 5
	case "W", "W1":
		return 3
	default:
		return 200
	}
}

func filterFinalCandles(candles []market.Candle, finalBeforeUnix int64) []market.Candle {
	out := make([]market.Candle, 0, len(candles))
	for _, bar := range candles {
		if bar.Time <= finalBeforeUnix {
			out = append(out, bar)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Time < out[j].Time })
	return out
}

func mergeCandles(finalCandles, active []market.Candle, finalBeforeUnix int64) []market.Candle {
	byTime := make(map[int64]market.Candle, len(finalCandles)+len(active))
	for _, bar := range finalCandles {
		byTime[bar.Time] = bar
	}
	for _, bar := range active {
		if bar.Time > finalBeforeUnix {
			byTime[bar.Time] = bar
		}
	}
	out := make([]market.Candle, 0, len(byTime))
	for _, bar := range byTime {
		out = append(out, bar)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Time < out[j].Time })
	return out
}

func cloneCandles(in []market.Candle) []market.Candle {
	out := make([]market.Candle, len(in))
	copy(out, in)
	return out
}
