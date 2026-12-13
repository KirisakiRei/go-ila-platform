package service

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/model"
)

type fakeEngineReader struct {
	rows []model.EngineState
}

func (f *fakeEngineReader) ListEngines(context.Context) ([]model.EngineState, error) {
	return f.rows, nil
}

type fakeDailyReader struct {
	summary *model.DailySummary
}

func (f *fakeDailyReader) FindDailySummary(context.Context, string, string) (*model.DailySummary, error) {
	if f.summary == nil {
		return &model.DailySummary{}, nil
	}
	return f.summary, nil
}

type fakeStateLister struct {
	rows []model.BrokerAccountState
}

func (f *fakeStateLister) ListByUser(context.Context, string) ([]model.BrokerAccountState, error) {
	return f.rows, nil
}

func TestSystemStatusMerangkumSemua(t *testing.T) {
	accounts := &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}}
	accounts.accounts["a1"] = &model.BrokerAccount{
		Base: model.Base{ID: "a1"}, UserID: userIDTest, BrokerType: "matchtrader", IsActive: true,
	}
	accounts.accounts["a2"] = &model.BrokerAccount{
		Base: model.Base{ID: "a2"}, UserID: userIDTest, BrokerType: "matchtrader", IsActive: true,
	}

	now := time.Now().UTC()
	svc := NewSystemService(SystemServiceDeps{
		Accounts: accounts,
		States: &fakeStateLister{rows: []model.BrokerAccountState{
			{BrokerAccountID: "a1", UserID: userIDTest, Connected: true},
			{BrokerAccountID: "a2", UserID: userIDTest, Connected: false, LastError: "token kedaluwarsa"},
		}},
		Engines: &fakeEngineReader{rows: []model.EngineState{
			{ID: "engine:ila-2.0", Strategy: "ila-2.0", Connected: true, MarketState: "OPEN", MarkedAt: &now},
		}},
		Daily: &fakeDailyReader{summary: &model.DailySummary{
			UserID: userIDTest, WinCount: 1, TotalTrades: 1, LockedAt: &now, LockReason: "sudah menang",
		}},
		Positions: &fakePositionLister{},
		MaxTrades: 2,
	})

	status, err := svc.Status(context.Background(), userIDTest)
	if err != nil {
		t.Fatalf("status: %v", err)
	}

	if status.Market.State != "OPEN" || status.Market.Label != "Pasar buka" {
		t.Errorf("status pasar = %+v", status.Market)
	}
	if len(status.Engines) != 1 || !status.Engines[0].Connected {
		t.Errorf("status engine = %+v", status.Engines)
	}
	if status.Brokers.Total != 2 || status.Brokers.Connected != 1 {
		t.Errorf("status broker = %+v", status.Brokers)
	}
	if !status.Brokers.AnyError {
		t.Error("kesalahan akun harus terlihat")
	}
	if !status.Daily.Locked || status.Daily.WinCount != 1 {
		t.Errorf("ringkasan harian = %+v", status.Daily)
	}
}

// Hari trading mengikuti Daily Cycle 18:00 NY (auto-DST).
func TestSystemStatusHariTrading18NY(t *testing.T) {
	// 6 Nov 2026 berada di EST (UTC-5): 23:30 UTC = 18:30 EST (06:30 WIB 7 Nov) -> hari trading 7 Nov.
	after := time.Date(2026, 11, 6, 23, 30, 0, 0, time.UTC)

	svc := NewSystemService(SystemServiceDeps{
		Accounts:  &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}},
		States:    &fakeStateLister{},
		Engines:   &fakeEngineReader{},
		Daily:     &fakeDailyReader{},
		Positions: &fakePositionLister{},
		Clock:     func() time.Time { return after },
	})

	status, err := svc.Status(context.Background(), userIDTest)
	if err != nil {
		t.Fatalf("status: %v", err)
	}
	if status.Daily.Day != "2026-11-07" {
		t.Fatalf("hari setelah 18:00 NY = %q, ingin 2026-11-07", status.Daily.Day)
	}

	// 18:30 UTC = 13:30 EST (01:30 WIB 7 Nov) masih hari trading 6 Nov.
	before := time.Date(2026, 11, 6, 18, 30, 0, 0, time.UTC)
	svcBefore := NewSystemService(SystemServiceDeps{
		Accounts:  &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}},
		States:    &fakeStateLister{},
		Engines:   &fakeEngineReader{},
		Daily:     &fakeDailyReader{},
		Positions: &fakePositionLister{},
		Clock:     func() time.Time { return before },
	})
	statusBefore, err := svcBefore.Status(context.Background(), userIDTest)
	if err != nil {
		t.Fatalf("status before: %v", err)
	}
	if statusBefore.Daily.Day != "2026-11-06" {
		t.Fatalf("hari sebelum 18:00 NY = %q, ingin 2026-11-06", statusBefore.Daily.Day)
	}
}

func TestSystemStatusTanpaAkun(t *testing.T) {
	svc := NewSystemService(SystemServiceDeps{
		Accounts:  &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}},
		States:    &fakeStateLister{},
		Engines:   &fakeEngineReader{},
		Daily:     &fakeDailyReader{},
		Positions: &fakePositionLister{},
	})

	status, err := svc.Status(context.Background(), userIDTest)
	if err != nil {
		t.Fatalf("status: %v", err)
	}
	if status.Brokers.Total != 0 || status.Market.State != "UNKNOWN" {
		t.Fatalf("status kosong tidak sesuai: %+v", status)
	}
}

type fakeAccountDailyReader struct {
	fakeDailyReader
	rows []model.AccountDailySummary
}

func (f *fakeAccountDailyReader) ListAccountDailySummariesByUser(context.Context, string, string) ([]model.AccountDailySummary, error) {
	return f.rows, nil
}

func TestSystemStatusDailyByAccountIndependen(t *testing.T) {
	accounts := &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{
		"a1": {Base: model.Base{ID: "a1"}, UserID: userIDTest, BrokerType: "matchtrader", IsActive: true, MaxDailyTrades: 2},
		"a2": {Base: model.Base{ID: "a2"}, UserID: userIDTest, BrokerType: "matchtrader", IsActive: true, MaxDailyTrades: 4},
	}}
	now := time.Now().UTC()
	svc := NewSystemService(SystemServiceDeps{
		Accounts: accounts,
		States:   &fakeStateLister{},
		Engines:  &fakeEngineReader{},
		Daily: &fakeAccountDailyReader{
			rows: []model.AccountDailySummary{
				{BrokerAccountID: "a1", UserID: userIDTest, TotalTrades: 2, WinCount: 1, LockedAt: &now, LockReason: "daily_win"},
				{BrokerAccountID: "a2", UserID: userIDTest, TotalTrades: 1, LossCount: 1},
			},
		},
		Positions: &fakePositionLister{},
		MaxTrades: 2,
	})

	status, err := svc.Status(context.Background(), userIDTest)
	if err != nil {
		t.Fatalf("status: %v", err)
	}
	d1 := status.DailyByAccount["a1"]
	d2 := status.DailyByAccount["a2"]
	if d1.TotalTrades != 2 || d1.MaxTrades != 2 || !d1.Locked {
		t.Fatalf("daily a1 tidak sesuai: %+v", d1)
	}
	if d2.TotalTrades != 1 || d2.MaxTrades != 4 || d2.Locked {
		t.Fatalf("daily a2 tidak sesuai: %+v", d2)
	}
	if status.Daily.TotalTrades != 3 || status.Daily.MaxTrades != 6 || status.Daily.Locked {
		t.Fatalf("daily agregat tidak sesuai: %+v", status.Daily)
	}
}
