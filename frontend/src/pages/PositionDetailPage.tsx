import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ChevronDown, Clock, Layers, ShieldCheck, Wallet } from 'lucide-react'
import { Alert, Badge, Button, Skeleton, TradeStatusGroup } from '@/components/ui'
import { PositionExecutionChart } from '@/features/charts/PositionExecutionChart'
import { TradingRadarChart } from '@/features/charts/TradingRadarChart'
import { SignalTechnicalTimeline } from '@/features/signals/components/SignalDetail'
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
import type { BrokerAccount, Signal, SignalSetupILA2, SignalSetupILA3 } from '@/types/api'

function formatAccountLabel(account?: BrokerAccount): string {
  if (!account) return ''
  const nama = account.label?.trim() || account.broker_type.toUpperCase()
  return account.external_account_id ? `${nama} · ${account.external_account_id}` : nama
}

function formatStrategyName(strategy?: string): string {
  if (strategy === 'ila-3.0') return 'ILA 3.0'
  if (strategy === 'ila-2.0') return 'ILA 2.0'
  return strategy ? strategy.toUpperCase() : 'ILA'
}

function formatKeyLevelSubtype(subtype?: string): string {
  switch (subtype) {
    case 'SWING_HIGH':
      return 'Swing High'
    case 'SWING_LOW':
      return 'Swing Low'
    case 'SIBI':
      return 'SIBI (FVG)'
    case 'BISI':
      return 'BISI (FVG)'
    default:
      return subtype || '—'
  }
}

function formatCisdModel(model?: string): string {
  switch (model) {
    case 'MODEL_1':
      return 'Model 1'
    case 'MODEL_2':
      return 'Model 2'
    case 'MODEL_3':
      return 'Model 3'
    default:
      return model || '—'
  }
}

function formatNyClock(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d)
  return `${hhmm} NY`
}

function formatILA3SetupType(setupType?: string): string {
  switch (setupType) {
    case 'ENTRY_1_REVERSAL':
      return 'Reversal'
    case 'ENTRY_2_RETRACE':
      return 'Retrace'
    default:
      return setupType || '—'
  }
}

function pnlToneClass(value: number): string {
  if (value > 0) return 'text-emerald-600 dark:text-emerald-400'
  if (value < 0) return 'text-rose-600 dark:text-rose-400'
  return 'text-foreground'
}

function buildSetupChips(setupILA2?: SignalSetupILA2, setupILA3?: SignalSetupILA3): string[] {
  const chips: string[] = []
  if (setupILA2) {
    if (setupILA2.htf_key_level_type) {
      const sub = setupILA2.htf_key_level_subtype
        ? ` · ${formatKeyLevelSubtype(setupILA2.htf_key_level_subtype)}`
        : ''
      chips.push(`HTF ${setupILA2.htf_key_level_type}${sub}`)
    }
    if (setupILA2.cisd_model) {
      const dir = setupILA2.cisd_direction || 'CISD'
      chips.push(`${dir} ${formatCisdModel(setupILA2.cisd_model)}`)
    }
    return chips
  }
  if (setupILA3) {
    if (setupILA3.htf_key_level_type) {
      const sub = setupILA3.htf_key_level_subtype
        ? ` · ${formatKeyLevelSubtype(setupILA3.htf_key_level_subtype)}`
        : ''
      chips.push(`HTF ${setupILA3.htf_key_level_type}${sub}`)
    }
    if (setupILA3.setup_type) {
      chips.push(formatILA3SetupType(setupILA3.setup_type))
    }
    if (setupILA3.ssmt_confirmed) {
      chips.push('SSMT Terkonfirmasi')
    }
    if (setupILA3.cisd_model) {
      const dir = setupILA3.cisd_direction || 'CISD'
      chips.push(`${dir} ${formatCisdModel(setupILA3.cisd_model)}`)
    }
  }
  return chips
}

/** Ringkasan data setup khusus ILA 2.0 (dipisahkan penuh dari ILA 3.0). */
function ILA2StructuredSummary({ setup }: { setup: SignalSetupILA2 }) {
  return (
    <div className="rounded-xl border border-border/80 bg-card p-3.5 sm:p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Data Setup
      </p>
      <dl className="mt-2.5 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Key Level</dt>
          <dd className="font-medium text-foreground">{setup.htf_key_level_type || '—'}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">C2 HTF</dt>
          <dd className="font-mono tabular-nums text-foreground">
            {formatNyClock(setup.htf_c2_time)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">CISD</dt>
          <dd className="font-medium text-foreground">{formatCisdModel(setup.cisd_model)}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">ILA</dt>
          <dd className="font-medium text-foreground">2.0</dd>
        </div>
      </dl>
    </div>
  )
}

/** Ringkasan data setup khusus ILA 3.0 (dipisahkan penuh dari ILA 2.0). */
function ILA3StructuredSummary({ setup }: { setup: SignalSetupILA3 }) {
  return (
    <div className="rounded-xl border border-border/80 bg-card p-3.5 sm:p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Data Setup
      </p>
      <dl className="mt-2.5 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Key Level</dt>
          <dd className="font-medium text-foreground">{setup.htf_key_level_type || '—'}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Tipe Setup</dt>
          <dd className="font-medium text-foreground">{formatILA3SetupType(setup.setup_type)}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">CISD</dt>
          <dd className="font-medium text-foreground">{formatCisdModel(setup.cisd_model)}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">ILA</dt>
          <dd className="font-medium text-foreground">3.0</dd>
        </div>
      </dl>
    </div>
  )
}

function EntryFlowAccordion({
  signal,
  setupILA2,
  setupILA3,
}: {
  signal?: Signal
  setupILA2?: SignalSetupILA2
  setupILA3?: SignalSetupILA3
}) {
  const [open, setOpen] = useState(false)

  if (!signal && !setupILA2 && !setupILA3) {
    return (
      <section className="rounded-2xl border border-border/80 bg-card/60 px-4 py-3.5 text-xs text-muted-foreground">
        Posisi ini tidak tertaut ke sinyal ILA otomatis, sehingga rincian alur analisis HTF/LTF tidak tersedia.
      </section>
    )
  }

  return (
    <section
      aria-label="Detail alur entry"
      className="overflow-hidden rounded-2xl border border-border bg-card"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-secondary/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
      >
        <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Layers className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>Detail Alur Entry</span>
        </p>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150',
            open && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div className="space-y-4 border-t border-border/70 bg-secondary/10 px-4 py-4 sm:px-5">
          {setupILA2 && <ILA2StructuredSummary setup={setupILA2} />}
          {setupILA3 && <ILA3StructuredSummary setup={setupILA3} />}
          {signal && <SignalTechnicalTimeline signal={signal} />}
        </div>
      )}
    </section>
  )
}

export default function PositionDetailPage({ mode }: { mode: 'position' | 'skipped' }) {
  const { id, signalId } = useParams<{ id?: string; signalId?: string }>()
  const isMobile = useIsMobile()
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
          <Link to="/posisi">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Kembali ke Jurnal Eksekusi</span>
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
