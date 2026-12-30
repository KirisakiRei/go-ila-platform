import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { Badge, TradeStatusGroup } from '@/components/ui'
import { resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import { formatDateTime, formatMoney, formatNumber, formatPrice, formatR } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { cn } from '@/lib/utils'
import type { JournalSkipped, Position } from '@/types/api'

function strategyShortLabel(strategy?: string): string {
  if (!strategy) return ''
  if (strategy === 'ila-2.0') return 'ILA 2.0'
  if (strategy === 'ila-3.0') return 'ILA 3.0'
  return strategy.toUpperCase()
}

function pnlToneClass(value: number): string {
  if (value > 0) return 'text-emerald-600 dark:text-emerald-400'
  if (value < 0) return 'text-rose-600 dark:text-rose-400'
  return 'text-foreground'
}

export function describeSkippedOutcome(item: JournalSkipped): {
  label: string
  tone: 'positif' | 'negatif' | 'berlangsung'
  toneClass: string
} {
  switch (item.eval_status) {
    case 'TP':
      return {
        label:
          item.eval_r_lower != null && Number.isFinite(item.eval_r_lower)
            ? `TP (${formatR(item.eval_r_lower)})`
            : 'Take Profit',
        tone: 'positif',
        toneClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
      }
    case 'SL':
      return {
        label: 'SL (-1R)',
        tone: 'negatif',
        toneClass: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400',
      }
    default:
      return {
        label: 'Berjalan',
        tone: 'berlangsung',
        toneClass: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400',
      }
  }
}

export function describeSkippedReason(item: JournalSkipped): string {
  if (item.reason) return item.reason
  switch (item.status) {
    case 'OPPORTUNITY':
      return 'Eksekusi otomatis tidak aktif untuk pasangan timeframe ini.'
    case 'READY_TO_ENTRY':
      return 'Menunggu konfirmasi sebelum masa berlaku habis.'
    case 'EXPIRED':
      return 'Masa berlaku sinyal habis sebelum dieksekusi.'
    case 'SKIPPED':
      return 'Sinyal dilewati oleh pengaturan akun.'
    default:
      return 'Sinyal tidak dieksekusi ke akun broker.'
  }
}

type JournalEntryCardProps =
  | {
      kind: 'position'
      position: Position
      accountLabel?: string
    }
  | {
      kind: 'skipped'
      item: JournalSkipped
    }

/**
 * JournalEntryCard adalah kartu tunggal yang dipakai seragam oleh ketiga tab
 * halaman Posisi & Riwayat di mobile (Posisi Aktif, Riwayat, Tidak Tereksekusi).
 * Mengetuk kartu langsung membuka halaman detail (tanpa accordion inline).
 */
export function JournalEntryCard(props: JournalEntryCardProps) {
  if (props.kind === 'position') {
    const { position, accountLabel } = props
    const digits = priceDigits(position.symbol, position.open_price)
    const cycle = resolveCycleShortName(position.strategy_version, position.htf, position.ltf)
    const stratLabel = strategyShortLabel(position.strategy_version)
    const isBuy = position.direction === 'BUY'

    return (
      <Link
        to={`/posisi/order/${encodeURIComponent(position.id)}`}
        data-position-id={position.id}
        className="block rounded-xl border border-border bg-card p-3.5 text-left transition-[transform,background-color,border-color] duration-150 ease-out hover:border-foreground/25 hover:bg-secondary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]"
      >
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-sm font-semibold tracking-tight text-foreground">
                {position.symbol}
              </span>
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold',
                  isBuy
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                    : 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
                )}
              >
                {position.direction}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <TradeStatusGroup
                status={position.status}
                breakeven={Boolean(position.breakeven_moved_at)}
                partial={Boolean(position.partial_closed_at)}
                compact
              />
              <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </div>
          </div>

          {(stratLabel || cycle) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {stratLabel && (
                <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-medium">
                  {stratLabel}
                </Badge>
              )}
              {cycle && (
                <Badge
                  variant="outline"
                  className="px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
                >
                  {cycle}
                </Badge>
              )}
            </div>
          )}

          <p className="truncate text-[11.5px] text-muted-foreground">
            {accountLabel ? `${accountLabel} · ` : ''}
            <span className="font-mono tabular-nums">{formatNumber(position.lot_size, 2)} lot</span>
          </p>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/60 pt-2.5 text-xs">
          <div className="min-w-0">
            <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Entry</p>
            <p className="font-mono font-semibold tabular-nums text-foreground">
              {formatPrice(position.open_price, digits)}
            </p>
          </div>
          <div className="min-w-0 text-right">
            <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Hasil</p>
            {position.pnl_known ? (
              <div className={cn('font-mono font-semibold tabular-nums', pnlToneClass(position.profit_loss))}>
                <p>{formatMoney(position.profit_loss, position.currency)}</p>
                <p className="text-[11px] opacity-85">{formatR(position.outcome_r)}</p>
              </div>
            ) : (
              <p className="text-muted-foreground">—</p>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Stop Loss</p>
            <p className="font-mono tabular-nums text-muted-foreground">
              {formatPrice(position.stop_loss, digits)}
            </p>
          </div>
          <div className="min-w-0 text-right">
            <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Take Profit</p>
            <p className="font-mono tabular-nums text-muted-foreground">
              {formatPrice(position.take_profit, digits)}
            </p>
          </div>
        </div>

        <div className="mt-2.5 space-y-0.5 border-t border-border/50 pt-2 text-[11px] text-muted-foreground tabular-nums">
          <p>Buka {formatDateTime(position.opened_at)}</p>
          {position.closed_at && <p>Tutup {formatDateTime(position.closed_at)}</p>}
        </div>
      </Link>
    )
  }

  const { item } = props
  const digits = priceDigits(item.symbol, item.entry_price)
  const cycle = resolveCycleShortName(item.strategy_version, item.htf, item.ltf)
  const stratLabel = strategyShortLabel(item.strategy_version)
  const outcome = describeSkippedOutcome(item)
  const reason = describeSkippedReason(item)
  const isBuy = item.direction === 'BUY'

  return (
    <Link
      to={`/posisi/terlewat/${encodeURIComponent(item.signal_id)}`}
      data-skipped-id={item.signal_id}
      className="block rounded-xl border border-border bg-card p-3.5 text-left transition-[transform,background-color,border-color] duration-150 ease-out hover:border-foreground/25 hover:bg-secondary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]"
    >
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="text-sm font-semibold tracking-tight text-foreground">
              {item.symbol || '—'}
            </span>
            {item.direction && (
              <span
                className={cn(
                  'rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold',
                  isBuy
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                    : 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
                )}
              >
                {item.direction}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <span
              className={cn(
                'rounded border px-2 py-0.5 text-[10.5px] font-semibold',
                outcome.toneClass,
              )}
            >
              {outcome.label}
            </span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </div>
        </div>

        {(stratLabel || cycle) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {stratLabel && (
              <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-medium">
                {stratLabel}
              </Badge>
            )}
            {cycle && (
              <Badge
                variant="outline"
                className="px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
              >
                {cycle}
              </Badge>
            )}
          </div>
        )}

        <p className="line-clamp-1 text-[11.5px] text-muted-foreground">{reason}</p>
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/60 pt-2.5 text-xs">
        <div className="min-w-0">
          <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Entry</p>
          <p className="font-mono font-semibold tabular-nums text-foreground">
            {formatPrice(item.entry_price, digits)}
          </p>
        </div>
        <div className="min-w-0 text-right">
          <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">RR Target</p>
          <p className="font-mono font-semibold tabular-nums text-foreground">
            {item.risk_reward > 0 ? `1:${formatNumber(item.risk_reward, 2)}` : '—'}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Stop Loss</p>
          <p className="font-mono tabular-nums text-muted-foreground">
            {formatPrice(item.stop_loss, digits)}
          </p>
        </div>
        <div className="min-w-0 text-right">
          <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Take Profit</p>
          <p className="font-mono tabular-nums text-muted-foreground">
            {formatPrice(item.take_profit, digits)}
          </p>
        </div>
      </div>

      <div className="mt-2.5 space-y-0.5 border-t border-border/50 pt-2 text-[11px] text-muted-foreground tabular-nums">
        <p>Sinyal {formatDateTime(item.occurred_at)}</p>
        {item.eval_at && (item.eval_status === 'TP' || item.eval_status === 'SL') && (
          <p>Selesai {formatDateTime(item.eval_at)}</p>
        )}
      </div>
    </Link>
  )
}
