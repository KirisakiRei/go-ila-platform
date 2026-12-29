package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/fx"
	"ila/backend/internal/model"
	"ila/backend/internal/payment"
	"ila/backend/internal/settings"
	"ila/backend/pkg/apperror"
)

type scheduledCouponLookup struct {
	coupon *model.Coupon
}

func (l scheduledCouponLookup) FindCouponByCode(_ context.Context, _ string) (*model.Coupon, error) {
	return l.coupon, nil
}

type fakePreRegisterStore struct {
	coupon   *model.Coupon
	used     int64
	userUsed int64
	sub      *model.SubscriptionRecord
}

func (f *fakePreRegisterStore) FindCouponByCode(_ context.Context, _ string) (*model.Coupon, error) {
	return f.coupon, nil
}
func (f *fakePreRegisterStore) CountRedemptions(_ context.Context, _ string) (int64, error) {
	return f.used, nil
}
func (f *fakePreRegisterStore) CountUserRedemptions(_ context.Context, _, _ string) (int64, error) {
	return f.userUsed, nil
}
func (f *fakePreRegisterStore) ActiveSubscription(_ context.Context, _ string) (*model.SubscriptionRecord, error) {
	return f.sub, nil
}

func TestCheckoutScheduledPreRegisterCouponSetsFuturePeriod(t *testing.T) {
	now := time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC)
	launchAt := time.Date(2026, 12, 31, 17, 0, 0, 0, time.UTC) // 2027-01-01 00:00 WIB

	pricingStore := newFakePricingStore()
	pricingStore.plans["plus_3"] = model.Plan{
		Code: "plus_3", Name: "Plus (3 Akun)", PriceUSDCents: 4900,
		Interval: "month", IsActive: true, IsPublic: true,
	}
	launchCoupon := &model.Coupon{
		Base:               model.Base{ID: "cpn-launch"},
		Code:               "LAUNCH2027",
		Description:        "Gratis 1 bulan peluncuran 1 Jan",
		DiscountType:       model.DiscountPercent,
		DiscountValue:      100,
		AppliesToPlans:     "plus,plus_3",
		AllowFreeCheckout:  true,
		ActivationStartsAt: &launchAt,
		StartsAt:           now.Add(-time.Hour),
		EndsAt:             launchAt.Add(30 * 24 * time.Hour),
		MaxRedemptions:     100,
		MaxPerUser:         1,
		IsActive:           true,
	}
	pricingStore.coupons["LAUNCH2027"] = *launchCoupon

	pricingSvc := NewPricingService(pricingStore).(*pricingService)
	pricingSvc.now = func() time.Time { return now }
	pricingSvc.users = verifiedUsers{}

	bStore := newFakeBillingStore()
	svc := NewBillingService(
		verifiedUsers{},
		bStore,
		pricingSvc,
		scheduledCouponLookup{coupon: launchCoupon},
		payment.NewManual(),
		&fakeAdminAudit{},
		nil,
	).(*billingService)
	svc.now = func() time.Time { return now }

	res, err := svc.Checkout(context.Background(), "user-pre-1", dto.CheckoutRequest{
		PlanCode:   "plus_3",
		CouponCode: "LAUNCH2027",
	})
	if err != nil {
		t.Fatalf("checkout pre-register gagal: %v", err)
	}
	if res.Status != model.InvoicePaid || res.TotalUSDCents != 0 {
		t.Fatalf("status=%s total=%d; ingin paid & 0", res.Status, res.TotalUSDCents)
	}

	if bStore.sub == nil {
		t.Fatal("subscription record harus tersimpan")
	}
	if !bStore.sub.CurrentPeriodStart.Equal(launchAt) {
		t.Fatalf("period_start = %s, ingin %s", bStore.sub.CurrentPeriodStart, launchAt)
	}
	wantEnd := launchAt.AddDate(0, 1, 0)
	if !bStore.sub.CurrentPeriodEnd.Equal(wantEnd) {
		t.Fatalf("period_end = %s, ingin %s", bStore.sub.CurrentPeriodEnd, wantEnd)
	}
	if len(bStore.tierChanges) == 0 || bStore.tierChanges[0].plan != "plus_3" {
		t.Fatalf("tierChanges = %+v, ingin plan plus_3", bStore.tierChanges)
	}
}

func TestCheckoutFixedEndDateCouponCapsMidMonthClaimToSameEndDate(t *testing.T) {
	launchAt := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	fixedEnd := time.Date(2027, 2, 1, 0, 0, 0, 0, time.UTC)
	midMonth := time.Date(2027, 1, 15, 10, 0, 0, 0, time.UTC)
	afterEnd := time.Date(2027, 2, 2, 0, 0, 0, 0, time.UTC)

	pricingStore := newFakePricingStore()
	pricingStore.plans["plus"] = model.Plan{
		Code: "plus", Name: "Plus", PriceUSDCents: 2900,
		Interval: "month", IsActive: true, IsPublic: true,
	}
	coupon := &model.Coupon{
		Base:               model.Base{ID: "cpn-fixed-end"},
		Code:               "LAUNCHJAN",
		Description:        "Gratis hingga 1 Feb",
		DiscountType:       model.DiscountPercent,
		DiscountValue:      100,
		AppliesToPlans:     "plus",
		AllowFreeCheckout:  true,
		ActivationStartsAt: &launchAt,
		ActivationEndsAt:   &fixedEnd,
		StartsAt:           launchAt.Add(-10 * 24 * time.Hour),
		EndsAt:             afterEnd.Add(24 * time.Hour),
		MaxRedemptions:     100,
		MaxPerUser:         1,
		IsActive:           true,
	}
	pricingStore.coupons["LAUNCHJAN"] = *coupon

	// 1. Klaim 15 Jan -> periodStart = 15 Jan, periodEnd = 1 Feb (bukan 15 Feb)
	pricingSvc := NewPricingService(pricingStore).(*pricingService)
	pricingSvc.now = func() time.Time { return midMonth }
	pricingSvc.users = verifiedUsers{}
	bStore := newFakeBillingStore()
	svc := NewBillingService(verifiedUsers{}, bStore, pricingSvc, scheduledCouponLookup{coupon: coupon}, payment.NewManual(), &fakeAdminAudit{}, nil).(*billingService)
	svc.now = func() time.Time { return midMonth }

	if _, err := svc.Checkout(context.Background(), "user-jan-15", dto.CheckoutRequest{PlanCode: "plus", CouponCode: "LAUNCHJAN"}); err != nil {
		t.Fatalf("checkout 15 Jan gagal: %v", err)
	}
	if !bStore.sub.CurrentPeriodStart.Equal(midMonth) {
		t.Fatalf("period_start = %s, ingin %s", bStore.sub.CurrentPeriodStart, midMonth)
	}
	if !bStore.sub.CurrentPeriodEnd.Equal(fixedEnd) {
		t.Fatalf("period_end = %s, ingin %s (fixed end)", bStore.sub.CurrentPeriodEnd, fixedEnd)
	}

	// 2. Klaim 2 Feb (lewat fixedEnd) -> harus ditolak
	pricingSvc.now = func() time.Time { return afterEnd }
	svc.now = func() time.Time { return afterEnd }
	if _, err := svc.Checkout(context.Background(), "user-feb-2", dto.CheckoutRequest{PlanCode: "plus", CouponCode: "LAUNCHJAN"}); err == nil {
		t.Fatal("checkout setelah activation_ends_at seharusnya ditolak")
	}
}

func TestPreRegisterServiceClaimRejectsDisallowedPlan(t *testing.T) {
	now := time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC)
	launchAt := time.Date(2026, 12, 31, 17, 0, 0, 0, time.UTC)

	launchCoupon := &model.Coupon{
		Base:               model.Base{ID: "cpn-launch"},
		Code:               "LAUNCH2027",
		DiscountType:       model.DiscountPercent,
		DiscountValue:      100,
		AppliesToPlans:     "plus,plus_3",
		AllowFreeCheckout:  true,
		ActivationStartsAt: &launchAt,
		StartsAt:           now.Add(-time.Hour),
		EndsAt:             launchAt.Add(30 * 24 * time.Hour),
		IsActive:           true,
	}

	flags := settings.NewService(fakeSettingStore{
		values: map[string]string{
			settings.KeyAccessMode:            settings.AccessModePreRegister,
			settings.KeyLaunchAt:              launchAt.Format(time.RFC3339),
			settings.KeyPreRegisterCouponCode: "LAUNCH2027",
		},
	}, nil)

	prStore := &fakePreRegisterStore{coupon: launchCoupon}
	billingSvc := newTestBilling(newFakeBillingStore(), payment.NewManual())
	prSvc := NewPreRegisterService(flags, verifiedUsers{}, prStore, nil, billingSvc, nil)
	if _, err := prSvc.Claim(context.Background(), "u1", dto.PreRegisterClaimRequest{PlanCode: "basic"}); err == nil {
		t.Fatal("paket basic seharusnya ditolak karena kupon hanya untuk plus,plus_3")
	}
}

type fakeSettingStore struct {
	values map[string]string
}

func (f fakeSettingStore) Load(context.Context) (map[string]string, error)            { return f.values, nil }
func (f fakeSettingStore) Save(context.Context, string, string, string, string) error { return nil }
func (f fakeSettingStore) Delete(context.Context, string) error                       { return nil }

type staticUserReader struct {
	user *model.User
}

func (r staticUserReader) FindByID(context.Context, string) (*model.User, error) {
	return r.user, nil
}

func TestBillingVisibilityGateBlocksPaidCheckoutUntilHideDaysAndAllowsFreeCoupon(t *testing.T) {
	now := time.Date(2027, 1, 10, 10, 0, 0, 0, time.UTC)
	verifiedAt := now.Add(-24 * time.Hour)
	exp10Days := now.Add(10 * 24 * time.Hour)
	exp2Days := now.Add(2 * 24 * time.Hour)

	pricingStore := newFakePricingStore()
	pricingStore.plans[model.TierBasic] = model.Plan{
		Code: model.TierBasic, Name: "Plus", PriceUSDCents: 500, Interval: "monthly", IsActive: true, IsPublic: true,
	}
	pricingStore.plans[model.TierPlus] = model.Plan{
		Code: model.TierPlus, Name: "Pro (2 Akun)", PriceUSDCents: 1200, Interval: "monthly", IsActive: true, IsPublic: true,
	}
	openCoupon := &model.Coupon{
		Base:              model.Base{ID: "cpn-open"},
		Code:              "OPENJAN2027",
		DiscountType:      model.DiscountPercent,
		DiscountValue:     100,
		AppliesToPlans:    "basic",
		AllowFreeCheckout: true,
		StartsAt:          now.Add(-time.Hour),
		EndsAt:            now.Add(18 * 24 * time.Hour),
		MaxPerUser:        1,
		IsActive:          true,
	}
	pricingStore.coupons["OPENJAN2027"] = *openCoupon

	pricingSvc := NewPricingService(pricingStore).(*pricingService)
	pricingSvc.now = func() time.Time { return now }

	// 1. User basic sisa 10 hari -> paid checkout upgrade ke plus DITOLAK saat hideDays=3.
	u10 := &model.User{Base: model.Base{ID: "u10"}, Email: "u10@test.id", Tier: model.TierBasic, TierExpiresAt: &exp10Days, EmailVerifiedAt: &verifiedAt}
	pricingSvc.users = staticUserReader{user: u10}
	svc10 := NewBillingService(staticUserReader{user: u10}, newFakeBillingStore(), pricingSvc, scheduledCouponLookup{coupon: openCoupon}, payment.NewManual(), &fakeAdminAudit{}, nil).(*billingService)
	svc10.now = func() time.Time { return now }
	svc10.SetVisibilityGate(func(context.Context) int { return 3 }, func(context.Context) bool { return true })
	if _, err := svc10.Checkout(context.Background(), "u10", dto.CheckoutRequest{PlanCode: model.TierPlus}); !errors.Is(err, apperror.ErrForbidden) {
		t.Fatalf("user sisa 10 hari seharusnya ditolak ErrForbidden, dapat: %v", err)
	}

	// 2. User basic sisa 2 hari (<= 3) -> paid checkout LOLOS.
	u2 := &model.User{Base: model.Base{ID: "u2"}, Email: "u2@test.id", Tier: model.TierBasic, TierExpiresAt: &exp2Days, EmailVerifiedAt: &verifiedAt}
	pricingSvc.users = staticUserReader{user: u2}
	svc2 := NewBillingService(staticUserReader{user: u2}, newFakeBillingStore(), pricingSvc, scheduledCouponLookup{coupon: openCoupon}, &stubDirectFiatGateway{}, &fakeAdminAudit{}, nil).(*billingService)
	svc2.SetFXProvider(fx.StaticProvider{Rate: 16500, Source: "test"})
	svc2.now = func() time.Time { return now }
	svc2.SetVisibilityGate(func(context.Context) int { return 3 }, func(context.Context) bool { return true })
	if _, err := svc2.Checkout(context.Background(), "u2", dto.CheckoutRequest{PlanCode: model.TierPlus}); err != nil {
		t.Fatalf("user sisa 2 hari seharusnya lolos checkout, dapat error: %v", err)
	}

	// 3. User free saat promo open aktif -> paid checkout ditolak, tapi kupon $0 OPENJAN2027 LOLOS.
	uFree := &model.User{Base: model.Base{ID: "ufree"}, Email: "ufree@test.id", Tier: model.TierFree, EmailVerifiedAt: &verifiedAt}
	pricingSvc.users = staticUserReader{user: uFree}
	svcFree := NewBillingService(staticUserReader{user: uFree}, newFakeBillingStore(), pricingSvc, scheduledCouponLookup{coupon: openCoupon}, payment.NewManual(), &fakeAdminAudit{}, nil).(*billingService)
	svcFree.now = func() time.Time { return now }
	svcFree.SetVisibilityGate(func(context.Context) int { return 3 }, func(context.Context) bool { return true })
	if _, err := svcFree.Checkout(context.Background(), "ufree", dto.CheckoutRequest{PlanCode: model.TierBasic}); !errors.Is(err, apperror.ErrForbidden) {
		t.Fatalf("user free saat promo open aktif seharusnya ditolak paid checkout, dapat: %v", err)
	}
	resFree, err := svcFree.Checkout(context.Background(), "ufree", dto.CheckoutRequest{PlanCode: model.TierBasic, CouponCode: "OPENJAN2027"})
	if err != nil || resFree.TotalUSDCents != 0 {
		t.Fatalf("kupon $0 wajib lolos meski billing disembunyikan: res=%+v err=%v", resFree, err)
	}
}

func TestOpenPhaseLaunchPromoUsesLaunchCouponAndBlocksDoubleClaim(t *testing.T) {
	now := time.Date(2027, 1, 5, 10, 0, 0, 0, time.UTC)
	verifiedAt := now.Add(-24 * time.Hour)
	fixedEnd := time.Date(2027, 1, 31, 16, 59, 59, 0, time.UTC)

	openCoupon := &model.Coupon{
		Base:              model.Base{ID: "cpn-open"},
		Code:              "OPENJAN2027",
		DiscountType:      model.DiscountPercent,
		DiscountValue:     100,
		AppliesToPlans:    "basic",
		AllowFreeCheckout: true,
		ActivationEndsAt:  &fixedEnd,
		StartsAt:          now.Add(-4 * 24 * time.Hour),
		EndsAt:            time.Date(2027, 1, 27, 17, 0, 0, 0, time.UTC),
		IsActive:          true,
	}

	flags := settings.NewService(fakeSettingStore{
		values: map[string]string{
			settings.KeyAccessMode:            settings.AccessModeOpen,
			settings.KeyPreRegisterCouponCode: "LAUNCH2027",
			settings.KeyLaunchPromoCouponCode: "OPENJAN2027",
		},
	}, nil)

	// Member pre-register yang sudah aktif paket plus s/d 31 Jan tidak boleh klaim dobel.
	preRegUser := &model.User{
		Base:            model.Base{ID: "u-prereg"},
		Email:           "prereg@test.id",
		Tier:            model.TierPlus,
		TierExpiresAt:   &fixedEnd,
		EmailVerifiedAt: &verifiedAt,
	}
	prStore := &fakePreRegisterStore{coupon: openCoupon}
	prSvc := NewPreRegisterService(flags, staticUserReader{user: preRegUser}, prStore, nil, newTestBilling(newFakeBillingStore(), payment.NewManual()), nil).(*preRegisterService)
	prSvc.now = func() time.Time { return now }

	st, err := prSvc.Status(context.Background(), "u-prereg", false)
	if err != nil {
		t.Fatalf("Status gagal: %v", err)
	}
	if !st.Claimed || st.ClaimedPlanName != "Pro (2 Akun)" || st.CouponCode != "OPENJAN2027" {
		t.Fatalf("status open promo tidak sesuai: claimed=%v plan=%q code=%q", st.Claimed, st.ClaimedPlanName, st.CouponCode)
	}

	claimRes, err := prSvc.Claim(context.Background(), "u-prereg", dto.PreRegisterClaimRequest{PlanCode: model.TierBasic})
	if err != nil {
		t.Fatalf("Claim idempoten gagal: %v", err)
	}
	if !claimRes.AlreadyClaimed || claimRes.PlanCode != model.TierPlus {
		t.Fatalf("member pre-register harus dapat AlreadyClaimed=true dengan plan plus, dapat: %+v", claimRes)
	}
}

type fakeBannerStore struct {
	EmailAccountStore
	user *model.User
}

func (f fakeBannerStore) FindByID(context.Context, string) (*model.User, error) {
	return f.user, nil
}

func TestEmailBannerRespectsBillingHideDaysThreshold(t *testing.T) {
	now := time.Date(2027, 1, 26, 12, 0, 0, 0, time.UTC)
	exp5Days := now.Add(5 * 24 * time.Hour)
	exp3Days := now.Add(3 * 24 * time.Hour)

	svc := NewEmailAccountService(fakeBannerStore{
		user: &model.User{Base: model.Base{ID: "u1"}, Tier: model.TierPlus, TierExpiresAt: &exp5Days},
	}, nil, "https://app.test").(*emailAccountService)
	svc.now = func() time.Time { return now }

	// Tanpa hideDays (default 0) -> sisa 5 hari masuk state "ending" (<= 7 hari).
	bDefault, err := svc.Banner(context.Background(), "u1")
	if err != nil || bDefault.State != "ending" {
		t.Fatalf("default hideDays=0 sisa 5 hari harus ending, dapat state=%q err=%v", bDefault.State, err)
	}

	// Dengan hideDays=3 -> sisa 5 hari masih "normal".
	svc.SetBillingHideDaysReader(func(context.Context) int { return 3 })
	bHidden, err := svc.Banner(context.Background(), "u1")
	if err != nil || bHidden.State != "normal" {
		t.Fatalf("hideDays=3 sisa 5 hari harus normal, dapat state=%q err=%v", bHidden.State, err)
	}

	// Dengan hideDays=3 -> sisa 3 hari masuk "ending" dengan label Pro (2 Akun).
	svc.store = fakeBannerStore{
		user: &model.User{Base: model.Base{ID: "u1"}, Tier: model.TierPlus, TierExpiresAt: &exp3Days},
	}
	bH3, err := svc.Banner(context.Background(), "u1")
	if err != nil || bH3.State != "ending" {
		t.Fatalf("hideDays=3 sisa 3 hari harus ending, dapat state=%q err=%v", bH3.State, err)
	}
}
