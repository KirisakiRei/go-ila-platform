import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Loader2,
  X,
  Zap,
} from 'lucide-react'
import { Badge, Button, Card, CardContent } from '@/components/ui'
import { formatDualDateTime, formatNumber } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { useAccounts, useConfirmApproval, useDeclineApproval, useIssueApproval } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { Signal } from '@/types/api'
import { getCycleBadge } from '../lib/status'
import { isRadarProgressSignal } from '../lib/outcome'
import { resolveCycleShortName } from '../lib/signal-slots'
import {
  ALL_REMAINING_ACCOUNTS,
  ExecutionAccountPicker,
  executeAccountsForSignal,
  formatBatchOutcomeMessage,
  sortEligibleAccounts,
} from './ExecutionAccountPicker'
import { TimeframeBadge } from './TimeframeBadge'

const CRYPTO_BASES = [
  'BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'LTC', 'DOGE', 'ADA',
  'AVAX', 'DOT', 'MATIC', 'LINK', 'TRX', 'SHIB', 'XBT',
]

const INDEX_SYMBOLS = [
  'USTEC', 'NAS100', 'US100', 'NDX',
  'US30', 'DOW30', 'DJ30',
  'US500', 'SPX500', 'SP500',
  'GER40', 'DE40', 'DAX40',
  'UK100', 'JP225', 'HK50',
]

export function formatInstrumentDistance(
  symbol: string,
  entryPrice: number,
  distance: number,
  sign: '+' | '-',
): string {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const absDist = Math.abs(distance)

  const isCrypto =
    clean.endsWith('USDT') ||
    clean.endsWith('USDC') ||
    clean.endsWith('BUSD') ||
    CRYPTO_BASES.some((b) => clean.startsWith(b))
  if (isCrypto) {
    const distDigits = absDist >= 10 ? 2 : absDist >= 1 ? 3 : 4
    const pct = entryPrice > 0 ? (absDist / entryPrice) * 100 : 0
    return `${sign}$${formatNumber(absDist, distDigits)} (${formatNumber(pct, 2)}%)`
  }

  if (INDEX_SYMBOLS.some((idx) => clean.startsWith(idx))) {
    return `${sign}${formatNumber(absDist, 1)} poin`
  }

  if (clean.includes('XAU') || clean.includes('GOLD')) {
    return `${sign}${formatNumber(absDist * 10, 1)} pips`
  }

  if (clean.includes('XAG') || clean.includes('SILVER')) {
    return `${sign}${formatNumber(absDist * 100, 1)} pips`
  }

  if (clean.includes('JPY')) {
    return `${sign}${formatNumber(absDist * 100, 1)} pips`
  }

  return `${sign}${formatNumber(absDist * 10000, 1)} pips`
}

function sisaWaktu(expiresAt: string, sekarang: number) {
  const selesai = new Date(expiresAt).getTime()
  if (!Number.isFinite(selesai)) return { habis: true, detik: 0 }
  const detik = Math.floor((selesai - sekarang) / 1000)
  return { habis: detik <= 0, detik: Math.max(0, detik) }
}

function formatSisa(detik: number) {
  if (detik >= 3600) {
    const jam = Math.floor(detik / 3600)
    const menit = Math.floor((detik % 3600) / 60)
    return `${jam}j ${menit}m`
  }
  const menit = Math.floor(detik / 60)
  const sisaDetik = detik % 60
  return `${menit}m ${String(sisaDetik).padStart(2, '0')}s`
}

export function CallEntryAlertBanner({
  signals,
  onSelesai,
  mobileCompact = false,
  onViewDetail,
}: {
  signals: Signal[]
  onSelesai?: () => void
  /** Mode ringkas carousel untuk home Radar mobile (swipe/next + tombol Lihat Detail). */
  mobileCompact?: boolean
  /** Handler opsional untuk melompat ke halaman detail pair + cycle sinyal aktif. */
  onViewDetail?: (signal: Signal) => void
}) {
  const readyCandidates = useMemo(
    () =>
      signals.filter(
        (s) =>
          s.is_watched !== false &&
          (s.status === 'READY_TO_ENTRY' || s.status === 'OPPORTUNITY'),
      ),
    [signals],
  )
  const [sekarang, setSekarang] = useState(() => Date.now())

  // Hanya jalankan timer 1 detik bila ada sinyal siap entry yang masih memiliki batas waktu.
  const hasLiveCandidate = useMemo(
    () =>
      readyCandidates.some((s) => {
        const exp = new Date(s.expires_at).getTime()
        return Number.isFinite(exp) && exp > sekarang
      }),
    [readyCandidates, sekarang],
  )

  useEffect(() => {
    if (!hasLiveCandidate) return
    const timer = window.setInterval(() => setSekarang(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [hasLiveCandidate])

  // Hanya tampilkan sinyal yang READY_TO_ENTRY atau OPPORTUNITY dan BELUM expired.
  // Deduplikasi per (symbol, strategy, htf, ltf) agar baris radar status-* dan
  // baris sinyal entry untuk setup yang sama tidak muncul ganda di carousel.
  const activeEntries = useMemo(() => {
    const live = readyCandidates
      .filter((s) => {
        const expiredTime = new Date(s.expires_at).getTime()
        return Number.isFinite(expiredTime) && expiredTime > sekarang
      })
      .sort((a, b) => {
        const aRadar = isRadarProgressSignal(a) ? 1 : 0
        const bRadar = isRadarProgressSignal(b) ? 1 : 0
        if (aRadar !== bRadar) return aRadar - bRadar
        if (a.can_confirm !== b.can_confirm) return a.can_confirm ? -1 : 1
        return new Date(b.published_at).getTime() - new Date(a.published_at).getTime()
      })

    const byKey = new Map<string, Signal>()
    for (const sig of live) {
      const key = `${sig.symbol.toUpperCase()}|${sig.strategy_version}|${sig.htf.toUpperCase()}|${sig.ltf.toUpperCase()}`
      if (!byKey.has(key)) {
        byKey.set(key, sig)
      }
    }
    return Array.from(byKey.values()).sort(
      (a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime(),
    )
  }, [readyCandidates, sekarang])

  const [selectedIndex, setSelectedIndex] = useState(0)
  const trackRef = useRef<HTMLDivElement | null>(null)

  // Jika tidak ada sinyal aktif yang belum expired, card alert TIDAK ditampilkan
  if (activeEntries.length === 0) {
    return null
  }

  // Pastikan index aman bila jumlah sinyal berubah
  const safeIndex = selectedIndex < activeEntries.length ? selectedIndex : 0

  if (mobileCompact) {
    const handleTrackScroll = () => {
      const track = trackRef.current
      if (!track || activeEntries.length <= 1) return
      const step = track.clientWidth + 12 // w-full + gap-3 (12px)
      if (step <= 0) return
      const next = Math.max(0, Math.min(activeEntries.length - 1, Math.round(track.scrollLeft / step)))
      if (next !== safeIndex) setSelectedIndex(next)
    }

    const scrollToCard = (idx: number) => {
      setSelectedIndex(idx)
      const track = trackRef.current
      if (!track) return
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const step = track.clientWidth + 12
      track.scrollTo({
        left: idx * step,
        behavior: reduced ? 'auto' : 'smooth',
      })
    }

    return (
      <div className="space-y-1.5">
        <div
          ref={trackRef}
          onScroll={handleTrackScroll}
          role="region"
          aria-roledescription="carousel"
          aria-label="Sinyal siap entry"
          className="flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth scrollbar-none"
        >
          {activeEntries.map((entry, idx) => (
            <div key={entry.signal_id} className="w-full shrink-0 snap-center">
              <SingleCallEntryCard
                signal={entry}
                totalEntries={activeEntries.length}
                currentIndex={idx}
                onSelectIndex={scrollToCard}
                onSelesai={onSelesai}
                mobileCompact
                onViewDetail={onViewDetail}
              />
            </div>
          ))}
        </div>

        {/* Pagination dots di luar card (model home screen HP) */}
        {activeEntries.length > 1 && (
          <div
            className="flex items-center justify-center"
            role="tablist"
            aria-label="Pilih kartu sinyal siap entry"
          >
            {activeEntries.map((entry, idx) => {
              const active = idx === safeIndex
              return (
                <button
                  key={entry.signal_id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`Sinyal siap entry ${idx + 1} dari ${activeEntries.length}: ${entry.symbol}`}
                  onClick={() => scrollToCard(idx)}
                  className="flex h-7 items-center justify-center rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className={cn(
                      'block h-1.5 rounded-full transition-[width,background-color] duration-200 ease-out',
                      active ? 'w-4 bg-foreground' : 'w-1.5 bg-muted-foreground/35',
                    )}
                  />
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  const activeSignal = activeEntries[safeIndex]

  if (!activeSignal) {
    return null
  }

  return (
    <SingleCallEntryCard
      key={activeSignal.signal_id}
      signal={activeSignal}
      totalEntries={activeEntries.length}
      currentIndex={safeIndex}
      onSelectIndex={setSelectedIndex}
      onSelesai={onSelesai}
      mobileCompact={false}
      onViewDetail={onViewDetail}
    />
  )
}

function SingleCallEntryCard({
  signal,
  totalEntries,
  currentIndex,
  onSelectIndex,
  onSelesai,
  mobileCompact = false,
  onViewDetail,
}: {
  signal: Signal
  totalEntries: number
  currentIndex: number
  onSelectIndex: (idx: number) => void
  onSelesai?: () => void
  mobileCompact?: boolean
  onViewDetail?: (signal: Signal) => void
}) {
  const issue = useIssueApproval()
  const konfirmasi = useConfirmApproval()
  const tolak = useDeclineApproval()
  const accountsQuery = useAccounts()

  const [executedLocalIds, setExecutedLocalIds] = useState<string[]>([])
  const [executingProgress, setExecutingProgress] = useState<{ current: number; total: number } | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; hasError: boolean } | null>(null)

  const executedSet = useMemo(() => {
    const s = new Set<string>(signal.executed_account_ids ?? [])
    for (const id of executedLocalIds) s.add(id)
    return s
  }, [signal.executed_account_ids, executedLocalIds])

  const eligibleAccounts = useMemo(() => {
    const all = accountsQuery.data ?? []
    const ids = signal.eligible_account_ids
    if (ids && ids.length > 0) {
      const idSet = new Set(ids)
      const remaining = all.filter((acc) => acc.is_active && idSet.has(acc.id) && !executedSet.has(acc.id))
      return sortEligibleAccounts(remaining)
    }
    return []
  }, [accountsQuery.data, signal.eligible_account_ids, executedSet])

  const [selectedAccountId, setSelectedAccountId] = useState<string>('')
  const effectiveSelection = useMemo(() => {
    if (eligibleAccounts.length === 0) return ''
    if (selectedAccountId === ALL_REMAINING_ACCOUNTS && eligibleAccounts.length > 1) {
      return ALL_REMAINING_ACCOUNTS
    }
    if (selectedAccountId && eligibleAccounts.some((a) => a.id === selectedAccountId)) {
      return selectedAccountId
    }
    return eligibleAccounts[0]?.id ?? ''
  }, [eligibleAccounts, selectedAccountId])

  const selectedAccount = useMemo(
    () => eligibleAccounts.find((a) => a.id === effectiveSelection),
    [eligibleAccounts, effectiveSelection],
  )
  const isAllSelected = effectiveSelection === ALL_REMAINING_ACCOUNTS && eligibleAccounts.length > 1

  const [sekarang, setSekarang] = useState(() => Date.now())
  useEffect(() => {
    const sisa = sisaWaktu(signal.expires_at, Date.now())
    if (sisa.habis) return
    const timer = window.setInterval(() => setSekarang(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [signal.expires_at])

  const sisa = sisaWaktu(signal.expires_at, sekarang)
  const allAccountsDone =
    (signal.eligible_account_ids?.length ?? 0) > 0 && eligibleAccounts.length === 0
  const sibuk =
    executingProgress !== null || issue.isPending || konfirmasi.isPending || tolak.isPending
  const bisaDieksekusi = signal.can_confirm && !sisa.habis && !allAccountsDone

  const cycle = getCycleBadge(signal.strategy_version, signal.htf, signal.ltf)
  const digits = priceDigits(signal.symbol, signal.entry_price)

  // Hitung selisih jarak SL/TP sesuai karakter instrumen (crypto/index/metal/JPY/forex)
  const slDistLabel = formatInstrumentDistance(
    signal.symbol,
    signal.entry_price,
    Math.abs(signal.entry_price - signal.stop_loss),
    '-',
  )
  const tpDistLabel = formatInstrumentDistance(
    signal.symbol,
    signal.entry_price,
    Math.abs(signal.take_profit - signal.entry_price),
    '+',
  )

  const eksekusi = async () => {
    setFeedback(null)
    const targets = isAllSelected
      ? eligibleAccounts
      : selectedAccount
        ? [selectedAccount]
        : []

    if (targets.length === 0) {
      const hasil = await issue.mutateAsync(signal.signal_id)
      if (!hasil.can_confirm) return
      const res = await konfirmasi.mutateAsync(hasil.token)
      setFeedback({
        text: res.message || 'Eksekusi terkirim. Status akhir mengikuti broker.',
        hasError: res.status === 'REJECTED',
      })
      onSelesai?.()
      return
    }

    setExecutingProgress({ current: 1, total: targets.length })
    try {
      const outcome = await executeAccountsForSignal(
        signal.signal_id,
        targets,
        (arg) => issue.mutateAsync(arg),
        (arg) => konfirmasi.mutateAsync(arg),
        (current, total) => setExecutingProgress({ current, total }),
      )
      if (outcome.succeededIDs.length > 0) {
        setExecutedLocalIds((prev) => Array.from(new Set([...prev, ...outcome.succeededIDs])))
        setSelectedAccountId('')
      }
      setFeedback(formatBatchOutcomeMessage(outcome, targets.length))
      if (outcome.succeededIDs.length > 0) {
        onSelesai?.()
      }
    } finally {
      setExecutingProgress(null)
    }
  }

  const lewati = async () => {
    setFeedback(null)
    const hasil = await issue.mutateAsync(
      selectedAccount
        ? { signalID: signal.signal_id, brokerAccountID: selectedAccount.id }
        : signal.signal_id,
    )
    if (!hasil.token) {
      if (hasil.blocked_reason) {
        setFeedback({ text: hasil.blocked_reason, hasError: true })
      }
      return
    }
    const res = await tolak.mutateAsync(hasil.token)
    setFeedback({ text: res.message || 'Sinyal dilewati.', hasError: false })
    onSelesai?.()
  }

  const actionLabel = executingProgress
    ? executingProgress.total > 1
      ? `Mengirim ${executingProgress.current}/${executingProgress.total}...`
      : 'Mengirim order...'
    : isAllSelected
      ? `Eksekusi di ${eligibleAccounts.length} Akun`
      : selectedAccount
        ? `Eksekusi di ${selectedAccount.label}`
        : 'Eksekusi Order Sekarang'

  const blokir = !feedback && issue.data && !issue.data.can_confirm ? issue.data.blocked_reason : ''
  const pesan =
    feedback?.text ??
    konfirmasi.data?.message ??
    konfirmasi.error?.message ??
    tolak.data?.message ??
    tolak.error?.message
  const pesanError =
    feedback?.hasError ?? (konfirmasi.isError || tolak.isError || konfirmasi.data?.status === 'REJECTED')

  if (mobileCompact) {
    const cycleShort = resolveCycleShortName(signal.strategy_version, signal.htf, signal.ltf)
    const isBuy = signal.direction === 'BUY'
    const isSell = signal.direction === 'SELL'

    return (
      <Card className="relative overflow-hidden border border-emerald-500/40 bg-card shadow-sm">
        {/* Header Ringkas: Arah + Pair + Cycle | Sisa Waktu */}
        <div className="flex items-center justify-between gap-2 border-b border-border/80 bg-emerald-500/[0.06] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold',
                isBuy
                  ? 'bg-emerald-700 text-white'
                  : isSell
                    ? 'bg-rose-600 text-white'
                    : 'bg-foreground text-background',
              )}
            >
              <Zap className="h-3 w-3 fill-current" aria-hidden="true" />
              {signal.direction || 'ENTRY'}
            </span>
            <span className="truncate font-mono text-sm font-bold tracking-tight text-foreground">
              {signal.symbol}
            </span>
            {cycleShort && (
              <span className="truncate text-[11px] font-medium text-muted-foreground">
                · {cycleShort} ({signal.htf}/{signal.ltf})
              </span>
            )}
          </div>

          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-foreground',
              sisa.detik <= 180 && 'border-rose-500/60 text-rose-600 dark:text-rose-400',
            )}
          >
            <Clock className="h-3 w-3" aria-hidden="true" />
            {formatSisa(sisa.detik)}
          </span>
        </div>

        <CardContent className="space-y-3 p-3.5">
          {/* Grid 2x2 Angka Inti (To The Point) */}
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-xl border border-border/70 bg-secondary/20 p-3">
            <div className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Entry
              </dt>
              <dd className="mt-0.5 truncate font-mono text-base font-bold tabular-nums text-foreground">
                {formatNumber(signal.entry_price, digits)}
              </dd>
            </div>

            <div className="min-w-0 text-right">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                R:R
              </dt>
              <dd className="mt-0.5 truncate font-mono text-base font-bold tabular-nums text-foreground">
                1 : {formatNumber(signal.risk_reward, 1)}
              </dd>
            </div>

            <div className="min-w-0 border-t border-border/50 pt-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Stop Loss
              </dt>
              <dd className="mt-0.5 truncate font-mono text-sm font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {formatNumber(signal.stop_loss, digits)}
              </dd>
              <p className="truncate text-[10.5px] text-muted-foreground">{slDistLabel}</p>
            </div>

            <div className="min-w-0 border-t border-border/50 pt-2 text-right">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Take Profit
              </dt>
              <dd className="mt-0.5 truncate font-mono text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatNumber(signal.take_profit, digits)}
              </dd>
              <p className="truncate text-[10.5px] text-muted-foreground">{tpDistLabel}</p>
            </div>
          </dl>

          {signal.reject_reason && (
            <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-2 text-[11.5px] text-muted-foreground">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" aria-hidden="true" />
              <span>
                <strong className="font-semibold text-foreground">Ditahan:</strong>{' '}
                {signal.reject_reason}
              </span>
            </div>
          )}

          {/* Pemilih Akun + Aksi Cepat Eksekusi / Lewati */}
          <div className="space-y-2">
            <ExecutionAccountPicker
              accounts={eligibleAccounts}
              executedCount={executedSet.size}
              value={effectiveSelection}
              onChange={setSelectedAccountId}
              disabled={sibuk}
            />
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="default"
                disabled={!bisaDieksekusi || sibuk}
                onClick={() => void eksekusi()}
                className="h-11 min-w-0 flex-1 gap-1.5 px-3 text-xs font-semibold shadow-sm"
              >
                {executingProgress !== null || konfirmasi.isPending || issue.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{actionLabel}</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={sisa.habis || sibuk}
                onClick={() => void lewati()}
                className="h-11 shrink-0 gap-1 px-3.5 text-xs font-medium"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Lewati
              </Button>
            </div>
          </div>

          {blokir && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-xs text-foreground"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{blokir}</span>
            </div>
          )}

          {pesan && (
            <div
              role={pesanError ? 'alert' : 'status'}
              aria-live="polite"
              className={cn(
                'rounded-md border px-3 py-2 text-xs',
                pesanError
                  ? 'border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300'
                  : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300',
              )}
            >
              {pesan}
            </div>
          )}

          {/* Footer Ringkas: Lihat Detail (dots pindah ke luar card) */}
          {onViewDetail && (
            <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
              <span className="text-[11px] text-muted-foreground">
                {executedSet.size > 0
                  ? `Terkirim ke ${executedSet.size} akun`
                  : 'Cek progres & chart setup ini'}
              </span>
              <button
                type="button"
                onClick={() => onViewDetail(signal)}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-foreground transition-[background-color,transform] duration-150 hover:bg-secondary/60 active:scale-[0.97]"
              >
                <span>Lihat Detail</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="relative overflow-hidden border border-border bg-card shadow-sm">
      {/* Top Banner Alert Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Badge
            variant="default"
            className="font-mono text-xs font-semibold gap-1.5 px-2.5 py-1 tracking-wider"
          >
            <Zap className="h-3.5 w-3.5 fill-current" />
            CALL ENTRY · {signal.direction}
          </Badge>

          <span className="text-base font-bold tracking-tight text-foreground font-mono">
            {signal.symbol}
          </span>

          <TimeframeBadge htf={signal.htf} ltf={signal.ltf} />

          <Badge variant="outline" className="font-mono text-[10px]">
            {signal.strategy_version}
          </Badge>

          {cycle && (
            <Badge variant="outline" className="text-[10px]">
              {cycle}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs">
          {/* Multi-signal selector if more than 1 setup is active */}
          {totalEntries > 1 && (
            <div className="flex items-center gap-1.5 border-r border-border/60 pr-3">
              <span className="text-xs font-medium text-muted-foreground">Setup:</span>
              {Array.from({ length: totalEntries }).map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Pilih setup siap entry ${i + 1}`}
                  aria-pressed={i === currentIndex}
                  onClick={() => onSelectIndex(i)}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-lg text-xs font-mono font-semibold transition-[transform,background-color,color] duration-150 ease-out active:scale-[0.97]',
                    i === currentIndex
                      ? 'bg-foreground text-background'
                      : 'bg-secondary text-muted-foreground hover:bg-secondary/80',
                  )}
                >
                  {i + 1}
                </button>
              ))}
            </div>
          )}

          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-xs font-medium tabular-nums border border-border bg-background',
              sisa.detik <= 180 && 'border-foreground font-bold animate-pulse',
            )}
          >
            <Clock className="h-3.5 w-3.5" />
            Sisa Waktu: {formatSisa(sisa.detik)}
          </span>
        </div>
      </div>

      <CardContent className="space-y-4 p-3.5 sm:p-5">
        {/* Parameter Order Grid */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5 sm:p-3">
            <span className="block truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sm:text-[10.5px]">
              Entry Price
            </span>
            <p className="mt-1 truncate font-mono text-base font-bold tabular-nums text-foreground sm:text-lg">
              {formatNumber(signal.entry_price, digits)}
            </p>
            <p className="truncate text-[10.5px] text-muted-foreground sm:text-[11px]">
              Harga Pembuka Sinyal
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5 sm:p-3">
            <span className="block truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Stop Loss
            </span>
            <p className="mt-1 truncate font-mono text-base font-bold tabular-nums text-rose-600 dark:text-rose-400 sm:text-lg">
              {formatNumber(signal.stop_loss, digits)}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {slDistLabel} batas risiko
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5 sm:p-3">
            <span className="block truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Take Profit
            </span>
            <p className="mt-1 truncate font-mono text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-lg">
              {formatNumber(signal.take_profit, digits)}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {tpDistLabel} target RR
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5 sm:p-3">
            <span className="block truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sm:text-[10.5px]">
              Risk : Reward
            </span>
            <p className="mt-1 truncate font-mono text-base font-bold tabular-nums text-foreground sm:text-lg">
              1 : {formatNumber(signal.risk_reward, 2)}
            </p>
            <p className="truncate text-[10.5px] text-muted-foreground sm:text-[11px]">
              Rasio Keuntungan
            </p>
          </div>
        </div>

        {signal.reject_reason && (
          <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground" />
            <span>
              <strong className="font-medium text-foreground">Auto-entry ditahan:</strong>{' '}
              {signal.reject_reason} Anda tetap dapat mengeksekusi manual.
            </span>
          </div>
        )}

        {/* Action Controls & Info Bar */}
        <div className="flex flex-col gap-3 border-t border-border pt-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground sm:text-[11.5px]">
            <span>Terbit: {formatDualDateTime(signal.published_at)}</span>
            <span>·</span>
            <span>
              {signal.strategy_version === 'ila-3.0'
                ? 'Konfirmasi: Quarterly SSMT + LTF CISD'
                : 'Konfirmasi: LTF CISD Valid'}
            </span>
            {executedSet.size > 0 && (
              <>
                <span>·</span>
                <span className="font-medium text-emerald-600 dark:text-emerald-400">
                  Terkirim ke {executedSet.size} akun
                </span>
              </>
            )}
          </div>

          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
            <ExecutionAccountPicker
              accounts={eligibleAccounts}
              executedCount={executedSet.size}
              value={effectiveSelection}
              onChange={setSelectedAccountId}
              disabled={sibuk}
            />

            <Button
              size="sm"
              variant="outline"
              disabled={sisa.habis || sibuk}
              onClick={() => void lewati()}
              className="h-11 w-full gap-1.5 text-xs font-medium sm:h-8 sm:w-auto"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Lewati
            </Button>

            <Button
              size="sm"
              variant="default"
              disabled={!bisaDieksekusi || sibuk}
              onClick={() => void eksekusi()}
              className="h-11 w-full gap-1.5 px-4 text-xs font-semibold shadow-sm sm:h-8 sm:w-auto"
            >
              {executingProgress !== null || konfirmasi.isPending || issue.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {actionLabel}
            </Button>
          </div>
        </div>

        {/* Warning / Error Notifications */}
        {blokir && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-xs text-foreground"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{blokir}</span>
          </div>
        )}

        {pesan && (
          <div
            role={pesanError ? 'alert' : 'status'}
            aria-live="polite"
            className={cn(
              'rounded-md border px-3 py-2 text-xs',
              pesanError
                ? 'border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300'
                : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300',
            )}
          >
            {pesan}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
