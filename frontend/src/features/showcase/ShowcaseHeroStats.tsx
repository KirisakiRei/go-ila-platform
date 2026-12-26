import type { PublicShowcaseStats } from '@/types/showcase'
import {
  formatShowcaseMoney,
  formatSignedPercent,
  formatSignedR,
  formatSignedShowcaseMoney,
} from './formatters'
import { cn } from '@/lib/utils'

interface ShowcaseHeroStatsProps {
  stats: PublicShowcaseStats
  currency: string
}

export function ShowcaseHeroStats({ stats, currency }: ShowcaseHeroStatsProps) {
  const pnlPositive = stats.net_pnl > 0
  const pnlNegative = stats.net_pnl < 0
  const profitFactorText =
    stats.profit_factor > 0
      ? stats.profit_factor.toFixed(2)
      : stats.win_count > 0 && stats.loss_count === 0
        ? '∞'
        : '—'

  return (
    <section
      aria-label="Ringkasan performa akun"
      className="grid grid-cols-1 border-y border-border lg:grid-cols-12"
    >
      {/* Kiri: Metrik utama (asimetris, 5 kolom) */}
      <div className="flex flex-col justify-between gap-6 py-6 lg:col-span-5 lg:border-r lg:border-border lg:pr-8">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            Net Realized P/L
          </p>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span
              className={cn(
                'font-mono text-4xl font-semibold tracking-tight tabular-nums sm:text-[42px]',
                pnlPositive && 'text-emerald-700 dark:text-emerald-400',
                pnlNegative && 'text-red-600 dark:text-red-400',
                !pnlPositive && !pnlNegative && 'text-foreground',
              )}
            >
              {formatSignedShowcaseMoney(stats.net_pnl, currency)}
            </span>
            <span
              className={cn(
                'font-mono text-base font-medium tabular-nums',
                pnlPositive && 'text-emerald-700 dark:text-emerald-400',
                pnlNegative && 'text-red-600 dark:text-red-400',
                !pnlPositive && !pnlNegative && 'text-muted-foreground',
              )}
            >
              {formatSignedPercent(stats.net_pnl_pct)}
            </span>
          </div>
          <p className="mt-1.5 font-mono text-sm text-muted-foreground tabular-nums">
            Total {formatSignedR(stats.total_r)} dari modal awal{' '}
            <span className="text-foreground">
              {formatShowcaseMoney(stats.initial_balance, currency)}
            </span>
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4 border-t border-border/70 pt-4 sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground">Saldo</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
              {formatShowcaseMoney(stats.balance, currency)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Ekuitas</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
              {formatShowcaseMoney(stats.equity, currency)}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <p className="text-xs text-muted-foreground">Floating P/L</p>
            <p
              className={cn(
                'mt-0.5 font-mono text-sm font-semibold tabular-nums',
                stats.floating_pnl > 0 && 'text-emerald-700 dark:text-emerald-400',
                stats.floating_pnl < 0 && 'text-red-600 dark:text-red-400',
                stats.floating_pnl === 0 && 'text-muted-foreground',
              )}
            >
              {formatSignedShowcaseMoney(stats.floating_pnl, currency)}
            </p>
          </div>
        </div>
      </div>

      {/* Kanan: Ledger metrik terstruktur 2x2 dengan hairline borders (7 kolom) */}
      <div className="grid grid-cols-2 border-t border-border lg:col-span-7 lg:border-t-0">
        <div className="border-b border-r border-border py-5 pr-4 lg:pl-8">
          <p className="text-xs text-muted-foreground">Win Rate</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-foreground tabular-nums">
            {stats.total_trades > 0 ? `${stats.win_rate.toFixed(1)}%` : '—'}
          </p>
          <p className="mt-1 font-mono text-xs text-muted-foreground tabular-nums">
            {stats.win_count}W · {stats.loss_count}L
            {stats.breakeven_count > 0 ? ` · ${stats.breakeven_count}BE` : ''}
          </p>
        </div>

        <div className="border-b border-border py-5 pl-5 lg:pl-8">
          <p className="text-xs text-muted-foreground">Profit Factor</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-foreground tabular-nums">
            {profitFactorText}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Perbandingan total profit dan loss
          </p>
        </div>

        <div className="border-r border-border py-5 pr-4 lg:pl-8">
          <p className="text-xs text-muted-foreground">Max Drawdown</p>
          <p
            className={cn(
              'mt-1.5 font-mono text-2xl font-semibold tabular-nums',
              stats.max_drawdown_pct >= 10 ? 'text-red-600 dark:text-red-400' : 'text-foreground',
            )}
          >
            {stats.max_drawdown_pct.toFixed(2)}%
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Penurunan terdalam dari puncak saldo
          </p>
        </div>

        <div className="py-5 pl-5 lg:pl-8">
          <p className="text-xs text-muted-foreground">Total Transaksi</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-foreground tabular-nums">
            {stats.total_trades}
          </p>
          <p className="mt-1 font-mono text-xs text-muted-foreground tabular-nums">
            {stats.open_count > 0
              ? `${stats.open_count} posisi sedang berjalan`
              : 'Belum ada posisi terbuka'}
          </p>
        </div>
      </div>
    </section>
  )
}
