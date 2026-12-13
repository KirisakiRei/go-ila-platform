package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ila/backend/internal/model"
)

func fiveTierCatalog(now time.Time) ([]model.Plan, map[string]map[string]string, map[string]int64) {
	plusFeatures := func(accounts string) map[string]string {
		return map[string]string{
			model.FeatureAccountLimit:            accounts,
			model.FeatureMaxSymbols:              "-1",
			model.FeatureMaxCycles:               "0",
			model.FeatureMaxSymbolsILA3:          "-1",
			model.FeatureAutoExecute:             "true",
			model.FeatureSignalDelay:             "0",
			model.FeatureStrategies:              "ila-2.0,ila-3.0",
			model.FeatureILA3Status:              "general",
			model.FeatureReasonAI:                "true",
			model.FeatureMaxTotalRisk:            "5",
			model.FeatureMaxDailyTrades:          "-1",
			model.FeatureDailyTradeWarnAt:        "0",
			model.FeatureLocalConnector:          "true",
			model.FeatureBacktestEnabled:         "false",
			model.FeatureBacktestDailyQuota:      "0",
			model.FeatureAIDailyQuota:            "80",
			model.FeatureMaxDailySignalsPerCycle: "0",
		}
	}

	plans := []model.Plan{
		{
			Code: model.TierFree, Name: "Free", PriceUSDCents: 0, CompareAtUSDCents: 0, Interval: "monthly",
			IsActive: true, IsPublic: true, SortOrder: 0,
			Description: "Lihat cara radar ILA membaca peluang pasar.",
			UpdatedAt:   now,
		},
		{
			Code: model.TierBasic, Name: "Basic", PriceUSDCents: 300, CompareAtUSDCents: 500, Interval: "monthly",
			IsActive: true, IsPublic: true, SortOrder: 1,
			Description: "Eksekusi sinyal langsung di akun broker Anda.",
			UpdatedAt:   now,
		},
		{
			Code: model.TierPlus, Name: "Plus (2 Akun)", PriceUSDCents: 500, CompareAtUSDCents: 900, Interval: "monthly",
			IsActive: true, IsPublic: true, SortOrder: 2,
			Description: "Semua pair terbuka, multi-akun, dan kuota AI lebih lega.",
			UpdatedAt:   now,
		},
		{
			Code: model.TierPlus3, Name: "Plus (3 Akun)", PriceUSDCents: 700, CompareAtUSDCents: 1200, Interval: "monthly",
			IsActive: true, IsPublic: true, SortOrder: 3,
			Description: "Semua pair terbuka, 3 akun broker, dan kuota AI lebih lega.",
			UpdatedAt:   now,
		},
		{
			Code: model.TierPlus5, Name: "Plus (5 Akun)", PriceUSDCents: 1000, CompareAtUSDCents: 1800, Interval: "monthly",
			IsActive: true, IsPublic: true, SortOrder: 4,
			Description: "Semua pair terbuka, 5 akun broker, dan kuota AI lebih lega.",
			UpdatedAt:   now,
		},
		{
			Code: model.TierPlus10, Name: "Plus (10 Akun)", PriceUSDCents: 1700, CompareAtUSDCents: 3000, Interval: "monthly",
			IsActive: true, IsPublic: true, SortOrder: 5,
			Description: "Semua pair terbuka, 10 akun broker, dan kuota AI lebih lega.",
			UpdatedAt:   now,
		},
		{
			Code: model.TierUltimate, Name: "Ultimate (Legacy)", PriceUSDCents: 900, CompareAtUSDCents: 0, Interval: "monthly",
			IsActive: false, IsPublic: false, SortOrder: 90,
			Description: "Paket lama (digantikan oleh varian Plus 5 Akun).",
			UpdatedAt:   now,
		},
		{
			Code: model.TierPioneer, Name: "Pioneer", PriceUSDCents: 0, CompareAtUSDCents: 0, Interval: "monthly",
			IsActive: true, IsPublic: false, SortOrder: 99,
			Description: "Akses privat inner circle (invite-only): semua pair, 10 akun broker, fitur penuh.",
			UpdatedAt:   now,
		},
	}

	features := map[string]map[string]string{
		model.TierFree: {
			model.FeatureAccountLimit:            "0",
			model.FeatureMaxSymbols:              "1",
			model.FeatureMaxCycles:               "0",
			model.FeatureMaxSymbolsILA3:          "0",
			model.FeatureAutoExecute:             "false",
			model.FeatureSignalDelay:             "0",
			model.FeatureStrategies:              "ila-2.0",
			model.FeatureILA3Status:              "coming_soon",
			model.FeatureReasonAI:                "false",
			model.FeatureMaxTotalRisk:            "0",
			model.FeatureMaxDailyTrades:          "0",
			model.FeatureDailyTradeWarnAt:        "0",
			model.FeatureLocalConnector:          "false",
			model.FeatureBacktestEnabled:         "false",
			model.FeatureBacktestDailyQuota:      "0",
			model.FeatureAIDailyQuota:            "0",
			model.FeatureMaxDailySignalsPerCycle: "2",
		},
		model.TierBasic: {
			model.FeatureAccountLimit:            "1",
			model.FeatureMaxSymbols:              "15",
			model.FeatureMaxCycles:               "0",
			model.FeatureMaxSymbolsILA3:          "0",
			model.FeatureAutoExecute:             "true",
			model.FeatureSignalDelay:             "0",
			model.FeatureStrategies:              "ila-2.0",
			model.FeatureILA3Status:              "coming_soon",
			model.FeatureReasonAI:                "true",
			model.FeatureMaxTotalRisk:            "5",
			model.FeatureMaxDailyTrades:          "-1",
			model.FeatureDailyTradeWarnAt:        "0",
			model.FeatureLocalConnector:          "true",
			model.FeatureBacktestEnabled:         "false",
			model.FeatureBacktestDailyQuota:      "0",
			model.FeatureAIDailyQuota:            "25",
			model.FeatureMaxDailySignalsPerCycle: "0",
		},
		model.TierPlus:     plusFeatures("2"),
		model.TierPlus3:    plusFeatures("3"),
		model.TierPlus5:    plusFeatures("5"),
		model.TierPlus10:   plusFeatures("10"),
		model.TierUltimate: plusFeatures("5"),
		model.TierPioneer: {
			model.FeatureAccountLimit:            "10",
			model.FeatureMaxSymbols:              "-1",
			model.FeatureMaxCycles:               "0",
			model.FeatureMaxSymbolsILA3:          "-1",
			model.FeatureAutoExecute:             "true",
			model.FeatureSignalDelay:             "0",
			model.FeatureStrategies:              "ila-2.0,ila-3.0",
			model.FeatureILA3Status:              "general",
			model.FeatureReasonAI:                "true",
			model.FeatureMaxTotalRisk:            "5",
			model.FeatureMaxDailyTrades:          "-1",
			model.FeatureDailyTradeWarnAt:        "0",
			model.FeatureLocalConnector:          "true",
			model.FeatureBacktestEnabled:         "false",
			model.FeatureBacktestDailyQuota:      "0",
			model.FeatureAIDailyQuota:            "100",
			model.FeatureMaxDailySignalsPerCycle: "0",
		},
	}

	guards := map[string]int64{
		model.TierFree:     0,
		model.TierBasic:    150,
		model.TierPlus:     300,
		model.TierPlus3:    400,
		model.TierPlus5:    600,
		model.TierPlus10:   1000,
		model.TierUltimate: 500,
		model.TierPioneer:  0,
	}

	return plans, features, guards
}

func planRowMap(plan model.Plan) map[string]any {
	return map[string]any{
		"code":                 plan.Code,
		"name":                 plan.Name,
		"price_usd_cents":      plan.PriceUSDCents,
		"compare_at_usd_cents": plan.CompareAtUSDCents,
		"interval":             plan.Interval,
		"is_active":            plan.IsActive,
		"is_public":            plan.IsPublic,
		"sort_order":           plan.SortOrder,
		"description":          plan.Description,
		"updated_at":           plan.UpdatedAt,
	}
}

// MigrateBillingToUSD memastikan kolom legacy *_idr pada PostgreSQL memiliki
// nilai bawaan 0 (tidak menolak INSERT baru) dan menyelaraskan paket berbayar
// yang masih bernilai price_usd_cents=0 ke katalog USD awal ($3/$5/$9).
func MigrateBillingToUSD(ctx context.Context, db *gorm.DB) error {
	if db.Dialector.Name() == "postgres" {
		legacyCols := []struct {
			table string
			col   string
		}{
			{"plan", "price_idr"},
			{"price_override", "price_idr"},
			{"pricing_guard", "min_price_idr"},
			{"coupon", "min_amount_idr"},
			{"coupon_redemption", "discount_idr"},
			{"credit_balance", "balance_idr"},
			{"credit_code", "amount_idr"},
			{"credit_redemption", "amount_idr"},
			{"credit_transaction", "delta_idr"},
			{"credit_transaction", "balance_after"},
			{"invoice", "amount_idr"},
			{"invoice", "discount_idr"},
			{"invoice", "credit_idr"},
			{"invoice", "tax_idr"},
			{"invoice", "total_idr"},
			{"payment", "amount_idr"},
			{"payment", "fee_idr"},
			{"refund", "amount_idr"},
		}
		for _, item := range legacyCols {
			stmt := fmt.Sprintf(
				`DO $$ BEGIN
					IF EXISTS (
						SELECT 1 FROM information_schema.columns
						WHERE table_name = '%s' AND column_name = '%s'
					) THEN
						ALTER TABLE %s ALTER COLUMN %s SET DEFAULT 0;
						ALTER TABLE %s ALTER COLUMN %s DROP NOT NULL;
					END IF;
				END $$;`,
				item.table, item.col, item.table, item.col, item.table, item.col,
			)
			if err := db.WithContext(ctx).Exec(stmt).Error; err != nil {
				return fmt.Errorf("melonggarkan kolom legacy %s.%s: %w", item.table, item.col, err)
			}
		}
	}

	// Isi price_usd_cents & min_price_usd_cents bila baris lama baru ditambah
	// kolom USD sehingga nilainya masih 0 untuk tier berbayar.
	now := time.Now().UTC()
	plans, _, guards := fiveTierCatalog(now)
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for _, p := range plans {
			if p.PriceUSDCents <= 0 {
				continue
			}
			if err := tx.Model(&model.Plan{}).
				Where("code = ? AND price_usd_cents = 0", p.Code).
				Updates(map[string]any{"price_usd_cents": p.PriceUSDCents, "updated_at": now}).Error; err != nil {
				return fmt.Errorf("backfill price_usd_cents %s: %w", p.Code, err)
			}
		}
		for code, minCents := range guards {
			if minCents <= 0 {
				continue
			}
			if err := tx.Model(&model.PricingGuard{}).
				Where("plan_code = ? AND min_price_usd_cents = 0", code).
				Updates(map[string]any{"min_price_usd_cents": minCents, "updated_at": now}).Error; err != nil {
				return fmt.Errorf("backfill min_price_usd_cents %s: %w", code, err)
			}
		}
		return nil
	})
}

// SeedPlans mengisi paket bawaan bila belum ada. Nilainya sengaja dapat
// diubah admin lewat panel, jadi seed ini hanya titik awal.
func SeedPlans(ctx context.Context, db *gorm.DB) error {
	now := time.Now().UTC()
	plans, features, guards := fiveTierCatalog(now)

	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for _, plan := range plans {
			// DoNothing: harga yang sudah disesuaikan admin tidak ditimpa seed.
			// Pakai map agar nilai false (is_public=false pada pioneer) tetap ditulis
			// dan tidak diganti DEFAULT true oleh GORM/DB.
			if err := tx.Model(&model.Plan{}).Clauses(clause.OnConflict{DoNothing: true}).Create(planRowMap(plan)).Error; err != nil {
				return fmt.Errorf("mengisi paket %s: %w", plan.Code, err)
			}
		}

		for code, values := range features {
			for key, value := range values {
				row := &model.PlanFeature{PlanCode: code, FeatureKey: key, Value: value}
				if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(row).Error; err != nil {
					return fmt.Errorf("mengisi fitur %s.%s: %w", code, key, err)
				}
			}
		}

		for code, min := range guards {
			// Pagar harga wajib ada: tanpa baris ini paket berbayar ditolak
			// saat checkout. Paket yang ditambah admin juga harus punya pagar,
			// jadi baris yang hilang dibuatkan dengan batas yang sama.
			guard := &model.PricingGuard{PlanCode: code, MinPriceUSDCents: min, UpdatedBy: "seed", UpdatedAt: now}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(guard).Error; err != nil {
				return fmt.Errorf("mengisi batas bawah %s: %w", code, err)
			}
		}
		return nil
	})
}

// SyncFiveTierPlans menyelaraskan harga, visibilitas, fitur, dan batas bawah
// 5 tier ke database produksi secara eksplisit dan idempoten (plans/30, plans/33).
func SyncFiveTierPlans(ctx context.Context, db *gorm.DB) error {
	now := time.Now().UTC()
	plans, features, guards := fiveTierCatalog(now)
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for _, plan := range plans {
			if err := tx.Model(&model.Plan{}).Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "code"}},
				DoUpdates: clause.AssignmentColumns([]string{"name", "price_usd_cents", "compare_at_usd_cents", "interval", "is_active", "is_public", "sort_order", "description", "updated_at"}),
			}).Create(planRowMap(plan)).Error; err != nil {
				return fmt.Errorf("menyelaraskan paket %s: %w", plan.Code, err)
			}
		}

		for code, values := range features {
			for key, value := range values {
				row := &model.PlanFeature{PlanCode: code, FeatureKey: key, Value: value}
				if err := tx.Clauses(clause.OnConflict{
					Columns:   []clause.Column{{Name: "plan_code"}, {Name: "feature_key"}},
					DoUpdates: clause.AssignmentColumns([]string{"value"}),
				}).Create(row).Error; err != nil {
					return fmt.Errorf("menyelaraskan fitur %s.%s: %w", code, key, err)
				}
			}
		}

		for code, min := range guards {
			guard := &model.PricingGuard{PlanCode: code, MinPriceUSDCents: min, UpdatedBy: "sync-five-tier", UpdatedAt: now}
			if err := tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "plan_code"}},
				DoUpdates: clause.AssignmentColumns([]string{"min_price_usd_cents", "updated_by", "updated_at"}),
			}).Create(guard).Error; err != nil {
				return fmt.Errorf("menyelaraskan batas bawah %s: %w", code, err)
			}
		}

		return nil
	})
}

// PromoteActiveUsersToPioneer memindahkan seluruh akun non-admin aktif eksisting
// (inner circle) ke tier pioneer tanpa masa berlaku dan mencatat log auditnya.
// Idempoten: akun yang sudah pioneer dilewati.
func PromoteActiveUsersToPioneer(ctx context.Context, db *gorm.DB) (int64, error) {
	now := time.Now().UTC()
	var promoted int64

	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var users []model.User
		if err := tx.
			Where("role = ? AND status = ? AND tier <> ?", "user", model.UserStatusActive, model.TierPioneer).
			Find(&users).Error; err != nil {
			return fmt.Errorf("membaca pengguna aktif untuk migrasi pioneer: %w", err)
		}

		for _, u := range users {
			res := tx.Model(&model.User{}).
				Where("id = ? AND tier <> ?", u.ID, model.TierPioneer).
				Updates(map[string]any{
					"tier":             model.TierPioneer,
					"tier_started_at":  now,
					"tier_expires_at":  nil,
					"grace_until":      nil,
					"trial_expires_at": nil,
					"runner_dirty_at":  now,
				})
			if res.Error != nil {
				return fmt.Errorf("memindahkan user %s ke pioneer: %w", u.ID, res.Error)
			}
			if res.RowsAffected == 0 {
				continue
			}

			beforeJSON, _ := json.Marshal(map[string]any{"tier": u.Tier})
			afterJSON, _ := json.Marshal(map[string]any{"tier": model.TierPioneer, "days": 0})
			entry := &model.AuditLog{
				ID:          uuid.NewString(),
				UserID:      "system-migrate",
				ActorID:     "system-migrate",
				ActorType:   "system",
				Event:       "user.tier_change",
				Action:      "user.tier_change",
				Entity:      "user",
				EntityID:    u.ID,
				TargetType:  "user",
				TargetID:    u.ID,
				Reason:      "Migrasi akun aktif inner circle ke tier pioneer (Plan 30)",
				BeforeState: string(beforeJSON),
				AfterState:  string(afterJSON),
				CreatedAt:   now,
			}
			if err := tx.Create(entry).Error; err != nil {
				return fmt.Errorf("mencatat audit migrasi pioneer %s: %w", u.ID, err)
			}
			promoted++
		}
		return nil
	})
	return promoted, err
}

// TierFeature membaca satu fitur paket dari database dengan nilai cadangan.
// Dipakai Runner dan backend agar batas tier tidak lagi tertulis di kode.
func TierFeature(ctx context.Context, db *gorm.DB, tier, key, fallback string) string {
	var row model.PlanFeature
	err := db.WithContext(ctx).Where("plan_code = ? AND feature_key = ?", tier, key).Limit(1).Find(&row).Error
	if err != nil || row.Value == "" {
		return fallback
	}
	return row.Value
}

// tierFeatureReader menyediakan TierFeature dalam bentuk antarmuka service.
type tierFeatureReader struct{ db *gorm.DB }

// NewTierFeatureReader membuat pembaca fitur paket dari database.
func NewTierFeatureReader(db *gorm.DB) *tierFeatureReader {
	return &tierFeatureReader{db: db}
}

// Feature membaca satu fitur paket dengan nilai cadangan.
func (r *tierFeatureReader) Feature(ctx context.Context, tier, key, fallback string) string {
	return TierFeature(ctx, r.db, tier, key, fallback)
}
