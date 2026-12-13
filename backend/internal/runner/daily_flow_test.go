package runner

import (
	"testing"
	"time"
)

// Aturan harian yang disepakati owner:
//
//	Maksimal 2 trade per hari.
//	Trade pertama menang  -> berhenti, tidak boleh trade kedua.
//	Trade pertama kalah   -> boleh trade kedua.
//	Trade kedua apa pun   -> berhenti.
//
// Tes ini menelusuri alur itu langkah demi langkah, bukan memeriksa satu
// status lepas, agar urutannya tidak bisa rusak tanpa ketahuan.
func TestAlurDuaTradePerHari(t *testing.T) {
	policy := DefaultDailyPolicy().Clamp()

	type langkah struct {
		nama   string
		status DailyStatus
		want   RejectReason
	}

	skenario := []struct {
		nama    string
		langkah []langkah
	}{
		{
			nama: "trade pertama menang lalu berhenti",
			langkah: []langkah{
				{"awal hari", DailyStatus{}, RejectNone},
				{"setelah 1 win", DailyStatus{WinCount: 1, TotalTrades: 1}, RejectDailyWin},
			},
		},
		{
			nama: "trade pertama kalah lalu boleh trade kedua",
			langkah: []langkah{
				{"awal hari", DailyStatus{}, RejectNone},
				{"setelah 1 loss", DailyStatus{LossCount: 1, TotalTrades: 1}, RejectNone},
				// Setelah trade kedua menang: win menghentikan hari.
				{"setelah 1 loss + 1 win", DailyStatus{LossCount: 1, WinCount: 1, TotalTrades: 2}, RejectDailyWin},
			},
		},
		{
			nama: "trade pertama kalah, trade kedua kalah",
			langkah: []langkah{
				{"awal hari", DailyStatus{}, RejectNone},
				{"setelah 1 loss", DailyStatus{LossCount: 1, TotalTrades: 1}, RejectNone},
				{"setelah 2 loss", DailyStatus{LossCount: 2, TotalTrades: 2}, RejectDailyQuota},
			},
		},
		{
			nama: "belum ada trade tapi ada posisi hidup",
			langkah: []langkah{
				{"posisi masih open", DailyStatus{OpenCount: 1, TotalTrades: 1}, RejectOpenPosition},
			},
		},
	}

	for _, sk := range skenario {
		t.Run(sk.nama, func(t *testing.T) {
			for _, l := range sk.langkah {
				if got := EvaluateDaily(l.status, policy); got != l.want {
					t.Fatalf("%s: EvaluateDaily(%+v) = %q, ingin %q",
						l.nama, l.status, got, l.want)
				}
			}
		})
	}
}

// Satu loss saja tidak boleh mengunci hari; kuota yang mengunci.
func TestSatuLossTidakMengunciHari(t *testing.T) {
	policy := DefaultDailyPolicy().Clamp()
	status := DailyStatus{LossCount: 1, TotalTrades: 1}

	if reason := EvaluateDaily(status, policy); reason != RejectNone {
		t.Fatalf("satu loss seharusnya masih boleh entry, dapat %q", reason)
	}
}

// Hari baru mengembalikan kuota: status kosong berarti boleh entry lagi.
func TestHariBaruKuotaPulih(t *testing.T) {
	policy := DefaultDailyPolicy().Clamp()

	kemarin := DailyStatus{WinCount: 1, TotalTrades: 2}
	if reason := EvaluateDaily(kemarin, policy); reason == RejectNone {
		t.Fatal("hari yang sudah menang seharusnya terkunci")
	}

	hariIni := DailyStatus{}
	if reason := EvaluateDaily(hariIni, policy); reason != RejectNone {
		t.Fatalf("hari baru seharusnya boleh entry, dapat %q", reason)
	}
}

func TestMaxWinStopPerAkunDanResetWIB(t *testing.T) {
	// max_win_stop = 2 pada kuota 5 trade/hari: 1 win belum mengunci, 2 win mengunci.
	p2 := DailyPolicy{MaxTrades: 5, StopAfterWin: true, MaxWinStop: 2, MaxLosses: 5}.Clamp()
	if got := EvaluateDaily(DailyStatus{WinCount: 1, TotalTrades: 1}, p2); got != RejectNone {
		t.Fatalf("1 win dengan max_win_stop=2 harus masih lolos, dapat %q", got)
	}
	if got := EvaluateDaily(DailyStatus{WinCount: 2, TotalTrades: 2}, p2); got != RejectDailyWin {
		t.Fatalf("2 win dengan max_win_stop=2 harus terkunci, dapat %q", got)
	}

	// max_win_stop = 0 (nonaktif): win tidak mengunci sampai mencapai MaxTrades.
	p0 := DailyPolicy{MaxTrades: 5, StopAfterWin: false, MaxWinStop: 0, MaxLosses: 5}.Clamp()
	if got := EvaluateDaily(DailyStatus{WinCount: 4, TotalTrades: 4}, p0); got != RejectNone {
		t.Fatalf("4 win dengan max_win_stop=0 harus masih lolos, dapat %q", got)
	}
	if got := EvaluateDaily(DailyStatus{WinCount: 5, TotalTrades: 5}, p0); got != RejectDailyQuota {
		t.Fatalf("trade ke-6 harus ditolak kuota habis, dapat %q", got)
	}

	// Free (MaxTrades = 0): selalu ditolak.
	pFree := DailyPolicy{MaxTrades: 0}
	if got := EvaluateDaily(DailyStatus{}, pFree); got != RejectDailyQuota {
		t.Fatalf("MaxTrades=0 harus ditolak, dapat %q", got)
	}

	// Reset tepat melewati 18:00 NY (Desember = EST UTC-5 -> 22:59:59 UTC vs 23:00:00 UTC / 06:00 WIB).
	sebelumReset := time.Date(2026, 12, 8, 22, 59, 59, 0, time.UTC) // 17:59:59 EST / 05:59:59 WIB
	sesudahReset := time.Date(2026, 12, 8, 23, 0, 0, 0, time.UTC)   // 18:00:00 EST / 06:00:00 WIB
	if DayKey(sebelumReset) == DayKey(sesudahReset) {
		t.Fatalf("DayKey harus berganti tepat 18:00 NY: %s == %s", DayKey(sebelumReset), DayKey(sesudahReset))
	}
	if DayKey(sebelumReset) != "2026-12-08" || DayKey(sesudahReset) != "2026-12-09" {
		t.Fatalf("DayKey 18:00 NY salah: sebelum=%s sesudah=%s", DayKey(sebelumReset), DayKey(sesudahReset))
	}
}
