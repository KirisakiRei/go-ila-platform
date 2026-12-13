// Package timezone adalah rumah tunggal zona waktu platform.
//
// Dipisah dari paket lain agar bisa dipakai lapisan mana pun tanpa import
// cycle. Aturannya tetap: sesi pasar memakai NY, hari akuntansi memakai WIB.
package timezone

import (
	"strings"
	"time"
)

// WIB adalah zona hari akuntansi. Nilainya dapat diganti lewat SetDaily.
var WIB = time.FixedZone("WIB", 7*60*60)

// NY adalah zona sesi pasar.
var NY = load("America/New_York")

func load(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		// Tanpa database zona waktu, pakai selisih tetap EST sebagai cadangan.
		return time.FixedZone("EST", -5*60*60)
	}
	return loc
}

// SetDaily mengganti zona hari akuntansi dari konfigurasi.
// Nama tak dikenal diabaikan agar platform tetap memakai WIB.
func SetDaily(name string) {
	name = strings.TrimSpace(name)
	if name == "" {
		return
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return
	}
	WIB = loc
}

// DayKey mengubah waktu menjadi kunci hari YYYY-MM-DD pada zona akuntansi.
func DayKey(t time.Time) string {
	return t.In(WIB).Format("2006-01-02")
}

// DayStart mengembalikan 00:00 hari akuntansi yang memuat t.
func DayStart(t time.Time) time.Time {
	local := t.In(WIB)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, WIB)
}

// DayEnd mengembalikan 00:00 hari akuntansi berikutnya.
func DayEnd(t time.Time) time.Time {
	return DayStart(t).AddDate(0, 0, 1)
}

// TradingDayHourNY adalah jam pergantian hari trading ILA (18:00 America/New_York,
// auto-DST: 06:00 WIB saat EST dan 05:00 WIB saat EDT).
const TradingDayHourNY = 18

// TradingDayKey mengubah waktu menjadi kunci hari trading YYYY-MM-DD berdasarkan
// batas Daily Cycle 18:00 America/New_York.
// Jendela [D-1 18:00 NY, D 18:00 NY) memetakan ke kunci "D".
func TradingDayKey(t time.Time) string {
	ny := t.In(NY)
	if ny.Hour() >= TradingDayHourNY {
		return time.Date(ny.Year(), ny.Month(), ny.Day()+1, 0, 0, 0, 0, NY).Format("2006-01-02")
	}
	return ny.Format("2006-01-02")
}

// TradingDayStart mengembalikan 18:00 NY awal hari trading yang memuat t.
func TradingDayStart(t time.Time) time.Time {
	ny := t.In(NY)
	if ny.Hour() >= TradingDayHourNY {
		return time.Date(ny.Year(), ny.Month(), ny.Day(), TradingDayHourNY, 0, 0, 0, NY)
	}
	return time.Date(ny.Year(), ny.Month(), ny.Day()-1, TradingDayHourNY, 0, 0, 0, NY)
}

// TradingDayEnd mengembalikan 18:00 NY awal hari trading berikutnya.
func TradingDayEnd(t time.Time) time.Time {
	start := TradingDayStart(t)
	return time.Date(start.Year(), start.Month(), start.Day()+1, TradingDayHourNY, 0, 0, 0, NY)
}

// TradingDayBounds mengembalikan batas waktu [start, end) dalam zona NY untuk
// kunci hari trading YYYY-MM-DD (yaitu [D-1 18:00 NY, D 18:00 NY)).
func TradingDayBounds(dayKey string) (time.Time, time.Time, error) {
	d, err := time.Parse("2006-01-02", strings.TrimSpace(dayKey))
	if err != nil {
		return time.Time{}, time.Time{}, err
	}
	start := time.Date(d.Year(), d.Month(), d.Day()-1, TradingDayHourNY, 0, 0, 0, NY)
	end := time.Date(d.Year(), d.Month(), d.Day(), TradingDayHourNY, 0, 0, 0, NY)
	return start, end, nil
}

// MarketExpectedOpen memperkirakan apakah pasar forex buka pada waktu t.
//
// Aturan: tutup penuh Sabtu dan Minggu; Jumat tutup sejak 17:00 NY dan
// Senin/Sunday dibuka sejak 17:00 NY. Diletakkan di sini agar pipeline runner
// dan penilai harga memakai aturan yang sama, bukan dua salinan yang bisa
// berbeda.
func MarketExpectedOpen(t time.Time) bool {
	ny := t.In(NY)
	switch ny.Weekday() {
	case time.Saturday:
		return false
	case time.Sunday:
		return ny.Hour() >= 17
	case time.Friday:
		return ny.Hour() < 17
	default:
		return true
	}
}
