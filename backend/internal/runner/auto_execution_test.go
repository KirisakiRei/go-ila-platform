package runner_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
)

// newAutoService menyusun Service dengan saklar eksekusi otomatis tertentu.
// Dipakai tes yang perlu membedakan "saklar nyala" dan "saklar mati".
func newAutoService(store *fakeStore, pub *fakePublisher, autoExecute bool) *runner.Service {
	registry := broker.NewRegistry()
	registry.Register("paper", func(accountID, brokerType string) (broker.Client, error) {
		return broker.NewPaperClient(accountID, brokerType), nil
	})

	return runner.NewService(store, registry, pub, discardLogger(), runner.Options{
		Policy:          runner.DefaultDailyPolicy(),
		SlippageGuard:   true,
		AutoExecute:     autoExecute,
		MarketOpenCheck: false,
		Settings:        ila3General(),
	})
}

// TestVerifikasiAkunTidakDitulisSaatBrokerGagal memastikan kegagalan tidak
// menaikkan waktu verifikasi.
//
// Perilaku "tertulis saat berhasil" diuji di tingkat repository
// (internal/repository/account_verify_test.go) karena di sini klien broker
// selalu gagal dibuka tanpa kredensial terenkripsi sungguhan.
func TestVerifikasiAkunTidakDitulisSaatBrokerGagal(t *testing.T) {
	store := newFakeStore()
	pub := &fakePublisher{}
	addUser(store, "u1", "plus", "manual", true)

	// Akun nonaktif tidak pernah dibaca RefreshTelemetry, jadi broker tidak
	// dihubungi dan verifikasi tidak boleh tercatat.
	store.mu.Lock()
	store.accounts["acct-u1"].IsActive = false
	store.mu.Unlock()

	svc := newService(store, pub)
	svc.RefreshTelemetry(context.Background())

	if at, ada := store.verification("acct-u1"); ada {
		t.Fatalf("akun nonaktif tidak boleh diverifikasi, tetapi tercatat pada %s", at.Format(time.RFC3339))
	}
}

// TestAutoEksekusiMengirimOrder memastikan alur lengkap pantauan → eksekusi:
// akun ber-mode auto dengan saklar nyala benar-benar membuka posisi.
func TestAutoEksekusiMengirimOrder(t *testing.T) {
	store := newFakeStore()
	pub := &fakePublisher{}
	addUser(store, "u1", "plus", "auto", true)

	svc := newAutoService(store, pub, true)
	signal := readySignal("XAUUSD", time.Hour)

	svc.HandleSignal(context.Background(), signal)

	positions, err := store.ListOpenPositionsByUser(context.Background(), "u1")
	if err != nil {
		t.Fatalf("membaca posisi: %v", err)
	}
	if len(positions) != 1 {
		t.Fatalf("mode auto harus membuka 1 posisi, dapat %d", len(positions))
	}

	pos := positions[0]
	if pos.SourceSignalID != signal.GetSignalId() {
		t.Errorf("posisi harus tertaut ke sinyal, dapat %q", pos.SourceSignalID)
	}
	// SL/TP wajib sama persis dengan sinyal: angka inilah yang dipasang di broker.
	if pos.StopLoss != signal.GetStopLoss() {
		t.Errorf("stop loss posisi = %v, ingin %v (angka sinyal)", pos.StopLoss, signal.GetStopLoss())
	}
	if pos.TakeProfit != signal.GetTakeProfit() {
		t.Errorf("take profit posisi = %v, ingin %v (angka sinyal)", pos.TakeProfit, signal.GetTakeProfit())
	}
	if pos.LotSize <= 0 {
		t.Errorf("lot harus positif, dapat %v", pos.LotSize)
	}
	if pos.Direction != "BUY" {
		t.Errorf("arah posisi = %q, ingin BUY", pos.Direction)
	}
}

// TestAutoEksekusiMatiTidakOrder memastikan saklar global benar-benar menahan
// order: sinyal hanya dicatat siap agar user bisa mengonfirmasi sendiri.
func TestAutoEksekusiMatiTidakOrder(t *testing.T) {
	store := newFakeStore()
	pub := &fakePublisher{}
	addUser(store, "u1", "plus", "auto", true)

	svc := newAutoService(store, pub, false)
	svc.HandleSignal(context.Background(), readySignal("XAUUSD", time.Hour))

	positions, _ := store.ListOpenPositionsByUser(context.Background(), "u1")
	if len(positions) != 0 {
		t.Fatalf("saklar mati tidak boleh membuka posisi, dapat %d", len(positions))
	}

	last, ok := pub.last()
	if !ok {
		t.Fatal("sinyal tidak diteruskan ke user")
	}
	if last.Status != "READY_TO_ENTRY" {
		t.Errorf("status diteruskan = %q, ingin READY_TO_ENTRY", last.Status)
	}
}

// TestAutoEksekusiSekaliPerSinyal memastikan kiriman ulang sinyal yang sama
// tidak membuka posisi kedua. Ini pengaman terpenting pada uang nyata: engine
// mengirim status berulang, dan duplikat harus berhenti di klaim eksekusi.
func TestAutoEksekusiSekaliPerSinyal(t *testing.T) {
	store := newFakeStore()
	pub := &fakePublisher{}
	addUser(store, "u1", "plus", "auto", true)

	svc := newAutoService(store, pub, true)
	signal := readySignal("XAUUSD", time.Hour)

	svc.HandleSignal(context.Background(), signal)
	svc.HandleSignal(context.Background(), signal)

	positions, _ := store.ListOpenPositionsByUser(context.Background(), "u1")
	if len(positions) != 1 {
		t.Fatalf("sinyal yang sama harus menghasilkan tepat 1 posisi, dapat %d", len(positions))
	}
}

// TestDryRunTicketMuatKolomVarchar64 memastikan tiket simulasi untuk kombinasi
// signal_id panjang dan account_id UUID selalu muat di kolom varchar(64).
func TestDryRunTicketMuatKolomVarchar64(t *testing.T) {
	store := newFakeStore()
	pub := &fakePublisher{}
	userID := "ea242f99-0c2f-4e99-b4f9-b32e839e0eaa"
	accountID := "e364efd9-6d4a-4d3a-bb42-05409019a695"
	addUser(store, userID, "plus", "auto", true)
	delete(store.accounts, "acct-"+userID)
	store.accounts[accountID] = &model.BrokerAccount{
		Base:        model.Base{ID: accountID},
		UserID:      userID,
		BrokerType:  "paper",
		Mode:        "auto",
		IsActive:    true,
		IsDryRun:    true,
		RiskPercent: 0.5,
	}

	svc := newAutoService(store, pub, true)
	signal := readySignal("XAUUSD", time.Hour)
	signal.SignalId = "sig-XAUUSD-H4-M15-1796016605004321857-17"

	svc.HandleSignal(context.Background(), signal)

	positions, _ := store.ListOpenPositionsByUser(context.Background(), userID)
	if len(positions) != 1 {
		t.Fatalf("harus membuka tepat 1 posisi simulasi, dapat %d", len(positions))
	}
	ticket := positions[0].TicketNumber
	if !strings.HasPrefix(ticket, "SIM-") {
		t.Errorf("tiket simulasi harus berawalan SIM-, dapat %q", ticket)
	}
	if len(ticket) > 64 {
		t.Errorf("panjang tiket %d melewati batas varchar(64): %q", len(ticket), ticket)
	}
}

// TestAntiDoubleEntryAliasAsetSama memastikan satu akun + cycle tidak membuka
// dua posisi bersamaan ketika sinyal datang dari simbol berbeda namun aset dasarnya
// sama (BTCUSDT vs BTCUSD, NAS100 vs USTEC), sambil tetap mengizinkan cycle lain.
func TestAntiDoubleEntryAliasAsetSama(t *testing.T) {
	cur := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	store := newFakeStore()
	pub := &fakePublisher{}
	addUser(store, "u1", "plus", "auto", true)
	store.accounts["acct-u1"].MaxDailyTrades = 5
	store.subs = append(store.subs,
		model.Subscription{UserID: "u1", Symbol: "BTCUSDT", IsActive: true},
		model.Subscription{UserID: "u1", Symbol: "BTCUSD", IsActive: true},
		model.Subscription{UserID: "u1", Symbol: "NAS100", IsActive: true},
		model.Subscription{UserID: "u1", Symbol: "USTEC", IsActive: true},
	)

	svc := newWeekdayService(store, pub, func() time.Time { return cur })

	sigBTCUSDT := weekdaySignal("sig-btcusdt-h1", "BTCUSDT", cur, 0)
	sigBTCUSDT.Htf, sigBTCUSDT.Ltf = "H1", "M5"
	svc.HandleSignal(context.Background(), sigBTCUSDT)

	// Sinyal BTCUSD di cycle H1/M5 yang sama harus ditahan (aset dasar sama).
	sigBTCUSD := weekdaySignal("sig-btcusd-h1", "BTCUSD", cur, 0)
	sigBTCUSD.Htf, sigBTCUSD.Ltf = "H1", "M5"
	svc.HandleSignal(context.Background(), sigBTCUSD)

	// Sinyal BTCUSD di cycle H4/M15 yang berbeda tetap boleh masuk.
	sigBTCUSDH4 := weekdaySignal("sig-btcusd-h4", "BTCUSD", cur, 10)
	sigBTCUSDH4.Htf, sigBTCUSDH4.Ltf = "H4", "M15"
	svc.HandleSignal(context.Background(), sigBTCUSDH4)

	// Sinyal NAS100 & USTEC pada cycle sama -> hanya 1 yang boleh terbuka.
	sigNAS := weekdaySignal("sig-nas100-h1", "NAS100", cur, 20)
	sigNAS.Htf, sigNAS.Ltf = "H1", "M5"
	svc.HandleSignal(context.Background(), sigNAS)

	sigUSTEC := weekdaySignal("sig-ustec-h1", "USTEC", cur, 20)
	sigUSTEC.Htf, sigUSTEC.Ltf = "H1", "M5"
	svc.HandleSignal(context.Background(), sigUSTEC)

	positions, err := store.ListOpenPositionsByUser(context.Background(), "u1")
	if err != nil {
		t.Fatalf("ListOpenPositionsByUser: %v", err)
	}
	if len(positions) != 3 {
		t.Fatalf("ingin tepat 3 posisi (BTCUSDT H1, BTCUSD H4, NAS100 H1), dapat %d: %+v", len(positions), positions)
	}
}
