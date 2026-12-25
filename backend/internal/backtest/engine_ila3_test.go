package backtest

import (
	"testing"
	"time"

	"ila-strategy/indicators"
)

func makeILA3Bar(ts time.Time, o, h, l, c float64) indicators.Candle {
	return indicators.Candle{
		Timestamp: ts,
		Open:      o,
		High:      h,
		Low:       l,
		Close:     c,
		IsClosed:  true,
	}
}

func TestEngineRunILA3_EndToEndBullishTPAndDedup(t *testing.T) {
	// Daily cycle (HTF 4H, LTF 15m):
	// Cycle mulai 2026-12-14 18:00 NY = 2026-12-14 23:00 UTC (EST = UTC-5)
	// Q1: 23:00 UTC .. 05:00 UTC (Dec 15)
	// Q2: 05:00 UTC .. 11:00 UTC (Dec 15)
	cycleStart := time.Date(2026, 12, 14, 23, 0, 0, 0, time.UTC)

	// Susun 12 candle HTF 4H sebelum cycleStart + selama cycle agar MinimalCandleHTF terpenuhi,
	// dengan Swing Low HTF valid di level 100.0 (terbentuk pada index 8).
	var htf []indicators.Candle
	htfBase := cycleStart.Add(-11 * 4 * time.Hour)
	for i := 0; i < 15; i++ {
		ts := htfBase.Add(time.Duration(i) * 4 * time.Hour)
		switch i {
		case 7:
			htf = append(htf, makeILA3Bar(ts, 108, 110, 104, 105))
		case 8:
			// Swing Low HTF di 100.0
			htf = append(htf, makeILA3Bar(ts, 105, 106, 100, 104))
		case 9:
			// Konfirmasi swing low HTF (low > 100)
			htf = append(htf, makeILA3Bar(ts, 104, 112, 103, 110))
		case 10, 11, 12, 13, 14:
			// Harga bertahan di atas 100 (tidak close di bawah 100 -> SWL tetap valid)
			htf = append(htf, makeILA3Bar(ts, 110, 115, 105, 111))
		default:
			htf = append(htf, makeILA3Bar(ts, 112, 116, 108, 112))
		}
	}

	// Susun LTF 15m:
	// - Warmup 10 bar sebelum cycleStart
	// - Q1 (23:00..05:00 UTC): swing low Q1 di 102.0
	// - Q2 (05:00..11:00 UTC):
	//   - Masuk HTF SWL (wick <= 100.0, close tetap > 100 agar HTF SWL tidak FTM)
	//   - Membentuk swing low Q2 di 99.5 (menembus Q1 low 102.0 -> SSMT Q1-Q2!)
	//   - Setelah SSMT sah, terbentuk LTF swing low di 101.0, tersapu wick oleh bearish run (open 103.0),
	//     lalu candle bullish close di 104.0 (> 103.0) -> +CISD Model 1!
	//     Entry=104.0, SL=100.5, Risk=3.5, TP=111.0 (RR 1:2).
	//   - Bar berikutnya menyentuh TP 111.0 -> Outcome TP (+2R).
	var ltf []indicators.Candle
	for i := 10; i >= 1; i-- {
		ts := cycleStart.Add(-time.Duration(i) * 15 * time.Minute)
		ltf = append(ltf, makeILA3Bar(ts, 110, 112, 108, 110))
	}

	// Q1 bars (mulai 23:00 UTC): swing low Q1 di 102.0 (bar 1)
	ltf = append(ltf,
		makeILA3Bar(cycleStart.Add(0*15*time.Minute), 108, 109, 105, 106),
		makeILA3Bar(cycleStart.Add(1*15*time.Minute), 106, 107, 102, 105), // Q1 Swing Low = 102.0
		makeILA3Bar(cycleStart.Add(2*15*time.Minute), 105, 109, 104, 108), // konfirmasi swing low Q1
		makeILA3Bar(cycleStart.Add(3*15*time.Minute), 108, 110, 107, 109),
	)

	// Q2 bars (mulai 05:00 UTC = cycleStart + 6h):
	q2Start := cycleStart.Add(6 * time.Hour)
	ltf = append(ltf,
		makeILA3Bar(q2Start.Add(0*15*time.Minute), 106, 107, 103, 104),
		makeILA3Bar(q2Start.Add(1*15*time.Minute), 104, 105, 99.5, 101), // Masuk HTF SWL <=100 & calon Q2 SWL 99.5
		makeILA3Bar(q2Start.Add(2*15*time.Minute), 101, 105, 100.5, 104), // konfirmasi Q2 SWL 99.5 -> SSMT Q1-Q2 SAH!
		// LTF Swing Low baru setelah SSMT (di 101.5)
		makeILA3Bar(q2Start.Add(3*15*time.Minute), 104, 105, 102.5, 103),
		makeILA3Bar(q2Start.Add(4*15*time.Minute), 103, 104, 101.5, 102.5), // LTF SWL = 101.5
		makeILA3Bar(q2Start.Add(5*15*time.Minute), 102.5, 105, 102.0, 104.5), // konfirmasi LTF SWL = 101.5
		// Rangkaian bearish menyapu wick LTF SWL 101.5 (close >= 101.5 -> valid +CISD Model 1)
		makeILA3Bar(q2Start.Add(6*15*time.Minute), 104.0, 104.2, 102.2, 103.0), // bearish 1 (CISD level = open 104.0)
		makeILA3Bar(q2Start.Add(7*15*time.Minute), 103.0, 103.2, 101.0, 101.8), // bearish 2 menyapu 101.5, low 101.0 (SL=101.0)
		// Candle konfirmasi +CISD: bullish body close di atas 104.0 -> Entry = 104.5
		makeILA3Bar(q2Start.Add(8*15*time.Minute), 101.8, 105.0, 101.7, 104.5),
		// Bar pasca-entry: naik perlahan lalu hit TP (104.5 + 2*(104.5-101.0) = 111.5)
		makeILA3Bar(q2Start.Add(9*15*time.Minute), 104.5, 108.0, 104.0, 107.5),
		makeILA3Bar(q2Start.Add(10*15*time.Minute), 107.5, 112.0, 107.0, 111.8), // Hit TP 111.5!
		makeILA3Bar(q2Start.Add(11*15*time.Minute), 111.8, 113.0, 111.0, 112.0),
	)

	params := Params{
		Strategy:        "ila-3.0",
		Symbol:          "XAUUSD",
		HTF:             "H4",
		LTF:             "M15",
		From:            cycleStart,
		To:              q2Start.Add(12 * 15 * time.Minute),
		Equity:          10_000,
		RiskPercent:     1.0,
		MaxTradesPerDay: 2,
		MaxLossesPerDay: 2,
		StopAfterWin:    true,
	}

	res, windows, err := NewEngine().Run(params, htf, ltf)
	if err != nil {
		t.Fatalf("Engine.Run(ila-3.0) error: %v", err)
	}
	if res.TotalTrades != 1 {
		t.Fatalf("TotalTrades = %d, want 1 (entries=%+v)", res.TotalTrades, res.Entries)
	}
	if len(windows) != 1 {
		t.Fatalf("len(windows) = %d, want 1", len(windows))
	}

	got := res.Entries[0]
	if got.Direction != DirectionBuy {
		t.Fatalf("Direction = %q, want BUY", got.Direction)
	}
	if got.Outcome != OutcomeTakeProfit {
		t.Fatalf("Outcome = %q, want TP", got.Outcome)
	}
	if got.PlannedRR != 2.0 || got.ActualR != 2.0 {
		t.Fatalf("PlannedRR=%.2f ActualR=%.2f, want 2.00", got.PlannedRR, got.ActualR)
	}
	if got.Levels.CISD == nil || got.Levels.Sweep == nil {
		t.Fatalf("Levels tidak lengkap: %+v", got.Levels)
	}
}
