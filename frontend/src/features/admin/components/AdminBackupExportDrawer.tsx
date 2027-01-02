import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, Label } from '@/components/ui'
import { adminSystemApi } from '@/lib/system-api'
import type { BackupSnapshotItem } from '@/types/system'

type Props = {
  snapshot: BackupSnapshotItem | null
  twoFactorEnabled: boolean
  onClose: () => void
  onSuccess: (downloadFilename: string) => void
}

/**
 * AdminBackupExportDrawer menjalankan alur step-up (password + 2FA + passphrase)
 * lalu menerbitkan tiket sekali pakai dan langsung mengunduh berkas .ila.enc.
 */
export function AdminBackupExportDrawer({
  snapshot,
  twoFactorEnabled,
  onClose,
  onSuccess,
}: Props) {
  const [passphrase, setPassphrase] = useState('')
  const [confirmPassphrase, setConfirmPassphrase] = useState('')
  const [reason, setReason] = useState('')
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const resetForm = () => {
    setPassphrase('')
    setConfirmPassphrase('')
    setReason('')
    setPassword('')
    setTotpCode('')
    setFormError(null)
  }

  const handleClose = () => {
    resetForm()
    onClose()
  }

  const exportMutation = useMutation({
    mutationFn: async () => {
      if (!snapshot) throw new Error('Pilih snapshot terlebih dahulu.')
      const ticket = await adminSystemApi.issueBackupExportTicket({
        filename: snapshot.filename,
        passphrase,
        reason: reason.trim(),
        password,
        totp_code: totpCode.trim(),
      })
      const downloaded = await adminSystemApi.downloadBackupExport(
        ticket.ticket,
        ticket.download_filename,
      )
      return downloaded
    },
    onSuccess: (downloaded) => {
      resetForm()
      onSuccess(downloaded)
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Gagal mengekspor arsip terenkripsi.')
    },
  })

  const passphraseLongEnough = passphrase.length >= 16
  const passphraseMatch = passphrase.length > 0 && passphrase === confirmPassphrase
  const reasonValid = reason.trim().length >= 10
  const totpValid = totpCode.trim().length >= 6
  const canSubmit =
    Boolean(snapshot) &&
    twoFactorEnabled &&
    passphraseLongEnough &&
    passphraseMatch &&
    reasonValid &&
    password.length > 0 &&
    totpValid &&
    !exportMutation.isPending

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    if (!passphraseLongEnough) {
      setFormError(
        'Passphrase minimal 16 karakter agar arsip terenkripsi tetap aman disimpan di luar server.',
      )
      return
    }
    if (!passphraseMatch) {
      setFormError('Konfirmasi passphrase belum cocok.')
      return
    }
    if (!reasonValid) {
      setFormError('Alasan ekspor wajib diisi minimal 10 karakter.')
      return
    }
    exportMutation.mutate()
  }

  return (
    <Drawer
      open={Boolean(snapshot)}
      onClose={handleClose}
      title="Ekspor arsip terenkripsi"
      description={snapshot ? snapshot.filename : undefined}
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="outline" onClick={handleClose} disabled={exportMutation.isPending}>
            Batal
          </Button>
          <Button
            type="submit"
            form="admin-backup-export-form"
            disabled={!canSubmit}
          >
            {exportMutation.isPending
              ? 'Menyiapkan arsip terenkripsi...'
              : 'Enkripsi dan unduh arsip'}
          </Button>
        </div>
      }
    >
      <form id="admin-backup-export-form" onSubmit={handleSubmit} className="space-y-4">
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          Arsip akan dienkripsi memakai passphrase yang Anda masukkan sebelum diunduh sebagai file{' '}
          <code className="rounded bg-secondary px-1 py-0.5 text-xs text-foreground">.ila.enc</code>.
          Passphrase tidak disimpan server. Jika passphrase hilang, arsip tidak dapat dibuka.
        </p>

        {!twoFactorEnabled && (
          <Alert variant="warning">
            <div className="space-y-1.5">
              <p>
                Ekspor dan pemulihan memerlukan 2FA aktif pada akun superadmin. Aktifkan 2FA di
                pengaturan keamanan terlebih dahulu.
              </p>
              <Link
                to="/admin/keamanan"
                className="inline-block text-xs font-medium underline underline-offset-4"
              >
                Buka pengaturan keamanan 2FA
              </Link>
            </div>
          </Alert>
        )}

        {formError && <Alert variant="destructive">{formError}</Alert>}

        <div className="space-y-1.5">
          <Label htmlFor="backup-export-passphrase">Passphrase enkripsi</Label>
          <Input
            id="backup-export-passphrase"
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            disabled={!twoFactorEnabled || exportMutation.isPending}
            placeholder="Minimal 16 karakter"
          />
          <p className="text-xs text-muted-foreground">
            Minimal 16 karakter. Simpan di password manager terpisah dari file arsip.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="backup-export-passphrase-confirm">Konfirmasi passphrase</Label>
          <Input
            id="backup-export-passphrase-confirm"
            type="password"
            autoComplete="new-password"
            value={confirmPassphrase}
            onChange={(e) => setConfirmPassphrase(e.target.value)}
            disabled={!twoFactorEnabled || exportMutation.isPending}
            placeholder="Ulangi passphrase enkripsi"
          />
          {confirmPassphrase.length > 0 && !passphraseMatch && (
            <p className="text-xs text-destructive">Passphrase konfirmasi belum sama.</p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="backup-export-reason">Alasan ekspor</Label>
          <Input
            id="backup-export-reason"
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={!twoFactorEnabled || exportMutation.isPending}
            placeholder="Contoh: Arsip bulanan ke penyimpanan offline"
          />
          <p className="text-xs text-muted-foreground">
            Minimal 10 karakter. Tercatat di jejak audit.
          </p>
        </div>

        <div className="border-t border-border pt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="backup-export-password">Password akun superadmin</Label>
            <Input
              id="backup-export-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={!twoFactorEnabled || exportMutation.isPending}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="backup-export-totp">Kode autentikator 2FA</Label>
            <Input
              id="backup-export-totp"
              type="text"
              inputMode="numeric"
              maxLength={8}
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              disabled={!twoFactorEnabled || exportMutation.isPending}
              placeholder="6 digit kode 2FA"
              className="tabular-nums"
            />
          </div>
        </div>
      </form>
    </Drawer>
  )
}
