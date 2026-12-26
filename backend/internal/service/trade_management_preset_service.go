package service

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

const (
	minQualifiedPresetTrades   = 15
	minQualifiedPresetAccounts = 2
	defaultPresetPerPage       = 10
	maxPresetPerPage           = 50
)

// TradeManagementPresetService menyajikan daftar rekomendasi setelan Trade
// Management komunitas (Top 3 + halaman penuh) dengan cold-start fallback aman.
type TradeManagementPresetService interface {
	ListPresets(ctx context.Context, q dto.TradeManagementPresetsQuery) (*dto.TradeManagementPresetsResponse, dto.PaginationMeta, error)
}

type tradeManagementPresetService struct {
	repo repository.TradeManagementStatRepository
}

// NewTradeManagementPresetService merangkai layanan rekomendasi setelan Trade Management.
func NewTradeManagementPresetService(repo repository.TradeManagementStatRepository) TradeManagementPresetService {
	return &tradeManagementPresetService{repo: repo}
}

type presetCandidate struct {
	stat      model.TradeManagementStat
	snap      model.TradeManagementSnapshot
	label     string
	hint      string
	scopeHint string
	qualified bool
}

func isStatQualified(st model.TradeManagementStat) bool {
	return st.TotalTrades >= minQualifiedPresetTrades && st.UniqueAccountCount >= minQualifiedPresetAccounts
}

// resolveStatTotalR mengembalikan Total R persisten atau fallback avg_r * total_trades
// agar baris lama sebelum siklus refresh runner berikutnya tetap akurat.
func resolveStatTotalR(st model.TradeManagementStat) float64 {
	if st.TotalR != 0 || st.TotalTrades <= 0 || st.AvgR == 0 {
		return math.Round(st.TotalR*100) / 100
	}
	return math.Round(st.AvgR*float64(st.TotalTrades)*100) / 100
}

func buildCandidateFromStat(st model.TradeManagementStat, scopeHint string) (presetCandidate, bool) {
	snap, ok := model.ParseTradeManagementSnapshot(st.SnapshotJSON)
	if !ok {
		return presetCandidate{}, false
	}
	label := strings.TrimSpace(st.OfficialLabel)
	hint := ""
	if p, found := model.FindOfficialPresetByHash(st.TradeMgmtHash); found {
		st.IsOfficial = true
		label = p.Label
		hint = p.Hint
	}
	if label == "" {
		label = model.AutoLabelTradeManagement(snap)
	}
	return presetCandidate{
		stat:      st,
		snap:      snap,
		label:     label,
		hint:      hint,
		scopeHint: scopeHint,
		qualified: isStatQualified(st),
	}, true
}

func buildOfficialCandidate(p model.OfficialTradeManagementPreset, existing *model.TradeManagementStat, scopeHint string) presetCandidate {
	st := model.TradeManagementStat{
		TradeMgmtHash: p.Hash,
		SnapshotJSON:  p.Canonical,
		StyleBucket:   model.ClassifyTradeManagementStyle(p.Snapshot.TargetRR),
		IsOfficial:    true,
		OfficialLabel: p.Label,
	}
	if existing != nil {
		st = *existing
		st.IsOfficial = true
		st.OfficialLabel = p.Label
	}
	return presetCandidate{
		stat:      st,
		snap:      p.Snapshot,
		label:     p.Label,
		hint:      p.Hint,
		scopeHint: scopeHint,
		qualified: isStatQualified(st),
	}
}

func (s *tradeManagementPresetService) ListPresets(
	ctx context.Context,
	q dto.TradeManagementPresetsQuery,
) (*dto.TradeManagementPresetsResponse, dto.PaginationMeta, error) {
	symbol := strings.ToUpper(strings.TrimSpace(q.Symbol))
	htf := repository.CanonTimeframe(q.Htf)
	ltf := repository.CanonTimeframe(q.Ltf)
	if (htf == "") != (ltf == "") {
		return nil, dto.PaginationMeta{}, fmt.Errorf("%w: parameter htf dan ltf harus diisi berpasangan", apperror.ErrBadRequest)
	}

	page := q.Page
	if page < 1 {
		page = 1
	}
	perPage := q.PerPage
	if perPage < 1 {
		perPage = defaultPresetPerPage
	}
	if perPage > maxPresetPerPage {
		perPage = maxPresetPerPage
	}
	style := strings.ToLower(strings.TrimSpace(q.Style))
	if style == "" {
		style = "all"
	}
	sortBy := strings.ToLower(strings.TrimSpace(q.Sort))
	if sortBy == "" {
		sortBy = "recommended"
	}
	currentHash := strings.TrimSpace(q.CurrentHash)

	requestedCycle := ""
	if htf != "" && ltf != "" {
		requestedCycle = htf + "-" + ltf
	}

	scopeResolved := dto.TradeManagementScopeResolved{
		RequestedSymbol: symbol,
		RequestedCycle:  requestedCycle,
	}

	var candidates []presetCandidate
	var allScopeCandidates []presetCandidate

	if q.QualifiedOnly {
		// Mode Rak Top 3: hirarki fallback Symbol+Cycle -> Symbol -> Global -> 3 Preset Resmi ILA.
		candidates, scopeResolved = s.resolveTopShelfCandidates(ctx, symbol, htf, ltf, perPage)
		allScopeCandidates = candidates
	} else {
		// Mode Modal Lihat Semua: muat scope yang diminta, lalu gabungkan preset resmi ILA bila belum ada.
		rows, err := s.repo.ListByScope(ctx, symbol, htf, ltf)
		if err != nil {
			return nil, dto.PaginationMeta{}, err
		}
		usedSymbol, usedHtf, usedLtf := symbol, htf, ltf
		if len(rows) == 0 && (symbol != "" || htf != "") {
			if symbol != "" && htf != "" {
				rows, err = s.repo.ListByScope(ctx, symbol, "", "")
				if err != nil {
					return nil, dto.PaginationMeta{}, err
				}
				if len(rows) > 0 {
					usedHtf, usedLtf = "", ""
					scopeResolved.FallbackUsed = true
					scopeResolved.FallbackLabel = fmt.Sprintf("Data %s (semua cycle)", symbol)
				}
			}
			if len(rows) == 0 {
				rows, err = s.repo.ListByScope(ctx, "", "", "")
				if err != nil {
					return nil, dto.PaginationMeta{}, err
				}
				usedSymbol, usedHtf, usedLtf = "", "", ""
				if symbol != "" || htf != "" {
					scopeResolved.FallbackUsed = true
					scopeResolved.FallbackLabel = "Data Global"
				}
			}
		}

		byHash := make(map[string]model.TradeManagementStat, len(rows))
		for _, r := range rows {
			byHash[r.TradeMgmtHash] = r
			if c, ok := buildCandidateFromStat(r, ""); ok {
				candidates = append(candidates, c)
			}
		}

		// Pastikan 3 Preset Resmi ILA selalu tersedia (dengan statistik real bila ada).
		if usedSymbol == "" && usedHtf == "" && usedLtf == "" || len(candidates) < 3 {
			for _, off := range model.OfficialTradeManagementPresets() {
				if _, exists := byHash[off.Hash]; !exists {
					candidates = append(candidates, buildOfficialCandidate(off, nil, ""))
				}
			}
		}
		allScopeCandidates = append([]presetCandidate(nil), candidates...)
	}

	// Hitung peringkat global/scope untuk current_config sebelum filter style diterapkan.
	sortPresetCandidates(allScopeCandidates, "recommended")
	var currentConfig *dto.TradeManagementCurrentConfig
	if currentHash != "" {
		totalRanked := len(allScopeCandidates)
		for idx, c := range allScopeCandidates {
			if c.stat.TradeMgmtHash == currentHash {
				currentConfig = &dto.TradeManagementCurrentConfig{
					TradeMgmtHash:      currentHash,
					Rank:               idx + 1,
					TotalRanked:        totalRanked,
					WinRate:            c.stat.WinRate,
					TotalR:             resolveStatTotalR(c.stat),
					AvgR:               c.stat.AvgR,
					TotalTrades:        c.stat.TotalTrades,
					ActiveAccountCount: c.stat.ActiveAccountCount,
				}
				break
			}
		}
	}

	// Filter gaya (untuk modal penuh).
	filtered := make([]presetCandidate, 0, len(candidates))
	for _, c := range candidates {
		if !matchesPresetStyle(c, style) {
			continue
		}
		filtered = append(filtered, c)
	}

	if !q.QualifiedOnly {
		sortPresetCandidates(filtered, sortBy)
	}

	totalItems := int64(len(filtered))
	start := (page - 1) * perPage
	end := start + perPage
	if start > len(filtered) {
		start = len(filtered)
	}
	if end > len(filtered) {
		end = len(filtered)
	}
	paged := filtered[start:end]

	items := make([]dto.TradeManagementPresetItem, 0, len(paged))
	for i, c := range paged {
		rank := start + i + 1
		var targetRRPtr *float64
		if c.snap.TargetRR > 0 {
			v := c.snap.TargetRR
			targetRRPtr = &v
		}
		slRules := c.snap.SLRules
		if slRules == nil {
			slRules = []model.SLMoveRule{}
		}
		partialRules := c.snap.PartialRules
		if partialRules == nil {
			partialRules = []model.PartialCloseRule{}
		}
		items = append(items, dto.TradeManagementPresetItem{
			Rank:               rank,
			Badge:              presetBadge(c, rank, sortBy),
			ScopeHint:          c.scopeHint,
			TradeMgmtHash:      c.stat.TradeMgmtHash,
			Label:              c.label,
			Hint:               c.hint,
			IsOfficial:         c.stat.IsOfficial,
			IsQualified:        c.qualified,
			StyleBucket:        c.stat.StyleBucket,
			TargetRR:           targetRRPtr,
			SLRules:            slRules,
			PartialRules:       partialRules,
			WinRate:            c.stat.WinRate,
			TotalR:             resolveStatTotalR(c.stat),
			AvgR:               c.stat.AvgR,
			TotalTrades:        c.stat.TotalTrades,
			WinTrades:          c.stat.WinTrades,
			BreakevenTrades:    c.stat.BreakevenTrades,
			LossTrades:         c.stat.LossTrades,
			ActiveAccountCount: c.stat.ActiveAccountCount,
			UniqueAccountCount: c.stat.UniqueAccountCount,
		})
	}

	filterSymbols, filterCycleRefs, filterErr := s.repo.ListFilterOptions(ctx)
	if filterErr != nil {
		filterSymbols = nil
		filterCycleRefs = nil
	}
	filterCycles := make([]dto.TimeframePair, 0, len(filterCycleRefs))
	for _, c := range filterCycleRefs {
		filterCycles = append(filterCycles, dto.TimeframePair{
			Htf:   c.Htf,
			Ltf:   c.Ltf,
			Label: displayTFLabel(c.Htf) + " · " + displayTFLabel(c.Ltf),
		})
	}

	meta := dto.NewPaginationMeta(dto.PaginationQuery{
		Page:    page,
		PerPage: perPage,
		SortBy:  sortBy,
		Order:   "desc",
	}, totalItems)

	return &dto.TradeManagementPresetsResponse{
		ScopeResolved: scopeResolved,
		CurrentConfig: currentConfig,
		Filters: dto.TradeManagementPresetFilterOption{
			Symbols: filterSymbols,
			Cycles:  filterCycles,
		},
		Items: items,
	}, meta, nil
}

func (s *tradeManagementPresetService) resolveTopShelfCandidates(
	ctx context.Context,
	symbol, htf, ltf string,
	limit int,
) ([]presetCandidate, dto.TradeManagementScopeResolved) {
	if limit <= 0 {
		limit = 3
	}
	requestedCycle := ""
	if htf != "" && ltf != "" {
		requestedCycle = htf + "-" + ltf
	}
	scope := dto.TradeManagementScopeResolved{
		RequestedSymbol: symbol,
		RequestedCycle:  requestedCycle,
	}

	seen := map[string]bool{}
	picked := make([]presetCandidate, 0, limit)
	officialStats := map[string]model.TradeManagementStat{}

	appendQualified := func(rows []model.TradeManagementStat, scopeHint string, isFallback bool) {
		var eligible []presetCandidate
		for _, r := range rows {
			if r.IsOfficial {
				if _, ok := officialStats[r.TradeMgmtHash]; !ok {
					officialStats[r.TradeMgmtHash] = r
				}
			}
			if seen[r.TradeMgmtHash] || !isStatQualified(r) {
				continue
			}
			if c, ok := buildCandidateFromStat(r, scopeHint); ok {
				eligible = append(eligible, c)
			}
		}
		sortPresetCandidates(eligible, "recommended")
		for _, c := range eligible {
			if len(picked) >= limit {
				break
			}
			seen[c.stat.TradeMgmtHash] = true
			picked = append(picked, c)
			if isFallback {
				scope.FallbackUsed = true
			}
		}
	}

	// 1. Scope paling spesifik yang diminta.
	if rows, err := s.repo.ListByScope(ctx, symbol, htf, ltf); err == nil {
		appendQualified(rows, "", false)
	}

	// 2. Jika belum 3 dan diminta Symbol+Cycle -> fallback ke Symbol (semua cycle).
	if len(picked) < limit && symbol != "" && htf != "" {
		if rows, err := s.repo.ListByScope(ctx, symbol, "", ""); err == nil {
			appendQualified(rows, "Data "+symbol, true)
			if scope.FallbackUsed && scope.FallbackLabel == "" {
				scope.FallbackLabel = "Dilengkapi data " + symbol
			}
		}
	}

	// 3. Jika belum 3 dan bukan scope Global -> fallback ke Global.
	if len(picked) < limit && (symbol != "" || htf != "") {
		if rows, err := s.repo.ListByScope(ctx, "", "", ""); err == nil {
			appendQualified(rows, "Data Global", true)
			if scope.FallbackUsed && scope.FallbackLabel == "" {
				scope.FallbackLabel = "Dilengkapi data Global"
			}
		}
	}

	// 4. Cold-start fallback: lengkapi dengan 3 Preset Resmi ILA (tetap bawa statistik real bila ada).
	if len(picked) < limit {
		if len(officialStats) == 0 {
			if globalRows, err := s.repo.ListByScope(ctx, "", "", ""); err == nil {
				for _, r := range globalRows {
					if r.IsOfficial {
						officialStats[r.TradeMgmtHash] = r
					}
				}
			}
		}
		for _, off := range model.OfficialTradeManagementPresets() {
			if len(picked) >= limit {
				break
			}
			if seen[off.Hash] {
				continue
			}
			var existingPtr *model.TradeManagementStat
			if st, ok := officialStats[off.Hash]; ok {
				copySt := st
				existingPtr = &copySt
			}
			seen[off.Hash] = true
			picked = append(picked, buildOfficialCandidate(off, existingPtr, ""))
			scope.FallbackUsed = true
		}
		if scope.FallbackLabel == "" && len(picked) > 0 {
			scope.FallbackLabel = "Rekomendasi Awal ILA"
		}
	}

	return picked, scope
}

func matchesPresetStyle(c presetCandidate, style string) bool {
	switch style {
	case "", "all":
		return true
	case "official":
		return c.stat.IsOfficial
	case model.TradeStyleConservative, model.TradeStyleBalanced, model.TradeStyleRunner:
		return c.stat.StyleBucket == style
	default:
		return true
	}
}

func sortPresetCandidates(list []presetCandidate, sortBy string) {
	sort.SliceStable(list, func(i, j int) bool {
		a, b := list[i], list[j]
		switch sortBy {
		case "popular":
			if a.stat.ActiveAccountCount != b.stat.ActiveAccountCount {
				return a.stat.ActiveAccountCount > b.stat.ActiveAccountCount
			}
			if a.stat.TotalTrades != b.stat.TotalTrades {
				return a.stat.TotalTrades > b.stat.TotalTrades
			}
		case "winrate":
			if a.qualified != b.qualified {
				return a.qualified
			}
			if math.Abs(a.stat.WinRate-b.stat.WinRate) > 1e-6 {
				return a.stat.WinRate > b.stat.WinRate
			}
			if a.stat.TotalTrades != b.stat.TotalTrades {
				return a.stat.TotalTrades > b.stat.TotalTrades
			}
		case "total_r", "avg_r":
			if a.qualified != b.qualified {
				return a.qualified
			}
			aTotalR := resolveStatTotalR(a.stat)
			bTotalR := resolveStatTotalR(b.stat)
			if math.Abs(aTotalR-bTotalR) > 1e-6 {
				return aTotalR > bTotalR
			}
			if a.stat.TotalTrades != b.stat.TotalTrades {
				return a.stat.TotalTrades > b.stat.TotalTrades
			}
		default: // recommended
			if a.qualified != b.qualified {
				return a.qualified
			}
			if math.Abs(a.stat.ExpectancyScore-b.stat.ExpectancyScore) > 1e-6 {
				return a.stat.ExpectancyScore > b.stat.ExpectancyScore
			}
			if a.stat.ActiveAccountCount != b.stat.ActiveAccountCount {
				return a.stat.ActiveAccountCount > b.stat.ActiveAccountCount
			}
			if a.stat.TotalTrades != b.stat.TotalTrades {
				return a.stat.TotalTrades > b.stat.TotalTrades
			}
		}
		if a.stat.IsOfficial != b.stat.IsOfficial {
			return a.stat.IsOfficial
		}
		return a.stat.TradeMgmtHash < b.stat.TradeMgmtHash
	})
}

func displayTFLabel(tf string) string {
	switch repository.CanonTimeframe(tf) {
	case "4H":
		return "H4"
	case "1H":
		return "H1"
	case "15M":
		return "M15"
	case "5M":
		return "M5"
	case "1M":
		return "M1"
	case "D":
		return "D1"
	default:
		return strings.ToUpper(strings.TrimSpace(tf))
	}
}

func presetBadge(c presetCandidate, rank int, sortBy string) string {
	if !c.qualified && c.stat.IsOfficial {
		return "Resmi ILA"
	}
	if !c.qualified {
		return "Sampel Kecil"
	}
	switch sortBy {
	case "winrate":
		return fmt.Sprintf("#%d Winrate", rank)
	case "total_r", "avg_r":
		return fmt.Sprintf("#%d Total R", rank)
	case "popular":
		return fmt.Sprintf("#%d Populer", rank)
	default:
		if rank == 1 {
			return "#1 Populer"
		}
		if rank == 2 {
			return "#2 Rekomendasi"
		}
		if rank == 3 {
			return "#3 Rekomendasi"
		}
		return fmt.Sprintf("#%d", rank)
	}
}
