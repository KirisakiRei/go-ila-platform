package runner_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
)

type protectionBroker struct {
	mu           sync.Mutex
	accountID    string
	connected    bool
	spec         broker.SymbolSpec
	live         []broker.PositionState
	closed       []broker.ClosedPosition
	modifyCalls  []broker.ModifySLTPRequest
	partialCalls []broker.PartialCloseRequest
	callOrder    []string
	modifyErr    error
	partialErr   error
}

func newProtectionBroker(accountID string) *protectionBroker {
	return &protectionBroker{
		accountID: accountID,
		connected: true,
		spec: broker.SymbolSpec{
			Symbol:       "XAUUSD",
			Digits:       2,
			PipSize:      0.01,
			ValuePerLot:  100,
			MinLot:       0.01,
			MaxLot:       50,
			LotStep:      0.01,
			ContractSize: 100,
		},
	}
}

func (b *protectionBroker) Platform() string  { return "matchtrader" }
func (b *protectionBroker) AccountID() string { return b.accountID }
func (b *protectionBroker) Connect(context.Context, broker.Credentials) error {
	b.connected = true
	return nil
}
func (b *protectionBroker) Connected() bool { return b.connected }
func (b *protectionBroker) Close() error    { b.connected = false; return nil }
func (b *protectionBroker) Account(context.Context) (broker.AccountSnapshot, error) {
	return broker.AccountSnapshot{AccountID: b.accountID, Currency: "USD", Balance: 10000, Equity: 10000}, nil
}
func (b *protectionBroker) Symbol(_ context.Context, _ string) (broker.SymbolSpec, error) {
	return b.spec, nil
}
func (b *protectionBroker) CurrentPrice(context.Context, string) (float64, error) { return 0, nil }
func (b *protectionBroker) OpenPosition(context.Context, broker.OpenRequest) (broker.OpenResult, error) {
	return broker.OpenResult{}, nil
}
func (b *protectionBroker) ListPositions(context.Context) ([]broker.PositionState, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]broker.PositionState, len(b.live))
	copy(out, b.live)
	return out, nil
}
func (b *protectionBroker) ClosedSince(context.Context, int64) ([]broker.ClosedPosition, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]broker.ClosedPosition, len(b.closed))
	copy(out, b.closed)
	return out, nil
}
func (b *protectionBroker) ModifyPositionSLTP(_ context.Context, req broker.ModifySLTPRequest) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.callOrder = append(b.callOrder, "modify")
	b.modifyCalls = append(b.modifyCalls, req)
	if b.modifyErr != nil {
		return b.modifyErr
	}
	for i := range b.live {
		if b.live[i].Ticket == req.Ticket && req.StopLoss != nil {
			b.live[i].StopLoss = *req.StopLoss
		}
	}
	return nil
}
func (b *protectionBroker) ClosePositionPartial(_ context.Context, req broker.PartialCloseRequest) (broker.PartialCloseResult, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.callOrder = append(b.callOrder, "partial")
	b.partialCalls = append(b.partialCalls, req)
	if b.partialErr != nil {
		return broker.PartialCloseResult{}, b.partialErr
	}
	for i := range b.live {
		if b.live[i].Ticket != req.Ticket {
			continue
		}
		if req.Lots <= 0 || req.Lots >= b.live[i].Lots {
			closedLots := b.live[i].Lots
			b.live = append(b.live[:i], b.live[i+1:]...)
			return broker.PartialCloseResult{ClosedLots: closedLots, FullClosed: true}, nil
		}
		b.live[i].Lots -= req.Lots
		return broker.PartialCloseResult{ClosedLots: req.Lots, FullClosed: false}, nil
	}
	return broker.PartialCloseResult{}, broker.ErrPositionNotFound
}

var _ broker.PositionManager = (*protectionBroker)(nil)

func setupProtectionService(t *testing.T, acct *model.BrokerAccount, pb *protectionBroker, now *time.Time) (*runner.Service, *fakeStore) {
	t.Helper()
	store := newFakeStore()
	store.users[acct.UserID] = &model.User{Base: model.Base{ID: acct.UserID}, Name: "Ryan", Tier: "pro", Status: "active"}
	store.accounts[acct.ID] = acct

	reg := broker.NewRegistry()
	reg.Register("matchtrader", func(_, _ string) (broker.Client, error) {
		return pb, nil
	})
	svc := runner.NewService(store, reg, &fakePublisher{}, discardLogger(), runner.Options{
		Policy: runner.DefaultDailyPolicy(),
		Clock:  func() time.Time { return *now },
	})
	svc.SetClientForTest(acct.ID, pb)
	return svc, store
}

func TestProtectionBreakEvenBuyAndSellIdempotent(t *testing.T) {
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	acct := &model.BrokerAccount{
		Base:              model.Base{ID: "acct-be"},
		UserID:            "user-1",
		BrokerType:        "matchtrader",
		Mode:              "auto",
		IsActive:          true,
		BreakevenEnabled:  true,
		BreakevenTriggerR: 1.0,
	}
	pb := newProtectionBroker(acct.ID)
	pb.live = []broker.PositionState{
		{Ticket: "T-BUY", Symbol: "XAUUSD", Side: "BUY", Lots: 0.20, OpenPrice: 3000, CurrentPrice: 3005, StopLoss: 2990, TakeProfit: 3030},
		{Ticket: "T-SELL", Symbol: "XAUUSD", Side: "SELL", Lots: 0.20, OpenPrice: 3000, CurrentPrice: 2989, StopLoss: 3010, TakeProfit: 2970},
	}

	svc, store := setupProtectionService(t, acct, pb, &now)
	store.positions["p-buy"] = &model.Position{
		Base: model.Base{ID: "p-buy"}, UserID: acct.UserID, BrokerAccountID: acct.ID,
		Symbol: "XAUUSD", Direction: "BUY", TicketNumber: "T-BUY",
		LotSize: 0.20, InitialLotSize: 0.20, OpenPrice: 3000, StopLoss: 2990, InitialStopLoss: 2990, TakeProfit: 3030,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Minute),
	}
	store.positions["p-sell"] = &model.Position{
		Base: model.Base{ID: "p-sell"}, UserID: acct.UserID, BrokerAccountID: acct.ID,
		Symbol: "XAUUSD", Direction: "SELL", TicketNumber: "T-SELL",
		LotSize: 0.20, InitialLotSize: 0.20, OpenPrice: 3000, StopLoss: 3010, InitialStopLoss: 3010, TakeProfit: 2970,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Minute),
	}

	// Tick 1: BUY baru 0.5R (belum trigger), SELL sudah 1.1R (trigger BE exact 3000).
	svc.MonitorPositions(context.Background())

	if len(pb.modifyCalls) != 1 || pb.modifyCalls[0].Ticket != "T-SELL" {
		t.Fatalf("modifyCalls = %+v, ingin hanya T-SELL", pb.modifyCalls)
	}
	if pb.modifyCalls[0].StopLoss == nil || *pb.modifyCalls[0].StopLoss != 3000 {
		t.Fatalf("SL BE T-SELL = %v, ingin tepat 3000", pb.modifyCalls[0].StopLoss)
	}
	if store.positions["p-sell"].BreakevenMovedAt == nil || store.positions["p-sell"].StopLoss != 3000 {
		t.Fatalf("p-sell di DB belum tercatat BE: %+v", store.positions["p-sell"])
	}
	if store.positions["p-buy"].BreakevenMovedAt != nil {
		t.Fatalf("p-buy belum mencapai 1R, seharusnya belum BE")
	}
	if svc.NextMonitorInterval() != runner.FastMonitorInterval {
		t.Fatalf("NextMonitorInterval = %v, ingin FastMonitorInterval karena p-buy masih pending", svc.NextMonitorInterval())
	}

	// Tick 2: harga BUY naik ke 3010 (tepat 1.0R); SELL tidak boleh dipanggil ulang.
	pb.live[0].CurrentPrice = 3010
	svc.MonitorPositions(context.Background())

	if len(pb.modifyCalls) != 2 || pb.modifyCalls[1].Ticket != "T-BUY" || *pb.modifyCalls[1].StopLoss != 3000 {
		t.Fatalf("modifyCalls tick 2 = %+v, ingin tambah T-BUY SL 3000", pb.modifyCalls)
	}
	if store.positions["p-buy"].BreakevenMovedAt == nil {
		t.Fatalf("p-buy seharusnya sudah tercatat BE")
	}
	if svc.NextMonitorInterval() != runner.MonitorInterval {
		t.Fatalf("NextMonitorInterval = %v, ingin MonitorInterval setelah semua proteksi selesai", svc.NextMonitorInterval())
	}

	// Tick 3: idempotent — tidak ada call tambahan.
	svc.MonitorPositions(context.Background())
	if len(pb.modifyCalls) != 2 {
		t.Fatalf("modifyCalls tick 3 = %d, tidak boleh dipanggil ulang", len(pb.modifyCalls))
	}
}

func TestProtectionOrderBEBeforePartialAndIdempotencyKey(t *testing.T) {
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	acct := &model.BrokerAccount{
		Base:                 model.Base{ID: "acct-both"},
		UserID:               "user-1",
		BrokerType:           "matchtrader",
		Mode:                 "auto",
		IsActive:             true,
		BreakevenEnabled:     true,
		BreakevenTriggerR:    1.0,
		PartialCloseEnabled:  true,
		PartialClosePercent:  50,
		PartialCloseTriggerR: 1.0,
	}
	pb := newProtectionBroker(acct.ID)
	pb.live = []broker.PositionState{
		{Ticket: "T-1", Symbol: "XAUUSD", Side: "BUY", Lots: 0.40, OpenPrice: 3000, CurrentPrice: 3012, StopLoss: 2990, TakeProfit: 3030},
	}

	svc, store := setupProtectionService(t, acct, pb, &now)
	store.positions["p-1"] = &model.Position{
		Base: model.Base{ID: "p-1"}, UserID: acct.UserID, BrokerAccountID: acct.ID,
		Symbol: "XAUUSD", Direction: "BUY", TicketNumber: "T-1",
		LotSize: 0.40, InitialLotSize: 0.40, OpenPrice: 3000, StopLoss: 2990, InitialStopLoss: 2990, TakeProfit: 3030,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Minute),
	}

	svc.MonitorPositions(context.Background())

	if len(pb.callOrder) != 2 || pb.callOrder[0] != "modify" || pb.callOrder[1] != "partial" {
		t.Fatalf("urutan panggilan = %v, ingin [modify partial]", pb.callOrder)
	}
	if len(pb.partialCalls) != 1 || pb.partialCalls[0].Lots != 0.20 {
		t.Fatalf("partialCalls = %+v, ingin 0.20 lot", pb.partialCalls)
	}
	if pb.partialCalls[0].IdempotencyKey == "" {
		t.Fatal("IdempotencyKey tidak boleh kosong")
	}

	p := store.positions["p-1"]
	if p.BreakevenMovedAt == nil || p.PartialClosedAt == nil {
		t.Fatalf("status proteksi belum tersimpan lengkap: %+v", p)
	}
	if p.PartialClosedLot != 0.20 || p.LotSize != 0.20 {
		t.Fatalf("lot setelah partial 50%% = (closed=%v, rem=%v), ingin (0.20, 0.20)", p.PartialClosedLot, p.LotSize)
	}
	if p.PartialClosePrice != 3012 {
		t.Fatalf("PartialClosePrice = %v, ingin 3012", p.PartialClosePrice)
	}
}

func TestProtectionPartial100PercentAndTinyLotSkip(t *testing.T) {
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)

	// Kasus 1: Partial 100% mengirim Lots=0 (full close).
	acctFull := &model.BrokerAccount{
		Base:                 model.Base{ID: "acct-100"},
		UserID:               "user-1",
		BrokerType:           "matchtrader",
		Mode:                 "auto",
		IsActive:             true,
		PartialCloseEnabled:  true,
		PartialClosePercent:  100,
		PartialCloseTriggerR: 0.5,
	}
	pbFull := newProtectionBroker(acctFull.ID)
	pbFull.live = []broker.PositionState{
		{Ticket: "T-FULL", Symbol: "XAUUSD", Side: "BUY", Lots: 0.10, OpenPrice: 3000, CurrentPrice: 3006, StopLoss: 2990, TakeProfit: 3030},
	}
	svcFull, storeFull := setupProtectionService(t, acctFull, pbFull, &now)
	storeFull.positions["p-full"] = &model.Position{
		Base: model.Base{ID: "p-full"}, UserID: acctFull.UserID, BrokerAccountID: acctFull.ID,
		Symbol: "XAUUSD", Direction: "BUY", TicketNumber: "T-FULL",
		LotSize: 0.10, InitialLotSize: 0.10, OpenPrice: 3000, StopLoss: 2990, InitialStopLoss: 2990,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Minute),
	}
	svcFull.MonitorPositions(context.Background())

	if len(pbFull.partialCalls) != 1 || pbFull.partialCalls[0].Lots != 0 {
		t.Fatalf("partial 100%% harus kirim Lots=0, dapat %+v", pbFull.partialCalls)
	}
	if storeFull.positions["p-full"].PartialClosedAt == nil {
		t.Fatal("p-full seharusnya ditandai PartialClosedAt")
	}

	// Kasus 2: Lot 0.01 dengan partial 50% (< MinLot 0.01) dilewati tanpa spam broker.
	acctTiny := &model.BrokerAccount{
		Base:                 model.Base{ID: "acct-tiny"},
		UserID:               "user-1",
		BrokerType:           "matchtrader",
		Mode:                 "auto",
		IsActive:             true,
		PartialCloseEnabled:  true,
		PartialClosePercent:  50,
		PartialCloseTriggerR: 1.0,
	}
	pbTiny := newProtectionBroker(acctTiny.ID)
	pbTiny.live = []broker.PositionState{
		{Ticket: "T-TINY", Symbol: "XAUUSD", Side: "BUY", Lots: 0.01, OpenPrice: 3000, CurrentPrice: 3015, StopLoss: 2990, TakeProfit: 3030},
	}
	svcTiny, storeTiny := setupProtectionService(t, acctTiny, pbTiny, &now)
	storeTiny.positions["p-tiny"] = &model.Position{
		Base: model.Base{ID: "p-tiny"}, UserID: acctTiny.UserID, BrokerAccountID: acctTiny.ID,
		Symbol: "XAUUSD", Direction: "BUY", TicketNumber: "T-TINY",
		LotSize: 0.01, InitialLotSize: 0.01, OpenPrice: 3000, StopLoss: 2990, InitialStopLoss: 2990,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Minute),
	}
	svcTiny.MonitorPositions(context.Background())

	if len(pbTiny.partialCalls) != 0 {
		t.Fatalf("lot 0.01 dengan partial 50%% tidak boleh memanggil broker, dapat %+v", pbTiny.partialCalls)
	}
	if storeTiny.positions["p-tiny"].PartialClosedAt == nil {
		t.Fatal("tiny lot harus menandai PartialClosedAt agar tidak mengulang setiap tick")
	}
}

func TestProtectionFailureCooldownDoesNotFreezeAccount(t *testing.T) {
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	acct := &model.BrokerAccount{
		Base:              model.Base{ID: "acct-err"},
		UserID:            "user-1",
		BrokerType:        "matchtrader",
		Mode:              "auto",
		IsActive:          true,
		BreakevenEnabled:  true,
		BreakevenTriggerR: 1.0,
	}
	pb := newProtectionBroker(acct.ID)
	pb.modifyErr = errors.New("broker: stop level terlalu dekat")
	pb.live = []broker.PositionState{
		{Ticket: "T-ERR", Symbol: "XAUUSD", Side: "BUY", Lots: 0.20, OpenPrice: 3000, CurrentPrice: 3010, StopLoss: 2990},
	}

	svc, store := setupProtectionService(t, acct, pb, &now)
	store.positions["p-err"] = &model.Position{
		Base: model.Base{ID: "p-err"}, UserID: acct.UserID, BrokerAccountID: acct.ID,
		Symbol: "XAUUSD", Direction: "BUY", TicketNumber: "T-ERR",
		LotSize: 0.20, InitialLotSize: 0.20, OpenPrice: 3000, StopLoss: 2990, InitialStopLoss: 2990,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Minute),
	}

	// Tick 1: gagal, masuk cooldown, akun tetap tidak dibekukan.
	svc.MonitorPositions(context.Background())
	if len(pb.modifyCalls) != 1 {
		t.Fatalf("tick 1 modifyCalls = %d, ingin 1", len(pb.modifyCalls))
	}
	if store.accounts[acct.ID].IsFrozen {
		t.Fatal("kegagalan modify SL tidak boleh membekukan akun")
	}
	if store.positions["p-err"].BreakevenMovedAt != nil {
		t.Fatal("BreakevenMovedAt tidak boleh diset bila broker menolak")
	}

	// Tick 2 (+10s): masih cooldown -> tidak memanggil broker.
	now = now.Add(10 * time.Second)
	svc.MonitorPositions(context.Background())
	if len(pb.modifyCalls) != 1 {
		t.Fatalf("tick 2 dalam cooldown seharusnya tidak panggil broker, dapat %d", len(pb.modifyCalls))
	}

	// Tick 3 (+70s): cooldown lewat dan broker berhasil.
	now = now.Add(65 * time.Second)
	pb.modifyErr = nil
	svc.MonitorPositions(context.Background())
	if len(pb.modifyCalls) != 2 {
		t.Fatalf("tick 3 setelah cooldown seharusnya retry, dapat %d", len(pb.modifyCalls))
	}
	if store.positions["p-err"].BreakevenMovedAt == nil {
		t.Fatal("BreakevenMovedAt harus tersimpan setelah retry sukses")
	}
}

func TestSyncPositionAggregatesMultiSlicePartialCloseAndUsesInitialRisk(t *testing.T) {
	now := time.Date(2026, 12, 2, 11, 0, 0, 0, time.UTC)
	acct := &model.BrokerAccount{
		Base:                 model.Base{ID: "acct-agg"},
		UserID:               "user-1",
		BrokerType:           "matchtrader",
		Mode:                 "auto",
		IsActive:             true,
		BreakevenEnabled:     true,
		BreakevenTriggerR:    1.0,
		PartialCloseEnabled:  true,
		PartialClosePercent:  50,
		PartialCloseTriggerR: 1.0,
	}
	pb := newProtectionBroker(acct.ID)
	// Posisi sudah tidak ada di live; broker melaporkan 2 slice untuk Ticket sama:
	// - Slice 1 (partial 50% di +1R): profit +$100
	// - Slice 2 (sisa 50% kena SL di BE): profit $0
	pb.live = nil
	pb.closed = []broker.ClosedPosition{
		{Ticket: "T-AGG", ExitPrice: 3010, Profit: 100.0, Reason: broker.CloseReasonManual, ClosedAt: now.Add(-10 * time.Minute).Unix()},
		{Ticket: "T-AGG", ExitPrice: 3000, Profit: 0.0, Reason: broker.CloseReasonSL, ClosedAt: now.Add(-1 * time.Minute).Unix()},
	}

	svc, store := setupProtectionService(t, acct, pb, &now)
	beTime := now.Add(-10 * time.Minute)
	// Risiko awal: 0.20 lot * 10 (3000-2990) * 100 (XAUUSD) = $200.
	// SL saat ini sudah dipindah ke 3000 (BE) dan LotSize sisa 0.10.
	store.positions["p-agg"] = &model.Position{
		Base: model.Base{ID: "p-agg"}, UserID: acct.UserID, BrokerAccountID: acct.ID,
		Symbol: "XAUUSD", Direction: "BUY", TicketNumber: "T-AGG",
		LotSize: 0.10, InitialLotSize: 0.20,
		OpenPrice: 3000, StopLoss: 3000, InitialStopLoss: 2990, TakeProfit: 3030,
		BreakevenMovedAt: &beTime, PartialClosedAt: &beTime, PartialClosedLot: 0.10,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-20 * time.Minute),
	}

	svc.MonitorPositions(context.Background())

	closedPos := store.positions["p-agg"]
	if closedPos.Status != model.PositionStatusClosedSL {
		t.Fatalf("Status = %q, ingin CLOSED_SL dari slice terakhir", closedPos.Status)
	}
	if closedPos.ProfitLoss != 100.0 {
		t.Fatalf("ProfitLoss = %v, ingin 100.0 (gabungan semua slice)", closedPos.ProfitLoss)
	}
	// +$100 / $200 risiko awal = +0.50R.
	if closedPos.OutcomeR != 0.5 {
		t.Fatalf("OutcomeR = %v, ingin 0.50R (berbasis InitialStopLoss & InitialLotSize)", closedPos.OutcomeR)
	}
	if closedPos.PartialClosedProfit == nil || *closedPos.PartialClosedProfit != 100.0 {
		t.Fatalf("PartialClosedProfit = %v, ingin 100.0", closedPos.PartialClosedProfit)
	}
	if closedPos.PartialClosePrice != 3010 {
		t.Fatalf("PartialClosePrice = %v, ingin 3010", closedPos.PartialClosePrice)
	}
}

func TestProtectionBackfillsInitialRiskForLegacyOpenPosition(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	acct := &model.BrokerAccount{
		Base:              model.Base{ID: "acct-legacy"},
		UserID:            "user-1",
		BrokerType:        "matchtrader",
		Mode:              "auto",
		IsActive:          true,
		BreakevenEnabled:  true,
		BreakevenTriggerR: 1.0,
	}
	pb := newProtectionBroker(acct.ID)
	pb.live = []broker.PositionState{
		{Ticket: "T-OLD", Symbol: "XAUUSD", Side: "BUY", Lots: 0.20, OpenPrice: 3000, CurrentPrice: 3011, StopLoss: 2990},
	}

	svc, store := setupProtectionService(t, acct, pb, &now)
	// Posisi lama dari sebelum deploy: InitialStopLoss=0 dan InitialLotSize=0.
	store.positions["p-old"] = &model.Position{
		Base: model.Base{ID: "p-old"}, UserID: acct.UserID, BrokerAccountID: acct.ID,
		Symbol: "XAUUSD", Direction: "BUY", TicketNumber: "T-OLD",
		LotSize: 0.20, OpenPrice: 3000, StopLoss: 2990, TakeProfit: 3030,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Hour),
	}

	svc.MonitorPositions(context.Background())

	p := store.positions["p-old"]
	if p.StopLoss != 3000 || p.InitialStopLoss != 2990 || p.InitialLotSize != 0.20 {
		t.Fatalf("snapshot awal gagal di-backfill: SL=%v InitSL=%v InitLot=%v",
			p.StopLoss, p.InitialStopLoss, p.InitialLotSize)
	}
}

func TestProtectionBEUsesSignalEntryRefAndLocksBrokerFillWithGuard(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	acct := &model.BrokerAccount{
		Base:              model.Base{ID: "acct-sigref"},
		UserID:            "user-1",
		BrokerType:        "matchtrader",
		Mode:              "auto",
		IsActive:          true,
		BreakevenEnabled:  true,
		BreakevenTriggerR: 1.0,
	}
	pb := newProtectionBroker(acct.ID)
	// Setup SELL CISD: SignalEntry=100, InitialSL=110 (risk=10 -> 1R struktur = 90).
	// User fill telat di 92. Saat harga 89 (sudah <= 90 = 1R struktur, dan di sisi profit fill 92):
	// BE wajib trigger walau dari fill 92 baru +0.3R, dan SL wajib terkunci di fill aktual 92 (bukan 100).
	pb.live = []broker.PositionState{
		{Ticket: "T-SIG", Symbol: "XAUUSD", Side: "SELL", Lots: 0.20, OpenPrice: 92, CurrentPrice: 89, StopLoss: 110, TakeProfit: 80},
	}

	svc, store := setupProtectionService(t, acct, pb, &now)
	store.positions["p-sig"] = &model.Position{
		Base: model.Base{ID: "p-sig"}, UserID: acct.UserID, BrokerAccountID: acct.ID,
		Symbol: "XAUUSD", Direction: "SELL", TicketNumber: "T-SIG",
		LotSize: 0.20, InitialLotSize: 0.20,
		OpenPrice: 92, SignalEntryPrice: 100,
		StopLoss: 110, InitialStopLoss: 110, TakeProfit: 80,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Minute),
	}

	svc.MonitorPositions(context.Background())

	p := store.positions["p-sig"]
	if p.StopLoss != 92 {
		t.Fatalf("BE wajib mengunci fill aktual broker 92, dapat SL=%v", p.StopLoss)
	}
	if p.BreakevenMovedAt == nil {
		t.Fatal("BreakevenMovedAt seharusnya terisi saat 1R struktur tercapai")
	}

	// Kasus guard: jika fill sangat telat (fill=88) sehingga harga 89 sudah tembus 1R struktur (90)
	// namun belum di sisi profit fill 88 (89 > 88 untuk SELL), SL tidak boleh digeser melewati market!
	pb2 := newProtectionBroker(acct.ID)
	pb2.live = []broker.PositionState{
		{Ticket: "T-LATE", Symbol: "XAUUSD", Side: "SELL", Lots: 0.20, OpenPrice: 88, CurrentPrice: 89, StopLoss: 110, TakeProfit: 80},
	}
	svc2, store2 := setupProtectionService(t, acct, pb2, &now)
	store2.positions["p-late"] = &model.Position{
		Base: model.Base{ID: "p-late"}, UserID: acct.UserID, BrokerAccountID: acct.ID,
		Symbol: "XAUUSD", Direction: "SELL", TicketNumber: "T-LATE",
		LotSize: 0.20, InitialLotSize: 0.20,
		OpenPrice: 88, SignalEntryPrice: 100,
		StopLoss: 110, InitialStopLoss: 110, TakeProfit: 80,
		Status: model.PositionStatusOpen, OpenedAt: now.Add(-time.Minute),
	}
	svc2.MonitorPositions(context.Background())
	if store2.positions["p-late"].StopLoss != 110 {
		t.Fatalf("guard fill telat gagal: SL tidak boleh digeser saat harga belum di sisi profit fill, dapat %v", store2.positions["p-late"].StopLoss)
	}
}
