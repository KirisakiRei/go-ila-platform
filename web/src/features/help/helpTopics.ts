import {
  Activity,
  BarChart3,
  BookA,
  BookOpen,
  Clock,
  CreditCard,
  MessageSquareText,
  Radio,
  Server,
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
      'Cara memantau sinyal dan menyalakan notifikasi Telegram sejak awal',
      'Lokasi setiap menu utama di sidebar dashboard',
    ],
    keywords: ['mulai', 'daftar', 'registrasi', 'aktivasi', 'onboarding', 'pemula', 'langkah awal', 'tutorial', 'telegram', 'notifikasi', 'bot'],
    contentMd: `## 1. Selesaikan daftar periksa di halaman Onboarding

Saat pertama kali masuk, buka menu **Onboarding** di bagian atas sidebar. Halaman ini memandu lima persiapan penting dan menandai otomatis setiap langkah yang sudah beres.

1. **Verifikasi email** agar menu koneksi broker, uji simulasi, dan langganan langsung aktif.
2. **Hubungkan akun broker** bila Anda ingin mengeksekusi sinyal langsung dari dashboard atau Telegram.
3. **Pilih Watchlist Pair** di halaman **Radar & Sinyal** untuk menentukan instrumen yang ingin dipantau.
4. **Aktifkan Notifikasi & Telegram** di menu **Pengaturan** supaya setiap sinyal baru masuk seketika.
5. **Atur Risiko & Pair Akun** di detail akun broker sebelum menyalakan eksekusi.

::preview[onboarding-progress]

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

Setelah merasa nyaman dengan alurnya, Anda dapat beralih ke mode **Auto** kapan saja di [Panduan Risiko, Lot, & Proteksi Posisi](/panduan/risiko-proteksi).

## 4. Hubungkan notifikasi Telegram

Agar sinyal baru, persetujuan mode Manual, dan pembaruan posisi langsung masuk ke ponsel Anda:

1. Buka menu **Pengaturan** lalu pilih bagian **Tampilan & Notifikasi**.
2. Klik **Hubungkan Telegram** untuk mendapatkan tautan verifikasi bot resmi.
3. Buka bot tersebut di aplikasi Telegram lalu tekan **Start** hingga status di dashboard berubah menjadi **Terhubung**.
4. Pastikan minimal satu pair dan Time Cycle di **Radar & Sinyal** sudah berada pada status **Pantau**.`,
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

::preview[radar-watchlist]

## 2. Bagaimana sinyal entry terbentuk

Platform memindai pasar melalui dua generasi metode ILA:

- **ILA 2.0** memetakan Time Cycle dengan menunggu sapuan likuiditas di timeframe besar, lalu mengonfirmasi perubahan arah lewat penutupan candle CISD di timeframe kecil.
- **ILA 3.0** memperluas pendekatan tersebut dengan struktur multi-timeframe bertingkat dan target ekspansi yang lebih terukur.

Sinyal entry hanya terbit setelah candle konfirmasi benar-benar tertutup. Setiap sinyal sudah memuat harga **Entry**, **Stop Loss**, **Take Profit**, dan **rasio imbal hasil**. Hari tanpa sinyal adalah kondisi yang wajar saat struktur pasar tidak memenuhi syarat.

## 3. Bedanya Riwayat Setup Sinyal dan halaman Posisi & Eksekusi

Kedua halaman ini saling melengkapi dengan fokus informasi yang berbeda:

| Aspek | Radar & Sinyal | Posisi & Eksekusi |
| --- | --- | --- |
| **Fokus informasi** | Perjalanan rencana sinyal berdasarkan pergerakan harga pasar. | Hasil transaksi aktual yang berjalan dan tertutup di akun broker Anda. |
| **Kegunaan bagi Anda** | Memantau peluang terbaru dan melihat gambaran performa strategi pada tiap pair serta Time Cycle. | Meninjau perkembangan saldo, hasil untung rugi bersih, serta pengelolaan risiko akun Anda. |

> [!catatan] Wajar bila status kedua halaman tidak selalu sama
> Setiap pengguna dapat mengatur manajemen posisi masing-masing di akun broker, misalnya mengaktifkan Auto Break Even, Trailing SL, atau menutup transaksi secara manual. Karena itu, **Posisi & Eksekusi** selalu mengikuti hasil akhir di broker Anda, sedangkan **Radar & Sinyal** tetap menyajikan catatan rencana sinyal secara utuh.

## 4. Tips memilih Time Cycle sesuai gaya trading

- **Time Cycle besar seperti Monthly atau Weekly** memunculkan sinyal lebih jarang namun memberi ruang napas lebih panjang dan tidak perlu sering memantau layar.
- **Time Cycle menengah seperti Daily atau 4 Jam** seimbang antara frekuensi setup dan ketenangan eksekusi.
- **Time Cycle pendek** menghasilkan peluang lebih sering sehingga cocok bila Anda siap mengelola batas transaksi harian dengan disiplin.`,
  },
  {
    slug: 'akun-broker',
    category: 'dashboard',
    title: 'Akun Trading & Konektor',
    icon: Wallet,
    readMinutes: 4,
    summary: 'Pilih panduan koneksi sesuai broker Anda, mulai dari MetaTrader 5, cTrader, dan Match-Trader hingga Binance, Bybit, dan OKX Futures.',
    menuPath: 'Trading → Akun Broker',
    appRoute: '/akun',
    appActionLabel: 'Ke Menu Akun Broker',
    highlights: [
      'Perbandingan cepat platform yang butuh PC/VPS Windows vs koneksi cloud langsung',
      'Hal penting sebelum menghubungkan Akun Broker prop firm',
      'Panduan langkah demi langkah untuk 6 platform broker yang didukung',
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
      'vps',
      'prop firm',
      'ctrader',
      'openapi',
      'match-trader',
      'binance',
      'bybit',
      'okx',
      'crypto',
      'api',
      'token',
    ],
    contentMd: `## 1. Pilih metode koneksi sesuai platform broker

Sebelum menghubungkan Akun Broker, periksa dulu kebutuhan perangkat tiap platform:

| Platform Broker | Jenis Koneksi | Butuh PC/VPS Menyala? | Catatan Penting |
| --- | --- | --- | --- |
| **MetaTrader 5** | Konektor Lokal ` + '`ILAConnector`' + ` | **Ya**, PC atau VPS Windows | Jika PC mati atau sleep, order baru berhenti masuk. Lihat [Panduan VPS Windows](/bantuan/vps-windows). |
| **cTrader** | OAuth & cTrader Open API Cloud | **Tidak** | Tersedia opsi **Open API milik sendiri** untuk pengguna prop firm. |
| **Match-Trader** | Access Token Cloud | **Tidak** | Hanya broker yang membuka menu **API Access** yang bisa tersambung. |
| **Binance, Bybit, OKX Futures** | API Key & IP Whitelist Cloud | **Tidak** | Wajib mengaktifkan **One-Way Mode** pada dompet Futures. |

## 2. Sebelum menghubungkan akun Prop Firm

Aturan setiap prop firm berbeda. Sebelum menyalakan eksekusi otomatis pada akun prop firm, pastikan empat hal ini:

1. **Periksa izin EA dan API.** Pastikan prop firm mengizinkan Expert Advisor di MT5 atau eksekusi API di cTrader dan Match-Trader.
2. **Periksa aturan kesamaan transaksi.** Jika prop firm membatasi *copy trading* atau *group trading* di cTrader, pakai fitur **Open API milik sendiri** agar App ID Anda terpisah dari pengguna lain.
3. **Gunakan Basis Risiko Equity Awal.** Di tab **Risiko & Mode**, pilih Basis Risiko **Equity Awal** dan aktifkan **Batas Rugi Harian** agar batas drawdown prop firm tetap terjaga.
4. **Cek aturan berita berdampak tinggi.** Jika prop firm melarang entry saat berita besar, jeda eksekusi atau gunakan mode **Manual**.

> [!perhatian] Tanggung jawab aturan broker dan prop firm
> Pelanggaran aturan broker atau pembatalan akun prop firm akibat penggunaan EA, API, atau aturan drawdown berada di luar tanggung jawab Imaginary Liquidity. Selalu periksa syarat resmi broker sebelum menghubungkan akun. Baca [Disclaimer Risiko Trading](/legal/risk).

## 3. Pengaturan setelah Akun Broker terhubung

Begitu Akun Broker terhubung, klik kartu akun di menu **Akun Broker** untuk membuka tiga tab utama:

- **Pengaturan Pair** untuk mencentang pair yang aktif dan mengatur saklar Pantau serta Eksekusi per Time Cycle.
- **Risiko & Mode** untuk memilih mode Manual atau Auto, ukuran risiko, batas transaksi harian, serta proteksi posisi.
- **Riwayat Order** untuk meninjau daftar tiket transaksi dan status eksekusi pada akun tersebut.

::preview[broker-account-card]

## 4. Keamanan kredensial dan kendali penuh

Seluruh API Key, API Secret, Passphrase, Access Token, dan kredensial Open API disimpan dalam format terenkripsi dan tidak pernah ditampilkan kembali setelah tersimpan. Anda dapat menjeda eksekusi atau memutus koneksi Akun Broker kapan saja dari menu **Akun Broker**.

> [!catatan] Belum yakin memilih mode Manual atau Auto?
> Setelah Akun Broker tersambung, baca panduan pengaturan lot dan proteksi di [Risiko, Lot, & Proteksi Posisi](/bantuan/risiko-proteksi).`,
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
      'telegram',
      'notifikasi',
      'persetujuan',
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

::preview[risk-basis]

> [!catatan] Coba dulu lewat tombol Simulasi Risiko
> Di tab **Risiko & Mode**, klik **Simulasi Risiko** untuk melihat perkiraan ukuran lot dan nominal risiko pada berbagai jarak Stop Loss sebelum menyimpan pengaturan.

## 3. Mengatur saklar Pantau vs Eksekusi per Time Cycle

Buka tab **Pengaturan Pair** di Detail Akun Broker, centang pair yang ingin dimainkan, lalu klik ikon **gear** di sebelah kanan nama pair.

- **Pantau** — Anda menerima notifikasi saat sinyal muncul di Time Cycle tersebut tanpa otomatis mengeksekusinya.
- **Eksekusi** — sinyal pada Time Cycle tersebut diizinkan masuk ke alur eksekusi akun broker sesuai mode Manual atau Auto yang aktif.

::preview[pair-cycle-toggles]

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
3. **Tidak Tereksekusi** — catatan transparan setiap sinyal valid yang tidak dijalankan beserta alasan jelasnya, misalnya kuota harian penuh, posisi di pair dan cycle yang sama masih terbuka, atau konektor sedang offline.

::preview[positions-journal]

## 2. Mengukur konsistensi lewat halaman Jurnal

Menu **Jurnal** dirancang untuk membantu Anda mengevaluasi kualitas keputusan trading dari waktu ke waktu:

- **Tampilan Kalender** memudahkan Anda melihat hari profit dan hari rugi dalam satu bulan secara sekilas.
- **Tampilan Tabel & Detail** menyimpan catatan pribadi, kondisi emosi, tag setup, dan catatan kesalahan yang perlu diperbaiki.
- **Analitik** merangkum performa berdasarkan pair, sesi, dan kebiasaan trading Anda.

> [!catatan] Rutinitas singkat akhir pekan
> Luangkan sepuluh menit setiap akhir pekan untuk membuka tab **Riwayat** dan **Tidak Tereksekusi**, lalu catat satu pelajaran utama di **Jurnal**. Kebiasaan kecil ini jauh lebih efektif daripada sering mengganti setelan pair.

## 3. Memanfaatkan asisten ILA AI

Buka menu **ILA AI** di sidebar saat Anda ingin menanyakan hal cepat tanpa perlu mencari manual, seperti arti sebuah istilah strategi, ringkasan performa transaksi terakhir, atau ide evaluasi berdasarkan catatan jurnal Anda.`,
  },
  {
    slug: 'limit-ila-ai',
    category: 'dashboard',
    title: 'Limit Penggunaan ILA AI',
    icon: MessageSquareText,
    readMinutes: 3,
    summary: 'Penjelasan siklus kuota 24 jam bergulir per akun, kapasitas setiap paket, pengembalian otomatis saat gangguan, dan cara memaksimalkan setiap pertanyaan.',
    menuPath: 'Analisis → ILA AI',
    appRoute: '/asisten',
    appActionLabel: 'Buka ILA AI',
    highlights: [
      'Siklus 24 jam dihitung sejak pesan pertama Anda, bukan reset serentak pukul 00:00',
      'Batas pesan menyesuaikan paket aktif agar kecepatan dan kualitas analisa tetap terjaga',
      'Pesan yang gagal karena gangguan server otomatis dikembalikan ke kuota Anda',
    ],
    keywords: [
      'limit ila ai',
      'kuota ai',
      'limit ai',
      'siklus 24 jam',
      'reset kuota',
      'asisten ai',
      'gambar chart',
      'basic',
      'pro',
      'pioneer',
    ],
    contentMd: `## 1. Mengapa ILA AI menerapkan batas penggunaan

Setiap pertanyaan di **ILA AI** tidak sekadar menghasilkan teks singkat. Di balik layar, asisten menarik data candle pasar terbaru, membaca posisi dan jurnal akun Anda, memeriksa aturan **New ILA 2.0**, hingga menganalisa screenshot chart yang Anda lampirkan.

Batas penggunaan diterapkan agar kapasitas pemrosesan tetap adil bagi seluruh trader dan respons tetap stabil saat jam pasar sibuk.

## 2. Cara kerja siklus 24 jam bergulir

Limit ILA AI menggunakan sistem **siklus 24 jam dinamis** yang dihitung per akun:

- Penghitungan dimulai tepat saat Anda mengirim **pesan pertama** dalam sebuah siklus.
- Contoh: jika Anda mulai mengirim pesan pertama pada pukul **21:00 WIB**, jatah kuota Anda berlaku selama 24 jam hingga **21:00 WIB keesokan harinya**.
- Setelah 24 jam berakhir, kuota terbuka kembali secara otomatis saat Anda mengirim pesan berikutnya.
- Selama kuota masih tersedia, halaman chat tetap bersih tanpa penghitung yang mengganggu fokus. Pemberitahuan hanya muncul ketika limit siklus Anda benar-benar tercapai, lengkap dengan informasi jam terbuka kembali dalam WIB.

> [!catatan] Pengembalian otomatis saat gangguan
> Jika terjadi kendala jaringan atau respons AI gagal diproses oleh server, jatah pesan Anda **tidak terpotong** dan otomatis dikembalikan. Jika itu pesan pertama dalam siklus, penghitung 24 jam pun tidak ikut dimulai.

## 3. Batas pesan per paket

| Paket | Batas ILA AI per siklus 24 jam |
|---|---|
| **Free** | Belum termasuk (tersedia mulai paket Basic) |
| **Basic** | 15 pesan |
| **Pro / Plus / Ultimate** | 35 pesan |
| **Pioneer** | 100 pesan |

Setiap sesi chat juga berdiri sendiri per pengguna, termasuk memori ringkasan percakapan dan akses data yang hanya mencakup pair di daftar pantau (Watchlist) akun Anda.

## 4. Tips memaksimalkan setiap pertanyaan

- **Gabungkan konteks yang jelas dalam satu pesan.** Sebutkan pair, timeframe, atau arah setup yang ingin diperiksa agar ILA AI dapat langsung menjawab tuntas tanpa bolak-balik.
- **Manfaatkan lampiran gambar chart.** Anda dapat menempel (*Ctrl+V*) atau mengunggah hingga **2 gambar chart** (PNG, JPEG, atau WebP, maks 5 MB per gambar) dalam satu pesan untuk dicek sekaligus.
- **Gunakan pertanyaan rekap langsung.** Tanyakan performa harian, mingguan, atau bulanan dalam satu kalimat — ILA AI dapat merangkum seluruh periode sekaligus.
- **Klik *Mulai topik baru*** di pojok kanan atas ketika ingin berpindah pembahasan panjang agar konteks percakapan tetap ringan dan fokus.`,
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
    summary: 'Panduan cepat mengatasi sinyal tidak tereksekusi, konektor offline, notifikasi Telegram, hingga perbedaan tampilan Radar dan Posisi.',
    menuPath: 'Akun → Laporkan Bug',
    appRoute: '/laporkan-bug',
    appActionLabel: 'Laporkan Kendala',
    highlights: [
      'Alasan tampilan status di Radar & Sinyal bisa berbeda dengan halaman Posisi',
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
    contentMd: `## 1. Status di Radar & Sinyal berbeda dengan halaman Posisi

Hal ini wajar terjadi karena kedua halaman memiliki peran berbeda. **Radar & Sinyal** menampilkan perjalanan rencana sinyal sejak awal terbit, sedangkan **Posisi & Eksekusi** mencatat hasil transaksi nyata di akun broker Anda.

Bila Anda mengaktifkan fitur perlindungan seperti Auto Break Even, Trailing SL, atau menutup transaksi secara manual di broker, halaman **Posisi & Eksekusi** langsung menyesuaikan dengan hasil di akun Anda, sementara **Radar & Sinyal** tetap menampilkan catatan rencana sinyal secara menyeluruh.

## 2. Sinyal terbit tetapi tidak tereksekusi di akun broker

Buka halaman **Posisi & Eksekusi** lalu cek tab **Tidak Tereksekusi**. Alasan spesifik selalu tercatat di sana. Penyebab paling sering meliputi:

::preview[skipped-log]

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
> Bila kendala belum teratasi, kirim laporan lewat menu **Laporkan Bug** di sidebar atau email ke support@ilatrading.com dengan mencantumkan email akun, nama pair, dan perkiraan jam kejadian.`,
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

::preview[security-2fa]

## 3. Batas sesi otomatis

Demi menjaga keamanan akun, sesi dashboard akan berakhir otomatis setelah tidak ada aktivitas dalam jangka waktu tertentu. Anda cukup masuk kembali untuk melanjutkan pemantauan.

## 4. Langkah darurat bila curiga akses tidak sah

1. Ganti kata sandi akun segera dari menu **Pengaturan → Keamanan**.
2. Akhiri seluruh sesi aktif di **Perangkat & Sesi**.
3. Putus atau jeda sementara koneksi akun broker di halaman **Akun Broker** bila diperlukan.
4. Hubungi tim dukungan di support@ilatrading.com dengan mencantumkan waktu kejadian agar kami dapat membantu pemeriksaan log akses.`,
  },
  {
    slug: 'kamus-istilah',
    category: 'mulai',
    title: 'Kamus Istilah Trading & ILA',
    icon: BookA,
    readMinutes: 3,
    summary: 'Penjelasan singkat istilah yang sering muncul di dashboard: EA, ILAConnector, ILA 2.0/3.0, Pantau vs Eksekusi, dan Basis Risiko.',
    highlights: [
      'Arti istilah konektor seperti EA, ILAConnector, VPS, dan Open API pribadi',
      'Perbedaan ILA 2.0 vs ILA 3.0, Time Cycle, Sweep, dan CISD',
      'Perbedaan Pantau vs Eksekusi serta Basis Risiko Dinamis vs Equity Awal',
    ],
    keywords: ['kamus', 'istilah', 'glossary', 'ea', 'expert advisor', 'ilaconnector', 'rekaviaconnector', 'ila 2.0', 'ila 3.0', 'pantau', 'eksekusi', 'basis risiko', 'dinamis', 'equity awal', 'cisd', 'sweep', 'time cycle', 'break even', 'pemula'],
    contentMd: `## 1. Istilah Konektor dan Eksekusi

| Istilah | Arti Singkat |
| --- | --- |
| **EA / Expert Advisor** | Program kecil yang dipasang di MetaTrader 5 untuk menerima sinyal dan membuka order secara otomatis. |
| **ILAConnector** | Nama konektor resmi Imaginary Liquidity, sebelumnya bernama **RekaviaConnector**. Tersedia sebagai aplikasi Desktop Windows dan file EA MetaTrader 5. |
| **VPS Windows** | Komputer Windows online 24 jam dari penyedia cloud agar MetaTrader 5 tetap menyala saat PC atau laptop Anda mati. |
| **Open API Pribadi / BYO** | Opsi menghubungkan cTrader memakai Client ID dan Client Secret milik sendiri agar identitas aplikasi Anda terpisah dari pengguna lain. |
| **One-Way Mode** | Mode posisi di Binance, Bybit, atau OKX yang hanya membuka satu arah posisi per pair, bukan Hedge Mode. Wajib aktif untuk eksekusi crypto. |

## 2. Istilah Metode ILA dan Radar Sinyal

| Istilah | Arti Singkat |
| --- | --- |
| **ILA 2.0** | Metode inti yang menunggu sapuan likuiditas di timeframe besar, lalu mengonfirmasi perubahan arah lewat penutupan candle **CISD** di timeframe kecil. |
| **ILA 3.0** | Pengembangan lanjutan dengan struktur multi-timeframe bertingkat dan target ekspansi terukur. |
| **Time Cycle** | Kerangka waktu pemantauan pasar dari Monthly, Weekly, Daily, 4 Jam, hingga pendek yang menentukan frekuensi dan jarak target sinyal. |
| **Sweep** | Sapuan likuiditas saat harga menembus titik high atau low sebelumnya lalu berbalik arah. |
| **CISD** | *Change in State of Delivery*, yaitu penutupan candle konfirmasi yang menandai perubahan arah struktur sebelum sinyal entry terbit. |

## 3. Istilah Pengaturan Akun Broker

| Istilah | Arti Singkat |
| --- | --- |
| **Pantau vs Eksekusi** | **Pantau** hanya memunculkan sinyal dan notifikasi tanpa membuka order. **Eksekusi** mengizinkan sistem membuka posisi secara manual atau otomatis di Akun Broker Anda. |
| **Basis Risiko Dinamis** | Persentase risiko dihitung dari saldo ekuitas terkini. Ukuran lot naik saat akun profit dan turun saat akun drawdown. |
| **Basis Risiko Equity Awal** | Persentase risiko selalu dihitung dari saldo awal yang Anda tentukan. Cocok untuk menjaga konsistensi ukuran lot pada akun prop firm. |
| **Auto Break Even** | Fitur yang memindahkan Stop Loss otomatis ke titik entry saat profit mencapai target rasio R tertentu. |`,
  },
  {
    slug: 'vps-windows',
    category: 'dashboard',
    title: 'Panduan VPS Windows',
    icon: Server,
    readMinutes: 4,
    summary: 'Spesifikasi minimum VPS Windows agar MetaTrader 5 berjalan stabil 24 jam, beserta langkah resmi memakai AWS Lightsail atau EC2.',
    highlights: [
      'Kapan Anda membutuhkan VPS Windows dan kapan cukup koneksi cloud',
      'Spesifikasi minimum VPS agar 1–5 terminal MetaTrader 5 berjalan lancar',
      'Langkah resmi menyiapkan VPS Windows di AWS beserta pengingat Billing Alert',
    ],
    keywords: ['vps', 'windows', 'aws', 'ec2', 'lightsail', 'rdp', 'remote desktop', 'mt5', 'metatrader', 'mac', 'hp', '24 jam', 'server'],
    contentMd: `## 1. Kapan Anda membutuhkan VPS Windows?

Anda membutuhkan **VPS Windows** hanya jika memakai **MetaTrader 5** dan tidak ingin menyalakan PC atau laptop Windows selama jam trading. Jika Anda memakai **Mac** atau **HP**, VPS Windows juga menjadi cara paling praktis untuk menjalankan MT5.

Jika Anda menggunakan **cTrader**, **Match-Trader**, **Binance**, **Bybit**, atau **OKX Futures**, Anda **tidak membutuhkan VPS** karena seluruh koneksi berjalan langsung lewat cloud.

## 2. Spesifikasi minimum VPS Windows

Agar terminal MetaTrader 5 dan **ILA Platform Desktop** berjalan stabil tanpa hang, pilih VPS dengan spesifikasi minimal berikut:

| Jumlah Terminal MT5 | Sistem Operasi | CPU & RAM Minimum | Penyimpanan |
| --- | --- | --- | --- |
| **1–2 terminal MT5** | Windows Server 2022 atau 2019 64-bit | 2 vCPU, 2–4 GB RAM | 40 GB SSD |
| **3–5 terminal MT5** | Windows Server 2022 atau 2019 64-bit | 2–4 vCPU, 4–8 GB RAM | 60 GB SSD |

> [!perhatian] Sistem operasi minimum
> **Windows 10/11 (64-bit)** atau **Windows Server 2016, 2019, dan 2022 (64-bit)**. **Windows 7, Windows 8, dan Windows Server 2012 ke bawah tidak didukung** oleh ILA Desktop maupun versi MetaTrader 5 terbaru.
>
> **Alternatif hemat (VPS Ubuntu):** Jika Anda memakai VPS Linux **Ubuntu/Debian 64-bit (` + '`amd64`' + `)** dengan minimal **1 GB RAM** dan **5 GB ruang kosong**, Anda dapat menghubungkan MT5 langsung melalui jalur **VPS Ubuntu (Docker)** di wizard Tambah Akun MT5 cukup dengan 1 perintah.

Pilih region server terdekat dengan server broker Anda, seperti **London**, **Frankfurt**, **New York**, atau **Singapura**, agar latensi eksekusi tetap rendah.

## 3. Langkah resmi menyiapkan VPS Windows di AWS

Amazon Web Services menyediakan layanan VPS Windows lewat **AWS Lightsail** untuk pengaturan lebih ringkas, atau **AWS EC2**. Anda juga bebas memakai penyedia VPS Windows resmi lain pilihan Anda.

1. Buat akun di [aws.amazon.com](https://aws.amazon.com) menggunakan email dan kartu debit atau kredit yang mendukung transaksi online.
2. Masuk ke konsol **AWS Lightsail** atau **AWS EC2**, lalu pilih region server terdekat dengan broker Anda.
3. Klik **Create Instance**, pilih platform **Microsoft Windows**, lalu pilih citra **Windows Server 2022**.
4. Pilih paket minimal **2 GB RAM**, atau **4 GB RAM** bila menjalankan lebih dari 2 akun MT5, lalu klik **Create Instance**.
5. Setelah status berubah menjadi **Running**, ambil **Public IP** dan kata sandi Administrator, lalu masuk memakai **Remote Desktop Connection** di Windows atau **Windows App** di Mac, Android, dan iOS.
6. Di dalam layar VPS Windows, pasang **MetaTrader 5** dari broker Anda, lalu unduh **ILA Platform Desktop Windows** untuk menghubungkan MT5 dalam 1 klik.

> [!perhatian] Pasang AWS Billing Alert dan cek biaya resmi
> Kebijakan uji coba atau kredit gratis AWS dapat berubah sewaktu-waktu dan sepenuhnya diatur oleh Amazon Web Services. Aktifkan **Billing Alert / AWS Budgets** segera setelah membuat akun agar Anda mendapat notifikasi email bila pemakaian mendekati batas biaya yang Anda tetapkan.

## 4. Tips agar MT5 di VPS tidak berhenti

- Jangan klik **Sign Out** atau **Shut Down** di dalam VPS; cukup tutup jendela Remote Desktop agar terminal MT5 tetap berjalan di latar belakang.
- Pastikan tombol **Algo Trading** di MetaTrader 5 tetap menyala hijau setelah Anda masuk ulang.`,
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
      'How to monitor live signals and enable Telegram alerts from day one',
      'What each main section in your dashboard sidebar does',
    ],
    keywords: ['start', 'quick start', 'register', 'activation', 'onboarding', 'beginner', 'tutorial', 'telegram', 'notifications', 'alerts', 'bot'],
    contentMd: `## 1. Complete your Onboarding checklist

When you first sign in, open **Onboarding** near the top of the sidebar. The checklist tracks five essential setup steps and checks each one off automatically as you finish.

1. **Verify your email** to unlock broker connections, risk simulations, and subscriptions.
2. **Connect a broker account** whenever you are ready to execute signals from the dashboard or Telegram.
3. **Choose your Watchlist** on **Radar & Signals** to select the instruments you want to follow.
4. **Enable Alerts & Telegram** in **Settings** so new signals reach your device right away.
5. **Configure Risk & Account Pairs** inside your broker account settings before turning on execution.

::preview[onboarding-progress]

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

Once you are comfortable with the workflow, you can switch to **Auto** anytime in [Risk, Sizing, & Position Protection](/bantuan/risiko-proteksi).

## 4. Connect Telegram alerts

To receive instant signal notifications, Manual approval prompts, and position updates on your phone:

1. Open **Settings** and go to **Appearance & Notifications**.
2. Click **Connect Telegram** to open the official verification link.
3. Press **Start** inside Telegram until the dashboard status changes to **Connected**.
4. Make sure at least one pair and Time Cycle in **Radar & Signals** is set to **Watch**.`,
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

::preview[radar-watchlist]

## 2. How entry signals are issued

Our engine scans the market using two generations of the ILA methodology:

- **ILA 2.0** tracks Time Cycles by waiting for a higher-timeframe liquidity sweep followed by a closed-candle CISD confirmation on the lower timeframe.
- **ILA 3.0** extends this structure with nested multi-timeframe alignment and measured expansion targets.

A signal is published only after the confirmation candle closes, complete with **Entry**, **Stop Loss**, **Take Profit**, and **reward-to-risk ratio**. Quiet days with no signals are completely normal when structure does not qualify.

## 3. Signal Setup History vs Positions & Execution

Both pages complement each other with distinct focus areas:

| Aspect | Radar & Signals | Positions & Execution |
| --- | --- | --- |
| **Primary focus** | Tracks how each published signal plan unfolds on market price. | Records actual open and closed trades on your broker account. |
| **How it helps you** | Review upcoming setups and overall strategy performance per pair and Time Cycle. | Track real account balance, net P&L, and your personal trade management. |

> [!catatan] Why the two views may show different statuses
> Each trader can manage positions differently on their broker account using Auto Break Even, Trailing SL, or manual exits. **Positions & Execution** always reflects your real broker outcome, while **Radar & Signals** keeps a consistent record of the original signal plan.`,
  },
  {
    slug: 'akun-broker',
    category: 'dashboard',
    title: 'Trading Accounts & Connectors',
    icon: Wallet,
    readMinutes: 4,
    summary: 'Choose a step-by-step connection guide for your broker: MetaTrader 5, cTrader, Match-Trader, Binance, Bybit, or OKX Futures.',
    menuPath: 'Trading → Broker Accounts',
    appRoute: '/akun',
    appActionLabel: 'Go to Broker Accounts',
    highlights: [
      'Quick comparison of platforms requiring a Windows PC/VPS vs cloud-direct connections',
      'Prop firm checklist before enabling automated execution',
      'Dedicated setup guides for all 6 supported broker and exchange platforms',
    ],
    keywords: ['broker', 'account', 'mt5', 'metatrader', 'ea', 'connector', 'desktop', 'windows', 'vps', 'prop firm', 'ctrader', 'openapi', 'match-trader', 'binance', 'bybit', 'okx', 'crypto', 'api'],
    contentMd: `## 1. Choose the right connection method for your platform

Before connecting a Broker Account, review what each platform requires:

| Broker Platform | Connection Method | Needs Always-On PC/VPS? | Key Requirement |
| --- | --- | --- | --- |
| **MetaTrader 5** | Local Connector ` + '`ILAConnector`' + ` | **Yes**, Windows PC or VPS | If your PC sleeps or shuts down, new orders stop. See [Windows VPS Guide](/bantuan/vps-windows). |
| **cTrader** | OAuth & cTrader Open API Cloud | **No** | Supports your own **Open API credentials** for prop firms. |
| **Match-Trader** | Access Token Cloud | **No** | Only brokers with **API Access** enabled can connect. |
| **Binance, Bybit, OKX Futures** | API Key & IP Whitelist Cloud | **No** | Futures wallet must use **One-Way Mode**. |

## 2. Before connecting a Prop Firm account

Every prop firm enforces its own trading rules. Check these four items before enabling automated execution:

1. **Confirm EA and API permission.** Verify that your prop firm permits Expert Advisors on MT5 or API execution on cTrader and Match-Trader.
2. **Check copy trading and group trading rules.** For cTrader prop firm accounts, we recommend using **your own Open API credentials** so your App ID stays separate from other users.
3. **Use Initial Equity Risk Basis.** In **Risk & Mode**, select **Initial Equity** and set a **Daily Loss Cap** to stay within prop firm drawdown limits.
4. **Verify high-impact news rules.** If your prop firm restricts entries around major news releases, pause execution or switch to **Manual** mode.

> [!perhatian] Broker and prop firm rule responsibility
> Account restrictions or prop firm breaches caused by EA usage, API execution, or drawdown rules are outside Imaginary Liquidity's responsibility. Always verify your broker's terms first. Read the [Trading Risk Disclaimer](/legal/risk).

## 3. Configure your account after connecting

Once connected, click any account on **Broker Accounts** to open its three settings tabs:

- **Pair Settings** to choose active pairs and configure Watch or Execute per Time Cycle.
- **Risk & Mode** to set Manual or Auto execution, risk sizing, daily caps, and position protection.
- **Order History** to review filled order tickets for that account.

::preview[broker-account-card]

## 4. Encrypted credentials and instant control

All API Keys, API Secrets, Passphrases, Access Tokens, and Open API credentials are encrypted at rest and never displayed again after saving. You can pause execution or disconnect any Broker Account anytime from **Broker Accounts**.`,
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
    keywords: ['risk', 'lot', 'dynamic', 'initial equity', 'percent', 'fixed lot', 'manual', 'auto', 'simulation', 'break even', 'trailing sl', 'watch', 'execute', 'telegram', 'approval'],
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

::preview[risk-basis]

> [!catatan] Preview sizes with Risk Simulation
> Open **Risk Simulation** inside **Risk & Mode** to preview exact lot sizes and dollar risk across different Stop Loss distances before saving.

## 3. Watch vs Execute per Time Cycle

In **Account Detail → Pair Settings**, check the pairs you trade and click the **gear icon** beside any pair:

- **Watch** sends signal alerts for that Time Cycle without placing broker orders.
- **Execute** allows signals on that Time Cycle to enter your Manual or Auto broker workflow.

::preview[pair-cycle-toggles]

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
    summary: 'Reviewing Active, History, and Not Executed trades, tracking habits in Journal, and getting fast insights from ILA AI.',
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
3. **Not Executed** — transparent logs of valid signals that were skipped, along with the exact reason such as daily quota reached, existing open trade, or offline connector.

::preview[positions-journal]

## 2. Building consistency in Journal

Use **Journal** to review your trading behavior through three lenses: a monthly **P&L Calendar**, a detailed **Trade Table** with setup tags and notes, and **Analytics** that highlight what works best for you.

## 3. Asking ILA AI

Open **ILA AI** whenever you want a quick explanation of strategy concepts, a summary of recent trades, or structured reflection prompts based on your journal.`,
  },
  {
    slug: 'limit-ila-ai',
    category: 'dashboard',
    title: 'ILA AI Usage Limits',
    icon: MessageSquareText,
    readMinutes: 3,
    summary: 'How the rolling 24-hour per-user cycle works, limits by plan tier, automatic refunds on server errors, and tips to get more from each question.',
    menuPath: 'Analysis → ILA AI',
    appRoute: '/asisten',
    appActionLabel: 'Open ILA AI',
    highlights: [
      'Your 24-hour cycle starts on your first message instead of a fixed midnight reset',
      'Allowance scales with your active plan to keep response speed consistent',
      'Messages that fail due to temporary server errors are automatically refunded',
    ],
    keywords: [
      'ila ai limit',
      'ai quota',
      'rolling 24 hours',
      'usage limit',
      'reset time',
      'assistant limit',
      'chart screenshot',
      'basic',
      'pro',
      'pioneer',
    ],
    contentMd: `## 1. Why ILA AI has usage limits

Each message sent to **ILA AI** runs live market and account checks behind the scenes — fetching market candles, reviewing your positions and journal, applying **New ILA 2.0** rules, and analyzing attached chart screenshots.

Usage limits ensure fair capacity across all active traders and keep response times dependable during busy market sessions.

## 2. How the rolling 24-hour cycle works

ILA AI uses a **per-user rolling 24-hour window**:

- The countdown begins at the exact time you send your **first message** in a cycle.
- Example: if your first message is sent at **21:00 WIB**, your allowance remains active until **21:00 WIB the following day**.
- Once 24 hours have passed, your full allowance opens again automatically on your next message.
- While allowance remains available, the chat workspace stays distraction-free. A notice appears only when your cycle limit is reached, together with the exact reopening time in WIB.

> [!catatan] Automatic refund on errors
> If a temporary upstream or server error prevents ILA AI from completing a reply, your message allowance is **automatically refunded**. If it was the first message of a cycle, the 24-hour timer does not start either.

## 3. Allowance by subscription tier

| Plan | ILA AI allowance per rolling 24h |
|---|---|
| **Free** | Not included (available from Basic upward) |
| **Basic** | 15 messages |
| **Pro / Plus / Ultimate** | 35 messages |
| **Pioneer** | 100 messages |

Each user has an isolated conversation session and memory, and market lookups remain scoped to the pairs active on your Watchlist.

## 4. Getting the most from every message

- **Include clear context upfront.** Mention the pair, timeframe, or setup you want checked so ILA AI can give a complete answer in one turn.
- **Attach chart screenshots directly.** Paste (*Ctrl+V*) or upload up to **2 chart images** (PNG, JPEG, or WebP, max 5 MB each) in a single message.
- **Ask for full recaps in one go.** Daily, weekly, or monthly signal recaps can be summarized in a single prompt.
- **Use *Start new topic*** in the top-right corner when switching subjects to keep conversation context lean and focused.`,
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
    summary: 'Fast answers for skipped signals, offline connectors, Telegram alerts, and differences between Radar and Positions.',
    menuPath: 'Account → Report Bug',
    appRoute: '/laporkan-bug',
    appActionLabel: 'Report an Issue',
    highlights: [
      'Why Radar & Signals can show a different status from Positions',
      'Top reasons a valid signal is skipped and how to fix each one',
      'Restoring an offline MT5 connector or Telegram alerts',
    ],
    keywords: ['issue', 'error', 'problem', 'troubleshoot', 'skipped', 'offline', 'connector', 'telegram', 'running', 'sl', 'break even', 'bug'],
    contentMd: `## 1. Status on Radar & Signals differs from Positions

This is normal because each page serves a different purpose. **Radar & Signals** tracks the published signal plan from start to finish, while **Positions & Execution** reflects real activity on your broker account.

Whenever you use Auto Break Even, Trailing SL, or close a trade manually on your broker, **Positions & Execution** updates to match your actual broker result, while **Radar & Signals** keeps the full signal record intact.

## 2. A signal arrived but did not execute

Check **Positions & Execution → Not Executed** to see the exact reason logged:

::preview[skipped-log]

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
> Submit a report from **Report Bug** in your dashboard or email support@ilatrading.com with your account email, pair name, and approximate timestamp.`,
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

::preview[security-2fa]

## 3. Automatic session expiry

Dashboard sessions sign out automatically after extended inactivity to keep your account protected.

## 4. If you suspect unauthorized access

1. Change your password immediately in **Settings → Security**.
2. Revoke all active sessions in **Devices & Sessions**.
3. Pause or disconnect broker accounts in **Broker Accounts** if needed.
4. Email support@ilatrading.com with the approximate time of the incident.`,
  },
  {
    slug: 'kamus-istilah',
    category: 'mulai',
    title: 'Trading & ILA Glossary',
    icon: BookA,
    readMinutes: 3,
    summary: 'Quick plain-language definitions of core terms used across the dashboard: EA, ILAConnector, ILA 2.0/3.0, Watch vs Execute, and Risk Basis.',
    highlights: [
      'Connector terms: EA, ILAConnector, Windows VPS, and BYO Open API',
      'Strategy terms: ILA 2.0 vs ILA 3.0, Time Cycle, Sweep, and CISD',
      'Account terms: Watch vs Execute and Dynamic vs Initial Equity Risk Basis',
    ],
    keywords: ['glossary', 'terms', 'definitions', 'ea', 'expert advisor', 'ilaconnector', 'rekaviaconnector', 'ila 2.0', 'ila 3.0', 'watch', 'execute', 'risk basis', 'dynamic', 'initial equity', 'cisd', 'sweep', 'time cycle', 'break even', 'beginner'],
    contentMd: `## 1. Connector and Execution Terms

| Term | Plain Definition |
| --- | --- |
| **EA / Expert Advisor** | A small script installed inside MetaTrader 5 that receives signals and places orders automatically. |
| **ILAConnector** | Official Imaginary Liquidity connector, formerly named **RekaviaConnector**, shipped as the Windows Desktop app and MT5 EA file. |
| **Windows VPS** | An always-on cloud Windows computer you rent so MetaTrader 5 keeps running while your personal PC is turned off. |
| **BYO Open API** | Connecting cTrader using your own cTrader Open API Client ID and Client Secret so your App ID stays separate from other users. |
| **One-Way Mode** | Futures position mode on Binance, Bybit, or OKX allowing one direction per pair instead of Hedge Mode. Required for crypto execution. |

## 2. ILA Methodology and Radar Terms

| Term | Plain Definition |
| --- | --- |
| **ILA 2.0** | Core strategy that tracks higher-timeframe liquidity sweeps and confirms direction with a lower-timeframe closed-candle **CISD**. |
| **ILA 3.0** | Next-generation strategy using nested multi-timeframe structure and measured expansion targets. |
| **Time Cycle** | The timeframe window monitored across Monthly, Weekly, Daily, 4H, or lower intervals, determining setup frequency and target distance. |
| **Sweep** | A liquidity sweep where price trades briefly beyond a prior high or low before reversing. |
| **CISD** | *Change in State of Delivery*, the confirming candle close that validates directional shift before an entry signal publishes. |

## 3. Broker Account Settings Terms

| Term | Plain Definition |
| --- | --- |
| **Watch vs Execute** | **Watch** tracks setups and sends alerts without placing orders. **Execute** allows manual or automated orders on your Broker Account. |
| **Dynamic Risk Basis** | Calculates risk percentage from live broker equity. Lot size grows with gains and shrinks during drawdowns. |
| **Initial Equity Risk Basis** | Anchors risk percentage to a fixed starting balance you set. Ideal for prop firm evaluations. |
| **Auto Break Even** | Automatically moves Stop Loss to entry price once unrealized profit reaches your configured R multiple. |`,
  },
  {
    slug: 'vps-windows',
    category: 'dashboard',
    title: 'Windows VPS Guide',
    icon: Server,
    readMinutes: 4,
    summary: 'Minimum Windows VPS specs for 24/7 MetaTrader 5 execution, plus official setup steps on AWS Lightsail or EC2.',
    highlights: [
      'When you need a Windows VPS vs direct cloud broker connections',
      'Minimum CPU and RAM specs for running 1–5 MetaTrader 5 terminals',
      'Official AWS Windows VPS setup steps and Billing Alert reminder',
    ],
    keywords: ['vps', 'windows', 'aws', 'ec2', 'lightsail', 'rdp', 'remote desktop', 'mt5', 'metatrader', 'mac', 'mobile', '24/7', 'server'],
    contentMd: `## 1. When do you need a Windows VPS?

You need a **Windows VPS** only when trading on **MetaTrader 5** without keeping a personal Windows PC powered on during market hours. If you use a **Mac** or **mobile phone**, a Windows VPS is also the simplest way to run MT5.

If you connect **cTrader**, **Match-Trader**, **Binance**, **Bybit**, or **OKX Futures**, you do **not** need a VPS because those connections run directly in the cloud.

## 2. Minimum Windows VPS specifications

| MT5 Terminals | Operating System | Minimum CPU & RAM | Storage |
| --- | --- | --- | --- |
| **1–2 MT5 terminals** | Windows Server 2022 or 2019 64-bit | 2 vCPU, 2–4 GB RAM | 40 GB SSD |
| **3–5 MT5 terminals** | Windows Server 2022 or 2019 64-bit | 2–4 vCPU, 4–8 GB RAM | 60 GB SSD |

> [!perhatian] Minimum operating system
> **Windows 10/11 (64-bit)** or **Windows Server 2016, 2019, and 2022 (64-bit)**. **Windows 7, Windows 8, and Windows Server 2012 or older are not supported** by ILA Desktop or recent MetaTrader 5 builds.
>
> **Lightweight alternative (Ubuntu VPS):** If you use a **64-bit (` + '`amd64`' + `) Ubuntu/Debian VPS** with at least **1 GB RAM** and **5 GB free disk**, you can connect MT5 directly via the **VPS Ubuntu (Docker)** option in the Add MT5 Account wizard using a single command.

Pick a server region close to your broker's trade server, such as **London**, **Frankfurt**, **New York**, or **Singapore**, to keep execution latency low.

## 3. Official steps to launch a Windows VPS on AWS

Amazon Web Services offers Windows VPS instances via **AWS Lightsail** for a simpler setup, or **AWS EC2**. You may also use any other Windows VPS provider you prefer.

1. Create an account at [aws.amazon.com](https://aws.amazon.com) with a valid payment card.
2. Open **AWS Lightsail** or **AWS EC2** and select the region closest to your broker.
3. Click **Create Instance**, choose **Microsoft Windows**, and select **Windows Server 2022**.
4. Pick a plan with at least **2 GB RAM**, or **4 GB RAM** for more than 2 MT5 terminals, and launch the instance.
5. Once status shows **Running**, copy the **Public IP** and Administrator password, then connect via **Remote Desktop Connection** on Windows or **Windows App** on Mac, Android, or iOS.
6. Inside the VPS, install your broker's **MetaTrader 5** terminal, then download **ILA Platform Windows Desktop** for 1-click MT5 installation.

> [!perhatian] Enable AWS Billing Alerts and review pricing
> AWS trial offers, free-tier eligibility, and pricing are governed solely by Amazon Web Services. Set up **AWS Budgets / Billing Alerts** immediately after creating your account to avoid unexpected charges.

## 4. Keeping MT5 active on your VPS

- Do not click **Sign Out** or **Shut Down** inside the VPS. Simply close the Remote Desktop window so MT5 keeps running in the background.
- Verify that the **Algo Trading** toolbar button remains green whenever you reconnect.`,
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
    .replace(/^::preview\[[^\]]+\]\s*$/gim, '')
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
