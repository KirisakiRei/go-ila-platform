import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@/components/ui'
import { adminSystemApi } from '@/lib/system-api'
import { formatDateTime } from '@/lib/format'
import type {
  AdminBackupRestoreExecuteResponse,
  AdminBackupRestorePreviewResponse,
  BackupSnapshotItem,
} from '@/types/system'

type Props = {
  snapshots: BackupSnapshotItem[]
  selectedSnapshot: string
  restoreUIEnabled: boolean
  platformMode: string
  twoFactorEnabled: boolean
  maxUploadMB: number
  onRestored: (res: AdminBackupRestoreExecuteResponse) => void
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx++
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`
}

/**
 * AdminBackupRestoreSection menjalankan alur pemulihan 2 langkah progresif:
 * Langkah 1 Verifikasi Arsip (dry-run) dan Langkah 2 Konfirmasi Pemulihan.
 */
export function AdminBackupRestoreSection({
  snapshots,
  selectedSnapshot,
  restoreUIEnabled,
  platformMode,
  twoFactorEnabled,
  maxUploadMB,
  onRestored,
}: Props) {
  const [source, setSource] = useState<'server' | 'upload'>('server')
  const [filename, setFilename] = useState(selectedSnapshot)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [preview, setPreview] = useState<AdminBackupRestorePreviewResponse | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const [confirmPhrase, setConfirmPhrase] = useState('')
  const [reason, setReason] = useState('')
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [executeError, setExecuteError] = useState<string | null>(null)

  useEffect(() => {
    if (selectedSnapshot) {
      setSource('server')
      setFilename(selectedSnapshot)
      setPreview(null)
      setPreviewError(null)
    }
  }, [selectedSnapshot])

  useEffect(() => {
    if (!filename && snapshots.length > 0) {
      setFilename(snapshots[0]!.filename)
    }
  }, [filename, snapshots])

  const effectiveFilename = filename || snapshots[0]?.filename || ''

  const previewMutation = useMutation({
    mutationFn: async () => {
      if (source === 'server') {
        if (!effectiveFilename) throw new Error('Pilih snapshot di server terlebih dahulu.')
        return adminSystemApi.previewBackupRestoreServer(effectiveFilename)
      }
      if (!uploadFile) throw new Error('Pilih file terenkripsi (.ila.enc) terlebih dahulu.')
      if (!passphrase.trim()) throw new Error('Masukkan passphrase dekripsi terlebih dahulu.')
      return adminSystemApi.previewBackupRestoreUpload(uploadFile, passphrase)
    },
    onSuccess: (res) => {
      setPreview(res)
      setPreviewError(null)
      setConfirmPhrase('')
      setExecuteError(null)
    },
    onError: (err) => {
      setPreview(null)
      setPreviewError(err instanceof Error ? err.message : 'Verifikasi arsip gagal.')
    },
  })

  const executeMutation = useMutation({
    mutationFn: async () => {
      if (!preview) throw new Error('Jalankan verifikasi arsip terlebih dahulu.')
      return adminSystemApi.executeBackupRestore({
        preview_id: preview.preview_id,
        confirm_phrase: confirmPhrase.trim(),
        reason: reason.trim(),
        password,
        totp_code: totpCode.trim(),
      })
    },
    onSuccess: (res) => {
      setPreview(null)
      setConfirmPhrase('')
      setReason('')
      setPassword('')
      setTotpCode('')
      setPassphrase('')
      setUploadFile(null)
      setExecuteError(null)
      onRestored(res)
    },
    onError: (err) => {
      setExecuteError(err instanceof Error ? err.message : 'Pemulihan database gagal.')
    },
  })

  const isMaintenance = platformMode === 'maintenance'
  const canPreview =
    source === 'server'
      ? Boolean(effectiveFilename) && !previewMutation.isPending
      : Boolean(uploadFile) && passphrase.trim().length > 0 && !previewMutation.isPending

  const step2Unlocked = Boolean(
    preview &&
      preview.pgdmp_valid &&
      preview.sha256_match &&
      preview.object_count > 0 &&
      restoreUIEnabled &&
      isMaintenance,
  )

  const canExecute =
    step2Unlocked &&
    twoFactorEnabled &&
    confirmPhrase.trim() === preview?.confirm_phrase &&
    reason.trim().length >= 10 &&
    password.length > 0 &&
    totpCode.trim().length >= 6 &&
    !executeMutation.isPending

  return (
    <Card id="backup-restore-section">
      <CardHeader>
        <CardTitle>Pemulihan database</CardTitle>
        <CardDescription>
          Verifikasi integritas arsip terlebih dahulu sebelum menjalankan pemulihan PostgreSQL.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!restoreUIEnabled && (
          <Alert variant="info">
            Eksekusi pemulihan dari panel admin sedang dikunci melalui konfigurasi server (
            <code className="rounded bg-secondary px-1 py-0.5 text-xs text-foreground">
              BACKUP_RESTORE_UI_ENABLED=false
            </code>
            ). Anda tetap dapat menjalankan verifikasi arsip di bawah ini.
          </Alert>
        )}

        {!isMaintenance && (
          <Alert variant="warning">
            <div className="space-y-1.5">
              <p>
                Pemulihan database hanya dapat dijalankan saat platform berada dalam Mode
                Pemeliharaan agar transaksi aktif tidak terganggu.
              </p>
              <Link
                to="/admin/kontrol-sistem?tab=mode"
                className="inline-block text-xs font-medium underline underline-offset-4"
              >
                Buka Mode Pemeliharaan
              </Link>
            </div>
          </Alert>
        )}

        {/* Langkah 1 — Verifikasi Arsip (Dry-Run) */}
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              Langkah 1: Verifikasi arsip (dry-run)
            </h3>
            <Badge variant="muted">Aman tanpa mengubah data</Badge>
          </div>

          <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <legend className="sr-only">Sumber arsip pemulihan</legend>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-3 text-sm transition-colors hover:bg-secondary/50">
              <input
                type="radio"
                name="restore-source"
                value="server"
                checked={source === 'server'}
                onChange={() => {
                  setSource('server')
                  setPreview(null)
                  setPreviewError(null)
                }}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium text-foreground">
                  Pilih snapshot yang tersimpan di server
                </span>
                <span className="block text-xs text-muted-foreground">
                  Gunakan berkas dump lokal dari daftar snapshot di atas.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-3 text-sm transition-colors hover:bg-secondary/50">
              <input
                type="radio"
                name="restore-source"
                value="upload"
                checked={source === 'upload'}
                onChange={() => {
                  setSource('upload')
                  setPreview(null)
                  setPreviewError(null)
                }}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium text-foreground">
                  Unggah file terenkripsi (.ila.enc)
                </span>
                <span className="block text-xs text-muted-foreground">
                  Dekripsi dan periksa integritas arsip unduhan (maks. {maxUploadMB} MB).
                </span>
              </span>
            </label>
          </fieldset>

          {source === 'server' ? (
            <div className="space-y-1.5">
              <Label htmlFor="restore-server-select">Snapshot server</Label>
              <select
                id="restore-server-select"
                value={effectiveFilename}
                onChange={(e) => {
                  setFilename(e.target.value)
                  setPreview(null)
                }}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="">Pilih snapshot...</option>
                {snapshots.map((item) => (
                  <option key={item.filename} value={item.filename}>
                    {item.filename} ({formatBytes(item.size_bytes)})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="restore-upload-file">Berkas arsip (.ila.enc)</Label>
                <Input
                  id="restore-upload-file"
                  type="file"
                  accept=".enc,.ila.enc"
                  onChange={(e) => {
                    setUploadFile(e.target.files?.[0] ?? null)
                    setPreview(null)
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="restore-upload-passphrase">Passphrase dekripsi</Label>
                <Input
                  id="restore-upload-passphrase"
                  type="password"
                  autoComplete="off"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Masukkan passphrase saat ekspor"
                />
              </div>
            </div>
          )}

          {previewError && <Alert variant="destructive">{previewError}</Alert>}

          <div>
            <Button
              type="button"
              variant="secondary"
              disabled={!canPreview}
              onClick={() => previewMutation.mutate()}
            >
              {previewMutation.isPending ? 'Memverifikasi arsip...' : 'Verifikasi arsip'}
            </Button>
          </div>

          {preview && (
            <div className="border-t border-border pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-foreground">
                  Hasil verifikasi: {preview.filename}
                </p>
                <p className="text-xs text-muted-foreground">
                  Berlaku sampai {formatDateTime(preview.expires_at)}
                </p>
              </div>

              <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                <div className="flex items-center justify-between border-b border-border py-1.5">
                  <dt className="text-muted-foreground">Format arsip PGDMP</dt>
                  <dd>
                    <Badge variant={preview.pgdmp_valid ? 'solid' : 'outline'}>
                      {preview.pgdmp_valid ? 'Valid' : 'Tidak valid'}
                    </Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-border py-1.5">
                  <dt className="text-muted-foreground">Integritas SHA-256</dt>
                  <dd className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-foreground">
                      {preview.sha256.slice(0, 8)}
                    </span>
                    <Badge variant={preview.sha256_match ? 'solid' : 'outline'}>
                      {preview.sha256_match ? 'Cocok' : 'Tidak cocok'}
                    </Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-border py-1.5">
                  <dt className="text-muted-foreground">Jumlah objek database</dt>
                  <dd className="font-medium tabular-nums text-foreground">
                    {preview.object_count} objek
                  </dd>
                </div>
                <div className="flex items-center justify-between border-b border-border py-1.5">
                  <dt className="text-muted-foreground">Kecocokan Kunci Master</dt>
                  <dd className="flex items-center gap-2">
                    <span className="tabular-nums text-foreground">
                      v{preview.archive_master_key_version ?? preview.server_master_key_version}
                    </span>
                    <Badge variant={preview.master_key_match ? 'solid' : 'outline'}>
                      {preview.master_key_match ? 'Cocok' : 'Perlu cek legacy key'}
                    </Badge>
                  </dd>
                </div>
              </dl>

              {preview.warnings.length > 0 && (
                <Alert variant="warning">
                  <ul className="list-disc space-y-1 pl-4">
                    {preview.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </Alert>
              )}
            </div>
          )}
        </div>

        {/* Langkah 2 — Konfirmasi Pemulihan */}
        {step2Unlocked && preview && (
          <div className="border-t border-border pt-5 space-y-4">
            <h3 className="text-sm font-semibold text-foreground">
              Langkah 2: Konfirmasi pemulihan database
            </h3>

            <Alert variant="destructive">
              Seluruh data database saat ini akan diganti dengan isi arsip{' '}
              <strong>{preview.filename}</strong>. Server akan membuat snapshot pengaman
              pra-restore secara otomatis sebelum proses dimulai.
            </Alert>

            {!twoFactorEnabled && (
              <Alert variant="warning">
                Pemulihan memerlukan 2FA aktif pada akun superadmin. Aktifkan 2FA di pengaturan
                keamanan terlebih dahulu.
              </Alert>
            )}

            {executeError && <Alert variant="destructive">{executeError}</Alert>}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="restore-confirm-phrase">Ketik frasa konfirmasi</Label>
                <Input
                  id="restore-confirm-phrase"
                  type="text"
                  value={confirmPhrase}
                  onChange={(e) => setConfirmPhrase(e.target.value)}
                  placeholder={preview.confirm_phrase}
                  disabled={!twoFactorEnabled || executeMutation.isPending}
                />
                <p className="text-xs text-muted-foreground">
                  Ketik persis: <code className="font-mono text-foreground">{preview.confirm_phrase}</code>
                </p>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="restore-reason">Alasan pemulihan</Label>
                <Input
                  id="restore-reason"
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Minimal 10 karakter. Tercatat di jejak audit."
                  disabled={!twoFactorEnabled || executeMutation.isPending}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="restore-password">Password akun superadmin</Label>
                <Input
                  id="restore-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={!twoFactorEnabled || executeMutation.isPending}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="restore-totp">Kode autentikator 2FA</Label>
                <Input
                  id="restore-totp"
                  type="text"
                  inputMode="numeric"
                  maxLength={8}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="6 digit kode 2FA"
                  disabled={!twoFactorEnabled || executeMutation.isPending}
                  className="tabular-nums"
                />
              </div>
            </div>

            <div>
              <Button
                type="button"
                variant="destructive"
                disabled={!canExecute}
                onClick={() => executeMutation.mutate()}
              >
                {executeMutation.isPending
                  ? 'Memulihkan database...'
                  : 'Pulihkan database sekarang'}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
