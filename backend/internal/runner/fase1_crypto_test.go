package runner_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"math"
	"testing"
	"time"

	enginev1 "ila/backend/gen/engine/v1"
	"ila/backend/internal/broker"
	"ila/backend/internal/model"
	"ila/backend/internal/runner"
	"ila/backend/internal/runner/ingest"
	"ila/backend/pkg/cryptox"
)

func TestCalculateLotDynamicLotStepAndMinNotional(t *testing.T) {
	t.Run("forex 0.01 step tetap identik", func(t *testing.T) {
		calc, err := runner.CalculateLot(runner.LotRequest{
			Equity:      10_000,
			RiskPercent: 0.5,
			EntryPrice:  2650,
			StopLoss:    2640, // jarak 10, value/lot = 10*100 = 1000 -> 50/1000 = 0.05
			Spec: runner.LotSpec{
				ValuePerLotPerPrice: 100,
				MinLot:              0.01,
				MaxLot:              100,
				LotStep:             0.01,
			},
		})
		if err != nil {
			t.Fatalf("CalculateLot forex: %v", err)
		}
		if calc.Lots != 0.05 || calc.ClampedMin {
			t.Fatalf("lots=%v clampedMin=%v, ingin 0.05 false", calc.Lots, calc.ClampedMin)
		}
	})

	t.Run("crypto BTC 0.001 step dan MinNotional 100 lolos", func(t *testing.T) {
		calc, err := runner.CalculateLot(runner.LotRequest{
			Equity:      100,
			RiskPercent: 0.5, // $0.50
			EntryPrice:  100_000,
			StopLoss:    99_500, // jarak $500 -> 0.50/500 = 0.001 BTC (notional $100)
			Spec: runner.LotSpec{
				ValuePerLotPerPrice: 1,
				MinLot:              0.001,
				MaxLot:              1000,
				LotStep:             0.001,
				MinNotional:         100,
			},
		})
		if err != nil {
			t.Fatalf("CalculateLot BTC: %v", err)
		}
		if math.Abs(calc.Lots-0.001) > 1e-9 {
			t.Fatalf("lots=%v, ingin 0.001", calc.Lots)
		}
		if calc.ClampedMin {
			t.Fatalf("tidak seharusnya ClampedMin saat 0.001 sudah memenuhi MinNotional")
		}
	})

	t.Run("crypto modal kecil ter-clamp ke MinNotional dan menghitung ActualRiskPercent", func(t *testing.T) {
		calc, err := runner.CalculateLot(runner.LotRequest{
			Equity:      50,
			RiskPercent: 0.5, // $0.25
			EntryPrice:  100_000,
			StopLoss:    99_500, // raw = 0.0005 -> floor = 0 -> clamp ke 0.001 (notional $100)
			Spec: runner.LotSpec{
				ValuePerLotPerPrice: 1,
				MinLot:              0.001,
				MaxLot:              1000,
				LotStep:             0.001,
				MinNotional:         100,
			},
		})
		if err != nil {
			t.Fatalf("CalculateLot BTC modal kecil: %v", err)
		}
		if !calc.ClampedMin || math.Abs(calc.Lots-0.001) > 1e-9 {
			t.Fatalf("lots=%v clampedMin=%v, ingin 0.001 true", calc.Lots, calc.ClampedMin)
		}
		// Risiko aktual = (0.001 * 500) / 50 * 100 = 1.0%
		if math.Abs(calc.ActualRiskPercent-1.0) > 1e-6 {
			t.Fatalf("ActualRiskPercent=%v, ingin 1.0", calc.ActualRiskPercent)
		}
	})

	t.Run("crypto DOGE step 1 integer tidak terpotong ke 2 desimal", func(t *testing.T) {
		calc, err := runner.CalculateLot(runner.LotRequest{
			Equity:      500,
			RiskPercent: 1.0, // $5
			EntryPrice:  0.20,
			StopLoss:    0.19, // jarak 0.01 -> 5 / 0.01 = 500 DOGE
			Spec: runner.LotSpec{
				ValuePerLotPerPrice: 1,
				MinLot:              1,
				MaxLot:              1_000_000,
				LotStep:             1,
				MinNotional:         5,
			},
		})
		if err != nil {
			t.Fatalf("CalculateLot DOGE: %v", err)
		}
		if calc.Lots != 500 {
			t.Fatalf("lots=%v, ingin 500", calc.Lots)
		}
	})
}

func TestCalcSafeCryptoLeverageAndMargin(t *testing.T) {
	// SL 2% -> 0.75/0.02 = 37x; user minta 5x -> tetap 5x.
	if got := runner.CalcSafeCryptoLeverage(5, 100, 100_000, 98_000); got != 5 {
		t.Fatalf("SL 2%% default 5x = %d, ingin 5", got)
	}
	// SL 10% -> 0.75/0.10 = 7x; user minta 20x -> harus turun ke 7x.
	if got := runner.CalcSafeCryptoLeverage(20, 50, 100_000, 90_000); got != 7 {
		t.Fatalf("SL 10%% default 20x = %d, ingin 7", got)
	}
	// Exchange max leverage 10x membatasi user 25x saat SL kecil (1%).
	if got := runner.CalcSafeCryptoLeverage(25, 10, 100_000, 99_000); got != 10 {
		t.Fatalf("maxExchangeLev 10x = %d, ingin 10", got)
	}
	// Margin check dengan bantalan 5%: 0.01 BTC @ 100k = $1000 notional / 5x = $200 * 1.05 = $210.
	if !runner.HasSufficientCryptoMargin(0.01, 100_000, 5, 210) {
		t.Fatal("margin 210 seharusnya cukup untuk kebutuhan 210")
	}
	if runner.HasSufficientCryptoMargin(0.01, 100_000, 5, 209) {
		t.Fatal("margin 209 tidak boleh lolos bantalan 5%")
	}
	if runner.HasSufficientCryptoMargin(0.01, 100_000, 5, 0) {
		t.Fatal("margin 0 harus ditolak")
	}
}

// fakeCryptoBrokerClient mensimulasikan adapter bursa crypto untuk pengujian Fase 1.
type fakeCryptoBrokerClient struct {
	accountID   string
	equity      float64
	freeMargin  float64
	spec        broker.SymbolSpec
	symbolCalls int
	openCalls   int
	lastOpenReq broker.OpenRequest
}

func (c *fakeCryptoBrokerClient) Platform() string                                  { return model.BrokerTypeBinanceFutures }
func (c *fakeCryptoBrokerClient) AccountID() string                                 { return c.accountID }
func (c *fakeCryptoBrokerClient) Connect(context.Context, broker.Credentials) error { return nil }
func (c *fakeCryptoBrokerClient) Connected() bool                                   { return true }
func (c *fakeCryptoBrokerClient) Close() error                                      { return nil }
func (c *fakeCryptoBrokerClient) Account(context.Context) (broker.AccountSnapshot, error) {
	return broker.AccountSnapshot{
		Balance:    c.equity,
		Equity:     c.equity,
		FreeMargin: c.freeMargin,
		Currency:   "USDT",
	}, nil
}
func (c *fakeCryptoBrokerClient) Symbol(_ context.Context, _ string) (broker.SymbolSpec, error) {
	c.symbolCalls++
	return c.spec, nil
}
func (c *fakeCryptoBrokerClient) CurrentPrice(_ context.Context, _ string) (float64, error) {
	return 100_000, nil
}
func (c *fakeCryptoBrokerClient) OpenPosition(_ context.Context, req broker.OpenRequest) (broker.OpenResult, error) {
	c.openCalls++
	c.lastOpenReq = req
	return broker.OpenResult{
		Ticket:        "BTCUSDT:9001",
		ExecutedPrice: 100_000,
		Lots:          req.Lots,
		StopLoss:      req.StopLoss,
		TakeProfit:    req.TakeProfit,
	}, nil
}
func (c *fakeCryptoBrokerClient) ListPositions(context.Context) ([]broker.PositionState, error) {
	return nil, nil
}
func (c *fakeCryptoBrokerClient) ClosedSince(context.Context, int64) ([]broker.ClosedPosition, error) {
	return nil, nil
}

func newTestKeyringAndCred(t *testing.T, accountID string) (*cryptox.Keyring, *model.Credential) {
	t.Helper()
	rawKey := make([]byte, 32)
	for i := range rawKey {
		rawKey[i] = byte(i + 1)
	}
	kr, err := cryptox.NewKeyring(1, base64.StdEncoding.EncodeToString(rawKey), nil)
	if err != nil {
		t.Fatalf("new keyring: %v", err)
	}
	rawCred, err := json.Marshal(broker.Credentials{
		Platform:  model.BrokerTypeBinanceFutures,
		AccountID: accountID,
		Token:     "api-key",
		Password:  "api-secret",
	})
	if err != nil {
		t.Fatalf("marshal cred: %v", err)
	}
	env, err := kr.Seal(rawCred, []byte(accountID))
	if err != nil {
		t.Fatalf("seal cred: %v", err)
	}
	return kr, &model.Credential{
		BrokerAccountID: accountID,
		UserKeyWrapped:  env.UserKeyWrapped,
		UserKeyNonce:    env.UserKeyNonce,
		Ciphertext:      env.Ciphertext,
		Nonce:           env.Nonce,
		KeyVersion:      env.KeyVersion,
	}
}

func TestCryptoBypassMarketClosedWhileForexRejected(t *testing.T) {
	ctx := context.Background()
	store := newFakeStore()
	pub := &fakePublisher{}
	addUser(store, "u1", "plus", "manual", true)

	svc := newServiceDenganCekPasar(store, pub)
	svc.SetMarketState(enginev1.MarketState_MARKET_CLOSED)

	// Forex saat pasar tutup tetap ditolak RejectMarketClosed.
	forexSig, ok := ingest.ConvertSignal(readySignal("XAUUSD", time.Hour))
	if !ok {
		t.Fatal("konversi sinyal forex gagal")
	}
	store.signals[forexSig.SignalID] = forexSig
	svc.ProcessSignalForAccount(ctx, "acct-u1", forexSig)
	lastForex, ok := pub.last()
	if !ok || lastForex.Reason != string(runner.RejectMarketClosed) {
		t.Fatalf("XAUUSD saat MARKET_CLOSED = (%v, %q), ingin RejectMarketClosed", ok, lastForex.Reason)
	}

	// Crypto saat pasar tutup tetap lolos (tidak ditolak RejectMarketClosed).
	cryptoSig, ok := ingest.ConvertSignal(readySignal("BTCUSD", time.Hour))
	if !ok {
		t.Fatal("konversi sinyal crypto gagal")
	}
	store.signals[cryptoSig.SignalID] = cryptoSig
	svc.ProcessSignalForAccount(ctx, "acct-u1", cryptoSig)
	lastCrypto, ok := pub.last()
	if !ok {
		t.Fatal("BTCUSD seharusnya tetap diproses saat MARKET_CLOSED")
	}
	if lastCrypto.Reason == string(runner.RejectMarketClosed) {
		t.Fatalf("BTCUSD tidak boleh ditolak RejectMarketClosed")
	}
}

func TestCryptoAccountSkipsNonCryptoSignalCleanly(t *testing.T) {
	ctx := context.Background()
	baseStore := newFakeStore()
	addUser(baseStore, "u1", "plus", "auto", false)
	baseStore.accounts["acct-u1"].BrokerType = model.BrokerTypeBinanceFutures
	kr, cred := newTestKeyringAndCred(t, "acct-u1")
	store := &credFakeStore{
		fakeStore: baseStore,
		creds:     map[string]*model.Credential{"acct-u1": cred},
	}

	fakeClient := &fakeCryptoBrokerClient{accountID: "acct-u1", equity: 1000, freeMargin: 1000}
	registry := broker.NewRegistry()
	registry.Register(model.BrokerTypeBinanceFutures, func(accountID, _ string) (broker.Client, error) {
		return fakeClient, nil
	})
	pub := &fakePublisher{}

	svc := runner.NewService(store, registry, pub, discardLogger(), runner.Options{
		Policy:          runner.DefaultDailyPolicy(),
		AutoExecute:     true,
		MarketOpenCheck: false,
		Settings:        ila3General(),
	}).WithKeyring(kr)

	sigPB := readySignal("XAUUSD", time.Hour)
	sig, ok := ingest.ConvertSignal(sigPB)
	if !ok {
		t.Fatal("konversi sinyal gagal")
	}
	baseStore.signals[sig.SignalID] = sig

	svc.ProcessSignalForAccount(ctx, "acct-u1", sig)

	if fakeClient.symbolCalls != 0 || fakeClient.openCalls != 0 {
		t.Fatalf("akun crypto memanggil exchange untuk XAUUSD: symbol=%d open=%d", fakeClient.symbolCalls, fakeClient.openCalls)
	}
	if _, ada := pub.last(); ada {
		t.Fatal("skip isolasi domain tidak boleh mengirim penolakan palsu ke user")
	}
}

func TestCryptoMinNotionalMarginAndLeverageFlow(t *testing.T) {
	btcSpec := broker.SymbolSpec{
		Symbol:      "BTCUSD",
		Digits:      1,
		ValuePerLot: 1,
		MinLot:      0.001,
		MaxLot:      1000,
		LotStep:     0.001,
		TickSize:    0.1,
		MinNotional: 100,
		MaxLeverage: 20,
	}

	makeCryptoSignal := func(id string, entry, sl, tp float64) *model.Signal {
		now := time.Now().UTC()
		return &model.Signal{
			SignalID:        id,
			Symbol:          "BTCUSD",
			StrategyVersion: "ila-2.0",
			Direction:       "BUY",
			EntryPrice:      entry,
			StopLoss:        sl,
			TakeProfit:      tp,
			Status:          model.SignalStatusReadyToEntry,
			PublishedAt:     now,
			ExpiresAt:       now.Add(time.Hour),
		}
	}

	runCase := func(t *testing.T, equity, freeMargin float64, defaultLev int, entry, sl, tp float64) (*fakeCryptoBrokerClient, *fakePublisher, *fakeStore) {
		t.Helper()
		baseStore := newFakeStore()
		addUser(baseStore, "u1", "plus", "auto", false)
		acct := baseStore.accounts["acct-u1"]
		acct.BrokerType = model.BrokerTypeBinanceFutures
		acct.RiskPercent = 0.5
		acct.DefaultLeverage = defaultLev
		acct.MarginMode = model.MarginModeIsolated
		baseStore.subs = []model.Subscription{{UserID: "u1", Symbol: "BTCUSD", IsActive: true}}

		kr, cred := newTestKeyringAndCred(t, "acct-u1")
		store := &credFakeStore{
			fakeStore: baseStore,
			creds:     map[string]*model.Credential{"acct-u1": cred},
		}
		fakeClient := &fakeCryptoBrokerClient{
			accountID:  "acct-u1",
			equity:     equity,
			freeMargin: freeMargin,
			spec:       btcSpec,
		}
		registry := broker.NewRegistry()
		registry.Register(model.BrokerTypeBinanceFutures, func(accountID, _ string) (broker.Client, error) {
			return fakeClient, nil
		})
		pub := &fakePublisher{}
		svc := runner.NewService(store, registry, pub, discardLogger(), runner.Options{
			Policy:          runner.DefaultDailyPolicy(),
			AutoExecute:     true,
			SlippageGuard:   false,
			MarketOpenCheck: true,
			Settings:        ila3General(),
		}).WithKeyring(kr)
		svc.SetMarketState(enginev1.MarketState_MARKET_CLOSED)

		sig := makeCryptoSignal("sig-btc-1", entry, sl, tp)
		baseStore.signals[sig.SignalID] = sig
		svc.ProcessSignalForAccount(context.Background(), "acct-u1", sig)
		return fakeClient, pub, baseStore
	}

	t.Run("modal kecil ditolak RejectCryptoMinNotional", func(t *testing.T) {
		client, pub, _ := runCase(t, 50, 50, 5, 100_000, 99_500, 101_000)
		if client.openCalls != 0 {
			t.Fatalf("order seharusnya ditolak, malah terkirim %d kali", client.openCalls)
		}
		last, ok := pub.last()
		if !ok || last.Reason != string(runner.RejectCryptoMinNotional) {
			t.Fatalf("alasan = (%v, %q), ingin RejectCryptoMinNotional", ok, last.Reason)
		}
	})

	t.Run("margin bebas habis ditolak RejectInsufficientMargin", func(t *testing.T) {
		client, pub, _ := runCase(t, 1000, 0, 5, 100_000, 99_500, 101_000)
		if client.openCalls != 0 {
			t.Fatalf("order seharusnya ditolak, malah terkirim %d kali", client.openCalls)
		}
		last, ok := pub.last()
		if !ok || last.Reason != string(runner.RejectInsufficientMargin) {
			t.Fatalf("alasan = (%v, %q), ingin RejectInsufficientMargin", ok, last.Reason)
		}
	})

	t.Run("modal cukup kirim order dengan leverage hasil auto-clamp dan isolated margin", func(t *testing.T) {
		// SL 10% (100k -> 90k), defaultLev 20x -> auto-clamp ke floor(0.75/0.10) = 7x.
		// Risk 0.5% dari $5000 = $25 -> 25 / 10000 = 0.0025 -> floor step 0.001 = 0.002 BTC (notional $200 >= 100).
		// Margin butuh = (200 / 7) * 1.05 = $30 <= $4000.
		client, _, store := runCase(t, 5000, 4000, 20, 100_000, 90_000, 120_000)
		if client.openCalls != 1 {
			t.Fatalf("openCalls = %d, ingin 1", client.openCalls)
		}
		if client.lastOpenReq.Leverage != 7 {
			t.Fatalf("OpenRequest.Leverage = %d, ingin 7 (auto-clamp SL 10%%)", client.lastOpenReq.Leverage)
		}
		if client.lastOpenReq.MarginMode != model.MarginModeIsolated {
			t.Fatalf("OpenRequest.MarginMode = %q, ingin isolated", client.lastOpenReq.MarginMode)
		}
		if math.Abs(client.lastOpenReq.Lots-0.002) > 1e-9 {
			t.Fatalf("OpenRequest.Lots = %v, ingin 0.002", client.lastOpenReq.Lots)
		}
		if len(store.positions) != 1 {
			t.Fatalf("positions = %d, ingin 1", len(store.positions))
		}
	})
}
