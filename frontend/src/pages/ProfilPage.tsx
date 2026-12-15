import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, BadgeCheck, Check, Pencil, X } from 'lucide-react'
import { PageHeader, Card, Skeleton, Button, Input } from '@/components/ui'
import { authApi } from '@/lib/auth-api'
import { request } from '@/lib/http'
import { ApiError } from '@/lib/api-error'
import { formatDate } from '@/lib/format'
import { formatDateWIB } from '@/features/admin/lib/format'
import { tierLabel, tierMaxAccounts } from '@/lib/tier'
import type { BillingSubscription } from '@/types/admin'
import { DiscordLinkCard } from '@/pages/components/DiscordLinkCard'

const USERNAME_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000

/** Baris data akun. Nilai kosong ditandai garis, bukan dibiarkan hilang. */
function Baris({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-border py-2.5 last:border-0">
      <span className="text-[11.5px] text-muted-foreground">{label}</span>
      <div className="min-w-0 break-words text-[12.5px] font-medium text-foreground">{children}</div>
    </div>
  )
}

export function ProfilContent({ onOpenSecurity: _onOpenSecurity }: { onOpenSecurity?: () => void } = {}) {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['auth', 'me'], queryFn: authApi.me })
  const subscription = useQuery({
    queryKey: ['billing', 'subscription'],
    queryFn: () => request<BillingSubscription | null>('/billing/subscription'),
    enabled: Boolean(data),
  })

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [savedNote, setSavedNote] = useState<string | null>(null)

  const cooldownInfo = useMemo(() => {
    const raw = data?.username_updated_at
    if (!raw) return { locked: false, untilLabel: null as string | null }
    const updatedMs = new Date(raw).getTime()
    if (!Number.isFinite(updatedMs)) return { locked: false, untilLabel: null as string | null }
    const untilMs = updatedMs + USERNAME_COOLDOWN_MS
    if (Date.now() < untilMs) {
      return {
        locked: true,
        untilLabel: formatDateWIB(new Date(untilMs).toISOString()),
      }
    }
    return { locked: false, untilLabel: null as string | null }
  }, [data?.username_updated_at])

  const updateMutation = useMutation({
    mutationFn: (username: string) => authApi.updateProfile(username),
    onSuccess: (updated) => {
      qc.setQueryData(['auth', 'me'], updated)
      void qc.invalidateQueries({ queryKey: ['auth', 'me'] })
      setEditing(false)
      setErrorMsg(null)
      setSavedNote('Nama pengguna berhasil diperbarui.')
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Gagal memperbarui nama pengguna.'
      setErrorMsg(msg)
    },
  })

  if (isLoading) {
    return <Skeleton className="h-56 w-full rounded-2xl" />
  }

  const tierCode = subscription.data?.plan_code || data?.tier || 'free'
  const planName = tierLabel(tierCode)
  const maxAccounts = tierMaxAccounts(tierCode)
  const endUtc = subscription.data?.period_end?.utc
  const endDate = endUtc ? formatDateWIB(endUtc) : null
  const isFree = tierCode === 'free'
  const paketLabel = isFree
    ? planName
    : endDate && endDate !== '—'
      ? `${planName} (${maxAccounts} akun) - s/d ${endDate}`
      : `${planName} (${maxAccounts} akun)`

  const startEdit = () => {
    setDraft(data?.username ?? '')
    setErrorMsg(null)
    setSavedNote(null)
    setEditing(true)
  }

  const cancelEdit = () => {
    setEditing(false)
    setErrorMsg(null)
  }

  const submitEdit = (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    const cleaned = draft.trim().replace(/^@+/, '').toLowerCase()
    if (!/^[a-z0-9._-]{3,32}$/.test(cleaned)) {
      setErrorMsg('Gunakan 3–32 karakter (huruf kecil, angka, titik, garis bawah, atau strip).')
      return
    }
    updateMutation.mutate(cleaned)
  }

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <Baris label="Nama">{data?.name || '—'}</Baris>

        <div className="border-b border-border py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            <span className="text-[11.5px] text-muted-foreground">Nama pengguna</span>
            {!editing ? (
              <div className="flex items-center gap-2">
                <span className="text-[12.5px] font-medium text-foreground">
                  {data?.username ? `@${data.username}` : '—'}
                </span>
                <button
                  type="button"
                  onClick={startEdit}
                  disabled={cooldownInfo.locked}
                  title={
                    cooldownInfo.locked && cooldownInfo.untilLabel
                      ? `Dapat diubah lagi pada ${cooldownInfo.untilLabel}`
                      : 'Ubah nama pengguna'
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Pencil className="h-3 w-3" />
                  Ubah
                </button>
              </div>
            ) : (
              <form onSubmit={submitEdit} className="flex flex-wrap items-center gap-1.5">
                <div className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                    @
                  </span>
                  <Input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="nama_pengguna"
                    aria-label="Nama pengguna baru"
                    autoFocus
                    disabled={updateMutation.isPending}
                    className="h-8 w-44 pl-6 text-xs"
                  />
                </div>
                <Button
                  type="submit"
                  size="sm"
                  disabled={updateMutation.isPending}
                  className="h-8 px-2.5 text-xs"
                >
                  <Check className="mr-1 h-3.5 w-3.5" />
                  Simpan
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={updateMutation.isPending}
                  onClick={cancelEdit}
                  className="h-8 px-2 text-xs"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </form>
            )}
          </div>
          {editing && (
            <p className="mt-1.5 text-right text-[11px] text-muted-foreground">
              Nama pengguna hanya bisa diubah 30 hari sekali (dipakai juga untuk masuk akun).
            </p>
          )}
          {!editing && cooldownInfo.locked && cooldownInfo.untilLabel && (
            <p className="mt-1 text-right text-[11px] text-muted-foreground">
              Dapat diubah lagi pada {cooldownInfo.untilLabel}
            </p>
          )}
          {errorMsg && (
            <p className="mt-1 text-right text-[11px] font-medium text-destructive">{errorMsg}</p>
          )}
          {savedNote && !editing && (
            <p className="mt-1 text-right text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              {savedNote}
            </p>
          )}
        </div>

        <Baris label="Email">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span>{data?.email || '—'}</span>
            {data?.email_verified_at ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                <BadgeCheck className="h-3 w-3" />
                Terverifikasi
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                Belum terverifikasi
              </span>
            )}
          </div>
        </Baris>

        <Baris label="Paket">{paketLabel}</Baris>
        <Baris label="Terdaftar">{data?.created_at ? formatDate(data.created_at) : '—'}</Baris>
      </Card>
      <DiscordLinkCard />
    </div>
  )
}

export default function ProfilPage() {
  return (
    <>
      <div className="mb-2">
        <Link
          to="/pengaturan"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Kembali ke Pengaturan
        </Link>
      </div>
      <PageHeader title="Profil" description="Data diri, paket, dan tautan Discord." />
      <ProfilContent />
    </>
  )
}
