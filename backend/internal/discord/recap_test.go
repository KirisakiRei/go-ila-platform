package discord

import (
	"strings"
	"testing"
	"time"

	"ila/backend/internal/model"
)

func TestDuePeriodicRecapWindows(t *testing.T) {
	// Sabtu 12 Des 2026 jam 06:05 WIB -> Weekly W50 (Senin 07–Sabtu 12 Des 2026).
	sat := time.Date(2026, 12, 12, 6, 5, 0, 0, WIBLocation)
	got := DuePeriodicRecapWindows(sat, 6)
	if len(got) != 1 || got[0].PeriodType != model.RecapPeriodWeekly || got[0].PeriodKey != "2026-W50" ||
		got[0].StartDate != "2026-12-07" || got[0].EndDate != "2026-12-12" {
		t.Fatalf("jadwal Sabtu tidak sesuai: %+v", got)
	}

	// Sabtu sebelum jam rekap (05:59 WIB) -> belum jatuh tempo.
	if early := DuePeriodicRecapWindows(time.Date(2026, 12, 12, 5, 59, 0, 0, WIBLocation), 6); len(early) != 0 {
		t.Fatalf("Sabtu sebelum recapHourWIB harus kosong, dapat %+v", early)
	}

	// Minggu 13 Des 2026 jam 01:45 WIB -> catch-up Weekly W50 dengan key identik.
	sun := time.Date(2026, 12, 13, 1, 45, 0, 0, WIBLocation)
	gotSun := DuePeriodicRecapWindows(sun, 6)
	if len(gotSun) != 1 || gotSun[0].PeriodType != model.RecapPeriodWeekly || gotSun[0].PeriodKey != "2026-W50" ||
		gotSun[0].StartDate != "2026-12-07" || gotSun[0].EndDate != "2026-12-12" {
		t.Fatalf("catch-up Minggu tidak sesuai: %+v", gotSun)
	}

	// Senin 14 Des 2026 jam 06:05 WIB -> tidak kirim weekly lagi.
	if mon := DuePeriodicRecapWindows(time.Date(2026, 12, 14, 6, 5, 0, 0, WIBLocation), 6); len(mon) != 0 {
		t.Fatalf("Senin tidak boleh memicu rekap mingguan, dapat %+v", mon)
	}

	// 1 April 2026 (Rabu) -> Monthly (Maret 2026) + Quarterly (Q1 2026).
	apr1 := time.Date(2026, 4, 1, 6, 0, 0, 0, WIBLocation)
	got = DuePeriodicRecapWindows(apr1, 6)
	if len(got) != 2 {
		t.Fatalf("1 April harus 2 periode (monthly+quarterly), dapat %+v", got)
	}
	if got[0].PeriodType != model.RecapPeriodMonthly || got[0].PeriodKey != "2026-03" ||
		got[0].StartDate != "2026-03-01" || got[0].EndDate != "2026-03-31" {
		t.Fatalf("monthly 1 Apr salah: %+v", got[0])
	}
	if got[1].PeriodType != model.RecapPeriodQuarterly || got[1].PeriodKey != "2026-Q1" ||
		got[1].StartDate != "2026-01-01" || got[1].EndDate != "2026-03-31" {
		t.Fatalf("quarterly 1 Apr salah: %+v", got[1])
	}

	// 1 Januari 2027 (Jumat) -> Monthly (Des 2026) + Quarterly (Q4 2026) + Yearly (2026).
	jan1 := time.Date(2027, 1, 1, 7, 0, 0, 0, WIBLocation)
	got = DuePeriodicRecapWindows(jan1, 6)
	if len(got) != 3 {
		t.Fatalf("1 Jan 2027 harus 3 periode (monthly+quarterly+yearly), dapat %+v", got)
	}
	if got[2].PeriodType != model.RecapPeriodYearly || got[2].PeriodKey != "2026" ||
		got[2].StartDate != "2026-01-01" || got[2].EndDate != "2026-12-31" {
		t.Fatalf("yearly 1 Jan salah: %+v", got[2])
	}
}

func TestComputeRecapStatsAndPeriodicEmbed(t *testing.T) {
	win := RecapPeriodWindow{
		PeriodType: model.RecapPeriodWeekly,
		PeriodKey:  "2026-W50",
		Label:      "W50 (07–13 Des 2026)",
		StartDate:  "2026-12-07",
		EndDate:    "2026-12-13",
	}
	items := []RecapItem{
		{Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", RiskReward: 2, EvalStatus: model.EvalTP, EvalRLower: 2, SentDate: "2026-12-07"},
		{Symbol: "XAUUSD", Direction: "SELL", Htf: "H4", Ltf: "M15", RiskReward: 2, EvalStatus: model.EvalTP, EvalRLower: 2, SentDate: "2026-12-07"},
		{Symbol: "BTCUSDT", Direction: "BUY", Htf: "H1", Ltf: "M5", RiskReward: 2, EvalStatus: model.EvalSL, EvalRLower: -1, SentDate: "2026-12-08"},
		{Symbol: "BTCUSDT", Direction: "SELL", Htf: "H1", Ltf: "M5", RiskReward: 2, EvalStatus: model.EvalSL, EvalRLower: -1, SentDate: "2026-12-08"},
		{Symbol: "EURUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", RiskReward: 2, EvalStatus: model.EvalTP, EvalRLower: 2, SentDate: "2026-12-09"},
		{Symbol: "XAUUSD", Direction: "BUY", Htf: "H1", Ltf: "M5", RiskReward: 2, EvalStatus: model.EvalRunning, SentDate: "2026-12-10"},
	}

	stats := ComputeRecapStats(win, items)
	if stats.TotalSignals != 6 || stats.TPCount != 3 || stats.SLCount != 2 || stats.RunningCount != 1 {
		t.Fatalf("hitung status salah: %+v", stats)
	}
	if stats.WinRate != 60 || stats.NetR != 4 || stats.MaxWinStreak != 2 || stats.MaxLossStreak != 2 || stats.MaxDrawdownR != 2 {
		t.Fatalf("metrik performa salah: %+v", stats)
	}
	if len(stats.SubPeriods) != 4 || len(stats.BySymbol) != 3 || stats.BySymbol[0].Key != "XAUUSD" {
		t.Fatalf("breakdown salah: sub=%+v sym=%+v", stats.SubPeriods, stats.BySymbol)
	}
	if !strings.Contains(stats.BreakdownJSON(), "XAUUSD") {
		t.Fatalf("BreakdownJSON tidak memuat simbol: %s", stats.BreakdownJSON())
	}

	embed := BuildPeriodicRecapEmbed(win, stats)
	if embed.Color != colorBuy || !strings.Contains(embed.Title, "Rekap Mingguan") {
		t.Fatalf("embed mingguan tidak sesuai: %+v", embed)
	}
	if !strings.Contains(embed.Description, "Rincian Harian") || !strings.Contains(embed.Description, "Performa Pair") {
		t.Fatalf("deskripsi embed kurang: %s", embed.Description)
	}
	if !strings.Contains(embed.Description, "0 TP, 0 SL, 1 Running") ||
		!strings.Contains(embed.Description, "2 TP / 0 SL / 1 Running") ||
		!strings.Contains(embed.Description, "0 TP / 2 SL / 1 Running") {
		t.Fatalf("embed harus menampilkan jumlah Running pada rincian harian, pair, dan cycle: %s", embed.Description)
	}
}

func TestRecapCarryOverFormattingDailyAndPeriodic(t *testing.T) {
	closedTue := time.Date(2026, 12, 22, 14, 30, 0, 0, WIBLocation)
	carry := []RecapCarryOver{
		{
			Symbol:     "XAUUSD",
			Direction:  "SELL",
			Htf:        "W",
			Ltf:        "H4",
			RiskReward: 2.0,
			EvalStatus: model.EvalTP,
			EvalRLower: 2.0,
			SentDate:   "2026-12-14",
			ClosedAt:   closedTue,
			DailySeq:   3,
			CycleSeq:   1,
			GuildID:    "111",
			ChannelID:  "222",
			MessageID:  "333",
		},
		{
			Symbol:     "BTCUSDT",
			Direction:  "BUY",
			Htf:        "D",
			Ltf:        "H1",
			RiskReward: 2.0,
			EvalStatus: model.EvalSL,
			EvalRLower: -1.0,
			SentDate:   "2026-12-18",
			ClosedAt:   closedTue,
			DailySeq:   0,
			CycleSeq:   0,
		},
	}

	// 1. Rekap mingguan: menampilkan heading mingguan, link Call #03, Entry, Cycle #1, dan tanggal Tutup.
	win := RecapPeriodWindow{
		PeriodType: model.RecapPeriodWeekly,
		PeriodKey:  "2026-W52",
		Label:      "W52 (21–26 Des 2026)",
		StartDate:  "2026-12-21",
		EndDate:    "2026-12-26",
	}
	items := []RecapItem{
		{Symbol: "XAUUSD", Direction: "BUY", Htf: "H4", Ltf: "M15", RiskReward: 2, EvalStatus: model.EvalTP, EvalRLower: 2, SentDate: "2026-12-22"},
	}
	stats := ComputeRecapStats(win, items)
	stats.CarryOvers = carry
	weeklyEmbed := BuildPeriodicRecapEmbed(win, stats)

	wantWeekly := []string{
		"📌 **Update Sinyal Minggu Sebelumnya**",
		"• ✅ **XAUUSD** `SELL` — **TP `+2.0R`** · [Call #03](https://discord.com/channels/111/222/333) · Entry 14 Des · `W/H4` #1 · Tutup Sel 22 Des",
		"• ❌ **BTCUSDT** `BUY` — **SL `-1.0R`** · Entry 18 Des · `D/H1` · Tutup Sel 22 Des",
	}
	for _, w := range wantWeekly {
		if !strings.Contains(weeklyEmbed.Description, w) {
			t.Fatalf("weekly carry-over kurang %q\ndeskripsi:\n%s", w, weeklyEmbed.Description)
		}
	}
	// Pastikan metrik W52 tidak terpengaruh carry-over (tetap 1 total, 1 TP / 0 SL, +2.0R).
	if stats.TotalSignals != 1 || stats.TPCount != 1 || stats.SLCount != 0 || stats.NetR != 2.0 {
		t.Fatalf("carry-over tidak boleh ikut dijumlahkan ke stats W52: %+v", stats)
	}

	// 2. Rekap harian: heading harian, tanpa bagian Tutup (karena sudah di hari itu).
	dailyEmbed := BuildRecapEmbed("2026-12-22", items, carry...)
	if !strings.Contains(dailyEmbed.Description, "📌 **Update Sinyal Hari Sebelumnya**") {
		t.Fatalf("daily carry-over heading salah:\n%s", dailyEmbed.Description)
	}
	wantDailyLine := "• ✅ **XAUUSD** `SELL` — **TP `+2.0R`** · [Call #03](https://discord.com/channels/111/222/333) · Entry 14 Des · `W/H4` #1"
	if !strings.Contains(dailyEmbed.Description, wantDailyLine) {
		t.Fatalf("daily carry-over line salah, ingin %q\ndeskripsi:\n%s", wantDailyLine, dailyEmbed.Description)
	}
	if strings.Contains(dailyEmbed.Description, "Tutup Sel 22 Des") {
		t.Fatalf("daily carry-over tidak perlu mengulang tanggal tutup:\n%s", dailyEmbed.Description)
	}

	// 3. Hari tanpa sinyal baru tetapi ada carry-over tutup tetap rapi.
	quietEmbed := BuildRecapEmbed("2026-12-22", nil, carry[0])
	if !strings.Contains(quietEmbed.Description, "Tidak ada sinyal baru hari ini") ||
		!strings.Contains(quietEmbed.Description, wantDailyLine) {
		t.Fatalf("daily quiet carry-over salah:\n%s", quietEmbed.Description)
	}

	// 4. Pembatasan maks 8 baris carry-over agar embed tetap aman di bawah limit Discord.
	many := make([]RecapCarryOver, 10)
	for i := range many {
		many[i] = carry[0]
	}
	sec := formatCarryOverSection(model.RecapPeriodMonthly, many)
	if !strings.Contains(sec, "📌 **Update Sinyal Bulan Sebelumnya**") || !strings.Contains(sec, "*...dan 2 sinyal lainnya.*") {
		t.Fatalf("truncation carry-over salah:\n%s", sec)
	}
}
