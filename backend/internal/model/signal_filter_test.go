package model

import "testing"

func TestMatchesCycleFilter(t *testing.T) {
	irlBullishJSON := `{"detected":true,"direction":"BULLISH","fvg":{"type":"BISI","top":3805,"bottom":3800},"details":"BISI H4: C2 valid"}`
	irlBearishJSON := `{"detected":true,"direction":"BEARISH","fvg":{"type":"SIBI","top":3810,"bottom":3806},"details":"SIBI H4: C2 valid"}`
	erlBullishJSON := `{"detected":true,"direction":"BULLISH","details":"Swing Low H4: C2 valid (acuan 3790.00)"}`
	erlBearishJSON := `{"detected":true,"direction":"BEARISH","details":"Swing High H4: C2 valid (acuan 3820.00)"}`

	cases := []struct {
		name      string
		bias      string
		htfType   string
		direction string
		sweepJSON string
		want      bool
	}{
		{"default both lolos semua", "both", "both", "SELL", erlBearishJSON, true},
		{"kosong dianggap both", "", "", "SELL", erlBearishJSON, true},
		{"bullish + irl lolos BUY BISI", "bullish", "irl", "BUY", irlBullishJSON, true},
		{"bullish + irl tolak SELL SIBI", "bullish", "irl", "SELL", irlBearishJSON, false},
		{"bullish + irl tolak BUY ERL", "bullish", "irl", "BUY", erlBullishJSON, false},
		{"bullish + irl tolak SELL ERL", "bullish", "irl", "SELL", erlBearishJSON, false},
		{"bearish + erl lolos SELL Swing High", "bearish", "erl", "SELL", erlBearishJSON, true},
		{"bearish + erl tolak SELL IRL", "bearish", "erl", "SELL", irlBearishJSON, false},
		{"radar idle NEUTRAL tetap lolos scanning", "bullish", "irl", "NEUTRAL", "", true},
		{"radar sweep tanpa direction di kolom utama baca htf_sweep.direction", "bullish", "both", "NEUTRAL", erlBearishJSON, false},
		{"key_level_kind eksplisit diprioritaskan", "both", "erl", "BUY", `{"key_level_kind":"ERL","direction":"BULLISH"}`, true},
		{"ila 3 tanpa penanda ERL/IRL pass-through htf filter tapi tetap cek bias", "bullish", "irl", "SELL", `{"detected":true,"direction":"BEARISH","details":"HTF swept"}`, false},
		{"ila 3 bullish tanpa penanda ERL/IRL lolos", "bullish", "irl", "BUY", `{"detected":true,"direction":"BULLISH","details":"HTF swept"}`, true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := MatchesCycleFilter(tc.bias, tc.htfType, tc.direction, tc.sweepJSON)
			if got != tc.want {
				t.Fatalf("MatchesCycleFilter(%q, %q, %q) = %v, want %v", tc.bias, tc.htfType, tc.direction, got, tc.want)
			}
		})
	}
}
