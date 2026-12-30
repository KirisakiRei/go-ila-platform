'use client'

import { useQuery } from '@tanstack/react-query'
import { publicContentApi } from '@/lib/system-api'
import { pickLang, usePublicLang } from '@/lib/public-lang'
import { SignalOverviewCard, SignalOverviewCardSkeleton } from './SignalOverviewCards'
import { useInView } from './use-in-view'

/**
 * Ringkasan pantauan pasar untuk halaman publik.
 *
 * Menampilkan tiga instrumen utama dari strategi ILA 2.0 Daily Cycle. Bila belum
 * ada sinyal aktif, kartu tetap tampil dalam status dipantau agar grid tidak
 * terlihat rusak atau kosong.
 */

const SYMBOL_DIPANTAU = ['XAUUSD', 'EURUSD', 'NAS100'] as const

const GRID = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3'

export function SignalOverviewGrid() {
  const [lang] = usePublicLang()
  const [gridRef, gridTerlihat] = useInView<HTMLDivElement>()
  const preview = useQuery({
    queryKey: ['public', 'signal-preview'],
    queryFn: () => publicContentApi.signalPreview([...SYMBOL_DIPANTAU]),
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: false,
  })

  if (preview.isLoading) {
    return (
      <div
        className={GRID}
        aria-busy="true"
        aria-label={pickLang(lang, 'Loading market watch overview', 'Memuat ringkasan pantauan pasar')}
      >
        {SYMBOL_DIPANTAU.map((symbol) => (
          <SignalOverviewCardSkeleton key={symbol} />
        ))}
      </div>
    )
  }

  const data = preview.data
  const marketOpen = data?.market.open ?? false
  const rawMarketLabel = data?.market.label
  const marketLabel = rawMarketLabel
    ? lang === 'en'
      ? marketOpen
        ? 'Market open'
        : 'Market closed'
      : rawMarketLabel
    : pickLang(lang, 'Market schedule unavailable', 'Jadwal pasar belum tersedia')

  const items =
    data?.items && data.items.length > 0
      ? data.items
      : SYMBOL_DIPANTAU.map((symbol) => ({
          symbol,
          display_name: '',
          category: 'forex' as const,
          has_signal: false,
        }))

  return (
    <div ref={gridRef} className="space-y-3.5">
      <div className={GRID}>
        {items.map((item, i) => (
          <div
            key={item.symbol}
            style={{
              opacity: gridTerlihat ? 1 : 0,
              transform: gridTerlihat ? 'translateY(0)' : 'translateY(6px)',
              transition: `opacity var(--motion-enter) var(--ease-out) ${i * 60}ms, transform var(--motion-enter) var(--ease-out) ${i * 60}ms`,
            }}
          >
            <SignalOverviewCard
              item={item}
              marketOpen={marketOpen}
              marketLabel={marketLabel}
            />
          </div>
        ))}
      </div>

      <p className="text-[12px] text-[#71717a]">
        {pickLang(
          lang,
          'Filtered to ILA 2.0 Daily Cycle and refreshed every 60 seconds. Full trade parameters are available in the dashboard.',
          'Menampilkan arah ILA 2.0 Daily Cycle, diperbarui otomatis tiap 60 detik. Parameter eksekusi lengkap tersedia di dashboard.',
        )}
      </p>
    </div>
  )
}
