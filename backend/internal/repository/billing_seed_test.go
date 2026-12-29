package repository

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
)

func newBillingSeedTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := filepath.Join(t.TempDir(), "billing_seed.db")
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatalf("membuka sqlite test: %v", err)
	}
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	if err := db.AutoMigrate(
		&model.Plan{},
		&model.PlanFeature{},
		&model.PricingGuard{},
		&model.User{},
		&model.SubscriptionRecord{},
		&model.AuditLog{},
	); err != nil {
		t.Fatalf("automigrate test: %v", err)
	}
	return db
}

func TestSeedAndSyncFiveTierPlans(t *testing.T) {
	ctx := context.Background()
	db := newBillingSeedTestDB(t)

	if err := SeedPlans(ctx, db); err != nil {
		t.Fatalf("SeedPlans gagal: %v", err)
	}

	var plans []model.Plan
	if err := db.Order("sort_order ASC").Find(&plans).Error; err != nil {
		t.Fatalf("baca plans: %v", err)
	}
	if len(plans) != 8 {
		t.Fatalf("jumlah paket = %d, ingin 8", len(plans))
	}
	byCode := map[string]model.Plan{}
	for _, p := range plans {
		byCode[p.Code] = p
	}
	if byCode[model.TierBasic].PriceUSDCents != 500 ||
		byCode[model.TierPlus].PriceUSDCents != 1200 ||
		byCode[model.TierPlus3].PriceUSDCents != 1600 ||
		byCode[model.TierPlus5].PriceUSDCents != 2400 ||
		byCode[model.TierPlus10].PriceUSDCents != 4200 {
		t.Fatalf("harga paket tidak sesuai: basic=%d plus=%d plus_3=%d plus_5=%d plus_10=%d",
			byCode[model.TierBasic].PriceUSDCents, byCode[model.TierPlus].PriceUSDCents,
			byCode[model.TierPlus3].PriceUSDCents, byCode[model.TierPlus5].PriceUSDCents,
			byCode[model.TierPlus10].PriceUSDCents)
	}
	if byCode[model.TierBasic].Name != "Plus" || byCode[model.TierPlus].Name != "Pro (2 Akun)" || byCode[model.TierPlus10].Name != "Pro (10 Akun)" {
		t.Fatalf("nama paket tidak sesuai: basic=%q plus=%q plus_10=%q",
			byCode[model.TierBasic].Name, byCode[model.TierPlus].Name, byCode[model.TierPlus10].Name)
	}
	if byCode[model.TierPlus].CompareAtUSDCents != 1900 || model.ComputeDiscountPercent(byCode[model.TierPlus].CompareAtUSDCents, byCode[model.TierPlus].PriceUSDCents) != 37 {
		t.Fatalf("harga coret plus tidak sesuai: compare=%d discount=%d",
			byCode[model.TierPlus].CompareAtUSDCents,
			model.ComputeDiscountPercent(byCode[model.TierPlus].CompareAtUSDCents, byCode[model.TierPlus].PriceUSDCents))
	}
	if byCode[model.TierPioneer].IsPublic {
		t.Fatal("pioneer wajib is_public=false")
	}
	if byCode[model.TierUltimate].IsPublic || byCode[model.TierUltimate].IsActive {
		t.Fatal("ultimate legacy wajib is_public=false dan is_active=false")
	}
	for _, pub := range []string{model.TierFree, model.TierBasic, model.TierPlus, model.TierPlus3, model.TierPlus5, model.TierPlus10} {
		if !byCode[pub].IsPublic {
			t.Fatalf("paket publik %s wajib is_public=true", pub)
		}
	}

	// Simulasi data produksi lama: ubah harga basic ke 1200 cents ($12); SeedPlans tidak
	// boleh menimpa, sedangkan SyncFiveTierPlans wajib menyelaraskan kembali.
	if err := db.Model(&model.Plan{}).Where("code = ?", model.TierBasic).Update("price_usd_cents", 1200).Error; err != nil {
		t.Fatalf("update dummy legacy price: %v", err)
	}
	if err := SeedPlans(ctx, db); err != nil {
		t.Fatalf("SeedPlans ulang gagal: %v", err)
	}
	var basicAfterSeed model.Plan
	_ = db.Where("code = ?", model.TierBasic).First(&basicAfterSeed).Error
	if basicAfterSeed.PriceUSDCents != 1200 {
		t.Fatalf("SeedPlans menimpa harga yang sudah diubah admin: dapat %d", basicAfterSeed.PriceUSDCents)
	}

	if err := SyncFiveTierPlans(ctx, db); err != nil {
		t.Fatalf("SyncFiveTierPlans gagal: %v", err)
	}
	var basicAfterSync model.Plan
	_ = db.Where("code = ?", model.TierBasic).First(&basicAfterSync).Error
	if basicAfterSync.PriceUSDCents != 500 {
		t.Fatalf("SyncFiveTierPlans gagal menyelaraskan harga basic: dapat %d, ingin 500", basicAfterSync.PriceUSDCents)
	}
	if got := TierFeature(ctx, db, model.TierFree, model.FeatureAccountLimit, "99"); got != "0" {
		t.Fatalf("free.account_limit = %q, ingin 0", got)
	}
	if got := TierFeature(ctx, db, model.TierBasic, model.FeatureMaxSymbols, "0"); got != "30" {
		t.Fatalf("basic.max_symbols = %q, ingin 30", got)
	}
	if got := TierFeature(ctx, db, model.TierPlus, model.FeatureAIDailyQuota, "0"); got != "35" {
		t.Fatalf("plus.ai_daily_quota = %q, ingin 35", got)
	}
}

func TestPromoteActiveUsersToPioneerAndProtectDowngrade(t *testing.T) {
	ctx := context.Background()
	db := newBillingSeedTestDB(t)
	now := time.Now().UTC()
	exp := now.Add(24 * time.Hour)

	users := []model.User{
		{Base: model.Base{ID: "u-active-1"}, Email: "u1@test.id", Username: "user1", PasswordHash: "x", Name: "User 1", Role: "user", Status: model.UserStatusActive, Tier: model.TierPlus, TierExpiresAt: &exp},
		{Base: model.Base{ID: "u-active-2"}, Email: "u2@test.id", Username: "user2", PasswordHash: "x", Name: "User 2", Role: "user", Status: model.UserStatusActive, Tier: model.TierFree},
		{Base: model.Base{ID: "u-suspended"}, Email: "sus@test.id", Username: "usersus", PasswordHash: "x", Name: "Suspended", Role: "user", Status: model.UserStatusSuspended, Tier: model.TierBasic},
		{Base: model.Base{ID: "u-admin"}, Email: "adm@test.id", Username: "admin1", PasswordHash: "x", Name: "Admin", Role: "admin", Status: model.UserStatusActive, Tier: model.TierPlus},
	}
	for i := range users {
		if err := db.Create(&users[i]).Error; err != nil {
			t.Fatalf("create user %s: %v", users[i].ID, err)
		}
	}

	n, err := PromoteActiveUsersToPioneer(ctx, db)
	if err != nil {
		t.Fatalf("PromoteActiveUsersToPioneer gagal: %v", err)
	}
	if n != 2 {
		t.Fatalf("dipromosikan = %d, ingin 2", n)
	}

	// Idempoten saat dijalankan ulang.
	n2, err := PromoteActiveUsersToPioneer(ctx, db)
	if err != nil {
		t.Fatalf("PromoteActiveUsersToPioneer ulang gagal: %v", err)
	}
	if n2 != 0 {
		t.Fatalf("run kedua seharusnya mempromosikan 0 akun, dapat %d", n2)
	}

	var u1, uSus, uAdm model.User
	_ = db.Where("id = ?", "u-active-1").First(&u1).Error
	_ = db.Where("id = ?", "u-suspended").First(&uSus).Error
	_ = db.Where("id = ?", "u-admin").First(&uAdm).Error
	if u1.Tier != model.TierPioneer || u1.TierExpiresAt != nil {
		t.Fatalf("u-active-1 harus pioneer tanpa expiry, dapat tier=%s exp=%v", u1.Tier, u1.TierExpiresAt)
	}
	if uSus.Tier != model.TierBasic {
		t.Fatalf("akun suspended tidak boleh dipromosikan, dapat %s", uSus.Tier)
	}
	if uAdm.Tier != model.TierPlus {
		t.Fatalf("akun admin tidak boleh ikut diubah, dapat %s", uAdm.Tier)
	}

	var auditCount int64
	_ = db.Model(&model.AuditLog{}).Where("action = ?", "user.tier_change").Count(&auditCount).Error
	if auditCount != 2 {
		t.Fatalf("jumlah audit migrasi pioneer = %d, ingin 2", auditCount)
	}

	// Pastikan DowngradeExpired tidak pernah menurunkan user pioneer meski ada
	// langganan lama yang masuk masa tenggang dan habis.
	oldEnd := now.AddDate(0, 0, -10)
	sub := &model.SubscriptionRecord{
		ID:                 "sub-old-1",
		UserID:             "u-active-1",
		PlanCode:           model.TierPlus,
		Status:             model.SubStatusGrace,
		CurrentPeriodStart: oldEnd.AddDate(0, -1, 0),
		CurrentPeriodEnd:   oldEnd,
	}
	if err := db.Create(sub).Error; err != nil {
		t.Fatalf("create sub: %v", err)
	}

	repo := NewBillingRepository(db)
	downgraded, err := repo.DowngradeExpired(ctx, now)
	if err != nil {
		t.Fatalf("DowngradeExpired gagal: %v", err)
	}
	if len(downgraded) != 0 {
		t.Fatalf("pioneer tidak boleh di-downgrade, dapat %v", downgraded)
	}
	var u1After model.User
	_ = db.Where("id = ?", "u-active-1").First(&u1After).Error
	if u1After.Tier != model.TierPioneer {
		t.Fatalf("tier u-active-1 berubah jadi %s setelah DowngradeExpired", u1After.Tier)
	}
}

func TestDowngradeExpiredHandlesTimeLimitedInviteUsers(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("buka sqlite: %v", err)
	}
	if err := db.AutoMigrate(&model.User{}, &model.SubscriptionRecord{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	now := time.Now().UTC()
	past := now.Add(-time.Hour)
	future := now.Add(24 * time.Hour)

	users := []model.User{
		// Undangan Plus 30 hari yang sudah lewat -> harus turun ke free.
		{Base: model.Base{ID: "u-exp"}, Email: "exp@test.id", Username: "uexp", PasswordHash: "x", Name: "Exp", Role: "user", Status: model.UserStatusActive, Tier: model.TierPlus, TierExpiresAt: &past},
		// Undangan Plus yang masih aktif -> tetap plus.
		{Base: model.Base{ID: "u-ok"}, Email: "ok@test.id", Username: "uok", PasswordHash: "x", Name: "Ok", Role: "user", Status: model.UserStatusActive, Tier: model.TierPlus, TierExpiresAt: &future},
		// Undangan Plus permanen (TierExpiresAt nil) -> tetap plus.
		{Base: model.Base{ID: "u-perm"}, Email: "perm@test.id", Username: "uperm", PasswordHash: "x", Name: "Perm", Role: "user", Status: model.UserStatusActive, Tier: model.TierPlus},
		// User dengan langganan masih dalam grace 1 hari -> tidak boleh langsung diturunkan.
		{Base: model.Base{ID: "u-grace"}, Email: "grace@test.id", Username: "ugrace", PasswordHash: "x", Name: "Grace", Role: "user", Status: model.UserStatusActive, Tier: model.TierPlus, TierExpiresAt: &past},
	}
	for i := range users {
		if err := db.Create(&users[i]).Error; err != nil {
			t.Fatalf("create user: %v", err)
		}
	}
	if err := db.Create(&model.SubscriptionRecord{
		ID:                 "sub-grace-1",
		UserID:             "u-grace",
		PlanCode:           model.TierPlus,
		Status:             model.SubStatusGrace,
		CurrentPeriodStart: now.AddDate(0, -1, 0),
		CurrentPeriodEnd:   now.Add(-24 * time.Hour),
	}).Error; err != nil {
		t.Fatalf("create grace sub: %v", err)
	}

	repo := NewBillingRepository(db)
	ids, err := repo.DowngradeExpired(context.Background(), now)
	if err != nil {
		t.Fatalf("DowngradeExpired error: %v", err)
	}
	if len(ids) != 1 || ids[0] != "u-exp" {
		t.Fatalf("downgraded ids = %v, ingin [u-exp]", ids)
	}

	var expAfter, okAfter, permAfter, graceAfter model.User
	_ = db.Where("id = ?", "u-exp").First(&expAfter).Error
	_ = db.Where("id = ?", "u-ok").First(&okAfter).Error
	_ = db.Where("id = ?", "u-perm").First(&permAfter).Error
	_ = db.Where("id = ?", "u-grace").First(&graceAfter).Error
	if expAfter.Tier != model.TierFree || expAfter.TierExpiresAt != nil {
		t.Fatalf("u-exp harus free tanpa expiry, dapat tier=%s exp=%v", expAfter.Tier, expAfter.TierExpiresAt)
	}
	if okAfter.Tier != model.TierPlus || permAfter.Tier != model.TierPlus || graceAfter.Tier != model.TierPlus {
		t.Fatalf("user aktif/permanen/grace tidak boleh turun: ok=%s perm=%s grace=%s", okAfter.Tier, permAfter.Tier, graceAfter.Tier)
	}
}
