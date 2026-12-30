import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  Radio,
  TrendingDown,
  TrendingUp,
  XCircle,
} from 'lucide-react'
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  StatusPill,
} from '@/components/ui'
import { formatDualDateTime, formatNumber, formatPrice } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { cn } from '@/lib/utils'
import type { Signal } from '@/types/api'
import {
  buildIla2Timeline,
  formatSignalDetailItems,
  type Ila2StepState,
  type Ila2Substep,
} from '../lib/ila2-progress'
import { buildIla3Timeline } from '../lib/ila3-progress'
import { SIGNAL_LABEL, SIGNAL_TONE, getCycleBadge, isFinal } from '../lib/status'
import { TimeframeBadge } from './TimeframeBadge'
import { TombolEksekusi } from './TombolEksekusi'

function SubstepList({ items }: { items: Ila2Substep[] }) {
  return (
    <ul className="mt-2 space-y-1.5">
      {items.map((sub) => (
        <li
          key={sub.id}
          className={cn(
            'flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs',
            sub.state === 'done'
              ? 'border-emerald-500/25 bg-emerald-500/[0.05]'
              : sub.state === 'active'
                ? 'border-amber-500/35 bg-amber-500/[0.06]'
                : sub.state === 'invalid'
                  ? 'border-rose-500/25 bg-rose-500/[0.05]'
                  : 'border-border/60 bg-background/60',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold',
              sub.state === 'done'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : sub.state === 'active'
                  ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                  : sub.state === 'invalid'
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'bg-secondary text-muted-foreground',
            )}
          >
            {sub.state === 'done'
              ? '✓'
              : sub.state === 'active'
                ? '●'
                : sub.state === 'invalid'
                  ? '×'
                  : '○'}
          </span>
          <div className="min-w-0 flex-1 leading-snug">
            <span className="font-semibold text-foreground">{sub.label}: </span>
            <span className="break-words text-muted-foreground">{sub.detail}</span>
          </div>
        </li>
      ))}
    </ul>
  )
}

function StepMarker({ state }: { state: Ila2StepState }) {
  if (state === 'done') {
    return <CheckCircle2 className="h-[18px] w-[18px] text-emerald-600 dark:text-emerald-400 bg-card rounded-full" />
  }
  if (state === 'active') {
    return <Clock className="h-[18px] w-[18px] text-amber-600 dark:text-amber-400 bg-card rounded-full animate-pulse" />
  }
  if (state === 'invalid') {
    return <XCircle className="h-[18px] w-[18px] text-rose-500 bg-card rounded-full" />
  }
  return <span className="block h-[18px] w-[18px] rounded-full border-2 border-border bg-card" />
}

function labelStatusStep(state: Ila2StepState): { text: string; tone: string } {
  if (state === 'done') {
    return {
      text: 'Selesai',
      tone: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
    }
  }
  if (state === 'active') {
    return {
      text: 'Sedang dicek',
      tone: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    }
  }
  if (state === 'invalid') {
    return {
      text: 'Batal',
      tone: 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
    }
  }
  return {
    text: 'Menunggu',
    tone: 'bg-secondary text-muted-foreground',
  }
}

function getMobileVerdict(signal: Signal): {
  label: string
  badgeClass: string
  summary: string
} {
  const dirText = signal.direction === 'BUY' || signal.direction === 'SELL' ? ` ${signal.direction}` : ''
  if (
    !isFinal(signal.status) &&
    (signal.status === 'READY_TO_ENTRY' || signal.status === 'OPPORTUNITY')
  ) {
    return {
      label: `Siap Entry${dirText}`,
      badgeClass: 'bg-emerald-700 text-white dark:bg-emerald-600 dark:text-white',
      summary: 'Semua syarat sudah terpenuhi. Periksa level harga lalu ambil keputusan.',
    }
  }
  if (
    signal.status === 'WAIT_LTF_CISD' ||
    signal.status === 'WAIT_ILA3_CISD' ||
    signal.status === 'WAIT_ILA3_LTF_CISD_1' ||
    signal.status === 'WAIT_ILA3_LTF_CISD_2'
  ) {
    return {
      label: 'Hampir Siap',
      badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30',
      summary: 'Area utama sudah valid. Sistem sedang menunggu konfirmasi pemicu entry.',
    }
  }
  if (
    signal.status === 'WAIT_HTF_CANDLE_CLOSE' ||
    signal.status === 'WAIT_ILA3_SSMT' ||
    signal.status === 'WAIT_ILA3_MTF_REVERSAL' ||
    signal.status === 'WAIT_ILA3_MTF_FVG_RETR'
  ) {
    return {
      label: 'Menunggu Konfirmasi',
      badgeClass: 'bg-secondary text-foreground border border-border',
      summary: 'Harga sudah menyentuh area pantau. Menunggu konfirmasi penutupan struktur.',
    }
  }
  if (signal.status === 'INVALIDATED' || signal.status === 'CANCELLED') {
    return {
      label: 'Setup Batal',
      badgeClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-400 border border-rose-500/25',
      summary: 'Struktur harga berubah sehingga setup ini dibatalkan otomatis.',
    }
  }
  if (signal.status === 'CONSUMED') {
    return {
      label: 'Sudah Dieksekusi',
      badgeClass: 'bg-secondary text-foreground border border-border',
      summary: 'Setup ini sudah dieksekusi ke akun broker.',
    }
  }
  if (signal.status === 'REJECTED') {
    return {
      label: 'Tertahan',
      badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30',
      summary: 'Setup valid namun tertahan aturan risiko atau kondisi broker.',
    }
  }
  return {
    label: 'Sedang Memantau',
    badgeClass: 'bg-secondary text-muted-foreground border border-border',
    summary: 'Radar aktif memantau pergerakan harga ke area penting berikutnya.',
  }
}

/**
 * SignalTechnicalTimeline merender vertical stepper alur analisis (HTF -> LTF -> Entry)
 * secara terpisah untuk ILA 2.0 dan ILA 3.0. Dipakai ulang oleh SignalDetail dan
 * halaman detail posisi/riwayat agar tampilannya konsisten 100%.
 */
export function SignalTechnicalTimeline({ signal }: { signal: Signal }) {
  const isILA3 = signal.strategy_version === 'ila-3.0'
  const ila3 = isILA3 ? buildIla3Timeline(signal) : null
  const ila2 = isILA3 ? null : buildIla2Timeline(signal)
  const digits = priceDigits(signal.symbol, signal.entry_price || signal.cisd?.cisd_level)
  const dirColor =
    signal.direction === 'BUY'
      ? 'text-emerald-600 dark:text-emerald-400'
      : signal.direction === 'SELL'
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-muted-foreground'

  if (isILA3 && ila3) {
    return (
      /* Layout Vertical Stepper (Left Alignment) untuk New ILA 3.0 — seragam dengan ILA 2.0 */
      <ol className="relative text-left rounded-xl border border-border/80 bg-secondary/10 p-3.5 sm:p-4">
        {ila3.steps.map((step) => (
          <li key={step.id} className="relative pl-7 pb-5">
            <span
              aria-hidden="true"
              className={cn(
                'absolute left-[8.5px] top-5 bottom-0 w-px',
                step.state === 'done' ? 'bg-emerald-500/60' : 'bg-border',
              )}
            />
            <span className="absolute left-0 top-0.5">
              <StepMarker state={step.state} />
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-foreground">
                {step.title}
              </span>
              <Badge
                variant={step.state === 'done' ? 'default' : 'outline'}
                className="text-[10px] font-mono"
              >
                {step.badge}
              </Badge>
              {step.id === 'cisd' && ila3.cisdLevel !== undefined && (
                <span className="ml-auto rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                  CISD{' '}
                  <strong className="font-semibold text-foreground">
                    {formatPrice(ila3.cisdLevel, digits)}
                  </strong>
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] font-medium text-foreground">
              {step.headline}
            </p>
            <SubstepList items={step.substeps} />
          </li>
        ))}

        {/* Step 4: Entry */}
        <li className="relative pl-7">
          <span className="absolute left-0 top-0.5">
            <StepMarker state={ila3.entry.state} />
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-foreground">
              Entry
            </span>
            <Badge
              variant={ila3.entry.confirmed ? 'default' : 'outline'}
              className="text-[10px] font-mono"
            >
              {ila3.entry.confirmed
                ? 'Terkonfirmasi'
                : ila3.entry.state === 'invalid'
                  ? 'Invalid'
                  : 'Belum ada'}
            </Badge>
          </div>
          <p className="mt-1 text-[13px] font-medium text-foreground">
            {ila3.entry.headline}
          </p>
          {ila3.entry.confirmed && ila3.entry.entryPrice !== undefined ? (
            <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border border-border/70 bg-card p-3 sm:grid-cols-4">
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Posisi
                </dt>
                <dd className={cn('mt-0.5 font-mono text-sm font-bold', dirColor)}>
                  {ila3.entry.direction}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Entry
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                  {formatPrice(ila3.entry.entryPrice, digits)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  SL
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  {ila3.entry.stopLoss !== undefined ? formatPrice(ila3.entry.stopLoss, digits) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  TP{ila3.entry.riskReward ? ` (1:${formatNumber(ila3.entry.riskReward, 0)})` : ''}
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {ila3.entry.takeProfit !== undefined ? formatPrice(ila3.entry.takeProfit, digits) : '—'}
                </dd>
              </div>
            </dl>
          ) : ila3.entry.note ? (
            <p className="mt-1 text-xs text-muted-foreground">{ila3.entry.note}</p>
          ) : null}
        </li>
      </ol>
    )
  }

  if (!ila2) return null

  return (
    /* Layout Vertical Stepper (Left Alignment) untuk New ILA 2.0 */
    <ol className="relative text-left rounded-xl border border-border/80 bg-secondary/10 p-3.5 sm:p-4">
      {/* Step 1: HTF */}
      <li className="relative pl-7 pb-5">
        <span
          aria-hidden="true"
          className={cn(
            'absolute left-[8.5px] top-5 bottom-0 w-px',
            ila2.htf.state === 'done' ? 'bg-emerald-500/60' : 'bg-border',
          )}
        />
        <span className="absolute left-0 top-0.5">
          <StepMarker state={ila2.htf.state} />
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-foreground">
            {ila2.htf.title}
          </span>
          <Badge
            variant={ila2.htf.state === 'done' ? 'default' : 'outline'}
            className="text-[10px] font-mono"
          >
            {ila2.htf.state === 'done'
              ? 'C2 Valid'
              : ila2.htf.state === 'invalid'
                ? 'Invalid'
                : 'Menunggu'}
          </Badge>
        </div>
        <p className="mt-1 text-[13px] font-medium text-foreground">
          {ila2.htf.headline}
        </p>
        <SubstepList items={ila2.htf.substeps} />
      </li>
      {/* Step 2: LTF */}
      <li className="relative pl-7 pb-5">
        <span
          aria-hidden="true"
          className={cn(
            'absolute left-[8.5px] top-5 bottom-0 w-px',
            ila2.ltf.state === 'done' ? 'bg-emerald-500/60' : 'bg-border',
          )}
        />
        <span className="absolute left-0 top-0.5">
          <StepMarker state={ila2.ltf.state} />
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-foreground">
            {ila2.ltf.title}
          </span>
          <Badge
            variant={ila2.ltf.state === 'done' ? 'default' : 'outline'}
            className="text-[10px] font-mono"
          >
            {ila2.ltf.state === 'done'
              ? 'CISD Valid'
              : ila2.ltf.state === 'active'
                ? 'Memantau'
                : ila2.ltf.state === 'invalid'
                  ? 'Invalid'
                  : 'Menunggu HTF'}
          </Badge>
          {ila2.ltf.cisdLevel !== undefined && (
            <span className="ml-auto rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
              CISD{' '}
              <strong className="font-semibold text-foreground">
                {formatPrice(ila2.ltf.cisdLevel, digits)}
              </strong>
            </span>
          )}
        </div>
        <SubstepList items={ila2.ltf.substeps} />
      </li>

      {/* Step 3: Entry */}
      <li className="relative pl-7">
        <span className="absolute left-0 top-0.5">
          <StepMarker state={ila2.entry.state} />
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-foreground">
            Entry
          </span>
          <Badge
            variant={ila2.entry.confirmed ? 'default' : 'outline'}
            className="text-[10px] font-mono"
          >
            {ila2.entry.confirmed
              ? 'Terkonfirmasi'
              : ila2.entry.state === 'invalid'
                ? 'Invalid'
                : 'Belum ada'}
          </Badge>
        </div>
        <p className="mt-1 text-[13px] font-medium text-foreground">
          {ila2.entry.headline}
        </p>
        {ila2.entry.confirmed && ila2.entry.entryPrice !== undefined ? (
          <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border border-border/70 bg-card p-3 sm:grid-cols-4">
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Posisi
              </dt>
              <dd className={cn('mt-0.5 font-mono text-sm font-bold', dirColor)}>
                {ila2.entry.direction}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Entry
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                {formatPrice(ila2.entry.entryPrice, digits)}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                SL
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {ila2.entry.stopLoss !== undefined ? formatPrice(ila2.entry.stopLoss, digits) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                TP{ila2.entry.riskReward ? ` (1:${formatNumber(ila2.entry.riskReward, 0)})` : ''}
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {ila2.entry.takeProfit !== undefined ? formatPrice(ila2.entry.takeProfit, digits) : '—'}
              </dd>
            </div>
          </dl>
        ) : ila2.entry.note ? (
          <p className="mt-1 text-xs text-muted-foreground">{ila2.entry.note}</p>
        ) : null}
      </li>
    </ol>
  )
}

/**
 * SignalDetail menampilkan satu sinyal radar dan parameter entry secara lengkap.
 */
export function SignalDetail({
  signal,
  mobileClean = false,
}: {
  signal: Signal
  /** Mode ringkas ramah pemula untuk layar mobile (tanpa nested card, teknis dilipat default). */
  mobileClean?: boolean
}) {
  const [techOpen, setTechOpen] = useState(false)
  useEffect(() => {
    setTechOpen(false)
  }, [signal.signal_id])

  const isILA3 = signal.strategy_version === 'ila-3.0'
  const cycleName = getCycleBadge(signal.strategy_version, signal.htf, signal.ltf)
  const ila3 = isILA3 ? buildIla3Timeline(signal) : null
  const ila2 = isILA3 ? null : buildIla2Timeline(signal)
  const digits = priceDigits(signal.symbol, signal.entry_price || signal.cisd?.cisd_level)
  const isLiveReady =
    !isFinal(signal.status) &&
    (signal.status === 'READY_TO_ENTRY' || signal.status === 'OPPORTUNITY')

  const dirColor =
    signal.direction === 'BUY'
      ? 'text-emerald-600 dark:text-emerald-400'
      : signal.direction === 'SELL'
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-muted-foreground'

  const technicalStepper = (isILA3 && ila3) || ila2 ? <SignalTechnicalTimeline signal={signal} /> : null

  if (mobileClean) {
    const verdict = getMobileVerdict(signal)
    const entryInfo = isILA3 ? ila3?.entry : ila2?.entry
    const nextSummary = ila3?.nextStepSummary ?? ila2?.nextStepSummary ?? null
    const simpleSteps: Array<{ id: string; title: string; state: Ila2StepState }> = isILA3 && ila3
      ? [
          { id: 'htf', title: '1. Area Pantau HTF', state: ila3.steps[0].state },
          { id: 'ssmt', title: '2. Konfirmasi Sesi (SSMT)', state: ila3.steps[1].state },
          { id: 'cisd', title: '3. Konfirmasi Entry LTF', state: ila3.steps[2].state },
        ]
      : ila2
        ? [
            { id: 'htf', title: '1. Area Pantau HTF', state: ila2.htf.state },
            { id: 'ltf', title: '2. Konfirmasi Entry LTF', state: ila2.ltf.state },
            { id: 'entry', title: '3. Siap Eksekusi', state: ila2.entry.state },
          ]
        : []

    const isBrokerReject =
      Boolean(signal.reject_reason) &&
      signal.status === 'REJECTED' &&
      /slippage|ditolak|broker|margin|lot|invalid stops/i.test(signal.reject_reason ?? '')

    return (
      <div className="space-y-3.5 rounded-2xl border border-border bg-card p-3.5 shadow-sm">
        {/* Verdict & Arah Utama */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold',
                  verdict.badgeClass,
                )}
              >
                {verdict.label}
              </span>
              {!isLiveReady && (signal.direction === 'BUY' || signal.direction === 'SELL') && (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                    signal.direction === 'BUY'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                      : 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
                  )}
                >
                  {signal.direction === 'BUY' ? (
                    <TrendingUp className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="h-3 w-3" aria-hidden="true" />
                  )}
                  {signal.direction}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {cycleName && (
                <span className="text-[11px] font-medium text-muted-foreground">
                  {cycleName}
                </span>
              )}
              <TimeframeBadge htf={signal.htf} ltf={signal.ltf} />
            </div>
          </div>
          <p className="text-xs leading-relaxed text-foreground">
            {nextSummary ?? signal.next_action ?? verdict.summary}
          </p>
        </div>

        {/* Parameter Harga + Aksi Eksekusi Langsung (jika sudah siap entry) */}
        {entryInfo?.confirmed && entryInfo.entryPrice !== undefined && (
          <div className="space-y-2.5 rounded-xl border border-border/80 bg-secondary/20 p-3">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Entry
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-bold tabular-nums text-foreground">
                  {formatPrice(entryInfo.entryPrice, digits)}
                </dd>
              </div>
              <div className="text-right">
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Risk : Reward
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-bold tabular-nums text-foreground">
                  {entryInfo.riskReward ? `1:${formatNumber(entryInfo.riskReward, 1)}` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Stop Loss
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  {entryInfo.stopLoss !== undefined ? formatPrice(entryInfo.stopLoss, digits) : '—'}
                </dd>
              </div>
              <div className="text-right">
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Take Profit
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {entryInfo.takeProfit !== undefined ? formatPrice(entryInfo.takeProfit, digits) : '—'}
                </dd>
              </div>
            </dl>
            {signal.can_confirm && !signal.reject_reason && <TombolEksekusi signal={signal} />}
          </div>
        )}

        {/* Alasan penahanan / reject broker */}
        {signal.reject_reason && (
          <div
            className={cn(
              'space-y-2 rounded-xl border-l-2 bg-secondary/20 py-2 pl-3 pr-2.5',
              isBrokerReject ? 'border-rose-500' : 'border-foreground',
            )}
          >
            <div>
              <span
                className={cn(
                  'text-[10.5px] font-semibold uppercase tracking-wide',
                  isBrokerReject ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground',
                )}
              >
                {isBrokerReject ? 'Eksekusi Ditolak Broker' : 'Penahanan Sistem'}
              </span>
              <p className="mt-0.5 text-xs leading-relaxed text-foreground">
                {signal.reject_reason}
              </p>
            </div>
            {signal.can_confirm && <TombolEksekusi signal={signal} />}
          </div>
        )}

        {/* Progres Ringkas 3 Tahap (Bahasa Awam) */}
        {simpleSteps.length > 0 && (
          <div className="space-y-1.5 border-t border-border/60 pt-3">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="font-semibold uppercase tracking-wider">Progres Setup</span>
              <span className="font-mono tabular-nums">
                {isILA3 ? `${ila3?.completedSteps ?? 0} / 3` : `${ila2?.completedSteps ?? 0} / 3`}
              </span>
            </div>
            <ul className="space-y-1.5">
              {simpleSteps.map((step) => {
                const status = labelStatusStep(step.state)
                return (
                  <li
                    key={step.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-secondary/25 px-2.5 py-2"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-foreground">
                      <StepMarker state={step.state} />
                      <span className="truncate">{step.title}</span>
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-semibold',
                        status.tone,
                      )}
                    >
                      {status.text}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {/* Detail Teknis Collapsible (dilipat bawaan agar tidak menakuti pemula) */}
        {technicalStepper && (
          <div className="border-t border-border/60 pt-2">
            <button
              type="button"
              onClick={() => setTechOpen((open) => !open)}
              aria-expanded={techOpen}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-border/80 bg-secondary/20 px-3 py-2 text-left text-xs font-semibold text-foreground transition-[background-color,border-color,transform] duration-150 hover:bg-secondary/40 active:scale-[0.98]"
            >
              <span>
                {techOpen ? 'Sembunyikan detail teknis' : 'Lihat detail teknis (HTF / CISD / SSMT)'}
              </span>
              <ChevronDown
                className={cn(
                  'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150',
                  techOpen && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </button>

            {techOpen && (
              <div className="mt-3 space-y-3">
                {technicalStepper}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-2.5 text-[11px] text-muted-foreground">
                  <span>Terbit: {formatDualDateTime(signal.published_at)}</span>
                  <span>Batas: {formatDualDateTime(signal.expires_at)}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <Card className="overflow-hidden border-border bg-card shadow-sm">
      <CardHeader className="border-b border-border/60 bg-secondary/20 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <CardTitle className="text-xl font-bold tracking-tight">{signal.symbol}</CardTitle>
            <span
              className={cn(
                'inline-flex items-center gap-1 font-mono text-sm font-bold',
                dirColor,
              )}
            >
              {signal.direction === 'BUY' ? (
                <TrendingUp className="h-4 w-4" />
              ) : signal.direction === 'SELL' ? (
                <TrendingDown className="h-4 w-4" />
              ) : null}
              {signal.direction}
            </span>
            <Badge variant="outline" className="font-mono text-[10.5px]">
              {signal.strategy_version}
            </Badge>
            {cycleName && (
              <Badge variant="outline" className="text-[10px] font-medium border-primary/20 bg-primary/5 text-primary">
                {cycleName}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            <TimeframeBadge htf={signal.htf} ltf={signal.ltf} />
            <StatusPill tone={SIGNAL_TONE[signal.status]}>
              {SIGNAL_LABEL[signal.status]}
            </StatusPill>
          </div>
        </div>
        <CardDescription className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Radio
            className={cn(
              'h-3 w-3',
              isLiveReady ? 'text-emerald-500 animate-pulse motion-reduce:animate-none' : 'text-muted-foreground',
            )}
          />
          Analisis Pasar: {signal.strategy_version.toUpperCase()} · Terbit{' '}
          {formatDualDateTime(signal.published_at)}
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-5 pt-5">
        {/* Visual Radar Stepper: HTF vs (MTF) vs LTF */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {isILA3 ? `Progres Quarterly (${cycleName ?? 'Time Cycle'})` : `Progres ${cycleName ?? 'Time Cycle'}`}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {isILA3 ? ila3?.label : `${ila2?.completedSteps ?? 0} / 3 Tahap`}
            </span>
          </div>

          {technicalStepper}
        </div>

        {signal.reject_reason && (() => {
          const isBrokerReject =
            signal.status === 'REJECTED' &&
            /slippage|ditolak|broker|margin|lot|invalid stops/i.test(signal.reject_reason)
          return (
            <div
              className={cn(
                'space-y-2.5 border-l-2 pl-3 py-1',
                isBrokerReject ? 'border-rose-500' : 'border-foreground',
              )}
            >
              <div>
                <span
                  className={cn(
                    'text-[11px] font-semibold uppercase tracking-wide',
                    isBrokerReject ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground',
                  )}
                >
                  {isBrokerReject ? 'Eksekusi Ditolak Broker' : 'Penahanan Sistem'}
                </span>
                <p className="text-[13px] text-foreground">{signal.reject_reason}</p>
              </div>
              {signal.can_confirm && <TombolEksekusi signal={signal} />}
            </div>
          )
        })()}

        {(() => {
          const nextSummary = ila3?.nextStepSummary ?? ila2?.nextStepSummary ?? null
          if (!nextSummary && !signal.next_action) return null
          return (
            <div className="space-y-1.5 rounded-xl border border-border bg-secondary/20 px-3.5 py-2.5 text-xs">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-2">
                <span className="shrink-0 font-semibold text-muted-foreground">
                  Langkah Berikutnya:
                </span>
                <span className="min-w-0 break-words font-medium text-foreground">
                  {nextSummary ?? signal.next_action}
                </span>
              </div>
              {nextSummary &&
                signal.next_action &&
                signal.next_action.trim() !== nextSummary.trim() && (() => {
                  const detailItems = formatSignalDetailItems(signal.next_action, digits)
                  if (detailItems.length === 0) return null
                  return (
                    <details className="pt-0.5 text-[11px] text-muted-foreground">
                      <summary className="inline-flex min-h-[32px] cursor-pointer select-none items-center font-medium text-muted-foreground/90 hover:text-foreground">
                        Detail
                      </summary>
                      <ul className="mt-1.5 space-y-1 rounded-lg border border-border/60 bg-background/70 px-2.5 py-2 text-[11px] leading-relaxed">
                        {detailItems.map((item, idx) => (
                          <li key={`${item.label}-${idx}`} className="flex items-start gap-2">
                            <span className="shrink-0 font-semibold text-foreground/80">
                              {item.label}:
                            </span>
                            <span className="min-w-0 break-words text-muted-foreground">
                              {item.text}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )
                })()}
            </div>
          )
        })()}

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-3 text-[11px] text-muted-foreground">
          <span>Terbit: {formatDualDateTime(signal.published_at)}</span>
          <span>Batas Waktu: {formatDualDateTime(signal.expires_at)}</span>
        </div>
      </CardContent>
    </Card>
  )
}
