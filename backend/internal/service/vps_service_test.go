package service_test

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/cryptox"
)

type fakeVPSAccounts struct {
	mu       sync.Mutex
	accounts map[string]*model.BrokerAccount
	sessions map[string]*model.ConnectorSession
}

func (f *fakeVPSAccounts) FindAccountByID(_ context.Context, id string) (*model.BrokerAccount, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	a, ok := f.accounts[id]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	cp := *a
	return &cp, nil
}

func (f *fakeVPSAccounts) FindSessionByAccount(_ context.Context, accountID string) (*model.ConnectorSession, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	s, ok := f.sessions[accountID]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	cp := *s
	return &cp, nil
}

type fakeVPSRotator struct{}

func (fakeVPSRotator) RotateConnectorToken(_ context.Context, _, accountID string) (*dto.ConnectorTokenResponse, error) {
	return &dto.ConnectorTokenResponse{
		AccountID:      accountID,
		ConnectorToken: "ctok_" + accountID,
		MagicNumber:    778899,
	}, nil
}

type fakeVPSFeatures struct {
	slots string
}

func (f fakeVPSFeatures) EffectiveTier(_ context.Context, _ string) (string, error) {
	return "ultimate", nil
}

func (f fakeVPSFeatures) Feature(_ context.Context, _, key, fallback string) string {
	if key == model.FeatureManagedVPSSlots {
		return f.slots
	}
	return fallback
}

func newVPSTestFixture(t *testing.T, allowedSlots string) (*gorm.DB, service.VPSService, *fakeVPSAccounts, *time.Time) {
	return newVPSTestFixtureWithDownloads(t, allowedSlots, "")
}

func newVPSTestFixtureWithDownloads(t *testing.T, allowedSlots, downloadsDir string) (*gorm.DB, service.VPSService, *fakeVPSAccounts, *time.Time) {
	t.Helper()
	dsn := "file:" + t.Name() + "?mode=memory&cache=shared&_busy_timeout=5000"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	// Limit SQLite connection pool to 1 in memory tests so concurrent transactions serialize cleanly.
	sqlDB, _ := db.DB()
	sqlDB.SetMaxOpenConns(1)

	if err := db.AutoMigrate(
		&model.User{},
		&model.BrokerAccount{},
		&model.AuditLog{},
		&model.VPSNode{},
		&model.VPSSlot{},
		&model.VPSJob{},
		&model.VPSBrokerServer{},
	); err != nil {
		t.Fatalf("automigrate: %v", err)
	}

	rawKey := make([]byte, 32)
	_, _ = rand.Read(rawKey)
	sealer, err := cryptox.NewSealer(1, base64.StdEncoding.EncodeToString(rawKey))
	if err != nil {
		t.Fatalf("new sealer: %v", err)
	}

	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	accts := &fakeVPSAccounts{
		accounts: map[string]*model.BrokerAccount{},
		sessions: map[string]*model.ConnectorSession{},
	}

	svc := service.NewVPSService(service.VPSServiceDeps{
		Repo:             repository.NewVPSRepository(db),
		Accounts:         accts,
		ConnectorRotator: fakeVPSRotator{},
		Features:         fakeVPSFeatures{slots: allowedSlots},
		Sealer:           sealer,
		Audit:            repository.NewAuditRepository(db),
		APIBaseURL:       "https://api.ilatrading.com",
		DownloadsDir:     downloadsDir,
		Clock:            func() time.Time { return now },
	})
	return db, svc, accts, &now
}

func TestVPSService_AgentAuthDoubleLockAndPayloadWipe(t *testing.T) {
	ctx := context.Background()
	db, svc, accts, _ := newVPSTestFixture(t, "2")

	created, err := svc.CreateNode(ctx, "admin-1", dto.CreateVPSNodeRequest{
		Name:      "tencent-sg-01",
		Region:    "ap-singapore",
		AllowedIP: "43.133.124.229",
		MaxSlots:  3,
	})
	if err != nil {
		t.Fatalf("CreateNode: %v", err)
	}

	// 1. Wrong token -> Unauthorized
	if _, err := svc.AuthenticateNode(ctx, "wrong-token", "43.133.124.229"); !errors.Is(err, apperror.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized, got %v", err)
	}
	// 2. Right token from wrong IP -> Forbidden + audit logged
	if _, err := svc.AuthenticateNode(ctx, created.NodeToken, "1.2.3.4"); !errors.Is(err, apperror.ErrForbidden) {
		t.Fatalf("expected ErrForbidden for IP mismatch, got %v", err)
	}
	// 3. Right token + right IP -> Success
	node, err := svc.AuthenticateNode(ctx, created.NodeToken, "43.133.124.229")
	if err != nil {
		t.Fatalf("AuthenticateNode valid: %v", err)
	}

	// Bring node ONLINE via heartbeat
	if _, err := svc.AgentHeartbeat(ctx, node, dto.VPSAgentHeartbeatRequest{
		AgentVersion: "1.0.0",
		RAMUsedMB:    500,
		RAMTotalMB:   2048,
		CPUPct:       8.5,
	}); err != nil {
		t.Fatalf("AgentHeartbeat: %v", err)
	}

	// Provision slot for MT5 account
	accts.accounts["acc-1"] = &model.BrokerAccount{
		Base:       model.Base{ID: "acc-1"},
		UserID:     "user-1",
		BrokerType: model.BrokerTypeMT5,
	}
	slot, err := svc.ProvisionSlot(ctx, "user-1", "acc-1", dto.ProvisionVPSSlotRequest{
		BrokerServer:   "Exness-MT5Real12",
		BrokerLogin:    "12345678",
		BrokerPassword: "SuperSecretPassword!",
		ConsentCustody: true,
	})
	if err != nil {
		t.Fatalf("ProvisionSlot: %v", err)
	}
	if slot.Status != model.VPSSlotStatusProvisioning {
		t.Fatalf("expected PROVISIONING, got %s", slot.Status)
	}

	// Agent polls job and receives decrypted payload once
	job, err := svc.AgentPollJob(ctx, node, 0)
	if err != nil || job == nil {
		t.Fatalf("AgentPollJob: job=%v err=%v", job, err)
	}
	if job.Payload == nil || job.Payload.BrokerPassword != "SuperSecretPassword!" || job.Payload.ConnectorToken != "ctok_acc-1" {
		t.Fatalf("unexpected decrypted payload: %+v", job.Payload)
	}

	// Agent reports AUTH_FAILED -> payload must be wiped immediately in DB & slot marked AUTH_FAILED
	if err := svc.AgentReportJob(ctx, node, job.JobID, dto.VPSAgentJobReportRequest{
		Status:       model.VPSJobStatusFailed,
		SlotStatus:   model.VPSSlotStatusAuthFailed,
		ErrorCode:    "AUTH_FAILED",
		ErrorMessage: "Login atau password MT5 ditolak broker",
	}); err != nil {
		t.Fatalf("AgentReportJob: %v", err)
	}

	var storedJob model.VPSJob
	if err := db.Where("id = ?", job.JobID).First(&storedJob).Error; err != nil {
		t.Fatalf("load job: %v", err)
	}
	if storedJob.PayloadEncrypted != "" {
		t.Fatalf("expected PayloadEncrypted wiped after report, still has %d bytes", len(storedJob.PayloadEncrypted))
	}

	health, err := svc.GetSlotHealthByAccount(ctx, "acc-1")
	if err != nil || health == nil {
		t.Fatalf("GetSlotHealthByAccount: %v", err)
	}
	if health.Status != model.VPSSlotStatusAuthFailed {
		t.Fatalf("expected AUTH_FAILED, got %s", health.Status)
	}
}

func TestVPSService_ConcurrentAllocationRespectsMaxSlots(t *testing.T) {
	ctx := context.Background()
	_, svc, accts, _ := newVPSTestFixture(t, "5")

	created, err := svc.CreateNode(ctx, "admin-1", dto.CreateVPSNodeRequest{
		Name:      "tencent-1slot",
		Region:    "ap-singapore",
		AllowedIP: "43.133.124.229",
		MaxSlots:  1,
	})
	if err != nil {
		t.Fatalf("CreateNode: %v", err)
	}
	node, _ := svc.AuthenticateNode(ctx, created.NodeToken, "43.133.124.229")
	_, _ = svc.AgentHeartbeat(ctx, node, dto.VPSAgentHeartbeatRequest{RAMTotalMB: 2048})

	accts.accounts["acc-a"] = &model.BrokerAccount{Base: model.Base{ID: "acc-a"}, UserID: "user-1", BrokerType: model.BrokerTypeMT5}
	accts.accounts["acc-b"] = &model.BrokerAccount{Base: model.Base{ID: "acc-b"}, UserID: "user-1", BrokerType: model.BrokerTypeMT5}

	var okCount, fullCount atomic.Int32
	var wg sync.WaitGroup
	for _, id := range []string{"acc-a", "acc-b"} {
		wg.Add(1)
		go func(accID string) {
			defer wg.Done()
			_, err := svc.ProvisionSlot(ctx, "user-1", accID, dto.ProvisionVPSSlotRequest{
				BrokerServer:   "MetaQuotes-Demo",
				BrokerLogin:    "555001",
				BrokerPassword: "pw",
				ConsentCustody: true,
			})
			if err == nil {
				okCount.Add(1)
			} else if errors.Is(err, apperror.ErrServiceUnavailable) {
				fullCount.Add(1)
			} else {
				t.Errorf("unexpected error for %s: %v", accID, err)
			}
		}(id)
	}
	wg.Wait()

	if okCount.Load() != 1 || fullCount.Load() != 1 {
		t.Fatalf("expected 1 success + 1 full, got ok=%d full=%d", okCount.Load(), fullCount.Load())
	}
}

func TestVPSService_ReconcilerOfflineAndAutoHealLimit(t *testing.T) {
	ctx := context.Background()
	_, svc, accts, now := newVPSTestFixture(t, "2")

	created, _ := svc.CreateNode(ctx, "admin-1", dto.CreateVPSNodeRequest{
		Name:      "tencent-heal",
		AllowedIP: "43.133.124.229",
		MaxSlots:  3,
	})
	node, _ := svc.AuthenticateNode(ctx, created.NodeToken, "43.133.124.229")
	_, _ = svc.AgentHeartbeat(ctx, node, dto.VPSAgentHeartbeatRequest{RAMTotalMB: 2048})

	accts.accounts["acc-h"] = &model.BrokerAccount{Base: model.Base{ID: "acc-h"}, UserID: "user-1", BrokerType: model.BrokerTypeMT5}
	_, err := svc.ProvisionSlot(ctx, "user-1", "acc-h", dto.ProvisionVPSSlotRequest{
		BrokerServer:   "MetaQuotes-Demo",
		BrokerLogin:    "555002",
		BrokerPassword: "pw",
		ConsentCustody: true,
	})
	if err != nil {
		t.Fatalf("ProvisionSlot: %v", err)
	}
	job, _ := svc.AgentPollJob(ctx, node, 0)
	_ = svc.AgentReportJob(ctx, node, job.JobID, dto.VPSAgentJobReportRequest{
		Status:     model.VPSJobStatusDone,
		SlotStatus: model.VPSSlotStatusRunning,
	})

	// Advance clock 4 minutes with NO ConnectorSession heartbeat -> EA hang -> auto-restart up to 3x
	*now = now.Add(4 * time.Minute)
	for attempt := 1; attempt <= 3; attempt++ {
		svc.RunReconcileOnce(ctx)
		j, err := svc.AgentPollJob(ctx, node, 0)
		if err != nil || j == nil || j.Action != model.VPSJobActionRestart {
			t.Fatalf("attempt %d: expected RESTART job, got job=%v err=%v", attempt, j, err)
		}
		_ = svc.AgentReportJob(ctx, node, j.JobID, dto.VPSAgentJobReportRequest{
			Status:     model.VPSJobStatusDone,
			SlotStatus: model.VPSSlotStatusRunning,
		})
		*now = now.Add(4 * time.Minute)
	}

	// 4th hang within 30m window -> must stop restarting and mark slot ERROR
	svc.RunReconcileOnce(ctx)
	health, _ := svc.GetSlotHealthByAccount(ctx, "acc-h")
	if health == nil || health.Status != model.VPSSlotStatusError {
		t.Fatalf("expected ERROR after 3 failed auto-heals, got %+v", health)
	}

	// Node heartbeat is now >16 minutes old -> must be marked OFFLINE
	nodes, _ := svc.ListNodes(ctx)
	if len(nodes) != 1 || nodes[0].Status != model.VPSNodeStatusOffline {
		t.Fatalf("expected node OFFLINE, got %+v", nodes)
	}
}

func TestVPSService_ReconcilerAutoUpdatesOutdatedEAOnlyWhenNoOpenPositions(t *testing.T) {
	ctx := context.Background()
	dlDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dlDir, "manifest.json"), []byte(`{"mt5_ea":{"version":"1.30"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	_, svc, accts, now := newVPSTestFixtureWithDownloads(t, "2", dlDir)

	created, _ := svc.CreateNode(ctx, "admin-1", dto.CreateVPSNodeRequest{
		Name:      "tencent-ea-upd",
		AllowedIP: "43.133.124.229",
		MaxSlots:  3,
	})
	node, _ := svc.AuthenticateNode(ctx, created.NodeToken, "43.133.124.229")
	_, _ = svc.AgentHeartbeat(ctx, node, dto.VPSAgentHeartbeatRequest{RAMTotalMB: 2048})

	accts.accounts["acc-u"] = &model.BrokerAccount{Base: model.Base{ID: "acc-u"}, UserID: "user-1", BrokerType: model.BrokerTypeMT5}
	_, err := svc.ProvisionSlot(ctx, "user-1", "acc-u", dto.ProvisionVPSSlotRequest{
		BrokerServer:   "MetaQuotes-Demo",
		BrokerLogin:    "555009",
		BrokerPassword: "pw",
		ConsentCustody: true,
	})
	if err != nil {
		t.Fatalf("ProvisionSlot: %v", err)
	}
	spawnJob, _ := svc.AgentPollJob(ctx, node, 0)
	_ = svc.AgentReportJob(ctx, node, spawnJob.JobID, dto.VPSAgentJobReportRequest{
		Status:     model.VPSJobStatusDone,
		SlotStatus: model.VPSSlotStatusRunning,
	})

	// 4 menit kemudian: EA sehat tetapi versi lama (1.28-vps) dan masih ada 1 posisi terbuka -> JANGAN restart.
	*now = now.Add(4 * time.Minute)
	accts.sessions["acc-u"] = &model.ConnectorSession{
		BrokerAccountID:    "acc-u",
		ClientVersion:      "1.28-vps",
		OpenPositionsCount: 1,
		LastHeartbeatAt:    *now,
	}
	svc.RunReconcileOnce(ctx)
	if j, _ := svc.AgentPollJob(ctx, node, 0); j != nil {
		t.Fatalf("must NOT restart slot while open_positions_count > 0, got %+v", j)
	}

	// Begitu posisi tutup (OpenPositionsCount = 0) -> wajib antre RESTART berkredensial.
	accts.sessions["acc-u"].OpenPositionsCount = 0
	svc.RunReconcileOnce(ctx)
	j, err := svc.AgentPollJob(ctx, node, 0)
	if err != nil || j == nil || j.Action != model.VPSJobActionRestart || j.Payload == nil || j.Payload.BrokerPassword != "pw" {
		t.Fatalf("expected credentialed RESTART job for outdated EA, got job=%+v err=%v", j, err)
	}
	_ = svc.AgentReportJob(ctx, node, j.JobID, dto.VPSAgentJobReportRequest{
		Status:     model.VPSJobStatusDone,
		SlotStatus: model.VPSSlotStatusRunning,
	})

	// Setelah versi naik ke 1.30 -> tidak boleh restart lagi walau cooldown lewat.
	*now = now.Add(40 * time.Minute)
	accts.sessions["acc-u"].ClientVersion = "1.30"
	accts.sessions["acc-u"].LastHeartbeatAt = *now
	svc.RunReconcileOnce(ctx)
	if j2, _ := svc.AgentPollJob(ctx, node, 0); j2 != nil {
		t.Fatalf("must NOT restart up-to-date EA 1.30, got %+v", j2)
	}
}

func TestVPSService_BetaUserOverrideUnlocksHiddenFeature(t *testing.T) {
	ctx := context.Background()
	// Plan quota is 0 (hidden from public).
	db, svc, _, _ := newVPSTestFixture(t, "0")

	betaUser := &model.User{
		Base:  model.Base{ID: "beta-1"},
		Name:  "Ryan Beta",
		Email: "ryan@ilatrading.com",
		Tier:  "pioneer",
	}
	if err := db.Create(betaUser).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}

	// Before override: quota must be 0.
	q0, err := svc.GetUserQuota(ctx, "beta-1")
	if err != nil || q0.AllowedSlots != 0 {
		t.Fatalf("expected 0 slots before override, got %+v err=%v", q0, err)
	}

	// Admin grants 2 beta slots by email.
	updated, err := svc.AdminSetBetaUserSlots(ctx, "admin-1", dto.SetVPSBetaUserRequest{
		Email: "RYAN@ilatrading.com",
		Slots: 2,
	})
	if err != nil || updated.AllowedSlots != 2 {
		t.Fatalf("AdminSetBetaUserSlots: res=%+v err=%v", updated, err)
	}

	// Now user quota is 2 and appears in AdminListBetaUsers.
	q2, err := svc.GetUserQuota(ctx, "beta-1")
	if err != nil || q2.AllowedSlots != 2 {
		t.Fatalf("expected 2 slots after override, got %+v err=%v", q2, err)
	}
	list, err := svc.AdminListBetaUsers(ctx)
	if err != nil || len(list) != 1 || list[0].Email != "ryan@ilatrading.com" {
		t.Fatalf("unexpected beta user list: %+v err=%v", list, err)
	}
}

func TestVPSService_AntiAffinityPropFirmAndRetailPool(t *testing.T) {
	ctx := context.Background()
	_, svc, accts, _ := newVPSTestFixture(t, "10")

	intPtr := func(v int) *int { return &v }

	// 1 node khusus retail (10 slot) + 2 node mixed (masing-masing 2 retail + 1 prop = 3 slot).
	nRetail, err := svc.CreateNode(ctx, "admin-1", dto.CreateVPSNodeRequest{
		Name:      "retail-big-01",
		AllowedIP: "10.0.0.10",
		MaxSlots:  10,
		PoolType:  model.VPSPoolRetailOnly,
	})
	if err != nil {
		t.Fatalf("CreateNode retail: %v", err)
	}
	nMix1, err := svc.CreateNode(ctx, "admin-1", dto.CreateVPSNodeRequest{
		Name:           "mixed-01",
		AllowedIP:      "10.0.0.11",
		MaxSlots:       3,
		PoolType:       model.VPSPoolMixed,
		MaxRetailSlots: intPtr(2),
		MaxPropSlots:   intPtr(1),
	})
	if err != nil {
		t.Fatalf("CreateNode mix1: %v", err)
	}
	nMix2, err := svc.CreateNode(ctx, "admin-1", dto.CreateVPSNodeRequest{
		Name:           "mixed-02",
		AllowedIP:      "10.0.0.12",
		MaxSlots:       3,
		PoolType:       model.VPSPoolMixed,
		MaxRetailSlots: intPtr(2),
		MaxPropSlots:   intPtr(1),
	})
	if err != nil {
		t.Fatalf("CreateNode mix2: %v", err)
	}

	for _, pair := range []struct {
		tok string
		ip  string
	}{
		{nRetail.NodeToken, "10.0.0.10"},
		{nMix1.NodeToken, "10.0.0.11"},
		{nMix2.NodeToken, "10.0.0.12"},
	} {
		n, err := svc.AuthenticateNode(ctx, pair.tok, pair.ip)
		if err != nil {
			t.Fatalf("auth %s: %v", pair.ip, err)
		}
		_, _ = svc.AgentHeartbeat(ctx, n, dto.VPSAgentHeartbeatRequest{RAMTotalMB: 4096})
	}

	// Akun retail WAJIB diprioritaskan masuk ke retail-big-01.
	accts.accounts["acc-r1"] = &model.BrokerAccount{Base: model.Base{ID: "acc-r1"}, UserID: "user-1", BrokerType: model.BrokerTypeMT5, IsPropFirm: false}
	resR1, err := svc.ProvisionSlot(ctx, "user-1", "acc-r1", dto.ProvisionVPSSlotRequest{
		BrokerServer:   "Exness-MT5Real12",
		BrokerLogin:    "1001",
		BrokerPassword: "pw",
		ConsentCustody: true,
	})
	if err != nil || resR1.NodeName != "retail-big-01" {
		t.Fatalf("expected retail account on retail-big-01, got %+v err=%v", resR1, err)
	}

	// Dua akun Prop Firm dari brand SAMA (FTMO) wajib terpisah di mixed-01 dan mixed-02.
	accts.accounts["acc-p1"] = &model.BrokerAccount{Base: model.Base{ID: "acc-p1"}, UserID: "user-1", BrokerType: model.BrokerTypeMT5, IsPropFirm: true}
	accts.accounts["acc-p2"] = &model.BrokerAccount{Base: model.Base{ID: "acc-p2"}, UserID: "user-1", BrokerType: model.BrokerTypeMT5, IsPropFirm: true}
	accts.accounts["acc-p3"] = &model.BrokerAccount{Base: model.Base{ID: "acc-p3"}, UserID: "user-1", BrokerType: model.BrokerTypeMT5, IsPropFirm: true}

	resP1, err := svc.ProvisionSlot(ctx, "user-1", "acc-p1", dto.ProvisionVPSSlotRequest{
		BrokerServer:    "FTMO-Server3",
		BrokerLogin:     "2001",
		BrokerPassword:  "pw",
		ConsentCustody:  true,
		ConfirmPropRisk: true,
	})
	if err != nil {
		t.Fatalf("ProvisionSlot p1: %v", err)
	}
	resP2, err := svc.ProvisionSlot(ctx, "user-1", "acc-p2", dto.ProvisionVPSSlotRequest{
		BrokerServer:    "FTMO-Server4",
		BrokerLogin:     "2002",
		BrokerPassword:  "pw",
		ConsentCustody:  true,
		ConfirmPropRisk: true,
	})
	if err != nil {
		t.Fatalf("ProvisionSlot p2: %v", err)
	}
	if resP1.NodeName == resP2.NodeName || resP1.NodeName == "retail-big-01" || resP2.NodeName == "retail-big-01" {
		t.Fatalf("expected two FTMO accounts on distinct mixed nodes, got p1=%s p2=%s", resP1.NodeName, resP2.NodeName)
	}

	// Akun FTMO ketiga wajib ditolak karena kedua node mixed sudah terisi FTMO.
	_, err = svc.ProvisionSlot(ctx, "user-1", "acc-p3", dto.ProvisionVPSSlotRequest{
		BrokerServer:    "FTMO-Demo",
		BrokerLogin:     "2003",
		BrokerPassword:  "pw",
		ConsentCustody:  true,
		ConfirmPropRisk: true,
	})
	if !errors.Is(err, apperror.ErrServiceUnavailable) {
		t.Fatalf("expected ErrServiceUnavailable for 3rd FTMO account, got %v", err)
	}

	// Breakdown ListNodes harus akurat melaporkan Retail, Prop, dan ActivePropBrands.
	nodes, err := svc.ListNodes(ctx)
	if err != nil || len(nodes) != 3 {
		t.Fatalf("ListNodes: len=%d err=%v", len(nodes), err)
	}
	for _, n := range nodes {
		if n.Name == "retail-big-01" && (n.UsedRetailSlots != 1 || n.UsedPropSlots != 0 || n.MaxPropSlots != 0) {
			t.Fatalf("unexpected retail node breakdown: %+v", n)
		}
		if (n.Name == "mixed-01" || n.Name == "mixed-02") && (n.UsedPropSlots != 1 || len(n.ActivePropBrands) != 1 || n.ActivePropBrands[0] != "FTMO") {
			t.Fatalf("unexpected mixed node breakdown: %+v", n)
		}
	}
}

func TestVPSService_RestartCarriesEncryptedCredentialsAndDestroyWipes(t *testing.T) {
	ctx := context.Background()
	db, svc, accts, _ := newVPSTestFixture(t, "2")

	created, err := svc.CreateNode(ctx, "admin-1", dto.CreateVPSNodeRequest{
		Name:      "tencent-restart-01",
		Region:    "ap-singapore",
		AllowedIP: "43.133.124.229",
		MaxSlots:  3,
	})
	if err != nil {
		t.Fatalf("CreateNode: %v", err)
	}
	node, err := svc.AuthenticateNode(ctx, created.NodeToken, "43.133.124.229")
	if err != nil {
		t.Fatalf("AuthenticateNode: %v", err)
	}
	_, _ = svc.AgentHeartbeat(ctx, node, dto.VPSAgentHeartbeatRequest{RAMTotalMB: 2048})

	accts.accounts["acc-r"] = &model.BrokerAccount{
		Base:       model.Base{ID: "acc-r"},
		UserID:     "user-1",
		BrokerType: model.BrokerTypeMT5,
	}
	res, err := svc.ProvisionSlot(ctx, "user-1", "acc-r", dto.ProvisionVPSSlotRequest{
		BrokerServer:   "MetaQuotes-Demo",
		BrokerLogin:    "117638442",
		BrokerPassword: "SuperSecretRestart!",
		ConsentCustody: true,
	})
	if err != nil {
		t.Fatalf("ProvisionSlot: %v", err)
	}

	var stored model.VPSSlot
	if err := db.Where("id = ?", res.SlotID).First(&stored).Error; err != nil {
		t.Fatalf("load slot: %v", err)
	}
	if stored.PasswordEncrypted == "" || stored.PasswordEncrypted == "SuperSecretRestart!" {
		t.Fatalf("expected encrypted slot password, got %q", stored.PasswordEncrypted)
	}

	spawnJob, err := svc.AgentPollJob(ctx, node, 0)
	if err != nil || spawnJob == nil || spawnJob.Action != model.VPSJobActionSpawn {
		t.Fatalf("expected SPAWN job, got %+v err=%v", spawnJob, err)
	}
	if err := svc.AgentReportJob(ctx, node, spawnJob.JobID, dto.VPSAgentJobReportRequest{
		Status:     model.VPSJobStatusDone,
		SlotStatus: model.VPSSlotStatusRunning,
	}); err != nil {
		t.Fatalf("report spawn: %v", err)
	}

	if _, err := svc.RestartUserSlot(ctx, "user-1", "acc-r"); err != nil {
		t.Fatalf("RestartUserSlot: %v", err)
	}
	restartJob, err := svc.AgentPollJob(ctx, node, 0)
	if err != nil || restartJob == nil || restartJob.Action != model.VPSJobActionRestart {
		t.Fatalf("expected RESTART job, got %+v err=%v", restartJob, err)
	}
	if restartJob.Payload == nil ||
		restartJob.Payload.BrokerLogin != "117638442" ||
		restartJob.Payload.BrokerServer != "MetaQuotes-Demo" ||
		restartJob.Payload.BrokerPassword != "SuperSecretRestart!" {
		t.Fatalf("expected credentials in RESTART payload, got %+v", restartJob.Payload)
	}
	if err := svc.AgentReportJob(ctx, node, restartJob.JobID, dto.VPSAgentJobReportRequest{
		Status:     model.VPSJobStatusDone,
		SlotStatus: model.VPSSlotStatusRunning,
	}); err != nil {
		t.Fatalf("report restart: %v", err)
	}

	if err := svc.DestroyUserSlot(ctx, "user-1", "acc-r"); err != nil {
		t.Fatalf("DestroyUserSlot: %v", err)
	}
	if err := db.Where("id = ?", res.SlotID).First(&stored).Error; err != nil {
		t.Fatalf("reload slot after destroy: %v", err)
	}
	if stored.PasswordEncrypted != "" {
		t.Fatalf("expected PasswordEncrypted wiped on destroy, still has %d bytes", len(stored.PasswordEncrypted))
	}
}
