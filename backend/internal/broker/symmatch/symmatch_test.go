package symmatch

import (
	"math"
	"testing"
)

func TestCanonicalAndStripCore(t *testing.T) {
	cases := []struct {
		raw       string
		wantCore  string
		wantCanon string
	}{
		{"XAUUSD", "XAUUSD", "XAUUSD"},
		{"XAUUSDc", "XAUUSD", "XAUUSD"},
		{"XAUUSDm", "XAUUSD", "XAUUSD"},
		{"XAUUSD.pro", "XAUUSD", "XAUUSD"},
		{"XAUUSD_raw", "XAUUSD", "XAUUSD"},
		{"GOLDmicro", "GOLD", "XAUUSD"},
		{"#GOLD.cash", "GOLD", "XAUUSD"},
		{"EUR/USD", "EURUSD", "EURUSD"},
		{"EURUSDc", "EURUSD", "EURUSD"},
		{"BTCUSDc", "BTCUSD", "BTCUSD"},
		{"BTCUSDTc", "BTCUSDT", "BTCUSDT"},
		{"BTCUSDT", "BTCUSDT", "BTCUSDT"},
		{"USTECc", "USTEC", "USTEC"},
		{"NAS100.cash", "NAS100", "USTEC"},
		{"US100Cash", "US100", "USTEC"},
		{"US100m", "US100", "USTEC"},
		{"NDX100.r", "NDX100", "USTEC"},
		{"NASDAQ100", "NASDAQ100", "USTEC"},
		{"USATEC", "USATEC", "USTEC"},
		{"GER40.pro", "GER40", "GER40"},
		{"DE40Cash", "DE40", "GER40"},
		{"USOILc", "USOIL", "USOIL"},
		{"WTI.cash", "WTI", "USOIL"},
		{"ETHBTCc", "ETHBTC", "ETHBTC"},
	}

	for _, tc := range cases {
		if got := StripCore(tc.raw); got != tc.wantCore {
			t.Errorf("StripCore(%q) = %q, want %q", tc.raw, got, tc.wantCore)
		}
		if got := Canonical(tc.raw); got != tc.wantCanon {
			t.Errorf("Canonical(%q) = %q, want %q", tc.raw, got, tc.wantCanon)
		}
	}
}

func TestResolveDynamicBrokerSymbols(t *testing.T) {
	exnessCent := []Candidate{
		{Raw: "XAUUSD", Tradeable: false}, // view-only must be skipped
		{Raw: "XAUUSDc", BaseCurrency: "XAU", QuoteCurrency: "USD", Tradeable: true, Preferred: true},
		{Raw: "BTCUSDc", BaseCurrency: "BTC", QuoteCurrency: "USD", Tradeable: true, Preferred: true},
		{Raw: "BTCUSDTc", BaseCurrency: "BTC", QuoteCurrency: "USDT", Tradeable: true, Preferred: true},
		{Raw: "USTECc", Tradeable: true, Preferred: true},
		{Raw: "EURUSDc", BaseCurrency: "EUR", QuoteCurrency: "USD", Tradeable: true, Preferred: true},
		{Raw: "USOILc", Tradeable: true, Preferred: true},
	}

	tests := []struct {
		name   string
		target string
		cands  []Candidate
		want   string
	}{
		{"Exness Cent XAUUSD skips view-only", "XAUUSD", exnessCent, "XAUUSDc"},
		{"Exness Cent BTCUSD exact over BTCUSDTc", "BTCUSD", exnessCent, "BTCUSDc"},
		{"Exness Cent BTCUSDT exact over BTCUSDc", "BTCUSDT", exnessCent, "BTCUSDTc"},
		{"Exness Cent NAS100 maps to USTECc", "NAS100", exnessCent, "USTECc"},
		{"Exness Cent US100 maps to USTECc", "US100", exnessCent, "USTECc"},
		{"Exness Cent USTEC maps to USTECc", "USTEC", exnessCent, "USTECc"},
		{"Exness Cent EURUSD maps to EURUSDc", "EURUSD", exnessCent, "EURUSDc"},
		{"Match-Trader Nasdaq variations", "USTEC", []Candidate{
			{Raw: "US100.cash", Tradeable: true},
			{Raw: "US100_H26", Tradeable: true},
		}, "US100.cash"},
		{"cTrader Nasdaq NDX100 alias", "NAS100", []Candidate{
			{Raw: "NDX100.pro", Tradeable: true},
			{Raw: "US30.pro", Tradeable: true},
		}, "NDX100.pro"},
		{"Crypto cross fallback when only BTCUSDc exists", "BTCUSDT", []Candidate{
			{Raw: "BTCUSDc", Tradeable: true},
		}, "BTCUSDc"},
		{"Metadata fallback for exotic broker symbol", "XAUUSD", []Candidate{
			{Raw: "EXOTICGOLD99", BaseCurrency: "XAU", QuoteCurrency: "USD", Tradeable: true},
		}, "EXOTICGOLD99"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := Resolve(tc.target, tc.cands)
			if !ok {
				t.Fatalf("Resolve(%q) failed, want %q", tc.target, tc.want)
			}
			if got.Raw != tc.want {
				t.Fatalf("Resolve(%q) = %q, want %q", tc.target, got.Raw, tc.want)
			}
		})
	}
}

func TestQuoteToAccountRate(t *testing.T) {
	rates := map[string]float64{
		"USDJPY": 150.0,
		"USDIDR": 16000.0,
		"EURUSD": 1.10,
	}
	lookup := func(pair string) float64 { return rates[pair] }

	cases := []struct {
		quote, acct string
		want        float64
	}{
		{"USD", "USD", 1.0},
		{"USD", "USC", 100.0},
		{"USD", "IDR", 16000.0},
		{"JPY", "USD", 1.0 / 150.0},
		{"JPY", "USC", 100.0 / 150.0},
		{"JPY", "IDR", 16000.0 / 150.0},
		{"USD", "EUR", 1.0 / 1.10},
		{"USDT", "USD", 1.0},
	}

	for _, tc := range cases {
		got, ok := QuoteToAccountRate(tc.quote, tc.acct, lookup)
		if !ok {
			t.Fatalf("QuoteToAccountRate(%q, %q) not ok", tc.quote, tc.acct)
		}
		if math.Abs(got-tc.want) > 1e-6 {
			t.Fatalf("QuoteToAccountRate(%q, %q) = %v, want %v", tc.quote, tc.acct, got, tc.want)
		}
	}
}
