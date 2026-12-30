'use client'

import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatRelativeTime } from '@/lib/format'
import { pickLang, usePublicLang, type PublicLang } from '@/lib/public-lang'
import type { PublicSignalPreviewItem } from '@/types/public-signal'

/**
 * Kartu ringkas pantauan pasar untuk halaman publik.
 *
 * Aturan yang dipegang:
 *  - Hanya arah, strategi, cycle, dan waktu. Tidak ada harga masuk, batas
 *    kerugian, maupun target.
 *  - Keadaan kosong dirancang sebersih keadaan terisi agar grid tidak melompat
 *    saat data mulai masuk.
 */

const CATEGORY_LABEL_ID: Record<string, string> = {
  forex: 'Forex',
  indices: 'Indeks',
  commodity: 'Logam & Komoditas',
  crypto: 'Kripto',
}

const CATEGORY_LABEL_EN: Record<string, string> = {
  forex: 'Forex',
  indices: 'Indices',
  commodity: 'Metals & Commodities',
  crypto: 'Crypto',
}

const INSTRUMENT_NAME_ID: Record<string, string> = {
  XAUUSD: 'Emas vs Dolar AS',
  EURUSD: 'Euro vs Dolar AS',
  NAS100: 'Indeks Teknologi AS',
  USTEC: 'Indeks Teknologi AS',
}

const INSTRUMENT_NAME_EN: Record<string, string> = {
  XAUUSD: 'Gold vs US Dollar',
  EURUSD: 'Euro vs US Dollar',
  NAS100: 'US Tech Index',
  USTEC: 'US Tech Index',
}

type Arah = 'bullish' | 'bearish' | 'unknown'

function arahDari(direction: string | undefined): Arah {
  const nilai = (direction ?? '').toUpperCase()
  if (nilai === 'BULLISH' || nilai === 'BUY' || nilai === 'LONG') return 'bullish'
  if (nilai === 'BEARISH' || nilai === 'SELL' || nilai === 'SHORT') return 'bearish'
  return 'unknown'
}

function isDailyCycleTimeframe(htf?: string, ltf?: string): boolean {
  const h = (htf ?? '').toUpperCase()
  const l = (ltf ?? '').toUpperCase()
  return (h === 'H4' || h === '4H') && (l === 'M15' || l === '15M')
}

const ARAH_TAMPILAN: Record<
  Arah,
  {
    labelEn: string
    labelId: string
    icon: typeof ArrowUpRight
    pillClass: string
    textClass: string
    iconClass: string
  }
> = {
  bullish: {
    labelEn: 'Bullish bias',
    labelId: 'Bullish bias',
    icon: ArrowUpRight,
    pillClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    textClass: 'text-emerald-700',
    iconClass: 'text-emerald-600',
  },
  bearish: {
    labelEn: 'Bearish bias',
    labelId: 'Bearish bias',
    icon: ArrowDownRight,
    pillClass: 'border-rose-200 bg-rose-50 text-rose-700',
    textClass: 'text-rose-700',
    iconClass: 'text-rose-600',
  },
  unknown: {
    labelEn: 'No active bias',
    labelId: 'Belum ada arah',
    icon: Minus,
    pillClass: 'border-zinc-200 bg-zinc-50 text-[#52525b]',
    textClass: 'text-[#09090b]',
    iconClass: 'text-[#71717a]',
  },
}

function StatusPill({
  hasSignal,
  marketOpen,
  pillClass,
  lang,
}: {
  hasSignal: boolean
  marketOpen: boolean
  pillClass: string
  lang: PublicLang
}) {
  const style = !marketOpen
    ? 'border-zinc-200 bg-zinc-50 text-[#71717a]'
    : hasSignal
      ? pillClass
      : 'border-zinc-200 bg-zinc-50 text-[#52525b]'

  const text = !marketOpen
    ? pickLang(lang, 'Market closed', 'Pasar tutup')
    : hasSignal
      ? pickLang(lang, 'Active Signal', 'Sinyal Aktif')
      : pickLang(lang, 'Watching', 'Dipantau')

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium',
        style,
      )}
    >
      {text}
    </span>
  )
}

export function SignalOverviewCard({
  item,
  marketOpen,
  marketLabel,
  now,
}: {
  item: PublicSignalPreviewItem
  marketOpen: boolean
  marketLabel: string
  now?: Date
}) {
  const [lang] = usePublicLang()
  const instrumentMap = lang === 'en' ? INSTRUMENT_NAME_EN : INSTRUMENT_NAME_ID
  const categoryMap = lang === 'en' ? CATEGORY_LABEL_EN : CATEGORY_LABEL_ID
  const nama = instrumentMap[item.symbol] ?? item.display_name ?? item.symbol
  const kategori = categoryMap[item.category] ?? item.display_name ?? ''

  const sinyal = item.has_signal ? item.signal : undefined
  const arah = arahDari(sinyal?.direction)
  const tampilan = ARAH_TAMPILAN[arah]
  const Icon = tampilan.icon

  const rentang = sinyal?.htf && sinyal?.ltf ? `${sinyal.htf} / ${sinyal.ltf}` : null
  const strategyLabel = sinyal?.strategy?.trim() || 'ILA 2.0'
  const cycleLabel =
    sinyal?.cycle?.trim() ||
    (isDailyCycleTimeframe(sinyal?.htf, sinyal?.ltf) ? 'Daily Cycle' : rentang)
  const umur = sinyal ? formatRelativeTime(sinyal.published_at, now, lang) : null

  return (
    <article className="hover-lift flex h-full flex-col rounded-xl border border-zinc-200 bg-white p-5 transition-colors hover:border-zinc-300">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[17px] font-semibold leading-tight tracking-tight text-[#09090b]">
            {item.symbol}
          </h3>
          <p className="mt-1 truncate text-[12.5px] text-[#71717a]">
            {nama}
            {kategori && <span className="text-zinc-400"> · {kategori}</span>}
          </p>
        </div>
        <StatusPill
          hasSignal={Boolean(sinyal)}
          marketOpen={marketOpen}
          pillClass={tampilan.pillClass}
          lang={lang}
        />
      </header>

      <div className="mt-5 flex min-h-[78px] flex-col justify-center border-t border-zinc-100 pt-4">
        {sinyal ? (
          <>
            <div className="flex items-center gap-2">
              <Icon
                className={cn('h-4 w-4 shrink-0', tampilan.iconClass)}
                aria-hidden="true"
                strokeWidth={2.25}
              />
              <p
                className={cn(
                  'text-[16px] font-semibold leading-tight tracking-tight',
                  tampilan.textClass,
                )}
              >
                {pickLang(lang, tampilan.labelEn, tampilan.labelId)}
              </p>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#52525b]">
              <span className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-medium text-[#18181b]">
                {strategyLabel}
              </span>
              {cycleLabel && (
                <span className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-medium text-[#3f3f46]">
                  {cycleLabel}
                </span>
              )}
              {rentang && cycleLabel !== rentang && (
                <span className="font-mono text-[11px] text-[#71717a]">{rentang}</span>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="text-[15px] font-semibold leading-tight tracking-tight text-[#09090b]">
              {pickLang(lang, 'Monitoring structure', 'Sedang dipantau')}
            </p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Waiting for ILA 2.0 Daily Cycle confirmation.',
                'Menunggu konfirmasi struktur ILA 2.0 Daily Cycle.',
              )}
            </p>
          </>
        )}
      </div>

      <footer className="mt-5 flex items-center justify-between gap-3 border-t border-zinc-100 pt-3.5 text-[12px] text-[#71717a]">
        <span className="truncate font-medium text-[#3f3f46]">
          {umur
            ? pickLang(lang, `Updated ${umur}`, `Update ${umur}`)
            : pickLang(lang, 'Waiting confirmation', 'Menunggu konfirmasi')}
        </span>
        <span className="shrink-0 text-[#71717a]">{marketLabel}</span>
      </footer>
    </article>
  )
}

export function SignalOverviewCardSkeleton() {
  return (
    <div
      className="flex h-full flex-col rounded-xl border border-zinc-200 bg-white p-5"
      aria-hidden="true"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="h-4 w-20 animate-pulse rounded bg-zinc-200" />
          <div className="mt-2 h-3 w-32 animate-pulse rounded bg-zinc-100" />
        </div>
        <div className="h-5 w-16 animate-pulse rounded bg-zinc-100" />
      </div>
      <div className="mt-5 min-h-[78px] border-t border-zinc-100 pt-4">
        <div className="h-4 w-36 animate-pulse rounded bg-zinc-200" />
        <div className="mt-2.5 h-4 w-32 animate-pulse rounded bg-zinc-100" />
      </div>
      <div className="mt-5 flex items-center justify-between border-t border-zinc-100 pt-3.5">
        <div className="h-3 w-24 animate-pulse rounded bg-zinc-100" />
        <div className="h-3 w-16 animate-pulse rounded bg-zinc-100" />
      </div>
    </div>
  )
}
