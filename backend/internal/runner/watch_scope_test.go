package runner

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/settings"
)

type watchScopeFlags struct {
	timeframeSwitch bool
}

func (f watchScopeFlags) Bool(_ context.Context, key string, fallback bool) bool {
	if key == settings.KeyTimeframeSwitch {
		return f.timeframeSwitch
	}
	return fallback
}

func (f watchScopeFlags) Int(_ context.Context, _ string, fallback int) int {
	return fallback
}

type watchScopeStore struct {
	Store
	user       *model.User
	accounts   []model.BrokerAccount
	strategies map[string]map[string]bool
	timeframes map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState
}

func (s *watchScopeStore) FindUserByID(_ context.Context, _ string) (*model.User, error) {
	return s.user, nil
}

func (s *watchScopeStore) ListBrokerAccountsByUser(_ context.Context, _ string) ([]model.BrokerAccount, error) {
	return s.accounts, nil
}

func (s *watchScopeStore) EnabledAccountStrategies(_ context.Context, _ string) (map[string]map[string]bool, error) {
	return s.strategies, nil
}

func (s *watchScopeStore) TimeframeSwitches(_ context.Context, _ string) (map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState, error) {
	return s.timeframes, nil
}

func (s *watchScopeStore) ConfiguredAccounts(_ context.Context, _ string) (map[string]bool, error) {
	return map[string]bool{}, nil
}

func TestUserWantsSignal_DefaultOffDanTransisiTanpaBrokerKeBroker(t *testing.T) {
	ctx := context.Background()
	userID := "11111111-2222-3333-4444-555555555555"
	scopeID := model.UserWatchScopeID(userID)

	st := &watchScopeStore{
		user:       &model.User{Base: model.Base{ID: userID}, Tier: model.TierPlus},
		timeframes: map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState{},
	}
	svc := &Service{
		store:  st,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		opts: Options{
			Clock: time.Now,
			Flags: watchScopeFlags{timeframeSwitch: true},
		},
	}
	sig := &model.Signal{
		Symbol:          "EURUSD",
		StrategyVersion: "ila-2.0",
		Htf:             "H4",
		Ltf:             "M15",
	}

	// 1. User 0 broker, EURUSD baru ditambah (belum nyalakan Pantau) -> default OFF.
	if svc.userWantsSignal(ctx, userID, sig) {
		t.Fatal("pair baru tanpa setelan pantau harus default OFF untuk user 0 broker")
	}

	// 2. User 0 broker menyalakan Pantau pada scope virtual -> aktif.
	st.timeframes[scopeID] = map[string]map[repository.TimeframeKey]repository.TimeframeState{
		"ila-2.0": {
			{Htf: "H4", Ltf: "M15"}: {Watch: true, Auto: false},
		},
	}
	if !svc.userWantsSignal(ctx, userID, sig) {
		t.Fatal("user 0 broker yang menyalakan Pantau seharusnya menerima sinyal")
	}

	// 3. Begitu user menambahkan 1 akun broker nyata (belum menyalakan pantau di broker),
	//    logic pantau tanpa broker tidak lagi jalan -> kembali OFF sampai diatur di broker.
	st.accounts = []model.BrokerAccount{{
		Base:       model.Base{ID: "acc-broker-1"},
		UserID:     userID,
		BrokerType: "matchtrader",
		IsActive:   true,
	}}
	if svc.userWantsSignal(ctx, userID, sig) {
		t.Fatal("setelah user punya akun broker, logic pantau tanpa broker tidak boleh jalan lagi")
	}

	// 4. Setelah akun broker menyalakan Pantau untuk H4/M15 -> kembali aktif.
	st.timeframes["acc-broker-1"] = map[string]map[repository.TimeframeKey]repository.TimeframeState{
		"ila-2.0": {
			{Htf: "H4", Ltf: "M15"}: {Watch: true, Auto: false},
		},
	}
	if !svc.userWantsSignal(ctx, userID, sig) {
		t.Fatal("akun broker yang menyalakan Pantau seharusnya menerima sinyal")
	}
}
