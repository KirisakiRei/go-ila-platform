import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, LineChart, Maximize2 } from 'lucide-react'
import { Button, Card, CardContent, Skeleton } from '@/components/ui'
import { SmoothEquityCurve } from '@/features/charts/SmoothEquityCurve'
import { usePositions } from '@/lib/queries'
import { formatDateTime, formatMoney, formatR, resolveDisplayCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'
import { POSISI_LIMIT_DASHBOARD } from '@/features/signals/lib/kondisi-pasar'
import {
  type CurveMetric,
  type CurvePeriod,
  buildEquityCurve,
  formatCompactAxisValue,
} from '../lib/dashboard-metrics'

const PERIODS: Array<{ id: CurvePeriod; label: string }> = [
  { id: '7d', label: '7H' },
  { id: '30d', label: '30H' },
  { id: 'all', label: 'Semua' },
]

const METRICS: Array<{ id: CurveMetric; label: string }> = [
  { id: 'r', label: 'R' },
  { id: 'pnl', label: 'P/L' },
]

export function PerformanceCurveCard({
  accountId,
  accountCurrency,
  mobileCompact = false,
}: {
  accountId?: string
  accountCurrency?: string
  mobileCompact?: boolean
} = {}) {
  const [period, setPeriod] = useState<CurvePeriod>('30d')
  const [metric, setMetric] = useState<CurveMetric>(mobileCompact ? 'pnl' : 'r')
  const [fullscreen, setFullscreen] = useState(false)

  const { data: allPositions, isLoading } = usePositions(POSISI_LIMIT_DASHBOARD)
  const positions = useMemo(
    () =>
      accountId
        ? (allPositions ?? []).filter((p) => p.broker_account_id === accountId)
        : allPositions,
    [allPositions, accountId],
  )
  const summary = useMemo(() => buildEquityCurve(positions, period), [positions, period])
  const { currency: curveCurrency, mixed: isMixedCurrency } = useMemo(
    () => resolveDisplayCurrency(summary.points, accountCurrency),
    [summary.points, accountCurrency],
  )
  // Jangan gabungkan kurva nominal lintas mata uang (mis. IDR + USC + USD).
  const activeMetric: CurveMetric = isMixedCurrency ? 'r' : metric

  const curvePoints = useMemo(() => {
    // Mulai dari titik baseline 0 agar kurva 1 trade tetap punya lintasan bermakna.
    return [
      { key: 'baseline-0', value: 0 },
      ...summary.points.map((pt) => ({
        key: pt.positionId,
        value: activeMetric === 'r' ? pt.cumR : pt.cumPnL,
      })),
    ]
  }, [summary.points, activeMetric])

  const headlineVal = activeMetric === 'r' ? summary.totalR : summary.totalPnL
  const isPositive = headlineVal > 0
  const isNegative = headlineVal < 0

  const controls = (
    <div className="flex flex-wrap items-center gap-1.5">
      {/* Metric Toggle */}
      <div className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5">
        {METRICS.map((m) => {
          const disabled = m.id === 'pnl' && isMixedCurrency
          return (
            <button
              key={m.id}
              type="button"
              disabled={disabled}
              title={disabled ? 'Pilih 1 akun agar nominal P/L tidak bercampur antar mata uang' : undefined}
              onClick={() => setMetric(m.id)}
              className={cn(
                'press rounded-md font-semibold',
                mobileCompact ? 'min-h-[32px] px-2.5 py-1 text-xs' : 'px-2 py-1 text-[11px]',
                activeMetric === m.id
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
                disabled && 'cursor-not-allowed opacity-50 hover:text-muted-foreground',
              )}
            >
              {m.label}
            </button>
          )
        })}
      </div>

      {/* Period Toggle */}
      <div className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5">
        {PERIODS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPeriod(p.id)}
            className={cn(
              'press rounded-md font-semibold',
              mobileCompact ? 'min-h-[32px] px-2.5 py-1 text-xs' : 'px-2.5 py-1 text-[11px]',
              period === p.id
                ? 'bg-foreground text-background shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )

  const periodHeading =
    period === '7d' ? 'Performa 7 Hari' : period === '30d' ? 'Performa 30 Hari' : 'Semua Performa'

  return (
    <Card className="flex h-full flex-col border-border/80 bg-card/95">
      <CardContent className="flex flex-1 flex-col gap-3 p-3.5 sm:gap-4 sm:p-5">
        {/* Header & Controls */}
        <div className="flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold tracking-tight text-foreground">
                {mobileCompact ? periodHeading : 'Kurva Performa'}
              </h2>
              <span className="rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
                {summary.count} trade
              </span>
              {mobileCompact && summary.winRate !== null && (
                <span className="rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground tabular-nums">
                  Win Rate {summary.winRate}%
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span
                className={cn(
                  'font-mono text-xl font-bold tabular-nums tracking-tight sm:text-2xl',
                  summary.count === 0
                    ? 'text-muted-foreground'
                    : isPositive
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : isNegative
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-foreground',
                )}
              >
                {summary.count === 0
                  ? activeMetric === 'r'
                    ? '0,00R'
                    : formatMoney(0, curveCurrency)
                  : activeMetric === 'r'
                    ? formatR(summary.totalR)
                    : formatMoney(summary.totalPnL, curveCurrency)}
              </span>
              {summary.count > 0 && (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {activeMetric === 'r'
                    ? isMixedCurrency
                      ? 'Multi mata uang'
                      : formatMoney(summary.totalPnL, curveCurrency)
                    : formatR(summary.totalR)}
                  {summary.maxDrawdownR > 0
                    ? mobileCompact
                      ? ` · Turun maks -${summary.maxDrawdownR.toFixed(1)}R`
                      : ` · Max DD -${summary.maxDrawdownR.toFixed(2)}R`
                    : ''}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {controls}
            {summary.count > 0 && (
              <button
                type="button"
                onClick={() => setFullscreen(true)}
                aria-label="Perbesar kurva performa ke layar penuh"
                title="Layar penuh"
                className={cn(
                  'press inline-flex items-center justify-center rounded-lg border border-border bg-secondary/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground',
                  mobileCompact ? 'h-9 w-9' : 'h-7 w-7',
                )}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Chart Area */}
        {isLoading ? (
          <Skeleton className="h-[190px] w-full rounded-lg" />
        ) : summary.count === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-secondary/20 px-4 py-8 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary text-muted-foreground">
              <LineChart className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-foreground">
              Belum ada transaksi selesai
            </p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
              Kurva muncul setelah ada posisi yang ditutup.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <Button asChild size="sm" variant="outline" className="h-8 text-xs active:scale-[0.97]">
                <Link to="/sinyal">
                  Pantau Radar
                  <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <SmoothEquityCurve
            points={curvePoints}
            baseline={0}
            skipFirstDot
            animationKey={`${period}-${activeMetric}-${summary.count}`}
            ariaLabel={`Kurva performa kumulatif ${summary.count} trade`}
            formatAxis={(v) =>
              activeMetric === 'r'
                ? `${v.toFixed(1)}R`
                : formatCompactAxisValue(v, curveCurrency)
            }
            baselineLabel="0"
            fullscreenOpen={fullscreen}
            onFullscreenChange={setFullscreen}
            fullscreenAriaLabel="Tampilan layar penuh kurva performa"
            fullscreenToolbar={controls}
            fullscreenTitle={
              <span className="inline-flex flex-wrap items-center gap-2">
                <span>Kurva Performa</span>
                <span className="rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-muted-foreground">
                  {summary.count} trade
                </span>
                <span
                  className={cn(
                    'font-mono text-xs font-bold tabular-nums sm:text-sm',
                    isPositive
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : isNegative
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-foreground',
                  )}
                >
                  {activeMetric === 'r'
                    ? formatR(summary.totalR)
                    : formatMoney(summary.totalPnL, curveCurrency)}
                </span>
              </span>
            }
            renderHoverDetail={(idx) => {
              const activePoint = idx > 0 ? summary.points[idx - 1] ?? null : null
              if (!activePoint) return null
              return (
                <>
                  <span className="font-medium text-foreground">
                    #{activePoint.index} ·{' '}
                    <span className="font-semibold">{activePoint.symbol}</span>{' '}
                    <span className="text-muted-foreground">{activePoint.direction}</span> ·{' '}
                    <span className="font-mono text-[11px] uppercase text-muted-foreground">
                      {activePoint.strategy === 'ila-2.0' ? 'ILA 2.0' : 'ILA 3.0'}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 font-mono tabular-nums">
                    <span
                      className={cn(
                        'font-semibold',
                        activePoint.deltaR > 0 || activePoint.deltaPnL > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : activePoint.deltaR < 0 || activePoint.deltaPnL < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-foreground',
                      )}
                    >
                      {formatR(activePoint.deltaR)} (
                      {formatMoney(activePoint.deltaPnL, activePoint.currency || curveCurrency)})
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {formatDateTime(activePoint.closedAt)}
                    </span>
                  </span>
                </>
              )
            }}
            renderIdleDetail={() => (
              <>
                <span className="truncate">Pilih titik kurva untuk detail trade</span>
                <span className="font-mono text-[11px]">
                  {summary.wins}W · {summary.losses}L
                </span>
              </>
            )}
          />
        )}
      </CardContent>
    </Card>
  )
}
