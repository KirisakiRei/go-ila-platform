import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  Pagination,
  Skeleton,
} from '@/components/ui'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { AdminBackupExportDrawer } from '@/features/admin/components/AdminBackupExportDrawer'
import { AdminBackupRestoreSection } from '@/features/admin/components/AdminBackupRestoreSection'
import { adminSystemApi } from '@/lib/system-api'
import { formatDateTime } from '@/lib/format'
import type { BackupSnapshotItem } from '@/types/system'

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

function kindLabel(kind: BackupSnapshotItem['kind']): string {
  if (kind === 'manual') return 'Manual'
  if (kind === 'prerestore') return 'Pra-restore'
  return 'Otomatis'
}

/**
 * AdminBackupPage mengelola snapshot PostgreSQL, ekspor terenkripsi (.ila.enc),
 * status sinkronisasi offsite VPS 2, dan pemulihan terkendali (plans/41).
 */
export default function AdminBackupPage() {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(10)
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [exportTarget, setExportTarget] = useState<BackupSnapshotItem | null>(null)
  const [restoreTarget, setRestoreTarget] = useState('')

  const { data: res, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['admin', 'system', 'backups', page, perPage],
    queryFn: () => adminSystemApi.backups({ page, per_page: perPage }),
  })

  const createSnapshot = useMutation({
    mutationFn: () => adminSystemApi.createBackup('Snapshot manual dari panel admin'),
    onSuccess: (item) => {
      setNotice({
        kind: 'success',
        text: `Snapshot ${item.filename} berhasil dibuat dan diverifikasi.`,
      })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'system', 'backups'] })
    },
    onError: (err) => {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal membuat snapshot database.',
      })
    },
  })

  const summary = res?.data
  const meta = res?.meta
  const items = summary?.items ?? []

  const handleSelectForRestore = (filename: string) => {
    setRestoreTarget(filename)
    const el = document.getElementById('backup-restore-section')
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Backup & Restore Database"
        description="Kelola snapshot PostgreSQL, unduh arsip terenkripsi, dan uji pemulihan secara terkendali."
        actions={
          <Button
            type="button"
            onClick={() => createSnapshot.mutate()}
            disabled={createSnapshot.isPending || Boolean(summary?.active_job)}
          >
            {createSnapshot.isPending ? 'Membuat snapshot...' : 'Buat Snapshot Sekarang'}
          </Button>
        }
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      {error && (
        <Alert variant="destructive">
          {error instanceof Error ? error.message : 'Gagal memuat status backup database.'}
        </Alert>
      )}

      {isLoading && <Skeleton className="h-32 w-full" />}

      {summary && (
        <>
          {/* Blok 1 — Strip ringkasan kondisi */}
          <Card>
            <CardContent className="p-0">
              <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
                <div className="space-y-1.5 p-4">
                  <p className="text-xs font-medium text-muted-foreground">Snapshot terakhir</p>
                  {summary.last_snapshot ? (
                    <>
                      <p className="text-sm font-semibold tabular-nums text-foreground">
                        {formatDateTime(summary.last_snapshot.created_at)}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="tabular-nums">
                          {formatBytes(summary.last_snapshot.size_bytes)}
                        </span>
                        <Badge variant={summary.last_snapshot.verified ? 'solid' : 'outline'}>
                          {summary.last_snapshot.verified ? 'Terverifikasi' : 'Belum terverifikasi'}
                        </Badge>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-semibold text-foreground">Belum ada snapshot</p>
                      <Badge variant="outline">Belum ada</Badge>
                    </>
                  )}
                </div>

                <div className="space-y-1.5 p-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    Jadwal dan ruang penyimpanan
                  </p>
                  <p className="text-sm font-semibold text-foreground">
                    Harian 00:00 WIB (simpan {summary.retention_daily})
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    Ruang kosong VPS 1: {formatBytes(summary.disk_free_bytes)}
                  </p>
                </div>

                <div className="space-y-1.5 p-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    Offsite terenkripsi VPS 2
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        summary.offsite.status === 'ok'
                          ? 'solid'
                          : summary.offsite.status === 'error'
                            ? 'outline'
                            : 'muted'
                      }
                    >
                      {summary.offsite.status === 'ok'
                        ? 'Tersinkron (age)'
                        : summary.offsite.status === 'error'
                          ? 'Gagal sinkron'
                          : 'Belum berjalan'}
                    </Badge>
                    {summary.offsite.remote_disk_free_bytes ? (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        Sisa {formatBytes(summary.offsite.remote_disk_free_bytes)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {summary.offsite.last_sync_at
                      ? `Terakhir ${formatDateTime(summary.offsite.last_sync_at)}`
                      : summary.offsite.error || 'Menunggu jadwal 00:00 WIB pertama'}
                  </p>
                </div>

                <div className="space-y-1.5 p-4">
                  <p className="text-xs font-medium text-muted-foreground">Kunci enkripsi data</p>
                  <p className="text-sm font-semibold tabular-nums text-foreground">
                    Kunci Master versi v{summary.master_key_version}
                  </p>
                  <p className="max-w-prose text-xs text-muted-foreground">
                    MASTER_KEY tidak disertakan dalam arsip backup. Simpan salinannya secara
                    terpisah.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Blok 2 — Daftar Snapshot di Server */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <CardTitle>Snapshot tersimpan</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                {isFetching ? 'Memuat...' : 'Muat ulang'}
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {items.length === 0 ? (
                <div className="flex flex-col items-start gap-3 border-t border-border pt-4">
                  <p className="text-sm text-muted-foreground">
                    Belum ada snapshot di server. Buat snapshot pertama sekarang agar titik
                    pemulihan tersedia.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => createSnapshot.mutate()}
                    disabled={createSnapshot.isPending}
                  >
                    {createSnapshot.isPending ? 'Membuat snapshot...' : 'Buat Snapshot Sekarang'}
                  </Button>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                          <th className="py-2 pr-4 font-medium">Arsip</th>
                          <th className="py-2 pr-4 font-medium">Jenis</th>
                          <th className="py-2 pr-4 text-right font-medium">Ukuran</th>
                          <th className="py-2 pr-4 font-medium">Integritas</th>
                          <th className="py-2 text-right font-medium">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {items.map((item) => (
                          <tr key={item.filename} className="align-middle">
                            <td className="py-3 pr-4">
                              <p className="font-mono text-xs font-medium text-foreground">
                                {item.filename}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {formatDateTime(item.created_at)}
                              </p>
                            </td>
                            <td className="py-3 pr-4">
                              <Badge variant={item.kind === 'auto' ? 'muted' : 'outline'}>
                                {kindLabel(item.kind)}
                              </Badge>
                            </td>
                            <td className="py-3 pr-4 text-right tabular-nums text-foreground">
                              {formatBytes(item.size_bytes)}
                            </td>
                            <td className="py-3 pr-4">
                              <div className="flex items-center gap-2">
                                {item.sha256_short && (
                                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                                    {item.sha256_short}
                                  </span>
                                )}
                                <Badge variant={item.verified ? 'solid' : 'outline'}>
                                  {item.verified ? 'Cocok' : 'Belum terverifikasi'}
                                </Badge>
                              </div>
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex flex-wrap justify-end gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setExportTarget(item)}
                                >
                                  Ekspor terenkripsi
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => handleSelectForRestore(item.filename)}
                                >
                                  Uji pulihkan
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {meta && (
                    <Pagination
                      page={meta.current_page ?? meta.page ?? page}
                      totalPages={meta.total_pages ?? 1}
                      shown={items.length}
                      total={meta.total_items ?? meta.total ?? items.length}
                      unit="snapshot"
                      onPageChange={setPage}
                      pageSize={perPage}
                      onPageSizeChange={(size) => {
                        setPerPage(size)
                        setPage(1)
                      }}
                    />
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* Blok 3 — Pemulihan Database */}
          <AdminBackupRestoreSection
            snapshots={items}
            selectedSnapshot={restoreTarget}
            restoreUIEnabled={summary.restore_ui_enabled}
            platformMode={summary.platform_mode}
            twoFactorEnabled={summary.two_factor_enabled}
            maxUploadMB={summary.max_upload_mb}
            onRestored={(execRes) => {
              setNotice({
                kind: 'success',
                text: `Database berhasil dipulihkan dari ${execRes.restored_from}. Snapshot pra-restore: ${execRes.pre_restore_snapshot}.`,
              })
              void queryClient.invalidateQueries({ queryKey: ['admin', 'system', 'backups'] })
            }}
          />

          <AdminBackupExportDrawer
            snapshot={exportTarget}
            twoFactorEnabled={summary.two_factor_enabled}
            onClose={() => setExportTarget(null)}
            onSuccess={(downloaded) => {
              setExportTarget(null)
              setNotice({
                kind: 'success',
                text: `Arsip terenkripsi ${downloaded} berhasil diunduh.`,
              })
            }}
          />
        </>
      )}
    </div>
  )
}
