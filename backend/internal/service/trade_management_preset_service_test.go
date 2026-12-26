package service

import (
	"context"
	"strings"
	"testing"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

type fakeTMStatRepo struct {
	stats []model.TradeManagementStat
}

func (f *fakeTMStatRepo) ListByScope(_ context.Context, symbol, htf, ltf string) ([]model.TradeManagementStat, error) {
	var out []model.TradeManagementStat
	for _, s := range f.stats {
		if strings.EqualFold(s.ScopeSymbol, symbol) &&
			repository.CanonTimeframe(s.ScopeHtf) == repository.CanonTimeframe(htf) &&
			repository.CanonTimeframe(s.ScopeLtf) == repository.CanonTimeframe(ltf) {
			out = append(out, s)
		}
	}
	return out, nil
}

func (f *fakeTMStatRepo) FindByScopeAndHash(_ context.Context, symbol, htf, ltf, hash string) (*model.TradeManagementStat, error) {
	for _, s := range f.stats {
		if strings.EqualFold(s.ScopeSymbol, symbol) &&
			repository.CanonTimeframe(s.ScopeHtf) == repository.CanonTimeframe(htf) &&
			repository.CanonTimeframe(s.ScopeLtf) == repository.CanonTimeframe(ltf) &&
			s.TradeMgmtHash == hash {
			cp := s
			return &cp, nil
		}
	}
	return nil, apperror.ErrNotFound
}

func (f *fakeTMStatRepo) ReplaceAll(_ context.Context, stats []model.TradeManagementStat) error {
	f.stats = stats
	return nil
}

func (f *fakeTMStatRepo) ListClosedRealPositions(_ context.Context) ([]repository.TradeManagementPositionRow, error) {
	return nil, nil
}

func (f *fakeTMStatRepo) ListActiveAccounts(_ context.Context) ([]model.BrokerAccount, error) {
	return nil, nil
}

func (f *fakeTMStatRepo) ListActivePairTimeframes(_ context.Context) ([]model.AccountPairTimeframe, error) {
	return nil, nil
}

func (f *fakeTMStatRepo) ListFilterOptions(_ context.Context) ([]string, []repository.TimeframePairRef, error) {
	return []string{"EURUSD", "XAUUSD"}, []repository.TimeframePairRef{{Htf: "H4", Ltf: "M15"}, {Htf: "M15", Ltf: "M1"}}, nil
}

func TestTradeManagementPresetService_ColdStartFallback(t *testing.T) {
	svc := NewTradeManagementPresetService(&fakeTMStatRepo{})
	res, meta, err := svc.ListPresets(context.Background(), dto.TradeManagementPresetsQuery{
		Page:          1,
		PerPage:       3,
		Symbol:        "XAUUSD",
		Htf:           "M15",
		Ltf:           "M1",
		QualifiedOnly: true,
	})
	if err != nil {
		t.Fatalf("ListPresets: %v", err)
	}
	if len(res.Items) != 3 {
		t.Fatalf("len(items) = %d, want 3 official fallback presets", len(res.Items))
	}
	if !res.ScopeResolved.FallbackUsed {
		t.Fatalf("expected FallbackUsed=true on cold start")
	}
	for _, it := range res.Items {
		if !it.IsOfficial || it.Badge != "Resmi ILA" {
			t.Fatalf("expected official preset badge, got %+v", it)
		}
	}
	if meta.TotalItems != 3 {
		t.Fatalf("meta.TotalItems = %d, want 3", meta.TotalItems)
	}
}

func TestTradeManagementPresetService_SampleThresholdAndCurrentHash(t *testing.T) {
	rr4 := 4.0
	_, canon4, hash4 := model.CanonicalizeTradeManagement(
		&rr4,
		[]model.SLMoveRule{{TriggerR: 1, MoveSLToR: 0}},
		[]model.PartialCloseRule{{TriggerR: 2, Percent: 50}},
	)
	rr25 := 2.5
	_, canon25, hash25 := model.CanonicalizeTradeManagement(
		&rr25,
		[]model.SLMoveRule{{TriggerR: 1, MoveSLToR: 0}},
		nil,
	)

	repo := &fakeTMStatRepo{
		stats: []model.TradeManagementStat{
			// Layak masuk Top 3 (24 trade, 4 akun).
			{
				ScopeSymbol:        "XAUUSD",
				ScopeHtf:           "H4",
				ScopeLtf:           "M15",
				TradeMgmtHash:      hash4,
				SnapshotJSON:       canon4,
				StyleBucket:        model.TradeStyleRunner,
				TotalTrades:        24,
				WinTrades:          16,
				LossTrades:         8,
				WinRate:            66.67,
				TotalR:             20.4,
				AvgR:               0.85,
				ExpectancyScore:    0.72,
				ActiveAccountCount: 5,
				UniqueAccountCount: 4,
			},
			// Sampel kecil (2 trade 100% WR) -> TIDAK boleh menyingkirkan yang layak di Top 3.
			{
				ScopeSymbol:        "XAUUSD",
				ScopeHtf:           "H4",
				ScopeLtf:           "M15",
				TradeMgmtHash:      hash25,
				SnapshotJSON:       canon25,
				StyleBucket:        model.TradeStyleBalanced,
				TotalTrades:        2,
				WinTrades:          2,
				WinRate:            100.0,
				TotalR:             5.0,
				AvgR:               2.5,
				ExpectancyScore:    0.55,
				ActiveAccountCount: 1,
				UniqueAccountCount: 1,
			},
		},
	}

	svc := NewTradeManagementPresetService(repo)

	// 1. Rak Top 3 (qualified_only=true): hash4 harus rank #1, hash25 tidak boleh muncul (diganti official fallback).
	top, _, err := svc.ListPresets(context.Background(), dto.TradeManagementPresetsQuery{
		Page:          1,
		PerPage:       3,
		Symbol:        "XAUUSD",
		Htf:           "H4",
		Ltf:           "M15",
		QualifiedOnly: true,
	})
	if err != nil {
		t.Fatalf("ListPresets top: %v", err)
	}
	if top.Items[0].TradeMgmtHash != hash4 || top.Items[0].Badge != "#1 Populer" {
		t.Fatalf("rank #1 = %+v, want hash %s", top.Items[0], hash4)
	}
	for _, it := range top.Items {
		if it.TradeMgmtHash == hash25 {
			t.Fatalf("unqualified small-sample preset should not appear in Top 3")
		}
	}

	// 2. Modal Lihat Semua (qualified_only=false, sort=winrate, current_hash=hash4).
	full, meta, err := svc.ListPresets(context.Background(), dto.TradeManagementPresetsQuery{
		Page:        1,
		PerPage:     10,
		Symbol:      "XAUUSD",
		Htf:         "H4",
		Ltf:         "M15",
		Sort:        "winrate",
		CurrentHash: hash4,
	})
	if err != nil {
		t.Fatalf("ListPresets full: %v", err)
	}
	if full.CurrentConfig == nil || full.CurrentConfig.Rank != 1 || full.CurrentConfig.TotalTrades != 24 || full.CurrentConfig.TotalR != 20.4 {
		t.Fatalf("CurrentConfig = %+v, want rank 1 with 24 trades and total_r=20.4", full.CurrentConfig)
	}
	if full.Items[0].TradeMgmtHash != hash4 || full.Items[0].TotalR != 20.4 {
		t.Fatalf("qualified preset must sort above 2-trade 100%% WR sample with total_r=20.4; got %+v", full.Items[0])
	}

	// 3. Sort total_r memberi badge #1 Total R.
	byTotalR, _, err := svc.ListPresets(context.Background(), dto.TradeManagementPresetsQuery{
		Page:    1,
		PerPage: 10,
		Symbol:  "XAUUSD",
		Htf:     "H4",
		Ltf:     "M15",
		Sort:    "total_r",
	})
	if err != nil {
		t.Fatalf("ListPresets sort=total_r: %v", err)
	}
	if len(byTotalR.Items) == 0 || byTotalR.Items[0].TradeMgmtHash != hash4 || byTotalR.Items[0].Badge != "#1 Total R" {
		t.Fatalf("sort=total_r rank #1 = %+v, want hash %s badge #1 Total R", byTotalR.Items[0], hash4)
	}
	if meta.TotalItems < 2 {
		t.Fatalf("meta.TotalItems = %d, want >= 2", meta.TotalItems)
	}
}
