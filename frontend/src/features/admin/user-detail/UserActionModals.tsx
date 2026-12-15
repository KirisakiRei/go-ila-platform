import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { adminUserApi } from '@/lib/admin-api'
import { ALL_TIERS, tierLabelAdmin } from '@/lib/tier'
import type { AdminUserDetail, UserActionPayload } from '@/types/admin'
import type { Tier } from '@/types/api'
import { Alert, Button, Input, Label, Modal, Select } from '@/components/ui'

const DURATION_PRESETS = [
  { label: '7 hari', days: 7 },
  { label: '30 hari', days: 30 },
  { label: '90 hari', days: 90 },
  { label: 'Permanen', days: 0 },
]

export function ChangeTierModal({
  open,
  user,
  onClose,
  onSuccess,
}: {
  open: boolean
  user: AdminUserDetail
  onClose: () => void
  onSuccess: (message: string) => void
}) {
  const [tier, setTier] = useState<Tier>(user.tier)
  const [days, setDays] = useState<number>(30)
  const [customDays, setCustomDays] = useState('')
  const [useCustom, setUseCustom] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setTier(user.tier)
    setDays(30)
    setCustomDays('')
    setUseCustom(false)
    setReason('')
    setError(null)
  }, [open, user.tier])

  const effectiveDays = tier === 'free' ? 0 : useCustom ? Math.max(0, Number(customDays) || 0) : days

  const save = useMutation({
    mutationFn: () =>
      adminUserApi.changeTier(user.id, {
        tier,
        days: effectiveDays,
        reason: reason.trim(),
      }),
    onSuccess: () => {
      onSuccess(`Paket diubah ke ${tierLabelAdmin(tier)}.`)
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Gagal mengubah paket.')
    },
  })

  const canSubmit = !save.isPending && reason.trim().length >= 10 && (!useCustom || effectiveDays > 0)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ubah paket pengguna"
      description={`${user.name} (${user.email})`}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={save.isPending}>
            Batal
          </Button>
          <Button size="sm" disabled={!canSubmit} onClick={() => save.mutate()}>
            {save.isPending ? 'Menyimpan...' : 'Simpan paket'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <Alert variant="destructive">{error}</Alert>}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="modal-tier-select">Paket baru</Label>
          <Select
            id="modal-tier-select"
            value={tier}
            onChange={(event) => setTier(event.target.value as Tier)}
          >
            {ALL_TIERS.map((t) => (
              <option key={t} value={t}>
                {tierLabelAdmin(t)}
                {t === 'pioneer' ? ' (Undangan)' : ''}
              </option>
            ))}
          </Select>
        </div>

        {tier !== 'free' && (
          <div className="flex flex-col gap-1.5">
            <Label>Masa berlaku</Label>
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((preset) => {
                const active = !useCustom && days === preset.days
                return (
                  <Button
                    key={preset.label}
                    type="button"
                    size="sm"
                    variant={active ? 'default' : 'outline'}
                    onClick={() => {
                      setUseCustom(false)
                      setDays(preset.days)
                    }}
                  >
                    {preset.label}
                  </Button>
                )
              })}
              <Button
                type="button"
                size="sm"
                variant={useCustom ? 'default' : 'outline'}
                onClick={() => setUseCustom(true)}
              >
                Custom
              </Button>
            </div>
            {useCustom && (
              <div className="mt-1 flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  max={3650}
                  value={customDays}
                  onChange={(event) => setCustomDays(event.target.value)}
                  placeholder="Jumlah hari (1-3650)"
                  aria-label="Jumlah hari masa berlaku"
                />
                <span className="text-xs text-muted-foreground">hari</span>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="modal-tier-reason">Alasan perubahan</Label>
          <textarea
            id="modal-tier-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Contoh: kompensasi gangguan broker 7 hari"
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p className="text-[11px] text-muted-foreground">
            Minimal 10 karakter ({reason.trim().length}/10)
          </p>
        </div>
      </div>
    </Modal>
  )
}

export function AdjustCreditModal({
  open,
  user,
  onClose,
  onSuccess,
}: {
  open: boolean
  user: AdminUserDetail
  onClose: () => void
  onSuccess: (message: string) => void
}) {
  const [direction, setDirection] = useState<'add' | 'sub'>('add')
  const [amountUSD, setAmountUSD] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setDirection('add')
    setAmountUSD('')
    setReason('')
    setError(null)
  }, [open])

  const parsedUSD = Number(amountUSD)
  const cents = Number.isFinite(parsedUSD) && parsedUSD > 0 ? Math.round(parsedUSD * 100) : 0
  const signedCents = direction === 'add' ? cents : -cents

  const save = useMutation({
    mutationFn: () =>
      adminUserApi.adjustCredit(user.id, {
        amount_usd_cents: signedCents,
        reason: reason.trim(),
      }),
    onSuccess: () => {
      const sign = direction === 'add' ? '+' : '-'
      onSuccess(`Saldo kredit diubah ${sign}$${(cents / 100).toFixed(2)}.`)
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Gagal mengubah saldo kredit.')
    },
  })

  const canSubmit = !save.isPending && cents > 0 && reason.trim().length >= 5

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Atur saldo kredit"
      description={`${user.name} (${user.email})`}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={save.isPending}>
            Batal
          </Button>
          <Button size="sm" disabled={!canSubmit} onClick={() => save.mutate()}>
            {save.isPending ? 'Menyimpan...' : 'Simpan'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <Alert variant="destructive">{error}</Alert>}

        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant={direction === 'add' ? 'default' : 'outline'}
            onClick={() => setDirection('add')}
          >
            Tambah (+)
          </Button>
          <Button
            type="button"
            size="sm"
            variant={direction === 'sub' ? 'destructive' : 'outline'}
            onClick={() => setDirection('sub')}
          >
            Kurangi (-)
          </Button>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="modal-credit-usd">Nominal (USD)</Label>
          <Input
            id="modal-credit-usd"
            type="number"
            step="0.01"
            min="0.01"
            value={amountUSD}
            onChange={(event) => setAmountUSD(event.target.value)}
            placeholder="5.00"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="modal-credit-reason">Alasan</Label>
          <textarea
            id="modal-credit-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={255}
            placeholder="Contoh: refund parsial invoice INV-2026-001"
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p className="text-[11px] text-muted-foreground">
            Minimal 5 karakter ({reason.trim().length}/5)
          </p>
        </div>
      </div>
    </Modal>
  )
}

export type ModerationAction = 'suspend' | 'ban' | 'delete'

const MODERATION_META: Record<
  ModerationAction,
  { title: string; submitLabel: string; description: string }
> = {
  suspend: {
    title: 'Tangguhkan akun',
    submitLabel: 'Tangguhkan',
    description: 'Sesi aktif dicabut dan eksekusi trading berhenti sampai penangguhan dibuka.',
  },
  ban: {
    title: 'Blokir akun',
    submitLabel: 'Blokir akun',
    description: 'Pengguna tidak bisa login. Ketik ulang email pengguna untuk konfirmasi.',
  },
  delete: {
    title: 'Hapus akun permanen',
    submitLabel: 'Hapus akun',
    description: 'Data pribadi dianonimkan dan semua akun broker dihapus. Tindakan ini tidak bisa dibatalkan.',
  },
}

export function ModerationModal({
  action,
  user,
  onClose,
  onSuccess,
}: {
  action: ModerationAction | null
  user: AdminUserDetail
  onClose: () => void
  onSuccess: (message: string) => void
}) {
  const [reason, setReason] = useState('')
  const [category, setCategory] = useState('tos')
  const [confirmEmail, setConfirmEmail] = useState('')
  const [acknowledge, setAcknowledge] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!action) return
    setReason('')
    setCategory('tos')
    setConfirmEmail('')
    setAcknowledge(false)
    setError(null)
  }, [action])

  const run = useMutation({
    mutationFn: async () => {
      if (!action) return
      const payload: UserActionPayload = { reason: reason.trim(), category }
      if (action === 'suspend') return adminUserApi.suspend(user.id, payload)
      if (action === 'ban') return adminUserApi.ban(user.id, { ...payload, confirm_email: confirmEmail })
      return adminUserApi.remove(user.id, {
        ...payload,
        confirm_email: confirmEmail,
        acknowledge,
      })
    },
    onSuccess: () => {
      const doneText =
        action === 'suspend'
          ? 'Akun ditangguhkan.'
          : action === 'ban'
            ? 'Akun diblokir.'
            : 'Akun dihapus.'
      onSuccess(doneText)
      onClose()
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Tindakan gagal dijalankan.')
    },
  })

  if (!action) return null
  const meta = MODERATION_META[action]
  const needsEmail = action === 'ban' || action === 'delete'
  const emailMatched = confirmEmail.trim().toLowerCase() === user.email.trim().toLowerCase()
  const canSubmit =
    !run.isPending &&
    reason.trim().length >= 10 &&
    (!needsEmail || emailMatched) &&
    (action !== 'delete' || acknowledge)

  return (
    <Modal
      open
      onClose={onClose}
      title={meta.title}
      description={meta.description}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={run.isPending}>
            Batal
          </Button>
          <Button
            variant={action === 'suspend' ? 'default' : 'destructive'}
            size="sm"
            disabled={!canSubmit}
            onClick={() => run.mutate()}
          >
            {run.isPending ? 'Memproses...' : meta.submitLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <Alert variant="destructive">{error}</Alert>}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mod-category">Kategori</Label>
          <Select
            id="mod-category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="tos">Pelanggaran ToS</option>
            <option value="trial_abuse">Penyalahgunaan trial</option>
            <option value="unpaid">Gagal bayar</option>
            <option value="user_request">Permintaan pengguna</option>
            <option value="fraud">Penipuan</option>
            <option value="other">Lainnya</option>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mod-reason">Alasan</Label>
          <textarea
            id="mod-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Tulis alasan yang jelas untuk log audit dan notifikasi akun"
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p className="text-[11px] text-muted-foreground">
            Minimal 10 karakter ({reason.trim().length}/10)
          </p>
        </div>

        {needsEmail && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mod-confirm-email">
              Ketik email akun (<code className="font-mono text-xs">{user.email}</code>)
            </Label>
            <Input
              id="mod-confirm-email"
              value={confirmEmail}
              onChange={(event) => setConfirmEmail(event.target.value)}
              placeholder={user.email}
              autoComplete="off"
            />
          </div>
        )}

        {action === 'delete' && (
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={acknowledge}
              onChange={(event) => setAcknowledge(event.target.checked)}
              className="mt-0.5"
            />
            <span>Penghapusan ini permanen dan tidak bisa dibatalkan.</span>
          </label>
        )}
      </div>
    </Modal>
  )
}
