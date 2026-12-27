package service

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

type fakeMultiExecUserSignalReader struct {
	status   map[string]*model.UserSignal
	executed map[string][]string
}

func (f *fakeMultiExecUserSignalReader) FindUserSignal(_ context.Context, _, signalID string) (*model.UserSignal, error) {
	if us, ok := f.status[signalID]; ok {
		return us, nil
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeMultiExecUserSignalReader) ListExecutedAccountsBySignals(_ context.Context, _ string, _ []string) (map[string][]string, error) {
	return f.executed, nil
}

type fakeMultiTimeframeRepo struct {
	repository.AccountPairTimeframeRepository
	rows []model.AccountPairTimeframe
}

func (f *fakeMultiTimeframeRepo) ListByUser(_ context.Context, _ string) ([]model.AccountPairTimeframe, error) {
	return f.rows, nil
}

type fakeMultiAccountReader struct {
	accounts []model.BrokerAccount
}

func (f *fakeMultiAccountReader) ListByUser(_ context.Context, _ string) ([]model.BrokerAccount, error) {
	return f.accounts, nil
}

func (f *fakeMultiAccountReader) FindByID(_ context.Context, id string) (*model.BrokerAccount, error) {
	for i := range f.accounts {
		if f.accounts[i].ID == id {
			return &f.accounts[i], nil
		}
	}
	return nil, apperror.ErrNotFound
}

func TestSignalsFilteredExcludesExecutedAccountAndKeepsRemainingConfirmable(t *testing.T) {
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	user := &model.User{
		Base:   model.Base{ID: "u-multi"},
		Email:  "multi@test.local",
		Tier:   "plus",
		Status: "active",
	}
	users := newFakeUserRepo()
	users.users[user.Email] = user

	sig := newSignal("sig-multi", now.Add(-1*time.Minute), now.Add(15*time.Minute))
	sig.Htf = "H4"
	sig.Ltf = "M15"

	reader := &fakeMultiExecUserSignalReader{
		status: map[string]*model.UserSignal{
			"sig-multi": {
				UserID:          user.ID,
				SignalID:        "sig-multi",
				BrokerAccountID: "acct-A",
				Status:          model.SignalStatusConsumed,
			},
		},
		executed: map[string][]string{
			"sig-multi": {"acct-A"},
		},
	}

	svc := NewTradingService(
		users,
		&fakeSignalLister{signals: []model.Signal{sig}},
		&fakePositionLister{},
		reader,
	).WithTimeframeFilter(
		&fakeMultiTimeframeRepo{
			rows: []model.AccountPairTimeframe{
				{UserID: user.ID, BrokerAccountID: "acct-A", Symbol: "XAUUSD", Strategy: "ila-2.0", Htf: "H4", Ltf: "M15", IsWatch: true},
				{UserID: user.ID, BrokerAccountID: "acct-B", Symbol: "XAUUSD", Strategy: "ila-2.0", Htf: "H4", Ltf: "M15", IsWatch: true},
			},
		},
		&fakeMultiAccountReader{
			accounts: []model.BrokerAccount{
				{Base: model.Base{ID: "acct-A"}, UserID: user.ID, IsActive: true},
				{Base: model.Base{ID: "acct-B"}, UserID: user.ID, IsActive: true},
			},
		},
	)
	svc.clock = func() time.Time { return now }

	list, err := svc.Signals(context.Background(), user.ID, 10)
	if err != nil {
		t.Fatalf("Signals: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("len(list) = %d, want 1", len(list))
	}
	got := list[0]
	if !got.CanConfirm {
		t.Fatal("CanConfirm harus tetap true selama Akun B masih tersisa")
	}
	if got.Status != model.SignalStatusReadyToEntry {
		t.Fatalf("Status = %q, want READY_TO_ENTRY agar tetap muncul di banner", got.Status)
	}
	if len(got.EligibleAccountIDs) != 1 || got.EligibleAccountIDs[0] != "acct-B" {
		t.Fatalf("EligibleAccountIDs = %v, want [acct-B]", got.EligibleAccountIDs)
	}
	if len(got.ExecutedAccountIDs) != 1 || got.ExecutedAccountIDs[0] != "acct-A" {
		t.Fatalf("ExecutedAccountIDs = %v, want [acct-A]", got.ExecutedAccountIDs)
	}

	// Jika Akun B juga sudah dieksekusi, EligibleAccountIDs kosong dan Status jadi CONSUMED.
	reader.executed["sig-multi"] = []string{"acct-A", "acct-B"}
	list2, err := svc.Signals(context.Background(), user.ID, 10)
	if err != nil {
		t.Fatalf("Signals 2: %v", err)
	}
	if list2[0].CanConfirm {
		t.Fatal("CanConfirm harus false setelah semua akun tereksekusi")
	}
	if list2[0].Status != model.SignalStatusConsumed {
		t.Fatalf("Status = %q, want CONSUMED", list2[0].Status)
	}
	if len(list2[0].EligibleAccountIDs) != 0 {
		t.Fatalf("EligibleAccountIDs = %v, want kosong", list2[0].EligibleAccountIDs)
	}
}
