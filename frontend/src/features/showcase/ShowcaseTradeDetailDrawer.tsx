import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { publicShowcaseApi } from '@/lib/showcase-api'
import { priceDigits } from '@/lib/pricePrecision'
import {
  PriceChart,
  type ChartMarkerSpec,
  type PriceLineSpec,
  type SegmentSpec,
} from '@/features/charts/PriceChart'
import type { PublicShowcasePositionItem } from '@/types/showcase'
import { useDialogAccessibility } from './useDialogAccessibility'
import {
  formatCycle,
  formatShowcaseDateTime,
  formatShowcasePrice,
  formatSignedR,
  formatSignedShowcaseMoney,
  formatStrategyLabel,
  positionOutcomeBadge,
} from './formatters'
import { cn } from '@/lib/utils'

interface ShowcaseTradeDetailDrawerProps {
  slug: string
  position: PublicShowcasePositionItem | null
  currency: string
  onClose: () => void
}

export function ShowcaseTradeDetailDrawer({
  slug,
  position,
  currency,
  onClose,
}: ShowcaseTradeDetailDrawerProps) {
  const [activeTF, setActiveTF] = useState<'ltf' | 'htf'>('ltf')
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setActiveTF('ltf')
  }, [position?.id])

  useDialogAccessibility(Boolean(position), panelRef, onClose)

  const chartQuery = useQuery({
    queryKey: ['public-showcase-chart', slug, position?.id],
    queryFn: () => publicShowcaseApi.tradeChart(slug, position!.id),
    enabled: Boolean(position?.id),
    staleTime: 20_000,
    refetchInterval: position?.status === 'OPEN' ? 30_000 : false,
  })

  const chartData = chartQuery.data
  const pos = chartData?.position ?? position

  const candles = useMemo(() => {
    if (!chartData) return []
    const raw = activeTF === 'htf' ? chartData.htf_candles : chartData.ltf_candles
    return raw.map((c) => ({
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: 0,
    }))
  }, [chartData, activeTF])

  const activeTimeframeName =
    activeTF === 'htf' ? chartData?.htf || pos?.htf || 'H4' : chartData?.ltf || pos?.ltf || 'M15'

  const { priceLines, markers, segments, focusTime, focusEndTime, digits } = useMemo(() => {
    if (!pos) {
      return {
        priceLines: [] as PriceLineSpec[],
        markers: [] as ChartMarkerSpec[],
        segments: [] as SegmentSpec[],
        focusTime: undefined as number | undefined,
        focusEndTime: undefined as number | undefined,
        digits: 2,
      }
    }

    const d = priceDigits(pos.symbol, pos.open_price || pos.take_profit)
    const lines: PriceLineSpec[] = []
    if (pos.open_price > 0) {
      lines.push({
        price: pos.open_price,
        color: '#2563eb',
        title: `Entry ${pos.open_price.toFixed(d)}`,
        style: 'solid',
        width: 2,
      })
    }
    if (pos.stop_loss > 0) {
      lines.push({
        price: pos.stop_loss,
        color: pos.breakeven_moved_at ? '#0284c7' : '#dc2626',
        title: pos.breakeven_moved_at
          ? `SL (BE) ${pos.stop_loss.toFixed(d)}`
          : `SL ${pos.stop_loss.toFixed(d)}`,
        style: 'dashed',
        width: 1,
      })
    }
    if (
      pos.initial_stop_loss > 0 &&
      Math.abs(pos.initial_stop_loss - pos.stop_loss) > 1e-6
    ) {
      lines.push({
        price: pos.initial_stop_loss,
        color: '#94a3b8',
        title: `SL Awal ${pos.initial_stop_loss.toFixed(d)}`,
        style: 'dotted',
        width: 1,
      })
    }
    if (pos.take_profit > 0) {
      lines.push({
        price: pos.take_profit,
        color: '#059669',
        title: `TP ${pos.take_profit.toFixed(d)}`,
        style: 'dashed',
        width: 1,
      })
    }

    const openUnix = Math.floor(new Date(pos.opened_at).getTime() / 1000)
    const closeUnix = pos.closed_at ? Math.floor(new Date(pos.closed_at).getTime() / 1000) : 0
    const isBuy = pos.direction === 'BUY'

    const mks: ChartMarkerSpec[] = []
    if (Number.isFinite(openUnix) && openUnix > 0) {
      mks.push({
        time: openUnix,
        position: isBuy ? 'belowBar' : 'aboveBar',
        color: isBuy ? '#059669' : '#dc2626',
        shape: isBuy ? 'arrowUp' : 'arrowDown',
        text: `${pos.direction} @ ${pos.open_price.toFixed(d)}`,
      })
    }
    if (pos.status !== 'OPEN' && closeUnix > 0 && pos.exit_price > 0) {
      const win = pos.profit_loss >= 0
      mks.push({
        time: closeUnix,
        position: isBuy ? 'aboveBar' : 'belowBar',
        color: win ? '#059669' : '#dc2626',
        shape: 'circle',
        text: `Exit @ ${pos.exit_price.toFixed(d)}`,
      })
    }

    const segs: SegmentSpec[] = []
    if (
      pos.status !== 'OPEN' &&
      openUnix > 0 &&
      closeUnix > 0 &&
      pos.open_price > 0 &&
      pos.exit_price > 0
    ) {
      segs.push({
        fromTime: openUnix,
        fromPrice: pos.open_price,
        toTime: closeUnix,
        toPrice: pos.exit_price,
        color: pos.profit_loss >= 0 ? '#059669' : '#dc2626',
      })
    }

    return {
      priceLines: lines,
      markers: mks,
      segments: segs,
      focusTime: openUnix > 0 ? openUnix : undefined,
      focusEndTime: closeUnix > 0 ? closeUnix : undefined,
      digits: d,
    }
  }, [pos])

  if (!position || !pos) return null

  const badge = positionOutcomeBadge(pos.status, pos.profit_loss, pos.breakeven_moved_at)
  const cur = pos.currency || currency

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="showcase-trade-drawer-title"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-background text-foreground focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="showcase-trade-drawer-title"
                className="font-mono text-lg font-semibold text-foreground"
              >
                {pos.symbol}
              </h2>
              <span
                className={cn(
                  'rounded px-2 py-0.5 font-mono text-[11px] font-semibold',
                  pos.direction === 'BUY'
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
                )}
              >
                {pos.direction}
              </span>
              <span
                className={cn(
                  'rounded border px-2 py-0.5 font-mono text-[11px] font-medium',
                  badge.tone === 'win' &&
                    'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
                  badge.tone === 'loss' &&
                    'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300',
                  badge.tone === 'open' &&
                    'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
                  badge.tone === 'neutral' && 'border-border bg-muted text-muted-foreground',
                )}
              >
                {badge.label}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                #{pos.ticket_number || '-'}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {formatStrategyLabel(pos.strategy_version)} · Cycle {formatCycle(pos.htf, pos.ltf)}
              {chartData?.feed_source ? ` · Feed ${chartData.feed_source}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail posisi"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
          {/* Interactive HTF / LTF Chart */}
          <div>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                <button
                  type="button"
                  onClick={() => setActiveTF('ltf')}
                  className={cn(
                    'min-h-9 rounded-md px-3.5 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground',
                    activeTF === 'ltf'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  LTF · {chartData?.ltf || pos.ltf || 'M15'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTF('htf')}
                  className={cn(
                    'min-h-9 rounded-md px-3.5 py-1.5 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground',
                    activeTF === 'htf'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  HTF · {chartData?.htf || pos.htf || 'H4'}
                </button>
              </div>

              {chartData && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {chartData.is_live_candles ? 'Chart live' : 'Arsip chart setup'}
                </span>
              )}
            </div>

            <div className="overflow-hidden rounded-lg border border-border">
              <PriceChart
                seriesKey={`${pos.id}:${activeTF}:${activeTimeframeName}`}
                candles={candles}
                timeframe={activeTimeframeName}
                priceLines={priceLines}
                markers={markers}
                segments={segments}
                focusTime={focusTime}
                focusEndTime={focusEndTime}
                digits={digits}
                height={320}
                loading={chartQuery.isLoading}
                emptyMessage="Data chart untuk posisi ini belum tersedia."
                fullscreenTitle={`${pos.symbol} · ${pos.direction} (${activeTimeframeName})`}
              />
            </div>
          </div>

          {/* Outcome summary banner (closed) or live protection summary (open) */}
          {pos.status !== 'OPEN' ? (
            <div className="grid grid-cols-2 gap-4 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-3">
              <div>
                <p className="text-xs text-muted-foreground">Hasil Real</p>
                <p
                  className={cn(
                    'mt-1 font-mono text-lg font-semibold tabular-nums',
                    pos.profit_loss > 0 && 'text-emerald-700 dark:text-emerald-400',
                    pos.profit_loss < 0 && 'text-red-600 dark:text-red-400',
                    pos.profit_loss === 0 && 'text-foreground',
                  )}
                >
                  {formatSignedShowcaseMoney(pos.profit_loss, cur)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Hasil R</p>
                <p
                  className={cn(
                    'mt-1 font-mono text-lg font-semibold tabular-nums',
                    pos.outcome_r > 0 && 'text-emerald-700 dark:text-emerald-400',
                    pos.outcome_r < 0 && 'text-red-600 dark:text-red-400',
                    pos.outcome_r === 0 && 'text-foreground',
                  )}
                >
                  {formatSignedR(pos.outcome_r)}
                </p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="text-xs text-muted-foreground">Harga Exit</p>
                <p className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
                  {formatShowcasePrice(pos.symbol, pos.exit_price)}
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-sky-200 bg-sky-50/50 px-4 py-3 text-xs text-sky-900 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200">
              Posisi ini masih berjalan di MT5. Chart diperbarui otomatis setiap 30 detik.
            </div>
          )}

          {/* Execution details ledger */}
          <div className="divide-y divide-border rounded-lg border border-border text-sm">
            <div className="grid grid-cols-2 px-4 py-2.5">
              <span className="text-muted-foreground">Harga Entry</span>
              <span className="text-right font-mono font-medium tabular-nums">
                {formatShowcasePrice(pos.symbol, pos.open_price)}
              </span>
            </div>
            <div className="grid grid-cols-2 px-4 py-2.5">
              <span className="text-muted-foreground">Stop Loss</span>
              <span className="text-right font-mono font-medium tabular-nums">
                {formatShowcasePrice(pos.symbol, pos.stop_loss)}
                {pos.breakeven_moved_at ? ' (BE)' : ''}
              </span>
            </div>
            <div className="grid grid-cols-2 px-4 py-2.5">
              <span className="text-muted-foreground">Take Profit</span>
              <span className="text-right font-mono font-medium tabular-nums">
                {formatShowcasePrice(pos.symbol, pos.take_profit)}
              </span>
            </div>
            <div className="grid grid-cols-2 px-4 py-2.5">
              <span className="text-muted-foreground">Volume Lot &amp; Risiko</span>
              <span className="text-right font-mono font-medium tabular-nums">
                {pos.lot_size.toFixed(2)} lot
                {pos.risk_percent > 0 ? ` (${pos.risk_percent.toFixed(2)}%)` : ''}
              </span>
            </div>
            {pos.partial_closed_at && (
              <div className="grid grid-cols-2 px-4 py-2.5">
                <span className="text-muted-foreground">Partial Close</span>
                <span className="text-right font-mono font-medium tabular-nums">
                  {pos.partial_closed_lot ? `${pos.partial_closed_lot.toFixed(2)} lot` : 'Aktif'}
                  {pos.partial_closed_profit != null
                    ? ` · ${formatSignedShowcaseMoney(pos.partial_closed_profit, cur)}`
                    : ''}
                </span>
              </div>
            )}
            <div className="grid grid-cols-2 px-4 py-2.5">
              <span className="text-muted-foreground">Waktu Buka</span>
              <span className="text-right font-mono text-xs text-foreground tabular-nums">
                {formatShowcaseDateTime(pos.opened_at)}
              </span>
            </div>
            {pos.closed_at && (
              <div className="grid grid-cols-2 px-4 py-2.5">
                <span className="text-muted-foreground">Waktu Tutup</span>
                <span className="text-right font-mono text-xs text-foreground tabular-nums">
                  {formatShowcaseDateTime(pos.closed_at)}
                </span>
              </div>
            )}
          </div>

          {chartData?.signal_summary && (
            <div className="rounded-lg border border-border bg-muted/20 p-4">
              <p className="text-xs font-medium text-foreground">Catatan Setup Engine</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {chartData.signal_summary}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
