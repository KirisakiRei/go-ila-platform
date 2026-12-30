package repository

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"

	"ila/backend/internal/model"
)

// Pembacaan daftar untuk dashboard. Semua kueri dibatasi userID agar tidak ada
// kebocoran antar akun (plans/12).

// UserSignalLister membaca sinyal pada simbol yang dipantau user.
type UserSignalLister interface {
	ListForUser(ctx context.Context, userID string, since time.Time, limit int) ([]model.Signal, error)
	// ListRadarForUser membaca baris radar (identitas `status-*`) terpisah dari
	// riwayat. Dipisah karena radar punya siklus hidup berbeda: jumlahnya tetap
	// sebanyak slot, dan `published_at`-nya tidak pernah berubah.
	ListRadarForUser(ctx context.Context, userID string, batas int) ([]model.Signal, error)
}

// UserPositionLister membaca posisi user.
type UserPositionLister interface {
	ListByUser(ctx context.Context, userID string, limit int) ([]model.Position, error)
}

// UserAccountStateLister membaca telemetry akun broker user.
type UserAccountStateLister interface {
	ListByUser(ctx context.Context, userID string) ([]model.BrokerAccountState, error)
}

// TimeframePairRef adalah pasangan timeframe yang pernah terlihat pada sinyal.
type TimeframePairRef struct {
	Htf string
	Ltf string
	// Jumlah sinyal yang membawa pasangan ini, dipakai mengurutkan pilihan.
	Jumlah int
}

// ListKnownTimeframes mengembalikan pasangan timeframe yang pernah muncul pada
// sinyal, dikelompokkan per metode analisis.
//
// Sinyal tanpa htf/ltf (dari engine yang belum mengirimkannya) dilewati, sehingga
// hasil kosong berarti "belum ada data", bukan "tidak ada pasangan".
func (r *signalRepository) ListKnownTimeframes(ctx context.Context) (map[string][]TimeframePairRef, error) {
	type row struct {
		Strategy string `gorm:"column:strategy_version"`
		Htf      string
		Ltf      string
		Jumlah   int
	}

	var rows []row
	err := r.db.WithContext(ctx).
		Model(&model.Signal{}).
		Select("strategy_version, htf, ltf, COUNT(*) AS jumlah").
		Where("htf <> '' AND ltf <> ''").
		Group("strategy_version, htf, ltf").
		Order("strategy_version ASC, htf ASC, ltf ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("membaca pasangan timeframe yang dikenal: %w", err)
	}

	out := make(map[string][]TimeframePairRef, len(rows))
	for _, item := range rows {
		out[item.Strategy] = append(out[item.Strategy], TimeframePairRef{
			Htf: item.Htf, Ltf: item.Ltf, Jumlah: item.Jumlah,
		})
	}
	return out, nil
}

// FindPositionSources reads only metadata for the bounded position list.
func (r *signalRepository) FindPositionSources(ctx context.Context, signalIDs []string) (map[string]model.Signal, error) {
	out := make(map[string]model.Signal, len(signalIDs))
	if len(signalIDs) == 0 {
		return out, nil
	}
	var rows []model.Signal
	if err := r.db.WithContext(ctx).Select("signal_id", "htf", "ltf", "feed_source").
		Where("signal_id IN ?", signalIDs).Limit(len(signalIDs)).Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("reading position source metadata: %w", err)
	}
	for _, row := range rows {
		out[row.SignalID] = row
	}
	return out, nil
}

// ListForUser mengembalikan sinyal riwayat pada simbol yang dipantau user.
// SignalListFilter menyaring riwayat sinyal langsung di database per pair/metode/cycle
// agar cycle berfrekuensi rendah (mis. W/H4) tidak tergeser oleh limit global M15/M1.
type SignalListFilter struct {
	Symbol     string
	FeedSource string
	Strategy   string
	Htf        string
	Ltf        string
}

func (f SignalListFilter) IsEmpty() bool {
	return strings.TrimSpace(f.Symbol) == "" &&
		strings.TrimSpace(f.FeedSource) == "" &&
		strings.TrimSpace(f.Strategy) == "" &&
		strings.TrimSpace(f.Htf) == "" &&
		strings.TrimSpace(f.Ltf) == ""
}

// ListForUser membaca sinyal yang sesuai simbol aktif milik user, terbaru dulu.
//
// Baris radar (identitas `status-*`) SENGAJA tidak diambil di sini. Baris itu
// memakai ID tetap per slot sehingga jumlahnya bertambah seiring jumlah slot,
// dan dulu ikut memakan jatah `limit`. Ketika jumlah slot melebihi limit,
// seluruh jatah habis oleh radar dan riwayat tidak pernah terkirim sama sekali.
// Radar kini punya jalannya sendiri lewat ListRadarForUser.
func (r *signalRepository) ListForUser(ctx context.Context, userID string, since time.Time, limit int) ([]model.Signal, error) {
	return r.ListForUserFiltered(ctx, userID, since, limit, SignalListFilter{})
}

// ListForUserFiltered membaca riwayat sinyal user dengan penyaringan opsional
// langsung pada query SQL (symbol, feed_source, strategy_version, htf, ltf).
func (r *signalRepository) ListForUserFiltered(ctx context.Context, userID string, since time.Time, limit int, filter SignalListFilter) ([]model.Signal, error) {
	if r.radarTTL > 0 && limit > 0 && limit <= signalListCacheFetchLimit {
		return r.listForUserFilteredCached(ctx, userID, since, limit, filter)
	}
	var signals []model.Signal

	q := r.db.WithContext(ctx).
		Model(&model.Signal{}).
		// EXISTS dipakai, bukan JOIN ke subscription.
		//
		// JOIN membuat satu sinyal bisa muncul berkali-kali bila ada lebih dari
		// satu baris langganan untuk simbol yang sama, sehingga dulu harus
		// ditambal SELECT DISTINCT. Tambalan itu justru merusak: PostgreSQL
		// menolak DISTINCT yang ORDER BY-nya memuat ekspresi di luar select
		// list (SQLSTATE 42P10), sehingga /api/v1/signals gagal 500 dan seluruh
		// dashboard tampak kosong. EXISTS tidak pernah menggandakan baris, jadi
		// DISTINCT tidak lagi dibutuhkan.
		Where("EXISTS (SELECT 1 FROM subscription s WHERE s.symbol = signal.symbol AND s.user_id = ? AND s.is_active = ? AND s.deleted_at IS NULL AND (s.feed_source = '' OR signal.feed_source = '' OR UPPER(s.feed_source) = UPPER(signal.feed_source)))", userID, true).
		Where("signal.published_at >= ?", since).
		Where("signal.signal_id NOT LIKE 'status-%'")

	if sym := strings.ToUpper(strings.TrimSpace(filter.Symbol)); sym != "" {
		q = q.Where("signal.symbol = ?", sym)
	}
	if strat := strings.TrimSpace(filter.Strategy); strat != "" {
		q = q.Where("signal.strategy_version = ?", strat)
	}
	if htfAliases := TimeframeAliases(filter.Htf); len(htfAliases) > 0 {
		q = q.Where("signal.htf IN ?", htfAliases)
	}
	if ltfAliases := TimeframeAliases(filter.Ltf); len(ltfAliases) > 0 {
		q = q.Where("signal.ltf IN ?", ltfAliases)
	}
	if feed := strings.ToUpper(strings.TrimSpace(filter.FeedSource)); feed != "" {
		q = q.Where("(signal.feed_source = '' OR UPPER(signal.feed_source) = ?)", feed)
	}

	err := q.
		Order("signal.published_at DESC").
		Limit(limit).
		Find(&signals).Error
	if err != nil {
		return nil, fmt.Errorf("membaca sinyal user: %w", err)
	}
	return signals, nil
}

// ListRadarForUser mengembalikan baris radar terkini untuk simbol yang dipantau user.
//
// Baris radar memakai identitas tetap per slot dan `published_at`-nya beku sejak
// slot lahir, sedangkan `updated_at` berubah setiap kali engine mengirim kemajuan
// baru. Pengurutan karena itu memakai `updated_at`: dengan `published_at`, slot
// paling basi justru terurut paling atas dan radar terbaca tidak bergerak.
//
// `batas` membatasi jumlah baris agar respons tetap wajar bila jumlah slot tumbuh.
func (r *signalRepository) ListRadarForUser(ctx context.Context, userID string, batas int) ([]model.Signal, error) {
	if r.radarTTL > 0 {
		return r.listRadarForUserCached(ctx, userID, batas)
	}
	var signals []model.Signal

	err := r.db.WithContext(ctx).
		Model(&model.Signal{}).
		Where("EXISTS (SELECT 1 FROM subscription s WHERE s.symbol = signal.symbol AND s.user_id = ? AND s.is_active = ? AND s.deleted_at IS NULL AND (s.feed_source = '' OR signal.feed_source = '' OR UPPER(s.feed_source) = UPPER(signal.feed_source)))", userID, true).
		Where("signal.signal_id LIKE ?", "status-%").
		Order("COALESCE(signal.updated_at, signal.published_at) DESC").
		Limit(batas).
		Find(&signals).Error
	if err != nil {
		return nil, fmt.Errorf("membaca radar user: %w", err)
	}
	return signals, nil
}

func (r *signalRepository) loadUserSubsCached(ctx context.Context, userID string) ([]userSubFilter, string, error) {
	nowFn := r.radarClock
	if nowFn == nil {
		nowFn = time.Now
	}
	now := nowFn()

	r.subMu.RLock()
	if entry, ok := r.subCache[userID]; ok && now.Sub(entry.cachedAt) < r.radarTTL {
		r.subMu.RUnlock()
		return entry.subs, entry.key, nil
	}
	r.subMu.RUnlock()

	var subs []userSubFilter
	if err := r.db.WithContext(ctx).
		Model(&model.Subscription{}).
		Select("symbol, feed_source").
		Where("user_id = ? AND is_active = ? AND deleted_at IS NULL", userID, true).
		Find(&subs).Error; err != nil {
		return nil, "", fmt.Errorf("membaca langganan sinyal user: %w", err)
	}

	parts := make([]string, len(subs))
	for i, s := range subs {
		parts[i] = strings.ToUpper(strings.TrimSpace(s.Symbol)) + "|" + strings.ToUpper(strings.TrimSpace(s.FeedSource))
	}
	sort.Strings(parts)
	dedup := parts[:0]
	for _, p := range parts {
		if len(dedup) == 0 || dedup[len(dedup)-1] != p {
			dedup = append(dedup, p)
		}
	}
	key := strings.Join(dedup, ",")

	r.subMu.Lock()
	if r.subCache == nil {
		r.subCache = make(map[string]cachedUserSubsEntry)
	}
	if len(r.subCache) >= userSubsCacheMaxEntries {
		for k, v := range r.subCache {
			if now.Sub(v.cachedAt) >= r.radarTTL {
				delete(r.subCache, k)
			}
		}
		if len(r.subCache) >= userSubsCacheMaxEntries {
			clear(r.subCache)
		}
	}
	r.subCache[userID] = cachedUserSubsEntry{subs: subs, key: key, cachedAt: now}
	r.subMu.Unlock()
	return subs, key, nil
}

func (r *signalRepository) listForUserFilteredCached(ctx context.Context, userID string, since time.Time, limit int, filter SignalListFilter) ([]model.Signal, error) {
	subs, subsKey, err := r.loadUserSubsCached(ctx, userID)
	if err != nil {
		return nil, err
	}
	if len(subs) == 0 {
		return []model.Signal{}, nil
	}

	sym := strings.ToUpper(strings.TrimSpace(filter.Symbol))
	feed := strings.ToUpper(strings.TrimSpace(filter.FeedSource))
	strat := strings.TrimSpace(filter.Strategy)
	htf := CanonTimeframe(filter.Htf)
	ltf := CanonTimeframe(filter.Ltf)

	// Jika pemanggil menyaring 1 simbol spesifik, pastikan user memang berlangganan
	// simbol (dan feed yang cocok) sebelum menyentuh cache bersama.
	cacheScope := subsKey
	if sym != "" {
		matchedFeed := false
		allFeeds := false
		var allowedFeeds []string
		for _, s := range subs {
			if strings.ToUpper(strings.TrimSpace(s.Symbol)) != sym {
				continue
			}
			sf := strings.ToUpper(strings.TrimSpace(s.FeedSource))
			if sf == "" {
				allFeeds = true
				matchedFeed = true
				break
			}
			if feed == "" || feed == sf {
				matchedFeed = true
				allowedFeeds = append(allowedFeeds, sf)
			}
		}
		if !matchedFeed {
			return []model.Signal{}, nil
		}
		if allFeeds || feed != "" {
			// Semua user yang menonton simbol+feed yang sama berbagi 1 kunci cache global.
			cacheScope = "SYM:" + sym
		} else {
			sort.Strings(allowedFeeds)
			cacheScope = "SYM:" + sym + ":" + strings.Join(allowedFeeds, "+")
		}
	}

	cacheKey := cacheScope + "\x00" + sym + "|" + feed + "|" + strat + "|" + htf + "|" + ltf
	nowFn := r.radarClock
	if nowFn == nil {
		nowFn = time.Now
	}

	now := nowFn()
	r.listMu.RLock()
	entry, hit := r.listCache[cacheKey]
	r.listMu.RUnlock()

	var rows []model.Signal
	if hit && now.Sub(entry.cachedAt) < r.radarTTL {
		rows = entry.rows
	} else {
		v, sfErr, _ := r.listGroup.Do(cacheKey, func() (any, error) {
			nowInner := nowFn()
			r.listMu.RLock()
			if cur, ok := r.listCache[cacheKey]; ok && nowInner.Sub(cur.cachedAt) < r.radarTTL {
				r.listMu.RUnlock()
				return cur.rows, nil
			}
			r.listMu.RUnlock()

			// Lepaskan pembatalan konteks pemanggil pertama agar 1 tab browser yang
			// ditutup tidak menggagalkan kueri bersama untuk puluhan user lain.
			qCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()

			var loaded []model.Signal
			q := r.db.WithContext(qCtx).
				Model(&model.Signal{}).
				Where("EXISTS (SELECT 1 FROM subscription s WHERE s.symbol = signal.symbol AND s.user_id = ? AND s.is_active = ? AND s.deleted_at IS NULL AND (s.feed_source = '' OR signal.feed_source = '' OR UPPER(s.feed_source) = UPPER(signal.feed_source)))", userID, true).
				Where("signal.signal_id NOT LIKE 'status-%'")

			if sym != "" {
				q = q.Where("signal.symbol = ?", sym)
			}
			if strat != "" {
				q = q.Where("signal.strategy_version = ?", strat)
			}
			if htfAliases := TimeframeAliases(filter.Htf); len(htfAliases) > 0 {
				q = q.Where("signal.htf IN ?", htfAliases)
			}
			if ltfAliases := TimeframeAliases(filter.Ltf); len(ltfAliases) > 0 {
				q = q.Where("signal.ltf IN ?", ltfAliases)
			}
			if feed != "" {
				q = q.Where("(signal.feed_source = '' OR UPPER(signal.feed_source) = ?)", feed)
			}
			if qErr := q.Order("signal.published_at DESC").Limit(signalListCacheFetchLimit).Find(&loaded).Error; qErr != nil {
				return nil, fmt.Errorf("membaca sinyal user: %w", qErr)
			}

			r.listMu.Lock()
			if r.listCache == nil {
				r.listCache = make(map[string]cachedSignalListEntry)
			}
			for k, v := range r.listCache {
				if nowInner.Sub(v.cachedAt) >= r.radarTTL {
					delete(r.listCache, k)
				}
			}
			for len(r.listCache) >= signalListCacheMaxEntries {
				var oldestKey string
				var oldestTime time.Time
				for k, v := range r.listCache {
					if oldestKey == "" || v.lastUsed.Before(oldestTime) {
						oldestKey = k
						oldestTime = v.lastUsed
					}
				}
				if oldestKey == "" {
					break
				}
				delete(r.listCache, oldestKey)
			}
			r.listCache[cacheKey] = cachedSignalListEntry{
				rows:     loaded,
				cachedAt: nowInner,
				lastUsed: nowInner,
			}
			r.listMu.Unlock()
			return loaded, nil
		})
		if sfErr != nil {
			return nil, sfErr
		}
		rows = v.([]model.Signal)
	}

	out := make([]model.Signal, 0, min(limit, len(rows)))
	for i := range rows {
		if !since.IsZero() && rows[i].PublishedAt.Before(since) {
			// Terurut DESC berdasarkan published_at: seluruh baris berikutnya pasti lebih lama.
			break
		}
		out = append(out, rows[i])
		if len(out) >= limit {
			break
		}
	}
	return out, nil
}

func (r *signalRepository) loadGlobalRadarCached(ctx context.Context) ([]model.Signal, error) {
	nowFn := r.radarClock
	if nowFn == nil {
		nowFn = time.Now
	}

	now := nowFn()
	r.radarMu.RLock()
	if !r.radarCachedAt.IsZero() && now.Sub(r.radarCachedAt) < r.radarTTL {
		cached := r.radarCached
		r.radarMu.RUnlock()
		return cached, nil
	}
	r.radarMu.RUnlock()

	v, err, _ := r.radarGroup.Do("global-radar", func() (any, error) {
		nowInner := nowFn()
		r.radarMu.RLock()
		if !r.radarCachedAt.IsZero() && nowInner.Sub(r.radarCachedAt) < r.radarTTL {
			cached := r.radarCached
			r.radarMu.RUnlock()
			return cached, nil
		}
		r.radarMu.RUnlock()

		qCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()

		// Batas 2000 slot radar global cukup untuk ratusan pair x strategi x cycle
		// sambil menjaga konsumsi RAM micro-cache tetap kecil (<2 MB).
		var global []model.Signal
		qErr := r.db.WithContext(qCtx).
			Model(&model.Signal{}).
			Where("signal.signal_id LIKE ?", "status-%").
			Order("COALESCE(signal.updated_at, signal.published_at) DESC").
			Limit(2000).
			Find(&global).Error
		if qErr != nil {
			return nil, fmt.Errorf("membaca radar global: %w", qErr)
		}

		r.radarMu.Lock()
		r.radarCached = global
		r.radarCachedAt = nowInner
		r.radarMu.Unlock()
		return global, nil
	})
	if err != nil {
		return nil, err
	}
	return v.([]model.Signal), nil
}

func (r *signalRepository) listRadarForUserCached(ctx context.Context, userID string, batas int) ([]model.Signal, error) {
	subs, _, err := r.loadUserSubsCached(ctx, userID)
	if err != nil {
		return nil, err
	}
	if len(subs) == 0 {
		return []model.Signal{}, nil
	}

	global, err := r.loadGlobalRadarCached(ctx)
	if err != nil {
		return nil, err
	}

	bySym := make(map[string][]string, len(subs))
	for _, s := range subs {
		bySym[s.Symbol] = append(bySym[s.Symbol], strings.ToUpper(strings.TrimSpace(s.FeedSource)))
	}

	capHint := len(global)
	if batas > 0 && batas < capHint {
		capHint = batas
	}
	out := make([]model.Signal, 0, capHint)
	for i := range global {
		sig := global[i]
		feeds, ok := bySym[sig.Symbol]
		if !ok {
			continue
		}
		sigFeed := strings.ToUpper(strings.TrimSpace(sig.FeedSource))
		matched := false
		for _, f := range feeds {
			if f == "" || sigFeed == "" || f == sigFeed {
				matched = true
				break
			}
		}
		if !matched {
			continue
		}
		out = append(out, sig)
		if batas > 0 && len(out) >= batas {
			break
		}
	}
	return out, nil
}

// ListByUser mengembalikan posisi user, terbaru lebih dulu.
func (r *positionRepository) ListByUser(ctx context.Context, userID string, limit int) ([]model.Position, error) {
	var positions []model.Position

	err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("opened_at DESC").
		Limit(limit).
		Find(&positions).Error
	if err != nil {
		return nil, fmt.Errorf("membaca posisi user: %w", err)
	}
	return positions, nil
}

type brokerAccountStateRepository struct {
	db *gorm.DB
}

// NewBrokerAccountStateRepository membuat pembaca telemetry akun.
func NewBrokerAccountStateRepository(db *gorm.DB) BrokerAccountStateRepository {
	return &brokerAccountStateRepository{db: db}
}

// ListByUser mengembalikan telemetry terakhir seluruh akun broker user.
func (r *brokerAccountStateRepository) ListByUser(ctx context.Context, userID string) ([]model.BrokerAccountState, error) {
	var states []model.BrokerAccountState

	err := r.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Find(&states).Error
	if err != nil {
		return nil, fmt.Errorf("membaca status akun: %w", err)
	}
	return states, nil
}
