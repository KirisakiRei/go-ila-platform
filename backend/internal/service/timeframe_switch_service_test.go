package service

import (
	"context"
	"strings"
	"testing"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/internal/repository"
)

// fakeTimeframeRepo menyimpan saklar timeframe di memori.
type fakeTimeframeRepo struct {
	rows []model.AccountPairTimeframe
}

func (f *fakeTimeframeRepo) ListByUser(_ context.Context, userID string) ([]model.AccountPairTimeframe, error) {
	var out []model.AccountPairTimeframe
	for _, row := range f.rows {
		if row.UserID == userID {
			out = append(out, row)
		}
	}
	return out, nil
}

func (f *fakeTimeframeRepo) ListByAccount(_ context.Context, accountID string) ([]model.AccountPairTimeframe, error) {
	var out []model.AccountPairTimeframe
	for _, row := range f.rows {
		if row.BrokerAccountID == accountID {
			out = append(out, row)
		}
	}
	return out, nil
}

func (f *fakeTimeframeRepo) Replace(_ context.Context, accountID, userID, symbol, strategy string, rows []repository.TimeframeSwitch) error {
	for _, row := range rows {
		ketemu := false
		for i := range f.rows {
			ada := f.rows[i]
			if ada.BrokerAccountID == accountID && ada.Symbol == symbol &&
				ada.Strategy == strategy && ada.Htf == row.Htf && ada.Ltf == row.Ltf {
				f.rows[i].IsWatch = row.Watch
				f.rows[i].IsAuto = row.Auto
				f.rows[i].BiasFilter = row.BiasFilter
				f.rows[i].HTFTypeFilter = row.HTFTypeFilter
				ketemu = true
				break
			}
		}
		if !ketemu {
			f.rows = append(f.rows, model.AccountPairTimeframe{
				BrokerAccountID: accountID, UserID: userID, Symbol: symbol,
				Strategy: strategy, Htf: row.Htf, Ltf: row.Ltf,
				IsWatch: row.Watch, IsAuto: row.Auto,
				BiasFilter: row.BiasFilter, HTFTypeFilter: row.HTFTypeFilter,
			})
		}
	}
	return nil
}

func (f *fakeTimeframeRepo) Ensure(_ context.Context, rows []model.AccountPairTimeframe) error {
	f.rows = append(f.rows, rows...)
	return nil
}

func (f *fakeTimeframeRepo) UpsertTradeManagement(
	_ context.Context,
	accountID, userID, symbol, strategy, htf, ltf string,
	targetRR *float64,
	slRulesJSON, partialRulesJSON *string,
) error {
	for i := range f.rows {
		r := &f.rows[i]
		if r.BrokerAccountID == accountID && strings.EqualFold(r.Symbol, symbol) &&
			r.Strategy == strategy && r.Htf == htf && r.Ltf == ltf {
			r.TargetRR = targetRR
			r.SLRulesJSON = slRulesJSON
			r.PartialRulesJSON = partialRulesJSON
			return nil
		}
	}
	f.rows = append(f.rows, model.AccountPairTimeframe{
		BrokerAccountID:  accountID,
		UserID:           userID,
		Symbol:           symbol,
		Strategy:         strategy,
		Htf:              htf,
		Ltf:              ltf,
		TargetRR:         targetRR,
		SLRulesJSON:      slRulesJSON,
		PartialRulesJSON: partialRulesJSON,
	})
	return nil
}

func (f *fakeTimeframeRepo) DisableAutoExcept(_ context.Context, accountID string, allowedSymbols []string) error {
	allowed := make(map[string]bool, len(allowedSymbols))
	for _, s := range allowedSymbols {
		allowed[strings.ToUpper(s)] = true
	}
	for i := range f.rows {
		if f.rows[i].BrokerAccountID != accountID {
			continue
		}
		if !allowed[strings.ToUpper(f.rows[i].Symbol)] {
			f.rows[i].IsAuto = false
		}
	}
	return nil
}

func (f *fakeTimeframeRepo) WatchedPairs(_ context.Context, _ string) (map[string]map[repository.PairKey]bool, error) {
	return map[string]map[repository.PairKey]bool{}, nil
}

// fakeTimeframeSignals menyajikan pasangan timeframe yang "pernah terlihat".
type fakeTimeframeSignals struct {
	known map[string][]repository.TimeframePairRef
}

func (f *fakeTimeframeSignals) ListKnownTimeframes(context.Context) (map[string][]repository.TimeframePairRef, error) {
	return f.known, nil
}

// fakeTierFeature menjawab fitur paket dari peta sederhana.
type fakeTierFeature struct {
	values map[string]map[string]string
}

func (f *fakeTierFeature) Feature(_ context.Context, tier, key, fallback string) string {
	if row, ok := f.values[tier]; ok {
		if value, ok := row[key]; ok {
			return value
		}
	}
	return fallback
}

// siapkanTimeframe menyusun service dengan satu akun dan dua pasangan timeframe.
func siapkanTimeframe(t *testing.T) (*timeframeSwitchService, *fakeTimeframeRepo, *fakeStrategyRepo) {
	t.Helper()

	lister := &fakeStrategyLister{
		accounts: []model.BrokerAccount{
			{Base: model.Base{ID: "acc-1"}, UserID: "u1", Label: "Utama", BrokerType: "paper", IsActive: true},
		},
	}
	strategyRepo := &fakeStrategyRepo{
		rows: []model.AccountPairStrategy{
			{BrokerAccountID: "acc-1", UserID: "u1", Symbol: "XAUUSD", Strategy: "ila-2.0", IsEnabled: true},
		},
	}
	tfRepo := &fakeTimeframeRepo{}
	signals := &fakeTimeframeSignals{known: map[string][]repository.TimeframePairRef{
		"ila-2.0": {
			{Htf: "W1", Ltf: "H4"},
			{Htf: "H4", Ltf: "M15"},
		},
	}}
	tierFeature := &fakeTierFeature{values: map[string]map[string]string{
		"plus":  {model.FeatureAutoExecute: "true"},
		"basic": {model.FeatureAutoExecute: "false"},
	}}

	tier := "plus"
	svc := NewTimeframeSwitchService(
		lister, strategyRepo, tfRepo, signals, lister,
		func(context.Context, string) (string, error) { return tier, nil },
		tierFeature,
	).(*timeframeSwitchService)

	return svc, tfRepo, strategyRepo
}

func TestTimeframeMatrix_MenampilkanPasanganKatalogDanSinyal(t *testing.T) {
	svc, _, _ := siapkanTimeframe(t)

	matrix, err := svc.Matrix(context.Background(), "u1", "xauusd")
	if err != nil {
		t.Fatalf("Matrix: %v", err)
	}

	if matrix.Symbol != "XAUUSD" {
		t.Fatalf("simbol = %q, ingin XAUUSD", matrix.Symbol)
	}
	if !matrix.AutoAllowed {
		t.Fatal("tier plus seharusnya boleh auto-eksekusi")
	}

	daftar := matrix.Tersedia["ila-2.0"]
	if len(daftar) != 5 {
		t.Fatalf("pasangan tersedia = %d, ingin 5", len(daftar))
	}
	if daftar[0].Label != "W · H4" {
		t.Fatalf("label = %q, ingin \"W · H4\"", daftar[0].Label)
	}

	daftar3 := matrix.Tersedia["ila-3.0"]
	if len(daftar3) != 5 {
		t.Fatalf("pasangan ILA 3.0 tersedia = %d, ingin 5", len(daftar3))
	}
}

func TestTimeframeMatrix_MemakaiKatalogBakuBilaEngineBelumKirim(t *testing.T) {
	svc, _, _ := siapkanTimeframe(t)
	// Belum ada sinyal yang membawa timeframe.
	svc.signals = &fakeTimeframeSignals{known: map[string][]repository.TimeframePairRef{}}

	matrix, err := svc.Matrix(context.Background(), "u1", "XAUUSD")
	if err != nil {
		t.Fatalf("Matrix: %v", err)
	}
	if len(matrix.Tersedia["ila-2.0"]) != 5 || len(matrix.Tersedia["ila-3.0"]) != 5 {
		t.Fatalf("pasangan katalog baku harus tetap tampil saat belum ada sinyal, dapat: %v", matrix.Tersedia)
	}
}

func TestTimeframeSet_MenyimpanSaklar(t *testing.T) {
	svc, repo, _ := siapkanTimeframe(t)

	_, err := svc.Set(context.Background(), "u1", "acc-1", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs: []dto.TimeframeSwitchItem{
			{Htf: "W1", Ltf: "H4", Watch: true, Auto: true},
			{Htf: "H4", Ltf: "M15", Watch: false, Auto: false},
		},
	})
	if err != nil {
		t.Fatalf("Set: %v", err)
	}
	if len(repo.rows) != 2 {
		t.Fatalf("baris tersimpan = %d, ingin 2", len(repo.rows))
	}
	if !repo.rows[0].IsWatch || !repo.rows[0].IsAuto {
		t.Fatalf("saklar pertama salah: %+v", repo.rows[0])
	}
}

func TestTimeframeSet_MenolakAutoTanpaPantau(t *testing.T) {
	svc, repo, _ := siapkanTimeframe(t)

	_, err := svc.Set(context.Background(), "u1", "acc-1", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs: []dto.TimeframeSwitchItem{
			{Htf: "W1", Ltf: "H4", Watch: false, Auto: true},
		},
	})
	if err == nil {
		t.Fatal("auto tanpa pantau harus ditolak")
	}
	if len(repo.rows) != 0 {
		t.Fatalf("tidak boleh ada baris tersimpan saat ditolak, dapat %d", len(repo.rows))
	}
}

func TestTimeframeSet_MenolakAutoUntukTierTanpaHak(t *testing.T) {
	svc, _, _ := siapkanTimeframe(t)
	svc.tierOf = func(context.Context, string) (string, error) { return "basic", nil }

	_, err := svc.Set(context.Background(), "u1", "acc-1", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs: []dto.TimeframeSwitchItem{
			{Htf: "W1", Ltf: "H4", Watch: true, Auto: true},
		},
	})
	if err == nil {
		t.Fatal("tier tanpa auto_execute harus ditolak saat meminta auto")
	}
}

func TestTimeframeSet_MenolakMetodeYangTidakAktif(t *testing.T) {
	svc, _, _ := siapkanTimeframe(t)
	// Saklar metode hanya menyalakan ila-2.0.
	_, err := svc.Set(context.Background(), "u1", "acc-1", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-3.0",
		Pairs: []dto.TimeframeSwitchItem{
			{Htf: "W1", Ltf: "H4", Watch: true},
		},
	})
	if err == nil {
		t.Fatal("metode yang tidak dinyalakan akun harus ditolak")
	}
}

func TestTimeframeMatrixDanSet_MenghormatiFilterPairAkun(t *testing.T) {
	svc, repo, _ := siapkanTimeframe(t)
	accID := "acc-1"
	subs := &fakeSubRepo{
		subs: []*model.Subscription{
			{UserID: "u1", Symbol: "XAUUSD", IsActive: true, BrokerAccountID: &accID},
			{UserID: "u1", Symbol: "EURUSD", IsActive: false, BrokerAccountID: &accID},
		},
	}
	SetTimeframeAccountPairs(svc, subs)

	// EURUSD punya baris lama dengan watch=true, auto=true.
	repo.rows = append(repo.rows, model.AccountPairTimeframe{
		BrokerAccountID: accID, UserID: "u1", Symbol: "EURUSD", Strategy: "ila-2.0",
		Htf: "W", Ltf: "H4", IsWatch: true, IsAuto: true,
	})

	matrix, err := svc.Matrix(context.Background(), "u1", "EURUSD")
	if err != nil {
		t.Fatalf("Matrix EURUSD: %v", err)
	}
	acct := matrix.Groups[0].Akun[0]
	if acct.PairAllowed {
		t.Fatal("EURUSD seharusnya pair_allowed=false untuk acc-1")
	}
	if !acct.Pairs[0].Watch || acct.Pairs[0].Auto {
		t.Fatalf("EURUSD W/H4 seharusnya watch=true, auto=false; dapat watch=%v auto=%v",
			acct.Pairs[0].Watch, acct.Pairs[0].Auto)
	}

	// Menyalakan auto pada pair yang tidak dicentang harus ditolak.
	if _, err := svc.Set(context.Background(), "u1", accID, "EURUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "W", Ltf: "H4", Watch: true, Auto: true}},
	}); err == nil {
		t.Fatal("menyalakan auto untuk pair yang tidak dicentang harus ditolak")
	}

	// Mengubah pantau (watch) tanpa auto tetap diizinkan.
	if _, err := svc.Set(context.Background(), "u1", accID, "EURUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "W", Ltf: "H4", Watch: false, Auto: false}},
	}); err != nil {
		t.Fatalf("mengubah watch tanpa auto harus diizinkan: %v", err)
	}
}

func TestTimeframeSwitch_ModeTanpaBrokerDanBerhentiSaatAdaBroker(t *testing.T) {
	accounts := &fakeStrategyLister{}
	strats := &fakeStrategyRepo{}
	repo := &fakeTimeframeRepo{}
	tierFeature := &fakeTierFeature{values: map[string]map[string]string{
		model.TierPlus: {model.FeatureAutoExecute: "true"},
	}}
	svc := NewTimeframeSwitchService(
		accounts,
		strats,
		repo,
		nil,
		nil,
		func(_ context.Context, _ string) (string, error) { return model.TierPlus, nil },
		tierFeature,
	)

	scopeID := model.UserWatchScopeID("u-nobroker")
	matrix, err := svc.Matrix(context.Background(), "u-nobroker", "EURUSD")
	if err != nil {
		t.Fatalf("Matrix tanpa broker: %v", err)
	}
	if matrix.AutoAllowed {
		t.Fatal("user tanpa broker tidak boleh auto_allowed=true")
	}
	if len(matrix.Groups) == 0 || len(matrix.Groups[0].Akun) != 1 {
		t.Fatalf("harus ada 1 scope pantau virtual, dapat groups=%+v", matrix.Groups)
	}
	if matrix.Groups[0].Akun[0].AccountID != scopeID {
		t.Fatalf("account_id = %q, ingin %q", matrix.Groups[0].Akun[0].AccountID, scopeID)
	}
	for _, p := range matrix.Groups[0].Akun[0].Pairs {
		if p.Watch || p.Auto {
			t.Fatalf("default pair baru harus watch=false auto=false, dapat %+v", p)
		}
	}

	// User tanpa broker boleh menyalakan Pantau (watch=true, auto=false).
	if _, err := svc.Set(context.Background(), "u-nobroker", scopeID, "EURUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "H4", Ltf: "M15", Watch: true, Auto: false}},
	}); err != nil {
		t.Fatalf("Set pantau tanpa broker seharusnya berhasil: %v", err)
	}

	// Auto tanpa broker harus ditolak.
	if _, err := svc.Set(context.Background(), "u-nobroker", scopeID, "EURUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "H4", Ltf: "M15", Watch: true, Auto: true}},
	}); err == nil {
		t.Fatal("Set auto=true tanpa broker harus ditolak")
	}

	// Begitu user menambah 1 akun broker nyata, mode tanpa broker tidak lagi berlaku.
	accounts.accounts = []model.BrokerAccount{{
		Base:       model.Base{ID: "acc-real-1"},
		UserID:     "u-nobroker",
		Label:      "Broker Nyata",
		BrokerType: "matchtrader",
		IsActive:   true,
	}}
	matrixAfter, err := svc.Matrix(context.Background(), "u-nobroker", "EURUSD")
	if err != nil {
		t.Fatalf("Matrix setelah punya broker: %v", err)
	}
	if len(matrixAfter.Groups) > 0 && len(matrixAfter.Groups[0].Akun) > 0 {
		if matrixAfter.Groups[0].Akun[0].AccountID == scopeID {
			t.Fatal("scope tanpa broker tidak boleh muncul lagi setelah user punya akun broker")
		}
	}
	if _, err := svc.Set(context.Background(), "u-nobroker", scopeID, "EURUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "H4", Ltf: "M15", Watch: true, Auto: false}},
	}); err == nil {
		t.Fatal("Set pada scope tanpa broker harus ditolak setelah user punya akun broker")
	}
}

func TestTimeframeSwitch_SetTradeManagementAndOverrides(t *testing.T) {
	svc, _, _ := siapkanTimeframe(t)

	rr4 := 4.0
	matrix, err := svc.SetTradeManagement(context.Background(), "u1", "acc-1", dto.UpdatePairTimeframeTradeManagementRequest{
		Symbol:            "XAUUSD",
		Strategy:          "ila-2.0",
		Htf:               "H4",
		Ltf:               "M15",
		UseAccountDefault: false,
		TargetRR:          &rr4,
		SLRules:           []model.SLMoveRule{{TriggerR: 1, MoveSLToR: 0}},
		PartialRules:      []model.PartialCloseRule{{TriggerR: 2, Percent: 50}},
	})
	if err != nil {
		t.Fatalf("SetTradeManagement: %v", err)
	}
	var foundOverride bool
	for _, g := range matrix.Groups {
		if g.Strategy != "ila-2.0" {
			continue
		}
		for _, a := range g.Akun {
			for _, p := range a.Pairs {
				if p.Htf == "H4" && p.Ltf == "M15" && p.HasTradeManagementOverride {
					foundOverride = true
					if p.TargetRR == nil || *p.TargetRR != 4.0 {
						t.Fatalf("expected override TargetRR=4.0, got %+v", p.TargetRR)
					}
				}
			}
		}
	}
	if !foundOverride {
		t.Fatal("override H4-M15 tidak muncul pada Matrix")
	}

	overrides, err := svc.ListAccountOverrides(context.Background(), "u1", "acc-1")
	if err != nil {
		t.Fatalf("ListAccountOverrides: %v", err)
	}
	if len(overrides) != 1 || overrides[0].Symbol != "XAUUSD" || overrides[0].Htf != "H4" {
		t.Fatalf("overrides = %+v, want 1 XAUUSD H4-M15", overrides)
	}

	// Reset kembali ke default akun.
	if _, err := svc.SetTradeManagement(context.Background(), "u1", "acc-1", dto.UpdatePairTimeframeTradeManagementRequest{
		Symbol:            "XAUUSD",
		Strategy:          "ila-2.0",
		Htf:               "H4",
		Ltf:               "M15",
		UseAccountDefault: true,
	}); err != nil {
		t.Fatalf("reset SetTradeManagement: %v", err)
	}
	afterReset, err := svc.ListAccountOverrides(context.Background(), "u1", "acc-1")
	if err != nil {
		t.Fatalf("ListAccountOverrides after reset: %v", err)
	}
	if len(afterReset) != 0 {
		t.Fatalf("expected 0 overrides after reset, got %+v", afterReset)
	}
}

func TestTimeframeSwitch_AkunBaruTanpaBarisStrategiTetapBisaPantauDanAutoIla2(t *testing.T) {
	accounts := &fakeStrategyLister{
		accounts: []model.BrokerAccount{
			{Base: model.Base{ID: "acc-mt5"}, UserID: "u-mt5", Label: "MT5 Baru", BrokerType: model.BrokerTypeMT5, IsActive: true},
		},
	}
	// Simulasi akun MT5 baru yang belum memiliki baris di account_pair_strategies.
	strats := &fakeStrategyRepo{}
	repo := &fakeTimeframeRepo{}
	tierFeature := &fakeTierFeature{values: map[string]map[string]string{
		model.TierUltimate: {model.FeatureAutoExecute: "true"},
	}}
	svc := NewTimeframeSwitchService(
		accounts,
		strats,
		repo,
		&fakeTimeframeSignals{},
		accounts,
		func(context.Context, string) (string, error) { return model.TierUltimate, nil },
		tierFeature,
	)

	// Matrix harus langsung menampilkan grup ila-2.0 untuk akun MT5.
	matrix, err := svc.Matrix(context.Background(), "u-mt5", "XAUUSD")
	if err != nil {
		t.Fatalf("Matrix: %v", err)
	}
	if len(matrix.Groups) != 1 || matrix.Groups[0].Strategy != "ila-2.0" {
		t.Fatalf("expected ila-2.0 group for new MT5 account, got %+v", matrix.Groups)
	}

	// Set Pantau + Auto pada ila-2.0 harus berhasil.
	if _, err := svc.Set(context.Background(), "u-mt5", "acc-mt5", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "H4", Ltf: "M15", Watch: true, Auto: true}},
	}); err != nil {
		t.Fatalf("Set ila-2.0 untuk akun MT5 baru seharusnya berhasil, dapat: %v", err)
	}

	// Bila user secara eksplisit mematikan ila-2.0 untuk simbol tersebut, Set harus ditolak.
	strats.rows = append(strats.rows, model.AccountPairStrategy{
		BrokerAccountID: "acc-mt5",
		UserID:          "u-mt5",
		Symbol:          "XAUUSD",
		Strategy:        "ila-2.0",
		IsEnabled:       false,
	})
	if _, err := svc.Set(context.Background(), "u-mt5", "acc-mt5", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "H4", Ltf: "M15", Watch: true, Auto: false}},
	}); err == nil {
		t.Fatal("Set harus ditolak ketika ila-2.0 dimatikan secara eksplisit")
	}
}

func TestTimeframeSwitch_SimpanDanPertahankanFilterBiasDanHTF(t *testing.T) {
	accounts := &fakeStrategyLister{
		accounts: []model.BrokerAccount{
			{Base: model.Base{ID: "acc-1"}, UserID: "u-1", Label: "Akun A", BrokerType: model.BrokerTypeMT5, IsActive: true},
		},
	}
	repo := &fakeTimeframeRepo{}
	tierFeature := &fakeTierFeature{values: map[string]map[string]string{
		model.TierUltimate: {model.FeatureAutoExecute: "true"},
	}}
	svc := NewTimeframeSwitchService(
		accounts,
		&fakeStrategyRepo{},
		repo,
		&fakeTimeframeSignals{},
		accounts,
		func(context.Context, string) (string, error) { return model.TierUltimate, nil },
		tierFeature,
	)

	// Nilai filter tidak valid harus ditolak.
	if _, err := svc.Set(context.Background(), "u-1", "acc-1", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "H4", Ltf: "M15", Watch: true, BiasFilter: "sideways"}},
	}); err == nil {
		t.Fatal("bias_filter tidak valid seharusnya ditolak")
	}
	if _, err := svc.Set(context.Background(), "u-1", "acc-1", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "H4", Ltf: "M15", Watch: true, HTFTypeFilter: "choch"}},
	}); err == nil {
		t.Fatal("htf_type_filter tidak valid seharusnya ditolak")
	}

	// Simpan bullish + irl.
	matrix, err := svc.Set(context.Background(), "u-1", "acc-1", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs: []dto.TimeframeSwitchItem{{
			Htf: "H4", Ltf: "M15", Watch: true, Auto: true,
			BiasFilter: "bullish", HTFTypeFilter: "irl",
		}},
	})
	if err != nil {
		t.Fatalf("Set bullish+irl: %v", err)
	}
	var gotPair *dto.TimeframeSwitchItem
	for _, p := range matrix.Groups[0].Akun[0].Pairs {
		if p.Htf == "H4" && p.Ltf == "M15" {
			cp := p
			gotPair = &cp
			break
		}
	}
	if gotPair == nil || gotPair.BiasFilter != "bullish" || gotPair.HTFTypeFilter != "irl" {
		t.Fatalf("filter tidak tersimpan di matrix: %+v", gotPair)
	}

	// Toggle auto saja tanpa mengirim field filter harus mempertahankan filter lama.
	matrix2, err := svc.Set(context.Background(), "u-1", "acc-1", "XAUUSD", dto.UpdateTimeframeSwitchRequest{
		Strategy: "ila-2.0",
		Pairs:    []dto.TimeframeSwitchItem{{Htf: "H4", Ltf: "M15", Watch: true, Auto: false}},
	})
	if err != nil {
		t.Fatalf("Set toggle auto: %v", err)
	}
	for _, p := range matrix2.Groups[0].Akun[0].Pairs {
		if p.Htf == "H4" && p.Ltf == "M15" {
			if p.BiasFilter != "bullish" || p.HTFTypeFilter != "irl" {
				t.Fatalf("filter seharusnya tetap dipertahankan saat toggle auto, dapat: %+v", p)
			}
		}
	}
}
