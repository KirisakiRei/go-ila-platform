import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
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
  const menit = Math.floor(detik / 60)
  const sisaDetik = detik % 60
  return `${menit}m ${String(sisaDetik).padStart(2, '0')}s`
}

export function CallEntryAlertBanner({
  signals,
  onSelesai,
}: {
  signals: Signal[]
  onSelesai?: () => void
}) {
  const [sekarang, setSekarang] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setSekarang(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // Hanya tampilkan sinyal yang READY_TO_ENTRY atau OPPORTUNITY dan BELUM expired
  const activeEntries = signals
    .filter((s) => {
      if (s.status !== 'READY_TO_ENTRY' && s.status !== 'OPPORTUNITY') {
        return false
      }
      const expiredTime = new Date(s.expires_at).getTime()
      return Number.isFinite(expiredTime) && expiredTime > sekarang
    })
    .sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime())

  const [selectedIndex, setSelectedIndex] = useState(0)

  // Jika tidak ada sinyal aktif yang belum expired, card alert TIDAK ditampilkan
  if (activeEntries.length === 0) {
    return null
  }

  // Pastikan index aman bila jumlah sinyal berubah
  const safeIndex = selectedIndex < activeEntries.length ? selectedIndex : 0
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
    />
  )
}

function SingleCallEntryCard({
  signal,
  totalEntries,
  currentIndex,
  onSelectIndex,
  onSelesai,
}: {
  signal: Signal
  totalEntries: number
  currentIndex: number
  onSelectIndex: (idx: number) => void
  onSelesai?: () => void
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
              <span className="text-[11px] font-medium text-muted-foreground">Setup:</span>
              {Array.from({ length: totalEntries }).map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSelectIndex(i)}
                  className={cn(
                    'flex h-5 w-5 items-center justify-center rounded text-[11px] font-mono font-semibold transition-colors',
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
            <span className="block truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sm:text-[10.5px]">
              Stop Loss
            </span>
            <p className="mt-1 truncate font-mono text-base font-bold tabular-nums text-foreground sm:text-lg">
              {formatNumber(signal.stop_loss, digits)}
            </p>
            <p className="truncate text-[10.5px] text-muted-foreground sm:text-[11px]">
              {slDistLabel} batas risiko
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-border bg-muted/20 p-2.5 sm:p-3">
            <span className="block truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sm:text-[10.5px]">
              Take Profit
            </span>
            <p className="mt-1 truncate font-mono text-base font-bold tabular-nums text-foreground sm:text-lg">
              {formatNumber(signal.take_profit, digits)}
            </p>
            <p className="truncate text-[10.5px] text-muted-foreground sm:text-[11px]">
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
            <span>Konfirmasi: LTF CISD Valid</span>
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
              className="h-10 w-full gap-1.5 text-xs font-medium sm:h-8 sm:w-auto"
            >
              <X className="h-3.5 w-3.5" />
              Lewati
            </Button>

            <Button
              size="sm"
              variant="default"
              disabled={!bisaDieksekusi || sibuk}
              onClick={() => void eksekusi()}
              className="h-10 w-full gap-1.5 px-4 text-xs font-semibold shadow-sm sm:h-8 sm:w-auto"
            >
              {executingProgress !== null || konfirmasi.isPending || issue.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              {actionLabel}
            </Button>
          </div>
        </div>

        {/* Warning / Error Notifications */}
        {blokir && (
          <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-xs text-foreground border border-border">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{blokir}</span>
          </div>
        )}

        {pesan && (
          <div
            className={cn(
              'rounded-md px-3 py-2 text-xs border',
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
