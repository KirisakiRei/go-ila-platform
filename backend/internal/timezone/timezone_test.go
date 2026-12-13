package timezone

import (
	"testing"
	"time"
)

func TestTradingDayKeyESTAndEDT(t *testing.T) {
	// Musim dingin (EST, UTC-5): 18:00 NY = 23:00 UTC = 06:00 WIB.
	estBefore := time.Date(2026, 12, 8, 22, 59, 59, 0, time.UTC) // 17:59:59 EST / 05:59:59 WIB (9 Des)
	estAt := time.Date(2026, 12, 8, 23, 0, 0, 0, time.UTC)       // 18:00:00 EST / 06:00:00 WIB (9 Des)
	if got := TradingDayKey(estBefore); got != "2026-12-08" {
		t.Fatalf("EST sebelum 18:00 NY = %q, ingin 2026-12-08", got)
	}
	if got := TradingDayKey(estAt); got != "2026-12-09" {
		t.Fatalf("EST tepat 18:00 NY = %q, ingin 2026-12-09", got)
	}

	// Tengah malam WIB (17:00 UTC = 12:00 EST) tidak memotong hari trading.
	midnightWIB := time.Date(2026, 12, 8, 17, 0, 0, 0, time.UTC)
	if got := TradingDayKey(midnightWIB); got != "2026-12-08" {
		t.Fatalf("00:00 WIB (12:00 EST) = %q, ingin tetap 2026-12-08", got)
	}

	// Musim panas (EDT, UTC-4): 18:00 NY = 22:00 UTC = 05:00 WIB.
	edtBefore := time.Date(2026, 7, 8, 21, 59, 59, 0, time.UTC) // 17:59:59 EDT / 04:59:59 WIB (9 Jul)
	edtAt := time.Date(2026, 7, 8, 22, 0, 0, 0, time.UTC)       // 18:00:00 EDT / 05:00:00 WIB (9 Jul)
	if got := TradingDayKey(edtBefore); got != "2026-07-08" {
		t.Fatalf("EDT sebelum 18:00 NY = %q, ingin 2026-07-08", got)
	}
	if got := TradingDayKey(edtAt); got != "2026-07-09" {
		t.Fatalf("EDT tepat 18:00 NY = %q, ingin 2026-07-09", got)
	}
}

func TestTradingDayStartEndAndDSTTransitions(t *testing.T) {
	// Hari normal EST: 2026-12-09 10:00 UTC (05:00 EST) berada pada [8 Des 18:00 EST, 9 Des 18:00 EST).
	cur := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	start := TradingDayStart(cur)
	end := TradingDayEnd(cur)
	if start.In(NY).Hour() != 18 || start.In(NY).Minute() != 0 {
		t.Fatalf("TradingDayStart harus 18:00 NY, dapat %v", start.In(NY))
	}
	if !start.UTC().Equal(time.Date(2026, 12, 8, 23, 0, 0, 0, time.UTC)) {
		t.Fatalf("start UTC = %v, ingin 2026-12-08 23:00 UTC", start.UTC())
	}
	if end.Sub(start) != 24*time.Hour {
		t.Fatalf("durasi hari normal = %v, ingin 24h", end.Sub(start))
	}

	// Spring-forward DST (8 Mar 2026): 7 Mar 18:00 EST -> 8 Mar 18:00 EDT = 23 jam.
	springStart, springEnd, err := TradingDayBounds("2026-03-08")
	if err != nil {
		t.Fatalf("TradingDayBounds spring error: %v", err)
	}
	if springEnd.Sub(springStart) != 23*time.Hour {
		t.Fatalf("durasi hari spring-forward = %v, ingin 23h", springEnd.Sub(springStart))
	}
	if TradingDayKey(springStart) != "2026-03-08" || TradingDayKey(springEnd.Add(-time.Second)) != "2026-03-08" {
		t.Fatalf("bijection spring-forward gagal: start=%s end-1s=%s", TradingDayKey(springStart), TradingDayKey(springEnd.Add(-time.Second)))
	}
	if TradingDayKey(springEnd) != "2026-03-09" {
		t.Fatalf("tepat springEnd harus hari berikutnya, dapat %s", TradingDayKey(springEnd))
	}

	// Fall-back DST (1 Nov 2026): 31 Okt 18:00 EDT -> 1 Nov 18:00 EST = 25 jam.
	fallStart, fallEnd, err := TradingDayBounds("2026-11-01")
	if err != nil {
		t.Fatalf("TradingDayBounds fall error: %v", err)
	}
	if fallEnd.Sub(fallStart) != 25*time.Hour {
		t.Fatalf("durasi hari fall-back = %v, ingin 25h", fallEnd.Sub(fallStart))
	}
	if TradingDayKey(fallStart) != "2026-11-01" || TradingDayKey(fallEnd.Add(-time.Second)) != "2026-11-01" {
		t.Fatalf("bijection fall-back gagal: start=%s end-1s=%s", TradingDayKey(fallStart), TradingDayKey(fallEnd.Add(-time.Second)))
	}
	if TradingDayKey(fallEnd) != "2026-11-02" {
		t.Fatalf("tepat fallEnd harus hari berikutnya, dapat %s", TradingDayKey(fallEnd))
	}
}
