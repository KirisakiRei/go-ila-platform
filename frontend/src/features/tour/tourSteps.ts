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

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    section: 'Mulai',
    route: '/dashboard',
    target: null,
    title: 'Selamat Datang di ILA Platform',
    description:
      'Panduan interaktif ini mengajak Anda mengenal alur kerja lengkap — dari memilih pair di radar, menyalakan pemantauan, mengatur broker, hingga mencatat jurnal.',
    points: [
      'Bisa dilewati kapan saja dengan tombol Lewati atau Esc',
      'Gunakan tombol panah kiri/kanan di keyboard untuk berpindah langkah',
    ],
    hint: 'Putar ulang panduan ini kapan saja lewat tombol "?" di bilah atas.',
  },
  {
    id: 'dashboard-summary',
    section: 'Dashboard',
    route: '/dashboard',
    target: '[data-tour="dashboard-summary"]',
    title: 'Ringkasan Saldo & Performa',
    description:
      'Empat kartu KPI menampilkan ekuitas, performa harian, win rate, dan posisi aktif secara real-time. Pilih filter akun di atas bila Anda memiliki lebih dari satu broker.',
  },
  {
    id: 'dashboard-radar',
    section: 'Dashboard',
    route: '/dashboard',
    target: '[data-tour="dashboard-radar"]',
    title: 'Radar Prioritas & Kondisi Pasar',
    description:
      'Radar Terpanas merangkum pair yang paling dekat ke konfirmasi entry, didampingi Kurva Performa dan Status Konektor Broker di bawahnya agar kesiapan eksekusi selalu terpantau.',
  },
  {
    id: 'signals-watchlist',
    section: 'Radar & Sinyal',
    route: '/sinyal',
    target: '[data-tour="signals-watchlist"]',
    title: 'Kelola Watchlist & Alur Metode',
    description:
      'Tambahkan hingga 8 instrumen pilihan (seperti XAUUSD atau EURUSD) lewat tombol Watchlist. Pair baru otomatis berstatus OFF di semua Time Cycle agar notifikasi tetap bersih.',
    points: [
      'Klik Alur Metode untuk melihat panduan visual HTF C2 → LTF CISD → Entry RR 1:2',
      'Gunakan tombol Refresh untuk menyinkronkan data pasar secara instan',
    ],
  },
  {
    id: 'signals-grid',
    section: 'Radar & Sinyal',
    route: '/sinyal',
    target: '[data-tour="signals-grid"]',
    title: 'Kartu Pair & Pemantauan Time Cycle',
    description:
      'Klik kartu pair untuk membuka detail chart, progres HTF–LTF, dan tombol Pengaturan.',
    points: [
      'Belum punya akun broker? Pengaturan langsung membuka mode Pantau per Time Cycle',
      'Sudah punya akun broker? Pemantauan & eksekusi otomatis mengikuti pengaturan tiap akun broker',
    ],
  },
  {
    id: 'accounts-hub',
    section: 'Akun Broker',
    route: '/akun',
    target: '[data-tour="accounts-hub"]',
    title: 'Hubungkan Akun & Konektor',
    description:
      'Tambahkan akun cTrader, Match-Trader, atau MetaTrader 5 lewat tombol + Hubungkan Akun. Status konektor Desktop, Android, maupun EA MT5 juga dipantau langsung dari halaman ini.',
  },
  {
    id: 'accounts-list',
    section: 'Akun Broker',
    route: '/akun',
    target: '[data-tour="accounts-list"]',
    title: 'Atur Risiko, Pair, & Auto-Eksekusi',
    description:
      'Klik salah satu akun broker untuk membuka pusat konfigurasi lengkapnya:',
    points: [
      'Tab Pengaturan Pair: centang pair aktif lalu klik ikon gear (⚙) untuk mengatur Pantau & Eksekusi per Time Cycle',
      'Tab Risiko & Mode: tentukan batas risiko per trade, mode Auto/Manual, dan simulasi lot',
    ],
  },
  {
    id: 'positions-tabs',
    section: 'Posisi & Eksekusi',
    route: '/posisi',
    target: '[data-tour="positions-tabs"]',
    title: 'Order Aktif, Riwayat, & Terlewat',
    description:
      'Pantau transaksi dalam tiga tab terstruktur: Posisi Aktif yang sedang berjalan, Riwayat posisi tertutup lengkap dengan PnL & R-multiple, serta Peluang Terlewat untuk bahan evaluasi.',
  },
  {
    id: 'journal-header',
    section: 'Jurnal',
    route: '/jurnal',
    target: '[data-tour="journal-header"]',
    title: 'Jurnal, Kalender P&L, & Analitik',
    description:
      'Catat evaluasi trade Anda dalam tampilan Kalender, Tabel, dan Analitik lengkap dengan tag setup, emosi, serta catatan kesalahan agar konsistensi trading terukur.',
  },
  {
    id: 'settings-hub',
    section: 'Pengaturan',
    route: '/pengaturan',
    target: '[data-tour="settings-hub"]',
    title: 'Notifikasi, Keamanan, & Bantuan',
    description:
      'Sesuaikan tema terang/gelap, notifikasi Telegram atau perangkat, keamanan 2FA, serta kelola sesi login aktif dari satu tempat.',
    hint: 'Selesai! Putar ulang panduan ini kapan saja lewat tombol "?" di bilah atas atau dari Pengaturan.',
  },
]
