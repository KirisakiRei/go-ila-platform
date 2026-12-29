package service

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

func openClientVersionTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", t.Name(), time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := db.DB()
	if err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := db.AutoMigrate(
		&model.User{},
		&model.BrokerAccount{},
		&model.ConnectorSession{},
		&model.Session{},
	); err != nil {
		t.Fatalf("automigrate: %v", err)
	}
	return db
}

func TestAdminClientVersionService_ReportFiltersAndDeduplicatesMobile(t *testing.T) {
	ctx := context.Background()
	db := openClientVersionTestDB(t)
	now := time.Date(2026, 12, 29, 16, 0, 0, 0, time.UTC)

	dir := t.TempDir()
	manifest := `{
		"desktop_win": {"version": "1.4.17"},
		"mt5_ea": {"version": "1.30"},
		"android_apk": {"version": "1.2.5"}
	}`
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(manifest), 0o600); err != nil {
		t.Fatalf("write manifest: %v", err)
	}

	users := []model.User{
		{Base: model.Base{ID: "u-1"}, Email: "andrian@example.com", Username: "andrian", Name: "Andrian", PasswordHash: "x"},
		{Base: model.Base{ID: "u-2"}, Email: "budi@example.com", Username: "budi", Name: "Budi", PasswordHash: "x"},
		{Base: model.Base{ID: "u-3"}, Email: "citra@example.com", Username: "citra", Name: "Citra", PasswordHash: "x"},
	}
	for i := range users {
		if err := db.Create(&users[i]).Error; err != nil {
			t.Fatalf("create user %d: %v", i, err)
		}
	}

	accounts := []model.BrokerAccount{
		{Base: model.Base{ID: "acc-1"}, UserID: "u-1", BrokerType: model.BrokerTypeMT5, Label: "Exness Real", Mode: "auto", RiskPercent: 1},
		{Base: model.Base{ID: "acc-2"}, UserID: "u-2", BrokerType: model.BrokerTypeMT5, Label: "FundedNext", Mode: "auto", RiskPercent: 1},
		{Base: model.Base{ID: "acc-3"}, UserID: "u-3", BrokerType: model.BrokerTypeMT5, Label: "Managed Slot", Mode: "auto", RiskPercent: 1},
	}
	for i := range accounts {
		if err := db.Create(&accounts[i]).Error; err != nil {
			t.Fatalf("create account %d: %v", i, err)
		}
	}

	connectors := []model.ConnectorSession{
		{
			Base:            model.Base{ID: "cs-1"},
			BrokerAccountID: "acc-1",
			UserID:          "u-1",
			DeviceID:        "dev-win-1",
			DeviceName:      "DESKTOP-ANDRIAN",
			ClientType:      model.ConnectorTypeDesktop,
			ClientVersion:   "1.4.17",
			BrokerServer:    "Exness-MT5Real",
			LastHeartbeatAt: now.Add(-20 * time.Second),
		},
		{
			Base:            model.Base{ID: "cs-2"},
			BrokerAccountID: "acc-2",
			UserID:          "u-2",
			DeviceID:        "ea-budi",
			DeviceName:      "MT5-BUDI",
			ClientType:      model.ConnectorTypeMT5EA,
			ClientVersion:   "1.1.0",
			BrokerServer:    "FundedNext-Server",
			LastHeartbeatAt: now.Add(-5 * time.Minute),
		},
		{
			Base:            model.Base{ID: "cs-3"},
			BrokerAccountID: "acc-3",
			UserID:          "u-3",
			DeviceID:        "vps-slot-1",
			DeviceName:      "VPS-SG-01",
			ClientType:      model.ConnectorTypeMT5EA,
			ClientVersion:   "1.28-vps",
			BrokerServer:    "ICMarkets-MT5",
			LastHeartbeatAt: now.Add(-15 * time.Second),
		},
	}
	for i := range connectors {
		if err := db.Create(&connectors[i]).Error; err != nil {
			t.Fatalf("create connector %d: %v", i, err)
		}
	}

	// Dua sesi Android untuk user dan perangkat sama -> harus di-deduplicate jadi 1.
	sessions := []model.Session{
		{
			ID:          "sess-1",
			UserID:      "u-1",
			Scope:       "user",
			TokenID:     "tok-1",
			DeviceID:    "phone-1",
			DeviceLabel: "Android Phone",
			AppClient:   "android",
			AppVersion:  "1.2.4",
			LastSeenAt:  now.Add(-2 * time.Minute),
			ExpiresAt:   now.Add(24 * time.Hour),
		},
		{
			ID:          "sess-2",
			UserID:      "u-1",
			Scope:       "user",
			TokenID:     "tok-2",
			DeviceID:    "phone-1",
			DeviceLabel: "Android Phone",
			AppClient:   "android",
			AppVersion:  "1.2.3",
			LastSeenAt:  now.Add(-20 * time.Minute),
			ExpiresAt:   now.Add(24 * time.Hour),
		},
		{
			// Sesi browser biasa (tanpa app_client) tidak boleh muncul.
			ID:          "sess-web",
			UserID:      "u-2",
			Scope:       "user",
			TokenID:     "tok-web",
			DeviceID:    "chrome-1",
			DeviceLabel: "Chrome di Windows",
			LastSeenAt:  now.Add(-1 * time.Minute),
			ExpiresAt:   now.Add(24 * time.Hour),
		},
	}
	for i := range sessions {
		if err := db.Create(&sessions[i]).Error; err != nil {
			t.Fatalf("create session %d: %v", i, err)
		}
	}

	svc := NewAdminClientVersionService(repository.NewAdminClientVersionRepository(db), dir).(*adminClientVersionService)
	svc.clock = func() time.Time { return now }

	// 1. Tanpa filter: 4 entri (1 desktop up_to_date, 2 mt5_ea outdated, 1 android outdated).
	res, meta, err := svc.Report(ctx, dto.AdminClientVersionQuery{
		Pagination: dto.PaginationQuery{Page: 1, PerPage: 20},
	})
	if err != nil {
		t.Fatalf("Report all: %v", err)
	}
	if res.TotalClients != 4 || res.TotalOutdated != 3 || res.TotalUpToDate != 1 || res.TotalOnline != 3 {
		t.Fatalf("unexpected totals: %+v", res)
	}
	if meta.TotalItems != 4 || len(res.Items) != 4 {
		t.Fatalf("unexpected meta/items: meta=%+v len=%d", meta, len(res.Items))
	}
	// Item pertama wajib outdated + online, item terakhir wajib up_to_date.
	if !res.Items[0].Outdated || !res.Items[0].Online {
		t.Fatalf("expected outdated+online first, got %+v", res.Items[0])
	}
	if res.Items[len(res.Items)-1].Outdated {
		t.Fatalf("expected up_to_date last, got %+v", res.Items[len(res.Items)-1])
	}

	// 2. Filter status=outdated + client_type=android -> hanya 1 item, summary global tetap 4.
	androidRes, androidMeta, err := svc.Report(ctx, dto.AdminClientVersionQuery{
		Pagination: dto.PaginationQuery{Page: 1, PerPage: 10},
		ClientType: "android",
		Status:     "outdated",
	})
	if err != nil {
		t.Fatalf("Report android outdated: %v", err)
	}
	if androidMeta.TotalItems != 1 || len(androidRes.Items) != 1 {
		t.Fatalf("expected 1 android outdated item, got meta=%+v items=%+v", androidMeta, androidRes.Items)
	}
	if androidRes.Items[0].CurrentVersion != "1.2.4" || androidRes.Items[0].Source != "mobile_session" {
		t.Fatalf("expected newest deduplicated version 1.2.4, got %+v", androidRes.Items[0])
	}
	if androidRes.TotalClients != 4 {
		t.Fatalf("global summary should remain unfiltered (4), got %d", androidRes.TotalClients)
	}

	// 3. Pagination (per_page=2, page=2).
	page2, meta2, err := svc.Report(ctx, dto.AdminClientVersionQuery{
		Pagination: dto.PaginationQuery{Page: 2, PerPage: 2},
	})
	if err != nil {
		t.Fatalf("Report page 2: %v", err)
	}
	if len(page2.Items) != 2 || meta2.TotalPages != 2 || meta2.CurrentPage != 2 {
		t.Fatalf("unexpected page 2: len=%d meta=%+v", len(page2.Items), meta2)
	}

	// 4. TouchSessionAppVersion menyimpan sekali & bisa naik saat user update APK.
	userRepo := repository.NewUserRepository(db).(interface {
		TouchSessionAppVersion(ctx context.Context, sessionID, userID, appClient, appVersion string)
	})
	userRepo.TouchSessionAppVersion(ctx, "sess-web", "u-2", "android", "1.2.4")
	var got model.Session
	if err := db.Where("id = ?", "sess-web").First(&got).Error; err != nil {
		t.Fatalf("read session: %v", err)
	}
	if got.AppClient != "android" || got.AppVersion != "1.2.4" {
		t.Fatalf("expected android 1.2.4, got %q %q", got.AppClient, got.AppVersion)
	}
	userRepo.TouchSessionAppVersion(ctx, "sess-web", "u-2", "android", "1.2.5")
	if err := db.Where("id = ?", "sess-web").First(&got).Error; err != nil {
		t.Fatalf("read session after upgrade: %v", err)
	}
	if got.AppVersion != "1.2.5" {
		t.Fatalf("expected upgraded version 1.2.5, got %q", got.AppVersion)
	}
}
