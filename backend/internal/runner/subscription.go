package runner

import (
	"context"
	"ila/backend/internal/model"
	"sort"
	"strings"
	"time"
)

// formatFeedTarget menggabungkan feed dan simbol menjadi target engine "FEED:SYMBOL".
// Bila feed kosong (langganan lama), simbol polos dikembalikan apa adanya.
func formatFeedTarget(feed, symbol string) string {
	sym := strings.ToUpper(strings.TrimSpace(symbol))
	f := strings.ToUpper(strings.TrimSpace(feed))
	if f == "" || strings.Contains(sym, ":") {
		return sym
	}
	return f + ":" + sym
}

// SplitFeedTarget memisahkan target "FEED:SYMBOL" menjadi simbol bersih dan feed.
func SplitFeedTarget(raw string) (symbol, feed string) {
	return splitFeedTarget(raw)
}
func splitFeedTarget(raw string) (symbol, feed string) {
	s := strings.ToUpper(strings.TrimSpace(raw))
	if idx := strings.IndexByte(s, ':'); idx > 0 && idx < len(s)-1 {
		return strings.TrimSpace(s[idx+1:]), strings.TrimSpace(s[:idx])
	}
	return s, ""
}

// isTargetEnabled memeriksa apakah target (berkualifikasi feed atau polos) aktif
// pada peta PairGate, sambil tetap kompatibel dengan gate polos di pengujian lama.
func isTargetEnabled(enabled map[string]bool, symbol, feed string) bool {
	if enabled == nil {
		return true
	}
	target := formatFeedTarget(feed, symbol)
	if enabled[target] {
		return true
	}
	hasQualified := false
	for k := range enabled {
		if strings.Contains(k, ":") {
			hasQualified = true
			break
		}
	}
	if !hasQualified {
		return enabled[symbol]
	}
	if feed == "" {
		if enabled[symbol] {
			return true
		}
		suffix := ":" + strings.ToUpper(strings.TrimSpace(symbol))
		for k, ok := range enabled {
			if ok && strings.HasSuffix(k, suffix) {
				return true
			}
		}
	}
	return false
}

// StrategyLocation menyatakan di mana engine untuk satu strategi berada.
type StrategyLocation struct {
	Strategy string
	Addr     string
}

// Requirement adalah kebutuhan satu simbol pada satu strategi.
type Requirement struct {
	Symbol   string
	Strategy string
}

// smtStrategies adalah strategi yang evaluasinya membandingkan instrumen
// korelasi (Smart Money Technique). New ILA 3.0 menggunakan Quarterly Theory
// SSMT mandiri pada satu simbol sehingga tidak menarik feed korelasi tambahan.
var smtStrategies = map[string]bool{}

// ComputeRequirements menyusun daftar (symbol, strategy) yang perlu dihitung
// engine, berdasarkan user aktif, tier, dan pilihan strategi mereka.
//
// Inilah satu-satunya tempat user diterjemahkan menjadi kebutuhan engine,
// sehingga engine tetap buta terhadap siapa pun (plans/15 §2.2).
func (s *Service) ComputeRequirements(ctx context.Context, available []StrategyLocation) (map[string][]string, error) {
	subs, err := s.store.ListActiveSubscriptions(ctx)
	if err != nil {
		return nil, err
	}

	now := s.opts.Clock()
	byStrategy := make(map[string]map[string]bool)

	// Kebutuhan engine selalu berasal dari saklar metode per akun, karena kolom
	// subscription.strategy sudah dihapus. Engine hanya diminta menghitung metode
	// yang benar-benar akan dipakai salah satu akun.

	// PairGate memastikan simbol yang dinonaktifkan admin tidak pernah diminta
	// ke engine. Kegagalan membaca gate tidak boleh mematikan trading: simbol
	// tetap dianggap aktif agar tidak ada posisi yang kehilangan pengawasan.
	var enabled map[string]bool
	if s.opts.PairGate != nil {
		gate, gateErr := s.opts.PairGate.EnabledSymbols(ctx)
		if gateErr != nil {
			s.logger.Warn("gagal membaca katalog pair aktif", "error", gateErr.Error())
		} else {
			enabled = gate
		}
	}

	for _, sub := range subs {
		if !sub.IsActive {
			continue
		}

		user, userErr := s.store.FindUserByID(ctx, sub.UserID)
		if userErr != nil {
			continue
		}
		if user.Status != "" && user.Status != "active" {
			continue
		}

		tier := EffectiveTierWindow(user.Tier, user.TierStartedAt, user.TierExpiresAt, now)

		// Simbol dinonaktifkan admin: tidak diminta ke engine. Posisi yang
		// sudah terbuka tetap dikelola lewat pemantauan posisi.
		if !isTargetEnabled(enabled, sub.Symbol, sub.FeedSource) {
			continue
		}

		// Langganan hanya menyumbang daftar pair (+ server). Metode yang dihitung
		// dibaca dari saklar per akun.
		metode := s.metodeMenyala(ctx, sub.UserID, sub.Symbol)
		target := formatFeedTarget(sub.FeedSource, sub.Symbol)

		for _, strategy := range metode {
			if !StrategyAllowed(tier, strategy) {
				continue
			}
			// Strategi yang belum dirilis tidak boleh membuat engine dijalankan.
			if strategy == "ila-3.0" && !s.opts.Settings.StrategySelectable("ila-3.0") {
				continue
			}
			if strategy == "ila-3.0" && s.ila3BlockedForUser(ctx, user, tier) {
				continue
			}
			if byStrategy[strategy] == nil {
				byStrategy[strategy] = make(map[string]bool)
			}
			byStrategy[strategy][target] = true
		}
	}

	// Hilangkan simbol polos legacy bila feed berkualifikasi untuk simbol yang
	// sama sudah ada atau tersedia di katalog aktif, agar engine tidak men-scan
	// ganda dengan feed fallback (mis. CAPITALCOM).
	normalizeEmptyFeedTargets(byStrategy, enabled)

	// Strategi SMT butuh lilin instrumen pembanding. Tanpa feed itu engine
	// tidak dapat menghitung divergence, walau user hanya melanggan simbol
	// utamanya.
	s.expandCorrelations(ctx, byStrategy, enabled)

	out := make(map[string][]string, len(byStrategy))
	for _, location := range available {
		symbols, ok := byStrategy[location.Strategy]
		if !ok {
			// Tidak ada user yang membutuhkan strategi ini: engine tidak jalan.
			continue
		}
		list := make([]string, 0, len(symbols))
		for symbol := range symbols {
			list = append(list, symbol)
		}
		sort.Strings(list)
		out[location.Strategy] = list
	}

	return out, nil
}

// metodeMenyala mengumpulkan metode yang menyala untuk satu user pada satu
// simbol, digabung dari seluruh akun aktif miliknya.
//
// Pair pantauan bersifat global, tetapi metode bisa berbeda antar akun. Yang
// dibutuhkan engine hanyalah gabungan metode: bila satu akun masih menyalakan
// ILA 3.0, engine tetap harus menghitungnya.
func (s *Service) metodeMenyala(ctx context.Context, userID, symbol string) []string {
	accounts, err := s.store.ListBrokerAccountsByUser(ctx, userID)
	if err != nil {
		// Gagal membaca akun: jatuhkan ke metode bawaan agar engine tetap
		// mendapat feed dan tidak kehilangan sinkronisasi.
		s.logger.Warn("gagal membaca akun untuk saklar metode",
			"user_id", userID, "symbol", symbol, "error", err.Error())
		return []string{"ila-2.0"}
	}

	saklar, err := s.store.EnabledAccountStrategies(ctx, symbol)
	if err != nil {
		s.logger.Warn("gagal membaca saklar metode",
			"user_id", userID, "symbol", symbol, "error", err.Error())
		return []string{"ila-2.0"}
	}

	menyala := make(map[string]bool, 2)
	adaAkunAktif := false
	for _, account := range accounts {
		if !account.IsActive {
			continue
		}
		adaAkunAktif = true
		metode, diatur := saklar[account.ID]
		if !diatur {
			// Belum pernah diatur: bawaan ILA 2.0 menyala.
			menyala["ila-2.0"] = true
			continue
		}
		for strategy, aktif := range metode {
			if aktif {
				menyala[strategy] = true
			}
		}
	}

	// Tidak ada akun broker sama sekali: cek saklar scope pantau tanpa broker.
	if len(accounts) == 0 {
		if metode, diatur := saklar[model.UserWatchScopeID(userID)]; diatur {
			for strategy, aktif := range metode {
				if aktif {
					menyala[strategy] = true
				}
			}
		} else {
			menyala["ila-2.0"] = true
		}
	} else if !adaAkunAktif {
		// Semua akun broker nonaktif: tetap minta feed metode bawaan supaya dasbor
		// punya data saat akun diaktifkan kembali.
		menyala["ila-2.0"] = true
	}

	out := make([]string, 0, len(menyala))
	for _, strategy := range []string{"ila-2.0", "ila-3.0"} {
		if menyala[strategy] {
			out = append(out, strategy)
		}
	}
	return out
}

// normalizeEmptyFeedTargets mencegah subscription legacy tanpa feed_source
// mengirim target polos (mis. "XAUUSD") ke engine saat target ber-feed
// ("FOREXCOM:XAUUSD") sudah diminta atau tersedia di katalog PairGate.
func normalizeEmptyFeedTargets(byStrategy map[string]map[string]bool, enabled map[string]bool) {
	for _, targets := range byStrategy {
		qualifiedSyms := make(map[string]bool, len(targets))
		bareTargets := make([]string, 0)
		for target := range targets {
			sym, feed := splitFeedTarget(target)
			if feed != "" {
				qualifiedSyms[sym] = true
			} else {
				bareTargets = append(bareTargets, target)
			}
		}

		for _, bare := range bareTargets {
			if qualifiedSyms[bare] {
				delete(targets, bare)
				continue
			}
			if enabled == nil || enabled[bare] {
				continue
			}
			suffix := ":" + bare
			var matches []string
			for k, ok := range enabled {
				if ok && strings.HasSuffix(k, suffix) {
					matches = append(matches, k)
				}
			}
			if len(matches) > 0 {
				sort.Strings(matches)
				delete(targets, bare)
				targets[matches[0]] = true
			}
		}
	}
}

// expandCorrelations menambahkan instrumen pembanding SMT ke kebutuhan engine.
//
// Ekspansi hanya satu tingkat: pembanding ditambahkan apa adanya, tanpa ikut
// dipecah lagi, sehingga rantai korelasi tidak pernah melebar tanpa batas.
// Instrumen yang dinonaktifkan admin tetap dilewati, sama seperti simbol utama.
func (s *Service) expandCorrelations(ctx context.Context, byStrategy map[string]map[string]bool, enabled map[string]bool) {
	if s.opts.CorrelationGate == nil {
		return
	}

	needsSMT := false
	for strategy := range byStrategy {
		if smtStrategies[strategy] {
			needsSMT = true
			break
		}
	}
	if !needsSMT {
		return
	}

	correlations, err := s.opts.CorrelationGate.Correlations(ctx)
	if err != nil {
		// Kegagalan membaca korelasi tidak boleh mematikan trading: engine tetap
		// menerima simbol utama, hanya evaluasi SMT yang kehilangan pembanding.
		s.logger.Warn("gagal membaca korelasi pair", "error", err.Error())
		return
	}
	if len(correlations) == 0 {
		return
	}

	for strategy, symbols := range byStrategy {
		if !smtStrategies[strategy] {
			continue
		}
		// Salin kunci lebih dulu: penambahan saat iterasi peta membuat hasil
		// bergantung urutan, padahal kebutuhan engine harus deterministik.
		base := make([]string, 0, len(symbols))
		for symbol := range symbols {
			base = append(base, symbol)
		}
		for _, target := range base {
			sym, feed := splitFeedTarget(target)
			for _, correlated := range correlations[sym] {
				if correlated == "" {
					continue
				}
				if !isTargetEnabled(enabled, correlated, feed) {
					continue
				}
				symbols[formatFeedTarget(feed, correlated)] = true
			}
		}
	}
}

// DiffRequirements membandingkan kebutuhan lama dan baru.
// Hasilnya dipakai untuk memanggil Subscribe/Unsubscribe tanpa memutus
// simbol yang tidak berubah.
func DiffRequirements(old, current []string) (added, removed []string) {
	oldSet := make(map[string]bool, len(old))
	for _, v := range old {
		oldSet[v] = true
	}

	currentSet := make(map[string]bool, len(current))
	for _, v := range current {
		currentSet[v] = true
	}

	// Dibandingkan lewat set, sehingga simbol berulang dihitung sekali.
	for v := range currentSet {
		if !oldSet[v] {
			added = append(added, v)
		}
	}

	for v := range oldSet {
		if !currentSet[v] {
			removed = append(removed, v)
		}
	}

	sort.Strings(added)
	sort.Strings(removed)
	return added, removed
}

// RefreshInterval adalah jeda pemeriksaan ulang kebutuhan engine.
// Perubahan tier atau simbol baru terasa dalam hitungan detik tanpa restart.
const RefreshInterval = 60 * time.Second
