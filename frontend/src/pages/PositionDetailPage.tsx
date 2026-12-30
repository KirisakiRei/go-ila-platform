import { useMemo } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, Clock, ShieldCheck, Wallet } from 'lucide-react'
import { Alert, Badge, Button, Skeleton, TradeStatusGroup } from '@/components/ui'
import { PositionExecutionChart } from '@/features/charts/PositionExecutionChart'
import { TradingRadarChart } from '@/features/charts/TradingRadarChart'
import {
  EntryFlowAccordion,
  buildSetupChips,
  formatStrategyName,
} from '@/features/signals/components/EntryFlowAccordion'
import { resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import {
  describeSkippedOutcome,
  describeSkippedReason,
} from '@/features/journal/components/JournalEntryCard'
import { formatDateTime, formatMoney, formatNumber, formatPrice, formatR } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { useAccounts, useJournalPositionDetail, useJournalSkippedDetail } from '@/lib/queries'
import { useIsMobile } from '@/lib/use-mobile-viewport'
import { cn } from '@/lib/utils'
import type { BrokerAccount } from '@/types/api'

function formatAccountLabel(account?: BrokerAccount): string {
  if (!account) return ''
  const nama = account.label?.trim() || account.broker_type.toUpperCase()
  return account.external_account_id ? `${nama} · ${account.external_account_id}` : nama
}

function pnlToneClass(value: number): string {
  if (value > 0) return 'text-emerald-600 dark:text-emerald-400'
  if (value < 0) return 'text-rose-600 dark:text-rose-400'
  return 'text-foreground'
}

export default function PositionDetailPage({ mode }: { mode: 'position' | 'skipped' }) {
  const { id, signalId } = useParams<{ id?: string; signalId?: string }>()
  const location = useLocation()
  const isMobile = useIsMobile()
  const rawFrom = (location.state as { from?: string } | null)?.from
  const backTo =
    rawFrom && rawFrom.startsWith('/') && !rawFrom.startsWith('//') ? rawFrom : '/posisi'
  const backLabel = backTo.startsWith('/sinyal')
    ? 'Kembali ke Sinyal'
    : 'Kembali ke Jurnal Eksekusi'
  const { data: accounts } = useAccounts()
  const accountById = useMemo(
    () => new Map((accounts ?? []).map((acc) => [acc.id, acc])),
    [accounts],
  )

  const posQuery = useJournalPositionDetail(mode === 'position' ? id : undefined)
  const skipQuery = useJournalSkippedDetail(mode === 'skipped' ? signalId : undefined)

  const isLoading = mode === 'position' ? posQuery.isLoading : skipQuery.isLoading
  const isError = mode === 'position' ? posQuery.isError : skipQuery.isError
  const error = mode === 'position' ? posQuery.error : skipQuery.error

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
            <span>{backLabel}</span>
          </Link>
        </Button>
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {mode === 'skipped' ? 'Tidak Tereksekusi' : 'Detail Order'}
        </span>
      </div>

      {isLoading && (
        <div className="space-y-4">
          <Skeleton className="h-48 w-full rounded-2xl" />
          <Skeleton className="h-80 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      )}

      {isError && (
        <Alert variant="destructive">
          {(error as Error)?.message || 'Detail tidak dapat dimuat saat ini.'}
        </Alert>
      )}

      {/* --- MODE 1: POSISI AKTIF & RIWAYAT -------------------------------- */}
      {mode === 'position' && posQuery.data && (() => {
        const { position, signal, setup_ila2, setup_ila3 } = posQuery.data
        const digits = priceDigits(position.symbol, position.open_price)
        const cycle = resolveCycleShortName(position.strategy_version, position.htf, position.ltf)
        const account = position.broker_account_id
          ? accountById.get(position.broker_account_id)
          : undefined
        const accountLabel = formatAccountLabel(account)
        const isBuy = position.direction === 'BUY'
        const chips = buildSetupChips(setup_ila2, setup_ila3)
        const hasInitialSLDiff =
          position.initial_stop_loss &&
          position.initial_stop_loss > 0 &&
          Math.abs(position.initial_stop_loss - position.stop_loss) > 1e-8

        return (
          <>
            {/* 1. Card Utama Editorial */}
            <section
              aria-label="Ringkasan posisi"
              className="rounded-2xl border border-border bg-card p-4 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                      {position.symbol}
                    </h1>
                    <span
                      className={cn(
                        'rounded-md px-2 py-0.5 font-mono text-xs font-bold',
                        isBuy
                          ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                          : 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
                      )}
                    >
                      {position.direction}
                    </span>
                    <Badge variant="outline" className="text-[11px] font-medium">
                      {formatStrategyName(position.strategy_version)}
                    </Badge>
                    {cycle && (
                      <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
                        {cycle}
                        {position.htf && position.ltf ? ` · ${position.htf} → ${position.ltf}` : ''}
                      </Badge>
                    )}
                  </div>

                  <div className="space-y-1.5 text-xs text-muted-foreground">
                    {accountLabel && (
                      <p className="flex items-center gap-1.5 text-foreground/85">
                        <Wallet className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span>{accountLabel}</span>
                      </p>
                    )}
                    <p className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums">
                      <span>{formatNumber(position.lot_size, 2)} lot</span>
                      {position.ticket_number && <span>#{position.ticket_number}</span>}
                    </p>
                    <div className="space-y-0.5 tabular-nums">
                      <p className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Buka {formatDateTime(position.opened_at)}</span>
                      </p>
                      {position.closed_at && (
                        <p className="pl-5">Tutup {formatDateTime(position.closed_at)}</p>
                      )}
                    </div>
                  </div>
                </div>

                <TradeStatusGroup
                  status={position.status}
                  breakeven={Boolean(position.breakeven_moved_at)}
                  partial={Boolean(position.partial_closed_at)}
                />
              </div>

              {/* Grid harga Entry / SL / TP / Hasil */}
              <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-border/70 pt-4 sm:grid-cols-4">
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Entry
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground sm:text-lg">
                    {formatPrice(position.open_price, digits)}
                  </dd>
                  {position.signal_entry_price && position.signal_entry_price > 0 ? (
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                      Sinyal {formatPrice(position.signal_entry_price, digits)}
                    </p>
                  ) : null}
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Stop Loss
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-rose-600 dark:text-rose-400 sm:text-lg">
                    {formatPrice(position.stop_loss, digits)}
                  </dd>
                  {hasInitialSLDiff ? (
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                      SL awal {formatPrice(position.initial_stop_loss!, digits)}
                    </p>
                  ) : null}
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Take Profit
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-lg">
                    {formatPrice(position.take_profit, digits)}
                  </dd>
                  {position.exit_price && position.exit_price > 0 ? (
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                      Exit {formatPrice(position.exit_price, digits)}
                    </p>
                  ) : null}
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Hasil
                  </dt>
                  {position.pnl_known ? (
                    <dd className={cn('mt-1 font-mono text-base font-semibold tabular-nums sm:text-lg', pnlToneClass(position.profit_loss))}>
                      <span>{formatMoney(position.profit_loss, position.currency)}</span>
                      <p className="mt-0.5 text-xs opacity-85">{formatR(position.outcome_r)}</p>
                    </dd>
                  ) : (
                    <dd className="mt-1 font-mono text-base font-semibold text-muted-foreground sm:text-lg">
                      —
                    </dd>
                  )}
                </div>
              </dl>

              {/* Tag setup & manajemen posisi */}
              {(chips.length > 0 || position.breakeven_moved_at || position.partial_closed_at) && (
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3.5">
                  {chips.map((chip) => (
                    <span
                      key={chip}
                      className="rounded-md border border-border bg-secondary/40 px-2.5 py-1 text-[11px] font-medium text-foreground"
                    >
                      {chip}
                    </span>
                  ))}
                  {position.breakeven_moved_at && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Break Even {formatDateTime(position.breakeven_moved_at)}
                    </span>
                  )}
                  {position.partial_closed_at && (
                    <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                      Partial {formatNumber(position.partial_closed_lot ?? 0, 2)} lot
                    </span>
                  )}
                </div>
              )}
            </section>

            {/* 2. Chart */}
            <section
              aria-label="Chart eksekusi posisi"
              className="rounded-2xl border border-border bg-card p-3.5 sm:p-5"
            >
              <PositionExecutionChart
                position={position}
                enabled
                mobile={isMobile}
                height={isMobile ? 280 : 360}
                headerLeft={
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Chart
                  </p>
                }
              />
            </section>

            {/* 3. Detail Alur Entry (Accordion, default ketutup) */}
            <EntryFlowAccordion
              signal={signal}
              setupILA2={setup_ila2}
              setupILA3={setup_ila3}
            />
          </>
        )
      })()}

      {/* --- MODE 2: TIDAK TEREKSEKUSI ------------------------------------- */}
      {mode === 'skipped' && skipQuery.data && (() => {
        const { skipped, signal, setup_ila2, setup_ila3 } = skipQuery.data
        const digits = priceDigits(skipped.symbol, skipped.entry_price)
        const cycle = resolveCycleShortName(skipped.strategy_version, skipped.htf, skipped.ltf)
        const outcome = describeSkippedOutcome(skipped)
        const reason = describeSkippedReason(skipped)
        const isBuy = skipped.direction === 'BUY'
        const chips = buildSetupChips(setup_ila2, setup_ila3)

        return (
          <>
            {/* 1. Card Utama Editorial */}
            <section
              aria-label="Ringkasan sinyal tidak tereksekusi"
              className="rounded-2xl border border-border bg-card p-4 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                      {skipped.symbol}
                    </h1>
                    {skipped.direction && (
                      <span
                        className={cn(
                          'rounded-md px-2 py-0.5 font-mono text-xs font-bold',
                          isBuy
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                            : 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
                        )}
                      >
                        {skipped.direction}
                      </span>
                    )}
                    <Badge variant="outline" className="text-[11px] font-medium">
                      {formatStrategyName(skipped.strategy_version)}
                    </Badge>
                    {cycle && (
                      <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
                        {cycle}
                        {skipped.htf && skipped.ltf ? ` · ${skipped.htf} → ${skipped.ltf}` : ''}
                      </Badge>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground">
                    {reason}
                  </p>
                  <div className="space-y-0.5 text-xs text-muted-foreground tabular-nums">
                    <p className="flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Sinyal {formatDateTime(skipped.occurred_at)}</span>
                    </p>
                    {skipped.eval_at && (skipped.eval_status === 'TP' || skipped.eval_status === 'SL') && (
                      <p className="pl-5">Selesai {formatDateTime(skipped.eval_at)}</p>
                    )}
                  </div>
                </div>

                <span
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-xs font-semibold',
                    outcome.toneClass,
                  )}
                >
                  {outcome.label}
                </span>
              </div>

              {/* Grid harga Entry / SL / TP / RR */}
              <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-border/70 pt-4 sm:grid-cols-4">
                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Entry Sinyal
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground sm:text-lg">
                    {formatPrice(skipped.entry_price, digits)}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Stop Loss
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-rose-600 dark:text-rose-400 sm:text-lg">
                    {formatPrice(skipped.stop_loss, digits)}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Take Profit
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-lg">
                    {formatPrice(skipped.take_profit, digits)}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Risk / Reward
                  </dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground sm:text-lg">
                    {skipped.risk_reward > 0 ? `1:${formatNumber(skipped.risk_reward, 2)}` : '—'}
                  </dd>
                  {skipped.eval_price && skipped.eval_price > 0 ? (
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                      Tercapai {formatPrice(skipped.eval_price, digits)}
                    </p>
                  ) : null}
                </div>
              </dl>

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

            {/* 2. Chart HTF & LTF (reuse TradingRadarChart mode snapshot seperti Riwayat Sinyal) */}
            {signal && (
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
            )}

            {/* 3. Detail Alur Entry (Accordion, default ketutup) */}
            <EntryFlowAccordion
              signal={signal}
              setupILA2={setup_ila2}
              setupILA3={setup_ila3}
            />
          </>
        )
      })()}
    </div>
  )
}
