package service

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

// TimeframeSwitchService mengatur pasangan timeframe mana yang dipantau dan mana
// yang dieksekusi otomatis, per akun dan per pair.
//
// Pasangan timeframe itu sendiri milik aturan trading ILA (pakem engine). Service
// ini hanya menyaring: ia tidak pernah mengarang pasangan yang belum pernah
// terbukti menghasilkan sinyal.
type TimeframeSwitchService interface {
	// Matrix menyusun seluruh saklar timeframe untuk satu pair.
	Matrix(ctx context.Context, userID, symbol string) (*dto.TimeframeSwitchMatrix, error)
	// Set mengubah saklar satu akun untuk satu metode pada satu pair.
	Set(ctx context.Context, userID, accountID, symbol string, req dto.UpdateTimeframeSwitchRequest) (*dto.TimeframeSwitchMatrix, error)
	// SetTradeManagement menyimpan atau mereset override Trade Management khusus
	// satu pasangan timeframe milik akun broker.
	SetTradeManagement(ctx context.Context, userID, accountID string, req dto.UpdatePairTimeframeTradeManagementRequest) (*dto.TimeframeSwitchMatrix, error)
	// ListAccountOverrides mengembalikan daftar cycle yang memakai override
	// Trade Management khusus pada satu akun broker.
	ListAccountOverrides(ctx context.Context, userID, accountID string) ([]dto.AccountCycleOverrideSummary, error)
}

// timeframeSignalReader membaca pasangan timeframe yang pernah terlihat.
type timeframeSignalReader interface {
	ListKnownTimeframes(ctx context.Context) (map[string][]repository.TimeframePairRef, error)
}

// timeframeEntitlements membaca hak tier dan tier efektif pengguna.
type timeframeEntitlements interface {
	Strategies(ctx context.Context, userID string) ([]dto.StrategyResponse, error)
}

// AccountPairAllowanceReader membaca pair yang diizinkan dieksekusi oleh akun.
type AccountPairAllowanceReader interface {
	ListActiveByAccount(ctx context.Context, userID, accountID string) ([]model.Subscription, error)
}

type timeframeSwitchService struct {
	accounts    switchAccountReader
	strategies  repository.AccountPairStrategyRepository
	timeframes  repository.AccountPairTimeframeRepository
	signals     timeframeSignalReader
	features    timeframeEntitlements
	tierOf      func(ctx context.Context, userID string) (string, error)
	tierFeature TierFeatureReader
	subs        AccountPairAllowanceReader
}

// NewTimeframeSwitchService merangkai layanan saklar timeframe.
func NewTimeframeSwitchService(
	accounts switchAccountReader,
	strategies repository.AccountPairStrategyRepository,
	timeframes repository.AccountPairTimeframeRepository,
	signals timeframeSignalReader,
	features timeframeEntitlements,
	tierOf func(ctx context.Context, userID string) (string, error),
	tierFeature TierFeatureReader,
) TimeframeSwitchService {
	return &timeframeSwitchService{
		accounts:    accounts,
		strategies:  strategies,
		timeframes:  timeframes,
		signals:     signals,
		features:    features,
		tierOf:      tierOf,
		tierFeature: tierFeature,
	}
}

// SetTimeframeAccountPairs memasang pembaca filter pair per akun agar saklar
// auto-eksekusi selalu menghormati pilihan pair di halaman akun broker.
func SetTimeframeAccountPairs(target TimeframeSwitchService, subs AccountPairAllowanceReader) {
	if svc, ok := target.(*timeframeSwitchService); ok {
		svc.subs = subs
	}
}

func (s *timeframeSwitchService) pairDiizinkan(ctx context.Context, userID, accountID, symbol string) (bool, error) {
	if s.subs == nil {
		return true, nil
	}
	subs, err := s.subs.ListActiveByAccount(ctx, userID, accountID)
	if err != nil {
		return false, err
	}
	for _, sub := range subs {
		if strings.EqualFold(sub.Symbol, symbol) {
			return true, nil
		}
	}
	return false, nil
}

// Matrix menyusun tampilan saklar timeframe untuk satu pair.
func (s *timeframeSwitchService) Matrix(ctx context.Context, userID, symbol string) (*dto.TimeframeSwitchMatrix, error) {
	symbol = strings.ToUpper(strings.TrimSpace(symbol))
	if symbol == "" {
		return nil, fmt.Errorf("%w: simbol wajib diisi", apperror.ErrBadRequest)
	}

	accounts, err := s.accounts.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	noBrokerMode := len(accounts) == 0
	if noBrokerMode {
		accounts = []model.BrokerAccount{{
			Base:       model.Base{ID: model.UserWatchScopeID(userID)},
			UserID:     userID,
			Label:      "Pantau Radar",
			BrokerType: "watch",
			IsActive:   true,
		}}
	}
	tersedia, err := s.pasanganTersedia(ctx)
	if err != nil {
		return nil, err
	}
	existing, err := s.timeframes.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	// Saring lewat metode yang dinyalakan akun: saklar timeframe hanya bermakna
	// untuk metode yang benar-benar dijalankan.
	methoden, err := s.metodePerAkun(ctx, userID, symbol, accounts, noBrokerMode)
	if err != nil {
		return nil, err
	}
	// Indeks saklar: akun|metode|htf|ltf -> baris.
	indeks := make(map[string]model.AccountPairTimeframe, len(existing))
	for _, row := range existing {
		if !strings.EqualFold(row.Symbol, symbol) {
			continue
		}
		key := row.BrokerAccountID + "|" + row.Strategy + "|" + row.Htf + "|" + row.Ltf
		indeks[key] = row
	}
	autoAllowed := !noBrokerMode && s.autoDiizinkan(ctx, userID)
	allowedByAccount := make(map[string]bool, len(accounts))
	for _, account := range accounts {
		if noBrokerMode {
			allowedByAccount[account.ID] = false
			continue
		}
		ok, err := s.pairDiizinkan(ctx, userID, account.ID, symbol)
		if err != nil {
			return nil, err
		}
		allowedByAccount[account.ID] = ok
	}

	out := &dto.TimeframeSwitchMatrix{
		Symbol:      symbol,
		Tersedia:    tersedia,
		AutoAllowed: autoAllowed,
		Groups:      make([]dto.StrategyTimeframeGroup, 0, len(methoden)),
	}

	for _, strategy := range methoden {
		daftar := tersedia[strategy]
		group := dto.StrategyTimeframeGroup{
			Strategy: strategy,
			Akun:     make([]dto.TimeframeSwitchAccount, 0, len(accounts)),
		}
		for _, account := range accounts {
			pairAllowed := allowedByAccount[account.ID]
			item := dto.TimeframeSwitchAccount{
				AccountID:   account.ID,
				Label:       account.Label,
				PairAllowed: pairAllowed,
				Pairs:       make([]dto.TimeframeSwitchItem, 0, len(daftar)),
			}
			for _, pair := range daftar {
				key := account.ID + "|" + strategy + "|" + pair.Htf + "|" + pair.Ltf
				saklar := dto.TimeframeSwitchItem{
					Htf:           pair.Htf,
					Ltf:           pair.Ltf,
					BiasFilter:    model.BiasFilterBoth,
					HTFTypeFilter: model.HTFTypeFilterBoth,
				}
				if row, ok := indeks[key]; ok {
					saklar.Watch = row.IsWatch
					saklar.Auto = row.IsAuto
					if bf, valid := model.NormalizeBiasFilter(row.BiasFilter); valid {
						saklar.BiasFilter = bf
					}
					if hf, valid := model.NormalizeHTFTypeFilter(row.HTFTypeFilter); valid {
						saklar.HTFTypeFilter = hf
					}
					if !autoAllowed || !pairAllowed {
						// Tier tanpa auto_execute atau pair yang tidak dicentang di filter
						// pair akun tidak boleh melihat auto menyala; setelan pantau tetap utuh.
						saklar.Auto = false
					}
					if !noBrokerMode && row.HasTradeManagementOverride() {
						resolved := model.ResolveAccountTradeManagement(&account, row.TradeManagementOverride())
						saklar.HasTradeManagementOverride = true
						saklar.TargetRR = resolved.TargetRR
						saklar.SLRules = resolved.SLRules
						saklar.PartialRules = resolved.PartialRules
						saklar.TradeManagementSummary = model.AutoLabelTradeManagement(resolved.Snapshot)
					}
				}
				item.Pairs = append(item.Pairs, saklar)
			}
			group.Akun = append(group.Akun, item)
		}
		out.Groups = append(out.Groups, group)
	}

	return out, nil
}

// Set menulis saklar satu akun untuk satu metode.
func (s *timeframeSwitchService) Set(ctx context.Context, userID, accountID, symbol string, req dto.UpdateTimeframeSwitchRequest) (*dto.TimeframeSwitchMatrix, error) {
	symbol = strings.ToUpper(strings.TrimSpace(symbol))
	if symbol == "" {
		return nil, fmt.Errorf("%w: simbol wajib diisi", apperror.ErrBadRequest)
	}
	strategy := strings.TrimSpace(req.Strategy)
	if strategy != "ila-2.0" && strategy != "ila-3.0" {
		return nil, fmt.Errorf("%w: metode %s tidak dikenal", apperror.ErrBadRequest, strategy)
	}

	noBrokerMode := accountID == model.UserWatchScopeID(userID)
	var scopeAccounts []model.BrokerAccount
	if noBrokerMode {
		// Scope pantau tanpa broker hanya sah saat user belum memiliki akun broker.
		list, err := s.accounts.ListByUser(ctx, userID)
		if err != nil {
			return nil, err
		}
		if len(list) > 0 {
			return nil, apperror.ErrNotFound
		}
		scopeAccounts = []model.BrokerAccount{{
			Base:       model.Base{ID: accountID},
			UserID:     userID,
			Label:      "Pantau Radar",
			BrokerType: "watch",
			IsActive:   true,
		}}
	} else {
		account, err := s.accounts.FindByID(ctx, accountID)
		if err != nil || account == nil || account.UserID != userID {
			return nil, apperror.ErrNotFound
		}
		scopeAccounts = []model.BrokerAccount{*account}
	}
	methoden, err := s.metodePerAkun(ctx, userID, symbol, scopeAccounts, noBrokerMode)
	if err != nil {
		return nil, err
	}
	if !berisi(methoden, strategy) {
		return nil, fmt.Errorf("%w: metode %s tidak aktif untuk akun ini", apperror.ErrForbidden, strategy)
	}
	autoAllowed := !noBrokerMode && s.autoDiizinkan(ctx, userID)
	pairAllowed := false
	if !noBrokerMode {
		var err error
		pairAllowed, err = s.pairDiizinkan(ctx, userID, accountID, symbol)
		if err != nil {
			return nil, err
		}
	}

	existingRows, err := s.timeframes.ListByAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	existingByPair := make(map[string]model.AccountPairTimeframe, len(existingRows))
	for _, r := range existingRows {
		if strings.EqualFold(r.Symbol, symbol) && r.Strategy == strategy {
			existingByPair[normPair(r.Htf, r.Ltf)] = r
		}
	}

	rows := make([]repository.TimeframeSwitch, 0, len(req.Pairs))
	for _, pair := range req.Pairs {
		htf := strings.ToUpper(strings.TrimSpace(pair.Htf))
		ltf := strings.ToUpper(strings.TrimSpace(pair.Ltf))
		if htf == "" || ltf == "" {
			return nil, fmt.Errorf("%w: pasangan timeframe tidak lengkap", apperror.ErrBadRequest)
		}

		auto := pair.Auto
		if auto && !autoAllowed {
			return nil, fmt.Errorf("%w: eksekusi otomatis tidak tersedia pada tier Anda", apperror.ErrForbidden)
		}
		if auto && !pairAllowed {
			return nil, fmt.Errorf("%w: pair %s belum diaktifkan di Filter Pair Eksekusi akun ini", apperror.ErrForbidden, symbol)
		}

		// Auto tanpa pantau tidak sah: sinyalnya tidak akan pernah diminta ke
		// engine, sehingga auto tidak akan pernah berjalan. Lebih jujur
		// menolak daripada menerima pengaturan yang mustahil.
		if auto && !pair.Watch {
			return nil, fmt.Errorf("%w: pasangan %s/%s harus dipantau sebelum diizinkan eksekusi otomatis",
				apperror.ErrBadRequest, htf, ltf)
		}

		prev := existingByPair[normPair(htf, ltf)]
		biasFilter := strings.TrimSpace(pair.BiasFilter)
		if biasFilter == "" {
			biasFilter = prev.BiasFilter
		}
		normBias, okBias := model.NormalizeBiasFilter(biasFilter)
		if !okBias {
			return nil, fmt.Errorf("%w: filter bias %q tidak dikenal (pilih both, bullish, atau bearish)",
				apperror.ErrBadRequest, pair.BiasFilter)
		}

		htfTypeFilter := strings.TrimSpace(pair.HTFTypeFilter)
		if htfTypeFilter == "" {
			htfTypeFilter = prev.HTFTypeFilter
		}
		normHTFType, okHTFType := model.NormalizeHTFTypeFilter(htfTypeFilter)
		if !okHTFType {
			return nil, fmt.Errorf("%w: filter tipe HTF %q tidak dikenal (pilih both, erl, atau irl)",
				apperror.ErrBadRequest, pair.HTFTypeFilter)
		}

		rows = append(rows, repository.TimeframeSwitch{
			Strategy:      strategy,
			Htf:           htf,
			Ltf:           ltf,
			Watch:         pair.Watch,
			Auto:          auto,
			BiasFilter:    normBias,
			HTFTypeFilter: normHTFType,
		})
	}

	if err := s.pastikanBatasCycle(ctx, userID, accountID, symbol, strategy, rows); err != nil {
		return nil, err
	}

	if err := s.timeframes.Replace(ctx, accountID, userID, symbol, strategy, rows); err != nil {
		return nil, err
	}

	return s.Matrix(ctx, userID, symbol)
}

// DefaultTimeframeCatalog menyediakan katalog baku pasangan timeframe untuk setiap strategi.
// Ini memastikan UI saklar timeframe langsung menampilkan daftar pasangan resmi
// tanpa menunggu sinyal pertama masuk dari engine.
var DefaultTimeframeCatalog = map[string][]dto.TimeframePair{
	"ila-2.0": {
		{Htf: "W", Ltf: "H4", Label: "W · H4"},
		{Htf: "D1", Ltf: "H1", Label: "D1 · H1"},
		{Htf: "H4", Ltf: "M15", Label: "H4 · M15"},
		{Htf: "H1", Ltf: "M5", Label: "H1 · M5"},
		{Htf: "M15", Ltf: "M1", Label: "M15 · M1"},
	},
	"ila-3.0": {
		{Htf: "W", Ltf: "H4", Label: "W · H4"},
		{Htf: "D1", Ltf: "H1", Label: "D1 · H1"},
		{Htf: "H4", Ltf: "M15", Label: "H4 · M15"},
		{Htf: "H1", Ltf: "M5", Label: "H1 · M5"},
		{Htf: "M15", Ltf: "M1", Label: "M15 · M1"},
	},
}

func normPair(htf, ltf string) string {
	clean := func(s string) string {
		s = strings.ToUpper(strings.TrimSpace(s))
		switch s {
		case "H4", "4H":
			return "4H"
		case "H1", "1H":
			return "1H"
		case "M15", "15M":
			return "15M"
		case "M5", "5M":
			return "5M"
		case "M1", "1M":
			return "1M"
		case "D1", "1D", "D":
			return "D"
		case "W1", "1W", "W":
			return "W"
		default:
			return s
		}
	}
	return clean(htf) + "|" + clean(ltf)
}

// pasanganTersedia mengembalikan pasangan timeframe baku yang digabung dengan
// pasangan dari sinyal historis yang pernah masuk.
func (s *timeframeSwitchService) pasanganTersedia(ctx context.Context) (map[string][]dto.TimeframePair, error) {
	out := make(map[string][]dto.TimeframePair, len(DefaultTimeframeCatalog))
	seen := make(map[string]map[string]struct{}, len(DefaultTimeframeCatalog))

	for strat, defaultPairs := range DefaultTimeframeCatalog {
		list := make([]dto.TimeframePair, len(defaultPairs))
		copy(list, defaultPairs)
		out[strat] = list

		seen[strat] = make(map[string]struct{}, len(defaultPairs))
		for _, p := range defaultPairs {
			seen[strat][normPair(p.Htf, p.Ltf)] = struct{}{}
		}
	}

	if s.signals == nil {
		return out, nil
	}

	known, err := s.signals.ListKnownTimeframes(ctx)
	if err != nil {
		return nil, err
	}

	for strategy, pairs := range known {
		if _, ok := seen[strategy]; !ok {
			seen[strategy] = make(map[string]struct{})
		}
		for _, pair := range pairs {
			key := normPair(pair.Htf, pair.Ltf)
			if strategy == "ila-3.0" && isLegacyILA3Pair(key) {
				continue
			}
			if _, dup := seen[strategy][key]; !dup {
				seen[strategy][key] = struct{}{}
				out[strategy] = append(out[strategy], dto.TimeframePair{
					Htf:   pair.Htf,
					Ltf:   pair.Ltf,
					Label: pair.Htf + " · " + pair.Ltf,
				})
			}
		}
	}

	return out, nil
}

func isLegacyILA3Pair(normKey string) bool {
	switch normKey {
	case "4H|5M", "D|15M", "W|1H":
		return true
	default:
		return false
	}
}

// metodePerAkun mengembalikan metode yang menyala pada minimal satu akun.
// Konsisten dengan StrategySwitchService.Matrix dan runner.akunMengizinkanMetode:
// bila sebuah akun belum punya baris saklar untuk simbol ini, ILA 2.0 tetap
// dianggap menyala secara bawaan agar daftar time cycle dan saklar Pantau/Eksekusi
// langsung aktif (termasuk untuk akun MT5 yang baru dibuat).
func (s *timeframeSwitchService) metodePerAkun(ctx context.Context, userID, symbol string, accounts []model.BrokerAccount, _ bool) ([]string, error) {
	rows, err := s.strategies.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	menyala := make(map[string]bool, 2)
	adaBarisIla2 := make(map[string]bool, len(accounts))
	scopeIDs := make(map[string]bool, len(accounts))
	for _, acc := range accounts {
		scopeIDs[acc.ID] = true
	}
	for _, row := range rows {
		if len(scopeIDs) > 0 && !scopeIDs[row.BrokerAccountID] {
			continue
		}
		if !strings.EqualFold(row.Symbol, symbol) {
			continue
		}
		if row.Strategy == "ila-2.0" {
			adaBarisIla2[row.BrokerAccountID] = true
		}
		if row.IsEnabled {
			menyala[row.Strategy] = true
		}
	}
	for _, acc := range accounts {
		if !adaBarisIla2[acc.ID] {
			menyala["ila-2.0"] = true
			break
		}
	}
	out := make([]string, 0, 2)
	for _, strategy := range []string{"ila-2.0", "ila-3.0"} {
		if menyala[strategy] {
			out = append(out, strategy)
		}
	}
	return out, nil
}

// autoDiizinkan menandai apakah tier pengguna boleh mengeksekusi otomatis.
//
// Nilainya dibaca dari katalog paket (auto_execute), sumber yang sama dengan
// pagar eksekusi di Runner. Bila tier tidak terbaca, fitur ditutup agar tidak
// terbuka untuk yang tidak berhak.
func (s *timeframeSwitchService) autoDiizinkan(ctx context.Context, userID string) bool {
	if s.tierOf == nil || s.tierFeature == nil {
		return false
	}
	tier, err := s.tierOf(ctx, userID)
	if err != nil || tier == "" {
		return false
	}
	value, err := strconv.ParseBool(strings.TrimSpace(
		s.tierFeature.Feature(ctx, tier, model.FeatureAutoExecute, "false")))
	if err != nil {
		return false
	}
	return value
}

func (s *timeframeSwitchService) pastikanBatasCycle(
	ctx context.Context,
	userID, accountID, symbol, strategy string,
	rows []repository.TimeframeSwitch,
) error {
	if s.tierOf == nil {
		return nil
	}
	tier, err := s.tierOf(ctx, userID)
	if err != nil || tier == "" {
		return nil
	}
	fallback := model.DefaultTierMaxCycles(tier)
	limit := fallback
	if s.tierFeature != nil {
		raw := s.tierFeature.Feature(ctx, tier, model.FeatureMaxCycles, strconv.Itoa(fallback))
		if v, parseErr := strconv.Atoi(strings.TrimSpace(raw)); parseErr == nil && v >= 0 {
			limit = v
		}
	}
	if limit <= 0 {
		return nil
	}

	watched := make(map[string]struct{})
	for _, r := range rows {
		if r.Watch {
			watched[normPair(r.Htf, r.Ltf)] = struct{}{}
		}
	}
	// Hitung juga cycle aktif dari strategi lain pada akun & pair yang sama.
	if existing, listErr := s.timeframes.ListByUser(ctx, userID); listErr == nil {
		for _, ex := range existing {
			if ex.BrokerAccountID == accountID &&
				strings.EqualFold(ex.Symbol, symbol) &&
				ex.Strategy != strategy &&
				ex.IsWatch {
				watched[normPair(ex.Htf, ex.Ltf)] = struct{}{}
			}
		}
	}
	if len(watched) > limit {
		return fmt.Errorf("%w: tier %s hanya mengizinkan maksimal %d cycle aktif per pair",
			apperror.ErrForbidden, tier, limit)
	}
	return nil
}

func (s *timeframeSwitchService) SetTradeManagement(
	ctx context.Context,
	userID, accountID string,
	req dto.UpdatePairTimeframeTradeManagementRequest,
) (*dto.TimeframeSwitchMatrix, error) {
	if model.IsUserWatchScope(accountID) {
		return nil, fmt.Errorf("%w: setelan trade management hanya berlaku untuk akun broker terhubung", apperror.ErrBadRequest)
	}
	account, err := s.accounts.FindByID(ctx, accountID)
	if err != nil || account == nil || account.UserID != userID {
		return nil, apperror.ErrNotFound
	}

	symbol := strings.ToUpper(strings.TrimSpace(req.Symbol))
	if symbol == "" {
		return nil, fmt.Errorf("%w: simbol wajib diisi", apperror.ErrBadRequest)
	}
	strategy := strings.TrimSpace(req.Strategy)
	if strategy != "ila-2.0" && strategy != "ila-3.0" {
		return nil, fmt.Errorf("%w: metode %s tidak dikenal", apperror.ErrBadRequest, strategy)
	}
	htf := strings.ToUpper(strings.TrimSpace(req.Htf))
	ltf := strings.ToUpper(strings.TrimSpace(req.Ltf))
	if htf == "" || ltf == "" {
		return nil, fmt.Errorf("%w: pasangan timeframe wajib diisi", apperror.ErrBadRequest)
	}

	if req.UseAccountDefault {
		if err := s.timeframes.UpsertTradeManagement(ctx, accountID, userID, symbol, strategy, htf, ltf, nil, nil, nil); err != nil {
			return nil, err
		}
		return s.Matrix(ctx, userID, symbol)
	}

	// Validasi Target RR (nil atau <= 0 berarti eksplisit ikuti TP sinyal -> disimpan 0).
	var storedRR float64
	var validationTargetRR *float64
	if req.TargetRR != nil && *req.TargetRR > 0 {
		if math.IsNaN(*req.TargetRR) || math.IsInf(*req.TargetRR, 0) {
			return nil, fmt.Errorf("%w: target RR tidak valid", apperror.ErrBadRequest)
		}
		rr := math.Round(*req.TargetRR*100) / 100
		if rr < model.MinTargetRR || rr > model.MaxTargetRR {
			return nil, fmt.Errorf("%w: target RR harus antara %.1fR sampai %.1fR", apperror.ErrBadRequest, model.MinTargetRR, model.MaxTargetRR)
		}
		storedRR = rr
		validationTargetRR = &rr
	}

	validSL, err := validateSLMoveRules(req.SLRules, validationTargetRR)
	if err != nil {
		return nil, err
	}
	validPartial, err := validatePartialCloseRules(req.PartialRules, validationTargetRR)
	if err != nil {
		return nil, err
	}

	if validSL == nil {
		validSL = []model.SLMoveRule{}
	}
	if validPartial == nil {
		validPartial = []model.PartialCloseRule{}
	}
	slRaw, err := json.Marshal(validSL)
	if err != nil {
		return nil, err
	}
	pcRaw, err := json.Marshal(validPartial)
	if err != nil {
		return nil, err
	}
	slStr := string(slRaw)
	pcStr := string(pcRaw)

	if err := s.timeframes.UpsertTradeManagement(ctx, accountID, userID, symbol, strategy, htf, ltf, &storedRR, &slStr, &pcStr); err != nil {
		return nil, err
	}
	return s.Matrix(ctx, userID, symbol)
}

func (s *timeframeSwitchService) ListAccountOverrides(
	ctx context.Context,
	userID, accountID string,
) ([]dto.AccountCycleOverrideSummary, error) {
	if model.IsUserWatchScope(accountID) {
		return []dto.AccountCycleOverrideSummary{}, nil
	}
	account, err := s.accounts.FindByID(ctx, accountID)
	if err != nil || account == nil || account.UserID != userID {
		return nil, apperror.ErrNotFound
	}
	rows, err := s.timeframes.ListByAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	out := make([]dto.AccountCycleOverrideSummary, 0)
	for _, row := range rows {
		if !row.HasTradeManagementOverride() {
			continue
		}
		resolved := model.ResolveAccountTradeManagement(account, row.TradeManagementOverride())
		out = append(out, dto.AccountCycleOverrideSummary{
			Symbol:       row.Symbol,
			Strategy:     row.Strategy,
			Htf:          row.Htf,
			Ltf:          row.Ltf,
			Summary:      model.AutoLabelTradeManagement(resolved.Snapshot),
			TargetRR:     resolved.TargetRR,
			SLRules:      resolved.SLRules,
			PartialRules: resolved.PartialRules,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Symbol != out[j].Symbol {
			return out[i].Symbol < out[j].Symbol
		}
		if out[i].Strategy != out[j].Strategy {
			return out[i].Strategy < out[j].Strategy
		}
		if out[i].Htf != out[j].Htf {
			return out[i].Htf < out[j].Htf
		}
		return out[i].Ltf < out[j].Ltf
	})
	return out, nil
}

func berisi(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}
