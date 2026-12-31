package service

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

type fakeSignalLister struct {
	signals   []model.Signal
	radar     []model.Signal
	lastSince time.Time
}

func (f *fakeSignalLister) ListForUser(_ context.Context, _ string, since time.Time, _ int) ([]model.Signal, error) {
	f.lastSince = since
	return f.signals, nil
}

func (f *fakeSignalLister) ListRadarForUser(_ context.Context, _ string, _ int) ([]model.Signal, error) {
	return f.radar, nil
}

type fakePositionLister struct {
	positions []model.Position
}

func (f *fakePositionLister) ListByUser(_ context.Context, _ string, _ int) ([]model.Position, error) {
	return f.positions, nil
}
func (f *fakePositionLister) FindOpenByUser(_ context.Context, _ string) ([]model.Position, error) {
	var out []model.Position
	for _, p := range f.positions {
		if p.Status == model.PositionStatusOpen {
			out = append(out, p)
		}
	}
	return out, nil
}

type fakeUserSignalReader struct {
	status map[string]*model.UserSignal
}

func (f *fakeUserSignalReader) FindUserSignal(_ context.Context, _, signalID string) (*model.UserSignal, error) {
	if us, ok := f.status[signalID]; ok {
		return us, nil
	}
	return nil, apperror.ErrNotFound
}

func newSignal(signalID string, publishedAt, expiresAt time.Time) model.Signal {
	return model.Signal{
		SignalID:        signalID,
		Symbol:          "XAUUSD",
		StrategyVersion: "ila-2.0",
		Direction:       "BUY",
		EntryPrice:      4100,
		StopLoss:        4090,
		TakeProfit:      4130,
		Status:          model.SignalStatusReadyToEntry,
		PublishedAt:     publishedAt,
		ExpiresAt:       expiresAt,
	}
}

func newTradingServiceFor(t *testing.T, user *model.User, signals []model.Signal, now time.Time) TradingService {
	t.Helper()

	users := newFakeUserRepo()
	users.users[user.Email] = user

	svc := NewTradingService(
		users,
		&fakeSignalLister{signals: signals},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
	)
	svc.clock = func() time.Time { return now }
	return svc
}

// newTradingServiceRadar menyusun service dengan baris radar terpisah dari riwayat,
// meniru dua jalur baca yang sekarang dipakai produksi.
func newTradingServiceRadar(t *testing.T, user *model.User, riwayat, radar []model.Signal, now time.Time) TradingService {
	t.Helper()

	users := newFakeUserRepo()
	users.users[user.Email] = user

	svc := NewTradingService(
		users,
		&fakeSignalLister{signals: riwayat, radar: radar},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
	)
	svc.clock = func() time.Time { return now }
	return svc
}

// TestRadarTampilWalauRiwayatPenuh mengunci bug produksi: baris radar memakai ID
// tetap per slot, dan dulu ikut memakan jatah limit sehingga riwayat tidak pernah
// terkirim. Setelah dipisah, keduanya harus tetap tampil.
func TestRadarTampilWalauRiwayatPenuh(t *testing.T) {
	now := time.Date(2026, 11, 13, 8, 0, 0, 0, time.UTC)

	sig := newSignal("sig-1", now.Add(-5*time.Minute), now.Add(30*time.Minute))

	// Nilai waktu berbeda agar tidak tertukar dengan published_at slot lama.
	radar := newSignal("status-XAUUSD-H4-M15", now.Add(-96*time.Hour), now.Add(time.Hour))
	radar.Status = model.SignalStatusWaitHTFSweep
	radar.UpdatedAt = now.Add(-2 * time.Minute)

	svc := newTradingServiceRadar(t, newTestUser("basic"), []model.Signal{sig}, []model.Signal{radar}, now)

	list, err := svc.Signals(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("radar dan riwayat harus sama-sama tampil, dapat %d baris", len(list))
	}
	// Radar tetap di depan supaya urutan yang dikenal frontend tidak berubah.
	if list[0].SignalID != radar.SignalID {
		t.Fatalf("baris radar harus di urutan pertama, dapat %q", list[0].SignalID)
	}
}

// TestRadarPakaiWaktuUpdate memastikan tanggal radar yang ditampilkan adalah waktu
// gerak terakhirnya, bukan tanggal slot itu pertama kali dibuat.
func TestRadarPakaiWaktuUpdate(t *testing.T) {
	now := time.Date(2026, 11, 13, 8, 0, 0, 0, time.UTC)

	radar := newSignal("status-XAUUSD-H4-M15", now.Add(-96*time.Hour), now.Add(time.Hour))
	radar.Status = model.SignalStatusWaitHTFSweep
	radar.UpdatedAt = now.Add(-2 * time.Minute)

	svc := newTradingServiceRadar(t, newTestUser("basic"), nil, []model.Signal{radar}, now)

	list, err := svc.Signals(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("harus ada satu baris radar, dapat %d", len(list))
	}
	if !list[0].PublishedAt.Equal(radar.UpdatedAt) {
		t.Fatalf("waktu radar harus mengikuti updated_at, dapat %v", list[0].PublishedAt)
	}
}

// TestSinyalBiasaTetapPakaiWaktuTerbit memastikan sinyal sungguhan tidak ikut
// memakai updated_at, karena untuk sinyal biasa waktu terbitnya yang bermakna.
func TestSinyalBiasaTetapPakaiWaktuTerbit(t *testing.T) {
	now := time.Date(2026, 11, 13, 8, 0, 0, 0, time.UTC)

	sig := newSignal("sig-1", now.Add(-5*time.Minute), now.Add(30*time.Minute))
	sig.UpdatedAt = now.Add(-time.Minute)

	svc := newTradingServiceRadar(t, newTestUser("basic"), []model.Signal{sig}, nil, now)

	list, err := svc.Signals(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("harus ada satu sinyal, dapat %d", len(list))
	}
	if !list[0].PublishedAt.Equal(sig.PublishedAt) {
		t.Fatalf("sinyal biasa harus memakai published_at, dapat %v", list[0].PublishedAt)
	}
}

// TestFreeTanpaDelayLangsungTampil memastikan tier Free melihat sinyal real-time
// tanpa jeda sesuai Plan 30 (pembedaan ada di limit 1 pair & 2 cycle).
func TestFreeTanpaDelayLangsungTampil(t *testing.T) {
	now := time.Date(2026, 11, 6, 10, 0, 0, 0, time.UTC)
	signals := []model.Signal{newSignal("sig-1", now.Add(-5*time.Minute), now.Add(30*time.Minute))}

	svc := newTradingServiceFor(t, newTestUser("free"), signals, now)

	list, err := svc.Signals(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("sinyal Free seharusnya langsung tampil tanpa delay, dapat %d", len(list))
	}
	if list[0].Delayed {
		t.Error("sinyal Free tidak boleh bertanda delayed")
	}
}

// TestFreeRadarStatusTidakTertunda memastikan status pemantauan radar (WAIT_*)
// langsung tampil untuk pengguna Free tanpa tertunda.
func TestFreeRadarStatusTidakTertunda(t *testing.T) {
	now := time.Date(2026, 11, 6, 10, 0, 0, 0, time.UTC)
	radarSig := newSignal("sig-radar", now.Add(-time.Minute), now.Add(4*time.Minute))
	radarSig.Status = model.SignalStatusWaitHTFSweep

	svc := newTradingServiceFor(t, newTestUser("free"), []model.Signal{radarSig}, now)

	list, err := svc.Signals(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("status radar seharusnya langsung tampil untuk Free, dapat %d", len(list))
	}
	if list[0].Delayed {
		t.Error("status radar tidak boleh bertanda delayed")
	}
}

// TestBasicTanpaDelay memastikan tier berbayar melihat sinyal seketika.
func TestBasicTanpaDelay(t *testing.T) {
	now := time.Date(2026, 11, 6, 10, 0, 0, 0, time.UTC)
	signals := []model.Signal{newSignal("sig-1", now.Add(-10*time.Second), now.Add(30*time.Minute))}

	svc := newTradingServiceFor(t, newTestUser("basic"), signals, now)

	list, err := svc.Signals(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("sinyal Basic seharusnya langsung tampil, dapat %d", len(list))
	}
	if list[0].Delayed {
		t.Error("sinyal Basic tidak boleh bertanda delayed")
	}
}

// TestCanConfirmHanyaSaatSiap memastikan tombol konfirmasi mengikuti status.
func TestCanConfirmHanyaSaatSiap(t *testing.T) {
	now := time.Date(2026, 11, 6, 10, 0, 0, 0, time.UTC)
	signals := []model.Signal{newSignal("sig-1", now.Add(-time.Minute), now.Add(30*time.Minute))}

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("plus")

	svc := NewTradingService(
		users,
		&fakeSignalLister{signals: signals},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{
			"sig-1": {SignalID: "sig-1", UserID: userIDTest, Status: model.SignalStatusSkipped},
		}},
	)
	svc.clock = func() time.Time { return now }

	list, err := svc.Signals(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("jumlah sinyal=%d, want 1", len(list))
	}
	if list[0].CanConfirm {
		t.Error("sinyal yang sudah dilewati tidak boleh bisa dikonfirmasi")
	}
}

// TestCanConfirmUntukPenahananYangBisaManual memastikan sinyal tertahan posisi
// terbuka atau kuota harian tetap membuka tombol eksekusi manual selama belum
// kedaluwarsa, sementara penolakan non-override (seperti slippage) tetap mati.
func TestCanConfirmUntukPenahananYangBisaManual(t *testing.T) {
	now := time.Date(2026, 11, 6, 10, 0, 0, 0, time.UTC)
	signals := []model.Signal{
		newSignal("sig-open", now.Add(-time.Minute), now.Add(30*time.Minute)),
		newSignal("sig-slip", now.Add(-time.Minute), now.Add(30*time.Minute)),
		newSignal("sig-exp", now.Add(-2*time.Hour), now.Add(-time.Minute)),
	}
	signals[0].Symbol = "XAUUSD"
	signals[1].Symbol = "EURUSD"
	signals[2].Symbol = "GBPUSD"

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("plus")

	svc := NewTradingService(
		users,
		&fakeSignalLister{signals: signals},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{
			"sig-open": {
				SignalID:     "sig-open",
				UserID:       userIDTest,
				Status:       model.SignalStatusRejected,
				RejectReason: "Masih ada posisi terbuka. Tunggu sampai ditutup.",
			},
			"sig-slip": {
				SignalID:     "sig-slip",
				UserID:       userIDTest,
				Status:       model.SignalStatusRejected,
				RejectReason: "Harga sudah bergerak terlalu jauh dari level entry.",
			},
			"sig-exp": {
				SignalID:     "sig-exp",
				UserID:       userIDTest,
				Status:       model.SignalStatusRejected,
				RejectReason: "Masih ada posisi terbuka. Tunggu sampai ditutup.",
			},
		}},
	)
	svc.clock = func() time.Time { return now }

	list, err := svc.Signals(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	byID := map[string]bool{}
	for _, item := range list {
		byID[item.SignalID] = item.CanConfirm
	}
	if !byID["sig-open"] {
		t.Error("sinyal tertahan posisi terbuka yang masih aktif harus memiliki CanConfirm=true")
	}
	if byID["sig-slip"] {
		t.Error("sinyal tertahan slippage tidak boleh memiliki CanConfirm=true")
	}
	if byID["sig-exp"] {
		t.Error("sinyal kedaluwarsa tidak boleh memiliki CanConfirm=true")
	}
}

func TestPositionsMapping(t *testing.T) {
	now := time.Date(2026, 11, 6, 10, 0, 0, 0, time.UTC)

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("basic")

	positions := &fakePositionLister{positions: []model.Position{
		{
			Base:   model.Base{ID: "pos-1"},
			Symbol: "XAUUSD", Direction: "BUY",
			TicketNumber: "W1", LotSize: 0.06, OpenPrice: 4100,
			Status: model.PositionStatusOpen, OpenedAt: now,
		},
	}}

	svc := NewTradingService(users, &fakeSignalLister{}, positions, &fakeUserSignalReader{})

	list, err := svc.Positions(context.Background(), userIDTest, 0)
	if err != nil {
		t.Fatalf("positions: %v", err)
	}
	if len(list) != 1 || list[0].TicketNumber != "W1" {
		t.Fatalf("posisi tidak sesuai: %+v", list)
	}
}

func TestSignalsMenyembunyikanSetupDiLuarFilterCycleDanPertahankanPosisi(t *testing.T) {
	now := time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("plus")

	accounts := &fakeStrategyLister{
		accounts: []model.BrokerAccount{
			{Base: model.Base{ID: "acc-1"}, UserID: userIDTest, Label: "MT5 Utama", IsActive: true},
		},
	}
	tfRepo := &fakeTimeframeRepo{
		rows: []model.AccountPairTimeframe{
			{
				BrokerAccountID: "acc-1",
				UserID:          userIDTest,
				Symbol:          "XAUUSD",
				Strategy:        "ila-2.0",
				Htf:             "H4",
				Ltf:             "M15",
				IsWatch:         true,
				IsAuto:          true,
				BiasFilter:      model.BiasFilterBullish,
				HTFTypeFilter:   model.HTFTypeFilterIRL,
			},
		},
	}

	radarBearishERL := newSignal("status-XAUUSD-H4-M15", now.Add(-10*time.Minute), now.Add(time.Hour))
	radarBearishERL.Htf, radarBearishERL.Ltf = "4H", "15M"
	radarBearishERL.Status = model.SignalStatusWaitLTFCISD
	radarBearishERL.Direction = "SELL"
	radarBearishERL.HtfSweepJSON = `{"detected":true,"direction":"BEARISH","details":"Swing High 4H: C2 valid"}`

	sigMatch := newSignal("sig-match-buy-irl", now.Add(-5*time.Minute), now.Add(30*time.Minute))
	sigMatch.Htf, sigMatch.Ltf = "H4", "M15"
	sigMatch.Direction = "BUY"
	sigMatch.HtfSweepJSON = `{"detected":true,"direction":"BULLISH","fvg":{"type":"BISI","top":3805,"bottom":3800},"details":"BISI H4"}`

	sigBlocked := newSignal("sig-blocked-buy-erl", now.Add(-6*time.Minute), now.Add(30*time.Minute))
	sigBlocked.Htf, sigBlocked.Ltf = "H4", "M15"
	sigBlocked.Direction = "BUY"
	sigBlocked.EntryPrice = 3812
	sigBlocked.HtfSweepJSON = `{"detected":true,"direction":"BULLISH","details":"Swing Low H4"}`

	// Sinyal lama SELL ERL yang sudah punya posisi tereksekusi tetap harus muncul di riwayat.
	sigExecuted := newSignal("sig-old-executed", now.Add(-20*time.Minute), now.Add(-5*time.Minute))
	sigExecuted.Htf, sigExecuted.Ltf = "H4", "M15"
	sigExecuted.Direction = "SELL"
	sigExecuted.EntryPrice = 3790
	sigExecuted.HtfSweepJSON = `{"detected":true,"direction":"BEARISH","details":"Swing High H4"}`

	positions := &fakePositionLister{
		positions: []model.Position{{
			Base:           model.Base{ID: "pos-old"},
			SourceSignalID: "sig-old-executed",
			Symbol:         "XAUUSD",
			Direction:      "SELL",
			Status:         model.PositionStatusClosedTP,
			OpenedAt:       now.Add(-20 * time.Minute),
		}},
	}

	svc := NewTradingService(
		users,
		&fakeSignalLister{
			signals: []model.Signal{sigMatch, sigBlocked, sigExecuted},
			radar:   []model.Signal{radarBearishERL},
		},
		positions,
		&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
	).WithTimeframeFilter(tfRepo, accounts).Build()

	list, err := svc.Signals(context.Background(), userIDTest, 50)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	gotIDs := make(map[string]bool, len(list))
	for _, item := range list {
		gotIDs[item.SignalID] = true
	}
	if gotIDs["status-XAUUSD-H4-M15"] {
		t.Error("radar Bearish ERL seharusnya disembunyikan oleh filter Bullish+IRL")
	}
	if gotIDs["sig-blocked-buy-erl"] {
		t.Error("sinyal BUY ERL seharusnya disembunyikan oleh filter Bullish+IRL")
	}
	if !gotIDs["sig-match-buy-irl"] {
		t.Error("sinyal BUY IRL seharusnya tampil")
	}
	if !gotIDs["sig-old-executed"] {
		t.Error("sinyal yang sudah menjadi posisi tereksekusi harus tetap tampil")
	}
}

func TestCanConfirmSaatBaruAktifkanCycleSetelahSinyalTerbit(t *testing.T) {
	now := time.Now().UTC()
	sig := newSignal("sig-w-h4-late-watch", now.Add(-30*time.Minute), now.Add(3*time.Hour))
	sig.Htf = "W"
	sig.Ltf = "H4"
	sig.Direction = "SELL"

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("pioneer")

	tfRepo := &fakeTimeframeRepo{
		rows: []model.AccountPairTimeframe{
			{
				BrokerAccountID: "acct-cent",
				UserID:          userIDTest,
				Symbol:          "XAUUSD",
				Strategy:        "ila-2.0",
				Htf:             "W",
				Ltf:             "H4",
				IsWatch:         true,
				IsAuto:          true,
				BiasFilter:      model.BiasFilterBoth,
				HTFTypeFilter:   model.HTFTypeFilterBoth,
			},
		},
	}
	accounts := &fakeStrategyLister{
		accounts: []model.BrokerAccount{
			{Base: model.Base{ID: "acct-cent"}, UserID: userIDTest, IsActive: true, IsFrozen: false},
		},
	}

	svc := NewTradingService(
		users,
		&fakeSignalLister{signals: []model.Signal{sig}},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
	).WithTimeframeFilter(tfRepo, accounts).Build()

	list, err := svc.Signals(context.Background(), userIDTest, 20)
	if err != nil {
		t.Fatalf("signals: %v", err)
	}
	if len(list) != 1 || !list[0].CanConfirm {
		t.Fatalf("sinyal aktif tanpa user_signal dengan akun aktif di cycle yang sama harus CanConfirm=true, dapat %+v", list)
	}

	// User tanpa akun broker nyata (hanya scope pantauan gratis) tetap tidak boleh CanConfirm.
	tfRepoFree := &fakeTimeframeRepo{
		rows: []model.AccountPairTimeframe{
			{
				BrokerAccountID: model.UserWatchScopeID(userIDTest),
				UserID:          userIDTest,
				Symbol:          "XAUUSD",
				Strategy:        "ila-2.0",
				Htf:             "W",
				Ltf:             "H4",
				IsWatch:         true,
			},
		},
	}
	svcFree := NewTradingService(
		users,
		&fakeSignalLister{signals: []model.Signal{sig}},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
	).WithTimeframeFilter(tfRepoFree, &fakeStrategyLister{}).Build()

	listFree, err := svcFree.Signals(context.Background(), userIDTest, 20)
	if err != nil {
		t.Fatalf("signals free: %v", err)
	}
	if len(listFree) != 1 || listFree[0].CanConfirm {
		t.Fatalf("user tanpa akun broker nyata tidak boleh CanConfirm=true, dapat %+v", listFree)
	}

	// Fallback resolver di approveService juga harus menemukan akun aktif yang cocok saat user_signal belum ada.
	appSvc := &approveService{
		users:      &fakeUserSignalReader{status: map[string]*model.UserSignal{}},
		timeframes: tfRepo,
		accounts:   accounts,
	}
	if gotAcc := appSvc.resolveAccountID(context.Background(), userIDTest, &sig, ""); gotAcc != "acct-cent" {
		t.Fatalf("resolveAccountID fallback = %q, ingin acct-cent", gotAcc)
	}
}

func TestSignalsBlokirILA3UntukFreeBasicDanSaatUnderDev(t *testing.T) {
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	sigILA2 := newSignal("sig-ila2", now.Add(-5*time.Minute), now.Add(30*time.Minute))
	sigILA2.StrategyVersion = "ila-2.0"

	sigILA3 := newSignal("sig-ila3", now.Add(-4*time.Minute), now.Add(30*time.Minute))
	sigILA3.StrategyVersion = "ila-3.0"
	sigILA3.Htf, sigILA3.Ltf = "M15", "M1"

	radarILA3 := newSignal("status-XAUUSD-M15-M1", now.Add(-2*time.Minute), now.Add(time.Hour))
	radarILA3.StrategyVersion = "ila-3.0"
	radarILA3.Status = model.SignalStatusWaitILA3CISD
	radarILA3.Htf, radarILA3.Ltf = "M15", "M1"

	for _, tier := range []string{"free", "basic"} {
		svc := newTradingServiceRadar(t, newTestUser(tier), []model.Signal{sigILA2, sigILA3}, []model.Signal{radarILA3}, now)
		list, err := svc.Signals(context.Background(), userIDTest, 50)
		if err != nil {
			t.Fatalf("tier %s signals: %v", tier, err)
		}
		for _, item := range list {
			if item.StrategyVersion == "ila-3.0" {
				t.Fatalf("tier %s tidak boleh menerima sinyal/radar ila-3.0, dapat %+v", tier, item)
			}
		}
		if len(list) != 1 || list[0].SignalID != "sig-ila2" {
			t.Fatalf("tier %s seharusnya tetap menerima sig-ila2, dapat %+v", tier, list)
		}
	}

	// Tier Plus menerima ILA 3.0 saat mode pengembangan mati, dan ditahan saat mode pengembangan aktif.
	for _, tier := range []string{"plus", "pioneer"} {
		svc := newTradingServiceRadar(t, newTestUser(tier), []model.Signal{sigILA2, sigILA3}, []model.Signal{radarILA3}, now)
		list, err := svc.Signals(context.Background(), userIDTest, 50)
		if err != nil {
			t.Fatalf("tier %s signals: %v", tier, err)
		}
		if len(list) != 3 {
			t.Fatalf("tier %s harus menerima 3 item (ila-2.0 + ila-3.0 + radar), dapat %d", tier, len(list))
		}
	}

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("plus")
	svcUnderDev := NewTradingService(
		users,
		&fakeSignalLister{signals: []model.Signal{sigILA2, sigILA3}, radar: []model.Signal{radarILA3}},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
	).WithILA3UnderDev(func(context.Context) bool { return true })
	svcUnderDev.clock = func() time.Time { return now }

	listDev, err := svcUnderDev.Build().Signals(context.Background(), userIDTest, 50)
	if err != nil {
		t.Fatalf("under dev signals: %v", err)
	}
	if len(listDev) != 1 || listDev[0].SignalID != "sig-ila2" {
		t.Fatalf("saat ILA3_UNDER_DEVELOPMENT aktif, ila-3.0 wajib disembunyikan untuk Plus, dapat %+v", listDev)
	}

	// Pioneer tanpa allowlist juga wajib disembunyikan saat ILA3_UNDER_DEVELOPMENT aktif.
	pioneerBlockedUsers := newFakeUserRepo()
	pioneerBlockedUsers.users["u1@contoh.id"] = newTestUser("pioneer")
	svcPioneerBlocked := NewTradingService(
		pioneerBlockedUsers,
		&fakeSignalLister{signals: []model.Signal{sigILA2, sigILA3}, radar: []model.Signal{radarILA3}},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
	).WithILA3UnderDev(func(context.Context) bool { return true })
	svcPioneerBlocked.clock = func() time.Time { return now }
	listPioneerBlocked, err := svcPioneerBlocked.Build().Signals(context.Background(), userIDTest, 50)
	if err != nil {
		t.Fatalf("pioneer non-beta under dev signals: %v", err)
	}
	if len(listPioneerBlocked) != 1 || listPioneerBlocked[0].SignalID != "sig-ila2" {
		t.Fatalf("Pioneer tanpa allowlist wajib disembunyikan ila-3.0 saat under dev, dapat %+v", listPioneerBlocked)
	}

	// Pengguna allowlist beta dan Admin/Superadmin tetap melihat sinyal & radar ILA 3.0 saat mode pengembangan aktif.
	for _, tc := range []struct {
		name string
		user *model.User
	}{
		{"pioneer-beta", func() *model.User { u := newTestUser("pioneer"); u.ILA3BetaAllowed = true; return u }()},
		{"plus-beta", func() *model.User { u := newTestUser("plus"); u.ILA3BetaAllowed = true; return u }()},
		{"admin", func() *model.User { u := newTestUser("plus"); u.Role = "admin"; return u }()},
		{"superadmin", func() *model.User { u := newTestUser("free"); u.Role = "superadmin"; return u }()},
	} {
		bypassUsers := newFakeUserRepo()
		bypassUsers.users["u1@contoh.id"] = tc.user
		svcBypass := NewTradingService(
			bypassUsers,
			&fakeSignalLister{signals: []model.Signal{sigILA2, sigILA3}, radar: []model.Signal{radarILA3}},
			&fakePositionLister{},
			&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
		).WithILA3UnderDev(func(context.Context) bool { return true })
		svcBypass.clock = func() time.Time { return now }

		listBypass, bypassErr := svcBypass.Build().Signals(context.Background(), userIDTest, 50)
		if bypassErr != nil {
			t.Fatalf("%s under dev signals: %v", tc.name, bypassErr)
		}
		if len(listBypass) != 3 {
			t.Fatalf("%s harus tetap melihat 3 item saat ILA3_UNDER_DEVELOPMENT aktif, dapat %d", tc.name, len(listBypass))
		}
	}
}

func TestApproveService_MultiAccountSkipsRejectedAccountAndHonorsExplicit(t *testing.T) {
	now := time.Now().UTC()
	sig := model.Signal{
		SignalID:        "sig-multi-acc",
		Symbol:          "BTCUSDT",
		StrategyVersion: "ila-2.0",
		Htf:             "H1",
		Ltf:             "M5",
		Direction:       "BUY",
		EntryPrice:      67000,
		StopLoss:        66500,
		TakeProfit:      68000,
		RiskReward:      2.0,
		Status:          "READY_TO_ENTRY",
		PublishedAt:     now.Add(-time.Minute),
		ExpiresAt:       now.Add(15 * time.Minute),
	}
	accounts := &fakeStrategyLister{
		accounts: []model.BrokerAccount{
			{Base: model.Base{ID: "acct-broken"}, UserID: userIDTest, BrokerType: "matchtrader", Mode: "auto", IsActive: true},
			{Base: model.Base{ID: "acct-ok"}, UserID: userIDTest, BrokerType: "binance_futures", Mode: "manual", IsActive: true},
		},
	}
	tfRepo := &fakeTimeframeRepo{
		rows: []model.AccountPairTimeframe{
			{BrokerAccountID: "acct-broken", UserID: userIDTest, Symbol: "BTCUSDT", Strategy: "ila-2.0", Htf: "H1", Ltf: "M5", IsWatch: true},
			{BrokerAccountID: "acct-ok", UserID: userIDTest, Symbol: "BTCUSDT", Strategy: "ila-2.0", Htf: "H1", Ltf: "M5", IsWatch: true},
		},
	}
	userSignals := &fakeUserSignalReader{
		status: map[string]*model.UserSignal{
			sig.SignalID: {
				UserID:          userIDTest,
				SignalID:        sig.SignalID,
				BrokerAccountID: "acct-broken",
				Status:          "REJECTED",
				RejectReason:    "broker 401 unauthorized",
			},
		},
	}

	appSvc := &approveService{
		users:      userSignals,
		timeframes: tfRepo,
		accounts:   accounts,
		clock:      func() time.Time { return now },
	}

	// Tanpa explicit accountID, resolver otomatis melewati acct-broken yang REJECTED dan memilih acct-ok.
	if got := appSvc.resolveAccountID(context.Background(), userIDTest, &sig, ""); got != "acct-ok" {
		t.Fatalf("resolveAccountID = %q, ingin acct-ok (skip akun broken)", got)
	}
	// Explicit choice ke acct-ok selalu diprioritaskan.
	if got := appSvc.resolveAccountID(context.Background(), userIDTest, &sig, "acct-ok"); got != "acct-ok" {
		t.Fatalf("resolveAccountID explicit = %q, ingin acct-ok", got)
	}
	// blockedReason untuk acct-ok tidak boleh mewarisi penolakan milik acct-broken.
	if reason := appSvc.blockedReason(context.Background(), userIDTest, &sig, "acct-ok"); reason != "" {
		t.Fatalf("blockedReason untuk acct-ok seharusnya kosong, dapat %q", reason)
	}

	// TradingService juga harus mengisi EligibleAccountIDs dan tetap CanConfirm=true walau satu akun REJECTED.
	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("pioneer")
	tradingSvc := NewTradingService(
		users,
		&fakeSignalLister{signals: []model.Signal{sig}},
		&fakePositionLister{},
		userSignals,
	).WithTimeframeFilter(tfRepo, accounts).Build()

	list, err := tradingSvc.Signals(context.Background(), userIDTest, 10)
	if err != nil {
		t.Fatalf("Signals: %v", err)
	}
	if len(list) != 1 || !list[0].CanConfirm {
		t.Fatalf("sinyal dengan akun eligible lain harus tetap CanConfirm=true, dapat %+v", list)
	}
	if len(list[0].EligibleAccountIDs) != 2 {
		t.Fatalf("EligibleAccountIDs = %v, ingin 2 akun", list[0].EligibleAccountIDs)
	}
}

func TestSignalsTidakMenimpaStatusExpiredDenganUserSignalReady(t *testing.T) {
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)

	// Kasus 1: signal induk sudah EXPIRED oleh ExpireStaleSignals, tetapi user_signal masih READY_TO_ENTRY.
	sigExpired := newSignal("sig-expired-db", now.Add(-12*time.Hour), now.Add(-10*time.Hour))
	sigExpired.Symbol = "XAUUSD"
	sigExpired.Status = model.SignalStatusExpired

	// Kasus 2: signal induk masih READY_TO_ENTRY di DB, tetapi ExpiresAt sudah lewat (sebelum cron sweep jalan).
	sigPastDue := newSignal("sig-past-due", now.Add(-30*time.Minute), now.Add(-2*time.Minute))
	sigPastDue.Symbol = "EURUSD"
	sigPastDue.Status = model.SignalStatusReadyToEntry

	// Kasus 3: signal induk sudah CANCELLED sebelum ExpiresAt, sementara user_signal masih OPPORTUNITY.
	sigCancelled := newSignal("sig-cancelled", now.Add(-10*time.Minute), now.Add(20*time.Minute))
	sigCancelled.Symbol = "GBPUSD"
	sigCancelled.Status = model.SignalStatusCancelled

	// Kasus 4: signal aktif yang masih valid harus tetap READY_TO_ENTRY & CanConfirm=true.
	sigActive := newSignal("sig-still-active", now.Add(-2*time.Minute), now.Add(15*time.Minute))
	sigActive.Symbol = "USDJPY"
	sigActive.Status = model.SignalStatusReadyToEntry

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("pioneer")
	userSignals := &fakeUserSignalReader{
		status: map[string]*model.UserSignal{
			sigExpired.SignalID:   {UserID: userIDTest, SignalID: sigExpired.SignalID, Status: model.SignalStatusReadyToEntry},
			sigPastDue.SignalID:   {UserID: userIDTest, SignalID: sigPastDue.SignalID, Status: model.SignalStatusReadyToEntry},
			sigCancelled.SignalID: {UserID: userIDTest, SignalID: sigCancelled.SignalID, Status: model.SignalStatusOpportunity},
			sigActive.SignalID:    {UserID: userIDTest, SignalID: sigActive.SignalID, Status: model.SignalStatusReadyToEntry},
		},
	}

	svc := NewTradingService(
		users,
		&fakeSignalLister{signals: []model.Signal{sigExpired, sigPastDue, sigCancelled, sigActive}},
		&fakePositionLister{},
		userSignals,
	)
	svc.clock = func() time.Time { return now }

	list, err := svc.Build().Signals(context.Background(), userIDTest, 20)
	if err != nil {
		t.Fatalf("Signals: %v", err)
	}

	byID := make(map[string]dto.SignalResponse, len(list))
	for _, item := range list {
		byID[item.SignalID] = item
	}

	if got := byID[sigExpired.SignalID]; got.Status != model.SignalStatusExpired || got.CanConfirm {
		t.Fatalf("sigExpired harus tetap EXPIRED & CanConfirm=false, dapat %+v", got)
	}
	if got := byID[sigPastDue.SignalID]; got.Status != model.SignalStatusExpired || got.CanConfirm {
		t.Fatalf("sigPastDue harus menjadi EXPIRED & CanConfirm=false, dapat %+v", got)
	}
	if got := byID[sigCancelled.SignalID]; got.Status != model.SignalStatusCancelled || got.CanConfirm {
		t.Fatalf("sigCancelled harus tetap CANCELLED & CanConfirm=false, dapat %+v", got)
	}
	if got := byID[sigActive.SignalID]; got.Status != model.SignalStatusReadyToEntry || !got.CanConfirm {
		t.Fatalf("sigActive harus tetap READY_TO_ENTRY & CanConfirm=true, dapat %+v", got)
	}
}

func TestSignalsMemisahkanIsWatchedAntaraILA2DanILA3(t *testing.T) {
	now := time.Date(2026, 12, 31, 14, 0, 0, 0, time.UTC)

	sigILA2 := newSignal("sig-ustec-ila2", now.Add(-2*time.Minute), now.Add(15*time.Minute))
	sigILA2.Symbol = "USTEC"
	sigILA2.StrategyVersion = "ila-2.0"
	sigILA2.Htf, sigILA2.Ltf = "H1", "M5"
	sigILA2.Status = model.SignalStatusReadyToEntry

	sigILA3 := newSignal("sig-ustec-ila3", now.Add(-2*time.Minute), now.Add(15*time.Minute))
	sigILA3.Symbol = "USTEC"
	sigILA3.StrategyVersion = "ila-3.0"
	sigILA3.Htf, sigILA3.Ltf = "H4", "M15"
	sigILA3.Status = model.SignalStatusReadyToEntry

	radarILA3 := newSignal("status-USTEC-H4-M15-ila3", now.Add(-1*time.Minute), now.Add(time.Hour))
	radarILA3.Symbol = "USTEC"
	radarILA3.StrategyVersion = "ila-3.0"
	radarILA3.Htf, radarILA3.Ltf = "H4", "M15"
	radarILA3.Status = model.SignalStatusWaitILA3CISD

	accounts := &fakeStrategyLister{
		accounts: []model.BrokerAccount{
			{Base: model.Base{ID: "acct-1"}, UserID: userIDTest, BrokerType: "mt5", Mode: "auto", IsActive: true},
		},
	}
	// User hanya memantau USTEC pada ILA 2.0 (H1/M5); semua cycle ILA 3.0 OFF.
	tfRepo := &fakeTimeframeRepo{
		rows: []model.AccountPairTimeframe{
			{BrokerAccountID: "acct-1", UserID: userIDTest, Symbol: "USTEC", Strategy: "ila-2.0", Htf: "H1", Ltf: "M5", IsWatch: true},
			{BrokerAccountID: "acct-1", UserID: userIDTest, Symbol: "USTEC", Strategy: "ila-3.0", Htf: "H4", Ltf: "M15", IsWatch: false},
		},
	}

	users := newFakeUserRepo()
	users.users["u1@contoh.id"] = newTestUser("pioneer")
	svc := NewTradingService(
		users,
		&fakeSignalLister{signals: []model.Signal{sigILA2, sigILA3}, radar: []model.Signal{radarILA3}},
		&fakePositionLister{},
		&fakeUserSignalReader{status: map[string]*model.UserSignal{}},
	).WithTimeframeFilter(tfRepo, accounts)
	svc.clock = func() time.Time { return now }

	list, err := svc.Build().Signals(context.Background(), userIDTest, 20)
	if err != nil {
		t.Fatalf("Signals: %v", err)
	}

	byID := make(map[string]dto.SignalResponse, len(list))
	for _, item := range list {
		byID[item.SignalID] = item
	}

	if got := byID[sigILA2.SignalID]; !got.IsWatched || !got.CanConfirm {
		t.Fatalf("sigILA2 yang dipantau harus IsWatched=true & CanConfirm=true, dapat %+v", got)
	}
	if got := byID[sigILA3.SignalID]; got.IsWatched || got.CanConfirm {
		t.Fatalf("sigILA3 yang OFF harus IsWatched=false & CanConfirm=false, dapat %+v", got)
	}
	if got, ok := byID[radarILA3.SignalID]; ok && got.IsWatched {
		t.Fatalf("radarILA3 yang OFF harus IsWatched=false, dapat %+v", got)
	}
}

func TestSignalsPotongRiwayatSebelumUserBergabungAtauLaunch(t *testing.T) {
	launchAt := time.Date(2026, 12, 31, 17, 0, 0, 0, time.UTC) // 00:00 WIB 01 Jan 2027
	now := launchAt.Add(30 * time.Minute)

	sigBeforePreReg := newSignal("sig-old-dec24", launchAt.Add(-7*24*time.Hour), launchAt.Add(-6*24*time.Hour))
	sigDuringPreReg := newSignal("sig-prereg-dec30", launchAt.Add(-24*time.Hour), launchAt.Add(-23*time.Hour))
	sigAfterLaunch := newSignal("sig-after-launch", launchAt.Add(5*time.Minute), launchAt.Add(45*time.Minute))

	// Baris radar live punya PublishedAt lama tetapi harus tetap tampil agar layar Radar tidak kosong.
	radarLive := newSignal("status-FOREXCOM:XAUUSD-H4-M15", launchAt.Add(-72*time.Hour), now.Add(time.Hour))
	radarLive.Status = model.SignalStatusWaitHTFSweep
	radarLive.UpdatedAt = now.Add(-1 * time.Minute)

	allSignals := []model.Signal{sigBeforePreReg, sigDuringPreReg, sigAfterLaunch}
	launchFn := func(context.Context) (time.Time, bool) { return launchAt, true }

	t.Run("user pre_register mulai bersih sejak LAUNCH_AT dan tetap melihat radar live", func(t *testing.T) {
		u := newTestUser("plus")
		u.Base.CreatedAt = launchAt.Add(-5 * 24 * time.Hour)
		u.RegistrationSource = model.RegistrationSourcePreRegister

		users := newFakeUserRepo()
		users.users[u.Email] = u
		lister := &fakeSignalLister{signals: allSignals, radar: []model.Signal{radarLive}}

		svc := NewTradingService(users, lister, &fakePositionLister{}, &fakeUserSignalReader{status: map[string]*model.UserSignal{}}).
			WithLaunchAt(launchFn)
		svc.clock = func() time.Time { return now }

		list, err := svc.Build().Signals(context.Background(), userIDTest, 50)
		if err != nil {
			t.Fatalf("Signals: %v", err)
		}
		if !lister.lastSince.Equal(launchAt) {
			t.Fatalf("since = %v, ingin %v", lister.lastSince, launchAt)
		}
		if len(list) != 2 {
			t.Fatalf("ingin 2 item (radar live + sigAfterLaunch), dapat %d: %+v", len(list), list)
		}
		gotIDs := map[string]bool{list[0].SignalID: true, list[1].SignalID: true}
		if !gotIDs[radarLive.SignalID] || !gotIDs[sigAfterLaunch.SignalID] {
			t.Fatalf("item tidak sesuai: %+v", gotIDs)
		}
	})

	t.Run("user public baru mulai bersih sejak CreatedAt", func(t *testing.T) {
		signupAt := launchAt.Add(15 * time.Minute)
		u := newTestUser("free")
		u.Base.CreatedAt = signupAt
		u.RegistrationSource = model.RegistrationSourcePublic

		users := newFakeUserRepo()
		users.users[u.Email] = u
		lister := &fakeSignalLister{signals: allSignals, radar: []model.Signal{radarLive}}

		svc := NewTradingService(users, lister, &fakePositionLister{}, &fakeUserSignalReader{status: map[string]*model.UserSignal{}}).
			WithLaunchAt(launchFn)
		svc.clock = func() time.Time { return now }

		list, err := svc.Build().Signals(context.Background(), userIDTest, 50)
		if err != nil {
			t.Fatalf("Signals: %v", err)
		}
		if !lister.lastSince.Equal(signupAt) {
			t.Fatalf("since = %v, ingin %v", lister.lastSince, signupAt)
		}
		// sigAfterLaunch terbit sebelum signupAt, jadi hanya radarLive yang tampil.
		if len(list) != 1 || list[0].SignalID != radarLive.SignalID {
			t.Fatalf("ingin hanya radarLive, dapat %+v", list)
		}
	})

	t.Run("admin dikecualikan dan tetap melihat seluruh riwayat", func(t *testing.T) {
		u := newTestUser("plus")
		u.Role = "admin"
		u.Base.CreatedAt = now
		u.RegistrationSource = model.RegistrationSourcePreRegister

		users := newFakeUserRepo()
		users.users[u.Email] = u
		lister := &fakeSignalLister{signals: allSignals, radar: []model.Signal{radarLive}}

		svc := NewTradingService(users, lister, &fakePositionLister{}, &fakeUserSignalReader{status: map[string]*model.UserSignal{}}).
			WithLaunchAt(launchFn)
		svc.clock = func() time.Time { return now }

		list, err := svc.Build().Signals(context.Background(), userIDTest, 50)
		if err != nil {
			t.Fatalf("Signals: %v", err)
		}
		if len(list) != 4 {
			t.Fatalf("admin harus melihat semua 4 item, dapat %d", len(list))
		}
	})
}
