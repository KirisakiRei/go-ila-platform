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

	// Free, Basic, dan Plus wajib ditolak ErrForbidden pada semua pintu konektor lokal.
	for _, tier := range []string{model.TierFree, model.TierBasic, model.TierPlus} {
		u := seedFase3User(t, db, tier+"@example.com", tier, cur)
		if err := svc.RequireLocalConnector(ctx, u.ID); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("tier %s RequireLocalConnector: got %v, want ErrForbidden", tier, err)
		}
		if _, err := svc.CreateMT5Account(ctx, u.ID, dto.CreateMT5AccountRequest{Label: "MT5"}); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("tier %s CreateMT5Account: got %v, want ErrForbidden", tier, err)
		}
		// Akun cloud eksisting tidak boleh diganti ke jalur local_connector pada tier < ultimate.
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

	// Ultimate & Pioneer lolos membuat akun MT5, autentikasi token, heartbeat, dan .set.
	for _, tier := range []string{model.TierUltimate, model.TierPioneer} {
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

		// Bila user downgrade ke Plus, token lama otomatis ditolak ErrForbidden (403).
		if tier == model.TierUltimate {
			if err := db.Model(&model.User{}).Where("id = ?", u.ID).Update("tier", model.TierPlus).Error; err != nil {
				t.Fatalf("downgrade user: %v", err)
			}
			if _, err := svc.Authenticate(ctx, created.ConnectorToken); !errors.Is(err, apperror.ErrForbidden) {
				t.Fatalf("token user downgrade ke Plus harus ErrForbidden, dapat %v", err)
			}
			if _, err := svc.Heartbeat(ctx, acc, "dev-"+tier, "mt5_ea", "1.0.0", "PC", dto.ConnectorHeartbeatRequest{
				BrokerLogin: "12345",
			}); !errors.Is(err, apperror.ErrForbidden) {
				t.Fatalf("heartbeat user downgrade ke Plus harus ErrForbidden, dapat %v", err)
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

	// 1. Free & Basic: Kuota menandai tidak bisa jalan dan Buat menolak ErrForbidden.
	for _, tier := range []string{model.TierFree, model.TierBasic} {
		u := seedFase3User(t, db, "bt-"+tier+"@example.com", tier, cur)
		q, err := svc.Kuota(ctx, u.ID)
		if err != nil {
			t.Fatalf("Kuota %s: %v", tier, err)
		}
		if q.BisaJalankan || q.BatasHarian != 0 || q.Sisa != 0 {
			t.Fatalf("Kuota %s seharusnya terkunci, dapat %+v", tier, q)
		}
		if _, err := svc.Buat(ctx, u.ID, req); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("Buat %s harus ErrForbidden, dapat %v", tier, err)
		}
	}

	// 2. Ultimate & Pioneer: Kuota harian terbaca dari PlanFeature (20 & 30).
	uUlt := seedFase3User(t, db, "bt-ult@example.com", model.TierUltimate, cur)
	qUlt, err := svc.Kuota(ctx, uUlt.ID)
	if err != nil || !qUlt.BisaJalankan || qUlt.BatasHarian != 20 || qUlt.Sisa != 20 {
		t.Fatalf("Kuota Ultimate salah: %+v err=%v", qUlt, err)
	}
	uPio := seedFase3User(t, db, "bt-pio@example.com", model.TierPioneer, cur)
	qPio, err := svc.Kuota(ctx, uPio.ID)
	if err != nil || !qPio.BisaJalankan || qPio.BatasHarian != 30 || qPio.Sisa != 30 {
		t.Fatalf("Kuota Pioneer salah: %+v err=%v", qPio, err)
	}

	// 3. Plus (di-override kuota 2 di fitur untuk tes cepat): 2 run sukses, run ke-3 ditolak 429,
	// lalu reset tepat setelah 00:00 WIB.
	uPlus := seedFase3User(t, db, "bt-plus@example.com", model.TierPlus, cur)
	for i := 1; i <= 2; i++ {
		run, err := svc.Buat(ctx, uPlus.ID, req)
		if err != nil {
			t.Fatalf("run Plus ke-%d gagal: %v", i, err)
		}
		// Tandai selesai agar tidak tertahan batas 1 job aktif per user.
		if err := db.Model(&model.BacktestRun{}).Where("id = ?", run.ID).Update("status", model.BacktestStatusDone).Error; err != nil {
			t.Fatalf("mark done: %v", err)
		}
	}

	qHabis, err := svc.Kuota(ctx, uPlus.ID)
	if err != nil || qHabis.BisaJalankan || qHabis.Sisa != 0 || qHabis.Terpakai != 2 {
		t.Fatalf("kuota Plus seharusnya habis (2/2), dapat %+v err=%v", qHabis, err)
	}
	if _, err := svc.Buat(ctx, uPlus.ID, req); !errors.Is(err, apperror.ErrTooManyRequests) {
		t.Fatalf("run ke-3 Plus harus ditolak ErrTooManyRequests, dapat %v", err)
	}

	// Geser waktu ke 00:05 WIB hari berikutnya (17:05 UTC).
	cur = time.Date(2026, 12, 8, 17, 5, 0, 0, time.UTC)
	qReset, err := svc.Kuota(ctx, uPlus.ID)
	if err != nil || !qReset.BisaJalankan || qReset.Sisa != 2 {
		t.Fatalf("setelah 00:00 WIB kuota Plus harus reset ke 2, dapat %+v err=%v", qReset, err)
	}
	if _, err := svc.Buat(ctx, uPlus.ID, req); err != nil {
		t.Fatalf("run Plus setelah reset 00:00 WIB harus lolos: %v", err)
	}
}
