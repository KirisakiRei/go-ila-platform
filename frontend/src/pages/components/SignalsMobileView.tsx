import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Clock,
  Info,
  Lock,
  Plus,
  Radio,
  RotateCw,
  Settings,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react'
import {
  Badge,
  Button,
  EmptyState,
  MobileSegmentedTabs,
  Pagination,
  Skeleton,
  usePaginasiLokal,
} from '@/components/ui'
import { buildUpgradeHref, TierLockPanel } from '@/components/ui/tier-lock'
import { formatDateTime, formatMoney, formatNumber } from '@/lib/format'
import { isNativeConnectorApp } from '@/lib/platform'
import { priceDigits } from '@/lib/pricePrecision'
import { useTimeframeSwitchMatrix } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { isFinal } from '@/features/signals/lib/status'
import {
  OUTCOME_BADGE_CLASS,
  dedupeSetupSignals,
  describeSignalOutcome,
  isRadarProgressSignal,
} from '@/features/signals/lib/outcome'
import {
  mapSignalsToSlots,
  resolveCycleShortName,
  setTimeframeDipantau,
  signalMatchesSlot,
  timeframeSlotDipantau,
  type TimeframeSlot,
} from '@/features/signals/lib/signal-slots'
import { stageOf } from '@/features/signals/lib/slot-stage'
import { formatFeedLabel, getFeedLogo } from '@/features/signals/lib/feed-label'
import type { ActiveCycleFilterBadge } from '@/features/signals/lib/cycle-filter'
import { CallEntryAlertBanner } from '@/features/signals/components/CallEntryAlertBanner'
import { CycleSelectorStrip } from '@/features/signals/components/CycleSelectorStrip'
import { Ila3UnderDevState } from '@/features/signals/components/Ila3UnderDevState'
import { TimeframeRadarMatrix } from '@/features/signals/components/TimeframeRadarMatrix'
import { TimeframeBadge } from '@/features/signals/components/TimeframeBadge'
import { TradingRadarChart } from '@/features/charts/TradingRadarChart'
import type { Position, Signal } from '@/types/api'

type OverviewTab = 'pairs' | 'history'
type HistoryFilter = 'all' | 'ready' | 'done'
type PairSection = 'status' | 'chart' | 'riwayat'

type SignalsMobileViewProps = {
  signals?: Signal[]
  allPairs: string[]
  activePair: string | null
  onSelectPair: (symbol: string, slotKey?: string) => void
  onBackToPairs: () => void
  isLoading: boolean
  isFetching: boolean
  refetch: () => Promise<unknown>
  adaIla3: boolean
  ila3UnderDev?: boolean
  ila3TierLocked?: boolean
  activeStrategyFilter: 'ila-2.0' | 'ila-3.0'
  onSelectStrategy: (strat: 'ila-2.0' | 'ila-3.0') => void
  filteredSignals: Signal[]
  cycleHistorySignals?: Signal[]
  filteredPositions: Position[]
  /** Peta `broker_account_id -> nama akun` untuk menampilkan nama akun pada eksekusi order. */
  accountLabelById?: Map<string, string>
  /**
   * Pasangan timeframe yang sedang dipantau. `null` berarti belum diketahui.
   */
  timeframeAktif?: Set<string> | null
  cycleFilters?: Map<string, ActiveCycleFilterBadge> | null
  selectedSlotKey?: string | null
  onSelectSlot?: (key: string) => void
  /** URL asal untuk tombol kembali di halaman detail sinyal. */
  backUrl?: string
  activeFeed?: string | null
  activePairFeeds?: string[]
  onSelectFeed?: (feed: string) => void
  onOpenSettings?: () => void
  onOpenCycleSettings?: (slot: { htf: string; ltf: string }) => void
  onOpenWatchlist?: () => void
  watchlistLocked?: boolean
  watchlistLockedTooltip?: string
  onOpenGuide?: () => void
}

function describeSlotForMobile(slot: TimeframeSlot): {
  label: string
  dotClass: string
  badgeClass: string
  rank: number
} {
  if (slot.status === 'READY') {
    return {
      label: 'Siap Entry',
      dotClass: 'bg-emerald-500',
      badgeClass: 'bg-emerald-700 text-white dark:bg-emerald-600 dark:text-white',
      rank: 0,
    }
  }
  if (slot.status === 'WAIT_CISD') {
    return {
      label: 'Hampir Siap',
      dotClass: 'bg-amber-500',
      badgeClass:
        'border border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300',
      rank: 1,
    }
  }
  if (slot.status === 'WAIT_SWEEP') {
    return {
      label: 'Konfirmasi',
      dotClass: 'bg-foreground/65',
      badgeClass: 'border border-border bg-secondary text-foreground',
      rank: 2,
    }
  }
  if (slot.status === 'INVALIDATED') {
    return {
      label: 'Batal',
      dotClass: 'bg-rose-500/70',
      badgeClass: 'border border-border/70 bg-secondary/40 text-muted-foreground',
      rank: 4,
    }
  }
  return {
    label: 'Memantau',
    dotClass: 'bg-muted-foreground/35',
    badgeClass: 'border border-border/70 bg-secondary/40 text-muted-foreground',
    rank: 3,
  }
}

function MobilePairAccordionCard({
  symbol,
  signals,
  strategy,
  onSelectPair,
}: {
  symbol: string
  signals: Signal[]
  strategy: 'ila-2.0' | 'ila-3.0'
  onSelectPair: (symbol: string, slotKey?: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const { data: tfMatrix } = useTimeframeSwitchMatrix(symbol)

  const pairSignals = useMemo(
    () =>
      signals.filter(
        (s) => s.symbol.toUpperCase() === symbol.toUpperCase() && s.strategy_version === strategy,
      ),
    [signals, symbol, strategy],
  )

  const allSlots = useMemo(
    () => mapSignalsToSlots(pairSignals, strategy),
    [pairSignals, strategy],
  )

  const aktifSet = useMemo(
    () => setTimeframeDipantau(tfMatrix, strategy),
    [tfMatrix, strategy],
  )

  const monitoredSlots = useMemo(() => {
    if (!aktifSet) return allSlots
    return allSlots.filter((slot) => timeframeSlotDipantau(aktifSet, slot))
  }, [allSlots, aktifSet])

  const { readyCount, waitCisdCount, closestSlot, summaryBadge, summaryBadgeClass } = useMemo(() => {
    let ready = 0
    let near = 0
    let best: TimeframeSlot | null = null
    let bestRank = Number.POSITIVE_INFINITY

    for (const slot of monitoredSlots) {
      const info = describeSlotForMobile(slot)
      if (slot.status === 'READY') ready += 1
      if (slot.status === 'WAIT_CISD') near += 1
      if (info.rank < bestRank) {
        bestRank = info.rank
        best = slot
      }
    }

    if (monitoredSlots.length === 0) {
      return {
        readyCount: 0,
        waitCisdCount: 0,
        closestSlot: null,
        summaryBadge: 'Belum Dipantau',
        summaryBadgeClass: 'border border-border/80 bg-secondary/40 text-muted-foreground',
      }
    }
    if (ready > 0) {
      return {
        readyCount: ready,
        waitCisdCount: near,
        closestSlot: best,
        summaryBadge: ready > 1 ? `${ready} Siap Entry` : 'Siap Entry',
        summaryBadgeClass: 'bg-emerald-700 text-white dark:bg-emerald-600 dark:text-white',
      }
    }
    if (near > 0) {
      return {
        readyCount: 0,
        waitCisdCount: near,
        closestSlot: best,
        summaryBadge: near > 1 ? `${near} Hampir Siap` : 'Hampir Siap',
        summaryBadgeClass:
          'border border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300',
      }
    }
    if (best && best.status === 'WAIT_SWEEP') {
      return {
        readyCount: 0,
        waitCisdCount: 0,
        closestSlot: best,
        summaryBadge: 'Konfirmasi',
        summaryBadgeClass: 'border border-border bg-secondary text-foreground',
      }
    }
    return {
      readyCount: 0,
      waitCisdCount: 0,
      closestSlot: best,
      summaryBadge: 'Memantau',
      summaryBadgeClass: 'border border-border/80 bg-secondary/40 text-muted-foreground',
    }
  }, [monitoredSlots])

  const closestCycleName = closestSlot
    ? closestSlot.cycle?.replace(/\s+Cycle$/i, '') ?? closestSlot.label
    : null
  const closestDir =
    closestSlot?.latestSignal?.direction === 'BUY' ||
    closestSlot?.latestSignal?.direction === 'SELL'
      ? closestSlot.latestSignal.direction
      : null

  const subline =
    monitoredSlots.length === 0
      ? 'Semua cycle dimatikan di pengaturan'
      : readyCount > 0 && closestCycleName
        ? `${monitoredSlots.length} cycle aktif · Terdekat: ${closestCycleName}${closestDir ? ` ${closestDir}` : ''}`
        : waitCisdCount > 0 && closestCycleName
          ? `${monitoredSlots.length} cycle aktif · Hampir siap di ${closestCycleName}`
          : `${monitoredSlots.length} cycle aktif memantau struktur`

  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border bg-card transition-colors duration-150',
        readyCount > 0 ? 'border-emerald-500/40' : 'border-border',
      )}
    >
      {/* Header Pair (tap untuk buka/tutup accordion semua cycle) */}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full flex-col gap-2.5 p-3.5 text-left transition-colors duration-150 hover:bg-secondary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-bold tracking-tight text-foreground">
                {symbol}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{subline}</p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold',
                summaryBadgeClass,
              )}
            >
              {summaryBadge}
            </span>
            <ChevronDown
              className={cn(
                'h-4 w-4 text-muted-foreground transition-transform duration-150',
                expanded && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </div>
        </div>

        {/* Saat tertutup: mini status chip semua cycle aktif agar jelas ini kartu PAIR */}
        {!expanded && monitoredSlots.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {monitoredSlots.map((slot) => {
              const info = describeSlotForMobile(slot)
              const shortName = slot.cycle?.replace(/\s+Cycle$/i, '') ?? slot.label
              return (
                <span
                  key={slot.key}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-medium',
                    slot.status === 'READY'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : slot.status === 'WAIT_CISD'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                        : 'border-border/70 bg-secondary/35 text-muted-foreground',
                  )}
                >
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', info.dotClass)} />
                  <span>{shortName}</span>
                </span>
              )
            })}
          </div>
        )}
      </button>

      {/* Isi Accordion: daftar lengkap cycle aktif -> tap langsung loncat ke Detail Pair + Cycle */}
      {expanded && (
        <div className="border-t border-border/70 bg-secondary/15">
          {monitoredSlots.length === 0 ? (
            <p className="px-3.5 py-3 text-xs leading-relaxed text-muted-foreground">
              Belum ada cycle yang aktif dipantau. Aktifkan minimal satu cycle pada halaman detail
              pair untuk mulai menerima radar dan sinyal.
            </p>
          ) : (
            <ul className="divide-y divide-border/60">
              {monitoredSlots.map((slot) => {
                const info = describeSlotForMobile(slot)
                const shortName = slot.cycle?.replace(/\s+Cycle$/i, '') ?? slot.label
                const dir = slot.latestSignal?.direction
                const isBuy = dir === 'BUY'
                const isSell = dir === 'SELL'

                return (
                  <li key={slot.key}>
                    <button
                      type="button"
                      onClick={() => onSelectPair(symbol, slot.key)}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors duration-150 hover:bg-secondary/40 active:bg-secondary/60"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', info.dotClass)} />
                        <span className="text-xs font-semibold text-foreground">{shortName}</span>
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          {slot.label}
                        </span>
                        {(isBuy || isSell) && (
                          <span
                            className={cn(
                              'inline-flex items-center gap-0.5 font-mono text-[10.5px] font-bold',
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
                            {dir}
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold',
                            info.badgeClass,
                          )}
                        >
                          {info.label}
                        </span>
                        <ChevronRight
                          className="h-3.5 w-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="flex items-center justify-end border-t border-border/60 px-3 py-1.5">
            <button
              type="button"
              onClick={() => onSelectPair(symbol, closestSlot?.key)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-[11.5px] font-semibold text-foreground transition-colors hover:bg-secondary/60"
            >
              <span>Buka detail & chart {symbol}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function rankPairForOverview(
  symbol: string,
  allSignals: Signal[],
  strategy: 'ila-2.0' | 'ila-3.0',
): { symbol: string; bestRank: number; readyCount: number; activeCount: number } {
  const pairSignals = allSignals.filter(
    (s) => s.symbol.toUpperCase() === symbol.toUpperCase() && s.strategy_version === strategy,
  )
  const slots = mapSignalsToSlots(pairSignals, strategy)
  let bestRank = Number.POSITIVE_INFINITY
  let readyCount = 0
  let activeCount = 0

  for (const slot of slots) {
    if (!slot.latestSignal) continue
    const stage = stageOf(strategy, slot.latestSignal.status)
    if (stage.ready) readyCount += 1
    if (stage.rank < 90) activeCount += 1
    if (stage.rank < bestRank) bestRank = stage.rank
  }

  return { symbol, bestRank, readyCount, activeCount }
}

export function SignalsMobileView({
  signals = [],
  allPairs,
  activePair,
  onSelectPair,
  onBackToPairs,
  isLoading,
  isFetching,
  refetch,
  adaIla3,
  ila3UnderDev = false,
  ila3TierLocked = false,
  activeStrategyFilter,
  onSelectStrategy,
  filteredSignals,
  cycleHistorySignals,
  filteredPositions,
  accountLabelById,
  timeframeAktif,
  cycleFilters,
  selectedSlotKey = null,
  onSelectSlot,
  backUrl = '/sinyal',
  activeFeed = null,
  activePairFeeds = [],
  onSelectFeed,
  onOpenSettings,
  onOpenCycleSettings,
  onOpenWatchlist,
  watchlistLocked = false,
  watchlistLockedTooltip,
  onOpenGuide,
}: SignalsMobileViewProps) {
  const [overviewTab, setOverviewTab] = useState<OverviewTab>('pairs')
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all')
  const [pairSection, setPairSection] = useState<PairSection>('status')
  const [lockNoticeOpen, setLockNoticeOpen] = useState(false)
  const [posisiHalaman, setPosisiHalaman] = useState(1)

  const POSISI_PER_HALAMAN = 4
  const totalHalamanPosisi = Math.ceil(filteredPositions.length / POSISI_PER_HALAMAN) || 1
  const posisiTampil = filteredPositions.slice(
    (posisiHalaman - 1) * POSISI_PER_HALAMAN,
    posisiHalaman * POSISI_PER_HALAMAN,
  )

  useEffect(() => {
    setPosisiHalaman(1)
    setHistoryFilter('all')
    setPairSection('status')
  }, [activePair, activeStrategyFilter])

  const showMethodTabs = adaIla3 || ila3UnderDev || ila3TierLocked

  const activeSlot = useMemo(() => {
    if (!activePair || !selectedSlotKey) return null
    return (
      mapSignalsToSlots(filteredSignals, activeStrategyFilter).find(
        (slot) => slot.key === selectedSlotKey,
      ) ?? null
    )
  }, [activePair, selectedSlotKey, filteredSignals, activeStrategyFilter])

  const baseSignals = useMemo(() => {
    let source: Signal[]
    if (activePair) {
      const slotScoped = filteredSignals.filter((s) => !activeSlot || signalMatchesSlot(s, activeSlot))
      if (activeSlot && cycleHistorySignals) {
        const radarRows = slotScoped.filter((s) => isRadarProgressSignal(s))
        const historyRows = cycleHistorySignals.filter(
          (s) => !isRadarProgressSignal(s) && signalMatchesSlot(s, activeSlot),
        )
        source = [...radarRows, ...historyRows]
      } else {
        source = slotScoped
      }
    } else {
      const activePairSet = new Set(allPairs.map((p) => p.toUpperCase()))
      source = signals.filter(
        (s) =>
          activePairSet.has(s.symbol.toUpperCase()) &&
          s.strategy_version === activeStrategyFilter,
      )
    }
    return dedupeSetupSignals(source)
  }, [
    activePair,
    activeSlot,
    filteredSignals,
    cycleHistorySignals,
    signals,
    allPairs,
    activeStrategyFilter,
  ])

  const liveReadyCount = useMemo(() => {
    return baseSignals.filter(
      (s) =>
        !isRadarProgressSignal(s) &&
        !isFinal(s.status) &&
        (s.status === 'READY_TO_ENTRY' || s.status === 'OPPORTUNITY'),
    ).length
  }, [baseSignals])

  const rankedPairs = useMemo(() => {
    return allPairs
      .map((symbol) => rankPairForOverview(symbol, signals, activeStrategyFilter))
      .sort((a, b) => {
        if (a.bestRank !== b.bestRank) return a.bestRank - b.bestRank
        if (a.readyCount !== b.readyCount) return b.readyCount - a.readyCount
        if (a.activeCount !== b.activeCount) return b.activeCount - a.activeCount
        return a.symbol.localeCompare(b.symbol)
      })
      .map((item) => item.symbol)
  }, [allPairs, signals, activeStrategyFilter])

  const setupSignals = useMemo(() => {
    return baseSignals
      .filter((s) => !isRadarProgressSignal(s))
      .sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime())
  }, [baseSignals])

  const filteredSetupSignals = useMemo(() => {
    if (historyFilter === 'all') return setupSignals
    return setupSignals.filter((s) => {
      const isReady =
        !isFinal(s.status) &&
        (s.status === 'READY_TO_ENTRY' ||
          s.status === 'OPPORTUNITY' ||
          s.status.toUpperCase().includes('READY'))
      return historyFilter === 'ready' ? isReady : !isReady
    })
  }, [setupSignals, historyFilter])

  const historyCounts = useMemo(() => {
    let ready = 0
    for (const s of setupSignals) {
      if (
        !isFinal(s.status) &&
        (s.status === 'READY_TO_ENTRY' ||
          s.status === 'OPPORTUNITY' ||
          s.status.toUpperCase().includes('READY'))
      ) {
        ready += 1
      }
    }
    return {
      all: setupSignals.length,
      ready,
      done: setupSignals.length - ready,
    }
  }, [setupSignals])

  const signalPaginasi = usePaginasiLokal(filteredSetupSignals, 8)
  const nativeApp = isNativeConnectorApp()

  const activeCycleLabel = activeSlot
    ? `${activeSlot.cycle ?? activeSlot.label} · ${activeSlot.label}`
    : 'Pilih cycle untuk melihat status'

  const renderSetupHistoryList = () => (
    <div className="space-y-3">
      {/* Filter ringkas 3 pilihan: Semua | Siap | Selesai */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-secondary/50 p-1">
        {(
          [
            { id: 'all', label: 'Semua', count: historyCounts.all },
            { id: 'ready', label: 'Siap Entry', count: historyCounts.ready },
            { id: 'done', label: 'Selesai', count: historyCounts.done },
          ] as const
        ).map((tab) => {
          const active = historyFilter === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setHistoryFilter(tab.id)
                signalPaginasi.setPage(1)
              }}
              className={cn(
                'flex min-h-[36px] min-w-0 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.97]',
                active
                  ? tab.id === 'ready'
                    ? 'bg-card text-emerald-700 shadow-sm dark:text-emerald-400'
                    : 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span className="truncate">{tab.label}</span>
              <span className="font-mono text-[10px] opacity-70">{tab.count}</span>
            </button>
          )
        })}
      </div>

      {isLoading ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-36 w-full rounded-xl" />
          ))}
        </div>
      ) : filteredSetupSignals.length === 0 ? (
        <EmptyState
          title={
            historyFilter === 'ready'
              ? 'Belum ada sinyal siap entry'
              : activePair
                ? `Belum ada riwayat setup ${activePair}`
                : 'Belum ada riwayat sinyal'
          }
          description={
            allPairs.length === 0
              ? 'Tambahkan pair di Watchlist agar radar mulai memantau peluang entry otomatis.'
              : 'Setiap peluang entry yang terdeteksi dan hasilnya akan tercatat rapi di sini.'
          }
        />
      ) : (
        <div className="space-y-2.5">
          {signalPaginasi.baris.map((signal) => {
            if (signal.locked) {
              return (
                <div
                  key={signal.signal_id}
                  className="rounded-xl border border-border bg-card p-3.5 text-left"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
                        <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                        <span>{signal.symbol} · Setup terkunci</span>
                      </span>
                      <TimeframeBadge htf={signal.htf} ltf={signal.ltf} />
                    </div>
                    <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {formatDateTime(signal.published_at)}
                    </span>
                  </div>

                  <div
                    aria-hidden="true"
                    className="mt-2.5 grid select-none grid-cols-3 gap-2 border-t border-border/60 pt-2 text-[11px] opacity-55 blur-[3px]"
                  >
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">Entry</p>
                      <p className="font-mono font-semibold text-foreground">•••••</p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">SL</p>
                      <p className="font-mono font-semibold text-foreground">•••••</p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">TP</p>
                      <p className="font-mono font-semibold text-foreground">•••••</p>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-col items-start justify-between gap-2 rounded-lg border border-border/80 bg-secondary/40 px-3 py-2">
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      {signal.lock_reason ||
                        'Kuota sinyal Free di cycle ini hari ini sudah terpakai (reset 00:00 WIB).'}
                    </p>
                    {!nativeApp && (
                      <Button
                        asChild
                        size="sm"
                        className="h-9 gap-1 px-3 text-xs font-semibold"
                      >
                        <Link to={buildUpgradeHref('basic', 'sinyal')}>
                          Upgrade ke Basic
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              )
            }

            const isBuy = signal.direction === 'BUY'
            const isSell = signal.direction === 'SELL'
            const isReady =
              !isFinal(signal.status) &&
              (signal.status === 'READY_TO_ENTRY' || signal.status === 'OPPORTUNITY')
            const decimals = priceDigits(signal.symbol, signal.entry_price)
            const outcome = describeSignalOutcome(signal)
            const cycleShort = resolveCycleShortName(signal.strategy_version, signal.htf, signal.ltf)

            return (
              <div
                key={signal.signal_id}
                className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3"
              >
                {/* Header Kartu */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold tracking-tight text-foreground">
                        {signal.symbol}
                      </span>
                      {cycleShort && (
                        <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                          {cycleShort}
                        </span>
                      )}
                      <TimeframeBadge htf={signal.htf} ltf={signal.ltf} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                      {outcome.executedBadge && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[9.5px]">
                          Dieksekusi
                        </Badge>
                      )}
                      {isReady && (
                        <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400">
                          <Zap className="h-3 w-3" aria-hidden="true" />
                          Siap Entry
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                        isBuy
                          ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                          : isSell
                            ? 'bg-rose-500/12 text-rose-700 dark:text-rose-400'
                            : 'bg-secondary text-muted-foreground',
                      )}
                    >
                      {isBuy ? (
                        <TrendingUp className="h-3 w-3" aria-hidden="true" />
                      ) : isSell ? (
                        <TrendingDown className="h-3 w-3" aria-hidden="true" />
                      ) : null}
                      {signal.direction}
                    </span>

                    <span
                      className={cn(
                        'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold',
                        OUTCOME_BADGE_CLASS[outcome.tone],
                      )}
                    >
                      {outcome.label}
                    </span>
                  </div>
                </div>

                {/* Metrik harga 2x2 */}
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border/60 pt-2">
                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Entry
                    </span>
                    <span className="block truncate font-mono text-xs font-bold tabular-nums text-foreground">
                      {signal.entry_price > 0 ? formatNumber(signal.entry_price, decimals) : '—'}
                    </span>
                  </div>

                  <div className="min-w-0 text-right">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      R:R
                    </span>
                    <span className="block truncate font-mono text-xs font-bold tabular-nums text-foreground">
                      {signal.risk_reward > 0 ? `1:${formatNumber(signal.risk_reward, 2)}` : '—'}
                    </span>
                  </div>

                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Stop Loss
                    </span>
                    <span className="block truncate font-mono text-xs font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                      {signal.stop_loss > 0 ? formatNumber(signal.stop_loss, decimals) : '—'}
                    </span>
                  </div>

                  <div className="min-w-0 text-right">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Take Profit
                    </span>
                    <span className="block truncate font-mono text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {signal.take_profit > 0 ? formatNumber(signal.take_profit, decimals) : '—'}
                    </span>
                  </div>
                </div>

                {outcome.executedBadge && outcome.subtext && (
                  <div className="flex items-center justify-between border-t border-border/60 pt-1.5 text-xs">
                    <span className="text-[11px] text-muted-foreground">Hasil Eksekusi</span>
                    <span
                      className={cn(
                        'font-mono text-xs font-bold tabular-nums',
                        outcome.tone === 'tp'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : outcome.tone === 'sl'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-foreground',
                      )}
                    >
                      {outcome.subtext}
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                  <span className="inline-flex min-w-0 items-center gap-1 truncate">
                    <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{formatDateTime(signal.published_at)}</span>
                  </span>

                  <Link
                    to={`/sinyal/${encodeURIComponent(signal.signal_id)}`}
                    state={{ from: backUrl }}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-foreground transition-colors hover:bg-secondary/60 active:scale-[0.97]"
                  >
                    <span>Lihat Detail</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            )
          })}

          {signalPaginasi.totalPages > 1 && (
            <Pagination
              page={signalPaginasi.page}
              totalPages={signalPaginasi.totalPages}
              shown={signalPaginasi.baris.length}
              total={signalPaginasi.total}
              unit="sinyal"
              onPageChange={signalPaginasi.setPage}
            />
          )}
        </div>
      )}
    </div>
  )

  return (
    <div className="flex flex-col gap-3.5 lg:hidden">
      {/* 1. Header Adaptif: Overview vs Focused Pair Detail */}
      {!activePair ? (
        <div
          data-tour="signals-watchlist"
          className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card px-3.5 py-3 shadow-sm"
        >
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-bold tracking-tight text-foreground">
              Radar Sinyal
            </h1>
            <p className="truncate text-[11px] text-muted-foreground">
              {allPairs.length > 0
                ? `Memantau ${allPairs.length} pair di watchlist`
                : 'Pilih pair untuk mulai memantau'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {onOpenGuide && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onOpenGuide}
                className="h-10 w-10 p-0 text-muted-foreground hover:text-foreground"
                aria-label="Panduan Metode Analisis"
              >
                <Info className="h-4 w-4" />
              </Button>
            )}
            {onOpenWatchlist && (
              <Button
                size="sm"
                variant={watchlistLocked ? 'outline' : 'default'}
                onClick={() => {
                  if (watchlistLocked) {
                    setLockNoticeOpen((v) => !v)
                    return
                  }
                  onOpenWatchlist()
                }}
                aria-label={watchlistLocked ? 'Watchlist terkunci' : 'Kelola Watchlist'}
                className="h-10 gap-1.5 px-3 text-xs font-semibold"
              >
                {watchlistLocked ? (
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Pair</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void refetch()}
              disabled={isFetching}
              className="h-10 w-10 p-0 text-muted-foreground hover:text-foreground"
              aria-label="Muat ulang sinyal"
            >
              <RotateCw className={cn('h-4 w-4', isFetching && 'animate-spin text-foreground')} />
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2 rounded-2xl border border-border bg-card px-3 py-2.5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={onBackToPairs}
                className="h-10 w-10 shrink-0 p-0 text-foreground"
                aria-label="Kembali ke daftar pair"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-base font-bold tracking-tight text-foreground">
                  {activePair}
                </h1>
                <p className="truncate text-[11px] text-muted-foreground">{activeCycleLabel}</p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void refetch()}
                disabled={isFetching}
                className="h-10 w-10 p-0 text-muted-foreground hover:text-foreground"
                aria-label="Muat ulang sinyal"
              >
                <RotateCw className={cn('h-4 w-4', isFetching && 'animate-spin text-foreground')} />
              </Button>
              {onOpenSettings && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onOpenSettings}
                  className="h-10 gap-1.5 px-3 text-xs font-semibold"
                  aria-label={`Atur ${activePair}`}
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Atur</span>
                </Button>
              )}
            </div>
          </div>

          {/* Pemilih server feed inline (hanya jika pair punya > 1 feed) */}
          {activePairFeeds.length > 1 && onSelectFeed && (
            <div className="flex items-center gap-1.5 overflow-x-auto border-t border-border/60 pt-2">
              <span className="shrink-0 text-[10.5px] font-semibold text-muted-foreground">
                Server:
              </span>
              {activePairFeeds.map((feed) => {
                const isSelected = feed === activeFeed
                const logo = getFeedLogo(feed)
                return (
                  <button
                    key={feed}
                    type="button"
                    onClick={() => onSelectFeed(feed)}
                    className={cn(
                      'inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold uppercase transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]',
                      isSelected
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-secondary/40 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {logo && (
                      <img
                        src={logo}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        className="h-3.5 w-3.5 shrink-0 rounded-full object-contain"
                      />
                    )}
                    <span>{formatFeedLabel(feed)}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Pesan tap-visible saat Watchlist sedang terkunci */}
      {!activePair && watchlistLocked && lockNoticeOpen && watchlistLockedTooltip && (
        <div
          role="status"
          className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <span>{watchlistLockedTooltip}</span>
          <button
            type="button"
            onClick={() => setLockNoticeOpen(false)}
            className="shrink-0 font-semibold underline underline-offset-2"
          >
            Tutup
          </button>
        </div>
      )}

      {/* 2. Tab Pemisah Metode: ILA 2.0 vs ILA 3.0 */}
      {showMethodTabs && (
        <div
          role="tablist"
          aria-label="Metode analisis"
          className="grid grid-cols-2 border-b border-border"
        >
          {(['ila-2.0', 'ila-3.0'] as const).map((strat, index) => {
            const isSelected = activeStrategyFilter === strat
            const selectStrategy = (nextStrat: 'ila-2.0' | 'ila-3.0') => {
              onSelectStrategy(nextStrat)
              signalPaginasi.setPage(1)
            }
            return (
              <button
                key={strat}
                id={`mobile-strategy-tab-${strat}`}
                type="button"
                role="tab"
                tabIndex={isSelected ? 0 : -1}
                aria-selected={isSelected}
                aria-controls={`mobile-strategy-panel-${strat}`}
                onClick={() => selectStrategy(strat)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    e.preventDefault()
                    const nextStrat = index === 0 ? 'ila-3.0' : 'ila-2.0'
                    selectStrategy(nextStrat)
                    document.getElementById(`mobile-strategy-tab-${nextStrat}`)?.focus()
                  }
                }}
                className={cn(
                  'relative min-h-[44px] border-b-2 py-2.5 text-center text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isSelected
                    ? 'border-foreground text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                <span className="inline-flex items-center justify-center gap-1.5">
                  {strat === 'ila-3.0' && ila3TierLocked && (
                    <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span>{strat === 'ila-2.0' ? 'ILA 2.0' : 'ILA 3.0'}</span>
                  {strat === 'ila-3.0' && ila3UnderDev && (
                    <Badge variant="outline" className="px-1.5 py-0 text-[10.5px] font-medium">
                      Dev
                    </Badge>
                  )}
                  {strat === 'ila-3.0' && ila3TierLocked && (
                    <Badge variant="outline" className="px-1.5 py-0 text-[10.5px] font-medium">
                      Plus
                    </Badge>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {activeStrategyFilter === 'ila-3.0' && ila3UnderDev ? (
        <Ila3UnderDevState
          id="mobile-strategy-panel-ila-3.0"
          labelledBy="mobile-strategy-tab-ila-3.0"
          onBackToIla2={() => onSelectStrategy('ila-2.0')}
        />
      ) : activeStrategyFilter === 'ila-3.0' && ila3TierLocked ? (
        <div
          id="mobile-strategy-panel-ila-3.0"
          role="tabpanel"
          aria-labelledby="mobile-strategy-tab-ila-3.0"
        >
          <TierLockPanel
            title="Strategi ILA 3.0 tersedia mulai paket Plus"
            description="Akses radar New ILA 3.0 berbasis Quarterly Theory (HTF Key Level → SSMT → CISD) dengan pemantauan pair unlimited dan dukungan multi-akun."
            ctaLabel="Upgrade ke Plus"
            targetPlan="plus"
            from="ila3"
          />
        </div>
      ) : (
        <div
          id={`mobile-strategy-panel-${activeStrategyFilter}`}
          role={showMethodTabs ? 'tabpanel' : undefined}
          aria-labelledby={
            showMethodTabs ? `mobile-strategy-tab-${activeStrategyFilter}` : undefined
          }
          className="space-y-3.5"
        >
          {/* 3. Call Entry Carousel (hanya di Home Radar — tidak diulang di Detail Pair) */}
          {!activePair && (
            <CallEntryAlertBanner
              signals={baseSignals}
              mobileCompact
              onViewDetail={(sig) => {
                const matchedSlot = mapSignalsToSlots([], activeStrategyFilter).find((slot) =>
                  signalMatchesSlot(sig, slot),
                )
                setPairSection('status')
                onSelectPair(sig.symbol, matchedSlot?.key)
              }}
            />
          )}

          {/* Status tenang 1 baris saat tidak ada call entry aktif di layar overview */}
          {!activePair && !isLoading && allPairs.length > 0 && liveReadyCount === 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-border/80 bg-secondary/30 px-3 py-2.5 text-xs text-muted-foreground">
              <Radio className="h-3.5 w-3.5 shrink-0 text-foreground/70" aria-hidden="true" />
              <span>
                Radar aktif memantau {allPairs.length} pair — belum ada peluang siap entry saat ini.
              </span>
            </div>
          )}

          {/* 4. Screen 1 (Overview) vs Screen 2 (Pair Detail) */}
          {!activePair ? (
            <div data-tour="signals-grid" className="space-y-3.5">
              <MobileSegmentedTabs<OverviewTab>
                ariaLabel="Tampilan daftar radar sinyal"
                value={overviewTab}
                onChange={setOverviewTab}
                options={[
                  { id: 'pairs', label: 'Pantau Pair', count: allPairs.length },
                  { id: 'history', label: 'Riwayat Sinyal', count: setupSignals.length },
                ]}
              />

              {overviewTab === 'pairs' ? (
                isLoading ? (
                  <div className="space-y-2.5">
                    {[1, 2, 3].map((i) => (
                      <Skeleton key={i} className="h-24 w-full rounded-xl" />
                    ))}
                  </div>
                ) : rankedPairs.length === 0 ? (
                  <EmptyState
                    title="Watchlist pair masih kosong"
                    description="Tambahkan minimal satu pair (mis. XAUUSD atau EURUSD) agar radar mulai memantau peluang entry."
                    action={
                      onOpenWatchlist && !watchlistLocked ? (
                        <Button size="sm" onClick={onOpenWatchlist} className="h-10 gap-1.5">
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          Tambah Pair
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <div className="space-y-2.5">
                    {rankedPairs.map((symbol) => (
                      <MobilePairAccordionCard
                        key={symbol}
                        symbol={symbol}
                        signals={signals}
                        strategy={activeStrategyFilter}
                        onSelectPair={(sym, slotKey) => {
                          setPairSection('status')
                          onSelectPair(sym, slotKey)
                        }}
                      />
                    ))}
                  </div>
                )
              ) : (
                renderSetupHistoryList()
              )}
            </div>
          ) : (
            <div className="space-y-3.5">
              {/* Pemilih Cycle Horizontal (Swipeable, Bahasa Awam) */}
              <CycleSelectorStrip
                signals={filteredSignals}
                strategy={activeStrategyFilter}
                timeframeAktif={timeframeAktif}
                cycleFilters={cycleFilters}
                activeSlotKey={selectedSlotKey ?? ''}
                mobileCompact
                onSelectSlot={(key) => {
                  onSelectSlot?.(key)
                }}
              />

              {/* 3 Flat Tabs: Status | Chart | Riwayat */}
              <MobileSegmentedTabs<PairSection>
                ariaLabel={`Bagian detail pair ${activePair}`}
                value={pairSection}
                onChange={setPairSection}
                options={[
                  { id: 'status', label: 'Status' },
                  { id: 'chart', label: 'Chart' },
                  { id: 'riwayat', label: 'Riwayat', count: setupSignals.length },
                ]}
              />

              {pairSection === 'status' && (
                <TimeframeRadarMatrix
                  signals={filteredSignals}
                  strategy={activeStrategyFilter}
                  symbol={activePair}
                  timeframeAktif={timeframeAktif}
                  cycleFilters={cycleFilters}
                  activeSlotKey={selectedSlotKey}
                  hideSlotTabs
                  mobileClean
                  onOpenCycleSettings={onOpenCycleSettings}
                  onSelectSlot={(key) => {
                    onSelectSlot?.(key)
                  }}
                />
              )}

              {pairSection === 'chart' && (
                <div className="overflow-hidden rounded-2xl border border-border bg-card p-3 shadow-sm">
                  <TradingRadarChart
                    symbol={activePair}
                    feedSource={activeFeed ?? undefined}
                    signals={filteredSignals}
                    strategy={activeStrategyFilter}
                    selectedSlotKey={selectedSlotKey}
                    enabled={pairSection === 'chart'}
                  />
                </div>
              )}

              {pairSection === 'riwayat' && (
                <div className="space-y-4">
                  {renderSetupHistoryList()}

                  <div className="space-y-2.5 rounded-2xl border border-border bg-card p-3.5 shadow-sm">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        Eksekusi Order Terakhir
                      </h2>
                      <Badge variant="outline" className="text-[10.5px]">
                        {filteredPositions.length} Order
                      </Badge>
                    </div>

                    {filteredPositions.length === 0 ? (
                      <p className="py-2 text-xs text-muted-foreground">
                        Belum ada eksekusi order pada pair {activePair}.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {posisiTampil.map((pos) => {
                          const accountName =
                            (pos.broker_account_id
                              ? accountLabelById?.get(pos.broker_account_id)
                              : undefined) || `#${pos.ticket_number || pos.id.slice(0, 8)}`
                          const isRunning = pos.status === 'OPEN'
                          const isTP = pos.status === 'CLOSED_TP'
                          const isSL = pos.status === 'CLOSED_SL'
                          const statusLabel = isRunning
                            ? 'Running'
                            : isTP
                              ? 'TP'
                              : isSL
                                ? 'SL'
                                : pos.status === 'CLOSED_MANUAL'
                                  ? 'Manual'
                                  : pos.status
                          const statusBadgeClass = isRunning
                            ? 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300'
                            : isTP
                              ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : isSL
                                ? 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                : 'border-border bg-secondary/75 text-muted-foreground'

                          return (
                            <Link
                              key={pos.id}
                              to={`/posisi/order/${encodeURIComponent(pos.id)}`}
                              state={{ from: backUrl }}
                              className="group flex min-w-0 items-center justify-between gap-2.5 rounded-xl border border-border/80 bg-secondary/25 p-3 text-xs transition-[border-color,background-color,transform] duration-150 hover:border-foreground/30 hover:bg-secondary/45 active:scale-[0.99]"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate font-semibold text-foreground">
                                    {accountName}
                                  </span>
                                  <span
                                    className={cn(
                                      'text-[10.5px] font-bold',
                                      pos.direction === 'BUY'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-rose-600 dark:text-rose-400',
                                    )}
                                  >
                                    {pos.direction}
                                  </span>
                                  <span className="rounded-md border border-border/80 bg-background/60 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground tabular-nums">
                                    {pos.lot_size} Lot
                                  </span>
                                </div>
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  {formatDateTime(pos.opened_at)}
                                </p>
                              </div>

                              <div className="flex shrink-0 items-center gap-2">
                                <div className="flex flex-col items-end">
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10.5px] font-semibold tracking-tight',
                                      statusBadgeClass,
                                    )}
                                  >
                                    {isRunning && (
                                      <span
                                        className="h-1.5 w-1.5 rounded-full bg-sky-500"
                                        aria-hidden="true"
                                      />
                                    )}
                                    {statusLabel}
                                  </span>
                                  {pos.pnl_known && (
                                    <p
                                      className={cn(
                                        'mt-1 font-mono text-xs font-bold tabular-nums',
                                        pos.profit_loss > 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : pos.profit_loss < 0
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : 'text-foreground',
                                      )}
                                    >
                                      {formatMoney(pos.profit_loss, pos.currency)}
                                    </p>
                                  )}
                                </div>
                                <ChevronRight
                                  className="h-4 w-4 shrink-0 text-muted-foreground/70 transition-transform duration-150 group-hover:translate-x-0.5"
                                  aria-hidden="true"
                                />
                              </div>
                            </Link>
                          )
                        })}
                        {totalHalamanPosisi > 1 && (
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setPosisiHalaman((p) => Math.max(1, p - 1))}
                              disabled={posisiHalaman <= 1}
                              className="min-h-[36px] rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition-colors duration-150 disabled:opacity-40"
                            >
                              Sebelumnya
                            </button>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {posisiHalaman} / {totalHalamanPosisi}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setPosisiHalaman((p) => Math.min(totalHalamanPosisi, p + 1))
                              }
                              disabled={posisiHalaman >= totalHalamanPosisi}
                              className="min-h-[36px] rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition-colors duration-150 disabled:opacity-40"
                            >
                              Berikutnya
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
