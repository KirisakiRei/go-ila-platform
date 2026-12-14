package service

import (
	"context"
	"strconv"
	"strings"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/payment"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

func makeTestSnowflake(createdAt time.Time) string {
	const discordEpochMs int64 = 1420070400000
	ms := createdAt.UTC().UnixMilli() - discordEpochMs
	return strconv.FormatInt(ms<<22, 10)
}

type fakePromoUsers struct {
	users map[string]*model.User
}

func (f *fakePromoUsers) FindByID(_ context.Context, id string) (*model.User, error) {
	if u, ok := f.users[id]; ok {
		return u, nil
	}
	return nil, apperror.ErrNotFound
}

type fakePromoDiscord struct {
	members   map[string]bool
	inviteURL string
}

func (f *fakePromoDiscord) CheckMember(_ context.Context, discordUserID string, _ bool) (bool, error) {
	return f.members[discordUserID], nil
}

func (f *fakePromoDiscord) ServerInviteURL(context.Context) string {
	return f.inviteURL
}

type fakePromoPricingStore struct {
	plans       map[string]model.Plan
	guards      map[string]model.PricingGuard
	coupons     map[string]model.Coupon
	redemptions []model.CouponRedemption
}

func (f *fakePromoPricingStore) ListPlans(context.Context) ([]model.Plan, error) {
	out := make([]model.Plan, 0, len(f.plans))
	for _, p := range f.plans {
		out = append(out, p)
	}
	return out, nil
}
func (f *fakePromoPricingStore) FindPlan(_ context.Context, code string) (*model.Plan, error) {
	p, ok := f.plans[code]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return &p, nil
}
func (f *fakePromoPricingStore) FeaturesOfPlan(context.Context, string) (map[string]string, error) {
	return map[string]string{}, nil
}
func (f *fakePromoPricingStore) ActiveOverride(context.Context, string, time.Time) (*model.PriceOverride, error) {
	return nil, nil
}
func (f *fakePromoPricingStore) FindGuard(_ context.Context, planCode string) (*model.PricingGuard, error) {
	if g, ok := f.guards[planCode]; ok {
		return &g, nil
	}
	return nil, nil
}
func (f *fakePromoPricingStore) FindCouponByCode(_ context.Context, code string) (*model.Coupon, error) {
	c, ok := f.coupons[strings.ToUpper(code)]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return &c, nil
}
func (f *fakePromoPricingStore) FindCouponByCodeForUpdate(ctx context.Context, code string) (*model.Coupon, error) {
	return f.FindCouponByCode(ctx, code)
}
func (f *fakePromoPricingStore) CountRedemptions(_ context.Context, couponID string) (int64, error) {
	var n int64
	for _, r := range f.redemptions {
		if r.CouponID == couponID {
			n++
		}
	}
	return n, nil
}
func (f *fakePromoPricingStore) CountUserRedemptions(_ context.Context, couponID, userID string) (int64, error) {
	var n int64
	for _, r := range f.redemptions {
		if r.CouponID == couponID && r.UserID == userID {
			n++
		}
	}
	return n, nil
}
func (f *fakePromoPricingStore) CountDiscordRedemptions(_ context.Context, couponID, discordUserID string) (int64, error) {
	var n int64
	for _, r := range f.redemptions {
		if r.CouponID == couponID && r.DiscordUserID != "" && r.DiscordUserID == discordUserID {
			n++
		}
	}
	return n, nil
}
func (f *fakePromoPricingStore) HasFreePromoRedemption(_ context.Context, userID, discordUserID string) (bool, error) {
	for _, r := range f.redemptions {
		if !r.IsFreeCheckout {
			continue
		}
		if r.UserID == userID || (discordUserID != "" && r.DiscordUserID == discordUserID) {
			return true, nil
		}
	}
	return false, nil
}
func (f *fakePromoPricingStore) CountUserInvoices(context.Context, string) (int64, error) {
	return 0, nil
}
func (f *fakePromoPricingStore) CreditBalance(context.Context, string) (int64, error) {
	return 0, nil
}
func (f *fakePromoPricingStore) ListPublicPromoCoupons(_ context.Context, now time.Time) ([]model.Coupon, error) {
	var out []model.Coupon
	for _, c := range f.coupons {
		if c.IsActive && c.ShowOnPricing && !now.Before(c.StartsAt) && !now.After(c.EndsAt) {
			out = append(out, c)
		}
	}
	return out, nil
}

type fakePromoBillingStore struct {
	*fakeBillingStore
	pricing *fakePromoPricingStore
}

func (f *fakePromoBillingStore) SaveRedemption(_ context.Context, r *model.CouponRedemption) error {
	f.pricing.redemptions = append(f.pricing.redemptions, *r)
	return nil
}
func (f *fakePromoBillingStore) CountRedemptions(ctx context.Context, couponID string) (int64, error) {
	return f.pricing.CountRedemptions(ctx, couponID)
}
func (f *fakePromoBillingStore) CountUserRedemptions(ctx context.Context, couponID, userID string) (int64, error) {
	return f.pricing.CountUserRedemptions(ctx, couponID, userID)
}
func (f *fakePromoBillingStore) CountDiscordRedemptions(ctx context.Context, couponID, discordUserID string) (int64, error) {
	return f.pricing.CountDiscordRedemptions(ctx, couponID, discordUserID)
}
func (f *fakePromoBillingStore) HasFreePromoRedemption(ctx context.Context, userID, discordUserID string) (bool, error) {
	return f.pricing.HasFreePromoRedemption(ctx, userID, discordUserID)
}
func (f *fakePromoBillingStore) ApplyCredit(context.Context, *repository.ApplyCreditInput) (int64, error) {
	return 0, nil
}

func TestPromoVoucherGratis_DiscordAgeMemberDanAntiAbuse(t *testing.T) {
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	verifiedAt := now.Add(-time.Hour)

	sfYoung := makeTestSnowflake(now.AddDate(0, 0, -15))
	sfOld := makeTestSnowflake(now.AddDate(0, 0, -45))
	sfOld2 := makeTestSnowflake(now.AddDate(0, 0, -60))

	users := &fakePromoUsers{
		users: map[string]*model.User{
			"u-nodiscord": {Base: model.Base{ID: "u-nodiscord"}, Email: "a@gmail.com", EmailVerifiedAt: &verifiedAt},
			"u-young":     {Base: model.Base{ID: "u-young"}, Email: "b@gmail.com", EmailVerifiedAt: &verifiedAt, DiscordUserID: &sfYoung, DiscordUsername: "young_user"},
			"u-nomember":  {Base: model.Base{ID: "u-nomember"}, Email: "c@gmail.com", EmailVerifiedAt: &verifiedAt, DiscordUserID: &sfOld2, DiscordUsername: "outsider"},
			"u-ok":        {Base: model.Base{ID: "u-ok"}, Email: "d@gmail.com", EmailVerifiedAt: &verifiedAt, DiscordUserID: &sfOld, DiscordUsername: "member_lama"},
			"u-alt":       {Base: model.Base{ID: "u-alt"}, Email: "e@gmail.com", EmailVerifiedAt: &verifiedAt, DiscordUserID: &sfOld, DiscordUsername: "member_lama"},
		},
	}
	dc := &fakePromoDiscord{
		members:   map[string]bool{sfOld: true, sfYoung: true},
		inviteURL: "https://discord.gg/rekavia",
	}
	pStore := &fakePromoPricingStore{
		plans: map[string]model.Plan{
			model.TierPlus3: {Code: model.TierPlus3, Name: "Plus (3 Akun)", PriceUSDCents: 700, IsActive: true, IsPublic: true},
			model.TierPlus5: {Code: model.TierPlus5, Name: "Plus (5 Akun)", PriceUSDCents: 1000, IsActive: true, IsPublic: true},
		},
		guards: map[string]model.PricingGuard{
			model.TierPlus3: {PlanCode: model.TierPlus3, MinPriceUSDCents: 300},
		},
		coupons: map[string]model.Coupon{
			"JANUARIPLUS": {
				Base:                   model.Base{ID: "cpn-1"},
				Code:                   "JANUARIPLUS",
				Description:            "Gratis 1 bulan Januari",
				DiscountType:           model.DiscountPercent,
				DiscountValue:          100,
				AppliesToPlans:         "plus,plus_3",
				FirstPurchaseOnly:      true,
				AllowFreeCheckout:      true,
				RequireVerifiedEmail:   true,
				RequireDiscordLink:     true,
				RequireDiscordMember:   true,
				MinDiscordAgeDays:      30,
				PreventRepeatFreePromo: true,
				ShowOnPricing:          true,
				PromoBadge:             "Gratis Bulan Pertama",
				MaxRedemptions:         100,
				MaxPerUser:             1,
				StartsAt:               now.Add(-time.Hour),
				EndsAt:                 now.Add(30 * 24 * time.Hour),
				IsActive:               true,
			},
		},
	}

	pricingSvc := NewPricingService(pStore).(*pricingService)
	pricingSvc.now = func() time.Time { return now }
	SetPricingUserReader(pricingSvc, users)
	SetPricingDiscordChecker(pricingSvc, dc)

	bStore := &fakePromoBillingStore{fakeBillingStore: newFakeBillingStore(), pricing: pStore}
	billingSvc := NewBillingService(users, bStore, pricingSvc, pStore, payment.NewManual(), &fakeAdminAudit{}, nil).(*billingService)
	billingSvc.now = func() time.Time { return now }

	// 1. User tanpa Discord -> quote tidak bisa checkout, checkout langsung ditolak.
	qNoDC, err := pricingSvc.Quote(context.Background(), "u-nodiscord", model.TierPlus3, "JANUARIPLUS", false)
	if err != nil {
		t.Fatalf("Quote tanpa Discord tidak boleh error fatal: %v", err)
	}
	if qNoDC.CanCheckout || qNoDC.CouponEligibility == nil || qNoDC.CouponEligibility.Eligible {
		t.Fatalf("user tanpa Discord harus not eligible: %+v", qNoDC)
	}
	if _, err := billingSvc.Checkout(context.Background(), "u-nodiscord", dto.CheckoutRequest{
		PlanCode: model.TierPlus3, CouponCode: "JANUARIPLUS",
	}); err == nil {
		t.Fatal("checkout tanpa Discord wajib ditolak")
	}

	// 2. Akun Discord baru 15 hari -> ditolak (< 30 hari).
	if _, err := billingSvc.Checkout(context.Background(), "u-young", dto.CheckoutRequest{
		PlanCode: model.TierPlus3, CouponCode: "JANUARIPLUS",
	}); err == nil {
		t.Fatal("checkout dengan Discord berusia 15 hari wajib ditolak")
	}

	// 3. Akun Discord lama tapi bukan member server -> ditolak.
	if _, err := billingSvc.Checkout(context.Background(), "u-nomember", dto.CheckoutRequest{
		PlanCode: model.TierPlus3, CouponCode: "JANUARIPLUS",
	}); err == nil {
		t.Fatal("checkout non-member server Discord wajib ditolak")
	}

	// 4. Paket plus_5 tidak masuk applies_to_plans -> ditolak.
	if _, err := billingSvc.Checkout(context.Background(), "u-ok", dto.CheckoutRequest{
		PlanCode: model.TierPlus5, CouponCode: "JANUARIPLUS",
	}); err == nil {
		t.Fatal("voucher hanya untuk plus & plus_3, plus_5 wajib ditolak")
	}

	// 5. User memenuhi semua syarat -> checkout $0 langsung aktifkan plus_3 selama 1 bulan!
	res, err := billingSvc.Checkout(context.Background(), "u-ok", dto.CheckoutRequest{
		PlanCode: model.TierPlus3, CouponCode: "JANUARIPLUS",
	})
	if err != nil {
		t.Fatalf("checkout user eligible gagal: %v", err)
	}
	if res.TotalUSDCents != 0 || res.Status != model.InvoicePaid {
		t.Fatalf("checkout gratis = %+v, ingin total=0 status=paid", res)
	}
	if len(bStore.tierChanges) == 0 || bStore.tierChanges[len(bStore.tierChanges)-1].plan != model.TierPlus3 {
		t.Fatalf("tierChanges = %+v, ingin tier aktif %q (bug activateWithStore!)", bStore.tierChanges, model.TierPlus3)
	}
	if bStore.sub == nil || bStore.sub.PlanCode != model.TierPlus3 {
		t.Fatalf("subscription record tidak terbentuk: %+v", bStore.sub)
	}

	// 6. Anti-abuse unlink-relink Discord ke akun lain -> tetap ditolak!
	if _, err := billingSvc.Checkout(context.Background(), "u-alt", dto.CheckoutRequest{
		PlanCode: model.TierPlus3, CouponCode: "JANUARIPLUS",
	}); err == nil {
		t.Fatal("akun kedua dengan discord_user_id yang sama wajib ditolak")
	}

	// 7. User non-free (basic) tidak mendapat promo di PlansForUser dan tidak eligible promo $0.
	basicDiscordID := makeTestSnowflake(now.AddDate(0, 0, -150))
	users.users["u-basic"] = &model.User{
		Base:            model.Base{ID: "u-basic"},
		Email:           "basic@gmail.com",
		Tier:            model.TierBasic,
		EmailVerifiedAt: &verifiedAt,
		DiscordUserID:   &basicDiscordID,
		DiscordUsername: "basic_member",
	}
	dc.members[basicDiscordID] = true

	freePlans, err := pricingSvc.PlansForUser(context.Background(), "u-ok")
	if err != nil {
		t.Fatalf("PlansForUser(free) gagal: %v", err)
	}
	hasPromoForFree := false
	for _, p := range freePlans {
		if p.Code == model.TierPlus3 && p.ActivePromo != nil {
			hasPromoForFree = true
		}
	}
	if !hasPromoForFree {
		t.Fatal("user free seharusnya melihat ActivePromo pada plus_3")
	}

	basicPlans, err := pricingSvc.PlansForUser(context.Background(), "u-basic")
	if err != nil {
		t.Fatalf("PlansForUser(basic) gagal: %v", err)
	}
	for _, p := range basicPlans {
		if p.ActivePromo != nil {
			t.Fatalf("user basic seharusnya tidak melihat promo pada paket %s: %+v", p.Code, p.ActivePromo)
		}
	}

	if _, err := billingSvc.Checkout(context.Background(), "u-basic", dto.CheckoutRequest{
		PlanCode: model.TierPlus3, CouponCode: "JANUARIPLUS",
	}); err == nil {
		t.Fatal("user basic wajib ditolak untuk klaim promo gratis $0")
	}
}
