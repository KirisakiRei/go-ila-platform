package service

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/broker"
	"ila/backend/internal/connector"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/cryptox"
)

func setupConnectorTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", t.Name(), time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: logger.Discard,
	})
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
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

func seedMT5UserAndService(t *testing.T, db *gorm.DB, now func() time.Time) (*model.User, repository.ConnectorRepository, ConnectorService) {
	t.Helper()
	verified := now()
	user := &model.User{
		Email:           "prop@example.com",
		PasswordHash:    "hash",
		Name:            "Prop Trader",
		Tier:            model.TierUltimate,
		Role:            "user",
		Status:          "active",
		EmailVerifiedAt: &verified,
	}
	if err := db.Create(user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	repo := repository.NewConnectorRepository(db)
	svc := NewConnectorService(ConnectorServiceDeps{
		Repo:     repo,
		Users:    repository.NewUserRepository(db),
		Accounts: repository.NewBrokerAccountRepository(db),
		Hub:      connector.NewHub(),
		Clock:    now,
	})
	return user, repo, svc
}

func TestConnectorLifecycle_HeartbeatLeaseAckReportEventsAndSync(t *testing.T) {
	db := setupConnectorTestDB(t)
	curTime := time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)
	now := func() time.Time { return curTime }
	ctx := context.Background()

	user, repo, svc := seedMT5UserAndService(t, db, now)

	// 1. Buat akun MT5 -> dapat token & magic number unik.
	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label: "FTMO 100K",
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	if created.ConnectorToken == "" || created.MagicNumber < 100000 {
		t.Fatalf("token/magic tidak sah: %+v", created)
	}

	// Autentikasi token valid vs invalid.
	acc, err := svc.Authenticate(ctx, created.ConnectorToken)
	if err != nil || acc.ID != created.AccountID {
		t.Fatalf("Authenticate valid gagal: acc=%v err=%v", acc, err)
	}
	if _, err := svc.Authenticate(ctx, "token-salah"); !errors.Is(err, apperror.ErrUnauthorized) {
		t.Fatalf("token salah harus ErrUnauthorized, dapat %v", err)
	}

	// 2. Heartbeat pertama mengunci broker_login & device_id.
	hb, err := svc.Heartbeat(ctx, acc, "dev-1", "mt5_ea", "1.0.0", "PC-Ryan", dto.ConnectorHeartbeatRequest{
		BrokerLogin:  "55001234",
		BrokerServer: "FTMO-Demo",
		LatencyMS:    42,
		Balance:      100000,
		Equity:       100000,
		Symbols:      []string{"XAUUSD", "USTEC"},
	})
	if err != nil {
		t.Fatalf("Heartbeat 1: %v", err)
	}
	if hb.Config.MagicNumber != created.MagicNumber {
		t.Fatalf("config magic=%d, want %d", hb.Config.MagicNumber, created.MagicNumber)
	}

	// Device kedua selama lease aktif wajib ditolak (409).
	if _, err := svc.Heartbeat(ctx, acc, "dev-2", "mt5_ea", "1.0.0", "PC-Lain", dto.ConnectorHeartbeatRequest{
		BrokerLogin: "55001234",
	}); !errors.Is(err, ErrConnectorLeaseConflict) {
		t.Fatalf("device kedua harus kena lease conflict, dapat %v", err)
	}

	// Device sama tapi login broker beda wajib ditolak (403).
	if _, err := svc.Heartbeat(ctx, acc, "dev-1", "mt5_ea", "1.0.0", "PC-Ryan", dto.ConnectorHeartbeatRequest{
		BrokerLogin: "99999999",
	}); !errors.Is(err, ErrConnectorLoginMismatch) {
		t.Fatalf("broker login beda harus ditolak, dapat %v", err)
	}

	// MT5 yang belum selesai login mengirim broker_login="0" -> wajib 503 (bukan 403 TOKEN TERIKAT).
	if _, err := svc.Heartbeat(ctx, acc, "dev-1", "mt5_ea", "1.0.0", "PC-Ryan", dto.ConnectorHeartbeatRequest{
		BrokerLogin: "0",
	}); !errors.Is(err, apperror.ErrServiceUnavailable) {
		t.Fatalf("broker login 0 harus ErrServiceUnavailable, dapat %v", err)
	}

	// Status health harus online.
	health, err := svc.GetHealth(ctx, user.ID, acc.ID)
	if err != nil || health.Status != "online" || health.LatencyMS != 42 {
		t.Fatalf("health tidak sesuai: %+v err=%v", health, err)
	}

	// 3. Long-Poll bangun instan saat Notify dipanggil.
	openPayload, _ := json.Marshal(dto.ConnectorOpenPayload{
		SignalID:        "sig-001",
		Symbol:          "XAUUSD",
		Side:            "BUY",
		StrategyVersion: "ila-3.0",
		RiskMode:        "percent",
		RiskPercent:     0.5,
		EntryRef:        2650.0,
		StopLoss:        2640.0,
		TakeProfit:      2670.0,
		MagicNumber:     created.MagicNumber,
	})
	cmd := &model.ConnectorCommand{
		BrokerAccountID: acc.ID,
		UserID:          user.ID,
		SignalID:        "sig-001",
		IdempotencyKey:  "exec:sig-001:" + acc.ID,
		Action:          model.ConnectorActionOpen,
		PayloadJSON:     string(openPayload),
		Status:          model.ConnectorCmdPending,
		ExpiresAt:       curTime.Add(45 * time.Second),
	}

	pollDone := make(chan []dto.ConnectorCommandResponse, 1)
	go func() {
		cmds, _ := svc.PollCommands(ctx, acc, 5)
		pollDone <- cmds
	}()
	time.Sleep(40 * time.Millisecond)
	if inserted, err := repo.EnqueueCommand(ctx, cmd); err != nil || !inserted {
		t.Fatalf("EnqueueCommand: inserted=%v err=%v", inserted, err)
	}
	svc.Notify(acc.ID)

	select {
	case cmds := <-pollDone:
		if len(cmds) != 1 || cmds[0].CommandID != cmd.ID {
			t.Fatalf("PollCommands hasil=%+v, want 1 cmd %s", cmds, cmd.ID)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("PollCommands tidak bangun segera setelah Notify")
	}

	// 4. Concurrency Ack: 20 goroutine bersamaan -> tepat 1 yang berhasil CLAIMED.
	var successCount atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if _, ackErr := svc.AckCommand(ctx, acc, cmd.ID, "dev-1"); ackErr == nil {
				successCount.Add(1)
			}
		}(i)
	}
	wg.Wait()
	if got := successCount.Load(); got != 1 {
		t.Fatalf("atomic AckCommand berhasil %d kali, wajib tepat 1", got)
	}

	// 5. Report EXECUTED -> buat Position -> Event BE + Partial (dedup) + Closed TP.
	if err := svc.ReportCommand(ctx, acc, cmd.ID, dto.ConnectorCommandReportRequest{
		Status:        model.ConnectorCmdExecuted,
		Ticket:        "MT5-777001",
		ExecutedPrice: 2650.20,
		Lots:          0.50,
		StopLoss:      2640.00,
		TakeProfit:    2670.20,
		OpenedAt:      curTime.Unix(),
	}); err != nil {
		t.Fatalf("ReportCommand: %v", err)
	}

	if processed, err := svc.IngestEvent(ctx, acc, dto.ConnectorEventRequest{
		EventKey:   "MT5-777001:BE:1",
		EventType:  model.ConnectorEventBreakeven,
		Ticket:     "MT5-777001",
		StopLoss:   2650.20,
		OccurredAt: curTime.Add(5 * time.Minute).Unix(),
	}); err != nil || !processed {
		t.Fatalf("IngestEvent BE: processed=%v err=%v", processed, err)
	}

	partialProfit := 250.50
	partialReq := dto.ConnectorEventRequest{
		EventKey:      "MT5-777001:PARTIAL:1",
		EventType:     model.ConnectorEventPartialClose,
		Ticket:        "MT5-777001",
		PartialLot:    0.25,
		RemainingLots: 0.25,
		PartialPrice:  2660.20,
		PartialProfit: &partialProfit,
		OccurredAt:    curTime.Add(6 * time.Minute).Unix(),
	}
	if processed, err := svc.IngestEvent(ctx, acc, partialReq); err != nil || !processed {
		t.Fatalf("IngestEvent PARTIAL 1: processed=%v err=%v", processed, err)
	}
	// Retry dengan event_key sama harus di-dedup (processed=false, tidak dobel).
	if processed, err := svc.IngestEvent(ctx, acc, partialReq); err != nil || processed {
		t.Fatalf("IngestEvent PARTIAL duplicate harus diabaikan: processed=%v err=%v", processed, err)
	}

	if processed, err := svc.IngestEvent(ctx, acc, dto.ConnectorEventRequest{
		EventKey:   "MT5-777001:CLOSE:1",
		EventType:  model.ConnectorEventClosedTP,
		Ticket:     "MT5-777001",
		ExitPrice:  2670.20,
		ProfitLoss: 500.00,
		OccurredAt: curTime.Add(15 * time.Minute).Unix(),
	}); err != nil || !processed {
		t.Fatalf("IngestEvent CLOSED_TP: processed=%v err=%v", processed, err)
	}

	var pos model.Position
	if err := db.Where("ticket_number = ?", "MT5-777001").First(&pos).Error; err != nil {
		t.Fatalf("read position: %v", err)
	}
	if pos.Status != model.PositionStatusClosedTP {
		t.Fatalf("status=%q, want CLOSED_TP", pos.Status)
	}
	if pos.BreakevenMovedAt == nil || pos.PartialClosedAt == nil {
		t.Fatalf("BE/Partial timestamp hilang: %+v", pos)
	}
	if pos.PartialClosedProfit == nil || *pos.PartialClosedProfit != 250.50 {
		t.Fatalf("PartialClosedProfit=%v, want 250.50", pos.PartialClosedProfit)
	}
	if pos.ProfitLoss != 750.50 {
		t.Fatalf("total ProfitLoss=%v, want 750.50 (partial 250.50 + exit 500.00)", pos.ProfitLoss)
	}

	// 6. SyncPositions menutup posisi yang tutup saat konektor sempat offline.
	offlinePos := &model.Position{
		UserID:          user.ID,
		BrokerAccountID: acc.ID,
		Symbol:          "USTEC",
		Direction:       "SELL",
		TicketNumber:    "MT5-888002",
		LotSize:         0.20,
		InitialLotSize:  0.20,
		OpenPrice:       21000,
		StopLoss:        21050,
		InitialStopLoss: 21050,
		TakeProfit:      20900,
		Status:          model.PositionStatusOpen,
		OpenedAt:        curTime,
	}
	if err := db.Create(offlinePos).Error; err != nil {
		t.Fatalf("create offline pos: %v", err)
	}

	synced, err := svc.SyncPositions(ctx, acc, dto.ConnectorPositionsSyncRequest{
		OpenTickets: []string{},
		Closed: []dto.ConnectorClosedPositionItem{
			{Ticket: "MT5-888002", ExitPrice: 20900, ProfitLoss: 200, ClosedAt: curTime.Add(time.Hour).Unix()},
		},
	})
	if err != nil || synced != 1 {
		t.Fatalf("SyncPositions: synced=%d err=%v", synced, err)
	}
	var offlineReloaded model.Position
	if err := db.Where("ticket_number = ?", "MT5-888002").First(&offlineReloaded).Error; err != nil {
		t.Fatalf("reload offline pos: %v", err)
	}
	if offlineReloaded.Status != model.PositionStatusClosedTP || offlineReloaded.ProfitLoss != 200 {
		t.Fatalf("offline pos tidak tersinkron benar: status=%q pnl=%v", offlineReloaded.Status, offlineReloaded.ProfitLoss)
	}
}

func TestConnectorService_BootstrapAccount(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()

	testMasterKey := base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef"))
	keyring, err := cryptox.NewKeyring(1, testMasterKey, nil)
	if err != nil {
		t.Fatalf("keyring: %v", err)
	}
	credRepo := repository.NewCredentialRepository(db)
	connRepo := repository.NewConnectorRepository(db)

	user := &model.User{Base: model.Base{ID: "u-boot-1"}, Username: "boot_user_1", Email: "boot@example.com", PasswordHash: "x", Role: "user", Status: "active"}
	if err := db.Create(user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}

	ctAcc := &model.BrokerAccount{
		Base:              model.Base{ID: "acc-ct-1"},
		UserID:            user.ID,
		Label:             "FTMO cTrader",
		BrokerType:        "ctrader",
		ExternalAccountID: "42310982",
		ExecutionVia:      model.ExecutionViaCloud,
		IsActive:          true,
	}
	mt5Acc := &model.BrokerAccount{
		Base:         model.Base{ID: "acc-mt5-1"},
		UserID:       user.ID,
		Label:        "MT5 Demo",
		BrokerType:   model.BrokerTypeMT5,
		ExecutionVia: model.ExecutionViaConnector,
		IsActive:     true,
	}
	if err := db.Create(ctAcc).Error; err != nil {
		t.Fatalf("create ctAcc: %v", err)
	}
	if err := db.Create(mt5Acc).Error; err != nil {
		t.Fatalf("create mt5Acc: %v", err)
	}

	rawCreds, _ := json.Marshal(broker.Credentials{
		Platform: "ctrader",
		Login:    "42310982",
		Token:    "ct_access_123",
		Extra: map[string]string{
			"refresh_token": "ct_refresh_456",
			"live":          "false",
		},
	})
	env, err := keyring.Seal(rawCreds, []byte(ctAcc.ID))
	if err != nil {
		t.Fatalf("seal creds: %v", err)
	}
	if err := credRepo.Upsert(ctx, &model.Credential{
		BrokerAccountID: ctAcc.ID,
		UserID:          user.ID,
		UserKeyWrapped:  env.UserKeyWrapped,
		UserKeyNonce:    env.UserKeyNonce,
		Ciphertext:      env.Ciphertext,
		Nonce:           env.Nonce,
		KeyVersion:      env.KeyVersion,
	}); err != nil {
		t.Fatalf("upsert cred: %v", err)
	}

	svc := NewConnectorService(ConnectorServiceDeps{
		Repo:                connRepo,
		Credentials:         credRepo,
		Keyring:             keyring,
		CTraderClientID:     "plat_client_id",
		CTraderClientSecret: "plat_client_secret",
	})

	// 1. Sukses bootstrap cTrader + otomatis alihkan cloud -> connector_fallback_cloud
	res, err := svc.BootstrapAccount(ctx, user.ID, ctAcc.ID)
	if err != nil {
		t.Fatalf("BootstrapAccount gagal: %v", err)
	}
	if res.ConnectorToken == "" || res.CTraderAccountID != "42310982" || res.CTraderAccessToken != "ct_access_123" || res.CTraderRefreshToken != "ct_refresh_456" {
		t.Fatalf("hasil bootstrap tidak lengkap: %+v", res)
	}
	if res.CTraderClientID != "plat_client_id" || res.CTraderClientSecret != "plat_client_secret" {
		t.Fatalf("fallback platform cTrader client tidak terisi: %+v", res)
	}
	reloaded, err := connRepo.FindAccountByID(ctx, ctAcc.ID)
	if err != nil || reloaded.ExecutionVia != model.ExecutionViaConnectorFallbackCloud {
		t.Fatalf("execution_via seharusnya beralih ke %q, dapat %q (err=%v)", model.ExecutionViaConnectorFallbackCloud, reloaded.ExecutionVia, err)
	}

	// 2. User lain ditolak
	if _, err := svc.BootstrapAccount(ctx, "other-user", ctAcc.ID); !errors.Is(err, apperror.ErrNotFound) {
		t.Fatalf("seharusnya ErrNotFound untuk user lain, dapat %v", err)
	}

	// 3. Akun MT5 ditolak
	if _, err := svc.BootstrapAccount(ctx, user.ID, mt5Acc.ID); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("seharusnya ErrBadRequest untuk akun MT5, dapat %v", err)
	}

	// 4. Menandai akun sebagai Prop Firm otomatis mematikan cadangan server (connector_fallback_cloud -> connector)
	propTrue := true
	health, err := svc.UpdateExecutionMode(ctx, user.ID, ctAcc.ID, dto.UpdateExecutionModeRequest{
		IsPropFirm: &propTrue,
	})
	if err != nil {
		t.Fatalf("UpdateExecutionMode prop firm gagal: %v", err)
	}
	if !health.IsPropFirm || health.ExecutionVia != model.ExecutionViaConnector {
		t.Fatalf("akun Prop Firm seharusnya default ke %q, dapat %+v", model.ExecutionViaConnector, health)
	}

	// 5. Akun Prop Firm yang di-bootstrap dari mode cloud langsung ketat (connector, bukan fallback cloud)
	cloudVia := model.ExecutionViaCloud
	if _, err := svc.UpdateExecutionMode(ctx, user.ID, ctAcc.ID, dto.UpdateExecutionModeRequest{
		ExecutionVia: &cloudVia,
	}); err != nil {
		t.Fatalf("reset cloud gagal: %v", err)
	}
	if _, err := svc.BootstrapAccount(ctx, user.ID, ctAcc.ID); err != nil {
		t.Fatalf("BootstrapAccount prop firm gagal: %v", err)
	}
	reloadedProp, err := connRepo.FindAccountByID(ctx, ctAcc.ID)
	if err != nil || reloadedProp.ExecutionVia != model.ExecutionViaConnector {
		t.Fatalf("bootstrap akun Prop Firm seharusnya %q, dapat %q (err=%v)", model.ExecutionViaConnector, reloadedProp.ExecutionVia, err)
	}

	// 6. Heartbeat -> Bootstrap ulang (hapus sesi lama) -> Heartbeat perangkat baru tidak boleh gagal unique key
	if _, err := svc.Heartbeat(ctx, reloadedProp, "device-pc", "desktop", "1.0.0", "127.0.0.1", dto.ConnectorHeartbeatRequest{
		DeviceName: "PC-1",
	}); err != nil {
		t.Fatalf("heartbeat awal gagal: %v", err)
	}
	// Simulasikan baris soft-deleted lama yang tertinggal di DB sebelum perbaikan Unscoped
	if err := db.Where("broker_account_id = ?", ctAcc.ID).Delete(&model.ConnectorSession{}).Error; err != nil {
		t.Fatalf("simulasi soft-delete gagal: %v", err)
	}
	if _, err := svc.Heartbeat(ctx, reloadedProp, "device-hp", "android", "1.0.0", "127.0.0.1", dto.ConnectorHeartbeatRequest{
		DeviceName: "Android-1",
	}); err != nil {
		t.Fatalf("heartbeat setelah soft-delete sesi lama tidak boleh gagal: %v", err)
	}
	if _, err := svc.BootstrapAccount(ctx, user.ID, ctAcc.ID); err != nil {
		t.Fatalf("bootstrap ulang gagal: %v", err)
	}
	if _, err := svc.Heartbeat(ctx, reloadedProp, "device-hp-2", "android", "1.0.0", "127.0.0.1", dto.ConnectorHeartbeatRequest{
		DeviceName: "Android-2",
	}); err != nil {
		t.Fatalf("heartbeat setelah bootstrap ulang gagal: %v", err)
	}

	// 7. Akun cTrader BYO Open API: harus mengutamakan ctid_trader_account_id (bukan traderLogin)
	//    serta meneruskan client_id & client_secret milik user sendiri.
	byoAcc := &model.BrokerAccount{
		Base:              model.Base{ID: "acc-ct-byo"},
		UserID:            user.ID,
		Label:             "PipFarm BYO",
		BrokerType:        "ctrader",
		ExternalAccountID: "49990001",
		ExecutionVia:      model.ExecutionViaCloud,
		IsActive:          true,
	}
	if err := db.Create(byoAcc).Error; err != nil {
		t.Fatalf("create byoAcc: %v", err)
	}
	byoRawCreds, _ := json.Marshal(broker.Credentials{
		Platform: "ctrader",
		Login:    "1079647",
		Token:    "byo_access_token",
		Extra: map[string]string{
			"ctid_trader_account_id": "49990001",
			"refresh_token":          "byo_refresh_token",
			"live":                   "true",
			"client_id":              "user_byo_client_id",
			"client_secret":          "user_byo_client_secret",
		},
	})
	byoEnv, err := keyring.Seal(byoRawCreds, []byte(byoAcc.ID))
	if err != nil {
		t.Fatalf("seal byo creds: %v", err)
	}
	if err := credRepo.Upsert(ctx, &model.Credential{
		BrokerAccountID: byoAcc.ID,
		UserID:          user.ID,
		UserKeyWrapped:  byoEnv.UserKeyWrapped,
		UserKeyNonce:    byoEnv.UserKeyNonce,
		Ciphertext:      byoEnv.Ciphertext,
		Nonce:           byoEnv.Nonce,
		KeyVersion:      byoEnv.KeyVersion,
	}); err != nil {
		t.Fatalf("upsert byo cred: %v", err)
	}
	byoRes, err := svc.BootstrapAccount(ctx, user.ID, byoAcc.ID)
	if err != nil {
		t.Fatalf("BootstrapAccount BYO gagal: %v", err)
	}
	if byoRes.CTraderAccountID != "49990001" {
		t.Fatalf("CTraderAccountID BYO seharusnya 49990001 (ctid_trader_account_id), dapat %q", byoRes.CTraderAccountID)
	}
	if byoRes.CTraderClientID != "user_byo_client_id" || byoRes.CTraderClientSecret != "user_byo_client_secret" || !byoRes.CTraderLive {
		t.Fatalf("kredensial BYO tidak diteruskan dengan benar: %+v", byoRes)
	}
}

func TestConnectorService_CloseRecordsDailyOutcomeLocksMaxWinAndDeduplicates(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 11, 2, 8, 55, 0, time.UTC) // 09:08 WIB
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return cur })

	maxWin := 1
	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label:          "Eightcap-2.5K",
		Mode:           "auto",
		MaxDailyTrades: 2,
		MaxWinStop:     &maxWin,
	})
	if err != nil {
		t.Fatalf("CreateMT5Account gagal: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID gagal: %v", err)
	}
	if acc.EffectiveMaxWinStop() != 1 {
		t.Fatalf("max_win_stop seharusnya 1, dapat %d", acc.EffectiveMaxWinStop())
	}

	// Buat posisi OPEN dengan initial SL & lot agar bisa uji partial + TP + timezone broker (+2 jam).
	pos := &model.Position{
		UserID:          user.ID,
		BrokerAccountID: acc.ID,
		SourceSignalID:  "sig-1",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		TicketNumber:    "97031162",
		LotSize:         1.0,
		InitialLotSize:  1.0,
		OpenPrice:       100.0,
		StopLoss:        90.0,
		InitialStopLoss: 90.0,
		TakeProfit:      120.0,
		Status:          model.PositionStatusOpen,
		OpenedAt:        cur.Add(-time.Hour),
	}
	if err := repo.CreatePosition(ctx, pos); err != nil {
		t.Fatalf("CreatePosition gagal: %v", err)
	}
	_ = repo.IncrementAccountDailyTrade(ctx, user.ID, acc.ID, "2026-12-11")

	// 1. Simulasi double PARTIAL_CLOSE dari EA MT5 v1.22 (EvaluateLocalProtection lalu OnTradeTransaction).
	if _, err := svc.IngestEvent(ctx, acc, dto.ConnectorEventRequest{
		EventKey:      "97031162:PARTIAL1:1001",
		EventType:     model.ConnectorEventPartialClose,
		Ticket:        "97031162",
		Symbol:        "XAUUSD",
		PartialLot:    0.5,
		RemainingLots: 0.5,
		PartialPrice:  120.0,
		OccurredAt:    cur.Add(-10 * time.Minute).Unix(),
	}); err != nil {
		t.Fatalf("IngestEvent partial #1 gagal: %v", err)
	}
	partialProfit := 100.0
	if _, err := svc.IngestEvent(ctx, acc, dto.ConnectorEventRequest{
		EventKey:      "97031162:PARTIAL_DEAL:555",
		EventType:     model.ConnectorEventPartialClose,
		Ticket:        "97031162",
		Symbol:        "XAUUSD",
		PartialLot:    0.5,
		RemainingLots: 0.5,
		PartialPrice:  120.0,
		PartialProfit: &partialProfit,
		OccurredAt:    cur.Add(-10 * time.Minute).Unix(),
	}); err != nil {
		t.Fatalf("IngestEvent partial #2 gagal: %v", err)
	}

	var afterPartial model.Position
	if err := db.Where("id = ?", pos.ID).First(&afterPartial).Error; err != nil {
		t.Fatalf("baca posisi setelah partial: %v", err)
	}
	if afterPartial.PartialClosedLot != 0.5 || afterPartial.PartialRuleStepDone != 1 {
		t.Fatalf("partial close seharusnya tidak double-count: lot=%.2f step=%d", afterPartial.PartialClosedLot, afterPartial.PartialRuleStepDone)
	}
	if afterPartial.PartialClosedProfit == nil || *afterPartial.PartialClosedProfit != 100.0 {
		t.Fatalf("profit partial seharusnya 100.0, dapat %v", afterPartial.PartialClosedProfit)
	}

	// 2. Tutup sisa 0.5 lot di harga BE (100.0) dengan DEAL_TIME maju +2 jam (broker UTC+2).
	// Total profit = +100 (win), weighted OutcomeR = (0.5*(120-100) + 0.5*(100-100))/1.0/10 = +1.0R.
	brokerFutureTime := cur.Add(2 * time.Hour).Unix()
	if _, err := svc.IngestEvent(ctx, acc, dto.ConnectorEventRequest{
		EventKey:   "97031162:CLOSED_SL:999",
		EventType:  model.ConnectorEventClosedSL,
		Ticket:     "97031162",
		Symbol:     "XAUUSD",
		ExitPrice:  100.0,
		ProfitLoss: 0.01,
		OccurredAt: brokerFutureTime,
	}); err != nil {
		t.Fatalf("IngestEvent close gagal: %v", err)
	}

	// 3. SyncPositions datang menyusul untuk ticket yang sama -> tidak boleh menambah win_count lagi.
	synced, err := svc.SyncPositions(ctx, acc, dto.ConnectorPositionsSyncRequest{
		OpenTickets: []string{},
		Closed: []dto.ConnectorClosedPositionItem{{
			Ticket:     "97031162",
			Reason:     model.PositionStatusClosedSL,
			ExitPrice:  100.0,
			ProfitLoss: 0.01,
			ClosedAt:   brokerFutureTime,
		}},
	})
	if err != nil {
		t.Fatalf("SyncPositions susulan gagal: %v", err)
	}
	if synced != 0 {
		t.Fatalf("SyncPositions untuk posisi yang sudah ditutup seharusnya 0, dapat %d", synced)
	}

	var closedPos model.Position
	if err := db.Where("id = ?", pos.ID).First(&closedPos).Error; err != nil {
		t.Fatalf("baca posisi tertutup: %v", err)
	}
	if closedPos.ClosedAt == nil || closedPos.ClosedAt.After(cur.Add(time.Minute)) {
		t.Fatalf("closed_at broker +2 jam seharusnya disanitasi ke waktu server, dapat %v", closedPos.ClosedAt)
	}
	if closedPos.OutcomeR != 1.0 {
		t.Fatalf("OutcomeR berbobot partial seharusnya 1.0, dapat %.2f", closedPos.OutcomeR)
	}

	var summary model.AccountDailySummary
	if err := db.Where("broker_account_id = ? AND day = ?", acc.ID, "2026-12-11").First(&summary).Error; err != nil {
		t.Fatalf("baca account_daily_summary gagal: %v", err)
	}
	if summary.WinCount != 1 || summary.LossCount != 0 {
		t.Fatalf("ringkasan harian seharusnya win=1 loss=0, dapat win=%d loss=%d", summary.WinCount, summary.LossCount)
	}
	if summary.LockedAt == nil || summary.LockReason == "" {
		t.Fatalf("akun dengan max_win_stop=1 wajib terkunci setelah 1 win, dapat locked_at=%v reason=%q", summary.LockedAt, summary.LockReason)
	}
}

func TestConnectorService_HeartbeatIncludesOpenPositionsForRehydrate(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 11, 4, 0, 0, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return cur })

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label:          "MT5-Rehydrate",
		Mode:           "auto",
		MaxDailyTrades: 2,
	})
	if err != nil {
		t.Fatalf("CreateMT5Account gagal: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID gagal: %v", err)
	}
	acc.SetSLRules([]model.SLMoveRule{{TriggerR: 1.0, MoveSLToR: 0}, {TriggerR: 2.0, MoveSLToR: 1.0}})
	acc.SetPartialRules([]model.PartialCloseRule{{TriggerR: 1.5, Percent: 50}})
	if err := db.Save(acc).Error; err != nil {
		t.Fatalf("save account rules: %v", err)
	}

	resolved := model.ResolveAccountTradeManagement(acc, nil)
	pos := &model.Position{
		UserID:                user.ID,
		BrokerAccountID:       acc.ID,
		SourceSignalID:        "sig-rehydrate",
		Symbol:                "XAUUSD",
		Direction:             "BUY",
		TicketNumber:          "555001",
		LotSize:               0.5,
		InitialLotSize:        1.0,
		OpenPrice:             2650.0,
		StopLoss:              2650.0,
		InitialStopLoss:       2640.0,
		TakeProfit:            2680.0,
		SLRuleStepDone:        1,
		PartialRuleStepDone:   1,
		TradeMgmtHash:         resolved.Hash,
		TradeMgmtSnapshotJSON: resolved.CanonicalJSON,
		Status:                model.PositionStatusOpen,
		OpenedAt:              cur.Add(-15 * time.Minute),
	}
	if err := repo.CreatePosition(ctx, pos); err != nil {
		t.Fatalf("CreatePosition gagal: %v", err)
	}

	hb, err := svc.Heartbeat(ctx, acc, "mt5-dev-1", "mt5_ea", "1.23", "MT5", dto.ConnectorHeartbeatRequest{
		BrokerLogin:        "12345",
		OpenPositionsCount: 1,
	})
	if err != nil {
		t.Fatalf("Heartbeat gagal: %v", err)
	}
	if len(hb.OpenPositions) != 1 {
		t.Fatalf("heartbeat seharusnya memuat 1 open_position untuk rehydrate, dapat %d", len(hb.OpenPositions))
	}
	got := hb.OpenPositions[0]
	if got.Ticket != "555001" || got.InitialSL != 2640.0 || got.InitialLots != 1.0 || got.SLStepDone != 1 || got.PartialStepDone != 1 {
		t.Fatalf("snapshot rehydrate tidak sesuai: %+v", got)
	}
	if len(got.SLRules) != 2 || len(got.PartialRules) != 1 {
		t.Fatalf("rules rehydrate tidak lengkap: sl=%+v partial=%+v", got.SLRules, got.PartialRules)
	}
}

func TestConnectorService_ReportCommandRejectedUpdatesUserSignalReason(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 11, 7, 25, 42, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return cur })

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label:          "MT5-Slip",
		Mode:           "auto",
		MaxDailyTrades: 2,
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	us := &model.UserSignal{
		Base:     model.Base{ID: "us-rej-1"},
		UserID:   user.ID,
		SignalID: "sig-slip-1",
		Status:   model.SignalStatusReadyToEntry,
	}
	if err := db.Create(us).Error; err != nil {
		t.Fatalf("seed user_signal: %v", err)
	}
	cmd := &model.ConnectorCommand{
		Base:            model.Base{ID: "cmd-rej-1"},
		BrokerAccountID: acc.ID,
		UserID:          user.ID,
		SignalID:        "sig-slip-1",
		IdempotencyKey:  "exec:sig-slip-1:" + acc.ID,
		Action:          model.ConnectorActionOpen,
		Status:          model.ConnectorCmdClaimed,
		ExpiresAt:       cur.Add(time.Minute),
	}
	if _, err := repo.EnqueueCommand(ctx, cmd); err != nil {
		t.Fatalf("enqueue: %v", err)
	}

	err = svc.ReportCommand(ctx, acc, cmd.ID, dto.ConnectorCommandReportRequest{
		Status:       model.ConnectorCmdRejected,
		ErrorCode:    "SLIPPAGE_EXCEEDED",
		ErrorMessage: "Slippage lokal 2.88 melewati batas 0.75",
	})
	if err != nil {
		t.Fatalf("ReportCommand gagal: %v", err)
	}

	var updated model.UserSignal
	if err := db.Where("id = ?", us.ID).First(&updated).Error; err != nil {
		t.Fatalf("read user_signal: %v", err)
	}
	if updated.Status != model.SignalStatusRejected {
		t.Fatalf("status=%q, ingin REJECTED", updated.Status)
	}
	if updated.RejectReason != "Slippage lokal 2.88 melewati batas 0.75" {
		t.Fatalf("reject_reason=%q, ingin alasan slippage asli", updated.RejectReason)
	}
}

func TestConnectorService_SyncPositionsClosesMissingStalePosition(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 11, 7, 30, 0, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return cur })

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label:          "MT5-SyncStale",
		Mode:           "auto",
		MaxDailyTrades: 2,
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	stalePos := &model.Position{
		Base:            model.Base{ID: "pos-stale-1"},
		UserID:          user.ID,
		BrokerAccountID: acc.ID,
		TicketNumber:    "W-STALE-1",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		LotSize:         0.01,
		InitialLotSize:  0.01,
		OpenPrice:       3701.82,
		StopLoss:        3701.82,
		InitialStopLoss: 3690.00,
		TakeProfit:      3854.98,
		Status:          model.PositionStatusOpen,
		OpenedAt:        cur.Add(-2 * time.Hour),
	}
	freshPos := &model.Position{
		Base:            model.Base{ID: "pos-fresh-1"},
		UserID:          user.ID,
		BrokerAccountID: acc.ID,
		TicketNumber:    "W-FRESH-1",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		LotSize:         0.01,
		InitialLotSize:  0.01,
		OpenPrice:       3705.00,
		StopLoss:        3700.00,
		InitialStopLoss: 3700.00,
		TakeProfit:      3715.00,
		Status:          model.PositionStatusOpen,
		OpenedAt:        cur.Add(-1 * time.Minute),
	}
	if err := repo.CreatePosition(ctx, stalePos); err != nil {
		t.Fatalf("create stale: %v", err)
	}
	if err := repo.CreatePosition(ctx, freshPos); err != nil {
		t.Fatalf("create fresh: %v", err)
	}

	synced, err := svc.SyncPositions(ctx, acc, dto.ConnectorPositionsSyncRequest{
		OpenTickets: []string{},
		Closed:      []dto.ConnectorClosedPositionItem{},
	})
	if err != nil {
		t.Fatalf("SyncPositions gagal: %v", err)
	}
	if synced != 1 {
		t.Fatalf("synced=%d, ingin 1 (hanya stale >= 5 menit)", synced)
	}

	var gotStale, gotFresh model.Position
	_ = db.Where("id = ?", stalePos.ID).First(&gotStale).Error
	_ = db.Where("id = ?", freshPos.ID).First(&gotFresh).Error
	if gotStale.Status != model.PositionStatusClosedManual {
		t.Fatalf("stale status=%q, ingin CLOSED_MANUAL", gotStale.Status)
	}
	if gotFresh.Status != model.PositionStatusOpen {
		t.Fatalf("fresh status=%q, ingin tetap OPEN karena < 5 menit", gotFresh.Status)
	}
}

func TestConnectorService_MT4CreateAndPartialCloseTicketRemap(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2027, 1, 1, 10, 0, 0, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return cur })

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		BrokerType:     model.BrokerTypeMT4,
		Label:          "Exness MT4",
		Mode:           "auto",
		MaxDailyTrades: 2,
	})
	if err != nil {
		t.Fatalf("CreateMT5Account(mt4): %v", err)
	}
	if created.Account == nil || created.Account.BrokerType != model.BrokerTypeMT4 || created.Account.ConnectorType != model.ConnectorTypeMT4EA {
		t.Fatalf("akun MT4 tidak sesuai: %+v", created.Account)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	pos := &model.Position{
		Base:            model.Base{ID: "pos-mt4-1"},
		UserID:          user.ID,
		BrokerAccountID: acc.ID,
		TicketNumber:    "10001",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		LotSize:         0.20,
		InitialLotSize:  0.20,
		OpenPrice:       2650.00,
		StopLoss:        2640.00,
		InitialStopLoss: 2640.00,
		TakeProfit:      2680.00,
		Status:          model.PositionStatusOpen,
		OpenedAt:        cur,
	}
	if err := repo.CreatePosition(ctx, pos); err != nil {
		t.Fatalf("CreatePosition: %v", err)
	}

	partialProfit := 100.0
	if _, err := svc.IngestEvent(ctx, acc, dto.ConnectorEventRequest{
		EventKey:      "mt4:10001:P1",
		EventType:     model.ConnectorEventPartialClose,
		Ticket:        "10001",
		NewTicket:     "10002",
		Symbol:        "XAUUSD",
		PartialLot:    0.10,
		RemainingLots: 0.10,
		PartialPrice:  2660.00,
		PartialProfit: &partialProfit,
		OccurredAt:    cur.Add(5 * time.Minute).Unix(),
	}); err != nil {
		t.Fatalf("IngestEvent partial close: %v", err)
	}

	// Event BE berikutnya menggunakan tiket baru (10002) harus tetap menemukan posisi yang sama.
	if _, err := svc.IngestEvent(ctx, acc, dto.ConnectorEventRequest{
		EventKey:   "mt4:10002:BE1",
		EventType:  model.ConnectorEventBreakeven,
		Ticket:     "10002",
		Symbol:     "XAUUSD",
		StopLoss:   2650.00,
		OccurredAt: cur.Add(6 * time.Minute).Unix(),
	}); err != nil {
		t.Fatalf("IngestEvent breakeven on remapped ticket: %v", err)
	}

	var updated model.Position
	if err := db.Where("id = ?", pos.ID).First(&updated).Error; err != nil {
		t.Fatalf("read position: %v", err)
	}
	if updated.TicketNumber != "10002" {
		t.Fatalf("ticket=%q, ingin 10002", updated.TicketNumber)
	}
	if updated.LotSize != 0.10 || updated.StopLoss != 2650.00 || updated.BreakevenMovedAt == nil {
		t.Fatalf("state posisi setelah remap tidak sesuai: %+v", updated)
	}
}

type countingConnectorRepo struct {
	repository.ConnectorRepository
	findByHashCalls  atomic.Int32
	listPendingCalls atomic.Int32
}

func (c *countingConnectorRepo) FindAccountByTokenHash(ctx context.Context, tokenHash string) (*model.BrokerAccount, error) {
	c.findByHashCalls.Add(1)
	return c.ConnectorRepository.FindAccountByTokenHash(ctx, tokenHash)
}

func (c *countingConnectorRepo) ListPendingCommands(ctx context.Context, accountID string, now time.Time) ([]model.ConnectorCommand, error) {
	c.listPendingCalls.Add(1)
	return c.ConnectorRepository.ListPendingCommands(ctx, accountID, now)
}

type countingUserRepo struct {
	UserRepository
	findByIDCalls atomic.Int32
}

func (c *countingUserRepo) FindByID(ctx context.Context, id string) (*model.User, error) {
	c.findByIDCalls.Add(1)
	return c.UserRepository.FindByID(ctx, id)
}

func TestConnectorAuthCache_HitExpiryAndImmediateInvalidation(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	now := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return cur
	}

	verified := cur
	user := &model.User{
		Email:           "cache@example.com",
		PasswordHash:    "hash",
		Name:            "Cache Trader",
		Tier:            model.TierPlus,
		Role:            "user",
		Status:          "active",
		EmailVerifiedAt: &verified,
	}
	if err := db.Create(user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}

	baseConnRepo := repository.NewConnectorRepository(db)
	connRepo := &countingConnectorRepo{ConnectorRepository: baseConnRepo}
	userRepo := &countingUserRepo{UserRepository: repository.NewUserRepository(db)}
	svc := NewConnectorService(ConnectorServiceDeps{
		Repo:         connRepo,
		Users:        userRepo,
		Accounts:     repository.NewBrokerAccountRepository(db),
		Hub:          connector.NewHub(),
		Clock:        now,
		AuthCacheTTL: 30 * time.Second,
	})

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{Label: "Cache MT5"})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	// CreateMT5Account sudah mengisi cache tier user; majukan jam melewati TTL agar
	// pengujian Authenticate dimulai dari kondisi cache dingin.
	mu.Lock()
	cur = cur.Add(31 * time.Second)
	mu.Unlock()
	connRepo.findByHashCalls.Store(0)
	userRepo.findByIDCalls.Store(0)

	// 1. Panggilan pertama isi cache (1x token lookup + 1x user lookup).
	for i := 0; i < 5; i++ {
		acc, err := svc.Authenticate(ctx, created.ConnectorToken)
		if err != nil || acc.ID != created.AccountID {
			t.Fatalf("Authenticate #%d gagal: acc=%v err=%v", i+1, acc, err)
		}
	}
	if got := connRepo.findByHashCalls.Load(); got != 1 {
		t.Fatalf("FindAccountByTokenHash dipanggil %d kali, ingin 1 (cache hit)", got)
	}
	if got := userRepo.findByIDCalls.Load(); got != 1 {
		t.Fatalf("Users.FindByID dipanggil %d kali, ingin 1 (cache hit)", got)
	}

	// 2. Token salah tidak di-cache.
	if _, err := svc.Authenticate(ctx, "invalid-token"); !errors.Is(err, apperror.ErrUnauthorized) {
		t.Fatalf("token salah harus ErrUnauthorized, dapat %v", err)
	}

	// 3. RotateConnectorToken wajib langsung menginvalidasi token lama tanpa tunggu 30 detik.
	rotated, err := svc.RotateConnectorToken(ctx, user.ID, created.AccountID)
	if err != nil {
		t.Fatalf("RotateConnectorToken: %v", err)
	}
	if _, err := svc.Authenticate(ctx, created.ConnectorToken); !errors.Is(err, apperror.ErrUnauthorized) {
		t.Fatalf("token lama setelah rotasi harus langsung ditolak, dapat %v", err)
	}
	if acc, err := svc.Authenticate(ctx, rotated.ConnectorToken); err != nil || acc.ID != created.AccountID {
		t.Fatalf("token baru harus langsung diterima, acc=%v err=%v", acc, err)
	}

	// 4. Setelah TTL 30 detik lewat, cache kedaluwarsa dan membaca DB lagi.
	beforeExpiry := connRepo.findByHashCalls.Load()
	beforeUserExpiry := userRepo.findByIDCalls.Load()
	mu.Lock()
	cur = cur.Add(31 * time.Second)
	mu.Unlock()
	if _, err := svc.Authenticate(ctx, rotated.ConnectorToken); err != nil {
		t.Fatalf("Authenticate pasca TTL gagal: %v", err)
	}
	if connRepo.findByHashCalls.Load() != beforeExpiry+1 || userRepo.findByIDCalls.Load() != beforeUserExpiry+1 {
		t.Fatalf("setelah TTL habis seharusnya refresh DB: hash=%d->%d user=%d->%d",
			beforeExpiry, connRepo.findByHashCalls.Load(), beforeUserExpiry, userRepo.findByIDCalls.Load())
	}
}

func TestConnectorPollCommands_SinglePendingQueryBeforeWait(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)

	user, baseRepo, _ := seedMT5UserAndService(t, db, func() time.Time { return cur })
	connRepo := &countingConnectorRepo{ConnectorRepository: baseRepo}
	hub := connector.NewHub()
	svc := NewConnectorService(ConnectorServiceDeps{
		Repo:     connRepo,
		Users:    repository.NewUserRepository(db),
		Accounts: repository.NewBrokerAccountRepository(db),
		Hub:      hub,
		Clock:    func() time.Time { return cur },
	})

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{Label: "Poll MT5"})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	acc, err := baseRepo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	// Poll dengan context yang segera dibatalkan saat antrean kosong:
	// subscribe-then-check hanya boleh memanggil ListPendingCommands tepat 1x (bukan 2x).
	pollCtx, cancel := context.WithTimeout(ctx, 80*time.Millisecond)
	defer cancel()
	_, _ = svc.PollCommands(pollCtx, acc, 5)
	if got := connRepo.listPendingCalls.Load(); got != 1 {
		t.Fatalf("ListPendingCommands sebelum wait dipanggil %d kali, ingin tepat 1", got)
	}

	// Saat perintah masuk & Hub.Notify dipicu di tengah wait, poll harus langsung bangun.
	connRepo.listPendingCalls.Store(0)
	done := make(chan []dto.ConnectorCommandResponse, 1)
	go func() {
		cmds, _ := svc.PollCommands(ctx, acc, 5)
		done <- cmds
	}()

	deadline := time.Now().Add(time.Second)
	for hub.ActiveSubscribers(acc.ID) == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if _, err := baseRepo.EnqueueCommand(ctx, &model.ConnectorCommand{
		BrokerAccountID: acc.ID,
		UserID:          user.ID,
		SignalID:        "sig-wake-1",
		IdempotencyKey:  "exec:sig-wake-1:" + acc.ID,
		Action:          model.ConnectorActionOpen,
		PayloadJSON:     `{"signal_id":"sig-wake-1"}`,
		Status:          model.ConnectorCmdPending,
		ExpiresAt:       cur.Add(time.Minute),
	}); err != nil {
		t.Fatalf("EnqueueCommand: %v", err)
	}
	svc.Notify(acc.ID)

	select {
	case cmds := <-done:
		if len(cmds) != 1 || cmds[0].SignalID != "sig-wake-1" {
			t.Fatalf("poll seharusnya langsung bangun membawa 1 command, dapat %+v", cmds)
		}
	case <-time.After(time.Second):
		t.Fatal("PollCommands tidak bangun setelah Hub.Notify")
	}
}

func TestConnectorService_SyncPositionsPicksLatestDealAndAggregatesPartial(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 29, 0, 30, 0, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return cur })

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label: "MT5-MultiSlice",
		Mode:  "auto",
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	// Kasus 1: partial close sudah tercatat lewat event sebelumnya -> SyncPositions
	// menerima urutan terbaru-dulu (TP dulu, lalu partial lama) tidak boleh menimpa TP
	// maupun menggandakan profit partial.
	partialProfit := 40.0
	partialAt := cur.Add(-15 * time.Minute)
	posWithEvent := &model.Position{
		Base:                model.Base{ID: "pos-ms-1"},
		UserID:              user.ID,
		BrokerAccountID:     acc.ID,
		TicketNumber:        "T-MS-1",
		Symbol:              "XAUUSD",
		Direction:           "BUY",
		LotSize:             0.10,
		InitialLotSize:      0.20,
		PartialClosedLot:    0.10,
		PartialClosePrice:   3594.00,
		PartialClosedAt:     &partialAt,
		PartialClosedProfit: &partialProfit,
		OpenPrice:           3590.00,
		StopLoss:            3587.00,
		InitialStopLoss:     3587.00,
		TakeProfit:          3597.00,
		Status:              model.PositionStatusOpen,
		OpenedAt:            cur.Add(-30 * time.Minute),
	}

	// Kasus 2: konektor sempat offline saat partial close, jadi kedua slice datang
	// sekaligus lewat SyncPositions -> status ambil slice terbaru (CLOSED_TP) dan PnL dijumlahkan.
	posOfflinePartial := &model.Position{
		Base:            model.Base{ID: "pos-ms-2"},
		UserID:          user.ID,
		BrokerAccountID: acc.ID,
		TicketNumber:    "T-MS-2",
		Symbol:          "XAUUSD",
		Direction:       "BUY",
		LotSize:         0.20,
		InitialLotSize:  0.20,
		OpenPrice:       3590.00,
		StopLoss:        3587.00,
		InitialStopLoss: 3587.00,
		TakeProfit:      3597.00,
		Status:          model.PositionStatusOpen,
		OpenedAt:        cur.Add(-30 * time.Minute),
	}

	if err := repo.CreatePosition(ctx, posWithEvent); err != nil {
		t.Fatalf("create posWithEvent: %v", err)
	}
	if err := repo.CreatePosition(ctx, posOfflinePartial); err != nil {
		t.Fatalf("create posOfflinePartial: %v", err)
	}

	synced, err := svc.SyncPositions(ctx, acc, dto.ConnectorPositionsSyncRequest{
		OpenTickets: []string{},
		Closed: []dto.ConnectorClosedPositionItem{
			// Urutan terbaru-dulu seperti ILAConnector.mq5
			{Ticket: "T-MS-1", Reason: model.PositionStatusClosedTP, ExitPrice: 3597.00, ProfitLoss: 70.0, ClosedAt: cur.Add(-5 * time.Minute).Unix()},
			{Ticket: "T-MS-1", Reason: model.PositionStatusClosedManual, ExitPrice: 3594.00, ProfitLoss: 40.0, ClosedAt: cur.Add(-15 * time.Minute).Unix()},
			{Ticket: "T-MS-2", Reason: "", ExitPrice: 3597.00, ProfitLoss: 70.0, ClosedAt: cur.Add(-5 * time.Minute).Unix()},
			{Ticket: "T-MS-2", Reason: model.PositionStatusClosedManual, ExitPrice: 3594.00, ProfitLoss: 40.0, ClosedAt: cur.Add(-15 * time.Minute).Unix()},
		},
	})
	if err != nil || synced != 2 {
		t.Fatalf("SyncPositions: synced=%d err=%v, ingin 2", synced, err)
	}

	var got1, got2 model.Position
	_ = db.Where("id = ?", posWithEvent.ID).First(&got1).Error
	_ = db.Where("id = ?", posOfflinePartial.ID).First(&got2).Error

	if got1.Status != model.PositionStatusClosedTP || got1.ExitPrice != 3597.00 || got1.ProfitLoss != 110.0 {
		t.Fatalf("posWithEvent salah: status=%s exit=%.2f pnl=%.2f (ingin CLOSED_TP, 3597.00, 110.00)",
			got1.Status, got1.ExitPrice, got1.ProfitLoss)
	}
	if got2.Status != model.PositionStatusClosedTP || got2.ExitPrice != 3597.00 || got2.ProfitLoss != 110.0 {
		t.Fatalf("posOfflinePartial salah: status=%s exit=%.2f pnl=%.2f (ingin CLOSED_TP, 3597.00, 110.00)",
			got2.Status, got2.ExitPrice, got2.ProfitLoss)
	}
}

func TestConnectorService_HeartbeatZeroOpenSafetyNetAndAntiFalsePositive(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 29, 9, 0, 0, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return cur })

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label: "MT5-SafetyNet",
		Mode:  "auto",
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	stalePos := &model.Position{
		Base:            model.Base{ID: "pos-stale-hb"},
		UserID:          user.ID,
		BrokerAccountID: acc.ID,
		TicketNumber:    "W-STALE-1",
		Symbol:          "XAUUSD",
		Direction:       "SELL",
		LotSize:         0.10,
		OpenPrice:       3604.44,
		StopLoss:        3615.08,
		TakeProfit:      3576.93,
		Status:          model.PositionStatusOpen,
		OpenedAt:        cur.Add(-20 * time.Minute),
	}
	if err := repo.CreatePosition(ctx, stalePos); err != nil {
		t.Fatalf("create stalePos: %v", err)
	}

	// 1. Bila masih ada floating P/L (equity != balance), TIDAK boleh menutup walau open_positions_count=0.
	for i := 0; i < 6; i++ {
		cur = cur.Add(1 * time.Minute)
		if _, err := svc.Heartbeat(ctx, acc, "dev-hb", "desktop", "1.0.0", "PC", dto.ConnectorHeartbeatRequest{
			BrokerLogin:        "111",
			Balance:            10000.00,
			Equity:             9995.50,
			OpenPositionsCount: 0,
		}); err != nil {
			t.Fatalf("heartbeat floating #%d: %v", i, err)
		}
	}
	var stillOpen model.Position
	_ = db.Where("id = ?", stalePos.ID).First(&stillOpen).Error
	if stillOpen.Status != model.PositionStatusOpen {
		t.Fatalf("posisi dengan floating P/L tidak boleh ditutup paksa, dapat status=%s", stillOpen.Status)
	}

	// 2. Heartbeat flat (balance==equity, open=0) 3 kali dalam 2 menit -> belum cukup (< 4 hb / < 3 menit).
	for i := 0; i < 3; i++ {
		cur = cur.Add(40 * time.Second)
		if _, err := svc.Heartbeat(ctx, acc, "dev-hb", "desktop", "1.0.0", "PC", dto.ConnectorHeartbeatRequest{
			BrokerLogin:        "111",
			Balance:            9986.80,
			Equity:             9986.80,
			OpenPositionsCount: 0,
		}); err != nil {
			t.Fatalf("heartbeat flat #%d: %v", i, err)
		}
	}
	_ = db.Where("id = ?", stalePos.ID).First(&stillOpen).Error
	if stillOpen.Status != model.PositionStatusOpen {
		t.Fatalf("posisi belum melewati window 3 menit seharusnya masih OPEN, dapat %s", stillOpen.Status)
	}

	// 3. Heartbeat ke-4 setelah >= 3 menit -> jaring pengaman menutup sebagai CLOSED_MANUAL tanpa PnL.
	cur = cur.Add(2 * time.Minute)
	hbResp, err := svc.Heartbeat(ctx, acc, "dev-hb", "desktop", "1.0.0", "PC", dto.ConnectorHeartbeatRequest{
		BrokerLogin:        "111",
		Balance:            9986.80,
		Equity:             9986.80,
		OpenPositionsCount: 0,
	})
	if err != nil {
		t.Fatalf("heartbeat flat #4: %v", err)
	}
	if len(hbResp.OpenPositions) != 0 {
		t.Fatalf("open_positions pada balasan heartbeat seharusnya kosong, dapat %d", len(hbResp.OpenPositions))
	}
	var closed model.Position
	_ = db.Where("id = ?", stalePos.ID).First(&closed).Error
	if closed.Status != model.PositionStatusClosedManual || closed.ProfitLoss != 0 {
		t.Fatalf("posisi stale seharusnya ditutup CLOSED_MANUAL tanpa PnL, dapat status=%s pnl=%.2f", closed.Status, closed.ProfitLoss)
	}
}

func TestConnectorService_OutdatedConnectorTriggersSingleUpdateNotification(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	cur := time.Date(2026, 12, 29, 9, 30, 0, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return cur })

	dir := t.TempDir()
	manifest := `{"desktop_win":{"version":"1.4.17","notes":"Fix close sync"},"mt5_ea":{"version":"1.30","notes":"Immediate sync"}}`
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(manifest), 0o644); err != nil {
		t.Fatalf("write manifest: %v", err)
	}
	SetConnectorUpdateNotifier(svc, ConnectorUpdateNotifierDeps{
		DownloadsDir: dir,
		AppURL:       "https://app.ilatrading.com",
	})

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label: "Tumbal Testing",
		Mode:  "auto",
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	alerts, unsub := svc.SubscribeAlerts(user.ID)
	defer unsub()

	// Heartbeat versi lama ("1.0.0") -> wajib memicu tepat 1 notifikasi update.
	for i := 0; i < 3; i++ {
		if _, err := svc.Heartbeat(ctx, acc, "dev-upd", "desktop", "1.0.0", "PC", dto.ConnectorHeartbeatRequest{
			BrokerLogin: "222",
			Balance:     1000,
			Equity:      1000,
		}); err != nil {
			t.Fatalf("heartbeat #%d: %v", i, err)
		}
	}

	select {
	case ev := <-alerts:
		if !strings.Contains(ev.Title, "1.4.17") || ev.URL != "/app/akun" {
			t.Fatalf("alert update tidak sesuai: %+v", ev)
		}
	case <-time.After(time.Second):
		t.Fatal("alert update tidak terkirim untuk konektor usang")
	}

	// Tidak boleh kirim duplikat pada heartbeat berikutnya.
	select {
	case dup := <-alerts:
		t.Fatalf("notifikasi update tidak boleh duplikat, dapat: %+v", dup)
	case <-time.After(150 * time.Millisecond):
	}

	// GetHealth wajib menandai update_available=true dan latest_version="1.4.17".
	health, err := svc.GetHealth(ctx, user.ID, acc.ID)
	if err != nil {
		t.Fatalf("GetHealth: %v", err)
	}
	if !health.UpdateAvailable || health.LatestVersion != "1.4.17" {
		t.Fatalf("health update info salah: %+v", health)
	}

	// Versi -vps tidak boleh dianggap perlu update manual.
	if isConnectorVersionOutdated("1.28-vps", "1.30") {
		t.Fatal("versi -vps tidak boleh memicu pengingat update manual")
	}
	if isConnectorVersionOutdated("1.4.17", "1.4.17") {
		t.Fatal("versi terbaru tidak boleh dianggap usang")
	}
}

func TestConnectorService_HeartbeatThrottlesUnchangedDBWrites(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 29, 9, 0, 0, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return now })

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label: "MT5-Throttle",
		Mode:  "auto",
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	var stateWrites, accountWrites int
	countWrite := func(d *gorm.DB) {
		switch d.Statement.Table {
		case "broker_account_state":
			stateWrites++
		case "broker_account":
			accountWrites++
		}
	}
	if err := db.Callback().Create().After("gorm:create").Register("test:hb_create_count", countWrite); err != nil {
		t.Fatal(err)
	}
	if err := db.Callback().Update().After("gorm:update").Register("test:hb_update_count", countWrite); err != nil {
		t.Fatal(err)
	}

	req := dto.ConnectorHeartbeatRequest{
		BrokerLogin:        "551100",
		BrokerServer:       "Exness-MT5Real",
		Balance:            1000,
		Equity:             1000,
		Currency:           "USD",
		OpenPositionsCount: 0,
	}

	// Heartbeat 1 menulis state & field akun.
	if _, err := svc.Heartbeat(ctx, acc, "dev-throttle", "desktop", "1.4.17", "PC", req); err != nil {
		t.Fatalf("Heartbeat 1: %v", err)
	}
	if stateWrites != 1 || accountWrites != 1 {
		t.Fatalf("Heartbeat 1 writes = (state:%d, account:%d), ingin (1, 1)", stateWrites, accountWrites)
	}

	// Heartbeat 2 & 3 dalam 40 detik dengan saldo identik -> tidak boleh tulis ulang.
	for i := 0; i < 2; i++ {
		now = now.Add(20 * time.Second)
		if _, err := svc.Heartbeat(ctx, acc, "dev-throttle", "desktop", "1.4.17", "PC", req); err != nil {
			t.Fatalf("Heartbeat %d: %v", i+2, err)
		}
	}
	if stateWrites != 1 || accountWrites != 1 {
		t.Fatalf("Heartbeat identik dalam <60s writes = (state:%d, account:%d), ingin tetap (1, 1)", stateWrites, accountWrites)
	}

	// Equity berubah -> state wajib langsung ditulis ke DB.
	now = now.Add(10 * time.Second)
	req.Equity = 1012.50
	if _, err := svc.Heartbeat(ctx, acc, "dev-throttle", "desktop", "1.4.17", "PC", req); err != nil {
		t.Fatalf("Heartbeat equity changed: %v", err)
	}
	if stateWrites != 2 {
		t.Fatalf("stateWrites setelah perubahan equity = %d, ingin 2", stateWrites)
	}

	// Lewati 65 detik tanpa perubahan -> state tetap di-refresh periodik.
	now = now.Add(65 * time.Second)
	if _, err := svc.Heartbeat(ctx, acc, "dev-throttle", "desktop", "1.4.17", "PC", req); err != nil {
		t.Fatalf("Heartbeat periodic refresh: %v", err)
	}
	if stateWrites != 3 {
		t.Fatalf("stateWrites setelah >=60s = %d, ingin 3", stateWrites)
	}
	_ = user
}

func TestConnectorService_HeartbeatRejectsOfflineGhostTerminal(t *testing.T) {
	db := setupConnectorTestDB(t)
	ctx := context.Background()
	now := time.Date(2027, 1, 1, 14, 0, 0, 0, time.UTC)
	user, repo, svc := seedMT5UserAndService(t, db, func() time.Time { return now })

	created, err := svc.CreateMT5Account(ctx, user.ID, dto.CreateMT5AccountRequest{
		Label: "1K PLUSTRADEBASE",
		Mode:  "auto",
	})
	if err != nil {
		t.Fatalf("CreateMT5Account: %v", err)
	}
	acc, err := repo.FindAccountByID(ctx, created.AccountID)
	if err != nil {
		t.Fatalf("FindAccountByID: %v", err)
	}

	// 1. EA versi baru mengirim terminal_connected=false -> ditolak 503.
	disconnected := false
	_, err = svc.Heartbeat(ctx, acc, "dev-ghost", "mt5_ea", "1.31", "MT5-100250", dto.ConnectorHeartbeatRequest{
		BrokerLogin:       "100250",
		BrokerServer:      "PTBPlutusTradebase-Triple",
		TerminalConnected: &disconnected,
		LatencyMS:         20,
		Balance:           1000,
		Equity:            1000,
		Currency:          "USD",
	})
	if !errors.Is(err, apperror.ErrServiceUnavailable) {
		t.Fatalf("terminal_connected=false harus 503, dapat %v", err)
	}

	// 2. EA versi lama mengirim pola sentinel offline MT5 (currency="", balance=0, equity=0, latency>=9999) -> ditolak 503.
	_, err = svc.Heartbeat(ctx, acc, "dev-ghost", "mt5_ea", "1.30", "MT5-100250", dto.ConnectorHeartbeatRequest{
		BrokerLogin:  "100250",
		BrokerServer: "PTBPlutusTradebase-Triple",
		LatencyMS:    10000,
		Balance:      0,
		Equity:       0,
		Currency:     "",
	})
	if !errors.Is(err, apperror.ErrServiceUnavailable) {
		t.Fatalf("sentinel offline heartbeat harus 503, dapat %v", err)
	}

	// Pastikan akun tidak dianggap online palsu.
	health, err := svc.GetHealth(ctx, user.ID, acc.ID)
	if err != nil {
		t.Fatalf("GetHealth: %v", err)
	}
	if health.Status == "online" {
		t.Fatalf("akun tidak boleh berstatus online dari heartbeat hantu: %+v", health)
	}

	// 3. Akun saldo $0 yang benar-benar terhubung (currency valid + ping wajar) -> tetap diterima 200 OK.
	connected := true
	if _, err := svc.Heartbeat(ctx, acc, "dev-ghost", "mt5_ea", "1.31", "MT5-100250", dto.ConnectorHeartbeatRequest{
		BrokerLogin:       "100250",
		BrokerServer:      "PTBPlutusTradebase-Triple",
		TerminalConnected: &connected,
		LatencyMS:         32,
		Balance:           0,
		Equity:            0,
		Currency:          "USD",
	}); err != nil {
		t.Fatalf("akun saldo 0 terhubung valid seharusnya lolos, dapat %v", err)
	}
}
