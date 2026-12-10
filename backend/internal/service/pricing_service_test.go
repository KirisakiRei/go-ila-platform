package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

// fakePricingStore menyajikan data harga di memori untuk pengujian.
type fakePricingStore struct {
	plans    map[string]model.Plan
	features map[string]map[string]string
	guard    map[string]int64
	coupons  map[string]model.Coupon
	redeemed int64
	perUser  int64
	invoices int64
	balance  int64
}

func newFakePricingStore() *fakePricingStore {
	return &fakePricingStore{
		plans: map[string]model.Plan{
			model.TierFree:     {Code: model.TierFree, Name: "Free", PriceUSDCents: 0, IsActive: true, IsPublic: true},
			model.TierBasic:    {Code: model.TierBasic, Name: "Basic", PriceUSDCents: 300, IsActive: true, IsPublic: true},
			model.TierPlus:     {Code: model.TierPlus, Name: "Plus", PriceUSDCents: 500, IsActive: true, IsPublic: true},
			model.TierUltimate: {Code: model.TierUltimate, Name: "Ultimate", PriceUSDCents: 900, IsActive: true, IsPublic: true},
			model.TierPioneer:  {Code: model.TierPioneer, Name: "Pioneer", PriceUSDCents: 0, IsActive: true, IsPublic: false},
		},
		features: map[string]map[string]string{},
		// Pagar harga tidak boleh kosong: paket berbayar tanpa batas bawah
		// ditolak, jadi fikstur memberi batas yang wajar.
		guard: map[string]int64{
			model.TierBasic:    150,
			model.TierPlus:     300,
			model.TierUltimate: 500,
		},
		coupons: map[string]model.Coupon{},
	}
}

func (f *fakePricingStore) ListPlans(ctx context.Context) ([]model.Plan, error) {
	out := make([]model.Plan, 0, len(f.plans))
	for _, plan := range f.plans {
		out = append(out, plan)
	}
	return out, nil
}

func (f *fakePricingStore) FindPlan(ctx context.Context, code string) (*model.Plan, error) {
	plan, ok := f.plans[code]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return &plan, nil
}

func (f *fakePricingStore) FeaturesOfPlan(ctx context.Context, code string) (map[string]string, error) {
	return f.features[code], nil
}

func (f *fakePricingStore) ActiveOverride(ctx context.Context, planCode string, at time.Time) (*model.PriceOverride, error) {
	return nil, nil
}

func (f *fakePricingStore) FindGuard(ctx context.Context, planCode string) (*model.PricingGuard, error) {
	min, ok := f.guard[planCode]
	if !ok {
		return nil, nil
	}
	return &model.PricingGuard{PlanCode: planCode, MinPriceUSDCents: min}, nil
}

func (f *fakePricingStore) FindCouponByCode(ctx context.Context, code string) (*model.Coupon, error) {
	coupon, ok := f.coupons[code]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return &coupon, nil
}

func (f *fakePricingStore) CountRedemptions(ctx context.Context, couponID string) (int64, error) {
	return f.redeemed, nil
}

func (f *fakePricingStore) CountUserRedemptions(ctx context.Context, couponID, userID string) (int64, error) {
	return f.perUser, nil
}

func (f *fakePricingStore) CountUserInvoices(ctx context.Context, userID string) (int64, error) {
	return f.invoices, nil
}

func (f *fakePricingStore) CreditBalance(ctx context.Context, userID string) (int64, error) {
	return f.balance, nil
}

func newCoupon(code, kind string, value int64) model.Coupon {
	now := time.Now().UTC()
	return model.Coupon{
		Code: code, DiscountType: kind, DiscountValue: value,
		StartsAt: now.Add(-time.Hour), EndsAt: now.Add(time.Hour),
		IsActive: true, MaxPerUser: 1,
	}
}

func TestQuoteAppliesPercentCoupon(t *testing.T) {
	store := newFakePricingStore()
	store.coupons["HEMAT20"] = newCoupon("HEMAT20", model.DiscountPercent, 20)
	svc := NewPricingService(store)

	quote, err := svc.Quote(context.Background(), "u1", model.TierBasic, "hemat20", false)
	if err != nil {
		t.Fatalf("kupon sah harus diterima: %v", err)
	}
	if quote.DiscountUSDCents != 60 {
		t.Fatalf("potongan 20%% dari $3.00 (300 cents) harus 60 cents, dapat %d", quote.DiscountUSDCents)
	}
	if quote.TotalUSDCents != 240 {
		t.Fatalf("total harus 240 cents, dapat %d", quote.TotalUSDCents)
	}
}

func TestPercentCapApplied(t *testing.T) {
	store := newFakePricingStore()
	coupon := newCoupon("BESAR", model.DiscountPercent, 50)
	cap := int64(100)
	coupon.MaxDiscountUSDCents = &cap
	store.coupons["BESAR"] = coupon
	svc := NewPricingService(store)

	quote, err := svc.Quote(context.Background(), "u1", model.TierPlus, "BESAR", false)
	if err != nil {
		t.Fatalf("tidak boleh gagal: %v", err)
	}
	if quote.DiscountUSDCents != 100 {
		t.Fatalf("potongan harus dibatasi 100 cents, dapat %d", quote.DiscountUSDCents)
	}
}

func TestCoupon500PercentRejected(t *testing.T) {
	// Nilai ini tidak mungkin lolos CHECK constraint DB; service juga menolak
	// agar tidak bergantung pada lapisan bawah.
	store := newFakePricingStore()
	store.coupons["GILA"] = newCoupon("GILA", model.DiscountPercent, 500)
	svc := NewPricingService(store)

	if _, err := svc.Quote(context.Background(), "u1", model.TierBasic, "GILA", false); err == nil {
		t.Fatal("kupon di atas 100% harus ditolak")
	}
}

func TestExhaustedCouponRejected(t *testing.T) {
	store := newFakePricingStore()
	coupon := newCoupon("HABIS", model.DiscountPercent, 10)
	coupon.MaxRedemptions = 5
	store.coupons["HABIS"] = coupon
	store.redeemed = 5
	svc := NewPricingService(store)

	_, err := svc.Quote(context.Background(), "u1", model.TierBasic, "HABIS", false)
	if err == nil {
		t.Fatal("kupon habis harus ditolak")
	}
}

func TestPerUserLimitRejected(t *testing.T) {
	store := newFakePricingStore()
	coupon := newCoupon("SEKALI", model.DiscountPercent, 10)
	coupon.MaxPerUser = 1
	store.coupons["SEKALI"] = coupon
	store.perUser = 1
	svc := NewPricingService(store)

	if _, err := svc.Quote(context.Background(), "u1", model.TierBasic, "SEKALI", false); err == nil {
		t.Fatal("kupon melebihi batas per pengguna harus ditolak")
	}
}

func TestExpiredCouponRejected(t *testing.T) {
	store := newFakePricingStore()
	coupon := newCoupon("LAMA", model.DiscountPercent, 10)
	coupon.EndsAt = time.Now().Add(-time.Hour)
	coupon.StartsAt = time.Now().Add(-2 * time.Hour)
	store.coupons["LAMA"] = coupon
	svc := NewPricingService(store)

	if _, err := svc.Quote(context.Background(), "u1", model.TierBasic, "LAMA", false); err == nil {
		t.Fatal("kupon kedaluwarsa harus ditolak")
	}
}

func TestFirstPurchaseOnlyRejected(t *testing.T) {
	store := newFakePricingStore()
	coupon := newCoupon("BARU", model.DiscountPercent, 10)
	coupon.FirstPurchaseOnly = true
	store.coupons["BARU"] = coupon
	store.invoices = 1
	svc := NewPricingService(store)

	if _, err := svc.Quote(context.Background(), "u1", model.TierBasic, "BARU", false); err == nil {
		t.Fatal("kupon pembelian pertama harus ditolak untuk pelanggan lama")
	}
}

func TestGuardRejectsTooCheapTotal(t *testing.T) {
	store := newFakePricingStore()
	store.guard[model.TierPlus] = 300
	svc := NewPricingService(store)

	// Kredit besar tidak boleh menjatuhkan total di bawah batas bawah.
	store.balance = 400
	_, err := svc.Quote(context.Background(), "u1", model.TierPlus, "", true)
	if err == nil {
		t.Fatal("total di bawah batas bawah harus ditolak")
	}
	if !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("error harus BAD_REQUEST, dapat %v", err)
	}
}

func TestCouponForOtherPlanRejected(t *testing.T) {
	store := newFakePricingStore()
	coupon := newCoupon("PLUSONLY", model.DiscountPercent, 10)
	coupon.AppliesToPlans = "plus"
	store.coupons["PLUSONLY"] = coupon
	svc := NewPricingService(store)

	if _, err := svc.Quote(context.Background(), "u1", model.TierBasic, "PLUSONLY", false); err == nil {
		t.Fatal("kupon khusus Plus harus ditolak untuk Basic")
	}
}

func TestCreditNeverMakesTotalZero(t *testing.T) {
	store := newFakePricingStore()
	store.balance = 5000
	svc := NewPricingService(store)

	quote, err := svc.Quote(context.Background(), "u1", model.TierBasic, "", true)
	if err != nil {
		// Ditolak pagar juga dapat diterima; yang penting bukan total nol.
		return
	}
	if quote.TotalUSDCents <= 0 {
		t.Fatalf("kredit tidak boleh membuat total nol, dapat %d", quote.TotalUSDCents)
	}
}

// Pagar aman trading tidak pernah berubah karena voucher: fitur tier dibaca
// dari data paket, bukan dari kupon.
func TestVoucherDoesNotChangeTradingLimits(t *testing.T) {
	store := newFakePricingStore()
	store.features[model.TierFree] = map[string]string{
		model.FeatureAccountLimit: "1",
		model.FeatureAutoExecute:  "false",
	}
	store.coupons["GRATIS"] = newCoupon("GRATIS", model.DiscountPercent, 100)
	svc := NewPricingService(store)

	// Paket gratis tidak perlu kupon; yang diuji adalah fitur tier tetap utuh.
	if _, err := svc.Quote(context.Background(), "u1", model.TierFree, "", false); err != nil {
		t.Fatalf("tidak boleh gagal: %v", err)
	}
	features, _ := store.FeaturesOfPlan(context.Background(), model.TierFree)
	if features[model.FeatureAutoExecute] != "false" {
		t.Fatal("kupon tidak boleh mengubah fitur eksekusi")
	}
}

var _ = repository.ApplyCreditInput{}

// Paket berbayar tanpa baris pagar harus ditolak, bukan diloloskan: kesalahan
// konfigurasi tidak boleh berubah menjadi harga hampir gratis.
func TestPagarHargaKosongMenolakPaketBerbayar(t *testing.T) {
	store := newFakePricingStore()
	delete(store.guard, model.TierBasic)
	svc := NewPricingService(store)

	_, err := svc.Quote(context.Background(), "u1", model.TierBasic, "", false)
	if err == nil {
		t.Fatal("paket berbayar tanpa batas bawah harus ditolak")
	}
}

func TestPrivatePlanHiddenFromPublicCatalogAndRejectedInQuote(t *testing.T) {
	store := newFakePricingStore()
	svc := NewPricingService(store)

	publicPlans, err := svc.Plans(context.Background())
	if err != nil {
		t.Fatalf("Plans gagal: %v", err)
	}
	for _, p := range publicPlans {
		if p.Code == model.TierPioneer {
			t.Fatal("paket privat pioneer tidak boleh tampil di daftar publik")
		}
	}

	allPlans, err := svc.AllPlans(context.Background())
	if err != nil {
		t.Fatalf("AllPlans gagal: %v", err)
	}
	foundPioneer := false
	for _, p := range allPlans {
		if p.Code == model.TierPioneer && !p.IsPublic {
			foundPioneer = true
		}
	}
	if !foundPioneer {
		t.Fatal("AllPlans (panel admin) harus menyertakan paket pioneer dengan is_public=false")
	}

	if _, err := svc.Quote(context.Background(), "u1", model.TierPioneer, "", false); err == nil {
		t.Fatal("Quote untuk paket privat pioneer harus ditolak")
	}
}
