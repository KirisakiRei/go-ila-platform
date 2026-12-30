import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Skeleton,
  Stat,
  StatGrid,
  StatusDot,
} from '@/components/ui'
import { AdminTabbedHub } from '@/features/admin/components/AdminTabbedHub'
import { AdminClientVersionsPanel } from '@/features/admin/components/AdminClientVersionsPanel'
import { AdminVpsFleetPanel } from '@/features/admin/components/AdminVpsFleetPanel'
import { ServerMonitoringPanel } from '@/features/admin/components/ServerMonitoringPanel'
import { adminSystemApi } from '@/lib/system-api'
import { formatDateTime } from '@/lib/format'

/**
 * AdminHealthPage menyatukan pemantauan layanan (Runner, Broker, Engine) dan
 * monitoring resource server (VPS 1 & VPS 2) dalam satu hub bertab yang ringan.
 */
export default function AdminHealthPage() {
  return (
    <AdminTabbedHub
      title="Kesehatan Sistem"
      description="Pantau status Execution Runner, akun trading, Engine Analisis, serta pemakaian resource VPS 1 dan VPS 2."
      tabs={[
        {
          id: 'layanan',
          label: 'Kesehatan Layanan',
          permission: 'system.view',
          render: () => <ServiceHealthPanel />,
        },
        {
          id: 'server',
          label: 'Monitoring Server (VPS 1 & VPS 2)',
          permission: 'system.view',
          render: () => <ServerMonitoringPanel />,
        },
        {
          id: 'vps-fleet',
          label: 'Managed VPS MT5',
          permission: 'system.view',
          render: () => <AdminVpsFleetPanel />,
        },
        {
          id: 'versi-klien',
          label: 'Versi Klien',
          permission: 'system.view',
          render: () => <AdminClientVersionsPanel />,
        },
      ]}
    />
  )
}

function ServiceHealthPanel() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'system', 'overview'],
    queryFn: adminSystemApi.overview,
    refetchInterval: 30_000,
  })

  const runnerOnline = Boolean(data?.runner.connected && !data?.runner.stale)
  const runnerStatusLabel = data?.runner.stale
    ? 'Kedaluwarsa'
    : data?.runner.connected
      ? 'Aktif'
      : 'Tidak ada laporan'
  const brokerFailing = (data?.broker_health.error_count ?? 0) > 0

  return (
    <>
      {error && <Alert variant="destructive">Gagal memuat kondisi sistem.</Alert>}
      {isLoading && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-24 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
      )}

      {data && (
        <div className="space-y-4">
          <section className="space-y-2.5">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Ringkasan Akun Trading</h2>
              <p className="text-xs text-muted-foreground">
                Kredensial akun tidak pernah ditampilkan. Satu token kedaluwarsa tidak menghentikan akun lain.
              </p>
            </div>
            <StatGrid>
              <Stat label="Akun aktif" value={String(data.broker_health.total)} />
              <Stat label="Tersambung" value={String(data.broker_health.connected)} />
              <Stat label="Gagal" value={String(data.broker_health.error_count)} />
              <Stat label="Dibekukan" value={String(data.broker_health.frozen)} />
            </StatGrid>
            {brokerFailing && (
              <Alert variant="warning">
                Ada {data.broker_health.error_count} akun trading yang gagal tersambung. Bila hanya satu atau dua,
                minta pengguna menghubungkan ulang token brokernya. Bila banyak sekaligus, pertimbangkan mode
                hanya-baca sampai gangguan broker mereda.
              </Alert>
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-5">
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">Execution Runner</CardTitle>
                    <CardDescription className="text-xs">
                      Proses yang menilai sinyal per akun, mengeksekusi order, dan memantau posisi.
                    </CardDescription>
                  </div>
                  <Badge variant={runnerOnline ? 'solid' : 'outline'}>{runnerStatusLabel}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-2.5 text-[13px]">
                <Row label="Koneksi">
                  <StatusDot state={runnerOnline ? 'online' : 'offline'} label={runnerStatusLabel} />
                  <span>{runnerOnline ? 'Mengirim laporan' : runnerStatusLabel}</span>
                </Row>
                <Row label="Terakhir terlihat">
                  {data.runner.last_seen ? formatDateTime(data.runner.last_seen) : 'Belum pernah'}
                </Row>
                <Row label="Waktu server">{formatDateTime(data.server_time)}</Row>
                {!runnerOnline && (
                  <Alert variant="warning" className="mt-2">
                    Runner tidak melapor. Periksa layanan eksekusi server lalu mulai ulang; rekonsiliasi posisi
                    berjalan otomatis setelah Runner kembali aktif.
                  </Alert>
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle className="text-sm">Engine Analisis</CardTitle>
                <CardDescription className="text-xs">
                  Engine mencari setup lalu mengirim sinyal ke Runner. Bila engine berhenti, stop loss dan take
                  profit posisi aktif tetap dijaga broker.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {data.engines.length === 0 ? (
                  <EmptyState
                    title="Belum ada engine yang melapor"
                    description="Engine akan muncul di sini setelah koneksi pertamanya ke Runner."
                  />
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {data.engines.map((engine) => {
                      const online = engine.connected && !engine.stale
                      const statusLabel = engine.stale
                        ? 'Kedaluwarsa'
                        : engine.connected
                          ? 'Online'
                          : 'Offline'
                      return (
                        <div
                          key={engine.strategy}
                          className="space-y-2 rounded-lg border border-border bg-secondary/20 p-3 text-[13px]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <StatusDot state={online ? 'online' : 'offline'} label={statusLabel} />
                                <span className="font-semibold uppercase text-foreground">
                                  {engine.strategy}
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs text-muted-foreground">
                                {engine.engine_version
                                  ? `Versi ${engine.engine_version}`
                                  : 'Versi belum dilaporkan'}
                              </p>
                            </div>
                            <Badge variant={online ? 'solid' : 'outline'}>{statusLabel}</Badge>
                          </div>

                          <div className="space-y-1 border-t border-border/70 pt-2 text-xs">
                            <Row label="Sesi pasar">
                              <StatusDot
                                state={engine.market_state === 'OPEN' ? 'online' : 'idle'}
                                label={engine.market_state || 'tidak diketahui'}
                              />
                              <span>{engine.market_state || '—'}</span>
                            </Row>
                            <Row label="Terakhir terlihat">
                              {engine.last_seen_at ? formatDateTime(engine.last_seen_at) : 'Belum pernah'}
                            </Row>
                          </div>

                          {engine.last_error && (
                            <p className="rounded-md border border-border bg-card p-2 text-xs text-muted-foreground">
                              Galat terakhir: {engine.last_error}
                            </p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-center gap-1.5 font-medium text-foreground">{children}</span>
    </div>
  )
}
