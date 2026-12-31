import { useEffect, useMemo, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Badge, Button, PageHeader, Section, Skeleton } from '@/components/ui'
import { approvalApi } from '@/lib/api'
import { queryKeys, useAccounts } from '@/lib/queries'
import { ApiError } from '@/lib/api-error'
import { formatDateTime, formatNumber } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import {
  ALL_REMAINING_ACCOUNTS,
  ExecutionAccountPicker,
  executeAccountsForSignal,
  formatBatchOutcomeMessage,
  sortEligibleAccounts,
} from '@/features/signals/components/ExecutionAccountPicker'

/**
 * pesanTautanGagal menerjemahkan kegagalan token menjadi kalimat yang bisa
 * ditindaklanjuti. Tanpa ini user hanya melihat pesan teknis dan buntu.
 */
function pesanTautanGagal(err: unknown): { judul: string; isi: string } {
  if (err instanceof ApiError) {
    if (err.isUnauthorized) {
      return {
        judul: 'Perlu masuk dulu',
        isi: 'Tautan konfirmasi hanya bisa dibuka dari akun pemilik sinyal. Masuk dulu, lalu buka tautannya lagi.',
      }
    }
    if (err.isNetworkProblem) {
      return {
        judul: 'Koneksi terputus',
        isi: 'Server tidak bisa dihubungi saat ini. Coba buka tautannya sekali lagi beberapa saat lagi.',
      }
    }
    		if (err.status === 410 || err.status === 404) {
    			return {
    				judul: 'Tautan sudah tidak berlaku',
    				isi: 'Tautan konfirmasi hanya berlaku sekali dan dalam waktu singkat. Setup ini mungkin sudah kedaluwarsa, sudah dieksekusi, atau sudah dibatalkan.',
    			}
    		}
    		if (err.status === 409 && err.message) {
    			// Backend sudah menuliskan sebabnya (tautan dipakai atau kedaluwarsa).
    			return { judul: 'Tautan sudah tidak berlaku', isi: err.message }
    		}
    if (err.message) return { judul: 'Tautan tidak bisa dipakai', isi: err.message }
  }
  return {
    judul: 'Tautan tidak berlaku',
    isi: 'Tautan sudah kedaluwarsa atau pernah dipakai.',
  }
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="truncate text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="truncate tabular text-[15px] font-semibold">{value}</dd>
    </div>
  )
}

function formatSisaDetik(detik: number): string {
  const menit = Math.floor(detik / 60)
  const sisa = detik % 60
  return `${menit}m ${String(sisa).padStart(2, '0')}s`
}

/**
 * Halaman konfirmasi entry dari tautan bot Telegram.
 * Token sekali pakai; halaman ini tetap memerlukan sesi login.
 */
export default function ApprovePage() {
  const { token = '' } = useParams<{ token: string }>()
  const qc = useQueryClient()
  const [hasil, setHasil] = useState<string | null>(null)
  const [galat, setGalat] = useState<string | null>(null)
  const [sekarang, setSekarang] = useState(() => Date.now())
  const [selectedAccountId, setSelectedAccountId] = useState<string>('')
  const [batchPending, setBatchPending] = useState(false)
  const accountsQuery = useAccounts()

  useEffect(() => {
    const id = window.setInterval(() => setSekarang(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['approve', token],
    queryFn: () => approvalApi.get(token),
    enabled: token.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
  })

  const confirm = useMutation({
    mutationFn: (brokerAccountID?: string) => approvalApi.confirm(token, brokerAccountID),
    onSuccess: (res) => {
      setHasil(res.message || 'Entry dikonfirmasi.')
      void qc.invalidateQueries({ queryKey: ['signals'] })
      void qc.invalidateQueries({ queryKey: queryKeys.positions(100) })
    },
    onError: (err) => setGalat(err instanceof ApiError ? err.message : 'Konfirmasi gagal.'),
  })

  const decline = useMutation({
    mutationFn: () => approvalApi.decline(token),
    onSuccess: (res) => setHasil(res.message || 'Sinyal ditolak.'),
    onError: (err) => setGalat(err instanceof ApiError ? err.message : 'Penolakan gagal.'),
  })

  const defaultBrokerAccountId = data?.broker_account_id
  const eligibleAccountIds = data?.eligible_account_ids

  const eligibleAccounts = useMemo(() => {
    const all = accountsQuery.data ?? []
    if (!eligibleAccountIds || eligibleAccountIds.length === 0) return []
    const idSet = new Set(eligibleAccountIds)
    return sortEligibleAccounts(all.filter((acc) => acc.is_active && idSet.has(acc.id)))
  }, [accountsQuery.data, eligibleAccountIds])

  const effectiveSelection = useMemo(() => {
    if (eligibleAccounts.length === 0) return ''
    if (selectedAccountId === ALL_REMAINING_ACCOUNTS && eligibleAccounts.length > 1) {
      return ALL_REMAINING_ACCOUNTS
    }
    if (selectedAccountId && eligibleAccounts.some((a) => a.id === selectedAccountId)) {
      return selectedAccountId
    }
    return defaultBrokerAccountId && eligibleAccounts.some((a) => a.id === defaultBrokerAccountId)
      ? defaultBrokerAccountId
      : (eligibleAccounts[0]?.id ?? '')
  }, [eligibleAccounts, selectedAccountId, defaultBrokerAccountId])

  if (isLoading) return <Skeleton className="h-64 w-full" />

  if (hasil) {
    return (
      <>
        <PageHeader title="Selesai" description={hasil} />
        <div className="flex flex-col gap-4">
          <Alert variant="success">{hasil}</Alert>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button asChild className="flex-1">
              <Link to="/posisi">Lihat posisi saya</Link>
            </Button>
            <Button asChild variant="outline" className="flex-1">
              <Link to="/sinyal">Sinyal terbaru</Link>
            </Button>
          </div>
        </div>
      </>
    )
  }

  if (isError) {
    const gagal = pesanTautanGagal(error)
    return (
      <>
        <PageHeader
          title={gagal.judul}
          description="Tidak ada order yang terkirim dari tautan ini."
        />
        <div className="flex flex-col gap-4">
          <Alert variant="destructive">{gagal.isi}</Alert>
          <p className="text-[13px] text-muted-foreground">
            Setup terbaru selalu bisa dilihat di halaman sinyal. Kalau sinyalnya masih hidup, tombol
            eksekusi tersedia di sana.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button asChild className="flex-1">
              <Link to="/sinyal">Lihat sinyal terbaru</Link>
            </Button>
            <Button asChild variant="outline" className="flex-1">
              <Link to="/posisi">Buka posisi saya</Link>
            </Button>
          </div>
        </div>
      </>
    )
  }

  const selectedAccount = eligibleAccounts.find((a) => a.id === effectiveSelection)
  const isAllSelected = effectiveSelection === ALL_REMAINING_ACCOUNTS && eligibleAccounts.length > 1

  if (!data) return null

  const digits = priceDigits(data.symbol, data.entry_price)
  const expMs = new Date(data.expires_at).getTime()
  const sisaDetik = Number.isFinite(expMs) ? Math.max(0, Math.floor((expMs - sekarang) / 1000)) : null
  const sudahHabis = sisaDetik !== null && sisaDetik <= 0

  const handleConfirm = async () => {
    setGalat(null)
    if (!isAllSelected) {
      confirm.mutate(selectedAccount?.id)
      return
    }
    setBatchPending(true)
    try {
      // Pakai token deep-link untuk akun pertama, lalu terbitkan token baru untuk sisa akun.
      const [first, ...rest] = eligibleAccounts
      const outcome: {
        succeededIDs: string[]
        succeededLabels: string[]
        failures: { accountID: string; label: string; reason: string }[]
      } = { succeededIDs: [], succeededLabels: [], failures: [] }
      if (first) {
        try {
          const res = await approvalApi.confirm(token, first.id)
          if (res.status === 'REJECTED') {
            outcome.failures.push({ accountID: first.id, label: first.label, reason: res.message || 'Order ditolak.' })
          } else {
            outcome.succeededIDs.push(first.id)
            outcome.succeededLabels.push(first.label)
          }
        } catch (err) {
          outcome.failures.push({
            accountID: first.id,
            label: first.label,
            reason: err instanceof ApiError ? err.message : 'Konfirmasi gagal.',
          })
        }
      }
      if (rest.length > 0) {
        const restOutcome = await executeAccountsForSignal(
          data.signal_id,
          rest,
          ({ signalID, brokerAccountID }) => approvalApi.issue(signalID, brokerAccountID),
          ({ token: tok, brokerAccountID }) => approvalApi.confirm(tok, brokerAccountID),
        )
        outcome.succeededIDs.push(...restOutcome.succeededIDs)
        outcome.succeededLabels.push(...restOutcome.succeededLabels)
        outcome.failures.push(...restOutcome.failures)
      }
      void qc.invalidateQueries({ queryKey: ['signals'] })
      void qc.invalidateQueries({ queryKey: queryKeys.positions(100) })
      const summary = formatBatchOutcomeMessage(outcome, eligibleAccounts.length)
      if (outcome.succeededIDs.length > 0) {
        setHasil(summary.text)
      } else {
        setGalat(summary.text)
      }
    } finally {
      setBatchPending(false)
    }
  }

  const confirmLabel = isAllSelected
    ? `Eksekusi di ${eligibleAccounts.length} Akun`
    : selectedAccount
      ? `Eksekusi di ${selectedAccount.label}`
      : 'Konfirmasi entry'

  return (
    <>
      <PageHeader
        title="Konfirmasi Entry"
        description="Periksa rincian di bawah sebelum meneruskan."
        actions={
          <div className="flex items-center gap-1.5">
            <Badge variant="solid">{data.direction}</Badge>
            <Badge variant="outline">{data.strategy_version}</Badge>
          </div>
        }
      />

      <Section title="Rincian posisi">
        <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 shadow-xs sm:rounded-xl">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
            <Field label="Simbol" value={data.symbol} />
            <Field label="Harga entry" value={formatNumber(data.entry_price, digits)} />
            <Field label="Stop loss" value={formatNumber(data.stop_loss, digits)} />
            <Field label="Take profit" value={formatNumber(data.take_profit, digits)} />
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3 text-[12px] text-muted-foreground">
            <span>Rasio 1 : {formatNumber(data.risk_reward, 2)}</span>
            <span>
              Berlaku sampai {formatDateTime(data.expires_at)}
              {sisaDetik !== null && sisaDetik > 0 ? ` (${formatSisaDetik(sisaDetik)})` : ''}
            </span>
          </div>

          {!data.can_confirm && data.blocked_reason && (
            <Alert variant="warning">{data.blocked_reason}</Alert>
          )}
          {data.can_confirm && sudahHabis && (
            <Alert variant="warning">Masa berlaku konfirmasi untuk sinyal ini sudah habis.</Alert>
          )}
          {galat && <Alert variant="destructive">{galat}</Alert>}

          {data.can_confirm && (
            <div className="flex flex-col gap-3">
              {eligibleAccounts.length > 1 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Akun tujuan eksekusi
                  </span>
                  <ExecutionAccountPicker
                    accounts={eligibleAccounts}
                    value={effectiveSelection}
                    onChange={setSelectedAccountId}
                    disabled={sudahHabis || confirm.isPending || batchPending || decline.isPending}
                  />
                </div>
              )}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  className="h-11 flex-1 sm:h-10"
                  disabled={sudahHabis || batchPending}
                  isLoading={confirm.isPending || batchPending}
                  onClick={() => void handleConfirm()}
                >
                  {confirmLabel}
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 sm:h-10"
                  disabled={sudahHabis || batchPending}
                  isLoading={decline.isPending}
                  onClick={() => {
                    setGalat(null)
                    decline.mutate()
                  }}
                >
                  Lewati
                </Button>
              </div>
            </div>
          )}
        </div>
      </Section>
    </>
  )
}
