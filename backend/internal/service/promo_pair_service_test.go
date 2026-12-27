package service

import (
	"context"
	"testing"
	"time"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
)

type stubPromoPairReader struct {
	res *model.PromoPairRestriction
}

func (s stubPromoPairReader) ActivePromoPairRestriction(_ context.Context, _ string, _ time.Time) (*model.PromoPairRestriction, error) {
	return s.res, nil
}

func TestAccountServicePromoPairRestrictionAutoSeedsAndGuards(t *testing.T) {
	ctx := context.Background()
	user := newTestUser("plus")
	svc, _, _ := newTestAccountService(t, user, &fakeStrategies{ila3: "off"})

	// Simulasikan user pre-register yang sudah menerima pair bawaan (XAUUSD, EURUSD, USTEC) saat daftar.
	if err := svc.SubscribeDefaults(ctx, userIDTest); err != nil {
		t.Fatalf("SubscribeDefaults: %v", err)
	}

	rules, canonical := model.ParseAllowedPairs("XAUUSD:FOREXCOM,BTCUSD,BTCUSDT")
	until := time.Date(2027, 2, 1, 0, 0, 0, 0, time.UTC)
	SetAccountPromoPairReader(svc, stubPromoPairReader{
		res: &model.PromoPairRestriction{
			CouponCode:   "LAUNCH2027",
			AllowedPairs: canonical,
			LockedUntil:  &until,
			Rules:        rules,
		},
	})

	// 1. ListSubscriptions harus auto-memasang 3 pair promo & menyembunyikan EURUSD/USTEC.
	list, err := svc.ListSubscriptions(ctx, userIDTest)
	if err != nil {
		t.Fatalf("ListSubscriptions: %v", err)
	}
	gotSyms := make(map[string]string, len(list))
	for _, item := range list {
		gotSyms[item.Symbol] = item.FeedSource
	}
	if len(gotSyms) != 3 {
		t.Fatalf("jumlah watchlist promo = %d (%+v), ingin 3 (XAUUSD, BTCUSD, BTCUSDT)", len(gotSyms), gotSyms)
	}
	if gotSyms["XAUUSD"] != "FOREXCOM" {
		t.Errorf("XAUUSD feed = %q, ingin FOREXCOM", gotSyms["XAUUSD"])
	}
	if _, ok := gotSyms["BTCUSD"]; !ok {
		t.Errorf("BTCUSD seharusnya otomatis terpasang")
	}
	if _, ok := gotSyms["BTCUSDT"]; !ok {
		t.Errorf("BTCUSDT seharusnya otomatis terpasang")
	}
	if _, leaked := gotSyms["EURUSD"]; leaked {
		t.Errorf("EURUSD tidak boleh tampil selama promo aktif")
	}

	// 2. Subscribe pair luar atau feed salah harus ditolak.
	if _, err := svc.Subscribe(ctx, userIDTest, dto.CreateSubscriptionRequest{Symbol: "EURUSD", FeedSource: "FOREXCOM"}); err == nil {
		t.Fatal("Subscribe EURUSD selama promo seharusnya ditolak")
	}
	if _, err := svc.Subscribe(ctx, userIDTest, dto.CreateSubscriptionRequest{Symbol: "XAUUSD", FeedSource: "OANDA"}); err == nil {
		t.Fatal("Subscribe XAUUSD:OANDA selama promo seharusnya ditolak (pin FOREXCOM)")
	}
	if _, err := svc.Subscribe(ctx, userIDTest, dto.CreateSubscriptionRequest{Symbol: "XAUUSD", FeedSource: "FOREXCOM"}); err != nil {
		t.Fatalf("Subscribe XAUUSD:FOREXCOM seharusnya diizinkan: %v", err)
	}
}
