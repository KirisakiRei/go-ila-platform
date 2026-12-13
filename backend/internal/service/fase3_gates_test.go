package service

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/connector"
	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

func setupFase3DB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := filepath.Join(t.TempDir(), "fase3.db")
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := db.DB()
	if err == nil {
		sqlDB.SetMaxOpenConns(1)
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := db.AutoMigrate(
		&model.User{},
		&model.BrokerAccount{},
		&model.Credential{},
		&model.BrokerAccountState{},
		&model.Position{},
		&model.ExecutionRecord{},
		&model.AccountDailySummary{},
		&model.UserSignal{},
		&model.AuditLog{},
		&model.ConnectorSession{},
		&model.ConnectorCommand{},
		&model.ConnectorEventLog{},
		&model.BacktestRun{},
		&model.BacktestTrade{},
		&model.BacktestQuota{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

func seedFase3User(t *testing.T, db *gorm.DB, email, tier string, verified time.Time) *model.User {
	t.Helper()
	u := &model.User{
		Email:           email,
		Username:        email,
		PasswordHash:    "hash",
		Name:            "Tester " + tier,
		Tier:            tier,
		Role:            "user",
		Status:          model.UserStatusActive,
		EmailVerifiedAt: &verified,
	}
	if err := db.Create(u).Error; err != nil {
		t.Fatalf("create user %s: %v", tier, err)
	}
	return u
}

func TestFase3_LocalConnectorGatePerTier(t *testing.T) {
	db := setupFase3DB(t)
	cur := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	now := func() time.Time { return cur }
	ctx := context.Background()

	repo := repository.NewConnectorRepository(db)
	userRepo := repository.NewUserRepository(db)
	acctRepo := repository.NewBrokerAccountRepository(db)
	svc := NewConnectorService(ConnectorServiceDeps{
		Repo:     repo,
		Users:    userRepo,
		Accounts: acctRepo,
		Hub:      connector.NewHub(),
		Clock:    now,
	})

	// Free wajib ditolak ErrForbidden pada semua pintu konektor lokal.
	for _, tier := range []string{model.TierFree} {
		u := seedFase3User(t, db, tier+"@example.com", tier, cur)
		if err := svc.RequireLocalConnector(ctx, u.ID); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("tier %s RequireLocalConnector: got %v, want ErrForbidden", tier, err)
		}
		if _, err := svc.CreateMT5Account(ctx, u.ID, dto.CreateMT5AccountRequest{Label: "MT5"}); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("tier %s CreateMT5Account: got %v, want ErrForbidden", tier, err)
		}
		// Akun cloud eksisting tidak boleh diganti ke jalur local_connector pada tier Free.
		cloudAcc := &model.BrokerAccount{
			UserID:       u.ID,
			Label:        "Cloud",
			BrokerType:   "matchtrader",
			Mode:         "manual",
			ExecutionVia: model.ExecutionViaCloud,
			IsActive:     true,
		}
		if err := db.Create(cloudAcc).Error; err != nil {
			t.Fatalf("seed cloud account: %v", err)
		}
		localVia := model.ExecutionViaConnector
		if _, err := svc.UpdateExecutionMode(ctx, u.ID, cloudAcc.ID, dto.UpdateExecutionModeRequest{ExecutionVia: &localVia}); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("tier %s UpdateExecutionMode(local): got %v, want ErrForbidden", tier, err)
		}
		if _, err := svc.RotateConnectorToken(ctx, u.ID, cloudAcc.ID); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("tier %s RotateConnectorToken: got %v, want ErrForbidden", tier, err)
		}
		if _, err := svc.BootstrapAccount(ctx, u.ID, cloudAcc.ID); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("tier %s BootstrapAccount: got %v, want ErrForbidden", tier, err)
		}
	}

	// Basic, Plus, dan Pioneer lolos membuat akun MT5, autentikasi token, heartbeat, dan .set.
	for _, tier := range []string{model.TierBasic, model.TierPlus, model.TierPioneer} {
		u := seedFase3User(t, db, tier+"@example.com", tier, cur)
		created, err := svc.CreateMT5Account(ctx, u.ID, dto.CreateMT5AccountRequest{Label: "MT5 " + tier})
		if err != nil {
			t.Fatalf("tier %s CreateMT5Account gagal: %v", tier, err)
		}
		acc, err := svc.Authenticate(ctx, created.ConnectorToken)
		if err != nil || acc.ID != created.AccountID {
			t.Fatalf("tier %s Authenticate gagal: acc=%v err=%v", tier, acc, err)
		}
		if _, err := svc.Heartbeat(ctx, acc, "dev-"+tier, "mt5_ea", "1.0.0", "PC", dto.ConnectorHeartbeatRequest{
			BrokerLogin: "12345",
		}); err != nil {
			t.Fatalf("tier %s Heartbeat gagal: %v", tier, err)
		}
		if _, _, err := svc.BuildMT5SetContent(ctx, u.ID, acc.ID, created.ConnectorToken, "https://rekavia.com"); err != nil {
			t.Fatalf("tier %s BuildMT5SetContent gagal: %v", tier, err)
		}

		// Bila user downgrade ke Free, token lama otomatis ditolak ErrForbidden (403).
		if tier == model.TierBasic {
			if err := db.Model(&model.User{}).Where("id = ?", u.ID).Update("tier", model.TierFree).Error; err != nil {
				t.Fatalf("downgrade user: %v", err)
			}
			if _, err := svc.Authenticate(ctx, created.ConnectorToken); !errors.Is(err, apperror.ErrForbidden) {
				t.Fatalf("token user downgrade ke Free harus ErrForbidden, dapat %v", err)
			}
			if _, err := svc.Heartbeat(ctx, acc, "dev-"+tier, "mt5_ea", "1.0.0", "PC", dto.ConnectorHeartbeatRequest{
				BrokerLogin: "12345",
			}); !errors.Is(err, apperror.ErrForbidden) {
				t.Fatalf("heartbeat user downgrade ke Free harus ErrForbidden, dapat %v", err)
			}
		}
	}
}

type fakeBacktestProvider struct {
	from int64
	to   int64
}

func (f *fakeBacktestProvider) FetchCandles(_ context.Context, _, _, _ string, _ int) ([]market.Candle, error) {
	return []market.Candle{
		{Time: f.from, Open: 2600, High: 2610, Low: 2595, Close: 2605},
		{Time: f.to, Open: 2605, High: 2620, Low: 2600, Close: 2615},
	}, nil
}

func TestFase3_BacktestGateDanKuotaHarianWIB(t *testing.T) {
	db := setupFase3DB(t)
	// Selasa 8 Des 2026 pukul 23:30 WIB (= 16:30 UTC).
	cur := time.Date(2026, 12, 8, 16, 30, 0, 0, time.UTC)
	ctx := context.Background()

	rangeFrom := cur.AddDate(0, 0, -14).Unix()
	rangeTo := cur.AddDate(0, 0, -1).Unix()
	provider := &fakeBacktestProvider{from: rangeFrom - 86400, to: cur.Unix()}

	features := &fakeTierFeature{values: map[string]map[string]string{
		model.TierFree:     {model.FeatureBacktestEnabled: "false", model.FeatureBacktestDailyQuota: "0"},
		model.TierBasic:    {model.FeatureBacktestEnabled: "false", model.FeatureBacktestDailyQuota: "0"},
		model.TierPlus:     {model.FeatureBacktestEnabled: "true", model.FeatureBacktestDailyQuota: "2"},
		model.TierUltimate: {model.FeatureBacktestEnabled: "true", model.FeatureBacktestDailyQuota: "20"},
		model.TierPioneer:  {model.FeatureBacktestEnabled: "true", model.FeatureBacktestDailyQuota: "30"},
	}}

	svc := NewBacktestService(BacktestServiceDeps{
		Runs:     repository.NewBacktestRepository(db),
		Users:    repository.NewUserRepository(db),
		Coverage: NewBacktestCoverageService(provider),
		Provider: provider,
		Features: features,
		Clock:    func() time.Time { return cur },
	})

	req := dto.BacktestCreateRequest{
		Symbol: "XAUUSD",
		HTF:    "H4",
		LTF:    "M15",
		Dari:   rangeFrom,
		Sampai: rangeTo,
	}

	// 1. Semua user biasa (Free, Basic, Plus, Ultimate, Pioneer) ditolak karena Backtest khusus admin.
	for _, tier := range []string{model.TierFree, model.TierBasic, model.TierPlus, model.TierUltimate, model.TierPioneer} {
		u := seedFase3User(t, db, "bt-"+tier+"@example.com", tier, cur)
		q, err := svc.Kuota(ctx, u.ID)
		if err != nil {
			t.Fatalf("Kuota %s: %v", tier, err)
		}
		if q.BisaJalankan || q.BatasHarian != 0 || q.Sisa != 0 {
			t.Fatalf("Kuota %s seharusnya terkunci (admin-only), dapat %+v", tier, q)
		}
		if _, err := svc.Buat(ctx, u.ID, req); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("Buat %s harus ErrForbidden, dapat %v", tier, err)
		}
	}

	// 2. Admin dapat menjalankan backtest dengan kuota tak terbatas (BatasHarian=0, Sisa=-1).
	uAdmin := seedFase3User(t, db, "bt-admin@example.com", model.TierFree, cur)
	if err := db.Model(&model.User{}).Where("id = ?", uAdmin.ID).Update("role", "admin").Error; err != nil {
		t.Fatalf("set admin role: %v", err)
	}
	qAdmin, err := svc.Kuota(ctx, uAdmin.ID)
	if err != nil || !qAdmin.BisaJalankan || qAdmin.BatasHarian != 0 || qAdmin.Sisa != -1 {
		t.Fatalf("Kuota Admin salah: %+v err=%v", qAdmin, err)
	}
	run, err := svc.Buat(ctx, uAdmin.ID, req)
	if err != nil {
		t.Fatalf("run Admin gagal: %v", err)
	}
	if err := db.Model(&model.BacktestRun{}).Where("id = ?", run.ID).Update("status", model.BacktestStatusDone).Error; err != nil {
		t.Fatalf("mark done: %v", err)
	}
	if _, err := svc.Buat(ctx, uAdmin.ID, req); err != nil {
		t.Fatalf("run Admin ke-2 harus tetap lolos: %v", err)
	}
}
