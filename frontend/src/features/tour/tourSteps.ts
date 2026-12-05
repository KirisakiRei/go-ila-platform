export type TourStep = {
  id: string
  route: string
  /** CSS selector target elemen yang disorot; `null` menampilkan kartu di tengah layar. */
  target: string | null
  title: string
  description: string
  hint?: string
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    route: '/dashboard',
    target: null,
    title: 'Selamat Datang di ILA Platform',
    description:
      'Panduan singkat 1 menit untuk mengenal alur kerja radar sinyal, pengaturan akun broker, hingga pemantauan posisi. Anda bisa melewatinya kapan saja.',
    hint: 'Gunakan tombol panah atau klik Mulai Tour.',
  },
  {
    id: 'dashboard',
    route: '/dashboard',
    target: '[data-tour="dashboard-summary"]',
    title: 'Ringkasan & Kondisi Harian',
    description:
      'Lihat ringkasan saldo, kondisi pasar hari ini, dan status konektor broker Anda secara real-time dalam satu tampilan.',
  },
  {
    id: 'signals',
    route: '/sinyal',
    target: '[data-tour="signals-watchlist"]',
    title: 'Radar & Kelola Watchlist',
    description:
      'Tambahkan hingga 8 instrumen pilihan lewat tombol Watchlist di sini, lalu pantau progres setup pasar dari HTF hingga siap entry.',
  },
  {
    id: 'accounts',
    route: '/akun',
    target: '[data-tour="accounts-hub"]',
    title: 'Pusat Kendali Akun Broker',
    description:
      'Hubungkan akun broker atau konektor Anda di sini. Buka detail akun untuk mengatur risiko, mencentang pair aktif, lalu klik ikon gear untuk menyalakan Pantau & Auto-Eksekusi.',
  },
  {
    id: 'positions',
    route: '/posisi',
    target: '[data-tour="positions-tabs"]',
    title: 'Posisi, Riwayat, & Evaluasi',
    description:
      'Pantau order yang sedang berjalan, riwayat transaksi tertutup, dan peluang yang terlewat. Anda bisa memutar ulang panduan ini kapan saja lewat tombol "?" di bilah atas.',
  },
]
