package assistant

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/market"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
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

type fakeBacktestTool struct {
	created      int
	cacheHit     bool
	runs         []dto.BacktestRunResponse
	lastReq      dto.BacktestCreateRequest
	createErr    error
	summaryCount int
}

func (f *fakeBacktestTool) Kuota(_ context.Context, _ string) (dto.BacktestQuotaResponse, error) {
	return dto.BacktestQuotaResponse{Tier: model.TierPlus, BatasHarian: 10, Sisa: 10, BisaJalankan: true}, nil
}

func (f *fakeBacktestTool) Riwayat(_ context.Context, _ string, _, _ int) ([]dto.BacktestRunResponse, int64, error) {
	f.summaryCount++
	return f.runs, int64(len(f.runs)), nil
}

func (f *fakeBacktestTool) Ambil(_ context.Context, _, id string) (dto.BacktestRunDetailResponse, error) {
	for _, r := range f.runs {
		if r.ID == id {
			return dto.BacktestRunDetailResponse{BacktestRunResponse: r}, nil
		}
	}
	return dto.BacktestRunDetailResponse{}, apperror.ErrNotFound
}

func (f *fakeBacktestTool) TradeDaftar(_ context.Context, _, _ string, _, _ int) ([]dto.BacktestTradeDTO, int64, error) {
	return []dto.BacktestTradeDTO{
		{Seq: 1, Arah: "BUY", Hasil: "TP", R: 2.0},
		{Seq: 2, Arah: "SELL", Hasil: "SL", R: -1.0},
	}, 2, nil
}

func (f *fakeBacktestTool) Buat(_ context.Context, _ string, req dto.BacktestCreateRequest) (dto.BacktestRunResponse, error) {
	f.lastReq = req
	if f.createErr != nil {
		return dto.BacktestRunResponse{}, f.createErr
	}
	f.created++
	return dto.BacktestRunResponse{
		ID:     "run-new-1",
		Symbol: req.Symbol,
		HTF:    req.HTF,
		LTF:    req.LTF,
		Status: model.BacktestStatusQueued,
		Dari:   req.Dari,
		Sampai: req.Sampai,
		Equity: 10000,
		Risk:   0.5,
	}, nil
}

func (f *fakeBacktestTool) TryFillFromCache(_ context.Context, _, runID string) (*dto.BacktestRunResponse, bool, error) {
	if !f.cacheHit {
		return nil, false, nil
	}
	return &dto.BacktestRunResponse{
		ID:       runID,
		Symbol:   f.lastReq.Symbol,
		HTF:      f.lastReq.HTF,
		LTF:      f.lastReq.LTF,
		Status:   model.BacktestStatusDone,
		CacheHit: true,
		Dari:     f.lastReq.Dari,
		Sampai:   f.lastReq.Sampai,
		Equity:   10000,
		Risk:     0.5,
		Statistik: dto.BacktestStatsDTO{
			TotalTrade:   10,
			Menang:       6,
			Kalah:        4,
			WinRate:      0.6,
			TotalR:       8.0,
			ProfitFactor: 3.0,
		},
	}, true, nil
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
	bt := &fakeBacktestTool{
		runs: []dto.BacktestRunResponse{
			{ID: "bt-xau", Symbol: "XAUUSD", HTF: "D1", LTF: "H1", Status: model.BacktestStatusDone},
			{ID: "bt-eur", Symbol: "EURUSD", HTF: "D1", LTF: "H1", Status: model.BacktestStatusDone},
		},
	}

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
		Backtest: bt,
		Pairs:    fakePairs{},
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
			{"run_backtest", `{"symbol":"EURUSD","htf":"D1","ltf":"H1","from_date":"2026-12-01","to_date":"2026-12-05"}`},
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

func TestFase5_ToolBacktestGateTierDanCacheHit(t *testing.T) {
	ctx := context.Background()
	users := &fakeToolUserFinder{users: map[string]*model.User{
		"u-basic": {Base: model.Base{ID: "u-basic"}, Tier: model.TierBasic, Role: "user"},
		"u-plus":  {Base: model.Base{ID: "u-plus"}, Tier: model.TierPlus, Role: "user"},
		"u-admin": {Base: model.Base{ID: "u-admin"}, Tier: model.TierFree, Role: "admin"},
	}}
	bt := &fakeBacktestTool{
		cacheHit: true,
		runs: []dto.BacktestRunResponse{
			{ID: "bt-xau", Symbol: "XAUUSD", HTF: "D1", LTF: "H1", Status: model.BacktestStatusDone},
			{ID: "bt-eur", Symbol: "EURUSD", HTF: "D1", LTF: "H1", Status: model.BacktestStatusDone},
		},
	}
	deps := ToolDeps{
		Users:    users,
		Accounts: &fakeAccounts{subs: []dto.SubscriptionResponse{{ID: "sub-xau", Symbol: "XAUUSD", IsActive: true}}},
		Backtest: bt,
		Pairs:    fakePairs{},
	}

	// 1. User Basic memanggil run_backtest & get_backtest_summary pada pair terpantau -> ditolak FORBIDDEN.
	resBasicRun := ExecuteTool(ctx, deps, "u-basic", "run_backtest",
		`{"symbol":"XAUUSD","htf":"D1","ltf":"H1","from_date":"2026-12-01","to_date":"2026-12-05"}`)
	if resBasicRun.OK || decodeToolErrCode(t, resBasicRun) != "FORBIDDEN" {
		t.Fatalf("Basic run_backtest harus FORBIDDEN, dapat %+v", resBasicRun)
	}
	resBasicSum := ExecuteTool(ctx, deps, "u-basic", "get_backtest_summary", `{"symbol":"XAUUSD"}`)
	if resBasicSum.OK || decodeToolErrCode(t, resBasicSum) != "FORBIDDEN" {
		t.Fatalf("Basic get_backtest_summary harus FORBIDDEN, dapat %+v", resBasicSum)
	}
	if bt.created != 0 {
		t.Fatalf("Basic tidak boleh membuat run backtest, created=%d", bt.created)
	}

	// 2. User Plus (non-admin) juga ditolak FORBIDDEN sejak Backtest khusus admin.
	resPlusDenied := ExecuteTool(ctx, deps, "u-plus", "run_backtest",
		`{"symbol":"XAUUSD","htf":"D1","ltf":"H1","from_date":"2026-12-01","to_date":"2026-12-05"}`)
	if resPlusDenied.OK || decodeToolErrCode(t, resPlusDenied) != "FORBIDDEN" {
		t.Fatalf("Plus non-admin run_backtest harus FORBIDDEN, dapat %+v", resPlusDenied)
	}

	// 3. Admin memanggil run_backtest pada XAUUSD -> lolos & langsung return cache hit.
	resPlusRun := ExecuteTool(ctx, deps, "u-admin", "run_backtest",
		`{"symbol":"XAUUSD","htf":"D1","ltf":"H1","from_date":"2026-12-01","to_date":"2026-12-05"}`)
	if !resPlusRun.OK || bt.created != 1 {
		t.Fatalf("Plus run_backtest seharusnya sukses: %+v", resPlusRun)
	}
	var runBody map[string]any
	_ = json.Unmarshal([]byte(resPlusRun.OutputJSON), &runBody)
	if runBody["cache_hit"] != true || runBody["status"] != model.BacktestStatusDone {
		t.Fatalf("exact-match cache hit harus langsung mengembalikan status done: %+v", runBody)
	}

	// 3. User Plus memanggil get_backtest_summary tanpa symbol -> hanya XAUUSD, EURUSD tersaring.
	resPlusSum := ExecuteTool(ctx, deps, "u-admin", "get_backtest_summary", `{}`)
	if !resPlusSum.OK {
		t.Fatalf("Plus get_backtest_summary gagal: %+v", resPlusSum)
	}
	var sumBody struct {
		Runs []map[string]any `json:"runs"`
	}
	_ = json.Unmarshal([]byte(resPlusSum.OutputJSON), &sumBody)
	if len(sumBody.Runs) != 1 || sumBody.Runs[0]["symbol"] != "XAUUSD" {
		t.Fatalf("get_backtest_summary seharusnya menyaring ke watchlist saja: %+v", sumBody.Runs)
	}

	// Pastikan tipe waktu tidak menyimpang dari WIB saat format YYYY-MM-DD.
	expectedFrom, _ := time.ParseInLocation("2006-01-02", "2026-12-01", time.FixedZone("WIB", 7*3600))
	if bt.lastReq.Dari != expectedFrom.UTC().Unix() {
		t.Fatalf("Dari=%d, ingin %d", bt.lastReq.Dari, expectedFrom.UTC().Unix())
	}

	// Guard compile untuk JournalFilter import.
	_ = repository.JournalFilter{}
}
