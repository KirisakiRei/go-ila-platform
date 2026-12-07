package repository

import (
	"context"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

// Seed korelasi harus menunjuk simbol yang benar-benar ada di katalog: admin
// service menolak simbol asing, dan data seed tidak melewati validasi itu.
func TestDefaultPairSeedsKorelasiKonsisten(t *testing.T) {
	_, pairs := DefaultPairSeeds()

	known := make(map[string]bool, len(pairs))
	for _, p := range pairs {
		known[p.Symbol] = true
	}

	for _, p := range pairs {
		if p.CorrelatedSymbols == "" {
			continue
		}

		seen := make(map[string]bool)
		var list []string
		for _, part := range strings.Split(p.CorrelatedSymbols, ",") {
			value := strings.TrimSpace(part)
			if value == "" {
				t.Fatalf("%s: entri korelasi kosong pada %q", p.Symbol, p.CorrelatedSymbols)
			}
			if value != strings.ToUpper(value) {
				t.Errorf("%s: korelasi %q harus huruf besar", p.Symbol, value)
			}
			if seen[value] {
				t.Errorf("%s: korelasi %q berulang", p.Symbol, value)
			}
			seen[value] = true
			if value == p.Symbol {
				t.Errorf("%s: korelasi diri sendiri tidak boleh ada", p.Symbol)
			}
			if !known[value] {
				t.Errorf("%s: korelasi %q tidak ada di katalog seed", p.Symbol, value)
			}
			list = append(list, value)
		}

		if !sort.StringsAreSorted(list) {
			t.Errorf("%s: korelasi %q harus urut abjad", p.Symbol, p.CorrelatedSymbols)
		}
	}
}

func TestMultiServerMigrationDanSeedTidakMerusakSubscription(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("buka sqlite: %v", err)
	}
	ctx := context.Background()

	// Simulasikan skema produksi lama: trading_pair berindeks unik di symbol saja,
	// subscription belum punya feed_source terisi, BTCUSDT masih BINANCE, USTEC masih alias lama.
	if err := db.AutoMigrate(&model.PairCategory{}, &model.PairGroup{}, &model.TradingPair{}, &model.Subscription{}); err != nil {
		t.Fatalf("automigrate awal: %v", err)
	}
	if err := db.Exec(`DROP INDEX IF EXISTS idx_trading_pair_symbol_feed`).Error; err != nil {
		t.Fatalf("drop composite index: %v", err)
	}
	if err := db.Exec(`CREATE UNIQUE INDEX idx_trading_pair_symbol ON trading_pair(symbol)`).Error; err != nil {
		t.Fatalf("buat indeks lama: %v", err)
	}

	catFx := model.PairCategory{Key: "forex", Label: "Forex", SortOrder: 10, IsEnabled: true}
	catIdx := model.PairCategory{Key: "indices", Label: "Indices", SortOrder: 20, IsEnabled: true}
	catCrypto := model.PairCategory{Key: "crypto", Label: "Crypto", SortOrder: 40, IsEnabled: true}
	for _, c := range []*model.PairCategory{&catFx, &catIdx, &catCrypto} {
		if err := db.Create(c).Error; err != nil {
			t.Fatalf("seed kategori: %v", err)
		}
	}

	legacyPairs := []model.TradingPair{
		{Symbol: "EURUSD", DisplayName: "EURUSD", CategoryID: catFx.ID, FeedSource: "", IsEnabled: true},
		{Symbol: "USTEC", DisplayName: "USTEC", CategoryID: catIdx.ID, Aliases: "NAS100,US100,NDX", FeedSource: "", IsEnabled: true},
		{Symbol: "BTCUSD", DisplayName: "BTCUSD", CategoryID: catCrypto.ID, FeedSource: "", IsEnabled: true},
		{Symbol: "BTCUSDT", DisplayName: "BTCUSDT", CategoryID: catCrypto.ID, FeedSource: "BINANCE", IsEnabled: true},
	}
	for i := range legacyPairs {
		if err := db.Create(&legacyPairs[i]).Error; err != nil {
			t.Fatalf("seed legacy pair %s: %v", legacyPairs[i].Symbol, err)
		}
	}

	legacySubs := []model.Subscription{
		{UserID: "u1", Symbol: "EURUSD", FeedSource: "", IsActive: true},
		{UserID: "u2", Symbol: "USTEC", FeedSource: "", IsActive: true},
		{UserID: "u3", Symbol: "BTCUSD", FeedSource: "", IsActive: true},
		{UserID: "u4", Symbol: "BTCUSDT", FeedSource: "", IsActive: true},
	}
	for i := range legacySubs {
		if err := db.Create(&legacySubs[i]).Error; err != nil {
			t.Fatalf("seed legacy sub %s: %v", legacySubs[i].Symbol, err)
		}
	}

	// Jalankan urutan migrasi persis seperti cmd/migrate/main.go (2x untuk uji idempoten).
	for run := 1; run <= 2; run++ {
		if err := PrepareMultiServerPairSchema(ctx, db); err != nil {
			t.Fatalf("run %d PrepareMultiServerPairSchema: %v", run, err)
		}
		if err := db.AutoMigrate(&model.PairCategory{}, &model.PairGroup{}, &model.TradingPair{}, &model.Subscription{}); err != nil {
			t.Fatalf("run %d AutoMigrate: %v", run, err)
		}
		if _, err := SeedPairs(ctx, db, time.Now().UTC()); err != nil {
			t.Fatalf("run %d SeedPairs: %v", run, err)
		}
		if _, err := BackfillSubscriptionFeedSource(ctx, db); err != nil {
			t.Fatalf("run %d BackfillSubscriptionFeedSource: %v", run, err)
		}
	}

	// 1. Seluruh langganan lama tetap aktif dengan feed_source yang benar.
	wantFeeds := map[string]string{
		"EURUSD":  "FOREXCOM",
		"USTEC":   "FOREXCOM",
		"BTCUSD":  "BINANCE",
		"BTCUSDT": "BINANCE_FUTURES",
	}
	for sym, wantFeed := range wantFeeds {
		var sub model.Subscription
		if err := db.Where("symbol = ? AND is_active = ?", sym, true).First(&sub).Error; err != nil {
			t.Fatalf("langganan %s hilang setelah migrasi: %v", sym, err)
		}
		if sub.FeedSource != wantFeed {
			t.Errorf("subscription %s feed_source = %q, ingin %q", sym, sub.FeedSource, wantFeed)
		}
	}

	// 2. NZDUSD memiliki 4 server sekaligus dan SOLUSDT ada di BINANCE_FUTURES.
	var nzdCount int64
	db.Model(&model.TradingPair{}).Where("symbol = ?", "NZDUSD").Count(&nzdCount)
	if nzdCount < 4 {
		t.Errorf("jumlah server NZDUSD = %d, ingin >= 4", nzdCount)
	}
	var sol model.TradingPair
	if err := db.Where("symbol = ? AND feed_source = ?", "SOLUSDT", "BINANCE_FUTURES").First(&sol).Error; err != nil {
		t.Errorf("SOLUSDT BINANCE_FUTURES tidak ikut di-seed: %v", err)
	}
}
