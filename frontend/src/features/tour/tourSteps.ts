export type TourStep = {
  id: string
  section: string
  route: string
  /** CSS selector target elemen yang disorot; `null` menampilkan kartu di tengah layar. */
  target: string | null
  title: string
  description: string
  points?: string[]
  hint?: string
}

export function buildTourSteps(tier?: string): TourStep[] {
  const isFree = (tier ?? '').toLowerCase() === 'free'

  const accountStep: TourStep = isFree
    ? {
        id: 'accounts-hub',
        section: 'Langkah 3 · Akun Trading',
        route: '/akun',
        target: '[data-tour="accounts-hub"]',
        title: 'Tempat Menghubungkan Akun Trading',
        description:
          'Di halaman ini Anda dapat menghubungkan MetaTrader 5, cTrader, Match-Trader, atau Exchange Crypto setelah paket Plus/Pro aktif.',
        points: [
          'Untuk user baru, klaim paket Plus gratis lewat kartu Promo Peluncuran di Dashboard',
          'Sementara itu, Anda sudah bisa memantau Watchlist & Radar Sinyal secara gratis',
        ],
      }
    : {
        id: 'accounts-hub',
        section: 'Langkah 3 · Akun Trading',
        route: '/akun',
        target: '[data-tour="accounts-hub"]',
        title: 'Tambah Akun Trading (Broker)',
        description:
          'Masuk ke menu Akun Trading lalu klik + Hubungkan Akun untuk menyambungkan MetaTrader 5, cTrader, Match-Trader, atau Exchange Crypto Anda.',
        points: [
          'Setelah terhubung, klik kartu akun untuk mengatur batas risiko per trade dan memilih mode Auto atau Manual',
          'Di halaman ini juga tersedia konektor MT5 EA, Desktop, dan Android jika dibutuhkan',
        ],
      }

  return [
    {
      id: 'welcome',
      section: 'Mulai',
      route: '/dashboard',
      target: null,
      title: 'Selamat Datang di ILA Platform',
      description:
        'Dalam ±30 detik, panduan ini menunjukkan 3 tempat utama agar sistem mulai bekerja untuk Anda:',
      points: [
        'Di mana menambah pair ke Watchlist',
        'Di mana melihat Radar & menyalakan Pantau Sinyal',
        'Di mana menghubungkan Akun Trading (Broker / Exchange)',
      ],
      hint: 'Bisa dilewati kapan saja, dan diputar ulang lewat Menu Profil → Putar Ulang Tour.',
    },
    {
      id: 'signals-watchlist',
      section: 'Langkah 1 · Watchlist',
      route: '/sinyal',
      target: '[data-tour="signals-watchlist"]',
      title: 'Tambah Pair di Watchlist',
      description:
        'Buka menu Sinyal lalu klik tombol Kelola Watchlist (di HP: tombol + Pair) di bagian ini untuk memilih pair seperti XAUUSD, EURUSD, atau BTCUSDT.',
      points: [
        'Pair yang baru ditambahkan otomatis berstatus OFF di semua Time Cycle agar notifikasi tidak spam',
        'Klik tombol Alur Metode (ikon i) jika ingin melihat ringkasan cara kerja sinyal',
      ],
    },
    {
      id: 'signals-grid',
      section: 'Langkah 2 · Radar & Sinyal',
      route: '/sinyal',
      target: '[data-tour="signals-grid"]',
      title: 'Cek Radar & Nyalakan Pantau',
      description:
        'Di sini daftar pair watchlist Anda ditampilkan beserta progres radarnya secara langsung. Klik salah satu kartu pair untuk membuka detailnya.',
      points: [
        'Di dalam halaman pair, pilih tab ILA 2.0 atau ILA 3.0 lalu klik Pengaturan untuk menyalakan saklar Pantau pada Time Cycle pilihan Anda',
        'Hanya pair & Time Cycle yang berstatus ON yang akan mengirim sinyal Siap Entry',
      ],
    },
    accountStep,
    {
      id: 'header-notifications',
      section: 'Notifikasi Sinyal',
      route: '/dashboard',
      target: '[data-tour="header-notifications"]',
      title: 'Cek Sinyal Siap Entry di Lonceng',
      description:
        'Setiap ada sinyal Siap Entry dari pair yang Anda pantau — maupun update Eksekusi, TP, dan SL — notifikasinya langsung muncul di tombol lonceng kanan atas.',
      points: [
        'Sinyal ILA 2.0 dan ILA 3.0 tampil terpisah dengan jelas; klik itemnya untuk langsung melompat ke pair & Time Cycle terkait',
        isFree
          ? 'Kembali di Dashboard, Anda bisa langsung klaim Promo Peluncuran gratis atau pantau Radar Terkini'
          : 'Pantau ringkasan P/L Hari Ini, Win Rate, Posisi Aktif, dan Limit di Dashboard',
      ],
      hint: 'Selesai! Putar ulang panduan ini kapan saja lewat Menu Profil (pojok kanan atas) → Putar Ulang Tour.',
    },
  ]
}

export const TOUR_STEPS: TourStep[] = buildTourSteps()
