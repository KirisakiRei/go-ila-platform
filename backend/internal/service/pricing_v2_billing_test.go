package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

type fakeSubReader struct {
	sub *model.SubscriptionRecord
	inv map[string]*model.Invoice
}

func (f *fakeSubReader) ActiveSubscription(_ context.Context, _ string) (*model.SubscriptionRecord, error) {
	return f.sub, nil
}

func (f *fakeSubReader) LastPaidInvoice(_ context.Context, _, planCode string) (*model.Invoice, error) {
	if f.inv == nil {
		return nil, nil
	}
	return f.inv[planCode], nil
}

func newPricingV2Store() *fakePricingStore {
	s := newFakePricingStore()
	s.plans[model.TierBasic] = model.Plan{
		Code: model.TierBasic, Name: "Basic", PriceUSDCents: 300, CompareAtUSDCents: 500, IsActive: true, IsPublic: true,
	}
	s.plans[model.TierPlus] = model.Plan{
		Code: model.TierPlus, Name: "Plus", PriceUSDCents: 500, CompareAtUSDCents: 900, IsActive: true, IsPublic: true,
	}
	s.plans[model.TierPlus3] = model.Plan{
		Code: model.TierPlus3, Name: "Plus (3 Akun)", PriceUSDCents: 700, CompareAtUSDCents: 1200, IsActive: true, IsPublic: true,
	}
	s.plans[model.TierPlus5] = model.Plan{
		Code: model.TierPlus5, Name: "Plus (5 Akun)", PriceUSDCents: 1000, CompareAtUSDCents: 1800, IsActive: true, IsPublic: true,
	}
	s.guard[model.TierBasic] = 100
	s.guard[model.TierPlus] = 100
	s.guard[model.TierPlus3] = 100
	s.guard[model.TierPlus5] = 100
	return s
}

func TestPricingV2_CompareAtDiscountAndILA3Badge(t *testing.T) {
	store := newPricingV2Store()
	svc := NewPricingService(store)
	SetPricingILA3UnderDev(svc, func(context.Context) bool { return true })

	plans, err := svc.Plans(context.Background())
	if err != nil {
		t.Fatalf("Plans gagal: %v", err)
	}
	foundBasic := false
	foundPlus := false
	for _, p := range plans {
		if p.Code == model.TierBasic {
			foundBasic = true
			if p.CompareAtUSDCents != 500 || p.DiscountPercent != 40 {
				t.Fatalf("Basic compare-at/diskon salah: %+v", p)
			}
			if p.ILA3ComingSoon {
				t.Fatal("Basic tidak boleh bertanda ILA3ComingSoon")
			}
		}
		if p.Code == model.TierPlus {
			foundPlus = true
			if p.CompareAtUSDCents != 900 || p.DiscountPercent != 44 {
				t.Fatalf("Plus compare-at/diskon salah: %+v", p)
			}
			if !p.ILA3ComingSoon {
				t.Fatal("Plus harus bertanda ILA3ComingSoon saat flag aktif")
			}
		}
	}
	if !foundBasic || !foundPlus {
		t.Fatalf("Basic=%v Plus=%v harus ada di katalog publik", foundBasic, foundPlus)
	}

	// Pastikan Pioneer tidak ditandai ILA3ComingSoon walau flag aktif.
	store.plans[model.TierPioneer] = model.Plan{
		Code: model.TierPioneer, Name: "Pioneer", IsActive: true, IsPublic: true,
	}
	store.features[model.TierPioneer] = map[string]string{
		model.FeatureILA3Status: "general",
	}
	plansWithPioneer, err := svc.Plans(context.Background())
	if err != nil {
		t.Fatalf("Plans with pioneer gagal: %v", err)
	}
	for _, p := range plansWithPioneer {
		if p.Code == model.TierPioneer && p.ILA3ComingSoon {
			t.Fatal("Pioneer tidak boleh bertanda ILA3ComingSoon saat flag aktif")
		}
	}
}

func TestPricingV2_UpgradeProrationAndAntiArbitrage(t *testing.T) {
	now := time.Now().UTC()
	store := newPricingV2Store()
	svc := NewPricingService(store)

	// Kasus 1: Basic ($3) sisa tepat 50% periode -> upgrade ke Plus ($5).
	// Sisa nilai = $1.50 (150 cents), tagihan Plus = 500 - 150 = 350 cents.
	sub := &model.SubscriptionRecord{
		UserID:             "u1",
		PlanCode:           model.TierBasic,
		Status:             model.SubStatusActive,
		CurrentPeriodStart: now.Add(-15 * 24 * time.Hour),
		CurrentPeriodEnd:   now.Add(15 * 24 * time.Hour),
	}
	reader := &fakeSubReader{
		sub: sub,
		inv: map[string]*model.Invoice{
			model.TierBasic: {PlanCode: model.TierBasic, AmountUSDCents: 300, TotalUSDCents: 300, Status: model.InvoicePaid},
		},
	}
	SetPricingSubscriptionReader(svc, reader)

	q, err := svc.Quote(context.Background(), "u1", model.TierPlus, "", false)
	if err != nil {
		t.Fatalf("Quote upgrade gagal: %v", err)
	}
	if q.BillingAction != "upgrade" {
		t.Fatalf("BillingAction = %q, ingin upgrade", q.BillingAction)
	}
	// Toleransi +-2 cents untuk detik berjalan di time.Now().
	if q.ProrationUSDCents < 148 || q.ProrationUSDCents > 152 {
		t.Fatalf("ProrationUSDCents = %d, harap ~150", q.ProrationUSDCents)
	}
	if q.TotalUSDCents < 348 || q.TotalUSDCents > 352 {
		t.Fatalf("TotalUSDCents = %d, harap ~350", q.TotalUSDCents)
	}

	// Kasus 2 (Anti-arbitrase kupon): user dulu bayar Basic $1.00 (100 cents) pakai kupon $2.00.
	// Proration wajib dihitung dari min($3, $1) = $1 -> sisa 50% = 50 cents, BUKAN 150 cents.
	reader.inv[model.TierBasic] = &model.Invoice{
		PlanCode:         model.TierBasic,
		AmountUSDCents:   300,
		DiscountUSDCents: 200,
		TotalUSDCents:    100,
		Status:           model.InvoicePaid,
	}
	qAnti, err := svc.Quote(context.Background(), "u1", model.TierPlus, "", false)
	if err != nil {
		t.Fatalf("Quote anti-arbitrase gagal: %v", err)
	}
	if qAnti.ProrationUSDCents < 48 || qAnti.ProrationUSDCents > 52 {
		t.Fatalf("Proration anti-arbitrase = %d, harap ~50 (bukan 150)", qAnti.ProrationUSDCents)
	}
	if qAnti.TotalUSDCents < 448 || qAnti.TotalUSDCents > 452 {
		t.Fatalf("Total anti-arbitrase = %d, harap ~450", qAnti.TotalUSDCents)
	}
}

func TestPricingV2_UpgradeSafetyFloorOneDollar(t *testing.T) {
	now := time.Now().UTC()
	store := newPricingV2Store()
	svc := NewPricingService(store)

	// User Plus ($5) baru aktif 1 jam, upgrade ke Plus 3 ($7), pakai kupon $1.50 (150 cents):
	// proration ~499 cents + kupon 150 -> sisa ~51 cents (< $1) -> wajib naik ke floor $1 (100 cents).
	store.coupons["POT150"] = newCoupon("POT150", model.DiscountFixed, 150)
	sub := &model.SubscriptionRecord{
		UserID:             "u1",
		PlanCode:           model.TierPlus,
		Status:             model.SubStatusActive,
		CurrentPeriodStart: now.Add(-time.Hour),
		CurrentPeriodEnd:   now.Add(30*24*time.Hour - time.Hour),
	}
	reader := &fakeSubReader{
		sub: sub,
		inv: map[string]*model.Invoice{
			model.TierPlus: {PlanCode: model.TierPlus, AmountUSDCents: 500, TotalUSDCents: 500, Status: model.InvoicePaid},
		},
	}
	SetPricingSubscriptionReader(svc, reader)

	q, err := svc.Quote(context.Background(), "u1", model.TierPlus3, "POT150", false)
	if err != nil {
		t.Fatalf("Quote floor $1 gagal: %v", err)
	}
	if q.TotalUSDCents != 100 {
		t.Fatalf("TotalUSDCents = %d, ingin dinaikkan ke floor 100 ($1)", q.TotalUSDCents)
	}
}

func TestPricingV2_DowngradeBlockedMidPeriodAndNoCouponAtExpiry(t *testing.T) {
	now := time.Now().UTC()
	store := newPricingV2Store()
	store.coupons["HEMAT20"] = newCoupon("HEMAT20", model.DiscountPercent, 20)
	svc := NewPricingService(store)

	// Mid-period Plus -> Basic harus ditolak.
	sub := &model.SubscriptionRecord{
		UserID:             "u1",
		PlanCode:           model.TierPlus,
		Status:             model.SubStatusActive,
		CurrentPeriodStart: now.Add(-10 * 24 * time.Hour),
		CurrentPeriodEnd:   now.Add(20 * 24 * time.Hour),
	}
	reader := &fakeSubReader{sub: sub}
	SetPricingSubscriptionReader(svc, reader)

	// Mid-period Plus -> Basic: Quote menandai tidak bisa checkout langsung dan butuh penjadwalan akhir periode.
	qMid, err := svc.Quote(context.Background(), "u1", model.TierBasic, "", false)
	if err != nil {
		t.Fatalf("Quote mid-period downgrade seharusnya mengembalikan status schedule, dapat err: %v", err)
	}
	if qMid.CanCheckout || !qMid.RequiresScheduleDowngrade || !qMid.DowngradeNoCoupon {
		t.Fatalf("Quote mid-period downgrade salah: %+v", qMid)
	}
	// Kupon saat downgrade mid-period tetap wajib ditolak.
	if _, err := svc.Quote(context.Background(), "u1", model.TierBasic, "HEMAT20", false); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("kupon pada downgrade tengah periode harus ditolak ErrBadRequest, dapat %v", err)
	}

	// Periode sudah berakhir (atau dijadwalkan downgrade): harga penuh & kupon ditolak.
	sub.CurrentPeriodEnd = now.Add(-time.Hour)
	sub.ScheduledPlanCode = model.TierBasic

	if _, err := svc.Quote(context.Background(), "u1", model.TierBasic, "HEMAT20", false); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("kupon pada downgrade akhir periode harus ditolak ErrBadRequest, dapat %v", err)
	}
	qDown, err := svc.Quote(context.Background(), "u1", model.TierBasic, "", false)
	if err != nil {
		t.Fatalf("Quote downgrade akhir periode tanpa kupon gagal: %v", err)
	}
	if !qDown.DowngradeNoCoupon || qDown.TotalUSDCents != 300 || qDown.ProrationUSDCents != 0 {
		t.Fatalf("Quote downgrade akhir periode salah: %+v", qDown)
	}
}

func TestPricingV2_RenewLockedUntilSevenDaysBeforeExpiry(t *testing.T) {
	store := newPricingV2Store()
	now := time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC)
	svc := NewPricingService(store)
	svc.(*pricingService).now = func() time.Time { return now }

	sub := &model.SubscriptionRecord{
		UserID:             "u1",
		PlanCode:           model.TierPlus,
		Status:             model.SubStatusActive,
		CurrentPeriodStart: now.Add(-10 * 24 * time.Hour),
		CurrentPeriodEnd:   now.Add(20 * 24 * time.Hour),
	}
	SetPricingSubscriptionReader(svc, &fakeSubReader{sub: sub})

	// Sisa 20 hari (> 7 hari): perpanjang paket sama terkunci, upgrade tetap terbuka.
	qEarly, err := svc.Quote(context.Background(), "u1", model.TierPlus, "", false)
	if err != nil {
		t.Fatalf("Quote early renew gagal: %v", err)
	}
	if qEarly.CanCheckout || qEarly.RenewalBlockedReason == "" || qEarly.RenewalOpensAt == nil {
		t.Fatalf("perpanjangan > H-7 wajib terkunci: %+v", qEarly)
	}

	qUpgrade, err := svc.Quote(context.Background(), "u1", model.TierPlus3, "", false)
	if err != nil {
		t.Fatalf("Quote upgrade gagal: %v", err)
	}
	if !qUpgrade.CanCheckout || qUpgrade.BillingAction != model.BillingActionUpgrade {
		t.Fatalf("upgrade harus tetap terbuka kapan saja: %+v", qUpgrade)
	}

	// Masuk H-5 (<= 7 hari): perpanjangan paket sama otomatis terbuka.
	sub.CurrentPeriodEnd = now.Add(5 * 24 * time.Hour)
	qWindow, err := svc.Quote(context.Background(), "u1", model.TierPlus, "", false)
	if err != nil {
		t.Fatalf("Quote renew H-5 gagal: %v", err)
	}
	if !qWindow.CanCheckout || qWindow.BillingAction != model.BillingActionRenew || qWindow.RenewalBlockedReason != "" {
		t.Fatalf("perpanjangan H-5 harus terbuka: %+v", qWindow)
	}
}
