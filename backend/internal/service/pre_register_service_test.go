package service

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/payment"
	"ila/backend/internal/settings"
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
