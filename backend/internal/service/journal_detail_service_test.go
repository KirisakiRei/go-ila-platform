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
