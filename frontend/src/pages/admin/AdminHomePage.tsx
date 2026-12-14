import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Bug,
  Gauge,
  Link2,
  SlidersHorizontal,
} from 'lucide-react'
import { adminReportApi, adminUserApi } from '@/lib/admin-api'
import { bugApi } from '@/lib/bug-api'
import { inviteRequestApi } from '@/lib/invite-api'
import { adminSystemApi } from '@/lib/system-api'
import { formatUSD } from '@/features/admin/lib/format'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  PageHeader,
  Skeleton,
  StatusDot,
} from '@/components/ui'

/**
 * Sumber data ringkasan. Setiap bagian gagal secara terpisah supaya satu
 * endpoint yang bermasalah tidak mengosongkan seluruh halaman.
 */
type SummarySource = 'revenue' | 'customers' | 'users' | 'system'

const SOURCE_LABEL: Record<SummarySource, string> = {
  revenue: 'Pendapatan',
  customers: 'Pelanggan',
  users: 'Pengguna terbaru',
  system: 'Kesehatan sistem',
}

/**
 * AdminHomePage berfungsi sebagai Command Center operasional:
 * 1) Strip status infrastruktur live 4 kolom (Mode Platform, Runner, Engine, Broker)
 * 2) 4 KPI 30 hari terakhir (hanya dimuat jika staf memiliki billing.view)
 * 3) Bento grid 2 kolom: Pengguna Terbaru + Antrean Triage Harian
 */
export default function AdminHomePage() {
  const { can } = usePermissions()
  const canViewBilling = can('billing.view')
  const canViewUsers = can('user.view')
  const canViewSystem = can('system.view')
  const canManageSettings = can('system.settings')

  const revenue = useQuery({
    queryKey: ['admin', 'report', 'revenue'],
    queryFn: () => adminReportApi.revenue(),
    enabled: canViewBilling,
  })
  const customers = useQuery({
    queryKey: ['admin', 'report', 'customers'],
    queryFn: () => adminReportApi.customers(),
    enabled: canViewBilling,
  })
  const users = useQuery({
    queryKey: ['admin', 'users', 'recent'],
    queryFn: () => adminUserApi.list({ page: 1, per_page: 5 }),
    enabled: canViewUsers,
  })
  const system = useQuery({
    queryKey: ['admin', 'system', 'overview'],
    queryFn: adminSystemApi.overview,
    enabled: canViewSystem,
    refetchInterval: 30_000,
  })
  const flags = useQuery({
    queryKey: ['admin', 'system', 'settings'],
    queryFn: adminSystemApi.settings,
    enabled: canManageSettings,
  })
  const pendingInvites = useQuery({
    queryKey: ['admin', 'invite-requests', 'pending-count'],
    queryFn: () => inviteRequestApi.list({ status: 'pending', page: 1, per_page: 1 }),
    enabled: canViewUsers,
  })
  const openBugs = useQuery({
    queryKey: ['admin', 'bug-reports', 'open-count'],
    queryFn: () => bugApi.adminList({ status: 'baru', page: 1, per_page: 1 }),
    enabled: canViewUsers,
  })

  const ila3UnderDev = useMemo(() => {
    const row = (flags.data ?? []).find((item) => item.key === 'ILA3_UNDER_DEVELOPMENT')
    if (!row) return null
    return row.value === 'true'
  }, [flags.data])
  const inviteOnlyMode = useMemo(() => {
    const row = (flags.data ?? []).find((item) => item.key === 'INVITE_ONLY')
    if (!row) return null
    return row.value === 'true'
  }, [flags.data])

  const failed = [
    canViewBilling && revenue.isError && ('revenue' as const),
    canViewBilling && customers.isError && ('customers' as const),
    canViewUsers && users.isError && ('users' as const),
    canViewSystem && system.isError && ('system' as const),
  ].filter((source): source is SummarySource => Boolean(source))

  const refetchFailed = () => {
    if (canViewBilling && revenue.isError) void revenue.refetch()
    if (canViewBilling && customers.isError) void customers.refetch()
    if (canViewUsers && users.isError) void users.refetch()
    if (canViewSystem && system.isError) void system.refetch()
  }

  const summaryLoading = canViewBilling && (revenue.isLoading || customers.isLoading)
  const summaryStale =
    canViewBilling && ((revenue.isError && revenue.data) || (customers.isError && customers.data))

  const sys = system.data
  const enginesOnline = sys ? sys.engines.filter((e) => e.connected && !e.stale).length : 0
  const enginesTotal = sys ? sys.engines.length : 0
  const pendingInviteCount = pendingInvites.data?.pending_count ?? 0
  const openBugCount = openBugs.data?.meta?.total_items ?? openBugs.data?.meta?.total ?? openBugs.data?.data.length ?? 0

  return (
    <>
      <PageHeader
        title="Ringkasan"
        description="Command center operasional platform dalam 30 hari terakhir. Angka pendapatan hanya menghitung invoice lunas (USD)."
      />

      {failed.length > 0 && (
        <Alert variant="warning">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              Gagal memuat: {failed.map((source) => SOURCE_LABEL[source]).join(', ')}.
            </span>
            <Button variant="outline" size="sm" onClick={refetchFailed}>
              Coba lagi
            </Button>
          </div>
        </Alert>
      )}

      {summaryStale && (
        <Alert variant="info">
          Sebagian angka di bawah berasal dari pemuatan sebelumnya dan mungkin belum terbaru.
        </Alert>
      )}

      {/* Baris 1: Strip Kesehatan Sistem Live (4 kolom seimbang) */}
      {canViewSystem && (
        <Card>
          <CardContent className="p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Status Sistem Live
                </h2>
              </div>
              <Link
                to="/admin/kesehatan"
                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                Detail
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {system.isLoading ? (
              <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-16 w-full rounded-lg" />
                ))}
              </div>
            ) : sys ? (
              <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                <Link
                  to="/admin/kontrol-sistem"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                >
                  <span className="text-xs text-muted-foreground">Mode Platform</span>
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <StatusDot
                      state={sys.mode.mode === 'normal' ? 'online' : 'offline'}
                      label={sys.mode.label || 'Normal'}
                    />
                    <span className="truncate">{sys.mode.label || 'Normal'}</span>
                  </span>
                </Link>

                <Link
                  to="/admin/kesehatan"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                >
                  <span className="text-xs text-muted-foreground">Execution Runner</span>
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <StatusDot
                      state={sys.runner.connected && !sys.runner.stale ? 'online' : 'offline'}
                      label={sys.runner.connected ? 'Runner aktif' : 'Runner putus'}
                    />
                    <span>
                      {sys.runner.stale
                        ? 'Kedaluwarsa'
                        : sys.runner.connected
                          ? 'Aktif'
                          : 'Terputus'}
                    </span>
                  </span>
                </Link>

                <Link
                  to="/admin/kesehatan"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                >
                  <span className="text-xs text-muted-foreground">Engine Analisis</span>
                  <span className="flex items-center gap-1.5 text-xs font-semibold tabular-nums text-foreground">
                    <StatusDot
                      state={
                        enginesTotal > 0 && enginesOnline === enginesTotal ? 'online' : 'offline'
                      }
                      label={`${enginesOnline} dari ${enginesTotal} engine aktif`}
                    />
                    <span>
                      {enginesOnline} / {enginesTotal} Aktif
                    </span>
                  </span>
                </Link>

                <Link
                  to="/admin/kesehatan"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                >
                  <span className="text-xs text-muted-foreground">Akun Broker</span>
                  <span className="flex items-center gap-1.5 text-xs font-semibold tabular-nums text-foreground">
                    <StatusDot
                      state={sys.broker_health.error_count === 0 ? 'online' : 'offline'}
                      label={`${sys.broker_health.connected} tersambung`}
                    />
                    <span>
                      {sys.broker_health.connected}/{sys.broker_health.total}
                      {sys.broker_health.error_count > 0
                        ? ` · ${sys.broker_health.error_count} galat`
                        : ' sehat'}
                    </span>
                  </span>
                </Link>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}

      {/* Baris 2: 4 KPI 30 Hari (hanya untuk staf dengan billing.view) */}
      {canViewBilling &&
        (summaryLoading ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-24 w-full rounded-xl" />
            ))}
          </div>
        ) : revenue.data && customers.data ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiLinkCard
              to="/admin/tagihan"
              label="Pendapatan Bersih"
              value={formatUSD(revenue.data.net_usd_cents)}
              sub="Invoice lunas · 30 hari"
            />
            <KpiLinkCard
              to="/admin/laporan"
              label="Pengguna Berbayar"
              value={String(customers.data.paid_users)}
              sub="Paket aktif saat ini"
            />
            <KpiLinkCard
              to="/admin/pengguna"
              label="Pengguna Baru"
              value={String(customers.data.new_users)}
              sub="Pendaftar · 30 hari"
            />
            <KpiLinkCard
              to="/admin/promo"
              label="Voucher & Promo"
              value="Kelola"
              sub="Kupon promo & kode kredit"
            />
          </div>
        ) : null)}

      {/* Baris 3: Bento Grid 2 Kolom Seimbang */}
      {(canViewUsers || canManageSettings) && (
        <div className="grid items-stretch gap-4 lg:grid-cols-12">
          {canViewUsers && (
            <Card className="flex h-full flex-col lg:col-span-7">
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                <div>
                  <CardTitle>Pengguna Terbaru</CardTitle>
                  <CardDescription>Lima akun yang paling baru mendaftar.</CardDescription>
                </div>
                <Link
                  to="/admin/pengguna"
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  Lihat semua
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-2">
                {users.isLoading && <Skeleton className="h-32 w-full rounded-lg" />}
                {!users.isLoading &&
                  (users.data?.data ?? []).map((user) => (
                    <Link
                      key={user.id}
                      to={`/admin/pengguna/${user.id}`}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5 text-xs transition-colors hover:border-foreground/30 hover:bg-muted/40"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-foreground">
                          {user.name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {user.email}
                        </span>
                      </span>
                      <Badge variant="outline" className="shrink-0 uppercase">
                        {user.tier}
                      </Badge>
                    </Link>
                  ))}
                {!users.isLoading && users.data && users.data.data.length === 0 && (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Belum ada pengguna terdaftar.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          <Card
            className={
              canViewUsers
                ? 'flex h-full flex-col lg:col-span-5'
                : 'flex h-full flex-col lg:col-span-12'
            }
          >
            <CardHeader>
              <CardTitle>Antrean Triage Harian</CardTitle>
              <CardDescription>
                Item operasional yang menunggu keputusan atau pengecekan staf hari ini.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-2.5">
              {canViewUsers && (
                <>
                  <TriageRow
                    to="/admin/undangan?tab=permohonan"
                    icon={Link2}
                    title="Permohonan Undangan"
                    desc="Pengajuan akses baru dari halaman publik"
                    loading={pendingInvites.isLoading}
                    badge={
                      pendingInviteCount > 0 ? `${pendingInviteCount} menunggu` : 'Kosong'
                    }
                    highlight={pendingInviteCount > 0}
                  />
                  <TriageRow
                    to="/admin/dukungan?tab=bug"
                    icon={Bug}
                    title="Laporan Bug Terbuka"
                    desc="Laporan pelanggan yang belum ditangani"
                    loading={openBugs.isLoading}
                    badge={openBugCount > 0 ? `${openBugCount} terbuka` : 'Semua ditangani'}
                    highlight={openBugCount > 0}
                  />
                </>
              )}

              {canManageSettings && (
                <>
                  <TriageRow
                    to="/admin/kontrol-sistem?tab=flags"
                    icon={SlidersHorizontal}
                    title="Mode Undangan & Pricing Publik"
                    desc="Toggle Invite-Only atau buka Pricing & Pendaftaran di landing page"
                    loading={flags.isLoading}
                    badge={
                      inviteOnlyMode === null
                        ? 'Belum diatur'
                        : inviteOnlyMode
                          ? 'Invite-Only'
                          : 'Publik Terbuka'
                    }
                    highlight={inviteOnlyMode === true}
                  />
                  <TriageRow
                    to="/admin/kontrol-sistem?tab=flags"
                    icon={SlidersHorizontal}
                    title="Status Strategi ILA 3.0"
                    desc="Toggle mode Under Development untuk seluruh pengguna"
                    loading={flags.isLoading}
                    badge={
                      ila3UnderDev === null
                        ? 'Belum diatur'
                        : ila3UnderDev
                          ? 'Under Dev'
                          : 'Aktif'
                    }
                    highlight={ila3UnderDev === true}
                  />
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </>
  )
}

function TriageRow({
  to,
  icon: Icon,
  title,
  desc,
  loading,
  badge,
  highlight,
}: {
  to: string
  icon: typeof Link2
  title: string
  desc: string
  loading: boolean
  badge: string
  highlight?: boolean
}) {
  return (
    <Link
      to={to}
      className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-secondary/20 px-3 py-3 transition-colors hover:border-foreground/30 hover:bg-secondary/40"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-xs font-semibold text-foreground">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{desc}</span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {loading ? (
          <Skeleton className="h-5 w-16 rounded-full" />
        ) : (
          <Badge variant={highlight ? 'solid' : 'outline'}>{badge}</Badge>
        )}
        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      </span>
    </Link>
  )
}

function KpiLinkCard({
  to,
  label,
  value,
  sub,
}: {
  to: string
  label: string
  value: string
  sub: string
}) {
  return (
    <Link
      to={to}
      className="group flex flex-col justify-between gap-2 rounded-xl border border-border bg-card p-3.5 transition-colors hover:border-foreground/30 sm:p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        <ArrowRight
          className="h-3.5 w-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
          aria-hidden="true"
        />
      </div>
      <div>
        <p className="truncate text-lg font-bold tracking-tight tabular-nums text-foreground sm:text-xl">
          {value}
        </p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{sub}</p>
      </div>
    </Link>
  )
}
