package settings

import (
	"strconv"

	"ila/backend/internal/config"
)

// EnvFromConfig mengembalikan pembaca nilai bawaan flag dari konfigurasi proses.
//
// Satu implementasi ini dipakai backend-api dan Runner. Sebelumnya keduanya
// punya salinan sendiri (router.envFlag dan cmd/runner.envFlagReader) yang
// menyimpang: dua saklar yang bawaannya NYALA di katalog tidak punya cabang di
// salinan backend-api, sehingga panel admin menampilkan OFF sementara Runner
// menjalankannya sebagai ON.
//
// Aturan penting yang dikunci di sini: SETIAP kunci di Catalog wajib punya
// nilai di sini. Kunci yang tidak punya cabang menghasilkan string kosong,
// ParseBool gagal, dan pemanggil jatuh ke fallback-nya sendiri — bukan ke
// nilai katalog. Akibatnya variabel lingkungan tampak tidak berpengaruh.
// TestKatalogPunyaNilaiEnv menahan regresi itu.
func EnvFromConfig(cfg *config.Config) func(key string) string {
	return func(key string) string {
		switch key {
		case KeyAutoExecute:
			return strconv.FormatBool(cfg.AutoExecute)
		case KeyMaxDailyTrades:
			return strconv.Itoa(cfg.MaxDailyTrades)
		case KeyMaxDailyLosses:
			return strconv.Itoa(cfg.MaxDailyLosses)
		case KeyStopAfterWin:
			return strconv.FormatBool(cfg.StopAfterWin)
		// Dua flag ini tidak punya variabel lingkungan: nilainya memang selalu
		// aktif, dicatat eksplisit agar panel menampilkan keadaan sebenarnya.
		case KeyMarketOpenOnly:
			return "true"
		case KeyLegalGate:
			return "true"
		// Saklar yang bawaannya NYALA mengikuti katalog.
		case KeyTimeframeSwitch:
			return strconv.FormatBool(cfg.TimeframeSwitch)
		case KeyPairSwitch:
			return strconv.FormatBool(cfg.PairSwitch)
		// Gate akses: hanya admin yang boleh membuka pendaftaran mandiri.
		case KeyInviteOnly:
			return strconv.FormatBool(cfg.InviteOnly)
		case KeyAccessMode:
			if cfg.AccessMode != "" {
				return cfg.AccessMode
			}
			if cfg.InviteOnly {
				return AccessModeInviteOnly
			}
			return AccessModeOpen
		case KeyLaunchAt:
			if cfg.LaunchAt != "" {
				return cfg.LaunchAt
			}
			return "2027-01-01T00:00:00+07:00"
		case KeyPreRegisterCouponCode:
			if cfg.PreRegisterCouponCode != "" {
				return cfg.PreRegisterCouponCode
			}
			return "LAUNCH2027"
		case KeyBillingHideUntilDaysLeft:
			return strconv.Itoa(cfg.BillingHideUntilDaysLeft)
		case KeyLaunchPromoCouponCode:
			if cfg.LaunchPromoCouponCode != "" {
				return cfg.LaunchPromoCouponCode
			}
			return "OFF"
		// Bawaan NYALA agar tab ILA 3.0 tampil Under Development sampai admin siap merilis.
		case KeyILA3UnderDevelopment:
			return "true"
		}
		return ""
	}
}
