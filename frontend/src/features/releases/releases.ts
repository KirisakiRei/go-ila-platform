export type ReleaseTag = 'new' | 'improved' | 'fixed'

export type ReleaseEntry = {
  tag: ReleaseTag
  title: string
  detail: string
}

export type ReleaseNote = {
  version: string
  date: string
  headline: string
  /** Set true hanya untuk rilis besar yang layak auto-buka sekali di Dashboard. */
  autoOpen?: boolean
  cta?: {
    label: string
    to: string
  }
  items: ReleaseEntry[]
}

/**
 * Daftar catatan pembaruan platform (terbaru di indeks 0).
 * Hanya tambahkan entri baru untuk rilis fitur atau perbaikan yang terasa oleh trader.
 */
export const RELEASES: ReleaseNote[] = [
  {
    version: '2.5',
    date: '9 Des 2026',
    headline: 'Manajemen Trade kustom, Setelan Populer Komunitas, dan override per Time Cycle.',
    autoOpen: true,
    cta: {
      label: 'Buka Akun Broker',
      to: '/akun',
    },
    items: [
      {
        tag: 'new',
        title: 'Tab Manajemen Trade & Custom Target RR (1R–6R)',
        detail:
          'Atur Target RR hingga 6R, Auto Move SL multi-tahap (Break Even & Trailing), serta Auto Partial Close dari tab Manajemen Trade di detail akun — lengkap dengan diagram visual desktop dan vertikal mobile.',
      },
      {
        tag: 'new',
        title: 'Setelan Populer Komunitas & Override per Time Cycle',
        detail:
          'Bandingkan dan terapkan setelan populer dari trade real komunitas (anonim) dengan fitur Intip, atau atur parameter Manajemen Trade khusus untuk tiap pair dan Time Cycle di Pengaturan Pair.',
      },
      {
        tag: 'improved',
        title: 'Aplikasi Desktop (v1.4.4) & Android (v1.2.4)',
        detail:
          'Konektor lokal kini mendukung penuh Manajemen Trade multi-tahap. Aplikasi Desktop Windows juga mendukung self-install/timpa otomatis, uninstall lewat Installed Apps, serta performa UI lebih responsif.',
      },
      {
        tag: 'fixed',
        title: 'Pasang EA MT5 & Notifikasi Pemantau Sinyal',
        detail:
          'Perbaikan autentikasi unduh EA MT5 (HTTP 401) pada Desktop serta perbaikan pengiriman notifikasi Web Push untuk pengguna pemantau sinyal tanpa akun broker.',
      },
    ],
  },
  {
    version: '2.4',
    date: '7 Des 2026',
    headline: 'Multi-server price feed dan dukungan Crypto Perpetual.',
    autoOpen: false,
    cta: {
      label: 'Buka Sinyal',
      to: '/sinyal',
    },
    items: [
      {
        tag: 'new',
        title: 'Multi-Server Pair Search',
        detail:
          'Cari pair seperti NZDUSD, XAUUSD, atau NAS100, lalu pilih price feed yang sesuai dengan broker Anda (FOREX.COM, OANDA, IC Markets, Pepperstone, Capital.com, dan FP Markets).',
      },
      {
        tag: 'new',
        title: '17 Pair Crypto Perpetual',
        detail:
          'BTCUSDT, ETHUSDT, SOLUSDT, dan 14 altcoin utama (Binance Futures) kini tersedia di katalog watchlist dengan scan market 24/7.',
      },
      {
        tag: 'improved',
        title: 'Watchlist Manager Lebih Rapi',
        detail:
          'Di desktop, daftar watchlist aktif dan katalog pair tampil berdampingan. Di mobile, katalog dan watchlist dipisah ke dua tab agar search tetap lega saat keyboard aktif.',
      },
    ],
  },
  {
    version: '2.3',
    date: '30 Nov 2026',
    headline: 'Tampilan akun broker lebih jelas dan perbaikan update aplikasi.',
    autoOpen: false,
    items: [
      {
        tag: 'improved',
        title: 'Identifikasi Akun & Status Koneksi',
        detail:
          'Daftar akun kini menampilkan logo broker serta badge status Cloud dan Fallback Cloud untuk cek koneksi lebih cepat.',
      },
      {
        tag: 'fixed',
        title: 'Download Update Aplikasi',
        detail:
          'Perbaikan proses download update pada aplikasi Desktop (v1.4.2) dan Android (v1.2.3).',
      },
    ],
  },
]

export const LATEST_RELEASE: ReleaseNote | undefined = RELEASES[0]

const SEEN_KEY_PREFIX = 'ila_seen_release'

function storageKey(userId?: string): string {
  return userId ? `${SEEN_KEY_PREFIX}:${userId}` : SEEN_KEY_PREFIX
}

export function getSeenReleaseVersion(userId?: string): string | null {
  try {
    return localStorage.getItem(storageKey(userId))
  } catch {
    return null
  }
}

export function markReleaseSeen(version: string, userId?: string): void {
  try {
    localStorage.setItem(storageKey(userId), version)
  } catch {
    // Abaikan bila localStorage dibatasi browser.
  }
}

export function hasUnreadRelease(userId?: string): boolean {
  if (!LATEST_RELEASE) return false
  return getSeenReleaseVersion(userId) !== LATEST_RELEASE.version
}
