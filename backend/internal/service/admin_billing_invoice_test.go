package service_test

import (
	"context"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
)

type noopAudit struct{}

func (noopAudit) Record(context.Context, service.AuditEntry) error { return nil }

func newAdminBillingTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.User{},
		&model.Plan{},
		&model.PlanFeature{},
		&model.PriceOverride{},
		&model.PricingGuard{},
		&model.Coupon{},
		&model.CouponRedemption{},
		&model.Invoice{},
		&model.Payment{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

func TestAdminBillingInvoicesEnrichUserAndSearchByEmail(t *testing.T) {
	db := newAdminBillingTestDB(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	user := model.User{
		Base: model.Base{ID: "u-1"}, Email: "budi@example.com", Username: "budi",
		PasswordHash: "x", Name: "Budi Santoso", Role: "user", Status: model.UserStatusActive,
	}
	if err := db.Create(&user).Error; err != nil {
		t.Fatalf("seed user: %v", err)
	}

	inv := model.Invoice{
		ID: "inv-1", Number: "ILA-2026-0001", UserID: "u-1", PlanCode: "plus",
		BillingAction: model.BillingActionUpgrade, ReplacedPlanCode: "basic",
		Rail: "fiat", PayableCurrency: "IDR", FXRate: 16000,
		AmountUSDCents: 900, ProrationUSDCents: 200, DiscountUSDCents: 100, TotalUSDCents: 600,
		AmountIDR: 144000, DiscountIDR: 16000, FeeIDR: 4000, TotalIDR: 100000,
		Status: model.InvoicePaid, CouponCode: "HEMAT10", Gateway: "midtrans",
		GatewayRef: "MT-9988", PaymentMethod: "bca_va", VANumber: "1234567890",
		PeriodStart: now, PeriodEnd: now.AddDate(0, 1, 0), ExpiresAt: now.Add(time.Hour),
		PaidAt: &now, CreatedAt: now, UpdatedAt: now,
	}
	if err := db.Create(&inv).Error; err != nil {
		t.Fatalf("seed invoice: %v", err)
	}

	store := repository.NewBillingStore(db)
	svc := service.NewAdminBillingService(store, noopAudit{}, nil, nil)
	pagedSvc := svc.(interface {
		InvoicesPaged(ctx context.Context, status, q string, page dto.PaginationQuery) ([]dto.AdminInvoiceItem, dto.PaginationMeta, error)
	})

	items, meta, err := pagedSvc.InvoicesPaged(ctx, "", "budi@example.com", dto.PaginationQuery{Page: 1, PerPage: 20})
	if err != nil {
		t.Fatalf("InvoicesPaged: %v", err)
	}
	if meta.TotalItems != 1 || len(items) != 1 {
		t.Fatalf("expected 1 invoice matching email, got total=%d len=%d", meta.TotalItems, len(items))
	}
	got := items[0]
	if got.UserName != "Budi Santoso" || got.UserEmail != "budi@example.com" {
		t.Fatalf("user info not enriched: name=%q email=%q", got.UserName, got.UserEmail)
	}
	if got.BillingAction != model.BillingActionUpgrade || got.ProrationUSDCents != 200 || got.GatewayRef != "MT-9988" || got.VANumber != "1234567890" {
		t.Fatalf("detail fields missing: %+v", got)
	}
}

func TestAdminBillingPlansIncludePricingGuard(t *testing.T) {
	db := newAdminBillingTestDB(t)
	ctx := context.Background()
	now := time.Now().UTC()

	if err := db.Create(&model.Plan{
		Code: "plus", Name: "Plus", Description: "Paket Plus",
		PriceUSDCents: 900, CompareAtUSDCents: 1500, IsActive: true, IsPublic: true, SortOrder: 1,
	}).Error; err != nil {
		t.Fatalf("seed plan: %v", err)
	}
	if err := db.Create(&model.PricingGuard{
		PlanCode: "plus", MinPriceUSDCents: 250, UpdatedBy: "seed", UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("seed guard: %v", err)
	}

	store := repository.NewBillingStore(db)
	svc := service.NewAdminBillingService(store, noopAudit{}, nil, nil)

	plans, err := svc.Plans(ctx)
	if err != nil {
		t.Fatalf("Plans: %v", err)
	}
	if len(plans) != 1 || plans[0].MinPriceUSDCents != 250 {
		t.Fatalf("expected min_price_usd_cents=250, got %+v", plans)
	}
}
