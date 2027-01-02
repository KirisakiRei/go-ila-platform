package ctrader

import (
	"context"
	"errors"
	"io"
	"testing"
	"time"

	"github.com/diegobernardes/ctrader/openapi"
	"google.golang.org/protobuf/proto"

	"ila/backend/internal/broker"
)

func TestClient_PlatformAndAccountID(t *testing.T) {
	c := New("acc-123", "client-id", "client-sec")
	if c.Platform() != "ctrader" {
		t.Errorf("got platform %s, want ctrader", c.Platform())
	}
	if c.AccountID() != "acc-123" {
		t.Errorf("got accountID %s, want acc-123", c.AccountID())
	}
	if c.Connected() {
		t.Errorf("expected disconnected initially")
	}
}

func TestClient_Symbol(t *testing.T) {
	c := New("acc-123", "client-id", "client-sec")
	spec, err := c.Symbol(context.Background(), "EURUSD")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if spec.Digits != 5 {
		t.Errorf("got digits %d, want 5", spec.Digits)
	}

	specGold, err := c.Symbol(context.Background(), "GOLD")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if specGold.Symbol != "XAUUSD" {
		t.Errorf("got symbol %s, want XAUUSD", specGold.Symbol)
	}

	_, err = c.Symbol(context.Background(), "UNKNOWN_COIN")
	if !errors.Is(err, broker.ErrUnsupported) {
		t.Errorf("expected ErrUnsupported, got %v", err)
	}
}

func TestClient_Connect_Validation(t *testing.T) {
	c := New("acc-123", "client-id", "client-sec")

	// Missing token
	err := c.Connect(context.Background(), broker.Credentials{Platform: "ctrader"})
	if !errors.Is(err, broker.ErrInvalidCredentials) {
		t.Errorf("expected ErrInvalidCredentials for missing token, got %v", err)
	}

	// Missing account ID
	err = c.Connect(context.Background(), broker.Credentials{Platform: "ctrader", Token: "some-token"})
	if !errors.Is(err, broker.ErrInvalidCredentials) {
		t.Errorf("expected ErrInvalidCredentials for missing account ID, got %v", err)
	}
}

func TestNormalizeBrokerSymbol(t *testing.T) {
	cases := map[string]string{
		"XAUUSD":     "XAUUSD",
		"XAUUSD.r":   "XAUUSD",
		"xauusd.raw": "XAUUSD",
		"GOLD":       "XAUUSD",
		"GOLD.cash":  "XAUUSD",
		"NAS100":     "USTEC",
		"US100.cash": "USTEC",
		"USTEC#":     "USTEC",
		"DJ30.m":     "US30",
		"SPX500_pro": "US500",
		"EURUSD+ec":  "EURUSD",
		"SILVER":     "XAGUSD",
	}

	for raw, want := range cases {
		if got := normalizeBrokerSymbol(raw); got != want {
			t.Errorf("normalizeBrokerSymbol(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestVolumeForLots(t *testing.T) {
	// XAUUSD di cTrader biasanya 1 lot = 100 oz -> lotSize = 10000 (100 * 100).
	goldMeta := symbolMeta{
		lotMult:    10000,
		minVolume:  100,
		maxVolume:  500000,
		stepVolume: 100,
	}

	if got := volumeForLots(0.05, goldMeta); got != 500 {
		t.Fatalf("0.05 lot gold = %d, want 500", got)
	}
	if got := volumeForLots(0.015, goldMeta); got != 100 {
		t.Fatalf("step rounding 0.015 lot gold = %d, want 100", got)
	}
	if got := volumeForLots(0.001, goldMeta); got != 100 {
		t.Fatalf("min clamp gold = %d, want 100", got)
	}
	if got := volumeForLots(100, goldMeta); got != 500000 {
		t.Fatalf("max clamp gold = %d, want 500000", got)
	}
}

func TestOnSpotEventScalesAndWakesWaiter(t *testing.T) {
	c := New("acc-1", "cid", "csec")
	const symID int64 = 41

	waiter := make(chan broker.Quote, 1)
	c.mu.Lock()
	c.spotWaiters[symID] = append(c.spotWaiters[symID], waiter)
	c.mu.Unlock()

	c.onSpotEvent(&openapi.ProtoOASpotEvent{
		SymbolId:  proto.Int64(symID),
		Bid:       proto.Uint64(265012000),
		Ask:       proto.Uint64(265035000),
		Timestamp: proto.Int64(1730000000000),
	})

	select {
	case q := <-waiter:
		if q.Bid != 2650.12 || q.Ask != 2650.35 || q.At != 1730000000 {
			t.Fatalf("unexpected quote from waiter: %+v", q)
		}
	default:
		t.Fatal("expected spot waiter to be woken up")
	}

	// Update berikutnya hanya kirim Bid: Ask sebelumnya tidak boleh hilang.
	c.onSpotEvent(&openapi.ProtoOASpotEvent{
		SymbolId: proto.Int64(symID),
		Bid:      proto.Uint64(265020000),
	})

	c.mu.Lock()
	got := c.spots[symID]
	c.mu.Unlock()
	if got.Bid != 2650.20 || got.Ask != 2650.35 {
		t.Fatalf("partial spot update lost Ask: %+v", got)
	}
}

func TestMapOrderError(t *testing.T) {
	for _, code := range []string{"NOT_ENOUGH_MONEY", "not_enough_money", "INSUFFICIENT_MARGIN"} {
		err := mapOrderError(code, "Not enough money to allocate margin")
		if !errors.Is(err, broker.ErrInsufficientMargin) {
			t.Fatalf("mapOrderError(%q) seharusnya membungkus ErrInsufficientMargin, dapat: %v", code, err)
		}
	}

	err := mapOrderError("MARKET_CLOSED", "Market is closed")
	if errors.Is(err, broker.ErrInsufficientMargin) {
		t.Fatalf("mapOrderError(MARKET_CLOSED) tidak boleh dianggap ErrInsufficientMargin: %v", err)
	}
}

func TestCommandContextAndTransportDetection(t *testing.T) {
	cmdCtx, cancel := commandContext(context.Background())
	defer cancel()
	deadline, ok := cmdCtx.Deadline()
	if !ok {
		t.Fatal("commandContext(Background) wajib punya deadline")
	}
	if rem := time.Until(deadline); rem <= 0 || rem > defaultCommandTimeout+time.Second {
		t.Fatalf("sisa deadline tidak sesuai: %v", rem)
	}

	shortCtx, shortCancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer shortCancel()
	preservedCtx, preservedCancel := commandContext(shortCtx)
	defer preservedCancel()
	preservedDeadline, _ := preservedCtx.Deadline()
	if time.Until(preservedDeadline) > 3*time.Second {
		t.Fatalf("deadline pemanggil yang lebih singkat seharusnya dipertahankan, dapat sisa %v", time.Until(preservedDeadline))
	}

	if !isTransportOrTimeoutError(context.DeadlineExceeded) {
		t.Fatal("DeadlineExceeded harus terdeteksi sebagai transport/timeout error")
	}
	if !isTransportOrTimeoutError(io.EOF) {
		t.Fatal("io.EOF harus terdeteksi sebagai transport/timeout error")
	}
	if isTransportOrTimeoutError(errors.New("INVALID_ACCESS_TOKEN")) {
		t.Fatal("error auth bukan transport error")
	}
}
