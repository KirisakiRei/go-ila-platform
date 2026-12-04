package service

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/connector"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

func setupConnectorTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file::memory:?cache=shared"), &gorm.Config{
		Logger: logger.Discard,
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := db.DB()
	if err == nil {
		sqlDB.SetMaxOpenConns(1)
	}
	if err := db.AutoMigrate(
		&model.User{},
		&model.BrokerAccount{},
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
		Tier:            model.TierPlus,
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
