import { useEffect, useMemo, useRef } from 'react'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Signal } from '@/types/api'
import {
  BIAS_FILTER_META,
  HTF_TYPE_FILTER_META,
  getCycleFilterForSlot,
  type ActiveCycleFilterBadge,
} from '../lib/cycle-filter'
import { buildIla2Timeline } from '../lib/ila2-progress'
import { mapSignalsToSlots, timeframeSlotDipantau, type TimeframeSlot } from '../lib/signal-slots'
import { SIGNAL_LABEL } from '../lib/status'

function ringkasOverview(
  slot: TimeframeSlot,
  strategy: 'ila-2.0' | 'ila-3.0',
  dipantau: boolean,
): { badge: string; badgeTone: 'ready' | 'wait' | 'off' | 'muted'; note: string } {
  if (!dipantau) {
    return { badge: 'OFF', badgeTone: 'off', note: 'Tidak dipantau' }
  }

  const sig = slot.latestSignal
  if (!sig) {
    return { badge: 'SCAN', badgeTone: 'muted', note: 'Memantau pasar...' }
  }

  if (strategy === 'ila-2.0') {
    const tl = buildIla2Timeline(sig)
    if (tl.entry.confirmed) {
      return {
        badge: 'READY',
        badgeTone: 'ready',
        note: `Entry ${sig.direction} terkonfirmasi`,
      }
    }
    if (tl.htf.state === 'invalid') {
      return { badge: 'INVALID', badgeTone: 'muted', note: 'C3 close tanpa setup' }
    }
    if (tl.ltf.state === 'active') {
      return { badge: 'WAIT CISD', badgeTone: 'wait', note: `C2 valid · ${tl.ltf.erlStatus}` }
    }
    if (sig.status === 'WAIT_HTF_CANDLE_CLOSE' || sig.htf_sweep?.sweep_in_progress) {
      return { badge: 'WAIT C2', badgeTone: 'wait', note: 'Candle C2 sedang berjalan' }
    }
    return { badge: 'WAIT C2', badgeTone: 'muted', note: 'Menunggu C2 closure' }
  }

  if (slot.status === 'READY') {
    return { badge: 'READY', badgeTone: 'ready', note: SIGNAL_LABEL[sig.status] ?? 'Siap entry' }
  }
  if (slot.status === 'WAIT_CISD') {
    return { badge: 'WAIT CISD', badgeTone: 'wait', note: SIGNAL_LABEL[sig.status] ?? 'Menunggu CISD' }
  }
  if (
    sig.status === 'WAIT_ILA3_SSMT' ||
    sig.status === 'WAIT_ILA3_MTF_REVERSAL' ||
    sig.status === 'WAIT_ILA3_MTF_FVG_RETR'
  ) {
    return { badge: 'WAIT SSMT', badgeTone: 'wait', note: SIGNAL_LABEL[sig.status] ?? 'Menunggu SSMT' }
  }
  if (slot.status === 'WAIT_SWEEP') {
    return { badge: 'WAIT HTF', badgeTone: 'muted', note: SIGNAL_LABEL[sig.status] ?? 'Pantau HTF' }
  }
  if (slot.status === 'INVALIDATED') {
    return { badge: 'INVALID', badgeTone: 'muted', note: 'Struktur batal' }
  }
  return { badge: 'SCAN', badgeTone: 'muted', note: SIGNAL_LABEL[sig.status] ?? 'Scanning' }
}

function ringkasOverviewAwam(
  slot: TimeframeSlot,
  strategy: 'ila-2.0' | 'ila-3.0',
  dipantau: boolean,
): { badge: string; badgeTone: 'ready' | 'wait' | 'off' | 'muted'; note: string } {
  const base = ringkasOverview(slot, strategy, dipantau)
  if (!dipantau) return { badge: 'Mati', badgeTone: 'off', note: 'Tidak dipantau' }
  if (base.badgeTone === 'ready') {
    const dir = slot.latestSignal?.direction
    return {
      badge: dir === 'BUY' ? 'Siap BUY' : dir === 'SELL' ? 'Siap SELL' : 'Siap Entry',
      badgeTone: 'ready',
      note: 'Siap dieksekusi sekarang',
    }
  }
  if (base.badgeTone === 'wait') {
    return {
      badge: base.badge === 'WAIT CISD' ? 'Hampir Siap' : 'Menunggu',
      badgeTone: 'wait',
      note: base.badge === 'WAIT CISD' ? 'Menunggu konfirmasi entry' : 'Menunggu konfirmasi HTF',
    }
  }
  if (base.badge === 'INVALID') {
    return { badge: 'Batal', badgeTone: 'muted', note: 'Setup sebelumnya selesai' }
  }
  return { badge: 'Pantau', badgeTone: 'muted', note: 'Memantau area harga' }
}

/**
 * CycleSelectorStrip menampilkan kartu-kartu Time Cycle yang dapat dipilih di
 * bagian atas halaman detail pair (di bawah tab metode, di atas radar & histori).
 */
export function CycleSelectorStrip({
  signals,
  strategy,
  timeframeAktif,
  cycleFilters,
  activeSlotKey,
  onSelectSlot,
  mobileCompact = false,
}: {
  signals: Signal[]
  strategy: 'ila-2.0' | 'ila-3.0'
  timeframeAktif?: Set<string> | null
  cycleFilters?: Map<string, ActiveCycleFilterBadge> | null
  activeSlotKey: string
  onSelectSlot: (key: string) => void
  mobileCompact?: boolean
}) {
  const slots = useMemo(() => {
    const signalMetode = signals.filter((s) => s.strategy_version === strategy)
    return mapSignalsToSlots(signalMetode, strategy)
  }, [signals, strategy])
  const aktif = timeframeAktif ?? null
  const slotButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map())

  useEffect(() => {
    if (!activeSlotKey) return
    const el = slotButtonRefs.current.get(activeSlotKey)
    if (!el || typeof el.scrollIntoView !== 'function') return
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      inline: 'center',
      block: 'nearest',
    })
  }, [activeSlotKey])

  return (
    <div className="relative">
      <div
        role="group"
        aria-label={strategy === 'ila-2.0' ? 'Pilih Time Cycle' : 'Pilih Siklus Timeframe'}
        className={cn(
          'flex gap-2 overflow-x-auto pb-1 pr-6 snap-x snap-mandatory scrollbar-none sm:grid sm:grid-cols-3 sm:gap-2.5 sm:overflow-visible sm:pb-0 sm:pr-0 lg:grid-cols-5',
        )}
      >
        {slots.map((slot) => {
          const dipantau = timeframeSlotDipantau(aktif, slot)
          const isActive = slot.key === activeSlotKey
          const overview = mobileCompact
            ? ringkasOverviewAwam(slot, strategy, dipantau)
            : ringkasOverview(slot, strategy, dipantau)
          const sig = dipantau ? slot.latestSignal : undefined
          const isBuy = sig?.direction === 'BUY'
          const isSell = sig?.direction === 'SELL'
          const activeFilter = dipantau ? getCycleFilterForSlot(cycleFilters, slot) : undefined

          return (
            <button
              key={slot.key}
              ref={(node) => {
                slotButtonRefs.current.set(slot.key, node)
              }}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelectSlot(slot.key)}
              className={cn(
                'group relative flex min-w-[148px] shrink-0 snap-start flex-col justify-between gap-1.5 rounded-xl border p-2.5 text-left transition-[transform,border-color,background-color] duration-150 ease-out active:scale-[0.97] sm:min-w-0 sm:gap-2 sm:p-3',
                isActive
                  ? 'border-foreground bg-card ring-1 ring-foreground shadow-sm'
                  : dipantau
                    ? overview.badgeTone === 'ready'
                      ? 'border-emerald-500/60 bg-emerald-500/[0.04] hover:border-emerald-500'
                      : 'border-border bg-card hover:border-foreground/40 hover:bg-secondary/20'
                    : 'border-dashed border-border/80 bg-secondary/15 opacity-80 hover:opacity-100 hover:border-foreground/40',
              )}
            >
              {/* Baris 1: Nama Cycle + Badge Status */}
              <div className="flex items-start justify-between gap-1.5">
                <span className="text-xs font-bold tracking-tight text-foreground leading-snug">
                  {slot.cycle ?? slot.label}
                </span>
                <span
                  className={cn(
                    'shrink-0 rounded px-1.5 py-0.5 font-mono font-bold leading-none',
                    mobileCompact ? 'text-[10.5px]' : 'text-[9.5px]',
                    overview.badgeTone === 'ready'
                      ? 'bg-emerald-700 text-white'
                      : overview.badgeTone === 'wait'
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                        : overview.badgeTone === 'off'
                          ? 'bg-secondary text-muted-foreground border border-border/70'
                          : 'bg-muted text-muted-foreground',
                  )}
                >
                  {overview.badge}
                </span>
              </div>

              {/* Baris 2: Pasangan TF + Arah */}
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-medium text-muted-foreground">
                  {slot.label}
                </span>
                {(isBuy || isSell) && (
                  <span
                    className={cn(
                      'inline-flex items-center gap-0.5 font-mono text-[11px] font-bold',
                      isBuy
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400',
                    )}
                  >
                    {isBuy ? (
                      <TrendingUp className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <TrendingDown className="h-3 w-3" aria-hidden="true" />
                    )}
                    {sig.direction}
                  </span>
                )}
              </div>

              {/* Baris 3: Ringkasan Overview + Indikator Filter Aktif (bila ada) */}
              <div className="space-y-1.5 border-t border-border/50 pt-1.5">
                {activeFilter && (
                  <div className="flex flex-wrap items-center gap-1">
                    {activeFilter.mixed ? (
                      <span className="inline-flex items-center rounded border border-border bg-secondary/70 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-foreground">
                        Filter Khusus
                      </span>
                    ) : (
                      <>
                        {activeFilter.bias !== 'both' && (
                          <span
                            className={cn(
                              'inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none',
                              BIAS_FILTER_META[activeFilter.bias].chipClass,
                            )}
                          >
                            {activeFilter.bias === 'bullish' ? (
                              <TrendingUp className="h-2.5 w-2.5" aria-hidden="true" />
                            ) : (
                              <TrendingDown className="h-2.5 w-2.5" aria-hidden="true" />
                            )}
                            {BIAS_FILTER_META[activeFilter.bias].shortLabel}
                          </span>
                        )}
                        {activeFilter.htfType !== 'both' && (
                          <span
                            className={cn(
                              'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none',
                              HTF_TYPE_FILTER_META[activeFilter.htfType].chipClass,
                            )}
                          >
                            {HTF_TYPE_FILTER_META[activeFilter.htfType].shortLabel}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                )}
                <p className="truncate text-[11px] text-muted-foreground" title={overview.note}>
                  {overview.note}
                </p>
              </div>
            </button>
          )
        })}
      </div>
      {/* Petunjuk visual bahwa daftar cycle bisa digeser ke kanan pada layar kecil */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-background to-transparent sm:hidden"
      />
    </div>
  )
}
