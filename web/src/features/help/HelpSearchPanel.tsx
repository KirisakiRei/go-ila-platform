'use client'

import { useEffect, useRef, type KeyboardEvent } from 'react'
import { Link, useNavigate } from '@/lib/router-compat'
import {
  ArrowRight,
  ChevronDown,
  Clock,
  CornerDownLeft,
  Hash,
  HelpCircle,
  Search,
  X,
} from 'lucide-react'
import { BrokerLogoTile } from '@/features/accounts/components/BrokerLogo'
import type { PublicLang } from '@/lib/public-lang'
import { cn } from '@/lib/utils'
import { MarkdownView } from '@/views/public/legal/MarkdownView'
import {
  POPULAR_SEARCH_CHIPS,
  splitHighlightSegments,
  type HelpSearchOutput,
  type SearchResultKind,
  type UnifiedHelpResult,
} from './helpSearch'

export type SearchFilterTab = 'all' | SearchResultKind

/** Menyorot potongan teks yang cocok dengan query pencarian secara halus dan kontras. */
export function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  const segments = splitHighlightSegments(text, terms)
  return (
    <>
      {segments.map((seg, idx) =>
        seg.match ? (
          <mark
            key={idx}
            className="rounded-sm bg-amber-500/20 px-0.5 font-medium text-foreground dark:bg-amber-400/25"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        ),
      )}
    </>
  )
}

/**
 * Komponen input pencarian Pusat Bantuan dengan shortcut `/` / `⌘K`,
 * navigasi keyboard instan (0ms), dan chip kata kunci populer.
 */
export function HelpSearchBar({
  query,
  onQueryChange,
  onPickChip,
  lang,
  statusText,
  activeIndex,
  visibleResults,
  onActiveIndexChange,
}: {
  query: string
  onQueryChange: (next: string) => void
  onPickChip?: (chip: string) => void
  lang: PublicLang
  statusText: string
  activeIndex: number
  visibleResults: UnifiedHelpResult[]
  onActiveIndexChange: (next: number) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const isEN = lang === 'en'
  const isSearching = query.trim() !== ''
  const chips = POPULAR_SEARCH_CHIPS[lang]

  // Fokus cepat dengan `/` atau Cmd/Ctrl+K saat tidak sedang mengetik di field lain
  useEffect(() => {
    const onGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable)

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
        return
      }
      if (!isEditable && event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onGlobalKeyDown)
    return () => window.removeEventListener('keydown', onGlobalKeyDown)
  }, [])

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (isSearching) {
        event.preventDefault()
        onQueryChange('')
        onActiveIndexChange(-1)
      }
      return
    }
    if (!isSearching || visibleResults.length === 0) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      onActiveIndexChange(activeIndex < visibleResults.length - 1 ? activeIndex + 1 : 0)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      onActiveIndexChange(activeIndex > 0 ? activeIndex - 1 : visibleResults.length - 1)
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      const selected = visibleResults[activeIndex]
      if (!selected) return
      const targetHref = selected.sectionHref ?? selected.href
      if (targetHref) {
        event.preventDefault()
        navigate(targetHref)
      }
    }
  }

  return (
    <div className="space-y-2.5">
      <label htmlFor="cari-bantuan" className="sr-only">
        {isEN ? 'Search guides and FAQs' : 'Cari panduan dan pertanyaan umum'}
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          id="cari-bantuan"
          type="text"
          role="searchbox"
          inputMode="search"
          autoComplete="off"
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value)
            onActiveIndexChange(-1)
          }}
          onKeyDown={handleInputKeyDown}
          placeholder={
            isEN
              ? 'Search Telegram, MT5, Break Even, Initial Equity...'
              : 'Cari Telegram, MT5, Break Even, Equity Awal...'
          }
          className="min-h-[46px] w-full rounded-xl border border-input bg-card py-2.5 pl-10 pr-12 text-[14px] text-foreground transition-colors placeholder:text-muted-foreground focus-visible:border-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35"
        />
        {isSearching ? (
          <button
            type="button"
            onClick={() => {
              onQueryChange('')
              onActiveIndexChange(-1)
              inputRef.current?.focus()
            }}
            aria-label={isEN ? 'Clear search' : 'Hapus pencarian'}
            className="press absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-border bg-secondary/70 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground sm:inline-block"
          >
            /
          </kbd>
        )}
      </div>

      {/* Saran kata kunci populer saat kolom kosong — maksimal 3 agar selalu 1 baris */}
      {!isSearching && (
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          <span className="mr-0.5 shrink-0 text-[12px] text-muted-foreground">
            {isEN ? 'Popular:' : 'Populer:'}
          </span>
          {chips.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => {
                if (onPickChip) onPickChip(chip)
                else onQueryChange(chip)
                onActiveIndexChange(-1)
                inputRef.current?.focus()
              }}
              className="press inline-flex min-h-[28px] shrink-0 items-center whitespace-nowrap rounded-full border border-border bg-card px-2.5 py-0.5 text-[12px] font-medium text-muted-foreground hover:border-foreground/35 hover:bg-secondary/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      <p aria-live="polite" className="min-h-[18px] text-[12.5px] text-muted-foreground tabular">
        {statusText}
      </p>
    </div>
  )
}

/**
 * Daftar hasil pencarian terpadu (Panduan Utama, Panduan Broker, FAQ)
 * lengkap dengan filter kategori, highlight kata kunci, dan deep-link sub-bagian.
 */
export function HelpSearchResults({
  output,
  filter,
  onFilterChange,
  activeIndex,
  onReset,
  onPickSuggestion,
  lang,
}: {
  output: HelpSearchOutput
  filter: SearchFilterTab
  onFilterChange: (tab: SearchFilterTab) => void
  activeIndex: number
  onReset: () => void
  onPickSuggestion: (term: string) => void
  lang: PublicLang
}) {
  const isEN = lang === 'en'
  const filteredResults =
    filter === 'all'
      ? output.results
      : output.results.filter((item) => item.kind === filter)

  const filterTabs: { id: SearchFilterTab; label: string; count: number }[] = [
    { id: 'all', label: isEN ? 'All' : 'Semua', count: output.counts.all },
    { id: 'topic', label: isEN ? 'Guides' : 'Panduan', count: output.counts.topic },
    { id: 'broker', label: isEN ? 'Brokers' : 'Koneksi Broker', count: output.counts.broker },
    { id: 'faq', label: 'FAQ', count: output.counts.faq },
  ]

  return (
    <section aria-labelledby="hasil-pencarian-topik" className="mt-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <h2
            id="hasil-pencarian-topik"
            className="text-[16px] font-semibold tracking-tight text-foreground"
          >
            {isEN ? 'Search results' : 'Hasil pencarian'}
          </h2>
          {output.counts.all > 0 && (
            <span className="hidden items-center gap-1 text-[12px] text-muted-foreground sm:inline-flex">
              <span>·</span>
              <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
              <span>{isEN ? 'Use ↑↓ and Enter' : 'Pakai ↑↓ lalu Enter'}</span>
            </span>
          )}
        </div>

        {/* Filter jenis hasil */}
        {output.counts.all > 0 && (
          <div
            role="tablist"
            aria-label={isEN ? 'Filter search results' : 'Saring hasil pencarian'}
            className="flex flex-wrap items-center gap-1.5"
          >
            {filterTabs.map((tab) => {
              if (tab.id !== 'all' && tab.count === 0) return null
              const selected = filter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onFilterChange(tab.id)}
                  className={cn(
                    'press inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card text-muted-foreground hover:border-foreground/35 hover:text-foreground',
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cn(
                      'text-[11.5px] tabular',
                      selected ? 'text-background/80' : 'text-muted-foreground',
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {filteredResults.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-border bg-card p-6">
          <p className="text-[14.5px] font-medium text-foreground">
            {isEN
              ? `No exact match for "${output.query.trim()}".`
              : `Belum ditemukan topik untuk "${output.query.trim()}".`}
          </p>
          <p className="mt-1.5 text-[13.5px] text-muted-foreground">
            {isEN
              ? 'Try shorter keywords or pick one of the popular topics below.'
              : 'Coba gunakan kata kunci yang lebih singkat atau pilih topik populer di bawah ini.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {POPULAR_SEARCH_CHIPS[lang].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => onPickSuggestion(chip)}
                className="press inline-flex min-h-[34px] items-center rounded-full border border-border bg-secondary/50 px-3 py-1 text-[12.5px] font-medium text-foreground hover:bg-secondary"
              >
                {chip}
              </button>
            ))}
            <button
              type="button"
              onClick={onReset}
              className="inline-flex min-h-[34px] items-center rounded-full px-3 py-1 text-[12.5px] font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              {isEN ? 'Reset search' : 'Reset pencarian'}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {filteredResults.map((item, idx) => (
            <UnifiedResultRow
              key={item.id}
              item={item}
              terms={output.highlightTerms}
              isKeyboardActive={idx === activeIndex}
              lang={lang}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function UnifiedResultRow({
  item,
  terms,
  isKeyboardActive,
  lang,
}: {
  item: UnifiedHelpResult
  terms: string[]
  isKeyboardActive: boolean
  lang: PublicLang
}) {
  const isEN = lang === 'en'

  // FAQ dirender sebagai accordion inline agar user langsung dapat jawabannya tanpa pindah halaman
  if (item.kind === 'faq' && item.faq) {
    return (
      <details
        className={cn(
          'group',
          // Navigasi keyboard instan: tanpa transition duration pada highlight aktif
          isKeyboardActive && 'bg-secondary/60',
        )}
      >
        <summary className="flex min-h-[58px] cursor-pointer list-none items-start gap-4 px-5 py-4 text-left hover:bg-secondary/45 focus-visible:bg-secondary/50 sm:items-center">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-foreground sm:mt-0">
            <HelpCircle className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-[15px] font-semibold text-foreground">
                <HighlightText text={item.title} terms={terms} />
              </span>
              <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                FAQ · {item.metaLabel}
              </span>
            </div>
            {item.snippet && (
              <p className="mt-1 line-clamp-2 max-w-[72ch] text-[13px] leading-relaxed text-muted-foreground">
                <HighlightText text={item.snippet} terms={terms} />
              </p>
            )}
          </div>
          <ChevronDown
            aria-hidden="true"
            className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 sm:mt-0"
          />
        </summary>
        <div className="border-t border-border/60 bg-secondary/20 px-5 pt-3 pb-5 sm:pl-[72px]">
          <MarkdownView
            source={item.faq.answer_md}
            lang={lang}
            tone="adaptive"
            proseWidth="reading"
            className="text-[14px]"
          />
        </div>
      </details>
    )
  }

  const TopicIcon = item.topic?.icon
  const badgeText =
    item.kind === 'broker'
      ? isEN
        ? 'Broker guide'
        : 'Panduan broker'
      : isEN
        ? 'Guide'
        : 'Panduan'

  return (
    <div
      className={cn(
        'px-5 py-4 hover:bg-secondary/45',
        // Instant highlight saat pakai ↑↓ di keyboard (tanpa animasi tertunda)
        isKeyboardActive && 'bg-secondary/65',
      )}
    >
      <div className="flex items-start gap-4 sm:items-center">
        {item.broker ? (
          <BrokerLogoTile brokerType={item.broker.brokerType} size="md" />
        ) : TopicIcon ? (
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-foreground sm:mt-0">
            <TopicIcon className="h-4 w-4" aria-hidden="true" />
          </span>
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Link
              to={item.href ?? '#'}
              aria-label={item.title}
              className="text-[15px] font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <HighlightText text={item.title} terms={terms} />
            </Link>
            <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {badgeText}
            </span>
            {item.readMinutes && (
              <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground tabular">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {isEN ? `${item.readMinutes} min` : `${item.readMinutes} menit`}
              </span>
            )}
          </div>

          <p className="mt-1 max-w-[70ch] text-pretty text-[13.5px] leading-relaxed text-muted-foreground">
            <HighlightText text={item.summary} terms={terms} />
          </p>

          {item.snippet && (
            <p className="mt-2 rounded-lg bg-secondary/70 px-3 py-1.5 text-[12.5px] leading-relaxed text-foreground/85">
              <HighlightText text={item.snippet} terms={terms} />
            </p>
          )}

          {item.matchedSection && item.sectionHref && (
            <div className="mt-2">
              <Link
                to={item.sectionHref}
                aria-label={
                  isEN
                    ? `Jump to section: ${item.matchedSection.label}`
                    : `Lompat ke bagian: ${item.matchedSection.label}`
                }
                className="press inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-[12px] font-medium text-foreground hover:border-foreground/40 hover:bg-secondary/60"
              >
                <Hash className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                <span>
                  {isEN ? 'Jump to section:' : 'Lompat ke bagian:'}{' '}
                  <HighlightText text={item.matchedSection.label} terms={terms} />
                </span>
                <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              </Link>
            </div>
          )}
        </div>

        {item.href && (
          <Link
            to={item.sectionHref ?? item.href}
            tabIndex={-1}
            aria-hidden="true"
            className="mt-1 hidden shrink-0 items-center gap-1 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground sm:mt-0 sm:inline-flex"
          >
            <span>{isEN ? 'Read' : 'Baca'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        )}
      </div>
    </div>
  )
}
