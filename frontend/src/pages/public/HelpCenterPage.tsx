import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import {
  ArrowUpRight,
  BookOpen,
  Clock,
  CreditCard,
  Layers,
  Search,
  ShieldCheck,
} from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { type PublicLang, usePublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { cn } from '@/lib/utils'
import HelpTimezonePage from './HelpTimezonePage'
import { MarkdownView } from './legal/MarkdownView'
import { outlineFromBlocks, parseMarkdown } from './legal/markdown-parse'
import { useScrollSpy } from './legal/use-scroll-spy'

/**
 * Topik panduan tetap ditulis di kode karena menyentuh alur yang dijaga ketat
 * dan jarang berubah, sedangkan FAQ diambil dari server agar dapat diubah tanpa
 * deploy (plans/25 §1).
 */
type TopicItem = {
  slug: string
  title: string
  icon: typeof BookOpen
  summary: string
  keywords: string[]
  steps: Array<{ title: string; body: string }>
}

const TOPICS_ID: TopicItem[] = [
  {
    slug: 'memulai',
    title: 'Memulai',
    icon: BookOpen,
    summary: 'Langkah cepat dari aktivasi akun hingga menerima dan mengeksekusi sinyal pertama.',
    keywords: ['daftar', 'registrasi', 'mulai', 'aktivasi', 'undangan', 'onboarding'],
    steps: [
      {
        title: 'Aktifkan akun Anda',
        body: 'Daftar menggunakan alamat email aktif atau melalui tautan undangan resmi. Persetujuan dokumen dasar dicatat otomatis beserta nomor versinya.',
      },
      {
        title: 'Atur profil risiko & pair pantauan',
        body: 'Tentukan persentase risiko per transaksi, batas transaksi harian, batas kerugian harian, serta daftar pair dan Time Cycle yang ingin dipantau.',
      },
      {
        title: 'Hubungkan akun broker',
        body: 'Pasang Konektor Lokal kami (MT5 EA, Desktop Windows, atau Android) atau gunakan koneksi API broker yang didukung. Sebelum akun live terhubung, Anda akan diminta menyetujui Disclaimer Risiko Trading.',
      },
      {
        title: 'Aktifkan notifikasi Telegram',
        body: 'Tautkan Telegram dari pengaturan akun agar notifikasi sinyal dan tombol persetujuan manual langsung masuk ke perangkat Anda secara real-time.',
      },
      {
        title: 'Pantau radar & evaluasi jurnal',
        body: 'Gunakan halaman Sinyal untuk memantau progres struktur pasar dan halaman Jurnal Eksekusi untuk meninjau hasil posisi serta sinyal yang tidak tereksekusi.',
      },
    ],
  },
  {
    slug: 'strategi',
    title: 'Strategi & sinyal',
    icon: Layers,
    summary: 'Cara kerja ILA 2.0 dan ILA 3.0, syarat konfirmasi CISD, serta penyaringan sinyal.',
    keywords: ['ila', 'sinyal', 'strategi', 'setup', 'entry', 'cisd', 'sweep', 'no signal'],
    steps: [
      {
        title: 'Dua generasi metodologi ILA',
        body: 'ILA 2.0 memetakan Time Cycle dengan konfirmasi liquidity sweep di HTF dan validasi CISD closed candle di LTF. ILA 3.0 mengembangkan kerangka tersebut ke Nested Multi-Timeframe dan Quarterly Theory dengan target ekspansi Standard Deviation.',
      },
      {
        title: 'Kapan sinyal entry diterbitkan',
        body: 'Sinyal hanya terbit ketika seluruh syarat struktur terpenuhi setelah candle konfirmasi ditutup, lengkap dengan harga Entry, Stop Loss (SL), Take Profit (TP), dan rasio Risk-to-Reward (RR). Hari tanpa setup valid adalah hal yang normal.',
      },
      {
        title: 'Mengapa sinyal tertentu tidak tereksekusi',
        body: 'Sinyal akan dilewati jika kuota transaksi harian habis, batas kerugian harian tercapai, pair dan cycle yang sama masih memiliki posisi terbuka, sesi pasar di luar jadwal aktif, atau konektor lokal sedang offline. Setiap alasan tercatat jelas di Jurnal Eksekusi.',
      },
      {
        title: 'Peran dua zona waktu (New York & WIB)',
        body: 'Pembacaan sesi pasar dan Time Cycle mengacu pada jam New York, sedangkan reset kuota transaksi dan batas risiko harian mengikuti tanggal WIB. Rincian lengkap tersedia di topik Sesi pasar & zona waktu.',
      },
    ],
  },
  {
    slug: 'akun-broker',
    title: 'Akun broker & konektor',
    icon: ShieldCheck,
    summary: 'Cara menghubungkan MetaTrader 5 lewat Konektor Lokal maupun API broker.',
    keywords: ['broker', 'connect', 'token', 'kredensial', 'mt5', 'ea', 'desktop', 'android', 'aman'],
    steps: [
      {
        title: 'Pilih jalur koneksi yang sesuai',
        body: 'Untuk akun MetaTrader 5, Anda dapat menggunakan Konektor Lokal kami yang tersedia untuk MT5 EA, aplikasi Desktop Windows (dengan sinkronisasi EA otomatis), dan Android. Untuk broker berbasis API, cukup masukkan kredensial API pada halaman Akun.',
      },
      {
        title: 'Pasang dan tautkan akun dari dashboard',
        body: 'Ikuti panduan pemasangan di halaman Akun Broker pada dashboard. Begitu konektor aktif, status koneksi dan ekuitas akun langsung tersinkronisasi secara real-time.',
      },
      {
        title: 'Atur proteksi posisi otomatis',
        body: 'Aktifkan Auto Break Even dan Trailing SL per akun. Progres RR dihitung berdasarkan struktur sinyal CISD, sementara penguncian Break Even selalu memakai harga fill aktual di broker Anda.',
      },
      {
        title: 'Keamanan kredensial & kendali putus koneksi',
        body: 'Kredensial disimpan terenkripsi dan tidak pernah ditampilkan kembali setelah tersimpan. Anda dapat menjeda eksekusi atau memutus koneksi akun kapan saja langsung dari dashboard.',
      },
    ],
  },
  {
    slug: 'tagihan',
    title: 'Tagihan & langganan',
    icon: CreditCard,
    summary: 'Siklus tagihan bulanan, perpindahan paket, voucher promo, dan kebijakan refund.',
    keywords: ['harga', 'bayar', 'invoice', 'refund', 'kupon', 'voucher', 'langganan'],
    steps: [
      {
        title: 'Siklus bulanan & invoice',
        body: 'Langganan berbayar berlaku per periode bulanan sesuai paket aktif. Rincian invoice dan status pembayaran tersedia di halaman Langganan pada dashboard.',
      },
      {
        title: 'Upgrade & penghentian perpanjangan',
        body: 'Anda dapat menaikkan paket kapan saja sesuai kebutuhan jumlah akun broker, atau menghentikan perpanjangan agar akses aktif tetap berjalan sampai akhir periode yang sudah dibayar.',
      },
      {
        title: 'Voucher promo & kredit',
        body: 'Voucher promo atau kredit akun akan langsung memotong nominal tagihan saat checkout. Total akhir yang harus dibayar selalu tampil jelas sebelum Anda mengonfirmasi pembayaran.',
      },
      {
        title: 'Ketentuan pengembalian dana',
        body: 'Pengembalian dana hanya berlaku untuk kendala teknis dari sisi platform (misalnya akun broker tidak dapat dihubungkan akibat error sistem kami) sebelum layanan digunakan, dan tidak mencakup hasil trading. Baca rinciannya di Kebijakan Pengembalian Dana.',
      },
    ],
  },
  {
    slug: 'keamanan',
    title: 'Keamanan akun',
    icon: ShieldCheck,
    summary: 'Autentikasi dua faktor (2FA), pengelolaan sesi perangkat, dan langkah darurat.',
    keywords: ['2fa', 'keamanan', 'sesi', 'password', 'logout', 'hack'],
    steps: [
      {
        title: 'Aktifkan autentikasi dua faktor (2FA)',
        body: 'Gunakan aplikasi authenticator di ponsel Anda dan simpan kode cadangan di tempat aman. Kode cadangan hanya ditampilkan satu kali saat aktivasi.',
      },
      {
        title: 'Pantau sesi perangkat aktif',
        body: 'Halaman Keamanan di dashboard menampilkan daftar perangkat yang sedang masuk. Anda dapat mencabut sesi yang tidak dikenali kapan saja.',
      },
      {
        title: 'Batas sesi otomatis',
        body: 'Sesi dashboard akan berakhir otomatis setelah tidak ada aktivitas dalam rentang waktu tertentu demi menjaga keamanan akun Anda.',
      },
      {
        title: 'Langkah cepat jika curiga akses tidak sah',
        body: 'Segera ganti kata sandi, akhiri seluruh sesi aktif, putus koneksi akun broker sementara bila perlu, lalu hubungi dukungan@rekavia.com dengan mencantumkan waktu kejadian.',
      },
    ],
  },
]

const TOPICS_EN: TopicItem[] = [
  {
    slug: 'memulai',
    title: 'Getting started',
    icon: BookOpen,
    summary: 'Quick steps from account activation to receiving and executing your first signal.',
    keywords: ['register', 'signup', 'start', 'activation', 'invite', 'onboarding', 'daftar'],
    steps: [
      {
        title: 'Activate your account',
        body: 'Register with an active email address or via an official invite link. Acceptance of baseline legal documents is recorded automatically along with their version numbers.',
      },
      {
        title: 'Configure your risk profile & watchlist',
        body: 'Set your risk percentage per trade, daily trade limit, daily loss limit, and the pairs and Time Cycles you want to monitor.',
      },
      {
        title: 'Connect a broker account',
        body: 'Install our Local Connector (MT5 EA, Windows Desktop, or Android) or connect via a supported broker API. Before connecting a live account, you will be asked to acknowledge the Trading Risk Disclaimer.',
      },
      {
        title: 'Enable Telegram alerts',
        body: 'Link Telegram from your account settings so signal notifications and manual approval buttons arrive on your device in real time.',
      },
      {
        title: 'Monitor the radar & review the journal',
        body: 'Use the Signals page to track live market structure progress and the Execution Journal to review filled positions as well as skipped signals.',
      },
    ],
  },
  {
    slug: 'strategi',
    title: 'Strategy & signals',
    icon: Layers,
    summary: 'How ILA 2.0 and ILA 3.0 work, CISD confirmation criteria, and signal filtering.',
    keywords: ['ila', 'signal', 'strategy', 'setup', 'entry', 'cisd', 'sweep', 'no signal'],
    steps: [
      {
        title: 'Two generations of the ILA methodology',
        body: 'ILA 2.0 maps Time Cycles with HTF liquidity sweep confirmation and LTF closed-candle CISD validation. ILA 3.0 extends that framework to Nested Multi-Timeframe and Quarterly Theory with Standard Deviation expansion targets.',
      },
      {
        title: 'When an entry signal is issued',
        body: 'A signal is only issued once every structural criterion is met after the confirmation candle closes, complete with Entry, Stop Loss (SL), Take Profit (TP), and Risk-to-Reward (RR) ratio. Days with no valid setup are normal.',
      },
      {
        title: 'Why certain signals are not executed',
        body: 'Signals are skipped if your daily trade quota is exhausted, your daily loss limit is hit, the same pair and cycle still has an open position, the market session is outside your active schedule, or your local connector is offline. Every skip reason is logged in the Execution Journal.',
      },
      {
        title: 'How two timezones work (New York & WIB)',
        body: 'Market sessions and Time Cycles follow New York time, while daily trade quotas and daily risk limits reset on WIB calendar dates. Full details are in the Market sessions & timezones guide.',
      },
    ],
  },
  {
    slug: 'akun-broker',
    title: 'Broker accounts & connectors',
    icon: ShieldCheck,
    summary: 'Connecting MetaTrader 5 via Local Connector or supported broker APIs.',
    keywords: ['broker', 'connect', 'token', 'credentials', 'mt5', 'ea', 'desktop', 'android', 'security'],
    steps: [
      {
        title: 'Choose the right connection path',
        body: 'For MetaTrader 5 accounts, use our Local Connector available for MT5 EA, the Windows Desktop app (with automatic EA sync), and Android. For API-based brokers, enter your API credentials directly on the Accounts page.',
      },
      {
        title: 'Install and link from the dashboard',
        body: 'Follow the setup guide on the Broker Accounts page in your dashboard. Once the connector is online, connection status and account equity sync in real time.',
      },
      {
        title: 'Configure automated position protection',
        body: 'Enable Auto Break Even and Trailing SL per account. RR progress is calculated from the CISD signal structure, while Break Even lock-in always uses your broker actual fill price.',
      },
      {
        title: 'Credential security & instant disconnect',
        body: 'Credentials are stored encrypted and are never displayed again after saving. You can pause execution or disconnect any broker account at any time from the dashboard.',
      },
    ],
  },
  {
    slug: 'tagihan',
    title: 'Billing & subscriptions',
    icon: CreditCard,
    summary: 'Monthly billing cycles, plan upgrades, promo vouchers, and our refund policy.',
    keywords: ['pricing', 'billing', 'invoice', 'refund', 'coupon', 'voucher', 'subscription'],
    steps: [
      {
        title: 'Monthly cycle & invoices',
        body: 'Paid subscriptions run on a monthly cycle according to your active plan. Invoice details and payment statuses are available on the Subscription page in your dashboard.',
      },
      {
        title: 'Upgrading & canceling renewal',
        body: 'You can upgrade your plan anytime as your broker account needs grow, or turn off renewal so your active access continues until the end of the paid period.',
      },
      {
        title: 'Promo vouchers & account credit',
        body: 'Promo vouchers or account credit are deducted directly at checkout. The final payable total is always shown clearly before you confirm payment.',
      },
      {
        title: 'Refund eligibility',
        body: 'Refunds apply strictly to platform-side technical errors (for example, inability to connect a broker account due to our system error) before the service is used, and do not cover trading outcomes. Read full terms in the Refund Policy.',
      },
    ],
  },
  {
    slug: 'keamanan',
    title: 'Account security',
    icon: ShieldCheck,
    summary: 'Two-factor authentication (2FA), active device sessions, and emergency steps.',
    keywords: ['2fa', 'security', 'session', 'password', 'logout', 'hack', 'compromised'],
    steps: [
      {
        title: 'Enable two-factor authentication (2FA)',
        body: 'Use an authenticator app on your phone and store your backup codes safely. Backup codes are displayed only once during activation.',
      },
      {
        title: 'Review active device sessions',
        body: 'The Security page in your dashboard lists every signed-in device. You can revoke any unfamiliar session immediately.',
      },
      {
        title: 'Automatic session timeout',
        body: 'Dashboard sessions automatically expire after a period of inactivity to protect your account.',
      },
      {
        title: 'If you suspect unauthorized access',
        body: 'Change your password immediately, revoke all active sessions, temporarily disconnect your broker accounts if needed, then email dukungan@rekavia.com with the incident timestamp.',
      },
    ],
  },
]

const TOPIC_TITLES_ID: Record<string, string> = {
  memulai: 'Memulai',
  strategi: 'Strategi & sinyal',
  'akun-broker': 'Akun broker & konektor',
  tagihan: 'Tagihan & langganan',
  keamanan: 'Keamanan akun',
  'zona-waktu': 'Sesi pasar & zona waktu',
}

const TOPIC_TITLES_EN: Record<string, string> = {
  memulai: 'Getting started',
  strategi: 'Strategy & signals',
  'akun-broker': 'Broker accounts & connectors',
  tagihan: 'Billing & subscriptions',
  keamanan: 'Account security',
  'zona-waktu': 'Market sessions & timezones',
}

function topicsForLang(lang: PublicLang): TopicItem[] {
  return lang === 'en' ? TOPICS_EN : TOPICS_ID
}

/**
 * HelpPage adalah pusat bantuan publik.
 *
 * Rute: `/bantuan` (hub), `/bantuan/:topik` (panduan), dan `/bantuan/zona-waktu`
 * yang punya halaman sendiri karena paling sering ditanyakan (plans/25 §2).
 */
export default function HelpCenterPage() {
  const { pathname } = useLocation()
  const [lang] = usePublicLang()
  const topic = pathname.split('/')[2]

  if (topic === 'zona-waktu') return <HelpTimezonePage />

  const guide = topicsForLang(lang).find((item) => item.slug === topic)
  if (guide) return <HelpTopicPage slug={guide.slug} lang={lang} />
  if (topic) return <HelpTopicPage slug={topic} lang={lang} />

  return <HelpHubPage lang={lang} />
}

/** HelpHubPage menampilkan topik panduan, pencarian, dan FAQ dari server. */
function HelpHubPage({ lang }: { lang: PublicLang }) {
  const [query, setQuery] = useState('')
  const isEN = lang === 'en'

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-10 pb-16 sm:px-6 sm:pt-14 sm:pb-20">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#71717a]">
              {isEN ? 'Help Center' : 'Pusat Bantuan'}
            </p>
            <h1 className="mt-4 text-balance text-[2rem] font-semibold leading-[1.08] tracking-tight sm:text-[2.75rem]">
              {isEN ? (
                <>
                  Need a guide?
                  <span className="block text-[#52525b]">Every step is right here.</span>
                </>
              ) : (
                <>
                  Butuh panduan?
                  <span className="block text-[#52525b]">Semua langkahnya ada di sini.</span>
                </>
              )}
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-[#52525b]">
              {isEN
                ? 'Browse step-by-step guides from account activation and MT5 connector setup to risk rules and market timezones. Still stuck? Our support team is ready to help.'
                : 'Cari panduan mulai dari aktivasi akun, pasang konektor MT5, atur risiko, sampai cara baca zona waktu. Masih bingung? Tim dukungan kami siap bantu.'}
            </p>
          </div>

          <div className="lg:col-span-5">
            <label htmlFor="cari-bantuan" className="sr-only">
              {isEN ? 'Search help topics' : 'Cari topik bantuan'}
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717a]"
                aria-hidden="true"
              />
              <input
                id="cari-bantuan"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={
                  isEN
                    ? 'Search topics, e.g. MT5, CISD, or timezone'
                    : 'Cari topik, misalnya MT5, CISD, atau zona waktu'
                }
                className="w-full rounded-xl border border-zinc-300 bg-white py-3 pl-10 pr-4 text-[14px] text-[#09090b] outline-none transition-colors placeholder:text-[#71717a] focus:border-[#09090b]"
              />
            </div>
          </div>
        </div>

        <TopicGrid query={query} lang={lang} />

        <FaqSection query={query} lang={lang} />

        {/* Kontak: tanpa formulir, sesuai keputusan produk. */}
        <div className="mt-14 rounded-2xl border border-zinc-200 bg-white p-6 sm:p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <h2 className="text-[17px] font-semibold tracking-tight">
                {isEN ? "Didn't find your answer?" : 'Belum menemukan jawaban?'}
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-[#52525b]">
                {isEN
                  ? 'Email our support team directly. Include your account email and incident details so we can investigate faster.'
                  : 'Hubungi tim dukungan via email. Sertakan alamat email akun Anda dan detail kejadian agar penelusuran lebih cepat.'}
              </p>
            </div>
            <a
              href="mailto:dukungan@rekavia.com"
              className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[#09090b] px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-zinc-800"
            >
              dukungan@rekavia.com
            </a>
          </div>
        </div>
      </div>
    </div>
  )
}

/** TopicGrid menyaring topik berdasarkan kata kunci pencarian. */
function TopicGrid({ query, lang }: { query: string; lang: PublicLang }) {
  const isEN = lang === 'en'
  const topics = topicsForLang(lang)
  const needle = query.trim().toLowerCase()

  const filtered = topics.filter((topic) => {
    if (needle === '') return true
    return (
      topic.title.toLowerCase().includes(needle) ||
      topic.summary.toLowerCase().includes(needle) ||
      topic.keywords.some((word) => word.includes(needle))
    )
  })

  // Zona waktu punya halaman tersendiri; ikut dicari sebagai topik biasa.
  const showTimezone =
    needle === '' ||
    ['jam', 'waktu', 'time', 'timezone', 'ny', 'wib', 'zona', 'sesi', 'session', 'market'].some(
      (word) => word.includes(needle),
    )

  const totalTopics = filtered.length + (showTimezone ? 1 : 0)

  return (
    <section aria-labelledby="topik-bantuan" className="mt-14">
      <div className="flex items-end justify-between border-t border-zinc-300/70 pt-6">
        <h2 id="topik-bantuan" className="text-[13px] font-semibold uppercase tracking-[0.16em]">
          {isEN ? 'Guide topics' : 'Topik panduan'}
        </h2>
        <p className="text-[12px] text-[#71717a] tabular">
          {isEN ? `${totalTopics} ${totalTopics === 1 ? 'topic' : 'topics'}` : `${totalTopics} topik`}
        </p>
      </div>

      {filtered.length === 0 && !showTimezone ? (
        <p className="mt-6 rounded-xl border border-zinc-200 bg-white p-5 text-[13px] text-[#52525b]">
          {isEN
            ? 'No topics matched that keyword. Try another term, or email our support team directly.'
            : 'Tidak ada topik yang cocok dengan kata kunci itu. Coba kata lain, atau tanyakan langsung ke dukungan.'}
        </p>
      ) : (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {showTimezone && (
            <Link
              to="/bantuan/zona-waktu"
              className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-400"
            >
              <div>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f4f4f5] text-[#3f3f46]">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                </span>
                <h3 className="mt-3 text-[14px] font-semibold tracking-tight">
                  {isEN ? 'Market sessions & timezones' : 'Sesi pasar & zona waktu'}
                </h3>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#52525b]">
                  {isEN
                    ? 'Why the platform displays both New York time and WIB side by side.'
                    : 'Mengapa platform menampilkan jam New York dan WIB sekaligus.'}
                </p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1 text-[12px] font-medium text-[#3f3f46]">
                {isEN ? 'Read' : 'Baca'}
                <ArrowUpRight
                  className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </span>
            </Link>
          )}

          {filtered.map((topic) => {
            const Icon = topic.icon
            return (
              <Link
                key={topic.slug}
                to={`/bantuan/${topic.slug}`}
                className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-400"
              >
                <div>
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f4f4f5] text-[#3f3f46]">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="mt-3 text-[14px] font-semibold tracking-tight">{topic.title}</h3>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#52525b]">
                    {topic.summary}
                  </p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-[12px] font-medium text-[#3f3f46]">
                  {isEN ? 'Read' : 'Baca'}
                  <ArrowUpRight
                    className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
              </Link>
            )
          })}
        </div>
      )}
    </section>
  )
}

/** FaqSection menampilkan tanya-jawab dari server, dikelompokkan per kategori. */
function FaqSection({ query, lang }: { query: string; lang: PublicLang }) {
  const isEN = lang === 'en'
  const { data, isLoading } = useQuery({
    queryKey: ['public', 'faq', lang],
    queryFn: () => publicContentApi.faq(lang),
  })

  const needle = query.trim().toLowerCase()

  const filtered = (data ?? []).filter((item) => {
    if (needle === '') return true
    return (
      item.question.toLowerCase().includes(needle) ||
      item.answer_md.toLowerCase().includes(needle) ||
      item.category.toLowerCase().includes(needle)
    )
  })

  const grouped = useMemo(() => {
    const map = new Map<string, typeof filtered>()
    for (const item of filtered) {
      const list = map.get(item.category) ?? []
      list.push(item)
      map.set(item.category, list)
    }
    return [...map.entries()]
  }, [filtered])

  return (
    <section aria-labelledby="faq-bantuan" className="mt-14">
      <div className="flex items-end justify-between border-t border-zinc-300/70 pt-6">
        <h2 id="faq-bantuan" className="text-[13px] font-semibold uppercase tracking-[0.16em]">
          {isEN ? 'Frequently asked questions' : 'Pertanyaan umum'}
        </h2>
      </div>

      {isLoading && (
        <div className="mt-5 space-y-3">
          {[0, 1, 2, 3].map((index) => (
            <div
              key={index}
              className="flex items-center justify-between rounded-xl border border-zinc-200 bg-white px-5 py-4"
            >
              <div className="w-3/4 space-y-2">
                <Skeleton className="h-4 w-2/3 bg-zinc-200" />
                <Skeleton className="h-3 w-1/3 bg-zinc-200" />
              </div>
              <Skeleton className="h-4 w-4 rounded-full bg-zinc-200" />
            </div>
          ))}
        </div>
      )}

      {!isLoading && grouped.length === 0 && (
        <p className="mt-5 rounded-xl border border-zinc-200 bg-white p-5 text-[13px] text-[#52525b]">
          {needle === ''
            ? isEN
              ? 'No FAQs published yet. Please contact support with your questions.'
              : 'Belum ada pertanyaan umum yang terbit. Silakan hubungi dukungan untuk pertanyaan Anda.'
            : isEN
              ? 'No FAQs matched that keyword.'
              : 'Tidak ada pertanyaan umum yang cocok dengan kata kunci itu.'}
        </p>
      )}

      <div className="mt-5 space-y-8">
        {grouped.map(([category, items]) => (
          <div key={category}>
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#71717a]">
              {category}
            </h3>
            <div className="mt-3 divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white">
              {items.map((item) => (
                <details key={item.id} className="group px-5 py-4">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-4">
                    <span className="text-[14px] font-medium leading-snug text-[#09090b]">
                      {item.question}
                    </span>
                    <span
                      aria-hidden="true"
                      className="mt-0.5 shrink-0 text-[16px] leading-none text-[#71717a] transition-transform group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <div className="mt-3 pr-6">
                    <MarkdownView source={item.answer_md} lang={lang} className="text-[13.5px]" />
                  </div>
                </details>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

/**
 * HelpTopicPage menampilkan satu panduan dengan daftar isi yang menempel.
 *
 * Panduan menyimpan isinya di kode sebagai langkah bernomor, lalu dirender ke
 * markdown agar memakai perender yang sama dengan dokumen legal.
 */
function HelpTopicPage({ slug, lang }: { slug: string; lang: PublicLang }) {
  const isEN = lang === 'en'
  const topics = topicsForLang(lang)
  const topic = topics.find((item) => item.slug === slug)
  const title = (isEN ? TOPIC_TITLES_EN : TOPIC_TITLES_ID)[slug]

  const source = useMemo(() => {
    if (!topic) return ''
    return topic.steps
      .map((step, index) => `## ${index + 1}. ${step.title}\n\n${step.body}`)
      .join('\n\n')
  }, [topic])

  const blocks = useMemo(() => parseMarkdown(source), [source])
  const outline = useMemo(() => outlineFromBlocks(blocks), [blocks])
  const activeId = useScrollSpy(
    outline.map((item) => item.id),
    outline.length > 0,
  )

  if (!topic) return <HelpUnknownTopic title={title} lang={lang} />

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-10 pb-20 sm:px-6 sm:pt-14 sm:pb-24">
        <nav aria-label={isEN ? 'Breadcrumb' : 'Jejak navigasi'} className="text-[12px] text-[#71717a]">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li>
              <Link to="/" className="transition-colors hover:text-[#09090b]">
                {isEN ? 'Home' : 'Beranda'}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li>
              <Link to="/bantuan" className="transition-colors hover:text-[#09090b]">
                {isEN ? 'Help Center' : 'Pusat Bantuan'}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li className="text-[#3f3f46]">{topic.title}</li>
          </ol>
        </nav>

        <div className="mt-8 grid gap-10 lg:grid-cols-12 lg:gap-12">
          <aside className="hidden lg:col-span-3 lg:block">
            <div className="sticky top-24 space-y-8">
              {outline.length > 0 && (
                <nav aria-label={isEN ? 'Guide table of contents' : 'Daftar isi panduan'}>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#71717a]">
                    {isEN ? 'Contents' : 'Daftar isi'}
                  </p>
                  <ul className="mt-4 space-y-0.5 border-l border-zinc-300/80">
                    {outline.map((item) => (
                      <li key={item.id}>
                        <a
                          href={`#${item.id}`}
                          aria-current={item.id === activeId ? 'true' : undefined}
                          className={cn(
                            '-ml-px block border-l-2 py-1.5 pl-3.5 text-[13px] leading-snug transition-colors',
                            item.id === activeId
                              ? 'border-[#09090b] font-medium text-[#09090b]'
                              : 'border-transparent text-[#71717a] hover:border-zinc-400 hover:text-[#3f3f46]',
                          )}
                        >
                          {item.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}

              <nav aria-label={isEN ? 'Other help topics' : 'Topik bantuan lain'}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#71717a]">
                  {isEN ? 'Other guides' : 'Panduan lain'}
                </p>
                <ul className="mt-4 space-y-1">
                  <li>
                    <Link
                      to="/bantuan/zona-waktu"
                      className="block rounded-md px-2 py-1.5 text-[13px] text-[#71717a] transition-colors hover:bg-white hover:text-[#09090b]"
                    >
                      {isEN ? 'Market sessions & timezones' : 'Sesi pasar & zona waktu'}
                    </Link>
                  </li>
                  {topics.map((item) => (
                    <li key={item.slug}>
                      <Link
                        to={`/bantuan/${item.slug}`}
                        aria-current={item.slug === slug ? 'page' : undefined}
                        className={cn(
                          'block rounded-md px-2 py-1.5 text-[13px] transition-colors',
                          item.slug === slug
                            ? 'bg-white font-medium text-[#09090b]'
                            : 'text-[#71717a] hover:bg-white hover:text-[#09090b]',
                        )}
                      >
                        {item.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          </aside>

          <div className="lg:col-span-9">
            <div className="rounded-2xl border border-zinc-200 bg-white px-5 py-8 sm:px-10 sm:py-10">
              <header className="border-b border-zinc-200 pb-6">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#71717a]">
                  {isEN ? 'Help Center' : 'Pusat Bantuan'}
                </p>
                <h1 className="mt-2 text-balance text-[26px] font-semibold leading-tight tracking-tight sm:text-[32px]">
                  {topic.title}
                </h1>
                <p className="mt-3 max-w-2xl text-[13.5px] leading-relaxed text-[#52525b]">
                  {topic.summary}
                </p>
              </header>

              {/* Daftar isi ringkas untuk layar kecil. */}
              {outline.length > 0 && (
                <details className="mt-6 rounded-xl border border-zinc-200 bg-[#fafafa] px-4 py-3 lg:hidden">
                  <summary className="cursor-pointer text-[13px] font-semibold text-[#09090b]">
                    {isEN ? 'Steps in this guide' : 'Langkah dalam panduan ini'}
                  </summary>
                  <ol className="mt-3 space-y-1.5 text-[13px] text-[#52525b]">
                    {outline.map((item) => (
                      <li key={item.id}>
                        <a href={`#${item.id}`} className="hover:text-[#09090b]">
                          {item.label}
                        </a>
                      </li>
                    ))}
                  </ol>
                </details>
              )}

              <MarkdownView source={source} lang={lang} className="mt-8" />

              <div className="mt-10 flex flex-col gap-3 border-t border-zinc-200 pt-6 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[13px] text-[#52525b]">
                  {isEN
                    ? 'Still have questions about this guide?'
                    : 'Masih ada yang belum jelas dari panduan ini?'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to="/bantuan"
                    className="inline-flex items-center justify-center rounded-lg border border-zinc-300 px-3.5 py-2 text-[12px] font-medium text-[#09090b] transition-colors hover:bg-zinc-100"
                  >
                    {isEN ? 'All topics' : 'Semua topik'}
                  </Link>
                  <a
                    href="mailto:dukungan@rekavia.com"
                    className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-3.5 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-zinc-800"
                  >
                    {isEN ? 'Contact support' : 'Hubungi dukungan'}
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** HelpUnknownTopic adalah halaman ramah untuk topik yang tidak dikenal. */
function HelpUnknownTopic({ title, lang }: { title?: string; lang: PublicLang }) {
  const isEN = lang === 'en'
  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      <div className="mx-auto w-full max-w-3xl px-4 py-20 text-center sm:px-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#71717a]">
          {isEN ? 'Help Center' : 'Pusat Bantuan'}
        </p>
        <h1 className="mt-3 text-balance text-[26px] font-semibold tracking-tight">
          {title
            ? isEN
              ? `${title} is not available yet`
              : `${title} belum tersedia`
            : isEN
              ? 'Topic not found'
              : 'Topik tidak ditemukan'}
        </h1>
        <p className="mx-auto mt-3 max-w-md text-[14px] leading-relaxed text-[#52525b]">
          {isEN
            ? 'This page may have been moved. Return to the Help Center to browse available guides, or reach out to support directly.'
            : 'Halaman ini mungkin sudah dipindahkan. Kembali ke pusat bantuan untuk melihat topik yang tersedia, atau hubungi dukungan bila Anda memerlukan bantuan langsung.'}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            to="/bantuan"
            className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-zinc-800"
          >
            {isEN ? 'Help Center' : 'Pusat bantuan'}
          </Link>
          <a
            href="mailto:dukungan@rekavia.com"
            className="inline-flex items-center justify-center rounded-lg border border-zinc-300 px-4 py-2.5 text-[13px] font-medium text-[#09090b] transition-colors hover:bg-zinc-100"
          >
            dukungan@rekavia.com
          </a>
        </div>
      </div>
    </div>
  )
}
