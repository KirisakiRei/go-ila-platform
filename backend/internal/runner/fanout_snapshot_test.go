package runner_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	enginev1 "ila/backend/gen/engine/v1"
	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/runner"
	"ila/backend/internal/settings"
)

type batchCountingStore struct {
	*fakeStore
	enabledStratCalls    atomic.Int32
	configuredCalls      atomic.Int32
	timeframeCalls       atomic.Int32
	singleDailyCalls     atomic.Int32
	batchDailyCalls      atomic.Int32
	singleOpenCalls      atomic.Int32
	batchOpenCalls       atomic.Int32
	singleAccCalls       atomic.Int32
	batchAccCalls        atomic.Int32
	singleUserCalls      atomic.Int32
	singleUserSigCalls   atomic.Int32
	batchUserSigCalls    atomic.Int32
	singleOpenBySigCalls atomic.Int32
	findSignalCalls      atomic.Int32
}

func (b *batchCountingStore) EnabledAccountStrategies(ctx context.Context, symbol string) (map[string]map[string]bool, error) {
	b.enabledStratCalls.Add(1)
	return b.fakeStore.EnabledAccountStrategies(ctx, symbol)
}

func (b *batchCountingStore) ConfiguredAccounts(ctx context.Context, symbol string) (map[string]bool, error) {
	b.configuredCalls.Add(1)
	return b.fakeStore.ConfiguredAccounts(ctx, symbol)
}

func (b *batchCountingStore) TimeframeSwitches(ctx context.Context, symbol string) (map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState, error) {
	b.timeframeCalls.Add(1)
	return b.fakeStore.TimeframeSwitches(ctx, symbol)
}

func (b *batchCountingStore) GetAccountDailySummary(ctx context.Context, accountID, day string) (*model.AccountDailySummary, error) {
	b.singleDailyCalls.Add(1)
	return b.fakeStore.GetAccountDailySummary(ctx, accountID, day)
}

func (b *batchCountingStore) ListOpenPositionsByUser(ctx context.Context, userID string) ([]model.Position, error) {
	b.singleOpenCalls.Add(1)
	return b.fakeStore.ListOpenPositionsByUser(ctx, userID)
}

func (b *batchCountingStore) ListBrokerAccountsByUser(ctx context.Context, userID string) ([]model.BrokerAccount, error) {
	b.singleAccCalls.Add(1)
	return b.fakeStore.ListBrokerAccountsByUser(ctx, userID)
}

func (b *batchCountingStore) FindUserByID(ctx context.Context, id string) (*model.User, error) {
	b.singleUserCalls.Add(1)
	return b.fakeStore.FindUserByID(ctx, id)
}

func (b *batchCountingStore) FindUserSignal(ctx context.Context, userID, signalID string) (*model.UserSignal, error) {
	b.singleUserSigCalls.Add(1)
	return b.fakeStore.FindUserSignal(ctx, userID, signalID)
}

func (b *batchCountingStore) FindOpenPositionBySignal(ctx context.Context, userID, signalID string) (*model.Position, error) {
	b.singleOpenBySigCalls.Add(1)
	return b.fakeStore.FindOpenPositionBySignal(ctx, userID, signalID)
}

func (b *batchCountingStore) FindSignal(ctx context.Context, signalID string) (*model.Signal, error) {
	b.findSignalCalls.Add(1)
	return b.fakeStore.FindSignal(ctx, signalID)
}

func (b *batchCountingStore) ListUserSignalsBySignal(ctx context.Context, signalID string, userIDs []string) (map[string]*model.UserSignal, error) {
	b.batchUserSigCalls.Add(1)
	out := make(map[string]*model.UserSignal, len(userIDs))
	for _, uid := range userIDs {
		if us, err := b.fakeStore.FindUserSignal(ctx, uid, signalID); err == nil && us != nil {
			cp := *us
			out[uid] = &cp
		}
	}
	return out, nil
}

func (b *batchCountingStore) ListAccountDailySummariesByAccounts(ctx context.Context, accountIDs []string, day string) (map[string]*model.AccountDailySummary, error) {
	b.batchDailyCalls.Add(1)
	out := make(map[string]*model.AccountDailySummary, len(accountIDs))
	for _, id := range accountIDs {
		s, err := b.fakeStore.GetAccountDailySummary(ctx, id, day)
		if err != nil {
			return nil, err
		}
		if s.TotalTrades > 0 || s.WinCount > 0 || s.LossCount > 0 || s.LockedAt != nil {
			out[id] = s
		}
	}
	return out, nil
}

func (b *batchCountingStore) ListOpenPositionsByUsers(ctx context.Context, userIDs []string) (map[string][]model.Position, error) {
	b.batchOpenCalls.Add(1)
	out := make(map[string][]model.Position, len(userIDs))
	for _, uid := range userIDs {
		pos, err := b.fakeStore.ListOpenPositionsByUser(ctx, uid)
		if err != nil {
			return nil, err
		}
		if len(pos) > 0 {
			out[uid] = pos
		}
	}
	return out, nil
}

func (b *batchCountingStore) ListBrokerAccountsByUsers(ctx context.Context, userIDs []string) (map[string][]model.BrokerAccount, error) {
	b.batchAccCalls.Add(1)
	out := make(map[string][]model.BrokerAccount, len(userIDs))
	for _, uid := range userIDs {
		accs, err := b.fakeStore.ListBrokerAccountsByUser(ctx, uid)
		if err != nil {
			return nil, err
		}
		if len(accs) > 0 {
			out[uid] = accs
		}
	}
	return out, nil
}

type fakeBatchConnectorRepo struct {
	repository.ConnectorRepository
	mu            sync.Mutex
	sessions      map[string]*model.ConnectorSession
	enqueued      []*model.ConnectorCommand
	singleCalls   atomic.Int32
	batchCalls    atomic.Int32
	enqueueCalled atomic.Int32
}

func (f *fakeBatchConnectorRepo) FindSessionByAccount(_ context.Context, accountID string) (*model.ConnectorSession, error) {
	f.singleCalls.Add(1)
	f.mu.Lock()
	defer f.mu.Unlock()
	if s, ok := f.sessions[accountID]; ok {
		cp := *s
		return &cp, nil
	}
	return nil, context.DeadlineExceeded
}

func (f *fakeBatchConnectorRepo) ListSessionsByAccounts(_ context.Context, accountIDs []string) (map[string]*model.ConnectorSession, error) {
	f.batchCalls.Add(1)
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make(map[string]*model.ConnectorSession, len(accountIDs))
	for _, id := range accountIDs {
		if s, ok := f.sessions[id]; ok {
			cp := *s
			out[id] = &cp
		}
	}
	return out, nil
}

func (f *fakeBatchConnectorRepo) EnqueueCommand(_ context.Context, cmd *model.ConnectorCommand) (bool, error) {
	f.enqueueCalled.Add(1)
	f.mu.Lock()
	defer f.mu.Unlock()
	cp := *cmd
	f.enqueued = append(f.enqueued, &cp)
	return true, nil
}

type slowBrokerClient struct {
	*broker.PaperClient
	delay time.Duration
}

func (c *slowBrokerClient) Account(ctx context.Context) (broker.AccountSnapshot, error) {
	select {
	case <-time.After(c.delay):
		return c.PaperClient.Account(ctx)
	case <-ctx.Done():
		return broker.AccountSnapshot{}, ctx.Err()
	}
}

func readySignalAt(id, symbol, htf, ltf string, now time.Time) *enginev1.Signal {
	return &enginev1.Signal{
		SignalId:        id,
		Symbol:          symbol,
		FeedSource:      "FOREXCOM",
		StrategyVersion: "ila-2.0",
		Htf:             htf,
		Ltf:             ltf,
		Status:          enginev1.SignalStatus_READY_TO_ENTRY,
		Action:          enginev1.SignalAction_SIGNAL_ACTION_PUBLISH,
		Direction:       enginev1.Direction_BUY,
		EntryPrice:      3700.0,
		StopLoss:        3695.0,
		TakeProfit:      3710.0,
		RiskReward:      2.0,
		PublishedAt:     timestamppb.New(now),
		ExpiresAt:       timestamppb.New(now.Add(time.Hour)),
	}
}

func TestFanOutSnapshot_BatchQueriesConstantAt1000Accounts(t *testing.T) {
	const totalAccounts = 1000
	now := time.Date(2026, 12, 23, 14, 0, 0, 0, time.UTC)

	base := newFakeStore()
	store := &batchCountingStore{fakeStore: base}
	connRepo := &fakeBatchConnectorRepo{sessions: make(map[string]*model.ConnectorSession, totalAccounts)}

	for i := 0; i < totalAccounts; i++ {
		uid := fmt.Sprintf("u-%04d", i)
		aid := fmt.Sprintf("acc-%04d", i)
		base.users[uid] = &model.User{
			Base:   model.Base{ID: uid},
			Email:  uid + "@example.com",
			Tier:   model.TierPlus,
			Status: "active",
		}
		acc := &model.BrokerAccount{
			Base:           model.Base{ID: aid},
			UserID:         uid,
			BrokerType:     model.BrokerTypeMT5,
			ExecutionVia:   model.ExecutionViaConnector,
			Mode:           "auto",
			RiskMode:       model.RiskModePercent,
			RiskPercent:    1.0,
			MaxDailyTrades: 2,
			IsActive:       true,
		}
		base.accounts[aid] = acc
		base.subs = append(base.subs, model.Subscription{
			UserID:          uid,
			BrokerAccountID: &aid,
			Symbol:          "XAUUSD",
			FeedSource:      "FOREXCOM",
			IsActive:        true,
		})
		base.timeframes[aid+"|XAUUSD|ila-2.0|M15|M1"] = repository.TimeframeState{Watch: true, Auto: true}
		connRepo.sessions[aid] = &model.ConnectorSession{
			BrokerAccountID: aid,
			UserID:          uid,
			ClientType:      model.ConnectorTypeMT5EA,
			LastHeartbeatAt: now.Add(-5 * time.Second),
		}
	}

	var notified atomic.Int32
	notifySrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		notified.Add(1)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer notifySrv.Close()

	var singleLegalCalls, batchLegalCalls atomic.Int32
	svc := runner.NewService(store, broker.NewRegistry(), &fakePublisher{}, discardLogger(), runner.Options{
		AutoExecute:     true,
		MarketOpenCheck: false,
		Clock:           func() time.Time { return now },
		Flags: staticFlags{
			bools: map[string]bool{
				settings.KeyPairSwitch:      true,
				settings.KeyTimeframeSwitch: true,
				settings.KeyLegalGate:       true,
			},
		},
		LegalGate: func(context.Context, string) bool {
			singleLegalCalls.Add(1)
			return false
		},
		LegalGateBatch: func(_ context.Context, userIDs []string) map[string]bool {
			batchLegalCalls.Add(1)
			return make(map[string]bool, len(userIDs))
		},
		ConnectorRepo:          connRepo,
		BackendBaseURL:         notifySrv.URL,
		InternalSecret:         "test-secret",
		LocalFanOutConcurrency: 24,
		CloudFanOutConcurrency: 8,
	})

	svc.HandleSignal(context.Background(), readySignalAt("sig-1000-test", "XAUUSD", "M15", "M1", now))
	svc.WaitBackground()

	if got := connRepo.enqueueCalled.Load(); got != totalAccounts {
		t.Fatalf("EnqueueCommand = %d, ingin %d", got, totalAccounts)
	}
	if got := notified.Load(); got != totalAccounts {
		t.Fatalf("notifyConnector HTTP = %d, ingin %d", got, totalAccounts)
	}
	if store.enabledStratCalls.Load() != 1 || store.configuredCalls.Load() != 1 {
		t.Fatalf("strategy switch seharusnya di-preload 1x: enabled=%d configured=%d",
			store.enabledStratCalls.Load(), store.configuredCalls.Load())
	}
	if store.timeframeCalls.Load() != 1 {
		t.Fatalf("TimeframeSwitches seharusnya di-preload 1x (bukan %dx)", store.timeframeCalls.Load())
	}
	if store.batchDailyCalls.Load() != 1 || store.singleDailyCalls.Load() != 0 {
		t.Fatalf("daily summary seharusnya batch 1x / single 0x, dapat batch=%d single=%d",
			store.batchDailyCalls.Load(), store.singleDailyCalls.Load())
	}
	if store.batchOpenCalls.Load() != 1 || store.singleOpenCalls.Load() != 0 {
		t.Fatalf("open positions seharusnya batch 1x / single 0x, dapat batch=%d single=%d",
			store.batchOpenCalls.Load(), store.singleOpenCalls.Load())
	}
	if store.batchAccCalls.Load() != 1 || store.singleAccCalls.Load() != 0 {
		t.Fatalf("broker accounts seharusnya batch 1x / single 0x, dapat batch=%d single=%d",
			store.batchAccCalls.Load(), store.singleAccCalls.Load())
	}
	if connRepo.batchCalls.Load() != 1 || connRepo.singleCalls.Load() != 0 {
		t.Fatalf("connector session seharusnya batch 1x / single 0x, dapat batch=%d single=%d",
			connRepo.batchCalls.Load(), connRepo.singleCalls.Load())
	}
	if batchLegalCalls.Load() != 1 || singleLegalCalls.Load() != 0 {
		t.Fatalf("legal gate seharusnya batch 1x / single 0x, dapat batch=%d single=%d",
			batchLegalCalls.Load(), singleLegalCalls.Load())
	}
}

func TestFanOutPoolIsolation_SlowCloudDoesNotBlockLocalConnector(t *testing.T) {
	now := time.Date(2026, 12, 23, 14, 0, 0, 0, time.UTC)
	base := newFakeStore()
	connRepo := &fakeBatchConnectorRepo{sessions: make(map[string]*model.ConnectorSession)}

	// 8 akun Cloud lambat (250ms/akun) ditempatkan DI DEPAN daftar agar bila
	// berbagi satu pool dengan Local, akun MT5 bakal tertahan >= 250ms.
	for i := 0; i < 8; i++ {
		uid := fmt.Sprintf("u-cloud-%d", i)
		aid := fmt.Sprintf("acc-cloud-%d", i)
		base.users[uid] = &model.User{Base: model.Base{ID: uid}, Tier: model.TierPlus, Status: "active"}
		base.accounts[aid] = &model.BrokerAccount{
			Base:           model.Base{ID: aid},
			UserID:         uid,
			BrokerType:     "paper",
			ExecutionVia:   model.ExecutionViaCloud,
			Mode:           "auto",
			IsDryRun:       true,
			RiskMode:       model.RiskModePercent,
			RiskPercent:    1.0,
			MaxDailyTrades: 2,
			IsActive:       true,
		}
		base.subs = append(base.subs, model.Subscription{
			UserID: uid, BrokerAccountID: &aid, Symbol: "XAUUSD", IsActive: true,
		})
	}

	var localFinishedAt atomic.Int64
	var localRemaining atomic.Int32
	localRemaining.Store(10)

	// 10 akun MT5 Local Connector.
	for i := 0; i < 10; i++ {
		uid := fmt.Sprintf("u-mt5-%d", i)
		aid := fmt.Sprintf("acc-mt5-%d", i)
		base.users[uid] = &model.User{Base: model.Base{ID: uid}, Tier: model.TierPlus, Status: "active"}
		base.accounts[aid] = &model.BrokerAccount{
			Base:           model.Base{ID: aid},
			UserID:         uid,
			BrokerType:     model.BrokerTypeMT5,
			ExecutionVia:   model.ExecutionViaConnector,
			Mode:           "auto",
			RiskMode:       model.RiskModePercent,
			RiskPercent:    1.0,
			MaxDailyTrades: 2,
			IsActive:       true,
		}
		base.subs = append(base.subs, model.Subscription{
			UserID: uid, BrokerAccountID: &aid, Symbol: "XAUUSD", IsActive: true,
		})
		connRepo.sessions[aid] = &model.ConnectorSession{
			BrokerAccountID: aid,
			UserID:          uid,
			ClientType:      model.ConnectorTypeMT5EA,
			LastHeartbeatAt: now.Add(-5 * time.Second),
		}
	}

	trackedConnRepo := &hookedConnectorRepo{
		fakeBatchConnectorRepo: connRepo,
		onEnqueue: func() {
			if localRemaining.Add(-1) == 0 {
				localFinishedAt.Store(time.Now().UnixNano())
			}
		},
	}

	reg := broker.NewRegistry()
	reg.Register("paper", func(accountID, brokerType string) (broker.Client, error) {
		return &slowBrokerClient{
			PaperClient: broker.NewPaperClient(accountID, brokerType),
			delay:       250 * time.Millisecond,
		}, nil
	})

	svc := runner.NewService(base, reg, &fakePublisher{}, discardLogger(), runner.Options{
		AutoExecute:            true,
		MarketOpenCheck:        false,
		Clock:                  func() time.Time { return now },
		ConnectorRepo:          trackedConnRepo,
		LocalFanOutConcurrency: 16,
		CloudFanOutConcurrency: 4,
	})

	start := time.Now()
	svc.HandleSignal(context.Background(), readySignalAt("sig-isolation", "XAUUSD", "", "", now))
	totalElapsed := time.Since(start)
	localElapsed := time.Duration(localFinishedAt.Load() - start.UnixNano())

	if localFinishedAt.Load() == 0 {
		t.Fatal("tidak semua akun MT5 selesai dispatch")
	}
	// Cloud butuh >= 500ms (8 akun / 4 worker * 250ms), sedangkan MT5 harus selesai jauh lebih cepat (< 200ms).
	if localElapsed >= 200*time.Millisecond {
		t.Fatalf("akun MT5 tertahan akun Cloud lambat: local=%v total=%v", localElapsed, totalElapsed)
	}
}

type hookedConnectorRepo struct {
	*fakeBatchConnectorRepo
	onEnqueue func()
}

func (h *hookedConnectorRepo) EnqueueCommand(ctx context.Context, cmd *model.ConnectorCommand) (bool, error) {
	ok, err := h.fakeBatchConnectorRepo.EnqueueCommand(ctx, cmd)
	if h.onEnqueue != nil {
		h.onEnqueue()
	}
	return ok, err
}

func TestFanOutAsyncWatchOnly_PublishesWithoutBlocking(t *testing.T) {
	now := time.Date(2026, 12, 23, 14, 0, 0, 0, time.UTC)
	base := newFakeStore()
	base.users["u-watch"] = &model.User{Base: model.Base{ID: "u-watch"}, Tier: model.TierFree, Status: "active"}
	base.subs = append(base.subs, model.Subscription{UserID: "u-watch", Symbol: "XAUUSD", IsActive: true})

	pub := &fakePublisher{}
	svc := runner.NewService(base, broker.NewRegistry(), pub, discardLogger(), runner.Options{
		AutoExecute:     true,
		MarketOpenCheck: false,
		AsyncWatchOnly:  true,
		Clock:           func() time.Time { return now },
	})

	svc.HandleSignal(context.Background(), readySignalAt("sig-async-watch", "XAUUSD", "", "", now))
	svc.WaitBackground()

	pub.mu.Lock()
	defer pub.mu.Unlock()
	if len(pub.signals) != 1 || pub.signals[0].Status != model.SignalStatusOpportunity {
		t.Fatalf("pemantau watch-only seharusnya menerima 1 OPPORTUNITY, dapat %+v", pub.signals)
	}
}

func TestFanOutIntermediateUsesBatchQueriesWithoutNPlusOne(t *testing.T) {
	now := time.Date(2026, 12, 23, 14, 0, 0, 0, time.UTC)
	base := newFakeStore()
	store := &batchCountingStore{fakeStore: base}

	const totalUsers = 40
	for i := 0; i < totalUsers; i++ {
		uid := fmt.Sprintf("u-int-%02d", i)
		accID := fmt.Sprintf("acc-int-%02d", i)
		base.users[uid] = &model.User{
			Base:   model.Base{ID: uid},
			Name:   uid,
			Tier:   model.TierPlus,
			Status: "active",
		}
		base.accounts[accID] = &model.BrokerAccount{
			Base:       model.Base{ID: accID},
			UserID:     uid,
			BrokerType: "paper",
			Mode:       "manual",
			IsActive:   true,
			IsDryRun:   true,
		}
		base.subs = append(base.subs, model.Subscription{
			UserID:   uid,
			Symbol:   "XAUUSD",
			IsActive: true,
		})
		base.timeframes[accID+"|XAUUSD|ila-2.0|H4|M15"] = repository.TimeframeState{Watch: true}
	}
	// User 0 sudah punya posisi OPEN untuk sinyal ini -> wajib dilewati.
	base.positions["pos-0"] = &model.Position{
		Base:            model.Base{ID: "pos-0"},
		UserID:          "u-int-00",
		BrokerAccountID: "acc-int-00",
		SourceSignalID:  "status-XAUUSD-H4-M15",
		Symbol:          "XAUUSD",
		Status:          model.PositionStatusOpen,
	}
	// User 1 sudah CONSUMED -> wajib dilewati.
	base.userSignals["u-int-01|status-XAUUSD-H4-M15"] = &model.UserSignal{
		UserID:   "u-int-01",
		SignalID: "status-XAUUSD-H4-M15",
		Status:   model.SignalStatusConsumed,
	}

	pub := &fakePublisher{}
	svc := runner.NewService(store, broker.NewRegistry(), pub, discardLogger(), runner.Options{
		AutoExecute:     true,
		MarketOpenCheck: false,
		Clock:           func() time.Time { return now },
		Flags: staticFlags{
			bools: map[string]bool{
				settings.KeyPairSwitch:      true,
				settings.KeyTimeframeSwitch: true,
			},
		},
	})

	sig := &enginev1.Signal{
		SignalId:        "status-XAUUSD-H4-M15",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		Status:          enginev1.SignalStatus_WAIT_HTF_SWEEP,
		Action:          enginev1.SignalAction_SIGNAL_ACTION_PUBLISH,
		PublishedAt:     timestamppb.New(now),
		ExpiresAt:       timestamppb.New(now.Add(15 * time.Minute)),
	}
	svc.HandleSignal(context.Background(), sig)

	// Cek tidak ada satupun query N+1 per user.
	if got := store.singleUserCalls.Load(); got != 0 {
		t.Fatalf("FindUserByID dipanggil %d kali (N+1), ingin 0", got)
	}
	if got := store.singleAccCalls.Load(); got != 0 {
		t.Fatalf("ListBrokerAccountsByUser dipanggil %d kali (N+1), ingin 0", got)
	}
	if got := store.singleUserSigCalls.Load(); got != 0 {
		t.Fatalf("FindUserSignal dipanggil %d kali (N+1), ingin 0", got)
	}
	if got := store.singleOpenBySigCalls.Load(); got != 0 {
		t.Fatalf("FindOpenPositionBySignal dipanggil %d kali (N+1), ingin 0", got)
	}
	if got := store.batchAccCalls.Load(); got != 1 {
		t.Fatalf("ListBrokerAccountsByUsers batch = %d, ingin 1", got)
	}
	if got := store.batchOpenCalls.Load(); got != 1 {
		t.Fatalf("ListOpenPositionsByUsers batch = %d, ingin 1", got)
	}
	if got := store.batchUserSigCalls.Load(); got != 1 {
		t.Fatalf("ListUserSignalsBySignal batch = %d, ingin 1", got)
	}
	if got := store.enabledStratCalls.Load(); got != 1 {
		t.Fatalf("EnabledAccountStrategies = %d, ingin 1", got)
	}
	if got := store.timeframeCalls.Load(); got != 1 {
		t.Fatalf("TimeframeSwitches = %d, ingin 1", got)
	}

	// 40 user - 2 (user 0 open pos, user 1 CONSUMED) = 38 user menerima notifikasi.
	pub.mu.Lock()
	gotPub := len(pub.signals)
	pub.mu.Unlock()
	if gotPub != totalUsers-2 {
		t.Fatalf("published = %d, ingin %d", gotPub, totalUsers-2)
	}

	// Pemanggilan ulang dengan status identik tidak boleh mengirim ulang notifikasi.
	svc.HandleSignal(context.Background(), sig)
	pub.mu.Lock()
	gotPub2 := len(pub.signals)
	pub.mu.Unlock()
	if gotPub2 != totalUsers-2 {
		t.Fatalf("status identik tidak boleh memicu publish ulang: dapat %d, ingin %d", gotPub2, totalUsers-2)
	}
	if got := store.singleUserSigCalls.Load(); got != 0 {
		t.Fatalf("FindUserSignal pada ulang = %d, ingin 0", got)
	}
}
