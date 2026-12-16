import { useMemo, useState } from 'react'
import { Skeleton } from '@/components/ui'
import { useMarketCandles, useSignalCandleSnapshot } from '@/lib/queries'
import { formatNumber, formatPrice } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import type { JournalSkipped } from '@/types/api'
import { PriceChart, type ChartMarkerSpec, type PriceLineSpec } from './PriceChart'
import { normalizeTimeframe } from './lib/candleTime'
import { useChartTheme } from './lib/theme'

type SkippedEvidenceChartProps = {
  item: JournalSkipped
  /** false menunda permintaan candle selama panel belum dibuka. */
  enabled?: boolean
  height?: number
}

const BAR_SECONDS: Record<string, number> = {
  M1: 60,
  '1M': 60,
  M5: 5 * 60,
  '5M': 5 * 60,
  M15: 15 * 60,
  '15M': 15 * 60,
  H1: 60 * 60,
  H4: 4 * 60 * 60,
  D1: 24 * 60 * 60,
}

function jumlahCandle(mulai: number, akhir: number, bar: number): number {
  if (mulai <= 0 || bar <= 0) return 300
  const rentang = Math.max(0, akhir - mulai) / bar
  return Math.min(900, Math.max(300, Math.ceil(rentang) + 120))
}

function toUnix(value: string | null | undefined): number {
  if (!value) return 0
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

/**
 * SkippedEvidenceChart menampilkan chart candle untuk sinyal yang tidak dieksekusi:
 * level entry, SL, TP, dan titik pencapaian hasil. Mengutamakan arsip snapshot candle
 * untuk setup selesai (TP/SL) agar histori tetap akurat lintas hari.
 */
export function SkippedEvidenceChart({
  item,
  enabled = true,
  height = 320,
}: SkippedEvidenceChartProps) {
  const theme = useChartTheme()
  const digits = priceDigits(item.symbol, item.entry_price)
  const mulai = toUnix(item.occurred_at)
  const masuk = toUnix(item.eval_entry_at) || mulai
  const selesai = toUnix(item.eval_at)
  const isTerminal = item.eval_status === 'TP' || item.eval_status === 'SL'
  const akhir = Math.max(selesai, masuk, mulai)
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000))

  const snapshotQuery = useSignalCandleSnapshot(
    item.signal_id,
    enabled && isTerminal && Boolean(item.signal_id),
  )

  const archivedCandles = useMemo(() => {
    const data = snapshotQuery.data
    if (!isTerminal || !data?.available) return null
    const tfNorm = normalizeTimeframe(item.ltf ?? '') ?? (item.ltf ?? '').toUpperCase()
    const ltfNorm = normalizeTimeframe(data.ltf ?? '') ?? (data.ltf ?? '').toUpperCase()
    const htfNorm = normalizeTimeframe(data.htf ?? '') ?? (data.htf ?? '').toUpperCase()
    if (tfNorm === ltfNorm && (data.ltf_candles?.length ?? 0) > 0) return data.ltf_candles!
    if (tfNorm === htfNorm && (data.htf_candles?.length ?? 0) > 0) return data.htf_candles!
    if ((data.ltf_candles?.length ?? 0) > 0) return data.ltf_candles!
    return null
  }, [snapshotQuery.data, isTerminal, item.ltf])

  const usingArchive = Boolean(archivedCandles && archivedCandles.length > 0)
  const needMarketFetch =
    !isTerminal || !item.signal_id || (!snapshotQuery.isLoading && !usingArchive)

  const bar = BAR_SECONDS[item.ltf?.toUpperCase()] ?? 0
  const limit = jumlahCandle(mulai, akhir === mulai ? nowSec : akhir, bar)
  const query = useMarketCandles(item.symbol, item.ltf, limit, enabled && needMarketFetch, {
    staticSnapshot: isTerminal,
  })

  const candles = useMemo(
    () => (usingArchive ? archivedCandles! : (query.data?.candles ?? [])),
    [usingArchive, archivedCandles, query.data?.candles],
  )

  const { priceLines, markers } = useMemo(() => {
    const lines: PriceLineSpec[] = []
    const marks: ChartMarkerSpec[] = []
    const buy = item.direction === 'BUY'

    if (item.entry_price > 0) {
      lines.push({
        price: item.entry_price,
        color: theme.entry,
        title: `Entry ${formatPrice(item.entry_price, digits)}`,
        style: 'dashed',
        width: 1,
      })
    }
    if (item.stop_loss > 0) {
      lines.push({
        price: item.stop_loss,
        color: theme.stopLoss,
        title: `SL ${formatPrice(item.stop_loss, digits)}`,
        style: 'solid',
        width: 1,
      })
    }
    if (item.take_profit > 0) {
      lines.push({
        price: item.take_profit,
        color: theme.takeProfit,
        title: `TP ${formatPrice(item.take_profit, digits)}`,
        style: 'solid',
        width: 1,
      })
    }
    if (masuk > 0) {
      marks.push({
        time: masuk,
        position: buy ? 'belowBar' : 'aboveBar',
        color: buy ? theme.up : theme.down,
        shape: buy ? 'arrowUp' : 'arrowDown',
        text: `Entry ${formatPrice(item.entry_price, digits)}`,
      })
    }
    if (selesai > 0 && (item.eval_status === 'TP' || item.eval_status === 'SL')) {
      const menang = item.eval_status === 'TP'
      marks.push({
        time: selesai,
        position: menang ? 'aboveBar' : 'belowBar',
        color: menang ? theme.profit : theme.loss,
        shape: 'circle',
        text: menang ? `TP +${formatNumber(item.eval_r_lower ?? 0, 2)}R` : 'SL -1R',
      })
    }
    return { priceLines: lines, markers: marks }
  }, [item, digits, masuk, selesai, theme])

  if ((isTerminal && snapshotQuery.isLoading && !usingArchive) || (needMarketFetch && query.isLoading && candles.length === 0)) {
    return <Skeleton className="w-full rounded-xl" style={{ height }} />
  }
  if (candles.length === 0) {
    return (
      <p className="rounded-xl border border-border bg-card p-4 text-[11.5px] text-muted-foreground">
        Chart {item.symbol} {item.ltf} belum dapat dimuat saat ini.
      </p>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <PriceChart
        candles={candles}
        timeframe={item.ltf}
        priceLines={priceLines}
        markers={markers}
        height={height}
        digits={digits}
        focusTime={masuk || mulai}
        focusEndTime={selesai || undefined}
        fullscreenTitle={`${item.symbol} · ${item.direction} (${item.ltf})`}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
            <span>Garis putus-putus menandai level entry; garis penuh menandai SL dan TP.</span>
            {usingArchive && (
              <span className="rounded border border-border bg-secondary/40 px-1.5 py-0.5 font-mono text-[10px]">
                Arsip Setup
              </span>
            )}
          </div>
        }
      />
    </div>
  )
}
