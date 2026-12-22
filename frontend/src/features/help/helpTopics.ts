import {
  Activity,
  BarChart3,
  BookOpen,
  Clock,
  CreditCard,
  Radio,
  ShieldCheck,
  Sliders,
  Wallet,
  Wrench,
} from 'lucide-react'
import type { PublicLang } from '@/lib/public-lang'

export type HelpCategoryId = 'mulai' | 'dashboard' | 'kendala' | 'akun'

export type HelpTopic = {
  slug: string
  category: HelpCategoryId
  title: string
  icon: typeof BookOpen
  readMinutes: number
  summary: string
  /** Jalur menu di dashboard agar user langsung tahu lokasi fiturnya. */
  menuPath?: string
  /** Rute relatif di dalam panel pelanggan, misalnya `/sinyal` atau `/akun`. */
  appRoute?: string
  appActionLabel?: string
  /** Tiga poin ringkas di bagian atas artikel. */
  highlights: string[]
  keywords: string[]
  /** Penanda topik yang memakai tampilan khusus seperti zona waktu live. */
  specialView?: 'timezone'
  contentMd: string
}

export type HelpCategoryMeta = {
  id: HelpCategoryId
  title: string
  description: string
}

export const HELP_SLUG_ALIASES: Record<string, string> = {
  strategi: 'radar-sinyal',
  risiko: 'risiko-proteksi',
  jurnal: 'posisi-jurnal',
  troubleshooting: 'kendala',
}

export function resolveHelpSlug(rawSlug?: string): string | undefined {
  if (!rawSlug) return undefined
  const clean = rawSlug.trim().toLowerCase()
  return HELP_SLUG_ALIASES[clean] ?? clean
}

export const HELP_CATEGORIES_ID: HelpCategoryMeta[] = [
  {
    id: 'dashboard',
    title: 'Panduan Fitur Dashboard',
    description: 'Cara memakai setiap menu utama mulai dari Radar & Sinyal sampai Jurnal dan ILA AI.',
  },
  {
    id: 'kendala',
    title: 'Waktu Pasar & Solusi Kendala',
    description: 'Penjelasan dua zona waktu serta solusi cepat untuk kendala yang paling sering muncul.',
  },
  {
    id: 'akun',
    title: 'Langganan & Keamanan Akun',
    description: 'Pengaturan tagihan, perlindungan dua langkah, dan pengelolaan perangkat aktif.',
  },
]

export const HELP_CATEGORIES_EN: HelpCategoryMeta[] = [
  {
    id: 'dashboard',
    title: 'Dashboard Feature Guides',
    description: 'How to use every main section, from Radar & Signals to Journal and ILA AI.',
  },
  {
    id: 'kendala',
    title: 'Market Hours & Troubleshooting',
    description: 'How our dual clock works plus quick answers to the most common questions.',
  },
  {
    id: 'akun',
    title: 'Billing & Account Security',
    description: 'Subscription cycles, two-factor authentication, and active device sessions.',
  },
]

export type QuickStartItem = {
  step: number
  title: string
  detail: string
  topicSlug: string
  appRoute: string
}

export const QUICK_START_ID: QuickStartItem[] = [
  {
    step: 1,
    title: 'Verifikasi email & buka Onboarding',
    detail: 'Pastikan email aktif sudah terverifikasi agar fitur broker dan simulasi terbuka.',
    topicSlug: 'memulai',
    appRoute: '/mulai',
  },
  {
    step: 2,
    title: 'Hubungkan akun broker',
    detail: 'Pilih konektor MT5 untuk EA, Desktop, atau Android, maupun koneksi API broker.',
    topicSlug: 'akun-broker',
    appRoute: '/akun',
  },
  {
    step: 3,
    title: 'Pilih pair di Radar & Sinyal',
    detail: 'Masukkan hingga 8 instrumen ke Watchlist lalu nyalakan pantauan sesuai kebutuhan.',
    topicSlug: 'radar-sinyal',
    appRoute: '/sinyal?watchlist=1',
  },
  {
    step: 4,
    title: 'Atur risiko & notifikasi',
    detail: 'Tentukan ukuran risiko, mode Manual atau Auto, serta tautkan Telegram.',
    topicSlug: 'risiko-proteksi',
    appRoute: '/pengaturan',
  },
]

export const QUICK_START_EN: QuickStartItem[] = [
  {
    step: 1,
    title: 'Verify email & open Onboarding',
    detail: 'Confirm your email address so broker connections and simulations unlock.',
    topicSlug: 'memulai',
    appRoute: '/mulai',
  },
  {
    step: 2,
    title: 'Connect a broker account',
    detail: 'Set up the Local Connector for MT5 EA, Windows Desktop, or Android, or link a broker API.',
    topicSlug: 'akun-broker',
    appRoute: '/akun',
  },
  {
    step: 3,
    title: 'Pick pairs in Radar & Signals',
    detail: 'Add up to 8 instruments to your Watchlist and enable the cycles you want to follow.',
    topicSlug: 'radar-sinyal',
    appRoute: '/sinyal?watchlist=1',
  },
  {
    step: 4,
    title: 'Set risk rules & alerts',
    detail: 'Choose your risk sizing, Manual or Auto mode, and connect Telegram notifications.',
    topicSlug: 'risiko-proteksi',
    appRoute: '/pengaturan',
  },
]

const TOPICS_ID: HelpTopic[] = [
  {
    slug: 'memulai',
    category: 'mulai',
    title: 'Mulai Cepat',
    icon: BookOpen,
    readMinutes: 3,
    summary: 'Empat langkah praktis dari aktivasi akun hingga menerima dan menjalankan sinyal pertama.',
    menuPath: 'Utama → Onboarding',
    appRoute: '/mulai',
    appActionLabel: 'Buka Onboarding',
    highlights: [
      'Urutan persiapan awal yang paling aman untuk akun baru',
      'Cara memantau sinyal meski belum menghubungkan akun broker',
      'Lokasi setiap menu utama di sidebar dashboard',
    ],
    keywords: ['mulai', 'daftar', 'registrasi', 'aktivasi', 'onboarding', 'pemula', 'langkah awal', 'tutorial'],
    contentMd: `## 1. Selesaikan daftar periksa di halaman Onboarding

Saat pertama kali masuk, buka menu **Onboarding** di bagian atas sidebar. Halaman ini memandu lima persiapan penting dan menandai otomatis setiap langkah yang sudah beres.

1. **Verifikasi email** agar menu koneksi broker, uji simulasi, dan langganan langsung aktif.
2. **Hubungkan akun broker** bila Anda ingin mengeksekusi sinyal langsung dari dashboard atau Telegram.
3. **Pilih Watchlist Pair** di halaman **Radar & Sinyal** untuk menentukan instrumen yang ingin dipantau.
4. **Aktifkan Notifikasi & Telegram** di menu **Pengaturan** supaya setiap sinyal baru masuk seketika.
5. **Atur Risiko & Pair Akun** di detail akun broker sebelum menyalakan eksekusi.

> [!catatan] Bisa mulai tanpa menghubungkan broker dulu
> Anda tetap bisa memantau Radar & Sinyal dan belajar membaca setup meski belum menghubungkan akun broker. Cukup pilih pair di Watchlist lalu nyalakan mode Pantau pada Time Cycle pilihan Anda.

## 2. Kenali peta menu dashboard Anda

Agar tidak bingung berpindah halaman, berikut peran singkat setiap menu di sidebar:

| Menu Dashboard | Kegunaan Utama |
| --- | --- |
| **Dashboard** | Ringkasan ekuitas, performa harian, win rate, posisi berjalan, dan radar terdekat ke entry. |
| **Radar & Sinyal** | Memantau pergerakan struktur pasar, Watchlist pair, dan Riwayat Setup Sinyal dari mesin strategi. |
| **Posisi & Eksekusi** | Melihat posisi aktif, riwayat transaksi tertutup, hasil untung rugi aktual, dan peluang yang terlewat. |
| **Akun Broker** | Menghubungkan akun trading, memantau status konektor, serta mengatur risiko dan pair per akun. |
| **Jurnal** | Mencatat evaluasi trading pribadi lengkap dengan kalender untung rugi dan analitik kebiasaan. |
| **ILA AI** | Asisten interaktif untuk menanyakan ringkasan performa, istilah metode, atau catatan trading Anda. |

## 3. Mulai dengan mode Manual lebih dulu

Untuk beberapa transaksi pertama, kami menyarankan memilih mode **Manual** pada akun broker Anda. Dengan mode ini, setiap sinyal yang terbit akan mengirim tombol persetujuan ke dashboard dan Telegram, sehingga Anda bisa mengecek harga entry, Stop Loss, Take Profit, dan perkiraan lot sebelum order dibuka.

Setelah merasa nyaman dengan alurnya, Anda dapat beralih ke mode **Auto** kapan saja di [Panduan Risiko, Lot, & Proteksi Posisi](/panduan/risiko-proteksi).`,
  },
  {
    slug: 'radar-sinyal',
    category: 'dashboard',
    title: 'Radar & Sinyal',
    icon: Radio,
    readMinutes: 4,
    summary: 'Cara mengelola Watchlist, membaca progres ILA 2.0 dan ILA 3.0, serta bedanya Radar dengan halaman Posisi.',
    menuPath: 'Trading → Radar & Sinyal',
    appRoute: '/sinyal',
    appActionLabel: 'Buka Radar & Sinyal',
    highlights: [
      'Mengelola Watchlist hingga 8 instrumen pilihan',
      'Kapan sebuah setup berubah menjadi sinyal entry valid',
      'Perbedaan penting antara Riwayat Setup Sinyal dan halaman Posisi & Eksekusi',
    ],
    keywords: [
      'radar',
      'sinyal',
      'watchlist',
      'ila 2.0',
      'ila 3.0',
      'strategi',
      'cisd',
      'sweep',
      'running',
      'tp',
      'sl',
      'riwayat setup',
      'break even',
    ],
    contentMd: `## 1. Mengelola Watchlist dan kartu pair

Di halaman **Radar & Sinyal**, klik tombol **Watchlist** untuk memilih hingga **8 instrumen** favorit Anda seperti XAUUSD, EURUSD, atau pair lain yang tersedia.

- Setiap pair yang baru ditambahkan otomatis dalam keadaan **OFF** di semua Time Cycle agar notifikasi tidak langsung ramai.
- Klik salah satu kartu pair untuk membuka chart lengkap, progres timeframe besar ke timeframe kecil, serta **Riwayat Setup Sinyal** khusus untuk pair dan Time Cycle tersebut.

## 2. Bagaimana sinyal entry terbentuk

Platform memindai pasar melalui dua generasi metode ILA:

- **ILA 2.0** memetakan Time Cycle dengan menunggu sapuan likuiditas di timeframe besar, lalu mengonfirmasi perubahan arah lewat penutupan candle CISD di timeframe kecil.
- **ILA 3.0** memperluas pendekatan tersebut dengan struktur multi-timeframe bertingkat dan target ekspansi yang lebih terukur.

Sinyal entry hanya terbit setelah candle konfirmasi benar-benar tertutup. Setiap sinyal sudah memuat harga **Entry**, **Stop Loss**, **Take Profit**, dan **rasio imbal hasil**. Hari tanpa sinyal adalah kondisi yang wajar saat struktur pasar tidak memenuhi syarat.

## 3. Bedanya Riwayat Setup Sinyal dan halaman Posisi & Eksekusi

Ini adalah perbedaan yang paling penting dipahami agar tidak salah membaca status transaksi:

| Aspek | Radar & Sinyal — Riwayat Setup | Posisi & Eksekusi |
| --- | --- | --- |
| **Sumber data** | Evaluasi murni dari mesin sinyal terhadap chart pasar. | Eksekusi aktual di akun broker milik Anda. |
| **Pengaruh Break Even atau Partial** | Tidak terpengaruh. Status tetap **RUNNING** selama harga belum menyentuh TP atau SL asli setup. | Tercatat sesuai hasil nyata di broker, termasuk Break Even, Trailing SL, atau penutupan manual. |
| **Kegunaan utama** | Menilai akurasi objektif strategi pada setiap pair dan Time Cycle. | Mengevaluasi hasil saldo, untung rugi bersih, dan disiplin eksekusi akun Anda. |

> [!penting] Kenapa di Radar masih RUNNING padahal posisi Anda sudah tertutup?
> Jika Anda mengaktifkan Auto Break Even atau menutup transaksi lebih awal di broker, halaman **Posisi & Eksekusi** akan mencatat transaksi Anda selesai sesuai harga penutupan broker. Sementara itu, **Riwayat Setup Sinyal** di halaman **Radar & Sinyal** tetap melacak setup aslinya sampai harga menyentuh TP atau SL dari sinyal awal.

## 4. Tips memilih Time Cycle sesuai gaya trading

- **Time Cycle besar seperti Monthly atau Weekly** memunculkan sinyal lebih jarang namun memberi ruang napas lebih panjang dan tidak perlu sering memantau layar.
- **Time Cycle menengah seperti Daily atau 4 Jam** seimbang antara frekuensi setup dan ketenangan eksekusi.
- **Time Cycle pendek** menghasilkan peluang lebih sering sehingga cocok bila Anda siap mengelola batas transaksi harian dengan disiplin.`,
  },
  {
    slug: 'akun-broker',
    category: 'dashboard',
    title: 'Akun Broker & Konektor',
    icon: Wallet,
    readMinutes: 4,
    summary: 'Langkah menghubungkan MetaTrader 5 lewat Konektor Lokal maupun broker API seperti cTrader, Match-Trader, dan Crypto.',
    menuPath: 'Trading → Akun Broker',
    appRoute: '/akun',
    appActionLabel: 'Buka Akun Broker',
    highlights: [
      'Memilih jalur koneksi paling cocok untuk broker Anda',
      'Cara kerja Konektor Lokal untuk MT5 EA, Windows Desktop, dan Android',
      'Menjaga koneksi tetap online dan keamanan kredensial akun',
    ],
    keywords: [
      'broker',
      'akun',
      'mt5',
      'metatrader',
      'ea',
      'konektor',
      'connector',
      'desktop',
      'windows',
      'android',
      'ctrader',
      'match-trader',
      'crypto',
      'api',
      'token',
    ],
    contentMd: `## 1. Pilih jalur koneksi sesuai platform broker

Buka menu **Akun Broker** lalu klik **+ Hubungkan Akun**. Pilih platform broker Anda dari daftar yang tersedia:

| Platform Broker | Jalur Koneksi | Keunggulan Utama |
| --- | --- | --- |
| **MetaTrader 5** | Konektor Lokal: MT5 EA, Desktop Windows, atau Android | Eksekusi langsung dari perangkat Anda, mendukung Auto Break Even dan Trailing SL secara real-time. |
| **cTrader** | Otorisasi resmi cTrader | Tidak perlu memasang aplikasi tambahan di komputer, langsung tersambung lewat akun cTrader. |
| **Match-Trader** | Access Token dari pengaturan akun broker | Koneksi langsung lewat API tanpa perlu membuka terminal terus-menerus. |
| **Exchange Crypto** | API Key dan IP Whitelist server | Mendukung pengaturan margin Isolated atau Cross sesuai kebutuhan akun futures Anda. |

## 2. Menghubungkan MetaTrader 5 lewat Konektor Lokal

Untuk pengguna MetaTrader 5, tersedia tiga pilihan konektor yang bisa disesuaikan dengan perangkat Anda:

1. **Aplikasi Desktop Windows** — pilihan paling praktis untuk komputer atau VPS karena dapat menyinkronkan file EA MT5 secara otomatis.
2. **MT5 Expert Advisor** — cocok bila Anda memasang EA langsung di terminal MetaTrader 5 pada VPS trading Anda.
3. **Aplikasi Android** — memudahkan pemantauan dan konektor langsung dari ponsel. Pastikan pengecualian penghemat baterai diaktifkan agar konektor tidak tertidur di latar belakang.

Begitu konektor aktif, status koneksi berubah menjadi **Online** dan saldo serta ekuitas akun Anda otomatis tersinkronisasi di dashboard.

## 3. Pengaturan khusus di dalam Detail Akun

Klik salah satu akun di halaman **Akun Broker** untuk membuka pusat pengaturannya. Di sana terdapat tiga tab utama:

- **Pengaturan Pair** untuk mencentang pair aktif dan mengatur saklar Pantau serta Eksekusi per Time Cycle.
- **Risiko & Mode** untuk mengatur mode Manual atau Auto, ukuran risiko, batas harian, serta proteksi posisi.
- **Riwayat Order** untuk meninjau seluruh tiket transaksi dari akun tersebut.

> [!perhatian] Keamanan kredensial dan kendali penuh di tangan Anda
> Seluruh kredensial API disimpan terenkripsi dan tidak pernah ditampilkan kembali setelah tersimpan. Anda dapat menjeda eksekusi atau memutus koneksi akun kapan saja langsung dari halaman **Akun Broker**.`,
  },
  {
    slug: 'risiko-proteksi',
    category: 'dashboard',
    title: 'Risiko, Lot, & Proteksi Posisi',
    icon: Sliders,
    readMinutes: 5,
    summary: 'Mengatur mode Manual atau Auto, Basis Risiko Dinamis vs Equity Awal, Simulasi Risiko, saklar Pantau vs Eksekusi, hingga Auto Break Even.',
    menuPath: 'Akun Broker → Detail Akun → Risiko & Mode',
    appRoute: '/akun',
    appActionLabel: 'Atur Akun Broker',
    highlights: [
      'Perbedaan Basis Risiko Dinamis dan Equity Awal beserta contoh angka',
      'Menggunakan Simulasi Risiko sebelum menyalakan transaksi live',
      'Mengatur saklar Pantau vs Eksekusi per Time Cycle lewat ikon gear',
    ],
    keywords: [
      'risiko',
      'risk',
      'lot',
      'dinamis',
      'equity awal',
      'initial equity',
      'persen ekuitas',
      'lot tetap',
      'manual',
      'auto',
      'simulasi',
      'break even',
      'trailing sl',
      'pantau',
      'eksekusi',
      'gear',
      'time cycle',
    ],
    contentMd: `## 1. Mode Eksekusi Manual vs Auto

Di dalam **Detail Akun Broker** pada tab **Risiko & Mode**, Anda menentukan cara setiap sinyal ditindaklanjuti:

- **Manual** — setiap sinyal valid meminta persetujuan sekali ketuk di dashboard atau Telegram sebelum order dibuka.
- **Auto** — order langsung dibuka otomatis begitu sinyal terbit, selama batas transaksi harian, batas rugi harian, dan jadwal sesi aktif masih terpenuhi.

## 2. Metode Risiko dan Basis Risiko

Anda bisa memilih **Persen Ekuitas** agar ukuran lot dihitung otomatis mengikuti jarak Stop Loss, atau **Lot Tetap** bila ingin memakai ukuran lot yang sama di setiap transaksi.

Saat memakai **Persen Ekuitas**, tersedia dua pilihan **Basis Risiko**:

| Pilihan Basis Risiko | Cara Menghitung Risiko | Cocok Untuk |
| --- | --- | --- |
| **Dinamis** | Persentase risiko dihitung dari saldo ekuitas terkini di broker saat sinyal masuk. | Akun pribadi yang ingin ukuran lot ikut bertumbuh saat profit dan mengecil saat drawdown. |
| **Equity Awal** | Persentase risiko dikunci terhadap modal awal yang Anda tentukan sendiri. | Akun prop firm atau evaluasi tantangan yang membutuhkan nominal risiko konsisten per transaksi. |

**Contoh sederhana:** Misalkan Anda mengatur risiko **1%** dengan modal awal **$10.000**. Saat ekuitas naik menjadi **$10.500**:

- Dengan mode **Dinamis**, risiko transaksi berikutnya adalah **$105**.
- Dengan mode **Equity Awal** sebesar **$10.000**, risiko transaksi berikutnya tetap **$100**.

> [!catatan] Coba dulu lewat tombol Simulasi Risiko
> Di tab **Risiko & Mode**, klik **Simulasi Risiko** untuk melihat perkiraan ukuran lot dan nominal risiko pada berbagai jarak Stop Loss sebelum menyimpan pengaturan.

## 3. Mengatur saklar Pantau vs Eksekusi per Time Cycle

Buka tab **Pengaturan Pair** di Detail Akun Broker, centang pair yang ingin dimainkan, lalu klik ikon **gear** di sebelah kanan nama pair.

- **Pantau** — Anda menerima notifikasi saat sinyal muncul di Time Cycle tersebut tanpa otomatis mengeksekusinya.
- **Eksekusi** — sinyal pada Time Cycle tersebut diizinkan masuk ke alur eksekusi akun broker sesuai mode Manual atau Auto yang aktif.

Pengaturan ini memberi kebebasan penuh: Anda bisa memantau Time Cycle besar sekaligus mengeksekusi hanya pada Time Cycle yang paling sesuai dengan target Anda.

## 4. Auto Break Even dan Trailing SL

Aktifkan proteksi posisi di halaman detail akun agar posisi terbuka tetap terjaga saat harga sudah bergerak menguntungkan:

- Progres rasio imbal hasil diukur dari struktur sinyal awal agar tidak terpengaruh selisih spread broker.
- Saat syarat Break Even tercapai, Stop Loss selalu dikunci menggunakan **harga fill aktual di broker Anda**, bukan harga estimasi sinyal.
- **Trailing SL** menggeser Stop Loss secara bertahap mengikuti pergerakan profit dan tidak pernah memperlebar jarak risiko.`,
  },
  {
    slug: 'posisi-jurnal',
    category: 'dashboard',
    title: 'Posisi, Jurnal, & ILA AI',
    icon: BarChart3,
    readMinutes: 3,
    summary: 'Cara membaca transaksi di Posisi & Eksekusi, mencatat evaluasi di Jurnal, dan memanfaatkan asisten ILA AI.',
    menuPath: 'Trading → Posisi & Eksekusi · Analisis → Jurnal & ILA AI',
    appRoute: '/posisi',
    appActionLabel: 'Buka Posisi & Eksekusi',
    highlights: [
      'Fungsi tiga tab di halaman Posisi & Eksekusi',
      'Memakai Jurnal untuk melacak pola disiplin dan kalender P&L',
      'Kapan dan bagaimana bertanya ke ILA AI',
    ],
    keywords: [
      'posisi',
      'eksekusi',
      'riwayat',
      'terlewat',
      'skipped',
      'jurnal',
      'kalender',
      'analitik',
      'pnl',
      'ila ai',
      'asisten',
    ],
    contentMd: `## 1. Tiga tab utama di Posisi & Eksekusi

Halaman **Posisi & Eksekusi** khusus menampilkan perjalanan transaksi riil di akun broker Anda, terbagi dalam tiga tab:

1. **Posisi Aktif** — daftar transaksi yang sedang berjalan lengkap dengan harga entry broker, Stop Loss terbaru, Take Profit, dan floating P&L.
2. **Riwayat** — seluruh transaksi yang sudah tertutup lengkap dengan hasil untung rugi bersih, pencapaian R-multiple, serta grafik perbandingan antara sinyal awal dan eksekusi aktual di broker.
3. **Peluang Terlewat** — catatan transparan setiap sinyal valid yang tidak tereksekusi beserta alasan jelasnya, misalnya kuota harian penuh, posisi di pair dan cycle yang sama masih terbuka, atau konektor sedang offline.

## 2. Mengukur konsistensi lewat halaman Jurnal

Menu **Jurnal** dirancang untuk membantu Anda mengevaluasi kualitas keputusan trading dari waktu ke waktu:

- **Tampilan Kalender** memudahkan Anda melihat hari profit dan hari rugi dalam satu bulan secara sekilas.
- **Tampilan Tabel & Detail** menyimpan catatan pribadi, kondisi emosi, tag setup, dan catatan kesalahan yang perlu diperbaiki.
- **Analitik** merangkum performa berdasarkan pair, sesi, dan kebiasaan trading Anda.

> [!catatan] Rutinitas singkat akhir pekan
> Luangkan sepuluh menit setiap akhir pekan untuk membuka tab **Riwayat** dan **Peluang Terlewat**, lalu catat satu pelajaran utama di **Jurnal**. Kebiasaan kecil ini jauh lebih efektif daripada sering mengganti setelan pair.

## 3. Memanfaatkan asisten ILA AI

Buka menu **ILA AI** di sidebar saat Anda ingin menanyakan hal cepat tanpa perlu mencari manual, seperti arti sebuah istilah strategi, ringkasan performa transaksi terakhir, atau ide evaluasi berdasarkan catatan jurnal Anda.`,
  },
  {
    slug: 'zona-waktu',
    category: 'kendala',
    title: 'Sesi Pasar & Zona Waktu',
    icon: Clock,
    readMinutes: 2,
    summary: 'Alasan platform menampilkan jam New York dan waktu WIB sekaligus, lengkap dengan jadwal sesi live.',
    menuPath: 'Bilah Atas → Jam Pasar & WIB',
    specialView: 'timezone',
    highlights: [
      'Kenapa jam pasar memakai acuan New York sementara batas harian memakai WIB',
      'Jadwal buka sesi London dan New York yang otomatis menyesuaikan Daylight Saving',
      'Penjelasan kasus transaksi pukul 23.00 dan 01.00 WIB',
    ],
    keywords: ['jam', 'waktu', 'zona waktu', 'timezone', 'new york', 'ny', 'wib', 'sesi', 'london', 'dst', 'reset'],
    contentMd: '',
  },
  {
    slug: 'kendala',
    category: 'kendala',
    title: 'Solusi Kendala Umum',
    icon: Wrench,
    readMinutes: 4,
    summary: 'Panduan cepat mengatasi status Radar vs Posisi yang berbeda, sinyal tidak tereksekusi, konektor offline, hingga notifikasi.',
    menuPath: 'Akun → Laporkan Bug',
    appRoute: '/laporkan-bug',
    appActionLabel: 'Laporkan Kendala',
    highlights: [
      'Penjelasan cepat saat Radar masih RUNNING tetapi posisi broker sudah tertutup',
      'Daftar penyebab utama sinyal terbit namun tidak terbuka di broker',
      'Langkah pemulihan saat konektor MT5 atau notifikasi Telegram terhenti',
    ],
    keywords: [
      'kendala',
      'error',
      'masalah',
      'troubleshoot',
      'tidak tereksekusi',
      'skip',
      'offline',
      'konektor',
      'telegram',
      'running',
      'sl',
      'break even',
      'bug',
    ],
    contentMd: `## 1. Status di Radar masih RUNNING, tetapi di Posisi sudah SL atau BE

Ini **bukan error**. Halaman **Radar & Sinyal** menampilkan evaluasi objektif sinyal berdasarkan harga pasar terhadap SL dan TP asli setup. Sementara itu, halaman **Posisi & Eksekusi** mengikuti apa yang benar-benar terjadi di akun broker Anda.

Jika posisi Anda sudah tersentuh Auto Break Even, Trailing SL, atau ditutup manual di broker, maka di **Posisi & Eksekusi** transaksi tercatat selesai, sedangkan di **Radar & Sinyal** setup tetap berstatus **RUNNING** sampai harga pasar menyentuh TP atau SL asli dari sinyal.

## 2. Sinyal terbit tetapi tidak tereksekusi di akun broker

Buka halaman **Posisi & Eksekusi** lalu cek tab **Peluang Terlewat**. Alasan spesifik selalu tercatat di sana. Penyebab paling sering meliputi:

| Penyebab yang Tercatat | Cara Mengatasi |
| --- | --- |
| **Kuota transaksi harian habis** | Tunggu reset otomatis pada pukul 00.00 WIB, atau sesuaikan batas transaksi harian di tab Risiko & Mode. |
| **Batas kerugian harian tercapai** | Perlindungan akun bekerja sesuai aturan Anda; eksekusi aktif kembali pada hari WIB berikutnya. |
| **Masih ada posisi aktif pada pair dan cycle yang sama** | Sistem mencegah penumpukan risiko ganda pada setup serupa hingga posisi sebelumnya selesai. |
| **Di luar jam sesi aktif** | Periksa pengaturan jadwal sesi akun Anda dan bandingkan dengan [Sesi Pasar & Zona Waktu](/panduan/zona-waktu). |
| **Saklar Eksekusi masih OFF** | Buka **Akun Broker → Pengaturan Pair**, klik ikon gear pada pair terkait, lalu aktifkan saklar **Eksekusi**. |
| **Konektor sedang offline** | Pastikan aplikasi Desktop, MT5 EA, atau Android Connector berjalan dan berstatus Online. |

## 3. Konektor MT5 terlihat offline

1. Pastikan MetaTrader 5 terbuka, akun broker sudah login, dan tombol **Algo Trading** dalam keadaan aktif.
2. Pada **Desktop Windows**, pastikan aplikasi konektor tidak tertutup dan koneksi internet stabil.
3. Pada **Android**, matikan pembatasan baterai khusus aplikasi konektor agar tidak dihentikan otomatis saat layar terkunci.
4. Setelah aktif kembali, muat ulang halaman **Akun Broker** untuk memastikan status berubah menjadi Online.

## 4. Notifikasi Telegram belum masuk

1. Buka **Pengaturan → Tampilan & Notifikasi** dan pastikan akun Telegram sudah berstatus terhubung.
2. Pastikan Anda belum memblokir atau membisukan chat bot Telegram platform.
3. Periksa kembali di **Radar & Sinyal** atau **Pengaturan Pair** bahwa minimal satu Time Cycle dalam status **Pantau** aktif.

> [!penting] Masih butuh bantuan tim teknis?
> Bila kendala belum teratasi, kirim laporan lewat menu **Laporkan Bug** di sidebar atau email ke dukungan@rekavia.com dengan mencantumkan email akun, nama pair, dan perkiraan jam kejadian.`,
  },
  {
    slug: 'tagihan',
    category: 'akun',
    title: 'Tagihan & Langganan',
    icon: CreditCard,
    readMinutes: 2,
    summary: 'Informasi siklus tagihan bulanan, perpindahan paket, pemakaian voucher promo, dan syarat pengembalian dana.',
    menuPath: 'Akun → Langganan',
    appRoute: '/langganan',
    appActionLabel: 'Buka Langganan',
    highlights: [
      'Cara mengecek invoice dan status pembayaran bulanan',
      'Upgrade paket atau menghentikan perpanjangan tanpa kehilangan sisa masa aktif',
      'Ketentuan lengkap pengembalian dana',
    ],
    keywords: ['tagihan', 'langganan', 'harga', 'bayar', 'invoice', 'refund', 'pengembalian dana', 'voucher', 'kupon', 'upgrade'],
    contentMd: `## 1. Siklus bulanan dan riwayat invoice

Langganan berbayar berlaku per periode bulanan sesuai paket yang aktif. Anda dapat mengecek tanggal perpanjangan berikutnya, status pembayaran, serta mengunduh rincian invoice langsung di menu **Langganan**.

## 2. Upgrade paket dan menghentikan perpanjangan

- Anda dapat menaikkan paket kapan saja bila membutuhkan kuota akun broker atau fitur tambahan.
- Bila Anda mematikan perpanjangan otomatis, akses paket aktif tetap berjalan normal sampai akhir periode yang sudah dibayar.

## 3. Voucher promo dan kredit akun

Masukkan kode voucher di halaman checkout sebelum melakukan pembayaran. Potongan harga atau kredit akun akan langsung mengurangi total tagihan, sehingga nominal akhir selalu terlihat jelas sebelum Anda mengonfirmasi transaksi.

## 4. Ketentuan pengembalian dana

Pengembalian dana hanya berlaku apabila terjadi kendala teknis dari sisi platform sebelum layanan digunakan, misalnya akun broker tidak dapat terhubung akibat gangguan sistem kami. Kebijakan ini tidak mencakup hasil transaksi trading. Baca rincian selengkapnya di [Kebijakan Pengembalian Dana](/legal/refund).`,
  },
  {
    slug: 'keamanan',
    category: 'akun',
    title: 'Keamanan Akun',
    icon: ShieldCheck,
    readMinutes: 2,
    summary: 'Cara mengaktifkan autentikasi dua langkah, memantau perangkat aktif, dan tindakan darurat bila curiga akses tidak sah.',
    menuPath: 'Akun → Pengaturan → Keamanan',
    appRoute: '/pengaturan/keamanan',
    appActionLabel: 'Buka Keamanan',
    highlights: [
      'Menyiapkan aplikasi authenticator dan menyimpan kode cadangan dengan aman',
      'Mencabut sesi perangkat yang sudah tidak digunakan',
      'Empat langkah darurat jika akun dicurigai diakses pihak lain',
    ],
    keywords: ['keamanan', '2fa', 'authenticator', 'kode cadangan', 'backup', 'sesi', 'perangkat', 'password', 'kata sandi', 'logout'],
    contentMd: `## 1. Aktifkan autentikasi dua langkah

Buka menu **Pengaturan → Keamanan** untuk mengaktifkan verifikasi dua langkah menggunakan aplikasi authenticator di ponsel Anda.

> [!perhatian] Simpan kode cadangan di tempat aman
> Kode cadangan hanya ditampilkan satu kali saat aktivasi. Simpan di pengelola kata sandi atau catatan luring yang aman agar Anda tetap bisa masuk jika ponsel berganti atau hilang.

## 2. Pantau daftar perangkat aktif

Di menu **Pengaturan → Perangkat & Sesi**, Anda dapat melihat seluruh perangkat yang sedang masuk ke akun Anda. Cabut segera sesi dari perangkat lama atau perangkat yang tidak Anda kenali.

## 3. Batas sesi otomatis

Demi menjaga keamanan akun, sesi dashboard akan berakhir otomatis setelah tidak ada aktivitas dalam jangka waktu tertentu. Anda cukup masuk kembali untuk melanjutkan pemantauan.

## 4. Langkah darurat bila curiga akses tidak sah

1. Ganti kata sandi akun segera dari menu **Pengaturan → Keamanan**.
2. Akhiri seluruh sesi aktif di **Perangkat & Sesi**.
3. Putus atau jeda sementara koneksi akun broker di halaman **Akun Broker** bila diperlukan.
4. Hubungi tim dukungan di dukungan@rekavia.com dengan mencantumkan waktu kejadian agar kami dapat membantu pemeriksaan log akses.`,
  },
]

const TOPICS_EN: HelpTopic[] = [
  {
    slug: 'memulai',
    category: 'mulai',
    title: 'Quick Start',
    icon: BookOpen,
    readMinutes: 3,
    summary: 'Four practical steps from activating your account to receiving and running your first signal.',
    menuPath: 'Main → Onboarding',
    appRoute: '/mulai',
    appActionLabel: 'Open Onboarding',
    highlights: [
      'The safest setup sequence for a new account',
      'How to monitor live signals before connecting a broker',
      'What each main section in your dashboard sidebar does',
    ],
    keywords: ['start', 'quick start', 'register', 'activation', 'onboarding', 'beginner', 'tutorial'],
    contentMd: `## 1. Complete your Onboarding checklist

When you first sign in, open **Onboarding** near the top of the sidebar. The checklist tracks five essential setup steps and checks each one off automatically as you finish.

1. **Verify your email** to unlock broker connections, risk simulations, and subscriptions.
2. **Connect a broker account** whenever you are ready to execute signals from the dashboard or Telegram.
3. **Choose your Watchlist** on **Radar & Signals** to select the instruments you want to follow.
4. **Enable Alerts & Telegram** in **Settings** so new signals reach your device right away.
5. **Configure Risk & Account Pairs** inside your broker account settings before turning on execution.

> [!catatan] You can start watching signals without a broker
> You can explore Radar & Signals and study setups before linking a live broker. Simply add pairs to your Watchlist and turn on Watch mode for your preferred Time Cycles.

## 2. Know your dashboard map

| Dashboard Section | Main Purpose |
| --- | --- |
| **Dashboard** | Equity overview, daily performance, win rate, open positions, and active radar highlights. |
| **Radar & Signals** | Live market structure progress, Watchlist management, and Signal Setup History from the strategy engine. |
| **Positions & Execution** | Open trades, closed broker trade history, actual P&L, and skipped signal logs. |
| **Broker Accounts** | Broker and connector setup, live online status, risk rules, and per-account pair controls. |
| **Journal** | Personal trade review with a P&L calendar, tags, notes, and habit analytics. |
| **ILA AI** | Interactive assistant for performance summaries, methodology questions, and journal review. |

## 3. Start in Manual mode first

For your first few trades, keep your broker account in **Manual** execution mode. Each valid signal will send a one-tap confirmation to your dashboard and Telegram so you can inspect Entry, Stop Loss, Take Profit, and lot size before an order opens.

Once you are comfortable with the workflow, you can switch to **Auto** anytime in [Risk, Sizing, & Position Protection](/bantuan/risiko-proteksi).`,
  },
  {
    slug: 'radar-sinyal',
    category: 'dashboard',
    title: 'Radar & Signals',
    icon: Radio,
    readMinutes: 4,
    summary: 'Managing your Watchlist, understanding ILA 2.0 and ILA 3.0 setups, and how Radar differs from Positions.',
    menuPath: 'Trading → Radar & Signals',
    appRoute: '/sinyal',
    appActionLabel: 'Open Radar & Signals',
    highlights: [
      'Managing up to 8 pairs in your Watchlist',
      'When a market setup becomes a confirmed entry signal',
      'Why Signal Setup History can differ from your Positions page',
    ],
    keywords: ['radar', 'signal', 'watchlist', 'ila 2.0', 'ila 3.0', 'strategy', 'cisd', 'sweep', 'running', 'tp', 'sl', 'break even'],
    contentMd: `## 1. Managing your Watchlist and pair cards

On **Radar & Signals**, click **Watchlist** to pick up to **8 instruments** such as XAUUSD or EURUSD.

- Newly added pairs start **OFF** across all Time Cycles so your alerts stay clean until you turn them on.
- Click any pair card to open its live chart, higher-to-lower timeframe progress, and **Signal Setup History** filtered for that pair and Time Cycle.

## 2. How entry signals are issued

Our engine scans the market using two generations of the ILA methodology:

- **ILA 2.0** tracks Time Cycles by waiting for a higher-timeframe liquidity sweep followed by a closed-candle CISD confirmation on the lower timeframe.
- **ILA 3.0** extends this structure with nested multi-timeframe alignment and measured expansion targets.

A signal is published only after the confirmation candle closes, complete with **Entry**, **Stop Loss**, **Take Profit**, and **reward-to-risk ratio**. Quiet days with no signals are completely normal when structure does not qualify.

## 3. Signal Setup History vs Positions & Execution

Understanding this distinction prevents almost all confusion when reviewing results:

| Aspect | Radar & Signals — Setup History | Positions & Execution |
| --- | --- | --- |
| **Data source** | Pure strategy engine evaluation against market price. | Actual order fills and closes on your connected broker account. |
| **Effect of Break Even or partials** | Unaffected. Stays **RUNNING** until price hits the original setup TP or SL. | Reflects your real broker exit, including Break Even, Trailing SL, or manual close. |
| **Best used for** | Measuring objective signal performance per pair and Time Cycle. | Tracking real account balance, net P&L, and execution discipline. |

> [!penting] Why does Radar still show RUNNING after my broker trade closed?
> If Auto Break Even moved your stop to entry or you closed a position manually on your broker, **Positions & Execution** marks your trade closed at the real broker exit price. Meanwhile, **Radar & Signals** keeps tracking the original setup until price hits the initial signal TP or SL.`,
  },
  {
    slug: 'akun-broker',
    category: 'dashboard',
    title: 'Broker Accounts & Connectors',
    icon: Wallet,
    readMinutes: 4,
    summary: 'Connecting MetaTrader 5 via Local Connector or linking API brokers such as cTrader, Match-Trader, and Crypto.',
    menuPath: 'Trading → Broker Accounts',
    appRoute: '/akun',
    appActionLabel: 'Open Broker Accounts',
    highlights: [
      'Choosing the right connection method for your broker',
      'How Local Connector works across MT5 EA, Windows Desktop, and Android',
      'Keeping connectors online and credentials encrypted',
    ],
    keywords: ['broker', 'account', 'mt5', 'metatrader', 'ea', 'connector', 'desktop', 'windows', 'android', 'ctrader', 'match-trader', 'crypto', 'api'],
    contentMd: `## 1. Choose the right connection path

Open **Broker Accounts** and click **+ Connect Account**, then pick your trading platform:

| Broker Platform | Connection Method | Key Benefit |
| --- | --- | --- |
| **MetaTrader 5** | Local Connector: MT5 EA, Windows Desktop, or Android | Direct execution from your environment with real-time Auto Break Even and Trailing SL. |
| **cTrader** | Official cTrader authorization | Connects directly through your cTrader login with no extra desktop app required. |
| **Match-Trader** | Access Token from your broker settings | Direct API link without keeping a terminal open. |
| **Crypto Exchanges** | API Key with server IP Whitelist | Supports Isolated or Cross margin controls for futures accounts. |

## 2. Setting up MetaTrader 5 via Local Connector

1. **Windows Desktop App** — fastest choice on a PC or VPS with automatic MT5 EA synchronization.
2. **MT5 Expert Advisor** — ideal when running the EA directly inside MetaTrader 5 on your trading VPS.
3. **Android App** — convenient mobile connector; enable unrestricted battery access so Android does not pause it in the background.

Once connected, your account status switches to **Online** and your balance and equity sync automatically.

> [!perhatian] Encrypted credentials and instant control
> API credentials are encrypted at rest and never shown again after saving. You can pause execution or disconnect any broker account anytime from **Broker Accounts**.`,
  },
  {
    slug: 'risiko-proteksi',
    category: 'dashboard',
    title: 'Risk, Sizing, & Position Protection',
    icon: Sliders,
    readMinutes: 5,
    summary: 'Configuring Manual vs Auto mode, Dynamic vs Initial Equity risk basis, Risk Simulation, Watch vs Execute toggles, and Auto Break Even.',
    menuPath: 'Broker Accounts → Account Detail → Risk & Mode',
    appRoute: '/akun',
    appActionLabel: 'Configure Broker Account',
    highlights: [
      'Dynamic vs Initial Equity risk basis with a concrete dollar example',
      'Previewing lot sizes using Risk Simulation before going live',
      'Using the gear icon to control Watch vs Execute per Time Cycle',
    ],
    keywords: ['risk', 'lot', 'dynamic', 'initial equity', 'percent', 'fixed lot', 'manual', 'auto', 'simulation', 'break even', 'trailing sl', 'watch', 'execute'],
    contentMd: `## 1. Manual vs Auto execution mode

Inside **Account Detail → Risk & Mode**, decide how incoming signals behave:

- **Manual** — every valid signal waits for your one-tap approval on the dashboard or Telegram.
- **Auto** — orders open automatically as soon as a valid signal arrives, strictly inside your daily trade cap, daily loss cap, and active session hours.

## 2. Risk sizing and Risk Basis

Choose **Equity Percent** to calculate lot size automatically from Stop Loss distance, or **Fixed Lot** to trade a constant size.

When using **Equity Percent**, choose between two **Risk Basis** modes:

| Risk Basis | How Risk Is Calculated | Best For |
| --- | --- | --- |
| **Dynamic** | Risk percentage is calculated from your live current broker equity. | Personal accounts where sizing scales up with gains and down during drawdowns. |
| **Initial Equity** | Risk percentage stays anchored to a starting balance you specify. | Prop firm evaluations or fixed-dollar risk plans that require consistent sizing per trade. |

**Quick example:** With **1%** risk and **$10,000** starting equity, if your account grows to **$10,500**:

- **Dynamic** risks **$105** on the next setup.
- **Initial Equity** keeps risk steady at **$100**.

> [!catatan] Preview sizes with Risk Simulation
> Open **Risk Simulation** inside **Risk & Mode** to preview exact lot sizes and dollar risk across different Stop Loss distances before saving.

## 3. Watch vs Execute per Time Cycle

In **Account Detail → Pair Settings**, check the pairs you trade and click the **gear icon** beside any pair:

- **Watch** sends signal alerts for that Time Cycle without placing broker orders.
- **Execute** allows signals on that Time Cycle to enter your Manual or Auto broker workflow.

## 4. Auto Break Even and Trailing SL

- Reward-to-risk progress is measured from the original CISD signal structure so broker spread differences do not skew timing.
- When Break Even triggers, your Stop Loss always locks to your **actual broker fill price**.
- **Trailing SL** moves your stop progressively in profit and never widens risk.`,
  },
  {
    slug: 'posisi-jurnal',
    category: 'dashboard',
    title: 'Positions, Journal, & ILA AI',
    icon: BarChart3,
    readMinutes: 3,
    summary: 'Reviewing Active, History, and Missed trades, tracking habits in Journal, and getting fast insights from ILA AI.',
    menuPath: 'Trading → Positions & Execution · Analysis → Journal & ILA AI',
    appRoute: '/posisi',
    appActionLabel: 'Open Positions',
    highlights: [
      'What each tab on Positions & Execution shows',
      'Using the P&L calendar and analytics in Journal',
      'How to get the most out of ILA AI',
    ],
    keywords: ['positions', 'execution', 'history', 'missed', 'skipped', 'journal', 'calendar', 'analytics', 'pnl', 'ila ai', 'assistant'],
    contentMd: `## 1. Three tabs on Positions & Execution

1. **Active Positions** — live open orders with broker entry price, current Stop Loss, Take Profit, and floating P&L.
2. **History** — closed trades with net P&L, realized R-multiple, and side-by-side charts comparing signal levels with broker fills.
3. **Missed Opportunities** — transparent logs of valid signals that were skipped, along with the exact reason such as daily quota reached, existing open trade, or offline connector.

## 2. Building consistency in Journal

Use **Journal** to review your trading behavior through three lenses: a monthly **P&L Calendar**, a detailed **Trade Table** with setup tags and notes, and **Analytics** that highlight what works best for you.

## 3. Asking ILA AI

Open **ILA AI** whenever you want a quick explanation of strategy concepts, a summary of recent trades, or structured reflection prompts based on your journal.`,
  },
  {
    slug: 'zona-waktu',
    category: 'kendala',
    title: 'Market Sessions & Timezones',
    icon: Clock,
    readMinutes: 2,
    summary: 'Why the platform displays both New York time and WIB side by side, with a live session schedule.',
    menuPath: 'Top Bar → Market Clock & WIB',
    specialView: 'timezone',
    highlights: [
      'Why market sessions follow New York while daily limits reset on WIB',
      'Live session schedule that adapts automatically to Daylight Saving Time',
      'Why 23:00 WIB and 01:00 WIB count as two separate daily cycles',
    ],
    keywords: ['clock', 'time', 'timezone', 'new york', 'ny', 'wib', 'session', 'london', 'dst', 'reset'],
    contentMd: '',
  },
  {
    slug: 'kendala',
    category: 'kendala',
    title: 'Common Troubleshooting',
    icon: Wrench,
    readMinutes: 4,
    summary: 'Fast answers when Radar differs from Positions, a signal is skipped, the MT5 connector goes offline, or Telegram alerts pause.',
    menuPath: 'Account → Report Bug',
    appRoute: '/laporkan-bug',
    appActionLabel: 'Report an Issue',
    highlights: [
      'Why Radar can remain RUNNING after your broker trade hits Break Even or SL',
      'Top reasons a valid signal is skipped and how to fix each one',
      'Restoring an offline MT5 connector or Telegram alerts',
    ],
    keywords: ['issue', 'error', 'problem', 'troubleshoot', 'skipped', 'offline', 'connector', 'telegram', 'running', 'sl', 'break even', 'bug'],
    contentMd: `## 1. Radar still shows RUNNING, but my broker position closed

This is expected behavior. **Radar & Signals** tracks the objective strategy setup against original TP and SL levels, whereas **Positions & Execution** reflects your real broker fills, Break Even locks, Trailing SL moves, and manual closes.

## 2. A signal arrived but did not execute

Check **Positions & Execution → Missed Opportunities** to see the exact reason logged:

| Logged Reason | How to Fix |
| --- | --- |
| **Daily trade quota reached** | Wait for the 00:00 WIB reset or adjust your daily cap in Risk & Mode. |
| **Daily loss limit reached** | Protection triggered as configured; execution resumes on the next WIB calendar day. |
| **Open position on the same pair and cycle** | Wait for the active position to close so risk does not double up. |
| **Outside active session hours** | Review your session filter and compare with [Market Sessions & Timezones](/bantuan/zona-waktu). |
| **Execute toggle is OFF** | Open **Broker Accounts → Pair Settings**, click the gear icon, and enable **Execute**. |
| **Connector offline** | Verify your Desktop app, MT5 EA, or Android Connector is running and Online. |

## 3. MT5 Connector shows Offline

1. Confirm MetaTrader 5 is open, signed into your broker server, and **Algo Trading** is enabled.
2. On Windows Desktop, make sure the connector app is running with a stable internet connection.
3. On Android, disable battery optimization for the connector app so the OS does not pause it in the background.

> [!penting] Still need help?
> Submit a report from **Report Bug** in your dashboard or email dukungan@rekavia.com with your account email, pair name, and approximate timestamp.`,
  },
  {
    slug: 'tagihan',
    category: 'akun',
    title: 'Billing & Subscriptions',
    icon: CreditCard,
    readMinutes: 2,
    summary: 'Monthly billing cycles, upgrading or canceling renewal, promo vouchers, and refund terms.',
    menuPath: 'Account → Subscription',
    appRoute: '/langganan',
    appActionLabel: 'Open Subscription',
    highlights: [
      'Where to find invoices and payment history',
      'Upgrading plans or turning off auto-renewal cleanly',
      'When refunds apply',
    ],
    keywords: ['billing', 'subscription', 'pricing', 'pay', 'invoice', 'refund', 'voucher', 'coupon', 'upgrade'],
    contentMd: `## 1. Monthly cycle and invoices

Paid plans renew monthly. You can check your active billing period, upcoming renewal date, and past invoices anytime on the **Subscription** page.

## 2. Upgrading or turning off renewal

- Upgrade your plan whenever you need more broker account slots or higher tier capabilities.
- Turning off renewal keeps your active access running until the end of the period you already paid for.

## 3. Promo vouchers and account credit

Apply any promo voucher or available credit at checkout. Your final payable total is always displayed clearly before confirmation.

## 4. Refund policy

Refunds apply only to platform-side technical issues before the service is used and do not cover trading results. Review complete terms in the [Refund Policy](/legal/refund).`,
  },
  {
    slug: 'keamanan',
    category: 'akun',
    title: 'Account Security',
    icon: ShieldCheck,
    readMinutes: 2,
    summary: 'Enabling two-factor authentication, reviewing active devices, and emergency steps if you suspect unauthorized access.',
    menuPath: 'Account → Settings → Security',
    appRoute: '/pengaturan/keamanan',
    appActionLabel: 'Open Security',
    highlights: [
      'Setting up an authenticator app and storing backup codes safely',
      'Revoking unfamiliar signed-in devices',
      'Immediate checklist if you suspect unauthorized access',
    ],
    keywords: ['security', '2fa', 'authenticator', 'backup codes', 'session', 'device', 'password', 'logout'],
    contentMd: `## 1. Enable two-factor authentication

Open **Settings → Security** to link an authenticator app on your phone.

> [!perhatian] Store your backup codes safely
> Backup codes appear only once during activation. Save them in a password manager or secure offline location so you never lose access if you change phones.

## 2. Review active devices

Visit **Settings → Devices & Sessions** to see every signed-in device and revoke any session you no longer recognize.

## 3. Automatic session expiry

Dashboard sessions sign out automatically after extended inactivity to keep your account protected.

## 4. If you suspect unauthorized access

1. Change your password immediately in **Settings → Security**.
2. Revoke all active sessions in **Devices & Sessions**.
3. Pause or disconnect broker accounts in **Broker Accounts** if needed.
4. Email dukungan@rekavia.com with the approximate time of the incident.`,
  },
]

export function getHelpTopics(lang: PublicLang): HelpTopic[] {
  return lang === 'en' ? TOPICS_EN : TOPICS_ID
}

export function getHelpCategories(lang: PublicLang): HelpCategoryMeta[] {
  return lang === 'en' ? HELP_CATEGORIES_EN : HELP_CATEGORIES_ID
}

export function getQuickStart(lang: PublicLang): QuickStartItem[] {
  return lang === 'en' ? QUICK_START_EN : QUICK_START_ID
}

/** Menghapus sintaks markdown ringan agar pencarian dan cuplikan teks tetap bersih. */
export function stripMarkdownForSearch(md: string): string {
  return md
    .replace(/^>\s*\[![a-z]+\]\s*/gim, '')
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*`|>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export type HelpSearchHit = {
  topic: HelpTopic
  snippet: string | null
}

/** Mencari kecocokan di judul, ringkasan, poin penting, kata kunci, dan seluruh isi artikel. */
export function searchHelpTopics(topics: HelpTopic[], rawQuery: string): HelpSearchHit[] {
  const needle = rawQuery.trim().toLowerCase()
  if (needle === '') {
    return topics.map((topic) => ({ topic, snippet: null }))
  }

  const hits: HelpSearchHit[] = []

  for (const topic of topics) {
    const plainBody = stripMarkdownForSearch(topic.contentMd)
    const directMatch =
      topic.title.toLowerCase().includes(needle) ||
      topic.summary.toLowerCase().includes(needle) ||
      topic.keywords.some((word) => word.toLowerCase().includes(needle)) ||
      topic.highlights.some((item) => item.toLowerCase().includes(needle))

    const bodyLower = plainBody.toLowerCase()
    const bodyIdx = bodyLower.indexOf(needle)

    if (!directMatch && bodyIdx === -1) continue

    let snippet: string | null = null
    if (bodyIdx !== -1) {
      const start = Math.max(0, bodyIdx - 48)
      const end = Math.min(plainBody.length, bodyIdx + needle.length + 96)
      const prefix = start > 0 ? '…' : ''
      const suffix = end < plainBody.length ? '…' : ''
      snippet = `${prefix}${plainBody.slice(start, end).trim()}${suffix}`
    }

    hits.push({ topic, snippet })
  }

  return hits
}

export const HELP_ICON_FALLBACK = Activity
