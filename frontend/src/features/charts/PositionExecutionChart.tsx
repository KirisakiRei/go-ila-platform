import { useId, useMemo, useState, type ReactNode } from 'react'
import { Maximize2 } from 'lucide-react'
import { Button, Skeleton } from '@/components/ui'
import { useMarketCandles, useSignalCandleSnapshot } from '@/lib/queries'
import { formatMoney, formatNumber, formatPrice, formatR } from '@/lib/format'
import { priceDigits, priceStep } from '@/lib/pricePrecision'
import { cn } from '@/lib/utils'
import type { Position } from '@/types/api'
import { ChartTimezoneSwitcher } from './ChartTimezoneSwitcher'
import {
  PriceChart,
  type ChartMarkerSpec,
  type PriceLineSpec,
  type SegmentSpec,
} from './PriceChart'
import type { ZoneSpec } from './lib/zonePrimitive'
import { useChartTheme } from './lib/theme'
import { candleEnd, normalizeTimeframe, snapKeBar } from './lib/candleTime'

type PositionExecutionChartProps = {
  position: Position
  /** false menunda permintaan candle saat accordion tertutup. */
  enabled?: boolean
  /** Paksa timeframe tertentu; bila kosong dipilih otomatis dari umur posisi. */
  timeframe?: string
  height?: number
  mobile?: boolean
  /** Label opsional di sisi kiri baris kontrol (sejajar dengan pemilih NY/WIB). */
  headerLeft?: ReactNode
}

function toUnix(value: string | null | undefined): number {
  if (!value) return 0
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

const BAR_SECONDS: Record<string, number> = {
  M1: 60,
  M5: 5 * 60,
  M15: 15 * 60,
  H1: 60 * 60,
  H4: 4 * 60 * 60,
  D1: 24 * 60 * 60,
}

const POSITION_LIMIT = 500
const PARTIAL_LINE_COLOR = '#f59e0b'
const MOVED_SL_LINE_COLOR = '#0ea5e9'
const SIGNAL_ENTRY_LINE_COLOR = '#94a3b8'
const POSITION_PROFIT_FILL = 'rgba(16, 185, 129, 0.14)'
const POSITION_RISK_FILL = 'rgba(239, 68, 68, 0.14)'

/**
 * pilihTimeframe memilih timeframe terkecil yang jendelanya masih memuat titik
 * entry. Tanpa ini posisi berumur lebih dari ~5 hari kehilangan penanda entry
 * karena chart hanya memuat 500 lilin terakhir.
 */
function pilihTimeframe(entryTime: number, now: number): string {
  if (entryTime <= 0) return 'M15'
  const age = Math.max(0, now - entryTime)
  for (const tf of ['M15', 'H1', 'H4', 'D1']) {
    const seconds = BAR_SECONDS[tf] ?? 0
    if (seconds > 0 && age <= POSITION_LIMIT * seconds) return tf
  }
  return 'D1'
}

/**
 * PositionExecutionChart menampilkan jejak satu posisi di atas candle.
 *
 * Semua titik diambil dari angka yang dilaporkan broker/engine
 * (open_price, stop_loss, take_profit, exit_price) — tidak ada harga yang
 * dihitung ulang di sini agar posisi visual selalu sama dengan yang dieksekusi.
 */
export function PositionExecutionChart(props: PositionExecutionChartProps) {
  const { position, headerLeft } = props
  const [tabState, setTabState] = useState<{ posId: string; tab: 'htf' | 'ltf' }>({
    posId: position.id,
    tab: 'ltf',
  })
  const active: 'htf' | 'ltf' = tabState.posId === position.id ? tabState.tab : 'ltf'
  const setActive = (tab: 'htf' | 'ltf') => setTabState({ posId: position.id, tab })
  const [fullscreenPanel, setFullscreenPanel] = useState<'htf' | 'ltf' | null>(null)
  const [singleFullscreen, setSingleFullscreen] = useState(false)
  const id = useId()
  if (props.timeframe || !position.htf || !position.ltf) {
    return (
      <div className="space-y-2.5">
        {headerLeft && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {headerLeft}
            <div className="ml-auto flex items-center gap-1.5">
              <ChartTimezoneSwitcher className="shrink-0" />
              <button
                type="button"
                onClick={() => setSingleFullscreen(true)}
                aria-label="Perbesar chart ke layar penuh"
                title="Layar penuh"
                className="press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground hover:border-foreground/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        <PositionTimeframeChart
          {...props}
          isLtf
          hideTimezoneSwitcher={Boolean(headerLeft)}
          hideFullscreenButton={Boolean(headerLeft)}
          fullscreen={headerLeft ? singleFullscreen : undefined}
          onFullscreenChange={headerLeft ? setSingleFullscreen : undefined}
        />
      </div>
    )
  }
  const panels = [
    { key: 'htf' as const, title: 'HTF · Konteks', shortLabel: `HTF ${position.htf}`, timeframe: position.htf },
    { key: 'ltf' as const, title: 'LTF · Eksekusi', shortLabel: `LTF ${position.ltf}`, timeframe: position.ltf },
  ]
  const activePanel = panels.find((panel) => panel.key === active) ?? panels[0]!
  const switchFullscreenPanel = (next: 'htf' | 'ltf') => {
    setActive(next)
    setFullscreenPanel(next)
  }
  const fullscreenToolbar = (
    <div className="flex flex-wrap items-center gap-1.5">
      {panels.map((panel) => {
        const isSelected = fullscreenPanel === panel.key
        return (
          <button
            key={panel.key}
            type="button"
            onClick={() => switchFullscreenPanel(panel.key)}
            aria-pressed={isSelected}
            className={cn(
              'press rounded-lg border px-2.5 py-1 text-[11px] font-medium',
              isSelected
                ? 'border-foreground bg-foreground text-background'
                : 'border-border bg-card text-muted-foreground hover:border-foreground/40 hover:text-foreground',
            )}
          >
            {panel.shortLabel}
          </button>
        )
      })}
      <span aria-hidden="true" className="hidden h-4 w-px bg-border/80 sm:inline-block" />
      <ChartTimezoneSwitcher />
    </div>
  )
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {headerLeft}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Timeframe chart posisi"
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-secondary/40 p-1"
          >
            {panels.map((panel, index) => (
              <Button
                key={panel.key}
                id={`${id}-${panel.key}-tab`}
                role="tab"
                aria-selected={active === panel.key}
                aria-controls={`${id}-${panel.key}-panel`}
                tabIndex={active === panel.key ? 0 : -1}
                variant={active === panel.key ? 'secondary' : 'ghost'}
                className={cn(
                  'h-8 px-2.5 text-xs font-semibold',
                  active === panel.key
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                onClick={() => setActive(panel.key)}
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                  event.preventDefault()
                  const next =
                    event.key === 'Home'
                      ? panels[0]
                      : event.key === 'End'
                        ? panels[1]
                        : panels[1 - index]
                  if (next) {
                    setActive(next.key)
                    document.getElementById(`${id}-${next.key}-tab`)?.focus()
                  }
                }}
              >
                {panel.shortLabel}
              </Button>
            ))}
          </div>
          <ChartTimezoneSwitcher className="shrink-0" />
          <button
            type="button"
            onClick={() => setFullscreenPanel(activePanel.key)}
            aria-label="Perbesar chart ke layar penuh"
            title="Layar penuh"
            className="press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground hover:border-foreground/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <section
        key={activePanel.key}
        id={`${id}-${activePanel.key}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${activePanel.key}-tab`}
        tabIndex={0}
        className="min-w-0"
      >
        <PositionTimeframeChart
          {...props}
          timeframe={activePanel.timeframe}
          isLtf={activePanel.key === 'ltf'}
          hideTimezoneSwitcher
          hideFullscreenButton
          fullscreen={fullscreenPanel === activePanel.key}
          onFullscreenChange={(open) => setFullscreenPanel(open ? activePanel.key : null)}
          fullscreenToolbar={fullscreenToolbar}
        />
      </section>
    </div>
  )
}

type PositionTimeframeChartProps = PositionExecutionChartProps & {
  isLtf?: boolean
  hideTimezoneSwitcher?: boolean
  hideFullscreenButton?: boolean
  fullscreen?: boolean
  onFullscreenChange?: (open: boolean) => void
  fullscreenToolbar?: ReactNode
}

function PositionTimeframeChart({
  position,
  enabled = true,
  timeframe,
  height = 320,
  isLtf = false,
  hideTimezoneSwitcher = false,
  hideFullscreenButton = false,
  fullscreen,
  onFullscreenChange,
  fullscreenToolbar,
}: PositionTimeframeChartProps) {
  const theme = useChartTheme()

  // Presisi mengikuti pair: EURUSD 5 desimal, XAUUSD 2, JPY 3. Tanpa ini
  // level entry/SL/TP tampil membulat dan terlihat tidak sesuai broker.
  const digits = priceDigits(position.symbol, position.open_price)

  const entryTime = toUnix(position.opened_at)
  const exitTime = toUnix(position.closed_at)
  const isClosed = position.status !== 'OPEN'
  const hasExit = isClosed && exitTime > 0 && position.exit_price > 0

  // Umur posisi menentukan timeframe: titik entry harus masuk jendela data.
  // Waktu acuan dikunci sekali agar hasilnya stabil antar render.
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000))
  const chartTimeframe = useMemo(
    () => normalizeTimeframe(timeframe ?? '') ?? timeframe ?? pilihTimeframe(entryTime, nowSec),
    [timeframe, entryTime, nowSec],
  )

  const snapshotArchive = useSignalCandleSnapshot(
    position.source_signal_id,
    enabled && isClosed && Boolean(position.source_signal_id),
  )
  const archivedCandles = useMemo(() => {
    const data = snapshotArchive.data
    if (!isClosed || !data?.available) return null
    const tfNorm = normalizeTimeframe(chartTimeframe) ?? chartTimeframe.toUpperCase()
    const htfNorm = normalizeTimeframe(data.htf ?? '') ?? (data.htf ?? '').toUpperCase()
    const ltfNorm = normalizeTimeframe(data.ltf ?? '') ?? (data.ltf ?? '').toUpperCase()
    if (tfNorm === htfNorm && (data.htf_candles?.length ?? 0) > 0) return data.htf_candles!
    if (tfNorm === ltfNorm && (data.ltf_candles?.length ?? 0) > 0) return data.ltf_candles!
    return null
  }, [snapshotArchive.data, isClosed, chartTimeframe])
  const archiveCoversExit = useMemo(() => {
    if (!archivedCandles || archivedCandles.length === 0) return false
    if (!hasExit) return true
    const lastTime = archivedCandles[archivedCandles.length - 1]?.time ?? 0
    const endLimit = candleEnd(lastTime, chartTimeframe) ?? lastTime
    return exitTime <= endLimit
  }, [archivedCandles, hasExit, exitTime, chartTimeframe])

  const archiveComplete = Boolean(archivedCandles && archivedCandles.length > 0 && archiveCoversExit)
  // Jika arsip berhenti sebelum posisi ditutup (mis. posisi berjalan melampaui evaluasi sinyal awal),
  // tetap muat candle pasar supaya titik exit & TP/SL terlihat utuh.
  const needMarketFetch =
    !isClosed || !position.source_signal_id || (!snapshotArchive.isLoading && !archiveComplete)

  const query = useMarketCandles(
    position.symbol,
    chartTimeframe,
    POSITION_LIMIT,
    enabled && needMarketFetch,
    {
      staticSnapshot: isClosed,
    },
  )

  const marketCandles = query.data?.candles ?? []
  const marketCoversPosition = useMemo(() => {
    if (marketCandles.length === 0) return false
    const first = marketCandles[0]?.time ?? 0
    const lastTime = marketCandles[marketCandles.length - 1]?.time ?? 0
    const lastEnd = candleEnd(lastTime, chartTimeframe) ?? lastTime
    if (hasExit && exitTime > lastEnd) return false
    if (entryTime > 0 && first > entryTime) return false
    return true
  }, [marketCandles, chartTimeframe, hasExit, exitTime, entryTime])

  const usingArchive = archiveComplete || (Boolean(archivedCandles?.length) && !marketCoversPosition)
  const archiveTruncatedBeforeExit = usingArchive && hasExit && !archiveCoversExit

  const candles = useMemo(
    () => (usingArchive ? archivedCandles! : marketCandles),
    [usingArchive, archivedCandles, marketCandles],
  )
  const windowStart = candles.length > 0 ? (candles[0]?.time ?? 0) : 0
  const windowEnd = candles.at(-1)?.time ?? 0
  const lastBarEnd = candleEnd(windowEnd, chartTimeframe)
  const entryDiLuarJendela =
    entryTime > 0 &&
    windowStart > 0 &&
    snapKeBar(entryTime, [windowStart, windowEnd], lastBarEnd) === null

  const partialTime = toUnix(position.partial_closed_at)
  const partialPrice = useMemo(() => {
    if (!position.partial_closed_at) return 0
    if (position.partial_close_price && position.partial_close_price > 0) {
      return position.partial_close_price
    }
    if (partialTime <= 0 || candles.length === 0 || windowStart <= 0) return 0
    const snapped = snapKeBar(partialTime, candles.map((c) => c.time), lastBarEnd)
    if (snapped === null) return 0
    return candles.find((c) => c.time === snapped)?.close ?? 0
  }, [position.partial_closed_at, position.partial_close_price, partialTime, candles, windowStart, lastBarEnd])

  const signalEntry =
    position.signal_entry_price && position.signal_entry_price > 0
      ? position.signal_entry_price
      : 0
  const hasSignalFillDiff =
    position.open_price > 0 &&
    signalEntry > 0 &&
    Math.abs(signalEntry - position.open_price) > priceStep(digits) * 2

  const { priceLines, markers, segments, zones } = useMemo(() => {
    const lines: PriceLineSpec[] = []
    const marks: ChartMarkerSpec[] = []
    const links: SegmentSpec[] = []
    const areas: ZoneSpec[] = []

    const isBuy = position.direction === 'BUY'

    const hasEntry = entryTime > 0 && position.open_price > 0
    const initialSL =
      position.initial_stop_loss && position.initial_stop_loss > 0 ? position.initial_stop_loss : 0
    const slMoved =
      position.stop_loss > 0 &&
      (Boolean(position.breakeven_moved_at) ||
        (initialSL > 0 && Math.abs(position.stop_loss - initialSL) > 1e-6))
    const slInProfitOrBE =
      slMoved &&
      position.open_price > 0 &&
      (isBuy ? position.stop_loss >= position.open_price : position.stop_loss <= position.open_price)
    const hasPartial = partialTime > 0 && partialPrice > 0
    const hasPartialProfit =
      typeof position.partial_closed_profit === 'number' &&
      Number.isFinite(position.partial_closed_profit)
    const partialPnl = hasPartialProfit ? (position.partial_closed_profit as number) : 0
    const exitPnl = hasPartialProfit
      ? Math.round((position.profit_loss - partialPnl) * 100) / 100
      : position.profit_loss
    const hasSplitR =
      hasPartialProfit &&
      hasExit &&
      position.pnl_known &&
      position.profit_loss !== 0 &&
      position.outcome_r !== 0
    const partialR = hasSplitR
      ? Math.round((partialPnl / (position.profit_loss / position.outcome_r)) * 100) / 100
      : 0
    const exitR = hasSplitR
      ? Math.round((position.outcome_r - partialR) * 100) / 100
      : position.outcome_r

    if (hasEntry) {
      marks.push({
        time: entryTime,
        position: isBuy ? 'belowBar' : 'aboveBar',
        color: isBuy ? theme.up : theme.down,
        shape: isBuy ? 'arrowUp' : 'arrowDown',
        text: `${position.direction} ${formatNumber(position.lot_size, 2)} @ ${formatPrice(position.open_price, digits)}`,
      })

      lines.push({
        price: position.open_price,
        color: theme.entry,
        title: hasSignalFillDiff ? 'Fill' : 'Entry',
        style: 'dashed',
        width: 1,
      })

      if (hasSignalFillDiff) {
        lines.push({
          price: signalEntry,
          color: SIGNAL_ENTRY_LINE_COLOR,
          title: `Sinyal ${formatPrice(signalEntry, digits)}`,
          style: 'dotted',
          width: 1,
        })
      }
    }

    if (position.stop_loss > 0) {
      if (slInProfitOrBE) {
        const atEntry = Math.abs(position.stop_loss - position.open_price) < 1e-6
        lines.push({
          price: position.stop_loss,
          color: MOVED_SL_LINE_COLOR,
          title: atEntry
            ? `BE ${formatPrice(position.stop_loss, digits)}`
            : `SL Geser ${formatPrice(position.stop_loss, digits)}`,
          style: 'dashed',
          width: 1,
        })
        if (initialSL > 0) {
          lines.push({
            price: initialSL,
            color: theme.stopLoss,
            title: `SL Awal ${formatPrice(initialSL, digits)}`,
            style: 'dotted',
            width: 1,
          })
        }
      } else {
        lines.push({
          price: position.stop_loss,
          color: theme.stopLoss,
          title: `SL ${formatPrice(position.stop_loss, digits)}`,
          style: 'solid',
          width: 1,
        })
      }
    }

    // Kotak Long/Short Position Tool pada panel LTF (menyerupai proyeksi R:R di alert Discord).
    if (isLtf && hasEntry) {
      const boxTimeTo = hasExit ? exitTime : undefined
      if (position.take_profit > 0) {
        areas.push({
          from: position.open_price,
          to: position.take_profit,
          color: POSITION_PROFIT_FILL,
          timeFrom: entryTime,
          timeTo: boxTimeTo,
        })
      }
      const riskSL = initialSL > 0 ? initialSL : position.stop_loss
      const slOnRiskSide =
        riskSL > 0 && (isBuy ? riskSL < position.open_price : riskSL > position.open_price)
      if (slOnRiskSide) {
        areas.push({
          from: position.open_price,
          to: riskSL,
          color: POSITION_RISK_FILL,
          timeFrom: entryTime,
          timeTo: boxTimeTo,
        })
      }
    }

    if (partialPrice > 0) {
      lines.push({
        price: partialPrice,
        color: PARTIAL_LINE_COLOR,
        title: `Partial ${formatPrice(partialPrice, digits)}`,
        style: 'dashed',
        width: 1,
      })
    }

    if (hasPartial) {
      const partialLabel = hasPartialProfit
        ? hasSplitR
          ? `${formatMoney(partialPnl, position.currency)} (${formatR(partialR)})`
          : formatMoney(partialPnl, position.currency)
        : position.partial_closed_lot && position.partial_closed_lot > 0
          ? `Partial ${formatNumber(position.partial_closed_lot, 2)} @ ${formatPrice(partialPrice, digits)}`
          : `Partial @ ${formatPrice(partialPrice, digits)}`

      marks.push({
        time: partialTime,
        position: partialPrice >= position.open_price ? 'aboveBar' : 'belowBar',
        color: PARTIAL_LINE_COLOR,
        shape: 'circle',
        text: partialLabel,
      })

      if (hasEntry) {
        links.push({
          fromTime: entryTime,
          fromPrice: position.open_price,
          toTime: partialTime,
          toPrice: partialPrice,
          color: PARTIAL_LINE_COLOR,
        })
      }
    }

    if (position.take_profit > 0) {
      lines.push({
        price: position.take_profit,
        color: theme.takeProfit,
        title: `TP ${formatPrice(position.take_profit, digits)}`,
        style: 'solid',
        width: 1,
      })
    }

    if (hasExit) {
      const menang = exitPnl >= 0
      const exitLabel =
        hasPartialProfit && !hasSplitR && position.outcome_r !== 0
          ? formatMoney(exitPnl, position.currency)
          : `${formatMoney(exitPnl, position.currency)} (${formatR(exitR)})`

      marks.push({
        time: exitTime,
        position: menang ? 'aboveBar' : 'belowBar',
        color: menang ? theme.profit : theme.loss,
        shape: 'circle',
        text: exitLabel,
      })

      if (hasPartial) {
        links.push({
          fromTime: partialTime,
          fromPrice: partialPrice,
          toTime: exitTime,
          toPrice: position.exit_price,
          color: menang ? theme.profit : theme.loss,
        })
      } else if (hasEntry) {
        links.push({
          fromTime: entryTime,
          fromPrice: position.open_price,
          toTime: exitTime,
          toPrice: position.exit_price,
          color: menang ? theme.profit : theme.loss,
        })
      }
    }

    return { priceLines: lines, markers: marks, segments: links, zones: areas }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    position.id,
    position.direction,
    position.open_price,
    position.signal_entry_price,
    position.stop_loss,
    position.initial_stop_loss,
    position.breakeven_moved_at,
    position.take_profit,
    position.exit_price,
    position.profit_loss,
    position.outcome_r,
    position.pnl_known,
    position.lot_size,
    position.partial_closed_lot,
    position.partial_closed_profit,
    position.status,
    isLtf,
    entryTime,
    exitTime,
    hasExit,
    partialTime,
    partialPrice,
    theme,
    digits,
  ])

  const feedLabel = usingArchive
    ? snapshotArchive.data?.feed_source || position.feed_source || query.data?.feed
    : query.data?.feed || position.feed_source

  if (
    (isClosed && snapshotArchive.isLoading && !usingArchive) ||
    (needMarketFetch && query.isLoading && candles.length === 0)
  ) {
    return <Skeleton className="w-full rounded-xl" style={{ height }} />
  }

  return (
    <div className="space-y-2">
      {(usingArchive || !hideTimezoneSwitcher) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {usingArchive && (
            <span className="rounded-md border border-border bg-secondary/40 px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
              Arsip Setup
            </span>
          )}
          {!hideTimezoneSwitcher && <ChartTimezoneSwitcher />}
        </div>
      )}
      <PriceChart
        seriesKey={`${position.id}:${position.symbol}:${chartTimeframe}:${feedLabel || ''}:${usingArchive ? 'arc' : 'mkt'}`}
        candles={candles}
        timeframe={chartTimeframe}
        priceLines={priceLines}
        markers={markers}
        zones={zones}
        segments={segments}
        height={height}
        digits={digits}
        loading={needMarketFetch && query.isFetching && candles.length === 0}
        focusTime={entryTime || undefined}
        focusEndTime={hasExit ? exitTime : undefined}
        fullscreen={fullscreen}
        onFullscreenChange={onFullscreenChange}
        hideFullscreenButton={hideFullscreenButton}
        fullscreenTitle={`${position.symbol} · ${position.direction} (${chartTimeframe})`}
        fullscreenToolbar={fullscreenToolbar ?? <ChartTimezoneSwitcher />}
        emptyMessage={
        query.isError
          ? 'Chart posisi belum bisa dimuat. Coba lagi beberapa saat.'
          : 'Candle untuk rentang posisi ini tidak tersedia.'
      }
      footer={
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            {position.symbol} · {chartTimeframe} · Feed {feedLabel || 'tidak diketahui'}
          </span>
          {!usingArchive && position.feed_source && query.data?.feed && position.feed_source !== query.data.feed && (
            <span className="w-full text-muted-foreground">
              Feed source {position.feed_source} tidak tersedia di chart ini; candle memakai{' '}
              {query.data.feed}.
            </span>
          )}
          {hasSignalFillDiff ? (
            <span className="tabular">
              Sinyal {formatPrice(signalEntry, digits)} · Fill {formatPrice(position.open_price, digits)}
            </span>
          ) : (
            <span className="tabular">Entry {formatPrice(position.open_price, digits)}</span>
          )}
          {partialPrice > 0 && (
            <span className="tabular font-medium text-amber-600 dark:text-amber-400">
              Partial {formatPrice(partialPrice, digits)}
            </span>
          )}
          {hasExit && (
            <span className="tabular">Exit {formatPrice(position.exit_price, digits)}</span>
          )}
          {position.pnl_known && (
            <span
              className="ml-auto tabular font-semibold"
              style={{ color: position.profit_loss >= 0 ? theme.profit : theme.loss }}
            >
              {formatMoney(position.profit_loss, position.currency)} ({formatR(position.outcome_r)})
            </span>
          )}
          {archiveTruncatedBeforeExit && (
            <span className="w-full text-[10.5px] text-muted-foreground">
              Arsip candle berakhir sebelum posisi ditutup; titik exit berada di luar rentang arsip.
            </span>
          )}
          {entryDiLuarJendela && (
            <span className="w-full text-[10.5px] text-muted-foreground">
              Histori candle saat entry tidak tersedia. Chart menampilkan candle terbaru, bukan
              rekonstruksi eksekusi.
            </span>
          )}
        </div>
      }
      />
    </div>
  )
}
