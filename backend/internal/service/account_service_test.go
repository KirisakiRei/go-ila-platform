package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"ila/backend/internal/ctraderapi"
	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
	"ila/backend/pkg/cryptox"
)

// --- Tiruan penyimpanan -----------------------------------------------------

type fakeAccountRepo struct {
	accounts map[string]*model.BrokerAccount
	seq      int
}

func (f *fakeAccountRepo) Create(_ context.Context, account *model.BrokerAccount) error {
	f.seq++
	account.ID = "acc-" + string(rune('0'+f.seq))
	f.accounts[account.ID] = account
	return nil
}
func (f *fakeAccountRepo) FindByID(_ context.Context, id string) (*model.BrokerAccount, error) {
	a, ok := f.accounts[id]
	if !ok {
		return nil, errors.New("tidak ditemukan")
	}
	copy := *a
	return &copy, nil
}
func (f *fakeAccountRepo) ListByUser(_ context.Context, userID string) ([]model.BrokerAccount, error) {
	var out []model.BrokerAccount
	for _, a := range f.accounts {
		if a.UserID == userID {
			out = append(out, *a)
		}
	}
	return out, nil
}
func (f *fakeAccountRepo) CountActiveByUser(_ context.Context, userID string) (int64, error) {
	var n int64
	for _, a := range f.accounts {
		if a.UserID == userID && a.IsActive {
			n++
		}
	}
	return n, nil
}
func (f *fakeAccountRepo) Update(_ context.Context, account *model.BrokerAccount) error {
	f.accounts[account.ID] = account
	return nil
}
func (f *fakeAccountRepo) Delete(_ context.Context, id string) error {
	if _, ok := f.accounts[id]; !ok {
		return apperror.ErrNotFound
	}
	delete(f.accounts, id)
	return nil
}

type fakeCredRepo struct {
	creds map[string]*model.Credential
}

func (f *fakeCredRepo) Upsert(_ context.Context, c *model.Credential) error {
	f.creds[c.BrokerAccountID] = c
	return nil
}
func (f *fakeCredRepo) FindByAccount(_ context.Context, id string) (*model.Credential, error) {
	c, ok := f.creds[id]
	if !ok {
		return nil, errors.New("tidak ditemukan")
	}
	return c, nil
}
func (f *fakeCredRepo) DeleteByAccount(_ context.Context, id string) error {
	delete(f.creds, id)
	return nil
}

type fakeSubRepo struct {
	subs []*model.Subscription
}

func (f *fakeSubRepo) Create(_ context.Context, sub *model.Subscription) error {
	sub.ID = "sub-" + sub.Symbol
	f.subs = append(f.subs, sub)
	return nil
}
func (f *fakeSubRepo) ListActiveByUser(_ context.Context, userID string) ([]model.Subscription, error) {
	var out []model.Subscription
	for _, s := range f.subs {
		if s.UserID == userID && s.IsActive {
			out = append(out, *s)
		}
	}
	return out, nil
}
func (f *fakeSubRepo) ListByUser(_ context.Context, userID string) ([]model.Subscription, error) {
	var out []model.Subscription
	for _, s := range f.subs {
		if s.UserID == userID {
			out = append(out, *s)
		}
	}
	return out, nil
}
func (f *fakeSubRepo) FindByID(_ context.Context, id, userID string) (*model.Subscription, error) {
	for _, s := range f.subs {
		if s.ID == id && s.UserID == userID {
			return s, nil
		}
	}
	return nil, apperror.ErrNotFound
}
func (f *fakeSubRepo) Delete(_ context.Context, id, userID string) error {
	for i, s := range f.subs {
		if s.ID == id && s.UserID == userID {
			f.subs = append(f.subs[:i], f.subs[i+1:]...)
			return nil
		}
	}
	return apperror.ErrNotFound
}
func (f *fakeSubRepo) DeleteBySymbol(_ context.Context, userID, symbol string) error {
	var filtered []*model.Subscription
	for _, s := range f.subs {
		if s.UserID == userID && strings.EqualFold(s.Symbol, symbol) {
			continue
		}
		filtered = append(filtered, s)
	}
	f.subs = filtered
	return nil
}
func (f *fakeSubRepo) DeleteBySymbolAndFeed(_ context.Context, userID, symbol, feedSource string) error {
	feed := strings.ToUpper(strings.TrimSpace(feedSource))
	if feed == "" {
		return f.DeleteBySymbol(context.Background(), userID, symbol)
	}
	var filtered []*model.Subscription
	for _, s := range f.subs {
		if s.UserID == userID && strings.EqualFold(s.Symbol, symbol) && strings.EqualFold(s.FeedSource, feed) {
			continue
		}
		filtered = append(filtered, s)
	}
	f.subs = filtered
	return nil
}
func (f *fakeSubRepo) Reactivate(_ context.Context, id, userID string) error {
	for _, s := range f.subs {
		if s.ID == id && s.UserID == userID {
			s.IsActive = true
			return nil
		}
	}
	return errors.New("tidak ditemukan")
}
func (f *fakeSubRepo) Deactivate(_ context.Context, id, userID string) error {
	for _, s := range f.subs {
		if s.ID == id && s.UserID == userID {
			s.IsActive = false
			return nil
		}
	}
	return errors.New("tidak ditemukan")
}

// ListActiveByAccount meniru aturan repository: bila akun sudah memiliki baris
// khusus (aktif maupun nonaktif), hanya baris aktif akun itu yang dikembalikan.
// Bila belum pernah diatur, fallback ke langganan global (BrokerAccountID == nil).
func (f *fakeSubRepo) ListActiveByAccount(_ context.Context, userID, accountID string) ([]model.Subscription, error) {
	hasAccountRows := false
	for _, s := range f.subs {
		if s.UserID == userID && s.BrokerAccountID != nil && *s.BrokerAccountID == accountID {
			hasAccountRows = true
			break
		}
	}
	var out []model.Subscription
	for _, s := range f.subs {
		if s.UserID != userID || !s.IsActive {
			continue
		}
		if hasAccountRows {
			if s.BrokerAccountID != nil && *s.BrokerAccountID == accountID {
				out = append(out, *s)
			}
		} else if s.BrokerAccountID == nil {
			out = append(out, *s)
		}
	}
	return out, nil
}

func (f *fakeSubRepo) ReplaceAccountPairs(_ context.Context, userID, accountID string, symbols []string) error {
	wanted := make(map[string]bool, len(symbols))
	for _, s := range symbols {
		wanted[strings.ToUpper(s)] = true
	}
	byKey := make(map[string]*model.Subscription)
	for _, s := range f.subs {
		if s.UserID == userID && s.BrokerAccountID != nil && *s.BrokerAccountID == accountID {
			key := strings.ToUpper(s.Symbol)
			byKey[key] = s
			if !wanted[key] {
				s.IsActive = false
			}
		}
	}
	for _, raw := range symbols {
		sym := strings.ToUpper(raw)
		if row, ok := byKey[sym]; ok {
			row.IsActive = true
			continue
		}
		acc := accountID
		row := &model.Subscription{
			UserID: userID, Symbol: sym,
			IsActive: true, BrokerAccountID: &acc,
		}
		f.subs = append(f.subs, row)
		byKey[sym] = row
	}
	for _, s := range f.subs {
		if s.UserID != userID || !s.IsActive || s.BrokerAccountID != nil {
			continue
		}
		sym := strings.ToUpper(s.Symbol)
		if wanted[sym] {
			continue
		}
		if _, exists := byKey[sym]; exists {
			continue
		}
		acc := accountID
		row := &model.Subscription{
			UserID: userID, Symbol: sym,
			IsActive: false, BrokerAccountID: &acc,
		}
		f.subs = append(f.subs, row)
		byKey[sym] = row
	}
	return nil
}

type fakeStrategies struct{ ila3 string }

func (f *fakeStrategies) StrategyStatus(strategy string) string {
	if strategy == "ila-3.0" {
		return f.ila3
	}
	return "active"
}
func (f *fakeStrategies) StrategySelectable(strategy string) bool {
	if strategy == "ila-3.0" {
		return f.ila3 == "beta" || f.ila3 == "general"
	}
	return true
}

// --- Perkakas ---------------------------------------------------------------

// userIDTest adalah identitas user tetap untuk seluruh tes di berkas ini.
const userIDTest = "user-tes-1"

// newTestUser membuat user dengan ID tetap agar seluruh tes memakai identitas sama.
func newTestUser(tier string) *model.User {
	verified := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	return &model.User{
		Base:   model.Base{ID: userIDTest},
		Email:  "u1@contoh.id",
		Tier:   tier,
		Status: "active",
		// Email terverifikasi agar fokus tes ini pada aturan tier akun.
		EmailVerifiedAt: &verified,
	}
}

func testKeyring(t *testing.T) *cryptox.Keyring {
	t.Helper()
	// 32 byte base64.
	key := "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA="
	ring, err := cryptox.NewKeyring(1, key, nil)
	if err != nil {
		t.Fatalf("keyring: %v", err)
	}
	return ring
}

func newTestAccountService(t *testing.T, user *model.User, strat *fakeStrategies) (AccountService, *fakeAccountRepo, *fakeCredRepo) {
	t.Helper()

	users := newFakeUserRepo()
	users.users[user.Email] = user
	accounts := &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}}
	creds := &fakeCredRepo{creds: map[string]*model.Credential{}}
	subs := &fakeSubRepo{}

	svc := NewAccountService(AccountServiceDeps{
		Users:         users,
		Accounts:      accounts,
		Credentials:   creds,
		Subscriptions: subs,
		Audit:         &fakeAuditRepo{},
		Sealer:        testKeyring(t),
		Strategies:    strat,
		// Sidik jari token wajib agar pemeriksaan duplikat berjalan.
		FingerprintSecret: fingerprintTestSecret,
	})
	return svc, accounts, creds
}

// fingerprintTestSecret dipakai tes untuk mengenali token kembar.
const fingerprintTestSecret = "rahasia-sidik-jari-uji"

const sampleToken = "eyJhbGciOiJIUzI1NiJ9.sample.token.value.for.testing"

// --- Tes --------------------------------------------------------------------

func TestFreeTierTidakBolehPunyaAkun(t *testing.T) {
	user := newTestUser("free")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	_, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken,
	})
	if err == nil {
		t.Fatal("tier Free seharusnya ditolak")
	}
}

func TestBasicMaksimalSatuAkun(t *testing.T) {
	user := newTestUser("basic")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	if _, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken,
	}); err != nil {
		t.Fatalf("akun pertama harus berhasil: %v", err)
	}

	_, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken,
	})
	if err == nil {
		t.Fatal("akun kedua pada tier Basic seharusnya ditolak")
	}
}

func TestPlusMaksimalDuaAkun(t *testing.T) {
	user := newTestUser("plus")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "general"})

	for i := 0; i < 2; i++ {
		// Dua akun nyata memakai token berbeda: satu token = satu akun.
		if _, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
			BrokerType: "matchtrader", Token: sampleToken + "-akun-" + string(rune('1'+i)),
		}); err != nil {
			t.Fatalf("akun ke-%d gagal: %v", i+1, err)
		}
	}

	if _, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken + "-akun-3",
	}); err == nil {
		t.Fatal("akun ketiga pada tier Plus seharusnya ditolak")
	}
}

// TestKredensialTerenkripsi memastikan token tidak pernah tersimpan sebagai
// plaintext di blob yang ditulis ke database.
func TestKredensialTerenkripsi(t *testing.T) {
	user := newTestUser("basic")
	svc, _, creds := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	if _, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken,
	}); err != nil {
		t.Fatalf("create: %v", err)
	}

	var blob *model.Credential
	for _, c := range creds.creds {
		blob = c
	}
	if blob == nil {
		t.Fatal("kredensial tidak tersimpan")
	}

	if containsBytes(blob.Ciphertext, []byte(sampleToken)) {
		t.Fatal("token muncul sebagai plaintext di ciphertext")
	}

	ring := testKeyring(t)
	plain, err := ring.Open(cryptox.Envelope{
		UserKeyWrapped: blob.UserKeyWrapped,
		UserKeyNonce:   blob.UserKeyNonce,
		Ciphertext:     blob.Ciphertext,
		Nonce:          blob.Nonce,
		KeyVersion:     blob.KeyVersion,
	}, []byte(blob.BrokerAccountID))
	if err != nil {
		t.Fatalf("membuka kredensial: %v", err)
	}
	if !containsBytes(plain, []byte(sampleToken)) {
		t.Fatal("token tidak kembali setelah dekripsi")
	}
}

// TestKredensialTerikatAkun memastikan blob tidak bisa dipakai akun lain.
func TestKredensialTerikatAkun(t *testing.T) {
	user := newTestUser("basic")
	svc, _, creds := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	if _, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken,
	}); err != nil {
		t.Fatalf("create: %v", err)
	}

	var blob *model.Credential
	for _, c := range creds.creds {
		blob = c
	}

	ring := testKeyring(t)
	_, err := ring.Open(cryptox.Envelope{
		UserKeyWrapped: blob.UserKeyWrapped,
		UserKeyNonce:   blob.UserKeyNonce,
		Ciphertext:     blob.Ciphertext,
		Nonce:          blob.Nonce,
		KeyVersion:     blob.KeyVersion,
	}, []byte("akun-lain"))
	if err == nil {
		t.Fatal("blob seharusnya gagal dibuka dengan akun lain")
	}
}

func TestModeAutoHanyaPlus(t *testing.T) {
	user := newTestUser("basic")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	// Sejak Pricing v2, tier Basic mengizinkan mode eksekusi otomatis.
	acc, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken, Mode: "auto",
	})
	if err != nil {
		t.Fatalf("mode auto pada tier Basic seharusnya diizinkan: %v", err)
	}
	if acc.Mode != "auto" {
		t.Fatalf("mode = %q, ingin auto", acc.Mode)
	}
}

func TestRisikoDiLuarPagarDitolak(t *testing.T) {
	user := newTestUser("plus")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "general"})

	for _, risk := range []float64{0.05, 5.5} {
		_, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
			BrokerType: "matchtrader", Token: sampleToken, RiskPercent: risk,
		})
		if err == nil {
			t.Fatalf("risiko %.2f seharusnya ditolak", risk)
		}
	}
}

func TestRisikoDefaultSetengahPersen(t *testing.T) {
	user := newTestUser("basic")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	result, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken,
	})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if result.RiskPercent != 0.5 {
		t.Errorf("risk default=%v, want 0.5", result.RiskPercent)
	}
}

func TestTokenKosongDitolak(t *testing.T) {
	user := newTestUser("basic")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	if _, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: "  ",
	}); err == nil {
		t.Fatal("token kosong seharusnya ditolak")
	}
}

func TestSubscribeILA3PerluPlus(t *testing.T) {
	freeUser := newTestUser("free")
	svcFree, _, _ := newTestAccountService(t, freeUser, &fakeStrategies{ila3: "general"})
	if _, err := svcFree.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{
		Symbol: "XAUUSD", Strategy: "ila-3.0",
	}); err == nil {
		t.Fatal("ILA 3.0 pada tier Free seharusnya ditolak")
	}

	basicUser := newTestUser("basic")
	svcBasic, _, _ := newTestAccountService(t, basicUser, &fakeStrategies{ila3: "general"})
	if _, err := svcBasic.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{
		Symbol: "XAUUSD", Strategy: "ila-3.0",
	}); err == nil {
		t.Fatal("ILA 3.0 pada tier Basic seharusnya ditolak (khusus Plus+)")
	}

	plusUser := newTestUser("plus")
	svcPlus, _, _ := newTestAccountService(t, plusUser, &fakeStrategies{ila3: "general"})
	if _, err := svcPlus.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{
		Symbol: "XAUUSD", Strategy: "ila-3.0",
	}); err != nil {
		t.Fatalf("ILA 3.0 pada tier Plus seharusnya diizinkan: %v", err)
	}
}

func TestSubscribeILA3SaatComingSoon(t *testing.T) {
	user := newTestUser("plus")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "coming_soon"})

	_, err := svc.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{
		Symbol: "XAUUSD", Strategy: "ila-3.0",
	})
	if err == nil {
		t.Fatal("ILA 3.0 yang belum dirilis seharusnya ditolak")
	}
}

func TestSubscribeILA2Idempoten(t *testing.T) {
	user := newTestUser("free")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	first, err := svc.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{Symbol: "xau/usd"})
	if err != nil {
		t.Fatalf("subscribe: %v", err)
	}
	if first.Symbol != "XAUUSD" {
		t.Errorf("simbol=%q, want XAUUSD", first.Symbol)
	}

	second, err := svc.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{Symbol: "XAUUSD"})
	if err != nil {
		t.Fatalf("subscribe ulang: %v", err)
	}
	if second.ID != first.ID {
		t.Error("melanggan ulang seharusnya mengembalikan baris yang sama")
	}
}

func TestBatasSubscription(t *testing.T) {
	// Plus memiliki batas simbol unlimited (-1); seluruh simbol lolos.
	userPlus := newTestUser("plus")
	svcPlus, _, _ := newTestAccountService(t, userPlus, &fakeStrategies{ila3: "off"})

	symbols := []string{
		"XAUUSD", "EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD",
		"USDCHF", "NZDUSD", "USTEC", "US30", "SPX500", "EURJPY", "GBPJPY",
	}
	for i, sym := range symbols {
		if _, err := svcPlus.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{Symbol: sym}); err != nil {
			t.Fatalf("simbol Plus ke-%d (%s) seharusnya lolos (unlimited): %v", i+1, sym, err)
		}
	}

	// Free dibatasi 1 simbol: simbol ke-2 harus ditolak.
	userFree := newTestUser("free")
	svcFree, _, _ := newTestAccountService(t, userFree, &fakeStrategies{ila3: "off"})
	if _, err := svcFree.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{Symbol: "XAUUSD"}); err != nil {
		t.Fatalf("simbol Free ke-1 gagal: %v", err)
	}
	if _, err := svcFree.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{Symbol: "EURUSD"}); err == nil {
		t.Fatal("simbol Free ke-2 seharusnya ditolak")
	}
}

func TestStrategiesMenampilkanStatus(t *testing.T) {
	user := newTestUser("free")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "coming_soon"})

	list, err := svc.Strategies(context.Background(), userIDTest)
	if err != nil {
		t.Fatalf("strategies: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("jumlah strategi=%d, want 2", len(list))
	}
	var ila3 *dto.StrategyResponse
	for i := range list {
		if list[i].Version == "ila-3.0" {
			ila3 = &list[i]
		}
	}
	if ila3 == nil {
		t.Fatal("ILA 3.0 tidak ada dalam daftar")
	}
	if ila3.Status != "coming_soon" || ila3.Available || ila3.Allowed {
		t.Errorf("ILA 3.0 untuk Free seharusnya coming_soon & tidak diizinkan: %+v", *ila3)
	}
}

func TestILA3UnderDevelopmentBlocksPlusAllowsPioneerAndAdmin(t *testing.T) {
	makeSvc := func(u *model.User) AccountService {
		users := newFakeUserRepo()
		users.users[u.Email] = u
		return NewAccountService(AccountServiceDeps{
			Users:         users,
			Accounts:      &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}},
			Credentials:   &fakeCredRepo{creds: map[string]*model.Credential{}},
			Subscriptions: &fakeSubRepo{},
			Audit:         &fakeAuditRepo{},
			Sealer:        testKeyring(t),
			Strategies:    &fakeStrategies{ila3: "general"},
			ILA3UnderDev:  func(context.Context) bool { return true },
		})
	}

	// 1. User Plus & Pioneer tanpa allowlist harus lihat status under_development dan ditolak saat Subscribe ila-3.0.
	for _, tc := range []struct {
		name string
		user *model.User
	}{
		{"plus", newTestUser("plus")},
		{"pioneer-non-beta", newTestUser("pioneer")},
	} {
		svc := makeSvc(tc.user)
		list, err := svc.Strategies(context.Background(), userIDTest)
		if err != nil {
			t.Fatalf("strategies %s: %v", tc.name, err)
		}
		for _, st := range list {
			if st.Version == "ila-3.0" && (st.Status != "under_development" || st.Available) {
				t.Fatalf("%s saat under dev harus under_development & unavailable, dapat %+v", tc.name, st)
			}
		}
		if _, err := svc.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{
			Symbol: "XAUUSD", Strategy: "ila-3.0",
		}); !errors.Is(err, apperror.ErrForbidden) {
			t.Fatalf("%s subscribe ila-3.0 saat under dev harus Forbidden, dapat %v", tc.name, err)
		}
	}

	// 2. Pengguna allowlist (ILA3BetaAllowed=true) & Admin tetap dapat status aktif dan boleh Subscribe ila-3.0.
	pioneerBeta := newTestUser("pioneer")
	pioneerBeta.ILA3BetaAllowed = true
	plusBeta := newTestUser("plus")
	plusBeta.ILA3BetaAllowed = true
	adminUser := newTestUser("plus")
	adminUser.Role = "admin"
	for _, tc := range []struct {
		name string
		user *model.User
	}{
		{"pioneer-beta", pioneerBeta},
		{"plus-beta", plusBeta},
		{"admin", adminUser},
	} {
		svc := makeSvc(tc.user)
		list, err := svc.Strategies(context.Background(), userIDTest)
		if err != nil {
			t.Fatalf("strategies %s: %v", tc.name, err)
		}
		for _, st := range list {
			if st.Version == "ila-3.0" && (st.Status == "under_development" || !st.Available) {
				t.Fatalf("%s saat under dev tetap harus available, dapat %+v", tc.name, st)
			}
		}
		if _, err := svc.Subscribe(context.Background(), userIDTest, dto.CreateSubscriptionRequest{
			Symbol: "XAUUSD", Strategy: "ila-3.0",
		}); err != nil {
			t.Fatalf("%s subscribe ila-3.0 saat under dev harus berhasil, dapat %v", tc.name, err)
		}
	}
}

func TestHapusAkunMenghapusKredensial(t *testing.T) {
	user := newTestUser("basic")
	svc, _, creds := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	created, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken,
	})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if len(creds.creds) != 1 {
		t.Fatal("kredensial seharusnya tersimpan")
	}

	if err := svc.Delete(context.Background(), userIDTest, created.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if len(creds.creds) != 0 {
		t.Fatal("kredensial seharusnya terhapus permanen")
	}
}

func TestTidakBisaMengaksesAkunUserLain(t *testing.T) {
	user := newTestUser("basic")
	svc, accounts, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	created, err := svc.Create(context.Background(), userIDTest, dto.CreateAccountRequest{
		BrokerType: "matchtrader", Token: sampleToken,
	})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	_ = accounts

	if err := svc.Delete(context.Background(), "penyusup", created.ID); err == nil {
		t.Fatal("user lain seharusnya tidak bisa menghapus akun ini")
	}
}

func containsBytes(haystack, needle []byte) bool {
	if len(needle) == 0 {
		return true
	}
	for i := 0; i+len(needle) <= len(haystack); i++ {
		if string(haystack[i:i+len(needle)]) == string(needle) {
			return true
		}
	}
	return false
}

type fakeCTraderClient struct {
	authURL     string
	token       *ctraderapi.TokenResponse
	tokenErr    error
	accounts    []ctraderapi.AccountInfo
	accountsErr error
}

func (f *fakeCTraderClient) BuildAuthURL(scope string) string {
	return f.authURL
}

func (f *fakeCTraderClient) ExchangeToken(_ context.Context, _ string) (*ctraderapi.TokenResponse, error) {
	if f.tokenErr != nil {
		return nil, f.tokenErr
	}
	return f.token, nil
}

func (f *fakeCTraderClient) GetAccounts(_ context.Context, _ string) ([]ctraderapi.AccountInfo, error) {
	if f.accountsErr != nil {
		return nil, f.accountsErr
	}
	return f.accounts, nil
}

func TestCTraderOAuth_AuthURLAndCallback(t *testing.T) {
	user := newTestUser("plus")
	users := newFakeUserRepo()
	users.users[user.Email] = user
	accounts := &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}}
	creds := &fakeCredRepo{creds: map[string]*model.Credential{}}
	subs := &fakeSubRepo{}

	fakeCTrader := &fakeCTraderClient{
		authURL: "https://id.ctrader.com/oauth/v2/auth?client_id=123",
		token: &ctraderapi.TokenResponse{
			AccessToken:  "ct-access-token-123",
			RefreshToken: "ct-refresh-token-456",
			ExpiresIn:    2592000,
		},
		accounts: []ctraderapi.AccountInfo{
			{
				AccountID:   49366554,
				TraderLogin: 10131354,
				BrokerTitle: "IC Markets",
				Live:        false,
			},
		},
	}

	svc := NewAccountService(AccountServiceDeps{
		Users:         users,
		Accounts:      accounts,
		Credentials:   creds,
		Subscriptions: subs,
		Audit:         &fakeAuditRepo{},
		Sealer:        testKeyring(t),
		Strategies:    &fakeStrategies{},
		CTrader:       fakeCTrader,
	})

	// 1. Tes Auth URL
	authURLResp, err := svc.GetCTraderAuthURL(context.Background(), "")
	if err != nil {
		t.Fatalf("GetCTraderAuthURL: %v", err)
	}
	if authURLResp.AuthURL != fakeCTrader.authURL {
		t.Errorf("got %s, want %s", authURLResp.AuthURL, fakeCTrader.authURL)
	}

	// 1b. BYO Open API parsial (hanya ClientID tanpa ClientSecret) harus ditolak
	if _, err := svc.ConnectCTrader(context.Background(), userIDTest, dto.CTraderCallbackRequest{
		Code:     "auth-code-789",
		ClientID: "user-own-client-id",
	}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("expected ErrBadRequest for partial BYO credentials, got %v", err)
	}

	// 2. Tes Callback & Pembuatan Akun
	cbResp, err := svc.ConnectCTrader(context.Background(), userIDTest, dto.CTraderCallbackRequest{
		Code: "auth-code-789",
		Mode: "manual",
	})
	if err != nil {
		t.Fatalf("ConnectCTrader: %v", err)
	}
	if cbResp.TotalConnected != 1 {
		t.Fatalf("total connected=%d, want 1", cbResp.TotalConnected)
	}
	if cbResp.Accounts[0].BrokerType != "ctrader" {
		t.Errorf("got broker_type %s, want ctrader", cbResp.Accounts[0].BrokerType)
	}
	if cbResp.Accounts[0].ExternalAccountID != "49366554" {
		t.Errorf("got external_account_id %s, want 49366554", cbResp.Accounts[0].ExternalAccountID)
	}
	if len(creds.creds) != 1 {
		t.Errorf("expected 1 credential stored, got %d", len(creds.creds))
	}

	// 3. Tes Idempoten: sambungkan ulang dengan token baru (rotasi/reconnect)
	fakeCTrader.token.AccessToken = "ct-new-access-token-999"
	cbResp2, err := svc.ConnectCTrader(context.Background(), userIDTest, dto.CTraderCallbackRequest{
		Code: "auth-code-new",
	})
	if err != nil {
		t.Fatalf("ConnectCTrader reconnect: %v", err)
	}
	if cbResp2.TotalConnected != 1 {
		t.Fatalf("total connected=%d on reconnect, want 1", cbResp2.TotalConnected)
	}
	// Akun tidak boleh berlipat ganda
	if len(accounts.accounts) != 1 {
		t.Errorf("expected still 1 account, got %d", len(accounts.accounts))
	}
}

func TestSubscription_HapusDanReaktivasiTanpaDuplikasi(t *testing.T) {
	users := newFakeUserRepo()
	user := newTestUser("plus")
	users.users[user.Email] = user

	subs := &fakeSubRepo{}
	svc := NewAccountService(AccountServiceDeps{
		Users:         users,
		Accounts:      &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}},
		Credentials:   &fakeCredRepo{creds: map[string]*model.Credential{}},
		Subscriptions: subs,
		Audit:         &fakeAuditRepo{},
		Sealer:        testKeyring(t),
		Strategies:    &fakeStrategies{},
	})

	ctx := context.Background()

	// 1. Tambah XAUUSD
	resp1, err := svc.Subscribe(ctx, user.ID, dto.CreateSubscriptionRequest{Symbol: "XAUUSD"})
	if err != nil {
		t.Fatalf("Subscribe XAUUSD: %v", err)
	}
	if resp1.Symbol != "XAUUSD" || !resp1.IsActive {
		t.Fatalf("expected active subscription, got %+v", resp1)
	}

	// 2. Pastikan muncul di ListSubscriptions
	list1, err := svc.ListSubscriptions(ctx, user.ID)
	if err != nil || len(list1) != 1 {
		t.Fatalf("ListSubscriptions harus berisi 1 simbol, dapat %d: %v", len(list1), err)
	}

	// 3. Tambah lagi XAUUSD (idempoten) tidak boleh membuat duplikat
	resp2, err := svc.Subscribe(ctx, user.ID, dto.CreateSubscriptionRequest{Symbol: "XAUUSD"})
	if err != nil {
		t.Fatalf("Subscribe ulang XAUUSD: %v", err)
	}
	list2, err := svc.ListSubscriptions(ctx, user.ID)
	if err != nil || len(list2) != 1 {
		t.Fatalf("ListSubscriptions harus tetap 1 simbol (tidak double), dapat %d", len(list2))
	}
	if resp2.ID != resp1.ID {
		t.Fatalf("id harus sama, dapat %s vs %s", resp2.ID, resp1.ID)
	}

	// 4. Hapus XAUUSD
	if err := svc.Unsubscribe(ctx, user.ID, resp1.ID); err != nil {
		t.Fatalf("Unsubscribe: %v", err)
	}

	// 5. Pastikan hilang dari ListSubscriptions (bukan hanya nonaktif)
	list3, err := svc.ListSubscriptions(ctx, user.ID)
	if err != nil {
		t.Fatalf("ListSubscriptions setelah hapus: %v", err)
	}
	if len(list3) != 0 {
		t.Fatalf("setelah dihapus simbol harus hilang (0 item), tetapi masih ada %d item: %+v", len(list3), list3)
	}

	// 6. Tambah lagi XAUUSD setelah dihapus -> harus aktif kembali dan tidak double
	resp3, err := svc.Subscribe(ctx, user.ID, dto.CreateSubscriptionRequest{Symbol: "XAUUSD"})
	if err != nil {
		t.Fatalf("Subscribe setelah dihapus: %v", err)
	}
	list4, err := svc.ListSubscriptions(ctx, user.ID)
	if err != nil || len(list4) != 1 {
		t.Fatalf("ListSubscriptions setelah reaktivasi harus 1 item, dapat %d", len(list4))
	}
	if resp3.Symbol != "XAUUSD" || !resp3.IsActive {
		t.Fatalf("expected active XAUUSD, got %+v", resp3)
	}
}

func TestSubscribeDefaults_CreatesActiveSubscriptions(t *testing.T) {
	users := newFakeUserRepo()
	user := newTestUser("plus")
	users.users[user.Email] = user

	subs := &fakeSubRepo{}
	svc := NewAccountService(AccountServiceDeps{
		Users:         users,
		Accounts:      &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{}},
		Credentials:   &fakeCredRepo{creds: map[string]*model.Credential{}},
		Subscriptions: subs,
		Audit:         &fakeAuditRepo{},
		Sealer:        testKeyring(t),
		Strategies:    &fakeStrategies{},
	})

	ctx := context.Background()
	if err := svc.SubscribeDefaults(ctx, user.ID); err != nil {
		t.Fatalf("SubscribeDefaults: %v", err)
	}

	list, err := svc.ListSubscriptions(ctx, user.ID)
	if err != nil {
		t.Fatalf("ListSubscriptions: %v", err)
	}

	if len(list) != len(DefaultWatchlistSymbols) {
		t.Fatalf("expected %d default subscriptions, got %d", len(DefaultWatchlistSymbols), len(list))
	}

	symbols := make(map[string]bool)
	for _, s := range list {
		symbols[s.Symbol] = true
	}
	for _, expected := range DefaultWatchlistSymbols {
		if !symbols[expected] {
			t.Errorf("expected default symbol %s not found in subscriptions", expected)
		}
	}
}

func TestUpdateProtectionSettings(t *testing.T) {
	user := newTestUser("plus")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})
	ctx := context.Background()

	created, err := svc.Create(ctx, user.ID, dto.CreateAccountRequest{
		BrokerType: "matchtrader",
		Label:      "MT Utama",
		Token:      "token-matchtrader-valid-1234567890",
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if created.BreakevenEnabled || created.BreakevenTriggerR != 1.0 ||
		created.PartialCloseEnabled || created.PartialClosePercent != 50 || created.PartialCloseTriggerR != 1.0 {
		t.Fatalf("default proteksi tidak sesuai: %+v", created)
	}

	// Update valid: aktifkan BE 0.5R & Partial Close 25% pada 1.5R.
	beOn := true
	beR := 0.5
	pcOn := true
	pcPct := 25
	pcR := 1.5
	updated, err := svc.Update(ctx, user.ID, created.ID, dto.UpdateAccountRequest{
		BreakevenEnabled:     &beOn,
		BreakevenTriggerR:    &beR,
		PartialCloseEnabled:  &pcOn,
		PartialClosePercent:  &pcPct,
		PartialCloseTriggerR: &pcR,
	})
	if err != nil {
		t.Fatalf("Update proteksi valid: %v", err)
	}
	if !updated.BreakevenEnabled || updated.BreakevenTriggerR != 0.5 ||
		!updated.PartialCloseEnabled || updated.PartialClosePercent != 25 || updated.PartialCloseTriggerR != 1.5 {
		t.Fatalf("hasil update tidak sesuai: %+v", updated)
	}

	// Partial close 100% diizinkan bila dipilih user.
	pc100 := 100
	updated, err = svc.Update(ctx, user.ID, created.ID, dto.UpdateAccountRequest{
		PartialClosePercent: &pc100,
	})
	if err != nil {
		t.Fatalf("Update partial 100%% gagal: %v", err)
	}
	if updated.PartialClosePercent != 100 || !updated.BreakevenEnabled {
		t.Fatalf("update parsial menimpa field lain: %+v", updated)
	}

	// Validasi penolakan untuk angka di luar batas.
	badR := 2.0
	if _, err := svc.Update(ctx, user.ID, created.ID, dto.UpdateAccountRequest{BreakevenTriggerR: &badR}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Errorf("BreakevenTriggerR=2.0 seharusnya ErrBadRequest, dapat %v", err)
	}
	if _, err := svc.Update(ctx, user.ID, created.ID, dto.UpdateAccountRequest{PartialCloseTriggerR: &badR}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Errorf("PartialCloseTriggerR=2.0 seharusnya ErrBadRequest, dapat %v", err)
	}
	badPctLow := 0
	if _, err := svc.Update(ctx, user.ID, created.ID, dto.UpdateAccountRequest{PartialClosePercent: &badPctLow}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Errorf("PartialClosePercent=0 seharusnya ErrBadRequest, dapat %v", err)
	}
	badPctHigh := 101
	if _, err := svc.Update(ctx, user.ID, created.ID, dto.UpdateAccountRequest{PartialClosePercent: &badPctHigh}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Errorf("PartialClosePercent=101 seharusnya ErrBadRequest, dapat %v", err)
	}
}

func TestAccountServiceDeleteRemovesFromList(t *testing.T) {
	ctx := context.Background()
	user := &model.User{Email: "del@example.com", Role: "user", Tier: "pioneer"}
	user.ID = "user-del"
	acc := &model.BrokerAccount{
		UserID:     user.ID,
		BrokerType: model.BrokerTypeMT5,
		Label:      "tes-mt5",
		IsActive:   true,
	}
	acc.ID = "acc-mt5"

	users := newFakeUserRepo()
	users.users[user.Email] = user

	svc := NewAccountService(AccountServiceDeps{
		Users:       users,
		Accounts:    &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{acc.ID: acc}},
		Credentials: &fakeCredRepo{creds: map[string]*model.Credential{}},
		Audit:       &fakeAuditRepo{},
	})

	if err := svc.Delete(ctx, user.ID, acc.ID); err != nil {
		t.Fatalf("Delete gagal: %v", err)
	}
	list, err := svc.List(ctx, user.ID)
	if err != nil {
		t.Fatalf("List gagal: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("akun seharusnya hilang dari daftar setelah Delete, dapat %d akun", len(list))
	}
}

func TestAccountServiceValidatesMaxWinStopAndTargetRRConsistency(t *testing.T) {
	ctx := context.Background()
	user := &model.User{Email: "guard@example.com", Role: "user", Tier: model.TierUltimate}
	user.ID = "user-guard"
	rr4 := 4.0
	win2 := 2
	acc := &model.BrokerAccount{
		UserID:         user.ID,
		BrokerType:     model.BrokerTypeMT5,
		Label:          "MT5-Guard",
		Mode:           "auto",
		RiskMode:       model.RiskModePercent,
		RiskPercent:    0.5,
		MaxDailyTrades: 3,
		MaxWinStop:     &win2,
		TargetRR:       &rr4,
		IsActive:       true,
	}
	acc.ID = "acc-guard"
	acc.SetSLRules([]model.SLMoveRule{{TriggerR: 2.0, MoveSLToR: 1.0}, {TriggerR: 3.0, MoveSLToR: 2.0}})
	acc.SetPartialRules([]model.PartialCloseRule{{TriggerR: 2.5, Percent: 50}})

	users := newFakeUserRepo()
	users.users[user.Email] = user
	svc := NewAccountService(AccountServiceDeps{
		Users:       users,
		Accounts:    &fakeAccountRepo{accounts: map[string]*model.BrokerAccount{acc.ID: acc}},
		Credentials: &fakeCredRepo{creds: map[string]*model.Credential{}},
		Audit:       &fakeAuditRepo{},
	})

	// 1. Menurunkan TargetRR ke 2.0R tanpa mengubah SLRules (3.0R) & PartialRules (2.5R) wajib ditolak.
	rr2 := 2.0
	if _, err := svc.Update(ctx, user.ID, acc.ID, dto.UpdateAccountRequest{TargetRR: &rr2}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("menurunkan TargetRR di bawah trigger SL/Partial lama seharusnya ErrBadRequest, dapat %v", err)
	}

	// 2. MaxWinStop lebih besar dari MaxDailyTrades wajib ditolak.
	win4 := 4
	if _, err := svc.Update(ctx, user.ID, acc.ID, dto.UpdateAccountRequest{MaxWinStop: &win4}); !errors.Is(err, apperror.ErrBadRequest) {
		t.Fatalf("MaxWinStop > MaxDailyTrades seharusnya ErrBadRequest, dapat %v", err)
	}

	// 3. Menurunkan MaxDailyTrades ke 1 tanpa mengirim MaxWinStop otomatis menjepit MaxWinStop ke 1.
	daily1 := 1
	updated, err := svc.Update(ctx, user.ID, acc.ID, dto.UpdateAccountRequest{MaxDailyTrades: &daily1})
	if err != nil {
		t.Fatalf("Update MaxDailyTrades=1 gagal: %v", err)
	}
	if updated.MaxWinStop != 1 {
		t.Fatalf("MaxWinStop seharusnya otomatis dijepit ke 1, dapat %d", updated.MaxWinStop)
	}
}
