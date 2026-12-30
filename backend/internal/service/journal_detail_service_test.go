package service_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/service"
	"ila/backend/pkg/apperror"
)

type dbSignalDetailReader struct{ db *gorm.DB }

func (r dbSignalDetailReader) FindSignal(ctx context.Context, signalID string) (*model.Signal, error) {
	var sig model.Signal
	if err := r.db.WithContext(ctx).Where("signal_id = ?", signalID).First(&sig).Error; err != nil {
		return nil, apperror.ErrNotFound
	}
	return &sig, nil
}

func TestJournalDetail_SeparatesILA2AndILA3AndEnforcesOwnership(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:journal_detail_test?mode=memory&cache=shared"), &gorm.Config{
		Logger: logger.Discard,
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.Signal{},
		&model.SignalSetupILA2{},
		&model.SignalSetupILA3{},
		&model.Position{},
		&model.UserSignal{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	sig2 := model.Signal{
		SignalID:        "sig-detail-2",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		Direction:       "SELL",
		EntryPrice:      3604.5,
		StopLoss:        3610.0,
		TakeProfit:      3593.5,
		RiskReward:      2.0,
		Status:          model.SignalStatusReadyToEntry,
		HtfSweepJSON:    `{"detected":true,"direction":"SELL","fvg":{"type":"SIBI","top":3615,"bottom":3610},"details":"SIBI H4: C2 closure aktif"}`,
		CisdJSON:        `{"detected":true,"direction":"SELL","cisd_level":3605,"extreme_sl":3610,"details":"-CISD terkonfirmasi (CISD Model 1)"}`,
		PublishedAt:     now,
		ExpiresAt:       now.Add(time.Hour),
	}
	sig3 := model.Signal{
		SignalID:        "sig-detail-3",
		Symbol:          "EURUSD",
		StrategyVersion: "ila-3.0",
		Htf:             "H1",
		Ltf:             "M5",
		Direction:       "BUY",
		EntryPrice:      1.0850,
		StopLoss:        1.0830,
		TakeProfit:      1.0890,
		RiskReward:      2.0,
		Status:          model.SignalStatusReadyToEntry,
		SetupType:       "ENTRY_1_REVERSAL",
		QuarterInfo:     "Q2 Manipulation",
		SSMTResult:      "SSMT Q1-Q2",
		HtfSweepJSON:    `{"detected":true,"direction":"BUY","details":"Swing Low H1"}`,
		CisdJSON:        `{"detected":true,"direction":"BUY","cisd_level":1.0848,"extreme_sl":1.0830,"details":"+CISD terkonfirmasi (CISD Model 2)"}`,
		PublishedAt:     now,
		ExpiresAt:       now.Add(time.Hour),
	}
	pos2 := model.Position{
		UserID:          "user-1",
		BrokerAccountID: "acc-1",
		SourceSignalID:  sig2.SignalID,
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Direction:       "SELL",
		LotSize:         0.1,
		OpenPrice:       3604.5,
		StopLoss:        3610.0,
		TakeProfit:      3593.5,
		Status:          model.PositionStatusOpen,
		OpenedAt:        now,
	}
	skipped3 := model.UserSignal{
		UserID:       "user-1",
		SignalID:     sig3.SignalID,
		Status:       "SKIPPED",
		RejectReason: "Auto-eksekusi nonaktif",
		EvalStatus:   model.EvalTP,
		EvalRLower:   2.0,
	}
	for _, rec := range []any{&sig2, &sig3, &pos2, &skipped3} {
		if err := db.Create(rec).Error; err != nil {
			t.Fatal(err)
		}
	}

	svc := service.NewTradingService(nil, nil, nil, nil).
		WithJournal(repository.NewJournalRepository(db), dbSignalDetailReader{db: db}).
		WithSignalSetups(repository.NewSignalSetupRepository(db)).
		Build()

	detailPos, err := svc.JournalPositionDetail(ctx, "user-1", pos2.ID)
	if err != nil {
		t.Fatalf("JournalPositionDetail: %v", err)
	}
	if detailPos.Signal == nil || detailPos.SetupILA2 == nil || detailPos.SetupILA3 != nil {
		t.Fatalf("expected only SetupILA2 populated: %+v", detailPos)
	}
	if detailPos.SetupILA2.HtfKeyLevelType != "IRL" || detailPos.SetupILA2.CisdModel != "MODEL_1" {
		t.Fatalf("unexpected SetupILA2: %+v", detailPos.SetupILA2)
	}

	// Ownership guard: another user cannot read user-1's position.
	if _, err := svc.JournalPositionDetail(ctx, "user-2", pos2.ID); !errors.Is(err, apperror.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for other user, got %v", err)
	}

	detailSkip, err := svc.JournalSkippedDetail(ctx, "user-1", sig3.SignalID)
	if err != nil {
		t.Fatalf("JournalSkippedDetail: %v", err)
	}
	if detailSkip.Signal == nil || detailSkip.SetupILA3 == nil || detailSkip.SetupILA2 != nil {
		t.Fatalf("expected only SetupILA3 populated: %+v", detailSkip)
	}
	if detailSkip.SetupILA3.SetupType != "ENTRY_1_REVERSAL" || detailSkip.SetupILA3.CisdModel != "MODEL_2" {
		t.Fatalf("unexpected SetupILA3: %+v", detailSkip.SetupILA3)
	}
}

type memSignalDetailUsers struct {
	service.UserRepository
	users map[string]*model.User
}

func (m memSignalDetailUsers) FindByID(_ context.Context, id string) (*model.User, error) {
	u, ok := m.users[id]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return u, nil
}

type memSignalDetailPositions struct {
	service.PositionLister
	items []model.Position
}

func (m memSignalDetailPositions) ListByUser(_ context.Context, userID string, _ int) ([]model.Position, error) {
	var out []model.Position
	for _, p := range m.items {
		if p.UserID == userID {
			out = append(out, p)
		}
	}
	return out, nil
}

type memSignalDetailLister struct {
	items []model.Signal
}

func (m memSignalDetailLister) ListForUser(_ context.Context, _ string, _ time.Time, _ int) ([]model.Signal, error) {
	return m.items, nil
}
func (m memSignalDetailLister) ListRadarForUser(context.Context, string, int) ([]model.Signal, error) {
	return nil, nil
}

func TestSignalDetail_EnforcesAccessSeparatesSetupsAndLinksPosition(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:signal_detail_test?mode=memory&cache=shared"), &gorm.Config{
		Logger: logger.Discard,
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.Signal{},
		&model.SignalSetupILA2{},
		&model.SignalSetupILA3{},
		&model.Position{},
		&model.UserSignal{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	radarRow := model.Signal{
		SignalID:        "status-FOREXCOM:XAUUSD-H4-M15",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		Status:          model.SignalStatusWaitHTFSweep,
		PublishedAt:     now.Add(-5 * time.Minute),
		ExpiresAt:       now.Add(time.Hour),
	}
	wib := time.FixedZone("WIB", 7*3600)
	nowWIB := now.In(wib)
	dayStartWIB := time.Date(nowWIB.Year(), nowWIB.Month(), nowWIB.Day(), 0, 5, 0, 0, wib).UTC()
	if dayStartWIB.After(now) {
		dayStartWIB = now.Add(-3 * time.Hour)
	}

	sig2a := model.Signal{
		SignalID:        "sig-2a",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
		Direction:       "SELL",
		EntryPrice:      3600,
		StopLoss:        3610,
		TakeProfit:      3580,
		RiskReward:      2,
		Status:          model.SignalStatusExpired,
		HtfSweepJSON:    `{"detected":true,"direction":"SELL","fvg":{"type":"SIBI","top":3615,"bottom":3610},"details":"SIBI H4: C2 closure aktif"}`,
		CisdJSON:        `{"detected":true,"direction":"SELL","cisd_level":3602,"extreme_sl":3610,"details":"-CISD terkonfirmasi (CISD Model 1)"}`,
		PublishedAt:     dayStartWIB,
		ExpiresAt:       dayStartWIB.Add(time.Hour),
	}
	sig2b := sig2a
	sig2b.SignalID = "sig-2b"
	sig2b.EntryPrice = 3620
	sig2b.StopLoss = 3630
	sig2b.TakeProfit = 3600
	sig2b.PublishedAt = dayStartWIB.Add(30 * time.Minute)
	sig2b.ExpiresAt = dayStartWIB.Add(90 * time.Minute)
	sig2c := sig2a
	sig2c.SignalID = "sig-2c"
	sig2c.EntryPrice = 3640
	sig2c.StopLoss = 3650
	sig2c.TakeProfit = 3620
	sig2c.PublishedAt = dayStartWIB.Add(60 * time.Minute)
	sig2c.ExpiresAt = dayStartWIB.Add(120 * time.Minute)

	sig3 := model.Signal{
		SignalID:        "sig-3-only",
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-3.0",
		Htf:             "H1",
		Ltf:             "M5",
		Direction:       "BUY",
		EntryPrice:      3520,
		StopLoss:        3510,
		TakeProfit:      3540,
		RiskReward:      2,
		Status:          model.SignalStatusExpired,
		SetupType:       "ENTRY_1_REVERSAL",
		HtfSweepJSON:    `{"detected":true,"direction":"BUY","details":"Swing Low H1"}`,
		CisdJSON:        `{"detected":true,"direction":"BUY","cisd_level":3519,"extreme_sl":3510,"details":"+CISD terkonfirmasi (CISD Model 2)"}`,
		PublishedAt:     now.Add(-30 * time.Minute),
		ExpiresAt:       now.Add(-15 * time.Minute),
	}

	pos2a := model.Position{
		Base:            model.Base{ID: "pos-exec-2a"},
		UserID:          "u-plus",
		BrokerAccountID: "acc-1",
		SourceSignalID:  sig2a.SignalID,
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Direction:       "SELL",
		OpenPrice:       3600,
		StopLoss:        3610,
		TakeProfit:      3580,
		Status:          model.PositionStatusClosedTP,
		ProfitLoss:      20,
		OutcomeR:        2,
		OpenedAt:        now.Add(-3 * time.Hour),
	}
	for _, rec := range []any{&radarRow, &sig2a, &sig2b, &sig2c, &sig3} {
		if err := db.Create(rec).Error; err != nil {
			t.Fatal(err)
		}
	}

	users := memSignalDetailUsers{
		users: map[string]*model.User{
			"u-plus": {Base: model.Base{ID: "u-plus"}, Role: "user", Tier: "plus"},
			"u-free": {Base: model.Base{ID: "u-free"}, Role: "user", Tier: "free"},
		},
	}
	svc := service.NewTradingService(
		users,
		memSignalDetailLister{items: []model.Signal{sig2a, sig2b, sig2c, sig3}},
		memSignalDetailPositions{items: []model.Position{pos2a}},
		nil,
	).
		WithJournal(repository.NewJournalRepository(db), dbSignalDetailReader{db: db}).
		WithSignalSetups(repository.NewSignalSetupRepository(db)).
		Build()

	// Radar row tidak boleh dibuka sebagai detail riwayat sinyal.
	if _, err := svc.SignalDetail(ctx, "u-plus", radarRow.SignalID); !errors.Is(err, apperror.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for radar row, got %v", err)
	}

	// User Plus buka sinyal ILA 2.0 yang sempat dieksekusi: dapat SetupILA2 + position_id, tanpa SetupILA3.
	res2, err := svc.SignalDetail(ctx, "u-plus", sig2a.SignalID)
	if err != nil {
		t.Fatalf("SignalDetail ILA 2.0: %v", err)
	}
	if res2.SetupILA2 == nil || res2.SetupILA3 != nil || res2.PositionID != pos2a.ID {
		t.Fatalf("unexpected ILA 2.0 detail: %+v", res2)
	}

	// User Plus buka sinyal ILA 3.0: hanya SetupILA3 yang terisi.
	res3, err := svc.SignalDetail(ctx, "u-plus", sig3.SignalID)
	if err != nil {
		t.Fatalf("SignalDetail ILA 3.0: %v", err)
	}
	if res3.SetupILA3 == nil || res3.SetupILA2 != nil {
		t.Fatalf("unexpected ILA 3.0 detail: %+v", res3)
	}

	// User Free ditolak mengakses sinyal ILA 3.0.
	if _, err := svc.SignalDetail(ctx, "u-free", sig3.SignalID); !errors.Is(err, apperror.ErrForbidden) {
		t.Fatalf("expected ErrForbidden for free user on ILA 3.0, got %v", err)
	}

	// User Free membuka sinyal ke-3 di hari & cycle yang sama: harus teredaksi (Locked=true, angka=0, tanpa SetupILA2).
	resLocked, err := svc.SignalDetail(ctx, "u-free", sig2c.SignalID)
	if err != nil {
		t.Fatalf("SignalDetail free locked: %v", err)
	}
	if !resLocked.Signal.Locked || resLocked.Signal.EntryPrice != 0 || resLocked.SetupILA2 != nil {
		t.Fatalf("expected locked redacted response for 3rd daily free signal, got %+v", resLocked)
	}
}
