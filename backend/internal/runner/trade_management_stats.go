package runner

import (
	"context"
	"math"
	"strings"
	"time"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

// TradeManagementStatsInterval adalah jeda penyegaran agregat statistik
// rekomendasi Trade Management komunitas.
const TradeManagementStatsInterval = 15 * time.Minute

const (
	tmBayesianPriorTrades = 20.0
	tmWinEpsilonR         = 0.05
)

type tmScopeKey struct {
	Symbol string
	Htf    string
	Ltf    string
	Hash   string
}

type tmAccumulator struct {
	snapshotJSON   string
	targetRR       float64
	totalTrades    int
	winTrades      int
	beTrades       int
	lossTrades     int
	sumOutcomeR    float64
	uniqueAccounts map[string]struct{}
	activeAccounts map[string]struct{}
}

// ComputeTradeManagementExpectancyScore menghitung skor peringkat berbobot
// dengan Bayesian shrinkage agar sampel kecil tidak mendominasi Top 3.
func ComputeTradeManagementExpectancyScore(totalTrades, winTrades int, avgR float64, activeAccountCount int) float64 {
	m := tmBayesianPriorTrades
	n := float64(totalTrades)
	smoothedAvgR := (n * avgR) / (n + m)
	smoothedWR := (float64(winTrades) + 0.5*m) / (n + m)
	adoptionBonus := math.Min(math.Log1p(float64(max(0, activeAccountCount)))*0.08, 0.35)
	score := (smoothedAvgR * 0.65) + ((smoothedWR - 0.5) * 0.35) + adoptionBonus
	return math.Round(score*10000) / 10000
}

// RefreshTradeManagementStats menghitung ulang seluruh baris trade_management_stat
// untuk 4 scope (Global, Symbol, Cycle, Symbol+Cycle) secara idempoten.
func RefreshTradeManagementStats(
	ctx context.Context,
	repo repository.TradeManagementStatRepository,
	now time.Time,
) (int, error) {
	positions, err := repo.ListClosedRealPositions(ctx)
	if err != nil {
		return 0, err
	}
	accounts, err := repo.ListActiveAccounts(ctx)
	if err != nil {
		return 0, err
	}
	pairTFs, err := repo.ListActivePairTimeframes(ctx)
	if err != nil {
		return 0, err
	}

	buckets := make(map[tmScopeKey]*tmAccumulator)
	getBucket := func(symbol, htf, ltf, hash, snapJSON string, targetRR float64) *tmAccumulator {
		k := tmScopeKey{Symbol: symbol, Htf: htf, Ltf: ltf, Hash: hash}
		acc, ok := buckets[k]
		if !ok {
			acc = &tmAccumulator{
				snapshotJSON:   snapJSON,
				targetRR:       targetRR,
				uniqueAccounts: make(map[string]struct{}),
				activeAccounts: make(map[string]struct{}),
			}
			buckets[k] = acc
		}
		if acc.snapshotJSON == "" && snapJSON != "" {
			acc.snapshotJSON = snapJSON
			acc.targetRR = targetRR
		}
		return acc
	}

	addTrade := func(symbol, htf, ltf, hash, snapJSON string, targetRR float64, accountID string, outcomeR float64) {
		b := getBucket(symbol, htf, ltf, hash, snapJSON, targetRR)
		b.totalTrades++
		b.sumOutcomeR += outcomeR
		switch {
		case outcomeR > tmWinEpsilonR:
			b.winTrades++
		case outcomeR < -tmWinEpsilonR:
			b.lossTrades++
		default:
			b.beTrades++
		}
		if accountID != "" {
			b.uniqueAccounts[accountID] = struct{}{}
		}
	}

	// 1. Agregasi histori trade real yang sudah tertutup.
	for _, pos := range positions {
		hash := strings.TrimSpace(pos.TradeMgmtHash)
		if hash == "" {
			continue
		}
		snap, ok := model.ParseTradeManagementSnapshot(pos.TradeMgmtSnapshotJSON)
		if !ok {
			continue
		}
		var rrPtr *float64
		if snap.TargetRR > 0 {
			v := snap.TargetRR
			rrPtr = &v
		}
		normSnap, canonical, canonHash := model.CanonicalizeTradeManagement(rrPtr, snap.SLRules, snap.PartialRules)
		sym := strings.ToUpper(strings.TrimSpace(pos.Symbol))
		htf := repository.CanonTimeframe(pos.Htf)
		ltf := repository.CanonTimeframe(pos.Ltf)

		// Global
		addTrade("", "", "", canonHash, canonical, normSnap.TargetRR, pos.BrokerAccountID, pos.OutcomeR)
		// Symbol
		if sym != "" {
			addTrade(sym, "", "", canonHash, canonical, normSnap.TargetRR, pos.BrokerAccountID, pos.OutcomeR)
		}
		// Cycle
		if htf != "" && ltf != "" {
			addTrade("", htf, ltf, canonHash, canonical, normSnap.TargetRR, pos.BrokerAccountID, pos.OutcomeR)
			if sym != "" {
				addTrade(sym, htf, ltf, canonHash, canonical, normSnap.TargetRR, pos.BrokerAccountID, pos.OutcomeR)
			}
		}
	}

	// 2. Hitung pemakaian aktif dari akun broker aktif & override pair-timeframe aktif.
	accountByID := make(map[string]*model.BrokerAccount, len(accounts))
	for i := range accounts {
		acct := &accounts[i]
		accountByID[acct.ID] = acct
		res := model.ResolveAccountTradeManagement(acct, nil)
		b := getBucket("", "", "", res.Hash, res.CanonicalJSON, res.Snapshot.TargetRR)
		b.activeAccounts[acct.ID] = struct{}{}
	}

	for i := range pairTFs {
		tf := &pairTFs[i]
		acct, ok := accountByID[tf.BrokerAccountID]
		if !ok {
			continue
		}
		res := model.ResolveAccountTradeManagement(acct, tf.TradeManagementOverride())
		sym := strings.ToUpper(strings.TrimSpace(tf.Symbol))
		htf := repository.CanonTimeframe(tf.Htf)
		ltf := repository.CanonTimeframe(tf.Ltf)

		// Jika cycle memakai override khusus, tandai juga pemakaiannya di scope Global.
		if res.HasOverride {
			bGlobal := getBucket("", "", "", res.Hash, res.CanonicalJSON, res.Snapshot.TargetRR)
			bGlobal.activeAccounts[acct.ID] = struct{}{}
		}
		if sym != "" {
			bSym := getBucket(sym, "", "", res.Hash, res.CanonicalJSON, res.Snapshot.TargetRR)
			bSym.activeAccounts[acct.ID] = struct{}{}
		}
		if htf != "" && ltf != "" {
			bCycle := getBucket("", htf, ltf, res.Hash, res.CanonicalJSON, res.Snapshot.TargetRR)
			bCycle.activeAccounts[acct.ID] = struct{}{}
			if sym != "" {
				bSC := getBucket(sym, htf, ltf, res.Hash, res.CanonicalJSON, res.Snapshot.TargetRR)
				bSC.activeAccounts[acct.ID] = struct{}{}
			}
		}
	}

	// 3. Susun baris statistik final.
	computedAt := now.UTC()
	out := make([]model.TradeManagementStat, 0, len(buckets))
	for key, acc := range buckets {
		if acc.snapshotJSON == "" {
			continue
		}
		winRate := 0.0
		totalR := 0.0
		avgR := 0.0
		if acc.totalTrades > 0 {
			winRate = math.Round((float64(acc.winTrades)/float64(acc.totalTrades))*10000) / 100
			totalR = math.Round(acc.sumOutcomeR*100) / 100
			avgR = math.Round((acc.sumOutcomeR/float64(acc.totalTrades))*1000) / 1000
		}
		activeCount := len(acc.activeAccounts)
		score := ComputeTradeManagementExpectancyScore(acc.totalTrades, acc.winTrades, avgR, activeCount)

		isOfficial := false
		officialLabel := ""
		if p, ok := model.FindOfficialPresetByHash(key.Hash); ok {
			isOfficial = true
			officialLabel = p.Label
		}

		out = append(out, model.TradeManagementStat{
			ScopeSymbol:        key.Symbol,
			ScopeHtf:           key.Htf,
			ScopeLtf:           key.Ltf,
			TradeMgmtHash:      key.Hash,
			SnapshotJSON:       acc.snapshotJSON,
			StyleBucket:        model.ClassifyTradeManagementStyle(acc.targetRR),
			ActiveAccountCount: activeCount,
			UniqueAccountCount: len(acc.uniqueAccounts),
			TotalTrades:        acc.totalTrades,
			WinTrades:          acc.winTrades,
			BreakevenTrades:    acc.beTrades,
			LossTrades:         acc.lossTrades,
			WinRate:            winRate,
			TotalR:             totalR,
			AvgR:               avgR,
			ExpectancyScore:    score,
			IsOfficial:         isOfficial,
			OfficialLabel:      officialLabel,
			ComputedAt:         computedAt,
		})
	}

	if err := repo.ReplaceAll(ctx, out); err != nil {
		return 0, err
	}
	return len(out), nil
}
