package assistant

import (
	"context"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"ila/backend/internal/market"
)

type candleCacheEntry struct {
	candles   []market.Candle
	usedFeed  string
	expiresAt time.Time
	storedAt  time.Time
}

// CandleTTLCache menyimpan hasil fetch candle sementara dengan batas entri dan
// singleflight agar permintaan bersamaan tidak memukul feed berulang kali.
type CandleTTLCache struct {
	mu          sync.Mutex
	entries     map[string]candleCacheEntry
	ttl         time.Duration
	maxEntries  int
	loadTimeout time.Duration
	sf          singleflight.Group
	now         func() time.Time
}

// NewCandleTTLCache membuat cache candle TTL terbatas.
func NewCandleTTLCache(ttl time.Duration, maxEntries int) *CandleTTLCache {
	if ttl <= 0 {
		ttl = 45 * time.Second
	}
	if maxEntries <= 0 {
		maxEntries = 128
	}
	return &CandleTTLCache{
		entries:     make(map[string]candleCacheEntry, maxEntries),
		ttl:         ttl,
		maxEntries:  maxEntries,
		loadTimeout: 10 * time.Second,
		now:         time.Now,
	}
}

type candleLoadResult struct {
	candles  []market.Candle
	usedFeed string
}

// GetOrLoad membaca candle dari cache bila masih segar atau memuatnya sekali lintas goroutine.
func (c *CandleTTLCache) GetOrLoad(
	ctx context.Context,
	key string,
	loader func(context.Context) ([]market.Candle, string, error),
) ([]market.Candle, string, bool, error) {
	now := c.now()
	c.mu.Lock()
	if item, ok := c.entries[key]; ok && now.Before(item.expiresAt) {
		c.mu.Unlock()
		return item.candles, item.usedFeed, true, nil
	}
	c.mu.Unlock()

	ch := c.sf.DoChan(key, func() (any, error) {
		loadCtx, cancel := context.WithTimeout(context.Background(), c.loadTimeout)
		defer cancel()

		candles, feed, err := loader(loadCtx)
		if err != nil {
			return nil, err
		}
		res := candleLoadResult{candles: candles, usedFeed: feed}
		c.store(key, res)
		return res, nil
	})

	select {
	case <-ctx.Done():
		return nil, "", false, ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return nil, "", false, res.Err
		}
		loaded, _ := res.Val.(candleLoadResult)
		return loaded.candles, loaded.usedFeed, res.Shared, nil
	}
}

func (c *CandleTTLCache) store(key string, res candleLoadResult) {
	now := c.now()
	c.mu.Lock()
	defer c.mu.Unlock()

	if len(c.entries) >= c.maxEntries {
		var oldestKey string
		var oldestTime time.Time
		for k, e := range c.entries {
			if !now.Before(e.expiresAt) {
				delete(c.entries, k)
				continue
			}
			if oldestKey == "" || e.storedAt.Before(oldestTime) {
				oldestKey = k
				oldestTime = e.storedAt
			}
		}
		if len(c.entries) >= c.maxEntries && oldestKey != "" {
			delete(c.entries, oldestKey)
		}
	}

	c.entries[key] = candleCacheEntry{
		candles:   res.candles,
		usedFeed:  res.usedFeed,
		expiresAt: now.Add(c.ttl),
		storedAt:  now,
	}
}
