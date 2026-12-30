import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Clock, Lock } from 'lucide-react'
import { Alert, Badge, Button, Skeleton } from '@/components/ui'
import { buildUpgradeHref } from '@/components/ui/tier-lock'
import { TradingRadarChart } from '@/features/charts/TradingRadarChart'
import {
  EntryFlowAccordion,
  buildSetupChips,
  formatStrategyName,
} from '@/features/signals/components/EntryFlowAccordion'
import { formatFeedLabel, getFeedLogo } from '@/features/signals/lib/feed-label'
import { OUTCOME_BADGE_CLASS, describeSignalOutcome } from '@/features/signals/lib/outcome'
import { resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import { formatDateTime, formatNumber, formatPrice } from '@/lib/format'
import { isNativeConnectorApp } from '@/lib/platform'
import { priceDigits } from '@/lib/pricePrecision'
import { useSignalDetail } from '@/lib/queries'
import { cn } from '@/lib/utils'

function resolveBackPath(state: unknown): string {
  if (state && typeof state === 'object' && 'from' in state) {
    const raw = (state as { from?: unknown }).from
    if (typeof raw === 'string' && raw.startsWith('/sinyal')) {
      return raw
    }
  }
  return '/sinyal'
}

export default function SignalDetailPage() {
  const { signalId } = useParams<{ signalId: string }>()
  const location = useLocation()
  const backTo = resolveBackPath(location.state)
  const query = useSignalDetail(signalId)

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 pb-6">
      {/* Header navigasi editorial */}
      <div className="flex items-center justify-between gap-3">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="-ml-2 h-9 gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <Link to={backTo}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Kembali ke Sinyal</span>
          </Link>
        </Button>
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Detail Riwayat Sinyal
        </span>
      </div>

      {query.isLoading && (
        <div className="space-y-4">
          <Skeleton className="h-48 w-full rounded-2xl" />
          <Skeleton className="h-80 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      )}

      {query.isError && (
        <Alert variant="destructive" title="Gagal memuat detail sinyal">
          {query.error instanceof Error
            ? query.error.message
            : 'Riwayat sinyal tidak ditemukan atau tidak dapat diakses.'}
        </Alert>
      )}

      {!query.isLoading && !query.isError && query.data && (() => {
        const { signal, setup_ila2, setup_ila3, position_id } = query.data
        const cycle = resolveCycleShortName(signal.htf, signal.ltf)

        if (signal.locked) {
          const nativeApp = isNativeConnectorApp()
          return (
            <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <Lock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h1 className="font-mono text-xl font-bold tracking-tight text-foreground">
                  {signal.symbol}
                </h1>
                <Badge variant="outline" className="text-[11px] font-medium">
                  {formatStrategyName(signal.strategy_version)}
                </Badge>
                {cycle && (
                  <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
                    {cycle}
                    {signal.htf && signal.ltf ? ` · ${signal.htf} → ${signal.ltf}` : ''}
                  </Badge>
                )}
              </div>
              <p className="mt-3 text-sm text-muted-foreground">
                {signal.lock_reason ||
                  'Kuota 2 sinyal Free di cycle ini hari ini sudah terpakai (reset 00:00 WIB).'}
              </p>
              {!nativeApp && (
                <div className="mt-4">
                  <Button asChild size="sm" className="press gap-1.5">
                    <Link to={buildUpgradeHref('basic', 'sinyal')}>
                      Upgrade ke Basic
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              )}
            </section>
          )
        }

        const outcome = describeSignalOutcome(signal)
        const digits = priceDigits(signal.symbol, signal.entry_price)
        const chips = buildSetupChips(setup_ila2, setup_ila3)
        const linkedPositionId = position_id || signal.position_id
        const feedLogo = signal.feed_source ? getFeedLogo(signal.feed_source) : null

        return (
          <>
            {/* 1. Kartu Ringkasan Sinyal */}
            <section
              aria-label="Ringkasan sinyal"
              className="rounded-2xl border border-border bg-card p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-mono text-2xl font-bold tracking-tight text-foreground">
                      {signal.symbol}
                    </h1>
                    {signal.direction && (
                      <span
                        className={cn(
                          'rounded-md border px-2 py-0.5 text-xs font-bold uppercase tracking-wider',
                          signal.direction === 'BUY'
                            ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400',
                        )}
                      >
                        {signal.direction}
                      </span>
                    )}
                    <Badge variant="outline" className="text-[11px] font-medium">
                      {formatStrategyName(signal.strategy_version)}
                    </Badge>
                    {cycle && (
                      <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
                        {cycle}
                        {signal.htf && signal.ltf ? ` · ${signal.htf} → ${signal.ltf}` : ''}
                      </Badge>
                    )}
                    {signal.feed_source && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-secondary/40 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-muted-foreground">
                        {feedLogo && (
                          <img
                            src={feedLogo}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                            className="h-3 w-3 shrink-0 rounded-full object-contain"
                          />
                        )}
                        <span>{formatFeedLabel(signal.feed_source)}</span>
                      </span>
                    )}
                    {outcome.executedBadge && (
                      <Badge variant="outline" className="text-[11px] font-medium">
                        Dieksekusi
                      </Badge>
                    )}
                  </div>

                  <div className="space-y-0.5 text-xs text-muted-foreground tabular-nums">
                    <p className="flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Sinyal {formatDateTime(signal.published_at)}</span>
                    </p>
                    {outcome.resolvedAt && (
                      <p className="pl-5">Selesai {formatDateTime(outcome.resolvedAt)}</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5">
                  <span
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-semibold',
                      OUTCOME_BADGE_CLASS[outcome.tone],
                    )}
                  >
                    {outcome.label}
                  </span>
                  {signal.delayed && (
                    <span className="font-mono text-[10.5px] font-semibold uppercase text-amber-600 dark:text-amber-400">
                      Delayed 15m
                    </span>
                  )}
                </div>
              </div>

              {/* Grid harga Entry / SL / TP / RR */}
              <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-border/70 pt-4 sm:grid-cols-4">
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Entry Sinyal
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground sm:text-lg">
                    {signal.entry_price > 0 ? formatPrice(signal.entry_price, digits) : '—'}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Stop Loss
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-rose-600 dark:text-rose-400 sm:text-lg">
                    {signal.stop_loss > 0 ? formatPrice(signal.stop_loss, digits) : '—'}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Take Profit
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-lg">
                    {signal.take_profit > 0 ? formatPrice(signal.take_profit, digits) : '—'}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Risk / Reward
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground sm:text-lg">
                    {signal.risk_reward > 0 ? `1:${formatNumber(signal.risk_reward, 2)}` : '—'}
                  </dd>
                  {signal.eval_price && signal.eval_price > 0 ? (
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                      Tercapai {formatPrice(signal.eval_price, digits)}
                    </p>
                  ) : null}
                </div>
              </dl>

              {/* Strip hasil eksekusi & tautan posisi bila user ikut mengeksekusi */}
              {(linkedPositionId || (outcome.executedBadge && outcome.subtext)) && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">Eksekusi akun kamu</span>
                    {outcome.subtext && (
                      <span
                        className={cn(
                          'font-mono font-semibold tabular-nums',
                          outcome.tone === 'tp'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : outcome.tone === 'sl'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-foreground',
                        )}
                      >
                        {outcome.subtext}
                      </span>
                    )}
                  </div>
                  {linkedPositionId && (
                    <Link
                      to={`/posisi/order/${encodeURIComponent(linkedPositionId)}`}
                      className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      <span>Lihat detail posisi</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              )}

              {chips.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3.5">
                  {chips.map((chip) => (
                    <span
                      key={chip}
                      className="rounded-md border border-border bg-secondary/40 px-2.5 py-1 text-[11px] font-medium text-foreground"
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* 2. Chart HTF & LTF (mode snapshot dengan arsip candle bila tersedia) */}
            <section
              aria-label="Chart setup sinyal"
              className="rounded-2xl border border-border bg-card p-3.5 sm:p-5"
            >
              <TradingRadarChart
                symbol={signal.symbol}
                feedSource={signal.feed_source || undefined}
                signals={[signal]}
                strategy={signal.strategy_version === 'ila-3.0' ? 'ila-3.0' : 'ila-2.0'}
                snapshotSignal={signal}
                enabled
              />
            </section>

            {/* 3. Detail Alur Entry (Accordion, default ketutup) */}
            <EntryFlowAccordion
              signal={signal}
              setupILA2={setup_ila2}
              setupILA3={setup_ila3}
              emptyMessage="Rincian alur analisis HTF/LTF tidak tersedia untuk sinyal ini."
            />
          </>
        )
      })()}
    </div>
  )
}
