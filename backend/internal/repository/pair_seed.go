package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"ila/backend/internal/model"
)

// PairSeedCategory mendeskripsikan satu kategori beserta grup dan pair awalnya.
type PairSeedCategory struct {
	Key       string
	Label     string
	SortOrder int
	Groups    []PairSeedGroup
}

// PairSeedGroup adalah sub-kategori bawaan.
type PairSeedGroup struct {
	Key       string
	Label     string
	SortOrder int
}

// PairSeedPair adalah pair bawaan beserta kategori, grup, dan server feed-nya.
type PairSeedPair struct {
	Symbol      string
	FeedSource  string
	DisplayName string
	CategoryKey string
	GroupKey    string
	Aliases     string
	// CorrelatedSymbols adalah simbol pembanding SMT bawaan, dipisah koma.
	// Hanya data awal; admin bebas mengubahnya lewat panel.
	CorrelatedSymbols string
	SortOrder         int
	Description       string
}

// expandServers menghasilkan beberapa baris PairSeedPair untuk simbol sama di
// beberapa server candle dengan urutan prioritas yang rapi.
func expandServers(base PairSeedPair, feeds []string) []PairSeedPair {
	out := make([]PairSeedPair, 0, len(feeds))
	for i, feed := range feeds {
		item := base
		item.FeedSource = feed
		item.SortOrder = base.SortOrder + i
		out = append(out, item)
	}
	return out
}

// DefaultPairSeeds mengembalikan katalog pair multi-server yang terverifikasi
// langsung di TradingView (FOREXCOM, OANDA, ICMARKETS, PEPPERSTONE, CAPITALCOM,
// FPMARKETS) dan Binance USD-M Futures (BINANCE_FUTURES) untuk perpetual crypto.
func DefaultPairSeeds() (categories []PairSeedCategory, pairs []PairSeedPair) {
	categories = []PairSeedCategory{
		{
			Key: "forex", Label: "Forex", SortOrder: 10,
			Groups: []PairSeedGroup{
				{Key: "usd", Label: "USD Quote", SortOrder: 10},
				{Key: "jpy", Label: "JPY Quote", SortOrder: 20},
				{Key: "eur", Label: "EUR Quote", SortOrder: 30},
				{Key: "gbp", Label: "GBP Quote", SortOrder: 40},
			},
		},
		{
			Key: "indices", Label: "Indices", SortOrder: 20,
			Groups: []PairSeedGroup{
				{Key: "us", Label: "US", SortOrder: 10},
				{Key: "eu", Label: "Europe", SortOrder: 20},
			},
		},
		{
			Key: "commodity", Label: "Commodity", SortOrder: 30,
			Groups: []PairSeedGroup{
				{Key: "metals", Label: "Metals", SortOrder: 10},
				{Key: "energy", Label: "Energy", SortOrder: 20},
			},
		},
		{
			Key: "crypto", Label: "Crypto", SortOrder: 40,
			Groups: []PairSeedGroup{
				{Key: "major", Label: "Major", SortOrder: 10},
				{Key: "altcoin", Label: "Altcoins", SortOrder: 20},
			},
		},
	}

	fxServers := []string{"FOREXCOM", "OANDA", "ICMARKETS", "PEPPERSTONE"}
	metalServers := []string{"FOREXCOM", "OANDA", "ICMARKETS", "PEPPERSTONE", "CAPITALCOM"}
	indexServers := []string{"FOREXCOM", "ICMARKETS", "PEPPERSTONE", "OANDA", "CAPITALCOM"}

	add := func(base PairSeedPair, feeds ...string) {
		pairs = append(pairs, expandServers(base, feeds)...)
	}

	// Forex — USD Quote
	add(PairSeedPair{Symbol: "EURUSD", DisplayName: "Euro vs US Dollar", CategoryKey: "forex", GroupKey: "usd", Aliases: "EUR/USD", CorrelatedSymbols: "GBPUSD", SortOrder: 10}, fxServers...)
	add(PairSeedPair{Symbol: "GBPUSD", DisplayName: "British Pound vs US Dollar", CategoryKey: "forex", GroupKey: "usd", Aliases: "GBP/USD", CorrelatedSymbols: "EURUSD", SortOrder: 20}, fxServers...)
	add(PairSeedPair{Symbol: "AUDUSD", DisplayName: "Australian Dollar vs US Dollar", CategoryKey: "forex", GroupKey: "usd", Aliases: "AUD/USD", CorrelatedSymbols: "NZDUSD", SortOrder: 30}, fxServers...)
	add(PairSeedPair{Symbol: "NZDUSD", DisplayName: "New Zealand Dollar vs US Dollar", CategoryKey: "forex", GroupKey: "usd", Aliases: "NZD/USD", CorrelatedSymbols: "AUDUSD", SortOrder: 40}, fxServers...)
	add(PairSeedPair{Symbol: "USDCAD", DisplayName: "US Dollar vs Canadian Dollar", CategoryKey: "forex", GroupKey: "usd", Aliases: "USD/CAD", SortOrder: 50}, fxServers...)
	add(PairSeedPair{Symbol: "USDCHF", DisplayName: "US Dollar vs Swiss Franc", CategoryKey: "forex", GroupKey: "usd", Aliases: "USD/CHF", SortOrder: 60}, fxServers...)

	// Forex — JPY Quote
	add(PairSeedPair{Symbol: "USDJPY", DisplayName: "US Dollar vs Japanese Yen", CategoryKey: "forex", GroupKey: "jpy", Aliases: "USD/JPY", CorrelatedSymbols: "EURJPY,GBPJPY", SortOrder: 70}, fxServers...)
	add(PairSeedPair{Symbol: "EURJPY", DisplayName: "Euro vs Japanese Yen", CategoryKey: "forex", GroupKey: "jpy", Aliases: "EUR/JPY", CorrelatedSymbols: "GBPJPY,USDJPY", SortOrder: 80}, fxServers...)
	add(PairSeedPair{Symbol: "GBPJPY", DisplayName: "British Pound vs Japanese Yen", CategoryKey: "forex", GroupKey: "jpy", Aliases: "GBP/JPY", CorrelatedSymbols: "EURJPY,USDJPY", SortOrder: 90}, fxServers...)
	add(PairSeedPair{Symbol: "AUDJPY", DisplayName: "Australian Dollar vs Japanese Yen", CategoryKey: "forex", GroupKey: "jpy", Aliases: "AUD/JPY", CorrelatedSymbols: "NZDJPY", SortOrder: 100}, fxServers...)
	add(PairSeedPair{Symbol: "CADJPY", DisplayName: "Canadian Dollar vs Japanese Yen", CategoryKey: "forex", GroupKey: "jpy", Aliases: "CAD/JPY", SortOrder: 110}, fxServers...)
	add(PairSeedPair{Symbol: "NZDJPY", DisplayName: "New Zealand Dollar vs Japanese Yen", CategoryKey: "forex", GroupKey: "jpy", Aliases: "NZD/JPY", CorrelatedSymbols: "AUDJPY", SortOrder: 120}, fxServers...)

	// Forex — EUR & GBP Crosses
	add(PairSeedPair{Symbol: "EURGBP", DisplayName: "Euro vs British Pound", CategoryKey: "forex", GroupKey: "gbp", Aliases: "EUR/GBP", CorrelatedSymbols: "EURUSD,GBPUSD", SortOrder: 130}, fxServers...)
	add(PairSeedPair{Symbol: "EURAUD", DisplayName: "Euro vs Australian Dollar", CategoryKey: "forex", GroupKey: "eur", Aliases: "EUR/AUD", SortOrder: 140}, fxServers...)
	add(PairSeedPair{Symbol: "EURCAD", DisplayName: "Euro vs Canadian Dollar", CategoryKey: "forex", GroupKey: "eur", Aliases: "EUR/CAD", SortOrder: 150}, fxServers...)
	add(PairSeedPair{Symbol: "GBPAUD", DisplayName: "British Pound vs Australian Dollar", CategoryKey: "forex", GroupKey: "gbp", Aliases: "GBP/AUD", SortOrder: 160}, fxServers...)
	add(PairSeedPair{Symbol: "GBPCAD", DisplayName: "British Pound vs Canadian Dollar", CategoryKey: "forex", GroupKey: "gbp", Aliases: "GBP/CAD", SortOrder: 170}, fxServers...)

	// Indices — US & EU
	// USTEC dipertahankan untuk kompatibilitas langganan eksisting & cTrader;
	// NAS100 dan US100 tersedia sebagai instrumen terpisah dengan alias NASDAQ bersama.
	add(PairSeedPair{Symbol: "USTEC", DisplayName: "US Tech 100", CategoryKey: "indices", GroupKey: "us", Aliases: "NASDAQ,NDX", CorrelatedSymbols: "US30,US500", SortOrder: 10}, "FOREXCOM", "ICMARKETS")
	add(PairSeedPair{Symbol: "NAS100", DisplayName: "Nasdaq 100", CategoryKey: "indices", GroupKey: "us", Aliases: "NASDAQ,NDX", CorrelatedSymbols: "US30,US500", SortOrder: 20}, "FOREXCOM", "PEPPERSTONE", "CAPITALCOM", "OANDA")
	add(PairSeedPair{Symbol: "US100", DisplayName: "US 100 Index", CategoryKey: "indices", GroupKey: "us", Aliases: "NASDAQ,NDX", CorrelatedSymbols: "US30,US500", SortOrder: 30}, "FPMARKETS")
	add(PairSeedPair{Symbol: "US30", DisplayName: "Wall Street 30", CategoryKey: "indices", GroupKey: "us", Aliases: "DOW30,DJ30", CorrelatedSymbols: "US500,USTEC", SortOrder: 40}, indexServers...)
	add(PairSeedPair{Symbol: "US500", DisplayName: "US 500", CategoryKey: "indices", GroupKey: "us", Aliases: "SPX500,SP500", CorrelatedSymbols: "US30,USTEC", SortOrder: 50}, indexServers...)
	add(PairSeedPair{Symbol: "GER40", DisplayName: "Germany 40", CategoryKey: "indices", GroupKey: "eu", Aliases: "DAX40,DE40", SortOrder: 60}, "FOREXCOM", "ICMARKETS", "PEPPERSTONE", "CAPITALCOM")

	// Commodity — Metals & Energy
	add(PairSeedPair{Symbol: "XAUUSD", DisplayName: "Gold vs US Dollar", CategoryKey: "commodity", GroupKey: "metals", Aliases: "GOLD,XAU/USD", CorrelatedSymbols: "XAGUSD,XAUEUR", SortOrder: 10}, metalServers...)
	add(PairSeedPair{Symbol: "XAGUSD", DisplayName: "Silver vs US Dollar", CategoryKey: "commodity", GroupKey: "metals", Aliases: "SILVER,XAG/USD", CorrelatedSymbols: "XAUUSD", SortOrder: 20}, fxServers...)
	add(PairSeedPair{Symbol: "XAUEUR", DisplayName: "Gold vs Euro", CategoryKey: "commodity", GroupKey: "metals", Aliases: "XAU/EUR", CorrelatedSymbols: "XAUUSD", SortOrder: 30}, "FOREXCOM", "OANDA")
	add(PairSeedPair{Symbol: "USOIL", DisplayName: "WTI Crude Oil", CategoryKey: "commodity", GroupKey: "energy", Aliases: "WTI,CRUDEOIL", SortOrder: 40}, "FOREXCOM", "ICMARKETS", "CAPITALCOM")

	// Crypto — Major (pertahankan BTCUSD/ETHUSD BINANCE agar langganan lama tetap utuh)
	add(PairSeedPair{Symbol: "BTCUSDT", DisplayName: "Bitcoin Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "major", Aliases: "BTC/USDT,BITCOIN", CorrelatedSymbols: "ETHUSDT", SortOrder: 10}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "ETHUSDT", DisplayName: "Ethereum Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "major", Aliases: "ETH/USDT,ETHEREUM", CorrelatedSymbols: "BTCUSDT", SortOrder: 20}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "SOLUSDT", DisplayName: "Solana Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "major", Aliases: "SOL/USDT,SOLANA", CorrelatedSymbols: "BTCUSDT,ETHUSDT", SortOrder: 30}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "BNBUSDT", DisplayName: "BNB Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "major", Aliases: "BNB/USDT", CorrelatedSymbols: "BTCUSDT", SortOrder: 40}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "XRPUSDT", DisplayName: "XRP Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "major", Aliases: "XRP/USDT,RIPPLE", CorrelatedSymbols: "BTCUSDT", SortOrder: 50}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "BTCUSD", DisplayName: "Bitcoin vs US Dollar", CategoryKey: "crypto", GroupKey: "major", Aliases: "BTC/USD,XBTUSD", CorrelatedSymbols: "ETHUSD", SortOrder: 60}, "BINANCE")
	add(PairSeedPair{Symbol: "ETHUSD", DisplayName: "Ethereum vs US Dollar", CategoryKey: "crypto", GroupKey: "major", Aliases: "ETH/USD", CorrelatedSymbols: "BTCUSD", SortOrder: 70}, "BINANCE")

	// Crypto — Altcoins (Binance USD-M Perpetual, terverifikasi aktif di fapi.binance.com)
	add(PairSeedPair{Symbol: "DOGEUSDT", DisplayName: "Dogecoin Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "DOGE/USDT,DOGECOIN", CorrelatedSymbols: "BTCUSDT", SortOrder: 100}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "ADAUSDT", DisplayName: "Cardano Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "ADA/USDT,CARDANO", CorrelatedSymbols: "BTCUSDT", SortOrder: 110}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "AVAXUSDT", DisplayName: "Avalanche Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "AVAX/USDT,AVALANCHE", CorrelatedSymbols: "BTCUSDT,SOLUSDT", SortOrder: 120}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "LINKUSDT", DisplayName: "Chainlink Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "LINK/USDT,CHAINLINK", CorrelatedSymbols: "BTCUSDT,ETHUSDT", SortOrder: 130}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "SUIUSDT", DisplayName: "Sui Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "SUI/USDT", CorrelatedSymbols: "BTCUSDT,SOLUSDT", SortOrder: 140}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "LTCUSDT", DisplayName: "Litecoin Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "LTC/USDT,LITECOIN", CorrelatedSymbols: "BTCUSDT", SortOrder: 150}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "DOTUSDT", DisplayName: "Polkadot Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "DOT/USDT,POLKADOT", CorrelatedSymbols: "BTCUSDT", SortOrder: 160}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "NEARUSDT", DisplayName: "NEAR Protocol Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "NEAR/USDT", CorrelatedSymbols: "BTCUSDT,SOLUSDT", SortOrder: 170}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "OPUSDT", DisplayName: "Optimism Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "OP/USDT,OPTIMISM", CorrelatedSymbols: "ETHUSDT", SortOrder: 180}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "ARBUSDT", DisplayName: "Arbitrum Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "ARB/USDT,ARBITRUM", CorrelatedSymbols: "ETHUSDT", SortOrder: 190}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "AAVEUSDT", DisplayName: "Aave Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "AAVE/USDT", CorrelatedSymbols: "ETHUSDT", SortOrder: 200}, "BINANCE_FUTURES")
	add(PairSeedPair{Symbol: "TRXUSDT", DisplayName: "TRON Perpetual (USDT)", CategoryKey: "crypto", GroupKey: "altcoin", Aliases: "TRX/USDT,TRON", CorrelatedSymbols: "BTCUSDT", SortOrder: 210}, "BINANCE_FUTURES")

	return categories, pairs
}

// SeedPairs mengisi katalog pair bawaan bila belum ada.
//
// Seed bersifat aditif dan idempoten: kategori, grup, atau pair yang sudah ada
// tidak pernah ditimpa, sehingga perubahan admin tidak hilang saat migrasi
// dijalankan ulang. Nilai yang dihitung adalah jumlah pair baru.
// PairContract adalah metadata kontrak bawaan sebuah simbol.
//
// Dipakai kalkulator risiko untuk mengubah jumlah lot menjadi nominal uang:
//
//	risiko_nominal = |entry - sl| x value_per_lot x lots
//
// Angka-angkanya adalah nilai umum retail broker. Admin dapat mengubahnya per
// pair lewat panel katalog, dan spesifikasi broker tetap menimpa saat eksekusi.
type PairContract struct {
	ValuePerLot  float64
	ContractSize float64
	MinLot       float64
	MaxLot       float64
	LotStep      float64
}

// DefaultContractForCategory mengembalikan metadata kontrak menurut kategori
// dan simbol. Nilai ini hanya titik awal; tidak pernah menimpa isian admin.
func DefaultContractForCategory(categoryKey, symbol string) PairContract {
	base := PairContract{MinLot: 0.01, MaxLot: 10, LotStep: 0.01}

	switch categoryKey {
	case "forex":
		base.ContractSize = 100_000
		base.ValuePerLot = 100_000
		// Pair ber-quote JPY: nilai 1.0 pergerakan harga sekitar 1/100 dari
		// pair ber-quote USD, karena harga dinyatakan per 0.01 yen.
		if strings.HasSuffix(symbol, "JPY") {
			base.ValuePerLot = 1_000
		}
	case "indices":
		base.ContractSize = 1
		base.ValuePerLot = 1
	case "crypto":
		base.ContractSize = 1
		base.ValuePerLot = 1
	case "commodity":
		switch {
		case symbol == "XAUUSD", symbol == "XAUEUR":
			base.ContractSize = 100 // 1 lot = 100 troy ounce
			base.ValuePerLot = 100
		case symbol == "XAGUSD":
			base.ContractSize = 5_000 // 1 lot = 5000 troy ounce
			base.ValuePerLot = 5_000
		default:
			// Energi (USOIL): 1 lot = 1000 barel.
			base.ContractSize = 1_000
			base.ValuePerLot = 1_000
		}
	}

	return base
}

func SeedPairs(ctx context.Context, db *gorm.DB, at time.Time) (int, error) {
	categories, pairs := DefaultPairSeeds()

	seeded := 0
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		categoryID := make(map[string]string, len(categories))

		for _, cat := range categories {
			var existing model.PairCategory
			// Unscoped: baris yang pernah dihapus (soft delete) masih memegang
			// kunci unik, sehingga pembuatan ulang akan gagal. Baris terhapus
			// sengaja dilewati agar katalog tidak menghidupkan kembali data
			// yang sudah dibuang admin.
			err := tx.Unscoped().Where("LOWER(key) = ?", cat.Key).First(&existing).Error
			if err == nil {
				if existing.DeletedAt.Valid {
					continue
				}
				categoryID[cat.Key] = existing.ID
			} else if errors.Is(err, gorm.ErrRecordNotFound) {
				row := &model.PairCategory{
					Key:       cat.Key,
					Label:     cat.Label,
					SortOrder: cat.SortOrder,
					IsEnabled: true,
				}
				row.CreatedAt = at
				row.UpdatedAt = at
				if err := tx.Create(row).Error; err != nil {
					return fmt.Errorf("menyiapkan kategori %s: %w", cat.Key, err)
				}
				categoryID[cat.Key] = row.ID
			} else {
				return fmt.Errorf("membaca kategori %s: %w", cat.Key, err)
			}

			for _, grp := range cat.Groups {
				var existingGroup model.PairGroup
				err := tx.Unscoped().Where("category_id = ? AND LOWER(key) = ?", categoryID[cat.Key], grp.Key).First(&existingGroup).Error
				if err == nil {
					// Grup terhapus tidak dibuatkan ulang, juga tidak dipakai
					continue
				}
				if !errors.Is(err, gorm.ErrRecordNotFound) {
					return fmt.Errorf("membaca grup %s: %w", grp.Key, err)
				}
				group := &model.PairGroup{
					CategoryID: categoryID[cat.Key],
					Key:        grp.Key,
					Label:      grp.Label,
					SortOrder:  grp.SortOrder,
					IsEnabled:  true,
				}
				group.CreatedAt = at
				group.UpdatedAt = at
				if err := tx.Create(group).Error; err != nil {
					return fmt.Errorf("menyiapkan grup %s: %w", grp.Key, err)
				}
			}
		}

		groupID := make(map[string]string)
		var groups []model.PairGroup
		if err := tx.Find(&groups).Error; err != nil {
			return fmt.Errorf("membaca grup pair: %w", err)
		}
		for _, grp := range groups {
			groupID[grp.CategoryID+"|"+grp.Key] = grp.ID
		}

		for _, pair := range pairs {
			catID, ok := categoryID[pair.CategoryKey]
			if !ok {
				continue
			}
			var existing model.TradingPair
			feed := strings.ToUpper(strings.TrimSpace(pair.FeedSource))
			err := tx.Unscoped().Where("symbol = ? AND UPPER(feed_source) = ?", pair.Symbol, feed).First(&existing).Error
			if err == nil {
				// Korelasi dan metadata kontrak hanya diisi bila masih kosong;
				// nilai yang sudah diubah admin tidak pernah ditimpa migrasi.
				patch := map[string]any{}
				if existing.CorrelatedSymbols == "" && pair.CorrelatedSymbols != "" {
					patch["correlated_symbols"] = pair.CorrelatedSymbols
				}
				contract := DefaultContractForCategory(pair.CategoryKey, pair.Symbol)
				if existing.ValuePerLot <= 0 && contract.ValuePerLot > 0 {
					patch["value_per_lot"] = contract.ValuePerLot
				}
				if existing.ContractSize <= 0 && contract.ContractSize > 0 {
					patch["contract_size"] = contract.ContractSize
				}
				if len(patch) > 0 {
					if err := tx.Model(&model.TradingPair{}).
						Where("id = ?", existing.ID).
						Updates(patch).Error; err != nil {
						return fmt.Errorf("mengisi metadata %s: %w", pair.Symbol, err)
					}
				}
				continue
			}
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return fmt.Errorf("memeriksa pair %s (%s): %w", pair.Symbol, feed, err)
			}

			contract := DefaultContractForCategory(pair.CategoryKey, pair.Symbol)
			row := &model.TradingPair{
				Symbol:            pair.Symbol,
				FeedSource:        feed,
				DisplayName:       pair.DisplayName,
				CategoryID:        catID,
				Aliases:           pair.Aliases,
				CorrelatedSymbols: pair.CorrelatedSymbols,
				SortOrder:         pair.SortOrder,
				IsEnabled:         true,
				Description:       pair.Description,
				ValuePerLot:       contract.ValuePerLot,
				ContractSize:      contract.ContractSize,
				MinLot:            contract.MinLot,
				MaxLot:            contract.MaxLot,
				LotStep:           contract.LotStep,
			}
			if id, ok := groupID[catID+"|"+pair.GroupKey]; ok {
				gid := id
				row.GroupID = &gid
			}
			row.CreatedAt = at
			row.UpdatedAt = at
			if err := tx.Create(row).Error; err != nil {
				return fmt.Errorf("menyiapkan pair %s (%s): %w", pair.Symbol, feed, err)
			}
			seeded++
		}

		return nil
	})

	return seeded, err
}

// PrepareMultiServerPairSchema menyiapkan tabel trading_pair sebelum AutoMigrate
// membuat indeks unik komposit (symbol, feed_source).
//
// Idempoten dan aman dijalankan berulang:
//  1. Mengisi feed_source kosong pada pair eksisting sesuai default (*USDT -> BINANCE_FUTURES,
//     BTCUSD/ETHUSD -> BINANCE, sisanya -> FOREXCOM).
//  2. Meng-upgrade BTCUSDT yang masih BINANCE menjadi BINANCE_FUTURES bila belum ada.
//  3. Merapikan alias bawaan USTEC ("NAS100,US100,NDX" -> "NASDAQ,NDX") agar NAS100 & US100
//     bisa berdiri sebagai instrumen terpisah.
//  4. Menghapus indeks unik lama idx_trading_pair_symbol (hanya symbol).
func PrepareMultiServerPairSchema(ctx context.Context, db *gorm.DB) error {
	if !db.WithContext(ctx).Migrator().HasTable(&model.TradingPair{}) {
		return nil
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec(`
			UPDATE trading_pair
			SET feed_source = 'BINANCE_FUTURES'
			WHERE (feed_source = '' OR feed_source IS NULL)
			  AND LENGTH(symbol) > 4 AND UPPER(symbol) LIKE '%USDT'
		`).Error; err != nil {
			return fmt.Errorf("backfill trading_pair USDT feed: %w", err)
		}
		if err := tx.Exec(`
			UPDATE trading_pair
			SET feed_source = 'BINANCE'
			WHERE (feed_source = '' OR feed_source IS NULL)
			  AND UPPER(symbol) IN ('BTCUSD','ETHUSD','BNBUSD','SOLUSD','XRPUSD','ADAUSD','DOGEUSD','PAXGUSD')
		`).Error; err != nil {
			return fmt.Errorf("backfill trading_pair crypto USD feed: %w", err)
		}
		if err := tx.Exec(`
			UPDATE trading_pair
			SET feed_source = 'FOREXCOM'
			WHERE (feed_source = '' OR feed_source IS NULL)
		`).Error; err != nil {
			return fmt.Errorf("backfill trading_pair default feed: %w", err)
		}
		// Upgrade BTCUSDT (BINANCE -> BINANCE_FUTURES) bila baris BINANCE_FUTURES belum ada.
		if err := tx.Exec(`
			UPDATE trading_pair
			SET feed_source = 'BINANCE_FUTURES'
			WHERE UPPER(symbol) = 'BTCUSDT' AND UPPER(feed_source) = 'BINANCE'
			  AND NOT EXISTS (
				SELECT 1 FROM trading_pair t2
				WHERE UPPER(t2.symbol) = 'BTCUSDT' AND UPPER(t2.feed_source) = 'BINANCE_FUTURES'
			  )
		`).Error; err != nil {
			return fmt.Errorf("upgrade BTCUSDT feed: %w", err)
		}
		// Rapikan alias bawaan USTEC agar NAS100 dan US100 bisa hadir sebagai instrumen tersendiri.
		if err := tx.Exec(`
			UPDATE trading_pair
			SET aliases = 'NASDAQ,NDX'
			WHERE UPPER(symbol) = 'USTEC' AND UPPER(aliases) = 'NAS100,US100,NDX'
		`).Error; err != nil {
			return fmt.Errorf("rapikan alias USTEC: %w", err)
		}
		if err := tx.Exec(`DROP INDEX IF EXISTS idx_trading_pair_symbol`).Error; err != nil {
			return fmt.Errorf("hapus indeks lama idx_trading_pair_symbol: %w", err)
		}
		return nil
	})
}

// BackfillSubscriptionFeedSource mengisi subscription.feed_source untuk langganan
// eksisting user agar tidak ada satu pun langganan yang rusak setelah multi-server.
func BackfillSubscriptionFeedSource(ctx context.Context, db *gorm.DB) (int64, error) {
	if !db.WithContext(ctx).Migrator().HasTable(&model.Subscription{}) {
		return 0, nil
	}
	var updated int64
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// 1. Jika pair_id terisi, ambil feed_source dari trading_pair terkait.
		res := tx.Exec(`
			UPDATE subscription
			SET feed_source = (
				SELECT p.feed_source FROM trading_pair p
				WHERE p.id = subscription.pair_id AND p.feed_source <> ''
				LIMIT 1
			)
			WHERE (feed_source = '' OR feed_source IS NULL)
			  AND pair_id IS NOT NULL AND pair_id <> ''
			  AND EXISTS (SELECT 1 FROM trading_pair p WHERE p.id = subscription.pair_id AND p.feed_source <> '')
		`)
		if res.Error != nil {
			return fmt.Errorf("backfill subscription via pair_id: %w", res.Error)
		}
		updated += res.RowsAffected

		// 2. Pasangan berakhiran USDT -> BINANCE_FUTURES.
		res = tx.Exec(`
			UPDATE subscription
			SET feed_source = 'BINANCE_FUTURES'
			WHERE (feed_source = '' OR feed_source IS NULL)
			  AND LENGTH(symbol) > 4 AND UPPER(symbol) LIKE '%USDT'
		`)
		if res.Error != nil {
			return fmt.Errorf("backfill subscription USDT: %w", res.Error)
		}
		updated += res.RowsAffected

		// 3. Upgrade langganan BTCUSDT yang masih BINANCE -> BINANCE_FUTURES.
		res = tx.Exec(`
			UPDATE subscription
			SET feed_source = 'BINANCE_FUTURES'
			WHERE UPPER(symbol) = 'BTCUSDT' AND UPPER(feed_source) = 'BINANCE'
		`)
		if res.Error != nil {
			return fmt.Errorf("upgrade subscription BTCUSDT: %w", res.Error)
		}
		updated += res.RowsAffected

		// 4. Crypto berakhiran USD (BTCUSD, ETHUSD, dst) -> BINANCE.
		res = tx.Exec(`
			UPDATE subscription
			SET feed_source = 'BINANCE'
			WHERE (feed_source = '' OR feed_source IS NULL)
			  AND UPPER(symbol) IN ('BTCUSD','ETHUSD','BNBUSD','SOLUSD','XRPUSD','ADAUSD','DOGEUSD','PAXGUSD')
		`)
		if res.Error != nil {
			return fmt.Errorf("backfill subscription crypto USD: %w", res.Error)
		}
		updated += res.RowsAffected

		// 5. Sisanya cocokkan ke trading_pair dengan sort_order terkecil, atau fallback FOREXCOM.
		res = tx.Exec(`
			UPDATE subscription
			SET feed_source = COALESCE(
				(SELECT p.feed_source FROM trading_pair p
				 WHERE UPPER(p.symbol) = UPPER(subscription.symbol) AND p.feed_source <> '' AND p.deleted_at IS NULL
				 ORDER BY p.sort_order ASC, p.id ASC LIMIT 1),
				'FOREXCOM'
			)
			WHERE (feed_source = '' OR feed_source IS NULL)
		`)
		if res.Error != nil {
			return fmt.Errorf("backfill subscription default feed: %w", res.Error)
		}
		updated += res.RowsAffected

		return nil
	})
	return updated, err
}
