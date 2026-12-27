package repository

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

func TestActivePromoPairRestrictionLifecycle(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "promo_pairs.db")), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Coupon{}, &model.CouponRedemption{}, &model.Invoice{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})

	wib := time.FixedZone("WIB", 7*3600)
	startJan := time.Date(2027, 1, 1, 0, 0, 0, 0, wib).UTC()
	endFeb := time.Date(2027, 2, 1, 0, 0, 0, 0, wib).UTC()
	redeemAt := time.Date(2026, 12, 27, 12, 0, 0, 0, wib).UTC()

	coupon := &model.Coupon{
		Base:               model.Base{ID: "cpn-launch"},
		Code:               "LAUNCH2027",
		DiscountType:       model.DiscountPercent,
		DiscountValue:      100,
		AppliesToPlans:     "plus,plus_3",
		AllowFreeCheckout:  true,
		AllowedPairs:       "XAUUSD:FOREXCOM,BTCUSD,BTCUSDT",
		ActivationStartsAt: &startJan,
		ActivationEndsAt:   &endFeb,
		StartsAt:           redeemAt.Add(-time.Hour),
		EndsAt:             endFeb.Add(-time.Hour),
		IsActive:           true,
	}
	if err := db.Create(coupon).Error; err != nil {
		t.Fatal(err)
	}

	freeInv := &model.Invoice{
		ID: "inv-free", Number: "INV-FREE-1", UserID: "u-promo", PlanCode: "plus",
		AmountUSDCents: 2900, DiscountUSDCents: 2900, TotalUSDCents: 0,
		Status: model.InvoicePaid, CouponCode: "LAUNCH2027",
		PeriodStart: startJan, PeriodEnd: endFeb, ExpiresAt: endFeb, PaidAt: &redeemAt,
	}
	if err := db.Create(freeInv).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.CouponRedemption{
		ID: uuid.NewString(), CouponID: coupon.ID, UserID: "u-promo",
		IsFreeCheckout: true, InvoiceID: freeInv.ID, DiscountUSDCents: 2900, RedeemedAt: redeemAt,
	}).Error; err != nil {
		t.Fatal(err)
	}

	repo := NewPricingRepository(db)
	ctx := context.Background()

	// 1. Selama Januari: aktif & membatasi persis ke XAUUSD:FOREXCOM, BTCUSD, BTCUSDT.
	midJan := time.Date(2027, 1, 15, 10, 0, 0, 0, wib).UTC()
	res, err := repo.ActivePromoPairRestriction(ctx, "u-promo", midJan)
	if err != nil {
		t.Fatalf("ActivePromoPairRestriction midJan: %v", err)
	}
	if res == nil {
		t.Fatal("pembatasan promo seharusnya aktif di bulan Januari")
	}
	if !res.Matches("XAUUSD", "FOREXCOM") {
		t.Error("XAUUSD:FOREXCOM harus diizinkan")
	}
	if res.Matches("XAUUSD", "OANDA") {
		t.Error("XAUUSD:OANDA tidak boleh diizinkan karena feed dipin ke FOREXCOM")
	}
	if !res.Matches("BTCUSD", "BINANCE") || !res.Matches("BTCUSDT", "BINANCE_FUTURES") {
		t.Error("BTCUSD dan BTCUSDT harus diizinkan")
	}
	if res.Matches("EURUSD", "FOREXCOM") || res.Matches("USTEC", "FOREXCOM") {
		t.Error("EURUSD dan USTEC tidak boleh diizinkan selama promo Januari")
	}

	// 2. Masuk 1 Februari: otomatis terbuka tanpa ubah DB.
	if afterFeb, err := repo.ActivePromoPairRestriction(ctx, "u-promo", endFeb); err != nil {
		t.Fatalf("ActivePromoPairRestriction endFeb: %v", err)
	} else if afterFeb != nil {
		t.Fatalf("pembatasan seharusnya berakhir otomatis pada 1 Feb, masih dapat %+v", afterFeb)
	}

	// 3. Jika user bayar invoice berbayar di pertengahan Januari -> langsung terbuka.
	paidAt := midJan.Add(time.Hour)
	paidInv := &model.Invoice{
		ID: "inv-paid", Number: "INV-PAID-1", UserID: "u-promo", PlanCode: "plus_3",
		AmountUSDCents: 3900, TotalUSDCents: 3900,
		Status: model.InvoicePaid, PeriodStart: paidAt, PeriodEnd: endFeb.Add(30 * 24 * time.Hour),
		ExpiresAt: endFeb, PaidAt: &paidAt,
	}
	if err := db.Create(paidInv).Error; err != nil {
		t.Fatal(err)
	}
	if afterPay, err := repo.ActivePromoPairRestriction(ctx, "u-promo", midJan.Add(2*time.Hour)); err != nil {
		t.Fatalf("ActivePromoPairRestriction afterPay: %v", err)
	} else if afterPay != nil {
		t.Fatalf("user yang sudah bayar paket berbayar seharusnya bebas dari batas promo, masih dapat %+v", afterPay)
	}
}
