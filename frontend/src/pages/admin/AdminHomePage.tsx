import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BarChart3,
  FileClock,
  Gauge,
  LifeBuoy,
  Radio,
  Receipt,
  Settings2,
  Users,
} from 'lucide-react'
import { adminReportApi, adminUserApi } from '@/lib/admin-api'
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

type ShortcutItem = {
  to: string
  label: string
  desc: string
  icon: typeof Users
  permissions?: string[]
}

const SHORTCUTS: ShortcutItem[] = [
  {
    to: '/admin/pengguna',
    label: 'Kelola Pengguna',
    desc: 'Akun, tier, & akses',
    icon: Users,
    permissions: ['user.view'],
  },
  {
    to: '/admin/laporan-bug',
    label: 'Dukungan & Bug',
    desc: 'Triage laporan masuk',
    icon: LifeBuoy,
    permissions: ['user.view'],
  },
  {
    to: '/admin/sinyal',
    label: 'Sinyal & Radar',
    desc: 'Monitor & trace sinyal',
    icon: Radio,
    permissions: ['signal.view'],
  },
  {
    to: '/admin/tagihan',
    label: 'Tagihan & Paket',
    desc: 'Invoice & harga paket',
    icon: Receipt,
    permissions: ['billing.view', 'billing.plan'],
  },
  {
    to: '/admin/pemeliharaan?tab=flags',
    label: 'Kontrol Sistem & ILA 3.0',
    desc: 'Mode, toggle ILA 3.0, & flags',
    icon: Settings2,
    permissions: ['system.maintenance', 'system.settings'],
  },
  {
    to: '/admin/laporan',
    label: 'Laporan Bisnis',
    desc: 'Analitik pendapatan',
    icon: BarChart3,
    permissions: ['billing.view'],
  },
  {
    to: '/admin/audit',
    label: 'Audit & Akses',
    desc: 'Jejak aktivitas & role',
    icon: FileClock,
    permissions: ['audit.view', 'role.view'],
  },
  {
    to: '/admin/kesehatan',
    label: 'Kesehatan Sistem',
    desc: 'Engine, Runner, Broker',
    icon: Gauge,
    permissions: ['system.view'],
  },
]

/**
 * AdminHomePage berfungsi sebagai Command Center operasional:
 * 1) Strip status infrastruktur live (Mode Platform, Runner, Engine, Broker)
 * 2) 4 KPI 30 hari terakhir (klik-able ke halaman detail)
 * 3) Bento grid 2 kolom seimbang: Pengguna Terbaru + Pintasan Operasional
 */
export default function AdminHomePage() {
  const { can } = usePermissions()
  const canViewSystem = can('system.view')
  const canManageSettings = can('system.settings')

  const revenue = useQuery({
    queryKey: ['admin', 'report', 'revenue'],
    queryFn: () => adminReportApi.revenue(),
  })
  const customers = useQuery({
    queryKey: ['admin', 'report', 'customers'],
    queryFn: () => adminReportApi.customers(),
  })
  const users = useQuery({
    queryKey: ['admin', 'users', 'recent'],
    queryFn: () => adminUserApi.list({ page: 1, per_page: 5 }),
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
  const ila3UnderDev = useMemo(() => {
    const row = (flags.data ?? []).find((item) => item.key === 'ILA3_UNDER_DEVELOPMENT')
    if (!row) return null
    return row.value === 'true'
  }, [flags.data])

  const failed = [
    revenue.isError && ('revenue' as const),
    customers.isError && ('customers' as const),
    users.isError && ('users' as const),
    canViewSystem && system.isError && ('system' as const),
  ].filter((source): source is SummarySource => Boolean(source))

  const refetchFailed = () => {
    if (revenue.isError) void revenue.refetch()
    if (customers.isError) void customers.refetch()
    if (users.isError) void users.refetch()
    if (canViewSystem && system.isError) void system.refetch()
  }

  const summaryLoading = revenue.isLoading || customers.isLoading
  const summaryStale = (revenue.isError && revenue.data) || (customers.isError && customers.data)

  const visibleShortcuts = SHORTCUTS.filter(
    (s) => !s.permissions || s.permissions.some((p) => can(p)),
  ).slice(0, 6)

  const sys = system.data
  const enginesOnline = sys ? sys.engines.filter((e) => e.connected && !e.stale).length : 0
  const enginesTotal = sys ? sys.engines.length : 0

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

      {/* Baris 1: Strip Kesehatan Sistem Live */}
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
                  <Skeleton key={i} className="h-14 w-full rounded-lg" />
                ))}
              </div>
            ) : sys ? (
              <div
                className={
                  canManageSettings
                    ? 'grid grid-cols-2 gap-2.5 lg:grid-cols-5'
                    : 'grid grid-cols-2 gap-2.5 lg:grid-cols-4'
                }
              >
                <Link
                  to="/admin/pemeliharaan"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                >
                  <span className="text-[11px] text-muted-foreground">Mode Platform</span>
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <StatusDot
                      state={sys.mode.mode === 'normal' ? 'online' : 'offline'}
                      label={sys.mode.label}
                    />
                    <span className="truncate">{sys.mode.label || 'Normal'}</span>
                  </span>
                </Link>

                <Link
                  to="/admin/kesehatan?tab=runner"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                >
                  <span className="text-[11px] text-muted-foreground">Execution Runner</span>
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <StatusDot
                      state={sys.runner.connected && !sys.runner.stale ? 'online' : 'offline'}
                      label={sys.runner.connected ? 'Runner aktif' : 'Runner putus'}
                    />
                    <span>
                      {sys.runner.stale
                        ? 'Stale'
                        : sys.runner.connected
                          ? 'Aktif'
                          : 'Terputus'}
                    </span>
                  </span>
                </Link>

                <Link
                  to="/admin/kesehatan?tab=engine"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                >
                  <span className="text-[11px] text-muted-foreground">Engine Analisis</span>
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
                  to="/admin/kesehatan?tab=broker"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                >
                  <span className="text-[11px] text-muted-foreground">Akun Broker</span>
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
                {canManageSettings && (
                  <Link
                    to="/admin/pemeliharaan?tab=flags"
                    className="flex flex-col gap-1 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5 transition-colors hover:border-foreground/30"
                  >
                    <span className="text-[11px] text-muted-foreground">Strategi ILA 3.0</span>
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <StatusDot
                        state={ila3UnderDev === false ? 'online' : 'offline'}
                        label={ila3UnderDev === false ? 'ILA 3.0 aktif' : 'ILA 3.0 under development'}
                      />
                      <span className="truncate">
                        {ila3UnderDev === null
                          ? 'Memuat…'
                          : ila3UnderDev
                            ? 'Under Dev (Atur)'
                            : 'Aktif (Atur)'}
                      </span>
                    </span>
                  </Link>
                )}
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}

      {/* Baris 2: 4 KPI 30 Hari (klik-able ke detail) */}
      {summaryLoading ? (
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
            to="/admin/pengguna"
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
            to="/admin/kupon?tab=trial"
            label="Uji Coba Aktif"
            value={String(customers.data.trial_started)}
            sub="Trial dimulai · 30 hari"
          />
        </div>
      ) : null}

      {/* Baris 3: Bento Grid 2 Kolom Seimbang */}
      <div className="grid items-stretch gap-4 lg:grid-cols-12">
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
                    <span className="block truncate font-semibold text-foreground">{user.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {user.email}
                    </span>
                  </span>
                  <Badge variant="outline" className="shrink-0 uppercase text-[10px]">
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

        <Card className="flex h-full flex-col lg:col-span-5">
          <CardHeader>
            <CardTitle>Pintasan Operasional</CardTitle>
            <CardDescription>Akses cepat tugas rutin sesuai izin akun Anda.</CardDescription>
          </CardHeader>
          <CardContent className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
            {visibleShortcuts.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="flex items-start gap-2.5 rounded-lg border border-border/80 bg-secondary/20 p-3 transition-colors hover:border-foreground/30 hover:bg-secondary/40"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground">
                  <item.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-foreground">
                    {item.label}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {item.desc}
                  </span>
                </span>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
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
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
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
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{sub}</p>
      </div>
    </Link>
  )
}
