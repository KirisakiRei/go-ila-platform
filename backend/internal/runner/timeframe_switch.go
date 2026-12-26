package runner

import (
	"context"

	"ila/backend/internal/model"
	"ila/backend/internal/repository"
	"ila/backend/internal/settings"
)

// TimeframeAction adalah keputusan Runner untuk satu sinyal pada satu akun.
type TimeframeAction string

const (
	// TimeframeIkuti berarti saklar timeframe tidak membatasi apa pun: sinyal
	// diproses seperti biasa.
	TimeframeIkuti TimeframeAction = ""
	// TimeframePeluang berarti sinyal TIDAK dieksekusi otomatis, tetapi tetap
	// dicatat sebagai peluang agar user bisa memutuskan.
	TimeframePeluang TimeframeAction = "peluang"
	// TimeframeAbaikan berarti pasangan ini tidak dipantau akun tersebut, jadi
	// sinyalnya tidak relevan sama sekali untuk akun itu.
	TimeframeAbaikan TimeframeAction = "abaikan"
)

// timeframeSwitchActive menandai apakah pemilihan timeframe per akun berlaku.
//
// Bawaan mati: engine belum mengirim htf/ltf, sehingga semua sinyal akan
// dianggap "tidak diketahui" dan penyaringan hanya akan menyesatkan. Flag
// dinyalakan admin setelah data timeframe benar-benar ada.
func (s *Service) timeframeSwitchActive(ctx context.Context) bool {
	if s.opts.Flags == nil {
		return false
	}
	return s.opts.Flags.Bool(ctx, settings.KeyTimeframeSwitch, false)
}

// putuskanTimeframe menentukan apakah sinyal ini boleh dieksekusi otomatis,
// hanya boleh ditampilkan sebagai peluang, atau tidak relevan bagi akun.
//
// Aturannya sengaja sederhana dan dapat dijelaskan ke user:
//   - Sinyal tanpa htf/ltf (engine lama) tidak pernah disaring: diproses biasa.
//   - Akun yang belum punya baris saklar untuk metode ini juga diproses biasa,
//     supaya penambahan fitur tidak tiba-tiba mematikan akun yang sudah jalan.
//   - Pasangan yang dipantau + auto  -> diproses biasa.
//   - Pasangan yang dipantau, tanpa auto -> peluang (tampil, tanpa eksekusi).
//   - Pasangan yang tidak dipantau -> diabaikan.
//
// Kegagalan membaca saklar tidak boleh mematikan trading, jadi dianggap
// "ikuti" (perilaku lama).
func (s *Service) putuskanTimeframe(ctx context.Context, accountID string, signal *model.Signal) TimeframeAction {
	return s.putuskanTimeframeWithSnapshot(ctx, accountID, signal, nil)
}

func (s *Service) putuskanTimeframeWithSnapshot(ctx context.Context, accountID string, signal *model.Signal, snap *fanoutSnapshot) TimeframeAction {
	if snap != nil {
		if !snap.timeframeSwitchOn {
			return TimeframeIkuti
		}
	} else if !s.timeframeSwitchActive(ctx) {
		return TimeframeIkuti
	}
	if signal == nil {
		return TimeframeIkuti
	}
	// Tanpa data timeframe dari engine, tidak ada dasar menyaring.
	if signal.Htf == "" || signal.Ltf == "" {
		return TimeframeIkuti
	}

	var switches map[string]map[string]map[repository.TimeframeKey]repository.TimeframeState
	if snap != nil && snap.hasTimeframeSwitches && snap.symbol == signal.Symbol {
		switches = snap.timeframeSwitches
	} else {
		var err error
		switches, err = s.store.TimeframeSwitches(ctx, signal.Symbol)
		if err != nil {
			s.logger.Warn("gagal membaca saklar timeframe; sinyal diproses seperti biasa",
				"account_id", accountID, "symbol", signal.Symbol, "error", err.Error())
			return TimeframeIkuti
		}
	}

	perMetode, ada := switches[accountID]
	if !ada {
		// Pair belum pernah dinyalakan pantauannya pada akun/scope ini:
		// default OFF (abaikan) agar pair baru di watchlist tidak langsung
		// memicu pantauan maupun eksekusi tanpa persetujuan user.
		return TimeframeAbaikan
	}
	pasangan, ada := perMetode[signal.StrategyVersion]
	if !ada {
		// Akun sudah mengatur saklar timeframe untuk pair ini (misal pada metode lain),
		// tetapi metode ini belum punya saklar yang dinyalakan di UI.
		// Di UI, saklar yang belum disimpan berstatus nonaktif (watch: false).
		// Jadi jika akun sudah mengonfigurasi pair ini, strategi yang tidak punya
		// konfigurasi aktif dianggap abaikan.
		return TimeframeAbaikan
	}

	canonHtf := repository.CanonTimeframe(signal.Htf)
	canonLtf := repository.CanonTimeframe(signal.Ltf)
	var matchedState *repository.TimeframeState
	for k, st := range pasangan {
		if repository.CanonTimeframe(k.Htf) == canonHtf && repository.CanonTimeframe(k.Ltf) == canonLtf {
			stCopy := st
			matchedState = &stCopy
			break
		}
	}
	if matchedState == nil {
		// Akun sudah mengatur metode ini, tetapi pasangan ini tidak termasuk
		// yang dipantau. Sinyalnya bukan untuk akun ini.
		return TimeframeAbaikan
	}
	if !matchedState.Watch {
		return TimeframeAbaikan
	}
	if !model.MatchesCycleFilter(matchedState.BiasFilter, matchedState.HTFTypeFilter, signal.Direction, signal.HtfSweepJSON) {
		return TimeframeAbaikan
	}
	if !matchedState.Auto {
		return TimeframePeluang
	}
	return TimeframeIkuti
}
