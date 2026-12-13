package snapshot

import (
	"testing"

	"ila/backend/internal/market"
)

func makeSyntheticCandles(startUnix, stepSec int64, n int, base float64) []market.Candle {
	out := make([]market.Candle, n)
	p := base
	for i := 0; i < n; i++ {
		delta := 1.25
		if i%3 == 0 {
			delta = -0.85
		}
		o := p
		c := p + delta
		h := max(o, c) + 0.75
		l := min(o, c) - 0.65
		out[i] = market.Candle{
			Time:  startUnix + int64(i)*stepSec,
			Open:  o,
			High:  h,
			Low:   l,
			Close: c,
		}
		p = c
	}
	return out
}

func TestEncodeDecodeGzipRoundTripAndCompactSize(t *testing.T) {
	htf := makeSyntheticCandles(1760000000, 14400, 45, 3700.5)
	ltf := makeSyntheticCandles(1760000000, 900, 160, 3710.25)

	blob, err := EncodeGzip(htf, ltf)
	if err != nil {
		t.Fatalf("EncodeGzip failed: %v", err)
	}
	if len(blob) == 0 || len(blob) > 6000 {
		t.Fatalf("unexpected compressed snapshot size: %d bytes (expected <= 6000)", len(blob))
	}

	gotHTF, gotLTF, err := DecodeGzip(blob)
	if err != nil {
		t.Fatalf("DecodeGzip failed: %v", err)
	}
	if len(gotHTF) != len(htf) || len(gotLTF) != len(ltf) {
		t.Fatalf("count mismatch: got (%d, %d), want (%d, %d)", len(gotHTF), len(gotLTF), len(htf), len(ltf))
	}
	if gotHTF[0] != htf[0] || gotLTF[len(ltf)-1] != ltf[len(ltf)-1] {
		t.Fatalf("round-trip values differ")
	}
}

func TestSliceWindowBoundsAndCap(t *testing.T) {
	base := int64(1760000000)
	step := int64(900) // M15
	all := makeSyntheticCandles(base, step, 400, 3700)

	entry := base + 100*step
	exit := base + 140*step
	sliced := SliceWindow(all, entry, exit, step, 30, 10, 220)
	if len(sliced) != 81 {
		t.Fatalf("want 81 bars (30 pre + 41 trade + 10 post), got %d", len(sliced))
	}
	if sliced[0].Time != entry-30*step || sliced[len(sliced)-1].Time != exit+10*step {
		t.Fatalf("window bounds wrong: [%d, %d]", sliced[0].Time, sliced[len(sliced)-1].Time)
	}

	// Verify hard cap keeps both entry context and exit tail.
	longExit := base + 350*step
	capped := SliceWindow(all, entry, longExit, step, 30, 10, 120)
	if len(capped) != 120 {
		t.Fatalf("want capped 120 bars, got %d", len(capped))
	}
	if capped[0].Time != entry-30*step || capped[len(capped)-1].Time != longExit+10*step {
		t.Fatalf("capped window lost start or end anchor: [%d, %d]", capped[0].Time, capped[len(capped)-1].Time)
	}
}
