package assistant

import (
	"context"
	"encoding/json"
	"testing"

	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

type fakeToolUserFinder struct {
	users map[string]*model.User
}

func (f *fakeToolUserFinder) FindByID(_ context.Context, id string) (*model.User, error) {
	u, ok := f.users[id]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return u, nil
}

type fakeSignalsReader struct {
	rows []dto.SignalResponse
}

func (f *fakeSignalsReader) Signals(_ context.Context, _ string, _ int) ([]dto.SignalResponse, error) {
	return f.rows, nil
}

type fakeSignalByIDReader struct {
	byID map[string]*model.Signal
}

func (f *fakeSignalByIDReader) FindSignal(_ context.Context, signalID string) (*model.Signal, error) {
	s, ok := f.byID[signalID]
	if !ok {
		return nil, apperror.ErrNotFound
	}
	return s, nil
}

func (f *fakeSignalByIDReader) FindUserSignal(_ context.Context, _, _ string) (*model.UserSignal, error) {
	return nil, apperror.ErrNotFound
}

type fakeWatchTFs struct {
	rows []model.AccountPairTimeframe
}

func (f *fakeWatchTFs) ListByUser(_ context.Context, _ string) ([]model.AccountPairTimeframe, error) {
	return f.rows, nil
}

func decodeToolErrCode(t *testing.T, res ToolExecResult) string {
	t.Helper()
	var body struct {
		Error string `json:"error"`
	}
	_ = json.Unmarshal([]byte(res.OutputJSON), &body)
	return body.Error
}

func TestFase5_WatchlistGuardKerasDiSemuaTier(t *testing.T) {
	ctx := context.Background()
	users := &fakeToolUserFinder{users: map[string]*model.User{
		"u-basic":    {Base: model.Base{ID: "u-basic"}, Tier: model.TierBasic, Role: "user"},
		"u-plus":     {Base: model.Base{ID: "u-plus"}, Tier: model.TierPlus, Role: "user"},
		"u-ultimate": {Base: model.Base{ID: "u-ultimate"}, Tier: model.TierUltimate, Role: "user"},
		"u-pioneer":  {Base: model.Base{ID: "u-pioneer"}, Tier: model.TierPioneer, Role: "user"},
	}}

	deps := ToolDeps{
		Users: users,
		// User hanya memantau XAUUSD; EURUSD tidak dipantau.
		Accounts: &fakeAccounts{subs: []dto.SubscriptionResponse{
			{ID: "sub-xau", Symbol: "XAUUSD", IsActive: true},
		}},
		Signals: &fakeSignalsReader{rows: []dto.SignalResponse{
			{SignalID: "sig-xau", Symbol: "XAUUSD", Status: "READY_TO_ENTRY"},
			{SignalID: "sig-eur", Symbol: "EURUSD", Status: "READY_TO_ENTRY"},
		}},
		SignalByID: &fakeSignalByIDReader{byID: map[string]*model.Signal{
			"sig-eur": {SignalID: "sig-eur", Symbol: "EURUSD"},
		}},
		Journal: fakeJournal{},
		Candles: &fakeCandles{candles: []market.Candle{
			{Time: 1795434300, Open: 1.1, High: 1.2, Low: 1.0, Close: 1.15},
		}},
		Pairs: fakePairs{},
	}

	// Di seluruh tier (Basic, Plus, Ultimate, Pioneer), permintaan atas EURUSD wajib ditolak PAIR_NOT_WATCHED.
	for _, uid := range []string{"u-basic", "u-plus", "u-ultimate", "u-pioneer"} {
		cases := []struct {
			tool string
			args string
		}{
			{"inspect_trade_candles", `{"symbol":"EURUSD","timeframe":"M15"}`},
			{"get_signals", `{"symbol":"EURUSD"}`},
			{"get_signals", `{"signal_id":"sig-eur"}`},
			{"get_positions_and_journal", `{"symbol":"EURUSD"}`},
		}
		for _, tc := range cases {
			res := ExecuteTool(ctx, deps, uid, tc.tool, tc.args)
			if res.OK {
				t.Fatalf("%s/%s untuk pair tidak dipantau EURUSD seharusnya ditolak", uid, tc.tool)
			}
			if code := decodeToolErrCode(t, res); code != "PAIR_NOT_WATCHED" {
				t.Fatalf("%s/%s kode error = %q, ingin PAIR_NOT_WATCHED (%s)", uid, tc.tool, code, res.OutputJSON)
			}
		}

		// get_signals tanpa filter symbol hanya boleh mengembalikan XAUUSD, tidak membocorkan EURUSD.
		resAll := ExecuteTool(ctx, deps, uid, "get_signals", `{}`)
		if !resAll.OK {
			t.Fatalf("%s/get_signals kosong gagal: %+v", uid, resAll)
		}
		var out struct {
			Signals []map[string]any `json:"signals"`
		}
		_ = json.Unmarshal([]byte(resAll.OutputJSON), &out)
		if len(out.Signals) != 1 || out.Signals[0]["symbol"] != "XAUUSD" {
			t.Fatalf("%s/get_signals membocorkan pair tak dipantau: %+v", uid, out.Signals)
		}
	}

	// Bila EURUSD ada di subscription namun semua is_watch=false di account_pair_timeframe, tetap ditolak.
	depsAllOff := deps
	depsAllOff.Accounts = &fakeAccounts{subs: []dto.SubscriptionResponse{
		{ID: "sub-xau", Symbol: "XAUUSD", IsActive: true},
		{ID: "sub-eur", Symbol: "EURUSD", IsActive: true},
	}}
	depsAllOff.WatchTimeframes = &fakeWatchTFs{rows: []model.AccountPairTimeframe{
		{Symbol: "XAUUSD", Htf: "H4", Ltf: "M15", IsWatch: true},
		{Symbol: "EURUSD", Htf: "H4", Ltf: "M15", IsWatch: false},
	}}
	resOff := ExecuteTool(ctx, depsAllOff, "u-pioneer", "inspect_trade_candles", `{"symbol":"EURUSD","timeframe":"M15"}`)
	if resOff.OK || decodeToolErrCode(t, resOff) != "PAIR_NOT_WATCHED" {
		t.Fatalf("pair dengan semua is_watch=false wajib ditolak PAIR_NOT_WATCHED, dapat %+v", resOff)
	}
}
