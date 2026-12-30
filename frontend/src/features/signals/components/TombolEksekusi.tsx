import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Clock, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { useAccounts, useConfirmApproval, useDeclineApproval, useIssueApproval } from '@/lib/queries'
import type { Signal } from '@/types/api'
import { cn } from '@/lib/utils'
import {
  ALL_REMAINING_ACCOUNTS,
  ExecutionAccountPicker,
  executeAccountsForSignal,
  formatBatchOutcomeMessage,
  sortEligibleAccounts,
} from './ExecutionAccountPicker'

/**
 * sisaWaktu memecah selisih waktu menjadi menit dan detik yang aman ditampilkan.
 * Nilai negatif berarti batas waktu sudah lewat.
 */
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

/**
 * TombolEksekusi menampilkan pilihan keputusan untuk sinyal yang menunggu user.
 *
 * Dipakai pada sinyal berstatus READY_TO_ENTRY dan OPPORTUNITY. Hitung mundur
 * ditampilkan supaya user tahu batas waktunya, bukan menebak. Setelah lewat,
 * tombol dimatikan dengan alasan yang jelas — bukan dibiarkan gagal saat ditekan.
 */
export function TombolEksekusi({
  signal,
  onSelesai,
}: {
  signal: Signal
  onSelesai?: () => void
}) {
  const queryClient = useQueryClient()
  const issue = useIssueApproval()
  const konfirmasi = useConfirmApproval()
  const tolak = useDeclineApproval()
  const accountsQuery = useAccounts()

  const [executedLocalIds, setExecutedLocalIds] = useState<string[]>([])
  const [executingProgress, setExecutingProgress] = useState<{ current: number; total: number } | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; hasError: boolean } | null>(null)
  const [selectedAccountId, setSelectedAccountId] = useState<string>('')

  const executedSet = useMemo(() => {
    const s = new Set<string>(signal.executed_account_ids ?? [])
    for (const id of executedLocalIds) s.add(id)
    return s
  }, [signal.executed_account_ids, executedLocalIds])

  const eligibleAccounts = useMemo(() => {
    const all = accountsQuery.data ?? []
    const ids = signal.eligible_account_ids
    if (!ids || ids.length === 0) return []
    const idSet = new Set(ids)
    return sortEligibleAccounts(all.filter((acc) => acc.is_active && idSet.has(acc.id) && !executedSet.has(acc.id)))
  }, [accountsQuery.data, signal.eligible_account_ids, executedSet])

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

  // Waktu sekarang diperbarui tiap detik hanya selama masih ada sisa waktu.
  const [sekarang, setSekarang] = useState(() => Date.now())
  useEffect(() => {
    const sisa = sisaWaktu(signal.expires_at, Date.now())
    if (sisa.habis) return
    const timer = window.setInterval(() => setSekarang(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [signal.expires_at])

  // Eksekusi via konektor lokal (MT5/Desktop/Android) bersifat asinkron:
  // refresh daftar sinyal & posisi beberapa detik setelah terkirim agar hasil akhir
  // broker (terbuka atau ditolak karena slippage/margin) langsung tampil tanpa F5.
  useEffect(() => {
    if (!konfirmasi.isSuccess || konfirmasi.data?.status !== 'CONSUMED') return
    const t1 = window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ['signals'] })
      void queryClient.invalidateQueries({ queryKey: ['positions'] })
    }, 2500)
    const t2 = window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ['signals'] })
      void queryClient.invalidateQueries({ queryKey: ['positions'] })
    }, 6000)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
  }, [konfirmasi.isSuccess, konfirmasi.data?.status, queryClient])

  const sisa = sisaWaktu(signal.expires_at, sekarang)
  const hasMultiEligible = (signal.eligible_account_ids?.length ?? 0) > 0
  const allAccountsDone = hasMultiEligible && eligibleAccounts.length === 0
  const sudahSelesai = tolak.isSuccess || (!hasMultiEligible && konfirmasi.isSuccess) || allAccountsDone
  const sibuk =
    executingProgress !== null || issue.isPending || konfirmasi.isPending || tolak.isPending || sudahSelesai
  const pesan =
    feedback?.text ??
    konfirmasi.data?.message ??
    konfirmasi.error?.message ??
    tolak.data?.message ??
    tolak.error?.message
  const ditolakBroker = feedback?.hasError ?? konfirmasi.data?.status === 'REJECTED'

  const bisaDieksekusi = signal.can_confirm && !sisa.habis && !sudahSelesai

  const eksekusi = async () => {
    setFeedback(null)
    const targets = isAllSelected
      ? eligibleAccounts
      : selectedAccount
        ? [selectedAccount]
        : []

    if (targets.length === 0) {
      // Token diterbitkan saat tombol ditekan, bukan saat halaman dibuka: token
      // berumur pendek, dan menerbitkannya lebih awal hanya membuatnya basi.
      const hasil = await issue.mutateAsync(signal.signal_id)
      if (!hasil.can_confirm) return
      await konfirmasi.mutateAsync(hasil.token)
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
    if (!hasil.token) return
    await tolak.mutateAsync(hasil.token)
    onSelesai?.()
  }

  const blokir = !feedback && issue.data && !issue.data.can_confirm ? issue.data.blocked_reason : ''
  const actionLabel = executingProgress
    ? executingProgress.total > 1
      ? `Mengirim ${executingProgress.current}/${executingProgress.total}...`
      : 'Mengirim...'
    : isAllSelected
      ? `Eksekusi di ${eligibleAccounts.length} Akun`
      : selectedAccount && hasMultiEligible
        ? `Eksekusi di ${selectedAccount.label}`
        : 'Eksekusi'

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {sisa.habis ? (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/60 px-2.5 py-1 text-[11px] text-muted-foreground">
            <Clock className="h-3 w-3" />
            Batas waktu sudah lewat
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/60 px-2.5 py-1 text-[11px] font-medium tabular-nums">
            <Clock className="h-3 w-3" />
            Berlaku {formatSisa(sisa.detik)} lagi
          </span>
        )}

        <ExecutionAccountPicker
          accounts={eligibleAccounts}
          executedCount={executedSet.size}
          value={effectiveSelection}
          onChange={setSelectedAccountId}
          disabled={sibuk}
          compact
        />

        <Button
          size="sm"
          className="h-8 gap-1.5 text-xs"
          disabled={!bisaDieksekusi || sibuk}
          onClick={() => void eksekusi()}
        >
          {executingProgress !== null || konfirmasi.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
          {actionLabel}
        </Button>

        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 text-xs"
          disabled={sisa.habis || sibuk}
          onClick={() => void lewati()}
        >
          <X className="h-3.5 w-3.5" />
          Lewati
        </Button>
      </div>

      {blokir && (
        <p className="text-[11px] text-muted-foreground">{blokir}</p>
      )}
      {pesan && (
        <p
          className={cn(
            'text-[11px]',
            konfirmasi.isError || tolak.isError || ditolakBroker
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-emerald-600 dark:text-emerald-400',
          )}
        >
          {pesan}
        </p>
      )}
    </div>
  )
}
