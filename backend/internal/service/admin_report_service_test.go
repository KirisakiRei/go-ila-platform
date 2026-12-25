package service_test

import (
	"context"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
)

func newReportTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.User{},
		&model.SubscriptionRecord{},
		&model.Invoice{},
		&model.Refund{},
		&model.Coupon{},
		&model.CouponRedemption{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

func TestAdminReportBusinessOverviewAndCashflow(t *testing.T) {
	db := newReportTestDB(t)
	ctx := context.Background()

	now := time.Now().UTC().Truncate(time.Second)
	yesterday := now.Add(-24 * time.Hour)
	futureLaunch := now.Add(7 * 24 * time.Hour)
	futureEnd := now.Add(30 * 24 * time.Hour)

	// 1. Seed pengguna (termasuk admin yang HARUS diabaikan dari hitungan pelanggan).
	users := []model.User{
		{Base: model.Base{ID: "u-admin", CreatedAt: yesterday}, Email: "adm@ila.id", Username: "adm", PasswordHash: "x", Name: "Admin", Role: "admin", Status: model.UserStatusActive, Tier: model.TierPlus},
		{Base: model.Base{ID: "u-plus2", CreatedAt: yesterday}, Email: "p2@ila.id", Username: "p2", PasswordHash: "x", Name: "Plus2", Role: "user", Status: model.UserStatusActive, Tier: model.TierPlus, RegistrationSource: model.RegistrationSourcePublic},
		{Base: model.Base{ID: "u-plus3-inv", CreatedAt: yesterday}, Email: "p3@ila.id", Username: "p3", PasswordHash: "x", Name: "Plus3Inv", Role: "user", Status: model.UserStatusActive, Tier: model.TierPlus3, RegistrationSource: model.RegistrationSourceInvite},
		{Base: model.Base{ID: "u-basic-grace", CreatedAt: yesterday}, Email: "bg@ila.id", Username: "bg", PasswordHash: "x", Name: "BasicGrace", Role: "user", Status: model.UserStatusActive, Tier: model.TierBasic, RegistrationSource: model.RegistrationSourcePublic},
		{Base: model.Base{ID: "u-churn", CreatedAt: yesterday}, Email: "ch@ila.id", Username: "ch", PasswordHash: "x", Name: "Churn", Role: "user", Status: model.UserStatusActive, Tier: model.TierFree, RegistrationSource: model.RegistrationSourcePublic},
		{Base: model.Base{ID: "u-prereg-claimed", CreatedAt: yesterday}, Email: "pr1@ila.id", Username: "pr1", PasswordHash: "x", Name: "Pre1", Role: "user", Status: model.UserStatusActive, Tier: model.TierPlus, TierStartedAt: &futureLaunch, RegistrationSource: model.RegistrationSourcePreRegister},
		{Base: model.Base{ID: "u-prereg-idle", CreatedAt: yesterday}, Email: "pr2@ila.id", Username: "pr2", PasswordHash: "x", Name: "Pre2", Role: "user", Status: model.UserStatusActive, Tier: model.TierFree, RegistrationSource: model.RegistrationSourcePreRegister},
		{Base: model.Base{ID: "u-pioneer", CreatedAt: yesterday}, Email: "pio@ila.id", Username: "pio", PasswordHash: "x", Name: "Pioneer", Role: "user", Status: model.UserStatusActive, Tier: model.TierPioneer, RegistrationSource: model.RegistrationSourceInvite},
	}
	for i := range users {
		if err := db.Create(&users[i]).Error; err != nil {
			t.Fatalf("create user %s: %v", users[i].ID, err)
		}
	}

	// 2. Seed subscription records.
	subs := []model.SubscriptionRecord{
		{ID: "s-plus2", UserID: "u-plus2", PlanCode: model.TierPlus, Status: model.SubStatusActive, CurrentPeriodStart: yesterday, CurrentPeriodEnd: futureEnd, ScheduledPlanCode: model.TierBasic, UpdatedAt: now},
		{ID: "s-grace", UserID: "u-basic-grace", PlanCode: model.TierBasic, Status: model.SubStatusGrace, CurrentPeriodStart: now.AddDate(0, -1, 0), CurrentPeriodEnd: yesterday, UpdatedAt: now},
		{ID: "s-pastdue", UserID: "u-churn", PlanCode: model.TierBasic, Status: model.SubStatusPastDue, CurrentPeriodStart: now.AddDate(0, -2, 0), CurrentPeriodEnd: now.AddDate(0, -1, 0), UpdatedAt: yesterday},
		{ID: "s-sched", UserID: "u-prereg-claimed", PlanCode: model.TierPlus, Status: model.SubStatusActive, CurrentPeriodStart: futureLaunch, CurrentPeriodEnd: futureLaunch.AddDate(0, 1, 0), UpdatedAt: now},
	}
	for i := range subs {
		if err := db.Create(&subs[i]).Error; err != nil {
			t.Fatalf("create sub %s: %v", subs[i].ID, err)
		}
	}

	// 3. Seed invoices: 1 paid fiat ($15), 1 paid crypto upgrade ($25), 1 free promo ($0).
	paidAt1 := yesterday
	paidAt2 := now.Add(-2 * time.Hour)
	invoices := []model.Invoice{
		{ID: "inv-1", Number: "INV-1", UserID: "u-plus2", PlanCode: model.TierPlus, Rail: "fiat", BillingAction: model.BillingActionNew, TotalUSDCents: 1500, TotalIDR: 240000, Status: model.InvoicePaid, PaidAt: &paidAt1, PeriodStart: yesterday, PeriodEnd: futureEnd, ExpiresAt: futureEnd},
		{ID: "inv-2", Number: "INV-2", UserID: "u-plus2", PlanCode: model.TierPlus3, Rail: "crypto", BillingAction: model.BillingActionUpgrade, TotalUSDCents: 2500, TotalIDR: 0, Status: model.InvoicePaid, PaidAt: &paidAt2, PeriodStart: now, PeriodEnd: futureEnd, ExpiresAt: futureEnd},
		{ID: "inv-free", Number: "INV-FREE", UserID: "u-prereg-claimed", PlanCode: model.TierPlus, Rail: "fiat", BillingAction: model.BillingActionNew, TotalUSDCents: 0, TotalIDR: 0, Status: model.InvoicePaid, PaidAt: &paidAt2, PeriodStart: futureLaunch, PeriodEnd: futureLaunch.AddDate(0, 1, 0), ExpiresAt: futureEnd},
	}
	for i := range invoices {
		if err := db.Create(&invoices[i]).Error; err != nil {
			t.Fatalf("create invoice %s: %v", invoices[i].ID, err)
		}
	}

	// 4. Seed refund ($5 / Rp 80.000).
	if err := db.Create(&model.Refund{
		ID: "ref-1", PaymentID: "pay-1", AmountUSDCents: 500, AmountIDR: 80000, Reason: "test", ActorID: "u-admin", Status: "completed", CreatedAt: now.Add(-time.Hour),
	}).Error; err != nil {
		t.Fatalf("create refund: %v", err)
	}

	// 5. Seed kupon & pemakaian (1 gratis, 1 potongan berbayar).
	if err := db.Create(&model.Coupon{
		Base: model.Base{ID: "c-1"}, Code: "LAUNCH2027", DiscountType: model.DiscountPercent, DiscountValue: 100, AllowFreeCheckout: true, StartsAt: yesterday, EndsAt: futureEnd, IsActive: true,
	}).Error; err != nil {
		t.Fatalf("create coupon: %v", err)
	}
	if err := db.Create(&model.CouponRedemption{
		ID: "r-1", CouponID: "c-1", UserID: "u-prereg-claimed", IsFreeCheckout: true, InvoiceID: "inv-free", DiscountUSDCents: 1500, RedeemedAt: now.Add(-time.Hour),
	}).Error; err != nil {
		t.Fatalf("create redemption: %v", err)
	}

	svc := service.NewAdminReportService(repository.NewReportRepository(db), nil)

	// Verifikasi Customers
	cust, err := svc.Customers(ctx, "", "")
	if err != nil {
		t.Fatalf("Customers error: %v", err)
	}
	if cust.TotalUsers != 7 {
		t.Fatalf("TotalUsers = %d, ingin 7 (admin harus dikecualikan)", cust.TotalUsers)
	}
	if cust.PaidUsers != 1 {
		t.Fatalf("PaidUsers = %d, ingin 1 (promo $0 tidak boleh dihitung berbayar)", cust.PaidUsers)
	}
	if cust.Canceled != 1 || cust.Subscriptions.NotRenewed != 1 {
		t.Fatalf("churn past_due harus terhitung 1: canceled=%d not_renewed=%d", cust.Canceled, cust.Subscriptions.NotRenewed)
	}
	if cust.Sources.PreRegister != 2 || cust.Sources.PreRegisterClaimed != 1 || cust.Sources.Invite != 2 || cust.Sources.Public != 3 {
		t.Fatalf("Sources tidak sesuai: %+v", cust.Sources)
	}
	if cust.Subscriptions.Active != 1 || cust.Subscriptions.Scheduled != 1 || cust.Subscriptions.Grace != 1 || cust.Subscriptions.ScheduledDowngrade != 1 {
		t.Fatalf("Subscriptions tidak sesuai: %+v", cust.Subscriptions)
	}

	tierMap := make(map[string]int64)
	var sumTier int64
	for _, item := range cust.TierBreakdown {
		tierMap[item.Tier] = item.Total
		sumTier += item.Total
		if item.Tier == model.TierPlus && (item.BillingActive != 1 || item.InviteOrManual != 0) {
			t.Fatalf("plus breakdown salah: %+v", item)
		}
		if item.Tier == model.TierPlus3 && (item.BillingActive != 0 || item.InviteOrManual != 1) {
			t.Fatalf("plus_3 breakdown salah: %+v", item)
		}
	}
	if sumTier != cust.TotalUsers {
		t.Fatalf("jumlah tier (%d) harus sama dengan TotalUsers (%d)", sumTier, cust.TotalUsers)
	}
	if tierMap[model.TierFree] != 3 || tierMap[model.TierBasic] != 1 || tierMap[model.TierPlus] != 1 || tierMap[model.TierPlus3] != 1 || tierMap[model.TierPioneer] != 1 {
		t.Fatalf("distribusi tier tidak sesuai: %+v", tierMap)
	}

	// Verifikasi Revenue
	rev, err := svc.Revenue(ctx, "", "")
	if err != nil {
		t.Fatalf("Revenue error: %v", err)
	}
	if rev.GrossUSDCents != 4000 || rev.RefundUSDCents != 500 || rev.NetUSDCents != 3500 {
		t.Fatalf("USD revenue salah: gross=%d refund=%d net=%d", rev.GrossUSDCents, rev.RefundUSDCents, rev.NetUSDCents)
	}
	if rev.GrossIDR != 240000 || rev.RefundIDR != 80000 || rev.NetIDR != 160000 {
		t.Fatalf("IDR revenue salah: gross=%d refund=%d net=%d", rev.GrossIDR, rev.RefundIDR, rev.NetIDR)
	}
	if rev.PaidInvoiceCount != 2 || rev.FreePromoCount != 1 {
		t.Fatalf("counts salah: paid=%d free=%d", rev.PaidInvoiceCount, rev.FreePromoCount)
	}
	if len(rev.ByPlan) != 2 || len(rev.ByRail) != 2 || len(rev.ByAction) != 3 {
		t.Fatalf("breakdowns salah: plan=%+v rail=%+v action=%+v", rev.ByPlan, rev.ByRail, rev.ByAction)
	}

	// Verifikasi Coupons
	coup, err := svc.Coupons(ctx, "", "")
	if err != nil {
		t.Fatalf("Coupons error: %v", err)
	}
	if len(coup.Items) != 1 || coup.Items[0].Uses != 1 || coup.Items[0].FreeUses != 1 {
		t.Fatalf("Coupons salah: %+v", coup.Items)
	}
}
