import { useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, FileText, ShieldAlert } from 'lucide-react'
import { request } from '@/lib/http'
import { type PublicLang, usePublicLang } from '@/lib/public-lang'
import { cn } from '@/lib/utils'
import { MarkdownView } from './MarkdownView'
import { outlineFromBlocks, parseMarkdown } from './markdown-parse'
import { useScrollSpy } from './use-scroll-spy'
import { usePageContent } from '../lib/use-page-content'
import {
  LEGAL_DOCUMENTS,
  LEGAL_ORDER,
  getLegalDocuments,
  getLegalGroups,
  isLegalSlug,
  legalGroupLabel,
  type LegalSlug,
} from './documents'

type LegalDocResponse = {
  slug: string
  version: number
  title: string
  body_md?: string
  require_reaccept: boolean
  published: boolean
  effective_at?: string
}

/** LegalListing adalah daftar dokumen yang sedang berlaku di server. */
type LegalListing = Pick<LegalDocResponse, 'slug' | 'version' | 'title' | 'effective_at'>[]

/** formatEffective mengubah tanggal berlaku menjadi bentuk yang dibaca manusia. */
function formatEffective(value: string | undefined, lang: PublicLang): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date)
}

function detectAppPanel(): boolean {
  return typeof window !== 'undefined' && window.location.pathname.startsWith('/app')
}

/**
 * LegalCenterPage adalah portal dokumen legal: hub, tab dokumen, daftar isi
 * yang mengikuti posisi gulir, dan area baca dengan lebar yang nyaman.
 *
 * Isi diambil dari server karena dokumen legal wajib berversi dan persetujuannya
 * dicatat per versi (plans/09). Ketika server belum menerbitkan dokumen, halaman
 * memakai teks bawaan agar pengunjung tetap mendapat penjelasan yang utuh dan
 * tidak melihat halaman kosong.
 */
export default function LegalCenterPage() {
  const { pathname } = useLocation()
  const [lang] = usePublicLang()
  const slug = pathname.split('/')[2]
  const active: LegalSlug | null = isLegalSlug(slug) ? slug : null
  const isAppPanel = detectAppPanel()

  if (!active) return <LegalHubPage lang={lang} isAppPanel={isAppPanel} />
  return <LegalDocumentPage slug={active} lang={lang} isAppPanel={isAppPanel} />
}

/** Breadcrumb dipakai hub dan dokumen agar posisi pengguna selalu jelas. */
function Breadcrumb({
  current,
  lang,
  isAppPanel,
}: {
  current?: string
  lang: PublicLang
  isAppPanel: boolean
}) {
  const isEN = lang === 'en'
  return (
    <nav
      aria-label={isEN ? 'Breadcrumb' : 'Jejak navigasi'}
      className="text-[13px] text-muted-foreground"
    >
      <ol className="flex flex-wrap items-center gap-1">
        {!isAppPanel && (
          <>
            <li>
              <Link
                to="/"
                className="inline-flex min-h-[40px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
              >
                {isEN ? 'Home' : 'Beranda'}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
          </>
        )}
        <li>
          {current ? (
            <Link
              to="/legal"
              className="inline-flex min-h-[40px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
            >
              Legal Center
            </Link>
          ) : (
            <span aria-current="page" className="px-1.5 font-medium text-foreground">
              Legal Center
            </span>
          )}
        </li>
        {current && (
          <>
            <li aria-hidden="true">/</li>
            <li aria-current="page" className="px-1.5 font-medium text-foreground">
              {current}
            </li>
          </>
        )}
      </ol>
    </nav>
  )
}

/** Komponen terisolasi agar perubahan scroll-spy tidak me-re-render isi dokumen legal. */
function LegalToc({
  outline,
  lang,
  offset,
}: {
  outline: { id: string; label: string }[]
  lang: PublicLang
  offset: number
}) {
  const isEN = lang === 'en'
  const activeId = useScrollSpy(
    outline.map((item) => item.id),
    outline.length > 0,
    offset,
  )

  if (outline.length === 0) return null

  return (
    <nav aria-label={isEN ? 'Document table of contents' : 'Daftar isi dokumen'}>
      <p className="text-[12px] font-semibold text-foreground">
        {isEN ? 'Contents' : 'Daftar isi'}
      </p>
      <ul className="mt-3 space-y-0.5 border-l border-border">
        {outline.map((item) => {
          const isActive = item.id === activeId
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={isActive ? 'location' : undefined}
                className={cn(
                  '-ml-px block border-l-2 py-2 pl-3.5 text-[13px] leading-snug transition-colors',
                  isActive
                    ? 'border-foreground font-medium text-foreground'
                    : 'border-transparent text-muted-foreground hover:border-foreground/40 hover:text-foreground',
                )}
              >
                {item.label}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** LegalHubPage menampilkan seluruh dokumen sebagai satu portal terpadu. */
function LegalHubPage({ lang, isAppPanel }: { lang: PublicLang; isAppPanel: boolean }) {
  const isEN = lang === 'en'
  const page = usePageContent('legal')
  const queryClient = useQueryClient()
  const heading = page.data?.sections.find((section) => section.kind === 'table')
  const docs = getLegalDocuments(lang)
  const groups = getLegalGroups(lang)

  // Listing dokumen awal tampil 0ms lewat placeholderData, sambil tetap langsung
  // mengambil versi & effective_at resmi dari server saat halaman dibuka.
  const listing = useQuery({
    queryKey: ['legal', 'list'],
    queryFn: () => request<LegalListing>('/legal'),
    placeholderData: () =>
      LEGAL_ORDER.map((key) => {
        const item = LEGAL_DOCUMENTS[key]
        return {
          slug: item.slug,
          version: 1,
          title: item.title,
          effective_at: undefined,
        }
      }),
    retry: 0,
    staleTime: 5 * 60_000,
  })

  // Saat kursor berhenti di satu kartu, dokumennya disiapkan lebih dulu sehingga
  // halaman baca terbuka tanpa menunggu permintaan baru.
  const prefetchDoc = (slug: string) => {
    void queryClient.prefetchQuery({
      queryKey: ['legal', 'doc', slug],
      queryFn: () => request<LegalDocResponse>(`/legal/${slug}`),
      staleTime: 30 * 60_000,
    })
  }

  const summaryBySlug = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of heading?.items ?? []) {
      if (item.href) map.set(item.href, item.value)
    }
    return map
  }, [heading])

  const titleBySlug = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of listing.data ?? []) {
      if (item.title) map.set(`/legal/${item.slug}`, item.title)
    }
    return map
  }, [listing.data])

  return (
    <div
      className={cn(
        'min-h-screen text-foreground',
        isAppPanel ? 'bg-background' : 'bg-secondary/40',
      )}
    >
      <div className="mx-auto w-full max-w-6xl px-4 pt-8 pb-20 sm:px-6 sm:pt-12 sm:pb-28">
        <Breadcrumb lang={lang} isAppPanel={isAppPanel} />

        <header className="mt-6 max-w-2xl">
          <h1 className="text-balance text-3xl font-semibold leading-[1.12] tracking-[-0.02em] text-foreground sm:text-[2.45rem]">
            {page.data?.title ||
              (isEN ? 'Legal & Service Policies' : 'Dokumen Legal & Kebijakan Layanan')}
          </h1>
          <p className="mt-3.5 text-pretty text-[15px] leading-relaxed text-muted-foreground">
            {page.data?.lead ||
              (isEN
                ? 'All terms of service, privacy policy, trading risk disclosures, refund terms, and fair use rules for Imaginary Liquidity are openly available here.'
                : 'Seluruh syarat penggunaan, kebijakan privasi, pengungkapan risiko trading, kebijakan pengembalian dana, dan aturan penggunaan wajar Imaginary Liquidity tersedia terbuka di sini.')}
          </p>
        </header>

        <div className="mt-12 space-y-12">
          {groups.map((group) => {
            const items = LEGAL_ORDER.map((key) => docs[key]).filter(
              (doc) => doc.group === group.key,
            )

            return (
              <section key={group.key} aria-labelledby={`grup-${group.key}`}>
                <div className="flex flex-col gap-1 border-t border-border pt-6 sm:flex-row sm:items-baseline sm:justify-between">
                  <h2
                    id={`grup-${group.key}`}
                    className="text-[17px] font-semibold tracking-[-0.01em] text-foreground"
                  >
                    {group.label}
                  </h2>
                  <p className="max-w-md text-pretty text-[13px] leading-relaxed text-muted-foreground">
                    {group.note}
                  </p>
                </div>

                <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {items.map((doc) => (
                    <Link
                      key={doc.slug}
                      to={`/legal/${doc.slug}`}
                      onMouseEnter={() => prefetchDoc(doc.slug)}
                      onFocus={() => prefetchDoc(doc.slug)}
                      className="group flex h-full flex-col justify-between rounded-2xl border border-border bg-card p-6 transition-colors hover:border-foreground/40"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-secondary text-foreground">
                            {doc.slug === 'risk' ? (
                              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <FileText className="h-4 w-4" aria-hidden="true" />
                            )}
                          </span>
                          {doc.featured && (
                            <span className="rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-[11.5px] font-medium text-muted-foreground">
                              {isEN ? 'Core' : 'Utama'}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-4 text-[16px] font-semibold tracking-tight text-foreground">
                          {isEN ? doc.title : (titleBySlug.get(`/legal/${doc.slug}`) ?? doc.title)}
                        </h3>
                        <p className="mt-2 text-pretty text-[13.5px] leading-relaxed text-muted-foreground">
                          {summaryBySlug.get(`/legal/${doc.slug}`) ?? doc.summary}
                        </p>
                      </div>
                      <span className="mt-6 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-foreground/85 transition-colors group-hover:text-foreground">
                        {isEN ? 'Read document' : 'Baca dokumen'}
                        <ArrowUpRight
                          className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )
          })}
        </div>

        <div className="mt-14 rounded-2xl border border-border bg-card p-6 sm:p-8">
          <h2 className="text-[16px] font-semibold tracking-tight text-foreground">
            {isEN ? 'Have a question?' : 'Ada yang perlu ditanyakan?'}
          </h2>
          <p className="mt-2 max-w-2xl text-pretty text-[14px] leading-relaxed text-muted-foreground">
            {isEN
              ? 'If any clause is unclear, reach out to our support team. For common operational questions, the Help Center covers most answers faster.'
              : 'Jika ada bagian yang belum jelas, sampaikan melalui dukungan. Untuk pertanyaan yang sering muncul, pusat bantuan menjawab banyak hal lebih cepat.'}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              to={isAppPanel ? '/panduan' : '/bantuan'}
              className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-[13px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
            >
              {isEN ? 'Help Center' : 'Pusat Bantuan'}
            </Link>
            <a
              href="mailto:support@ilatrading.com"
              className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-border bg-secondary/40 px-4 py-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary"
            >
              support@ilatrading.com
            </a>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * LegalDocumentPage menyusun dokumen dalam dua kolom: daftar isi yang menempel
 * di kiri dan area baca di kanan. Di layar kecil daftar isi berubah menjadi
 * menu lipat ringkas di atas dokumen.
 */
function LegalDocumentPage({
  slug,
  lang,
  isAppPanel,
}: {
  slug: LegalSlug
  lang: PublicLang
  isAppPanel: boolean
}) {
  const isEN = lang === 'en'
  const docs = getLegalDocuments(lang)
  const fallback = docs[slug]
  const idFallback = LEGAL_DOCUMENTS[slug]

  const currentIndex = LEGAL_ORDER.indexOf(slug)
  const prevSlug = currentIndex > 0 ? LEGAL_ORDER[currentIndex - 1] : null
  const nextSlug =
    currentIndex >= 0 && currentIndex < LEGAL_ORDER.length - 1
      ? LEGAL_ORDER[currentIndex + 1]
      : null
  const prevDoc = prevSlug ? docs[prevSlug] : null
  const nextDoc = nextSlug ? docs[nextSlug] : null

  const activeTabRef = useRef<HTMLAnchorElement | null>(null)

  useEffect(() => {
    const el = activeTabRef.current
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'auto' })
    }
  }, [slug])

  // Dokumen publik boleh dibaca tanpa sesi (plans/09 §10). Memakai placeholderData
  // agar halaman tetap tampil instan (0ms) sekaligus langsung mengambil versi dan
  // tanggal berlaku resmi (`effective_at`) dari server tanpa tertahan staleTime.
  const remote = useQuery({
    queryKey: ['legal', 'doc', slug],
    queryFn: () => request<LegalDocResponse>(`/legal/${slug}`),
    placeholderData: () => ({
      slug,
      version: 1,
      title: idFallback.title,
      body_md: idFallback.body,
      require_reaccept: false,
      published: true,
      effective_at: undefined,
    }),
    retry: 0,
    staleTime: 5 * 60_000,
  })

  // Versi DB saat ini tersimpan dalam bahasa Indonesia; mode EN memakai terjemahan
  // tersinkronisasi sambil tetap menampilkan nomor versi & tanggal berlaku dari server.
  const remoteBody = remote.data?.published ? remote.data.body_md : undefined
  const body = isEN
    ? fallback.body
    : remoteBody && remoteBody.trim() !== ''
      ? remoteBody
      : fallback.body
  const title = isEN ? fallback.title : remote.data?.title || fallback.title
  const version = remote.data?.version

  const blocks = useMemo(() => parseMarkdown(body), [body])
  const outline = useMemo(() => outlineFromBlocks(blocks), [blocks])

  return (
    <div
      className={cn(
        'min-h-screen text-foreground',
        isAppPanel ? 'bg-background' : 'bg-secondary/40',
      )}
    >
      {/* Sticky portal navigation: Breadcrumb dan Tab Dokumen Legal tetap nampak saat dokumen digulir */}
      <div
        className={cn(
          'sticky z-20 border-b border-border bg-background/95 backdrop-blur-md',
          isAppPanel ? 'top-0' : 'top-16',
        )}
      >
        <div className="mx-auto w-full max-w-6xl px-4 pt-3 pb-0 sm:px-6">
          <Breadcrumb current={title} lang={lang} isAppPanel={isAppPanel} />

          {/* Tab sub-navigasi: auto-scroll ke tab aktif + fade tepi kanan di layar kecil */}
          <div className="relative mt-1.5 -mx-4 sm:mx-0">
            <nav
              aria-label={isEN ? 'Legal documents' : 'Dokumen legal'}
              className="overflow-x-auto overflow-y-hidden scrollbar-none px-4 sm:px-0"
            >
              <div className="flex w-max min-w-full gap-1 pr-6 sm:pr-0">
                {LEGAL_ORDER.map((key) => {
                  const doc = docs[key]
                  const isActive = key === slug
                  return (
                    <Link
                      key={key}
                      ref={isActive ? activeTabRef : undefined}
                      to={`/legal/${key}`}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'relative inline-flex min-h-[44px] items-center whitespace-nowrap px-3 text-[13.5px] transition-colors',
                        isActive
                          ? 'font-semibold text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {doc.title}
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute inset-x-2 bottom-0 h-0.5 rounded-full transition-opacity',
                          isActive ? 'bg-foreground opacity-100' : 'opacity-0',
                        )}
                      />
                    </Link>
                  )
                })}
              </div>
            </nav>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background/95 to-transparent sm:hidden"
            />
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-20 sm:px-6 sm:pb-28">
        <div className="lg:grid lg:grid-cols-12 lg:gap-12">
          {/* Daftar isi: terisolasi di LegalToc agar scroll-spy tidak me-re-render artikel. */}
          <aside className="hidden lg:col-span-3 lg:block">
            <div className={cn('sticky', isAppPanel ? 'top-32' : 'top-44')}>
              <LegalToc outline={outline} lang={lang} offset={isAppPanel ? 130 : 176} />
            </div>
          </aside>

          {/* Area baca: min-w-0 mencegah tabel meluaskan kolom grid di viewport sempit. */}
          <article className="min-w-0 lg:col-span-9">
            <div className="rounded-2xl border border-border bg-card px-5 py-8 sm:px-10 sm:py-10">
              <header className="border-b border-border pb-6">
                <h1 className="text-balance text-[26px] font-semibold leading-tight tracking-[-0.02em] text-foreground sm:text-[32px]">
                  {title}
                </h1>
                <p className="mt-3 max-w-[68ch] text-pretty text-[14px] leading-relaxed text-muted-foreground">
                  {fallback.summary}
                </p>
                <dl className="mt-5 flex flex-wrap items-center gap-2 text-[12px]">
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-2.5 py-1">
                    <dt className="text-muted-foreground">{isEN ? 'Version' : 'Versi'}</dt>
                    <dd className="font-semibold tabular-nums text-foreground">v{version ?? 1}</dd>
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-2.5 py-1">
                    <dt className="text-muted-foreground">
                      {isEN ? 'Effective' : 'Berlaku sejak'}
                    </dt>
                    <dd className="font-medium text-foreground">
                      {formatEffective(remote.data?.effective_at, lang) ??
                        (remote.isFetching
                          ? isEN
                            ? 'Loading date…'
                            : 'Memuat tanggal…'
                          : isEN
                            ? 'Per published version'
                            : 'Mengikuti versi terbit')}
                    </dd>
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-2.5 py-1">
                    <dt className="text-muted-foreground">{isEN ? 'Category' : 'Grup'}</dt>
                    <dd className="font-medium text-foreground">
                      {legalGroupLabel(fallback.group, lang)}
                    </dd>
                  </div>
                </dl>
              </header>

              {isEN && (
                <p className="mt-5 max-w-[68ch] rounded-xl bg-secondary/55 px-4 py-3 text-pretty text-[12.5px] leading-relaxed text-muted-foreground">
                  This English translation is provided for convenience. In the event of any
                  discrepancy, the Indonesian version governs.
                </p>
              )}

              {/* Di layar kecil, daftar isi tampil sebagai menu lipat bersih dengan target sentuh nyaman. */}
              {outline.length > 0 && (
                <details className="mt-6 border-y border-border lg:hidden">
                  <summary className="flex min-h-[46px] cursor-pointer list-none items-center justify-between py-3 text-[13.5px] font-semibold text-foreground">
                    <span>{isEN ? 'Document contents' : 'Daftar isi dokumen'}</span>
                    <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  </summary>
                  <ol className="divide-y divide-border/60 border-t border-border/60 py-1">
                    {outline.map((item) => (
                      <li key={item.id}>
                        <a
                          href={`#${item.id}`}
                          className="flex min-h-[42px] items-center rounded-lg px-2 py-2 text-[13.5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                        >
                          {item.label}
                        </a>
                      </li>
                    ))}
                  </ol>
                </details>
              )}

              <MarkdownView
                source={body}
                blocks={blocks}
                lang={lang}
                tone="adaptive"
                proseWidth="reading"
                headingScrollOffset={isAppPanel ? 'default' : 'sticky-tabs'}
                className="mt-8"
              />

              {/* Navigasi dokumen legal Sebelumnya & Berikutnya */}
              {(prevDoc || nextDoc) && (
                <nav
                  aria-label={isEN ? 'Adjacent legal documents' : 'Dokumen legal sebelumnya dan berikutnya'}
                  className="mt-10 grid gap-3 border-t border-border pt-6 sm:grid-cols-2"
                >
                  {prevDoc ? (
                    <Link
                      to={`/legal/${prevDoc.slug}`}
                      className="group flex flex-col justify-between rounded-xl border border-border bg-secondary/30 p-4 transition-colors hover:border-foreground/40 hover:bg-secondary/60"
                    >
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                        <ArrowLeft
                          className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5"
                          aria-hidden="true"
                        />
                        {isEN ? 'Previous document' : 'Dokumen sebelumnya'}
                      </span>
                      <span className="mt-1 text-[14.5px] font-semibold text-foreground">
                        {prevDoc.title}
                      </span>
                    </Link>
                  ) : (
                    <div className="hidden sm:block" />
                  )}

                  {nextDoc && (
                    <Link
                      to={`/legal/${nextDoc.slug}`}
                      className="group flex flex-col justify-between rounded-xl border border-border bg-secondary/30 p-4 text-left transition-colors hover:border-foreground/40 hover:bg-secondary/60 sm:items-end sm:text-right"
                    >
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                        {isEN ? 'Next document' : 'Dokumen berikutnya'}
                        <ArrowRight
                          className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </span>
                      <span className="mt-1 text-[14.5px] font-semibold text-foreground">
                        {nextDoc.title}
                      </span>
                    </Link>
                  )}
                </nav>
              )}
            </div>

            <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <p className="text-pretty text-[13.5px] leading-relaxed text-muted-foreground">
                {isEN
                  ? 'Need clarification on a specific clause? Email support and include the section number.'
                  : 'Butuh bantuan memahami bagian tertentu? Hubungi dukungan dan sebutkan nomor pasal.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Link
                  to="/legal"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-border bg-secondary/40 px-3.5 py-2 text-[12.5px] font-medium text-foreground transition-colors hover:bg-secondary"
                >
                  {isEN ? 'All documents' : 'Semua dokumen'}
                </Link>
                <a
                  href="mailto:support@ilatrading.com"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-primary px-3.5 py-2 text-[12.5px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  {isEN ? 'Contact support' : 'Hubungi dukungan'}
                </a>
              </div>
            </div>
          </article>
        </div>
      </div>
    </div>
  )
}
