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
const TOPICS = [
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

const TOPIC_TITLES: Record<string, string> = {
  memulai: 'Memulai',
  strategi: 'Strategi & sinyal',
  'akun-broker': 'Akun broker & konektor',
  tagihan: 'Tagihan & langganan',
  keamanan: 'Keamanan akun',
  'zona-waktu': 'Sesi pasar & zona waktu',
}

/**
 * HelpPage adalah pusat bantuan publik.
 *
 * Rute: `/bantuan` (hub), `/bantuan/:topik` (panduan), dan `/bantuan/zona-waktu`
 * yang punya halaman sendiri karena paling sering ditanyakan (plans/25 §2).
 */
export default function HelpCenterPage() {
  const { pathname } = useLocation()
  const topic = pathname.split('/')[2]

  if (topic === 'zona-waktu') return <HelpTimezonePage />

  const guide = TOPICS.find((item) => item.slug === topic)
  if (guide) return <HelpTopicPage slug={guide.slug} />
  if (topic) return <HelpTopicPage slug={topic} />

  return <HelpHubPage />
}

/** HelpHubPage menampilkan topik panduan, pencarian, dan FAQ dari server. */
function HelpHubPage() {
  const [query, setQuery] = useState('')

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-10 pb-16 sm:px-6 sm:pt-14 sm:pb-20">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#71717a]">
              Pusat Bantuan
            </p>
            <h1 className="mt-4 text-[2rem] font-semibold leading-[1.08] tracking-tight sm:text-[2.9rem]">
              Butuh panduan?
              <span className="block text-[#52525b]">Semua langkahnya ada di sini.</span>
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-[#52525b]">
              Cari panduan mulai dari aktivasi akun, pasang konektor MT5, atur risiko, sampai cara
              baca zona waktu. Masih bingung? Tim dukungan kami siap bantu.
            </p>
          </div>

          <div className="lg:col-span-5">
            <label htmlFor="cari-bantuan" className="sr-only">
              Cari topik bantuan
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
                placeholder="Cari topik, misalnya MT5, CISD, atau zona waktu"
                className="w-full rounded-xl border border-zinc-300 bg-white py-3 pl-10 pr-4 text-[14px] text-[#09090b] outline-none transition-colors placeholder:text-[#71717a] focus:border-[#09090b]"
              />
            </div>
          </div>
        </div>

        <TopicGrid query={query} />

        <FaqSection query={query} />

        {/* Kontak: tanpa formulir, sesuai keputusan produk. */}
        <div className="mt-14 rounded-2xl border border-zinc-200 bg-white p-6 sm:p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <h2 className="text-[17px] font-semibold tracking-tight">Belum menemukan jawaban?</h2>
              <p className="mt-2 text-[13px] leading-relaxed text-[#52525b]">
                Hubungi tim dukungan via email. Sertakan alamat email akun Anda dan detail kejadian
                agar penelusuran lebih cepat.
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
function TopicGrid({ query }: { query: string }) {
  const needle = query.trim().toLowerCase()

  const filtered = TOPICS.filter((topic) => {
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
    ['jam', 'waktu', 'ny', 'wib', 'zona', 'sesi', 'market'].some((word) => word.includes(needle))

  return (
    <section aria-labelledby="topik-bantuan" className="mt-14">
      <div className="flex items-end justify-between border-t border-zinc-300/70 pt-6">
        <h2 id="topik-bantuan" className="text-[13px] font-semibold uppercase tracking-[0.16em]">
          Topik panduan
        </h2>
        <p className="text-[12px] text-[#71717a] tabular">
          {filtered.length + (showTimezone ? 1 : 0)} topik
        </p>
      </div>

      {filtered.length === 0 && !showTimezone ? (
        <p className="mt-6 rounded-xl border border-zinc-200 bg-white p-5 text-[13px] text-[#52525b]">
          Tidak ada topik yang cocok dengan kata kunci itu. Coba kata lain, atau tanyakan langsung
          ke dukungan.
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
                  Sesi pasar &amp; zona waktu
                </h3>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#52525b]">
                  Mengapa platform menampilkan jam New York dan WIB sekaligus.
                </p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1 text-[12px] font-medium text-[#3f3f46]">
                Baca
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
                  Baca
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
function FaqSection({ query }: { query: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ['public', 'faq'],
    queryFn: publicContentApi.faq,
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
          Pertanyaan umum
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
            ? 'Belum ada pertanyaan umum yang terbit. Silakan hubungi dukungan untuk pertanyaan Anda.'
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
                    <MarkdownView source={item.answer_md} className="text-[13.5px]" />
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
function HelpTopicPage({ slug }: { slug: string }) {
  const topic = TOPICS.find((item) => item.slug === slug)
  const title = TOPIC_TITLES[slug]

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

  if (!topic) return <HelpUnknownTopic title={title} />

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      <div className="mx-auto w-full max-w-6xl px-4 pt-10 pb-20 sm:px-6 sm:pt-14 sm:pb-24">
        <nav aria-label="Jejak navigasi" className="text-[12px] text-[#71717a]">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li>
              <Link to="/" className="transition-colors hover:text-[#09090b]">
                Beranda
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li>
              <Link to="/bantuan" className="transition-colors hover:text-[#09090b]">
                Pusat Bantuan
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
                <nav aria-label="Daftar isi panduan">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#71717a]">
                    Daftar isi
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

              <nav aria-label="Topik bantuan lain">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#71717a]">
                  Panduan lain
                </p>
                <ul className="mt-4 space-y-1">
                  <li>
                    <Link
                      to="/bantuan/zona-waktu"
                      className="block rounded-md px-2 py-1.5 text-[13px] text-[#71717a] transition-colors hover:bg-white hover:text-[#09090b]"
                    >
                      Sesi pasar &amp; zona waktu
                    </Link>
                  </li>
                  {TOPICS.map((item) => (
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
                  Pusat Bantuan
                </p>
                <h1 className="mt-2 text-[26px] font-semibold leading-tight tracking-tight sm:text-[32px]">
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
                    Langkah dalam panduan ini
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

              <MarkdownView source={source} className="mt-8" />

              <div className="mt-10 flex flex-col gap-3 border-t border-zinc-200 pt-6 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[13px] text-[#52525b]">
                  Masih ada yang belum jelas dari panduan ini?
                </p>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to="/bantuan"
                    className="inline-flex items-center justify-center rounded-lg border border-zinc-300 px-3.5 py-2 text-[12px] font-medium text-[#09090b] transition-colors hover:bg-zinc-100"
                  >
                    Semua topik
                  </Link>
                  <a
                    href="mailto:dukungan@rekavia.com"
                    className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-3.5 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-zinc-800"
                  >
                    Hubungi dukungan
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
function HelpUnknownTopic({ title }: { title?: string }) {
  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      <div className="mx-auto w-full max-w-3xl px-4 py-20 text-center sm:px-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#71717a]">
          Pusat Bantuan
        </p>
        <h1 className="mt-3 text-[26px] font-semibold tracking-tight">
          {title ? `${title} belum tersedia` : 'Topik tidak ditemukan'}
        </h1>
        <p className="mx-auto mt-3 max-w-md text-[14px] leading-relaxed text-[#52525b]">
          Halaman ini mungkin sudah dipindahkan. Kembali ke pusat bantuan untuk melihat topik yang
          tersedia, atau hubungi dukungan bila Anda memerlukan bantuan langsung.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            to="/bantuan"
            className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-zinc-800"
          >
            Pusat bantuan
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
