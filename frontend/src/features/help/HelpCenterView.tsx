import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bug,
  Check,
  ChevronDown,
  Clock,
  Compass,
  Mail,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { BrokerLogoTile } from '@/features/accounts/components/BrokerLogo'
import { type PublicLang, usePublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { cn } from '@/lib/utils'
import { MarkdownView } from '@/pages/public/legal/MarkdownView'
import { outlineFromBlocks, parseMarkdown } from '@/pages/public/legal/markdown-parse'
import { useScrollSpy } from '@/pages/public/legal/use-scroll-spy'
import {
  getHelpCategories,
  getHelpTopics,
  getQuickStart,
  resolveHelpSlug,
  searchHelpTopics,
  type HelpTopic,
} from './helpTopics'
import {
  findBrokerGuide,
  getBrokerGroups,
  getBrokerGuides,
  searchBrokerGuides,
  type BrokerSubGuide,
} from './brokerGuides'
import { HelpTimezoneView } from './HelpTimezoneView'
import { GuideUiPreview } from './GuideUiPreview'

type HelpSurface = 'public' | 'app'

/**
 * HelpCenterView adalah komponen Pusat Bantuan terpadu untuk publik (`/bantuan`)
 * dan dalam dashboard pelanggan (`/app/panduan`).
 */
export function HelpCenterView({
  surface,
  onStartTour,
}: {
  surface: HelpSurface
  onStartTour?: () => void
}) {
  const { pathname } = useLocation()
  const [publicLang] = usePublicLang()
  const lang: PublicLang = surface === 'app' ? 'id' : publicLang

  const segments = pathname.split('/').filter(Boolean)
  const rawTopic = segments[1]
  const rawSubTopic = segments[2]
  const resolvedSlug = resolveHelpSlug(rawTopic)

  if (resolvedSlug === 'zona-waktu') {
    return <HelpTimezoneView surface={surface} />
  }

  if (resolvedSlug === 'akun-broker' && rawSubTopic) {
    return <BrokerSubGuideView subSlug={rawSubTopic} surface={surface} lang={lang} />
  }

  if (resolvedSlug) {
    return <HelpTopicView slug={resolvedSlug} surface={surface} lang={lang} />
  }

  return <HelpHubView surface={surface} lang={lang} onStartTour={onStartTour} />
}

/** Tampilan utama Pusat Bantuan: pencarian, jalur Mulai Cepat, direktori topik, dan FAQ. */
function HelpHubView({
  surface,
  lang,
  onStartTour,
}: {
  surface: HelpSurface
  lang: PublicLang
  onStartTour?: () => void
}) {
  const [query, setQuery] = useState('')
  const { hash } = useLocation()
  const isEN = lang === 'en'

  useEffect(() => {
    if (!hash) return
    const targetId = hash.replace(/^#/, '')
    if (!targetId) return
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(() => {
      document
        .getElementById(targetId)
        ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [hash])
  const basePath = surface === 'app' ? '/panduan' : '/bantuan'
  const topics = useMemo(() => getHelpTopics(lang), [lang])
  const brokerGuides = useMemo(() => getBrokerGuides(lang), [lang])
  const categories = useMemo(() => getHelpCategories(lang), [lang])
  const quickStart = useMemo(() => getQuickStart(lang), [lang])

  const searchHits = useMemo(() => searchHelpTopics(topics, query), [topics, query])
  const brokerSearchHits = useMemo(
    () => searchBrokerGuides(brokerGuides, query),
    [brokerGuides, query],
  )
  const totalSearchMatches = searchHits.length + brokerSearchHits.length
  const isSearching = query.trim() !== ''
  const quickStartTopic = topics.find((item) => item.slug === 'memulai')

  const hitsBySlug = useMemo(() => {
    const map = new Map<string, string | null>()
    for (const hit of searchHits) map.set(hit.topic.slug, hit.snippet)
    return map
  }, [searchHits])

  return (
    <div
      className={cn(
        surface === 'public' ? 'bg-secondary/40 text-foreground' : 'text-foreground',
      )}
    >
      <div
        className={cn(
          'mx-auto w-full',
          surface === 'public'
            ? 'max-w-5xl px-4 pt-10 pb-20 sm:px-6 sm:pt-14 sm:pb-24'
            : 'max-w-5xl pb-12',
        )}
      >
        {/* Header & Pencarian */}
        <header className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <h1 className="text-balance text-[28px] font-semibold leading-[1.12] tracking-[-0.02em] text-foreground sm:text-[36px]">
              {isEN ? 'Help Center & Guides' : 'Pusat Bantuan & Panduan'}
            </h1>
            <p className="mt-3 max-w-[62ch] text-pretty text-[15px] leading-relaxed text-muted-foreground">
              {isEN
                ? 'Clear step-by-step guides tailored to your dashboard, from connecting MT5 and setting risk rules to reading Radar and Positions.'
                : 'Panduan praktis yang disusun mengikuti menu dashboard Anda, mulai dari menghubungkan broker, mengatur risiko, hingga memahami Radar dan Posisi.'}
            </p>
          </div>

          <div className="lg:col-span-5">
            <label htmlFor="cari-bantuan" className="sr-only">
              {isEN ? 'Search guides and FAQs' : 'Cari panduan dan pertanyaan umum'}
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                id="cari-bantuan"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={
                  isEN
                    ? 'Search MT5, Break Even, Equity Awal, or timezone...'
                    : 'Cari MT5, Break Even, Equity Awal, atau zona waktu...'
                }
                className="min-h-[44px] w-full rounded-xl border border-input bg-card py-2.5 pl-10 pr-10 text-[14px] text-foreground transition-colors placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
              {isSearching && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={isEN ? 'Clear search' : 'Hapus pencarian'}
                  className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <p aria-live="polite" className="mt-2 min-h-[18px] text-[12.5px] text-muted-foreground">
              {isSearching
                ? isEN
                  ? `Showing ${totalSearchMatches} matching ${totalSearchMatches === 1 ? 'guide' : 'guides'}`
                  : `Menampilkan ${totalSearchMatches} panduan yang cocok`
                : isEN
                  ? `${topics.length} guides and ${brokerGuides.length} broker setup walkthroughs`
                  : `${topics.length} panduan utama dan ${brokerGuides.length} panduan koneksi broker`}
            </p>
          </div>
        </header>

        {/* Jalur Mulai Cepat — hanya saat tidak sedang memfilter pencarian */}
        {!isSearching && quickStartTopic && (
          <section
            aria-labelledby="mulai-cepat-heading"
            className="mt-9 rounded-2xl border border-border bg-card p-5 sm:p-6"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2
                  id="mulai-cepat-heading"
                  className="text-[17px] font-semibold tracking-[-0.01em] text-foreground"
                >
                  {isEN ? 'New here? Follow these 4 steps' : 'Baru pertama kali? Ikuti 4 langkah ini'}
                </h2>
                <p className="mt-1 text-[13.5px] text-muted-foreground">
                  {isEN
                    ? 'A concise checklist from activating your account to running your first signal.'
                    : 'Urutan paling aman dari aktivasi akun sampai menerima sinyal pertama Anda.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {surface === 'app' && onStartTour && (
                  <button
                    type="button"
                    onClick={onStartTour}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-3.5 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Putar Tur Interaktif
                  </button>
                )}
                <Link
                  to={`${basePath}/memulai`}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-[13px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  {isEN ? 'Read Quick Start' : 'Baca Mulai Cepat'}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <ol className="mt-5 grid gap-3 border-t border-border pt-5 sm:grid-cols-2 lg:grid-cols-4">
              {quickStart.map((item) => (
                <li key={item.step}>
                  <Link
                    to={`${basePath}/${item.topicSlug}`}
                    className="group flex h-full flex-col justify-between rounded-xl border border-border/80 bg-secondary/35 p-4 transition-colors hover:border-foreground/35 hover:bg-secondary/65"
                  >
                    <div>
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-foreground text-[12px] font-semibold text-background tabular">
                        {item.step}
                      </span>
                      <p className="mt-3 text-[14px] font-semibold leading-snug text-foreground">
                        {item.title}
                      </p>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                        {item.detail}
                      </p>
                    </div>
                    <span className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-foreground">
                      {isEN ? 'View guide' : 'Lihat panduan'}
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* Hasil pencarian atau Direktori Topik per Kategori */}
        {isSearching ? (
          <section aria-labelledby="hasil-pencarian-topik" className="mt-8">
            <h2
              id="hasil-pencarian-topik"
              className="text-[16px] font-semibold tracking-tight text-foreground"
            >
              {isEN ? 'Matching guides' : 'Panduan yang cocok'}
            </h2>

            {totalSearchMatches === 0 ? (
              <div className="mt-4 rounded-xl border border-border bg-card p-5 text-[14px] text-muted-foreground">
                {isEN
                  ? 'No guides matched that keyword. Try checking the FAQs below or reach out to support.'
                  : 'Belum ada panduan yang cocok dengan kata kunci tersebut. Coba cek pertanyaan umum di bawah atau hubungi tim dukungan.'}
              </div>
            ) : (
              <div className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                {brokerSearchHits.map(({ guide, snippet }) => (
                  <BrokerSearchRow
                    key={`broker-${guide.slug}`}
                    guide={guide}
                    basePath={basePath}
                    snippet={snippet}
                    lang={lang}
                  />
                ))}
                {searchHits.map(({ topic, snippet }) => (
                  <TopicListRow
                    key={topic.slug}
                    topic={topic}
                    basePath={basePath}
                    snippet={snippet}
                    lang={lang}
                  />
                ))}
              </div>
            )}
          </section>
        ) : (
          <div className="mt-10 space-y-9">
            {categories.map((category) => {
              const items = topics.filter(
                (topic) => topic.category === category.id && hitsBySlug.has(topic.slug),
              )
              if (items.length === 0) return null

              return (
                <section key={category.id} aria-labelledby={`cat-${category.id}`}>
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
                    <h2
                      id={`cat-${category.id}`}
                      className="text-[17px] font-semibold tracking-[-0.01em] text-foreground"
                    >
                      {category.title}
                    </h2>
                    <p className="text-[13px] text-muted-foreground">{category.description}</p>
                  </div>
                  <div className="mt-3.5 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                    {items.map((topic) => (
                      <TopicListRow
                        key={topic.slug}
                        topic={topic}
                        basePath={basePath}
                        snippet={null}
                        lang={lang}
                      />
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
        )}

        {/* Pertanyaan Umum dari Server CMS */}
        <FaqSection query={query} lang={lang} />

        {/* Bar Kontak Dukungan */}
        <section
          aria-labelledby="bantuan-lanjut"
          className="mt-12 rounded-2xl border border-border bg-card p-6 sm:p-7"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <h2
                id="bantuan-lanjut"
                className="text-[17px] font-semibold tracking-tight text-foreground"
              >
                {isEN ? 'Still need direct help?' : 'Masih butuh bantuan langsung?'}
              </h2>
              <p className="mt-1.5 text-pretty text-[14px] leading-relaxed text-muted-foreground">
                {isEN
                  ? 'Send us your account email, pair name, and what happened so our team can investigate faster.'
                  : 'Sertakan email akun Anda, nama pair, dan penjelasan singkat kendalanya agar tim dukungan bisa menelusuri lebih cepat.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {surface === 'app' && (
                <Link
                  to="/laporkan-bug"
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-border bg-secondary/50 px-4 py-2 text-[13px] font-semibold text-foreground transition-colors hover:bg-secondary"
                >
                  <Bug className="h-4 w-4" aria-hidden="true" />
                  Laporkan Kendala
                </Link>
              )}
              <a
                href="mailto:dukungan@rekavia.com"
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-[13px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                <Mail className="h-4 w-4" aria-hidden="true" />
                dukungan@rekavia.com
              </a>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}

function TopicListRow({
  topic,
  basePath,
  snippet,
  lang,
}: {
  topic: HelpTopic
  basePath: string
  snippet: string | null
  lang: PublicLang
}) {
  const Icon = topic.icon
  const isEN = lang === 'en'

  return (
    <Link
      to={`${basePath}/${topic.slug}`}
      className="group flex items-start gap-4 px-5 py-4 transition-colors hover:bg-secondary/45 sm:items-center"
    >
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-foreground sm:mt-0">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="text-[15px] font-semibold text-foreground">{topic.title}</h3>
          <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground tabular">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {isEN ? `${topic.readMinutes} min` : `${topic.readMinutes} menit`}
          </span>
        </div>
        <p className="mt-1 max-w-[70ch] text-pretty text-[13.5px] leading-relaxed text-muted-foreground">
          {topic.summary}
        </p>
        {snippet && (
          <p className="mt-2 rounded-lg bg-secondary/70 px-3 py-1.5 text-[12.5px] leading-relaxed text-foreground/85">
            {snippet}
          </p>
        )}
      </div>

      <span className="mt-1 hidden shrink-0 items-center gap-1 text-[13px] font-medium text-muted-foreground transition-colors group-hover:text-foreground sm:mt-0 sm:inline-flex">
        {isEN ? 'Read' : 'Baca'}
        <ArrowRight
          className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </span>
    </Link>
  )
}

function FaqSection({ query, lang }: { query: string; lang: PublicLang }) {
  const isEN = lang === 'en'
  const { data, isLoading } = useQuery({
    queryKey: ['public', 'faq', lang],
    queryFn: () => publicContentApi.faq(lang),
  })

  const needle = query.trim().toLowerCase()

  const filtered = useMemo(() => {
    return (data ?? []).filter((item) => {
      if (needle === '') return true
      return (
        item.question.toLowerCase().includes(needle) ||
        item.answer_md.toLowerCase().includes(needle) ||
        item.category.toLowerCase().includes(needle)
      )
    })
  }, [data, needle])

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
    <section aria-labelledby="faq-bantuan" className="mt-12 border-t border-border pt-9">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h2
          id="faq-bantuan"
          className="text-[18px] font-semibold tracking-[-0.015em] text-foreground"
        >
          {isEN ? 'Frequently asked questions' : 'Pertanyaan umum'}
        </h2>
        <p aria-live="polite" className="text-[13px] text-muted-foreground tabular">
          {!isLoading &&
            (isEN
              ? `${filtered.length} ${filtered.length === 1 ? 'answer' : 'answers'}`
              : `${filtered.length} jawaban tersedia`)}
        </p>
      </div>

      {isLoading && (
        <div className="mt-5 space-y-3">
          {[0, 1, 2, 3].map((index) => (
            <div
              key={index}
              className="flex items-center justify-between rounded-xl border border-border bg-card px-5 py-4"
            >
              <div className="w-3/4 space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
              <Skeleton className="h-4 w-4 rounded-full" />
            </div>
          ))}
        </div>
      )}

      {!isLoading && grouped.length === 0 && (
        <p className="mt-5 rounded-xl border border-border bg-card p-5 text-[14px] text-muted-foreground">
          {needle === ''
            ? isEN
              ? 'No FAQs published yet. Please contact support with your questions.'
              : 'Belum ada pertanyaan umum yang diterbitkan. Hubungi dukungan bila Anda butuh bantuan.'
            : isEN
              ? 'No FAQs matched that keyword.'
              : 'Tidak ada pertanyaan umum yang cocok dengan kata kunci tersebut.'}
        </p>
      )}

      <div className="mt-5 space-y-7">
        {grouped.map(([category, items]) => (
          <div key={category}>
            <h3 className="text-[13px] font-semibold text-muted-foreground">{category}</h3>
            <div className="mt-2.5 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {items.map((item) => (
                <details key={item.id} className="group">
                  <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-secondary/40 focus-visible:bg-secondary/50">
                    <span className="text-[14.5px] font-medium leading-snug text-foreground">
                      {item.question}
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
                    />
                  </summary>
                  <div className="border-t border-border/60 px-5 pt-3 pb-5">
                    <MarkdownView
                      source={item.answer_md}
                      lang={lang}
                      tone="adaptive"
                      proseWidth="reading"
                      className="text-[14px]"
                    />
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

/** Komponen terisolasi agar perubahan scroll-spy tidak me-re-render isi artikel. */
function HelpToc({
  outline,
  lang,
}: {
  outline: { id: string; label: string }[]
  lang: PublicLang
}) {
  const isEN = lang === 'en'
  const activeId = useScrollSpy(
    outline.map((item) => item.id),
    outline.length > 0,
  )

  if (outline.length === 0) return null

  return (
    <nav aria-label={isEN ? 'Guide table of contents' : 'Daftar isi panduan'}>
      <p className="text-[12px] font-semibold text-foreground">
        {isEN ? 'On this page' : 'Di halaman ini'}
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

/** Hook pembuat renderer tautan markdown lintas bundel (publik `/bantuan` vs dashboard `/panduan`). */
function useHelpMarkdownLink(basePath: string, surface: HelpSurface) {
  return useCallback(
    (href: string, label: string, key: string): ReactNode => {
      const linkClass =
        'font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground'

      if (href.startsWith('/panduan/') || href.startsWith('/bantuan/')) {
        const rewritten = href.replace(/^\/(panduan|bantuan)/, basePath)
        return (
          <Link key={key} to={rewritten} className={linkClass}>
            {label}
          </Link>
        )
      }

      if (href.startsWith('/legal')) {
        if (surface === 'public') {
          return (
            <Link key={key} to={href} className={linkClass}>
              {label}
            </Link>
          )
        }
        return (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            {label}
          </a>
        )
      }

      const external = href.startsWith('http://') || href.startsWith('https://')
      return (
        <a
          key={key}
          href={href}
          className={linkClass}
          target={external ? '_blank' : undefined}
          rel={external ? 'noopener noreferrer' : undefined}
        >
          {label}
        </a>
      )
    },
    [basePath, surface],
  )
}

/** Tampilan detail satu panduan dengan daftar isi, switcher topik mobile, dan Prev/Next. */
function HelpTopicView({
  slug,
  surface,
  lang,
}: {
  slug: string
  surface: HelpSurface
  lang: PublicLang
}) {
  const navigate = useNavigate()
  const isEN = lang === 'en'
  const basePath = surface === 'app' ? '/panduan' : '/bantuan'
  const topics = useMemo(() => getHelpTopics(lang), [lang])
  const currentIndex = topics.findIndex((item) => item.slug === slug)
  const topic = currentIndex >= 0 ? topics[currentIndex] : undefined
  const prevTopic = currentIndex > 0 ? topics[currentIndex - 1] : null
  const nextTopic =
    currentIndex >= 0 && currentIndex < topics.length - 1 ? topics[currentIndex + 1] : null

  const blocks = useMemo(() => (topic ? parseMarkdown(topic.contentMd) : []), [topic])
  const outline = useMemo(() => outlineFromBlocks(blocks), [blocks])
  const renderMarkdownLink = useHelpMarkdownLink(basePath, surface)

  if (!topic) return <HelpUnknownTopic surface={surface} lang={lang} />

  return (
    <div
      className={cn(
        surface === 'public' ? 'bg-secondary/40 text-foreground' : 'text-foreground',
      )}
    >
      <div
        className={cn(
          'mx-auto w-full',
          surface === 'public'
            ? 'max-w-6xl px-4 pt-8 pb-20 sm:px-6 sm:pt-12 sm:pb-24'
            : 'max-w-6xl pb-12',
        )}
      >
        {/* Breadcrumb & Switcher Mobile */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <nav
            aria-label={isEN ? 'Breadcrumb' : 'Jejak navigasi'}
            className="text-[13px] text-muted-foreground"
          >
            <ol className="flex flex-wrap items-center gap-1">
              {surface === 'public' && (
                <>
                  <li>
                    <Link
                      to="/"
                      className="inline-flex min-h-[36px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
                    >
                      {isEN ? 'Home' : 'Beranda'}
                    </Link>
                  </li>
                  <li aria-hidden="true">/</li>
                </>
              )}
              <li>
                <Link
                  to={basePath}
                  className="inline-flex min-h-[36px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
                >
                  {isEN ? 'Help Center' : 'Pusat Bantuan'}
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page" className="px-1.5 font-medium text-foreground">
                {topic.title}
              </li>
            </ol>
          </nav>

          {/* Switcher topik khusus mobile & tablet */}
          <div className="lg:hidden">
            <label htmlFor="pilih-topik-mobile" className="sr-only">
              {isEN ? 'Switch guide topic' : 'Pindah ke topik panduan lain'}
            </label>
            <select
              id="pilih-topik-mobile"
              value={topic.slug}
              onChange={(event) => navigate(`${basePath}/${event.target.value}`)}
              className="min-h-[42px] w-full rounded-xl border border-input bg-card px-3.5 py-2 text-[13.5px] font-medium text-foreground sm:w-auto"
            >
              {topics.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-6 grid gap-8 lg:grid-cols-12 lg:gap-10">
          {/* Sidebar Desktop: Daftar Isi & Daftar Topik */}
          <aside className="hidden lg:col-span-3 lg:block">
            <div className="sticky top-20 space-y-8">
              <HelpToc outline={outline} lang={lang} />

              <nav aria-label={isEN ? 'All help guides' : 'Semua topik bantuan'}>
                <p className="text-[12px] font-semibold text-foreground">
                  {isEN ? 'All guides' : 'Semua panduan'}
                </p>
                <ul className="mt-2.5 space-y-0.5">
                  {topics.map((item) => {
                    const active = item.slug === slug
                    return (
                      <li key={item.slug}>
                        <Link
                          to={`${basePath}/${item.slug}`}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'block rounded-lg px-2.5 py-2 text-[13px] leading-snug transition-colors',
                            active
                              ? 'bg-secondary font-semibold text-foreground'
                              : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
                          )}
                        >
                          {item.title}
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </nav>
            </div>
          </aside>

          {/* Konten Utama Artikel — min-w-0 mencegah tabel meluaskan kolom grid di mobile */}
          <article className="min-w-0 lg:col-span-9">
            <div className="rounded-2xl border border-border bg-card px-5 py-7 sm:px-9 sm:py-9">
              <header className="border-b border-border pb-6">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 font-medium text-foreground tabular">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {isEN ? `${topic.readMinutes} min read` : `Bacaan ${topic.readMinutes} menit`}
                  </span>
                  {topic.menuPath && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-0.5 text-muted-foreground">
                      <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {topic.menuPath}
                    </span>
                  )}
                </div>

                <h1 className="mt-3.5 text-balance text-[26px] font-semibold leading-tight tracking-[-0.02em] text-foreground sm:text-[32px]">
                  {topic.title}
                </h1>
                <p className="mt-2.5 max-w-[68ch] text-pretty text-[15px] leading-relaxed text-muted-foreground">
                  {topic.summary}
                </p>

                {topic.appRoute && topic.appActionLabel && (
                  <div className="mt-4">
                    {surface === 'app' ? (
                      <Link
                        to={topic.appRoute}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-[13px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                      >
                        {topic.appActionLabel}
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    ) : (
                      <a
                        href={`/app${topic.appRoute}`}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-3.5 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary"
                      >
                        {topic.appActionLabel}
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                )}
              </header>

              {/* Ringkasan poin utama (background tint lembut tanpa border kartu ganda) */}
              {topic.highlights.length > 0 && (
                <div className="mt-6 max-w-[68ch] rounded-xl bg-secondary/50 p-4 sm:p-5">
                  <p className="text-[13px] font-semibold text-foreground">
                    {isEN ? 'What you will learn' : 'Yang akan Anda pelajari'}
                  </p>
                  <ul className="mt-2.5 space-y-2">
                    {topic.highlights.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-foreground/85"
                      >
                        <Check
                          className="mt-1 h-3.5 w-3.5 shrink-0 text-foreground"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Daftar isi mobile dengan target sentuh nyaman */}
              {outline.length > 0 && (
                <details className="mt-5 border-y border-border lg:hidden">
                  <summary className="flex min-h-[46px] cursor-pointer list-none items-center justify-between py-3 text-[13.5px] font-semibold text-foreground">
                    <span>{isEN ? 'Jump to section' : 'Lompat ke bagian'}</span>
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

              {/* Sub-tutorial khusus per broker pada halaman Akun Broker & Konektor */}
              {topic.slug === 'akun-broker' && (
                <BrokerDirectorySection basePath={basePath} lang={lang} />
              )}

              <MarkdownView
                source={topic.contentMd}
                blocks={blocks}
                lang={lang}
                tone="adaptive"
                proseWidth="reading"
                renderLink={renderMarkdownLink}
                renderPreview={(id, key) => <GuideUiPreview key={key} id={id} lang={lang} />}
                className="mt-8"
              />

              {/* Navigasi Panduan Sebelumnya & Berikutnya */}
              {(prevTopic || nextTopic) && (
                <nav
                  aria-label={isEN ? 'Adjacent guides' : 'Panduan sebelumnya dan berikutnya'}
                  className="mt-10 grid gap-3 border-t border-border pt-6 sm:grid-cols-2"
                >
                  {prevTopic ? (
                    <Link
                      to={`${basePath}/${prevTopic.slug}`}
                      className="group flex flex-col justify-between rounded-xl border border-border bg-secondary/30 p-4 transition-colors hover:border-foreground/40 hover:bg-secondary/60"
                    >
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                        <ArrowLeft
                          className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5"
                          aria-hidden="true"
                        />
                        {isEN ? 'Previous' : 'Sebelumnya'}
                      </span>
                      <span className="mt-1 text-[14.5px] font-semibold text-foreground">
                        {prevTopic.title}
                      </span>
                    </Link>
                  ) : (
                    <div className="hidden sm:block" />
                  )}

                  {nextTopic && (
                    <Link
                      to={`${basePath}/${nextTopic.slug}`}
                      className="group flex flex-col justify-between rounded-xl border border-border bg-secondary/30 p-4 text-left transition-colors hover:border-foreground/40 hover:bg-secondary/60 sm:items-end sm:text-right"
                    >
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                        {isEN ? 'Next' : 'Berikutnya'}
                        <ArrowRight
                          className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </span>
                      <span className="mt-1 text-[14.5px] font-semibold text-foreground">
                        {nextTopic.title}
                      </span>
                    </Link>
                  )}
                </nav>
              )}

              {/* Footer Dukungan */}
              <div className="mt-6 flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[13.5px] text-muted-foreground">
                  {isEN
                    ? 'Still have questions about this guide?'
                    : 'Masih ada bagian yang belum jelas dari panduan ini?'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to={basePath}
                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-border px-3.5 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary"
                  >
                    {isEN ? 'All topics' : 'Semua panduan'}
                  </Link>
                  <a
                    href="mailto:dukungan@rekavia.com"
                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg bg-primary px-3.5 py-2 text-[13px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    {isEN ? 'Contact support' : 'Hubungi dukungan'}
                  </a>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </div>
  )
}

function BrokerSearchRow({
  guide,
  basePath,
  snippet,
  lang,
}: {
  guide: BrokerSubGuide
  basePath: string
  snippet: string | null
  lang: PublicLang
}) {
  const isEN = lang === 'en'

  return (
    <Link
      to={`${basePath}/akun-broker/${guide.slug}`}
      className="group flex items-start gap-4 px-5 py-4 transition-colors hover:bg-secondary/45 sm:items-center"
    >
      <BrokerLogoTile brokerType={guide.brokerType} size="md" />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="text-[15px] font-semibold text-foreground">
            {isEN ? `Connect ${guide.name}` : `Koneksi ${guide.name}`}
          </h3>
          <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            {isEN ? 'Broker guide' : 'Panduan broker'}
          </span>
          <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground tabular">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {isEN ? `${guide.readMinutes} min` : `${guide.readMinutes} menit`}
          </span>
        </div>
        <p className="mt-1 max-w-[70ch] text-[13.5px] leading-relaxed text-muted-foreground">
          {guide.summary}
        </p>
        {snippet && (
          <p className="mt-2 rounded-lg bg-secondary/70 px-3 py-1.5 text-[12.5px] leading-relaxed text-foreground/85">
            {snippet}
          </p>
        )}
      </div>

      <span className="mt-1 hidden shrink-0 items-center gap-1 text-[13px] font-medium text-muted-foreground transition-colors group-hover:text-foreground sm:mt-0 sm:inline-flex">
        {isEN ? 'Read' : 'Baca'}
        <ArrowRight
          className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </span>
    </Link>
  )
}

/** Daftar sub-tutorial broker dikelompokkan Forex/Gold/Indices dan Crypto Futures. */
function BrokerDirectorySection({
  basePath,
  lang,
}: {
  basePath: string
  lang: PublicLang
}) {
  const isEN = lang === 'en'
  const groups = useMemo(() => getBrokerGroups(lang), [lang])
  const guides = useMemo(() => getBrokerGuides(lang), [lang])

  return (
    <section
      aria-labelledby="pilih-panduan-broker"
      className="mt-8 space-y-6 border-b border-border pb-8"
    >
      <div>
        <h2
          id="pilih-panduan-broker"
          className="text-[19px] font-semibold tracking-[-0.015em] text-foreground sm:text-[20px]"
        >
          {isEN ? 'Choose your broker setup guide' : 'Pilih panduan koneksi sesuai broker Anda'}
        </h2>
        <p className="mt-1.5 max-w-[68ch] text-[14px] leading-relaxed text-muted-foreground">
          {isEN
            ? 'Open the platform you trade on for exact step-by-step instructions from preparation to live verification.'
            : 'Pilih platform broker yang Anda pakai untuk melihat panduan langkah demi langkah dari persiapan sampai status terhubung.'}
        </p>
      </div>

      <div className="space-y-5">
        {groups.map((group) => {
          const items = guides.filter((item) => item.group === group.id)
          if (items.length === 0) return null

          return (
            <div key={group.id}>
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between">
                <h3 className="text-[14px] font-semibold text-foreground">{group.title}</h3>
                <p className="text-[12.5px] text-muted-foreground">{group.description}</p>
              </div>
              <div className="mt-2.5 divide-y divide-border border-y border-border">
                {items.map((guide) => (
                  <Link
                    key={guide.slug}
                    to={`${basePath}/akun-broker/${guide.slug}`}
                    className="group flex items-center gap-3.5 px-2 py-3.5 transition-colors hover:bg-secondary/50 sm:px-3"
                  >
                    <BrokerLogoTile brokerType={guide.brokerType} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-[14.5px] font-semibold text-foreground">
                          {guide.name}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground tabular">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {isEN ? `${guide.readMinutes} min` : `${guide.readMinutes} menit`}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
                        {guide.methodLabel}
                      </p>
                    </div>
                    <span className="hidden shrink-0 items-center gap-1 text-[12.5px] font-medium text-muted-foreground transition-colors group-hover:text-foreground sm:inline-flex">
                      {isEN ? 'Open guide' : 'Buka panduan'}
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** Halaman detail sub-tutorial untuk satu broker tertentu (`/panduan/akun-broker/:broker`). */
function BrokerSubGuideView({
  subSlug,
  surface,
  lang,
}: {
  subSlug: string
  surface: HelpSurface
  lang: PublicLang
}) {
  const navigate = useNavigate()
  const isEN = lang === 'en'
  const basePath = surface === 'app' ? '/panduan' : '/bantuan'
  const guides = useMemo(() => getBrokerGuides(lang), [lang])
  const guide = useMemo(() => findBrokerGuide(lang, subSlug), [lang, subSlug])
  const currentIndex = guide ? guides.findIndex((item) => item.slug === guide.slug) : -1
  const prevGuide = currentIndex > 0 ? guides[currentIndex - 1] : null
  const nextGuide =
    currentIndex >= 0 && currentIndex < guides.length - 1 ? guides[currentIndex + 1] : null

  const blocks = useMemo(() => (guide ? parseMarkdown(guide.contentMd) : []), [guide])
  const outline = useMemo(() => outlineFromBlocks(blocks), [blocks])
  const renderMarkdownLink = useHelpMarkdownLink(basePath, surface)

  if (!guide) return <HelpUnknownTopic surface={surface} lang={lang} />

  return (
    <div
      className={cn(
        surface === 'public' ? 'bg-secondary/40 text-foreground' : 'text-foreground',
      )}
    >
      <div
        className={cn(
          'mx-auto w-full',
          surface === 'public'
            ? 'max-w-6xl px-4 pt-8 pb-20 sm:px-6 sm:pt-12 sm:pb-24'
            : 'max-w-6xl pb-12',
        )}
      >
        {/* Breadcrumb 3 tingkat & Switcher Mobile */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <nav
            aria-label={isEN ? 'Breadcrumb' : 'Jejak navigasi'}
            className="text-[13px] text-muted-foreground"
          >
            <ol className="flex flex-wrap items-center gap-1">
              {surface === 'public' && (
                <>
                  <li>
                    <Link
                      to="/"
                      className="inline-flex min-h-[36px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
                    >
                      {isEN ? 'Home' : 'Beranda'}
                    </Link>
                  </li>
                  <li aria-hidden="true">/</li>
                </>
              )}
              <li>
                <Link
                  to={basePath}
                  className="inline-flex min-h-[36px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
                >
                  {isEN ? 'Help Center' : 'Pusat Bantuan'}
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li>
                <Link
                  to={`${basePath}/akun-broker`}
                  className="inline-flex min-h-[36px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
                >
                  {isEN ? 'Broker Accounts & Connectors' : 'Akun Broker & Konektor'}
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page" className="px-1.5 font-medium text-foreground">
                {guide.name}
              </li>
            </ol>
          </nav>

          <div className="lg:hidden">
            <label htmlFor="pilih-broker-mobile" className="sr-only">
              {isEN ? 'Switch broker guide' : 'Pilih panduan broker lain'}
            </label>
            <select
              id="pilih-broker-mobile"
              value={guide.slug}
              onChange={(event) => {
                const value = event.target.value
                if (value === '__overview__') navigate(`${basePath}/akun-broker`)
                else navigate(`${basePath}/akun-broker/${value}`)
              }}
              className="min-h-[42px] w-full rounded-xl border border-input bg-card px-3.5 py-2 text-[13.5px] font-medium text-foreground sm:w-auto"
            >
              <option value="__overview__">
                {isEN ? '← All Broker Guides' : '← Ringkasan Akun Broker'}
              </option>
              {guides.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-6 grid gap-8 lg:grid-cols-12 lg:gap-10">
          {/* Sidebar Desktop: Daftar Isi & Daftar 6 Broker */}
          <aside className="hidden lg:col-span-3 lg:block">
            <div className="sticky top-20 space-y-8">
              <HelpToc outline={outline} lang={lang} />

              <nav aria-label={isEN ? 'Broker connection guides' : 'Panduan koneksi per broker'}>
                <p className="text-[12px] font-semibold text-foreground">
                  {isEN ? 'Broker guides' : 'Panduan per broker'}
                </p>
                <ul className="mt-2.5 space-y-0.5">
                  <li>
                    <Link
                      to={`${basePath}/akun-broker`}
                      className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[13px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
                    >
                      <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {isEN ? 'Broker overview' : 'Ringkasan Akun Broker'}
                    </Link>
                  </li>
                  {guides.map((item) => {
                    const active = item.slug === guide.slug
                    return (
                      <li key={item.slug}>
                        <Link
                          to={`${basePath}/akun-broker/${item.slug}`}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'block rounded-lg px-2.5 py-2 text-[13px] leading-snug transition-colors',
                            active
                              ? 'bg-secondary font-semibold text-foreground'
                              : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
                          )}
                        >
                          {item.name}
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </nav>
            </div>
          </aside>

          {/* Konten Sub-Tutorial Broker — min-w-0 mencegah overflow horizontal di mobile */}
          <article className="min-w-0 lg:col-span-9">
            <div className="rounded-2xl border border-border bg-card px-5 py-7 sm:px-9 sm:py-9">
              <header className="border-b border-border pb-6">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 font-medium text-foreground tabular">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {isEN ? `${guide.readMinutes} min read` : `Bacaan ${guide.readMinutes} menit`}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-0.5 text-muted-foreground">
                    <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {guide.menuPath}
                  </span>
                </div>

                <div className="mt-4 flex items-center gap-3.5">
                  <BrokerLogoTile brokerType={guide.brokerType} size="lg" />
                  <h1 className="text-balance text-[24px] font-semibold leading-tight tracking-[-0.02em] text-foreground sm:text-[30px]">
                    {isEN ? `Connect ${guide.name}` : `Cara Menghubungkan ${guide.name}`}
                  </h1>
                </div>

                <p className="mt-3 max-w-[68ch] text-pretty text-[15px] leading-relaxed text-muted-foreground">
                  {guide.summary}
                </p>

                <div className="mt-4 flex flex-wrap gap-2">
                  {surface === 'app' ? (
                    <Link
                      to="/akun"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-[13px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                    >
                      {isEN ? 'Open Broker Accounts' : 'Buka Akun Broker'}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  ) : (
                    <a
                      href="/app/akun"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-3.5 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary"
                    >
                      {isEN ? 'Open Broker Accounts' : 'Buka Akun Broker'}
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </header>

              {/* Daftar Persiapan Awal (background tint lembut tanpa border kartu ganda) */}
              {guide.prerequisites.length > 0 && (
                <div className="mt-6 max-w-[68ch] rounded-xl bg-secondary/50 p-4 sm:p-5">
                  <p className="text-[13px] font-semibold text-foreground">
                    {isEN ? 'Before you start' : 'Yang perlu disiapkan'}
                  </p>
                  <ul className="mt-2.5 space-y-2">
                    {guide.prerequisites.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-foreground/85"
                      >
                        <Check
                          className="mt-1 h-3.5 w-3.5 shrink-0 text-foreground"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Daftar isi mobile */}
              {outline.length > 0 && (
                <details className="mt-5 border-y border-border lg:hidden">
                  <summary className="flex min-h-[46px] cursor-pointer list-none items-center justify-between py-3 text-[13.5px] font-semibold text-foreground">
                    <span>{isEN ? 'Jump to step' : 'Lompat ke langkah'}</span>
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
                source={guide.contentMd}
                blocks={blocks}
                lang={lang}
                tone="adaptive"
                proseWidth="reading"
                renderLink={renderMarkdownLink}
                renderPreview={(id, key) => <GuideUiPreview key={key} id={id} lang={lang} />}
                className="mt-8"
              />

              {/* Navigasi Broker Sebelumnya & Berikutnya */}
              <nav
                aria-label={isEN ? 'Adjacent broker guides' : 'Panduan broker sebelumnya dan berikutnya'}
                className="mt-10 grid gap-3 border-t border-border pt-6 sm:grid-cols-2"
              >
                {prevGuide ? (
                  <Link
                    to={`${basePath}/akun-broker/${prevGuide.slug}`}
                    className="group flex flex-col justify-between rounded-xl border border-border bg-secondary/30 p-4 transition-colors hover:border-foreground/40 hover:bg-secondary/60"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                      <ArrowLeft
                        className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5"
                        aria-hidden="true"
                      />
                      {isEN ? 'Previous broker' : 'Broker sebelumnya'}
                    </span>
                    <span className="mt-1 text-[14.5px] font-semibold text-foreground">
                      {prevGuide.name}
                    </span>
                  </Link>
                ) : (
                  <Link
                    to={`${basePath}/akun-broker`}
                    className="group flex flex-col justify-between rounded-xl border border-border bg-secondary/30 p-4 transition-colors hover:border-foreground/40 hover:bg-secondary/60"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                      <ArrowLeft
                        className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5"
                        aria-hidden="true"
                      />
                      {isEN ? 'Back to overview' : 'Kembali ke ringkasan'}
                    </span>
                    <span className="mt-1 text-[14.5px] font-semibold text-foreground">
                      {isEN ? 'Broker Accounts & Connectors' : 'Akun Broker & Konektor'}
                    </span>
                  </Link>
                )}

                {nextGuide ? (
                  <Link
                    to={`${basePath}/akun-broker/${nextGuide.slug}`}
                    className="group flex flex-col justify-between rounded-xl border border-border bg-secondary/30 p-4 text-left transition-colors hover:border-foreground/40 hover:bg-secondary/60 sm:items-end sm:text-right"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                      {isEN ? 'Next broker' : 'Broker berikutnya'}
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                    <span className="mt-1 text-[14.5px] font-semibold text-foreground">
                      {nextGuide.name}
                    </span>
                  </Link>
                ) : (
                  <Link
                    to={`${basePath}/risiko-proteksi`}
                    className="group flex flex-col justify-between rounded-xl border border-border bg-secondary/30 p-4 text-left transition-colors hover:border-foreground/40 hover:bg-secondary/60 sm:items-end sm:text-right"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                      {isEN ? 'Next step' : 'Langkah berikutnya'}
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                    <span className="mt-1 text-[14.5px] font-semibold text-foreground">
                      {isEN ? 'Risk, Sizing, & Position Protection' : 'Risiko, Lot, & Proteksi Posisi'}
                    </span>
                  </Link>
                )}
              </nav>
            </div>
          </article>
        </div>
      </div>
    </div>
  )
}

function HelpUnknownTopic({ surface, lang }: { surface: HelpSurface; lang: PublicLang }) {
  const isEN = lang === 'en'
  const basePath = surface === 'app' ? '/panduan' : '/bantuan'

  return (
    <div
      className={cn(
        surface === 'public' ? 'bg-secondary/40 text-foreground' : 'text-foreground',
      )}
    >
      <div className="mx-auto w-full max-w-2xl px-4 py-16 text-center sm:px-6">
        <h1 className="text-balance text-[24px] font-semibold tracking-tight text-foreground sm:text-[28px]">
          {isEN ? 'Guide topic not found' : 'Topik panduan tidak ditemukan'}
        </h1>
        <p className="mx-auto mt-3 max-w-md text-[14.5px] leading-relaxed text-muted-foreground">
          {isEN
            ? 'This page may have been moved or renamed. Return to the Help Center to browse all available guides.'
            : 'Halaman ini mungkin sudah dipindahkan atau berganti judul. Kembali ke Pusat Bantuan untuk melihat seluruh panduan yang tersedia.'}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            to={basePath}
            className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-primary px-4 py-2 text-[13.5px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            {isEN ? 'Back to Help Center' : 'Kembali ke Pusat Bantuan'}
          </Link>
          <a
            href="mailto:dukungan@rekavia.com"
            className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-border bg-card px-4 py-2 text-[13.5px] font-medium text-foreground transition-colors hover:bg-secondary"
          >
            dukungan@rekavia.com
          </a>
        </div>
      </div>
    </div>
  )
}
