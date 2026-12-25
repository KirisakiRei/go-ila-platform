import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Download,
  RefreshCw,
} from 'lucide-react'
import { adminReportApi } from '@/lib/admin-api'
import { formatIDR, formatUSD } from '@/features/admin/lib/format'
import { Can } from '@/features/admin/components/Can'
import { cn } from '@/lib/utils'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Pagination,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  usePaginasiLokal,
} from '@/components/ui'
import type { RevenueDay } from '@/types/admin'

type RangePreset = '7d' | '30d' | 'month' | '90d' | 'custom'

const PLAN_LABEL: Record<string, string> = {
  free: 'Free',
  basic: 'Basic',
  plus: 'Plus 2 Akun',
  plus_3: 'Plus 3 Akun',
  plus_5: 'Plus 5 Akun',
  plus_10: 'Plus 10 Akun',
  pioneer: 'Pioneer',
  ultimate: 'Ultimate',
}

const ACTION_LABEL: Record<string, string> = {
  new: 'Pembelian Baru',
  renew: 'Perpanjangan',
  upgrade: 'Upgrade',
  downgrade_renewal: 'Perpanjangan Turun Paket',
  free_promo: 'Klaim Promo Gratis',
}

const RAIL_LABEL: Record<string, { title: string; provider: string }> = {
  fiat: { title: 'Fiat IDR', provider: 'Duitku' },
  crypto: { title: 'Kripto USD', provider: 'OxaPay' },
}

const INT_FMT = new Intl.NumberFormat('id-ID')
const PCT_FMT = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })

function formatInt(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '0'
  return INT_FMT.format(n)
}

function formatShare(part: number, total: number): string {
  if (!total || total <= 0) return '0%'
  return `${PCT_FMT.format((part / total) * 100)}%`
}

function planLabelClean(code: string): string {
  const key = code.toLowerCase().trim()
  return PLAN_LABEL[key] ?? code.toUpperCase()
}

function isoDateWIB(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const y = parts.find((p) => p.type === 'year')?.value ?? String(date.getFullYear())
  const m = parts.find((p) => p.type === 'month')?.value ?? String(date.getMonth() + 1).padStart(2, '0')
  const d = parts.find((p) => p.type === 'day')?.value ?? String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function computePresetRange(preset: Exclude<RangePreset, 'custom'>): { from: string; to: string } {
  const now = new Date()
  const to = isoDateWIB(now)
  if (preset === 'month') {
    return { from: `${to.slice(0, 8)}01`, to }
  }
  const daysBack = preset === '7d' ? 6 : preset === '90d' ? 89 : 29
  const start = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000)
  return { from: isoDateWIB(start), to }
}

function formatShortDateWIB(isoDay: string): string {
  const parsed = new Date(`${isoDay}T00:00:00+07:00`)
  if (Number.isNaN(parsed.getTime())) return isoDay
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(parsed)
}

/** AdminReportsPage menyajikan laporan bisnis, basis pengguna, retensi, dan arus kas dalam zona waktu WIB. */
export default function AdminReportsPage() {
  const navigate = useNavigate()
  const initialRange = useMemo(() => computePresetRange('30d'), [])
  const [preset, setPreset] = useState<RangePreset>('30d')
  const [from, setFrom] = useState(initialRange.from)
  const [to, setTo] = useState(initialRange.to)

  const applyPreset = (next: Exclude<RangePreset, 'custom'>) => {
    const range = computePresetRange(next)
    setPreset(next)
    setFrom(range.from)
    setTo(range.to)
  }

  const revenue = useQuery({
    queryKey: ['admin', 'report', 'revenue', from, to],
    queryFn: () => adminReportApi.revenue(from, to),
  })
  const customers = useQuery({
    queryKey: ['admin', 'report', 'customers', from, to],
    queryFn: () => adminReportApi.customers(from, to),
  })
  const coupons = useQuery({
    queryKey: ['admin', 'report', 'coupons', from, to],
    queryFn: () => adminReportApi.coupons(from, to),
  })

  const dailyRows = useMemo(() => {
    const raw = revenue.data?.daily ?? []
    return [...raw].reverse()
  }, [revenue.data?.daily])

  const paginasiPendapatan = usePaginasiLokal(dailyRows)
  const paginasiKupon = usePaginasiLokal(coupons.data?.items)

  const totalUsers = customers.data?.total_users ?? 0
  const subs = customers.data?.subscriptions
  const sources = customers.data?.sources
  const tierBreakdown = customers.data?.tier_breakdown ?? []
  const byPlan = revenue.data?.by_plan ?? []
  const byAction = revenue.data?.by_action ?? []
  const byRail = revenue.data?.by_rail ?? []
  const grossCents = revenue.data?.gross_usd_cents ?? 0

  const activeBillingTotal = (subs?.active ?? 0) + (subs?.grace ?? 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Laporan Bisnis"
        description="Ringkasan pertumbuhan pengguna, status langganan, dan arus kas dalam zona waktu WIB."
        actions={
          <Can permission="billing.export">
            <ExportMenu from={from} to={to} />
          </Can>
        }
      />

      {/* Toolbar Periode */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-3.5 py-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Pilih rentang waktu cepat">
          {(
            [
              { id: '7d', label: '7 Hari' },
              { id: '30d', label: '30 Hari' },
              { id: 'month', label: 'Bulan Ini' },
              { id: '90d', label: '90 Hari' },
            ] as const
          ).map((item) => {
            const active = preset === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => applyPreset(item.id)}
                className={cn(
                  'h-8 rounded-lg px-3 text-xs font-medium transition-transform duration-150 ease-out active:scale-[0.97]',
                  active
                    ? 'bg-foreground text-background'
                    : 'border border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            )
          })}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-end">
          <div className="flex flex-col gap-1">
            <Label htmlFor="report-from" className="text-[11px] text-muted-foreground">
              Tanggal Mulai
            </Label>
            <Input
              id="report-from"
              type="date"
              value={from}
              className="h-8 text-xs tabular-nums"
              onChange={(event) => {
                setPreset('custom')
                setFrom(event.target.value)
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="report-to" className="text-[11px] text-muted-foreground">
              Tanggal Akhir
            </Label>
            <Input
              id="report-to"
              type="date"
              value={to}
              className="h-8 text-xs tabular-nums"
              onChange={(event) => {
                setPreset('custom')
                setTo(event.target.value)
              }}
            />
          </div>
        </div>
      </div>

      {/* 1. Ringkasan Eksekutif — 4 Kartu Utama */}
      {revenue.isLoading || customers.isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-[108px] rounded-xl" />
          <Skeleton className="h-[108px] rounded-xl" />
          <Skeleton className="h-[108px] rounded-xl" />
          <Skeleton className="h-[108px] rounded-xl" />
        </div>
      ) : (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            label="Pendapatan Bersih"
            scope="Periode terpilih"
            value={revenue.data ? formatUSD(revenue.data.net_usd_cents) : '—'}
            detail={
              revenue.data
                ? `Kotor ${formatUSD(revenue.data.gross_usd_cents)} · Refund ${formatUSD(revenue.data.refund_usd_cents)}`
                : 'Belum tersedia'
            }
            subDetail={
              revenue.data && (revenue.data.net_idr ?? 0) !== 0
                ? `Settlement Fiat ${formatIDR(revenue.data.net_idr)}`
                : undefined
            }
          />
          <KpiCard
            label="Total Pengguna"
            scope="Data saat ini"
            value={customers.data ? formatInt(totalUsers) : '—'}
            detail={
              customers.data
                ? `+${formatInt(customers.data.new_users)} pendaftar baru pada periode ini`
                : 'Belum tersedia'
            }
            subDetail={
              customers.data && customers.data.paid_users > 0
                ? `${formatInt(customers.data.paid_users)} pengguna bertransaksi pada periode ini`
                : undefined
            }
          />
          <KpiCard
            label="Langganan Aktif"
            scope="Data saat ini"
            value={subs ? formatInt(activeBillingTotal) : '—'}
            detail={
              subs
                ? `${formatInt(subs.active)} berjalan · ${formatInt(subs.grace)} masa tenggang`
                : 'Belum tersedia'
            }
            subDetail={
              subs && subs.scheduled > 0
                ? `${formatInt(subs.scheduled)} slot terjadwal rilis`
                : undefined
            }
          />
          <KpiCard
            label="Tidak Melanjutkan"
            scope="Data saat ini"
            value={subs ? formatInt(subs.not_renewed) : '—'}
            detail={
              subs
                ? subs.not_renewed > 0
                  ? `${PCT_FMT.format(subs.churn_rate_percent)}% dari total langganan berakhir`
                  : 'Belum ada langganan berakhir'
                : 'Belum tersedia'
            }
            subDetail={
              subs && subs.not_renewed_in_period > 0
                ? `${formatInt(subs.not_renewed_in_period)} terjadi pada periode terpilih`
                : undefined
            }
          />
        </dl>
      )}

      {/* 2. Basis Pengguna dan Retensi */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Basis Pengguna dan Retensi
          </h2>
          <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
            Data saat ini
          </Badge>
        </div>

        {customers.isError ? (
          <ReportErrorCard onRetry={() => void customers.refetch()} />
        ) : customers.isLoading ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Skeleton className="h-80 rounded-xl lg:col-span-7" />
            <Skeleton className="h-80 rounded-xl lg:col-span-5" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Kiri: Distribusi Paket Pengguna */}
            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle>Distribusi Paket Pengguna</CardTitle>
                <CardDescription>
                  Jumlah pengguna aktif pada tiap paket. Klik baris untuk membuka daftar pengguna.
                </CardDescription>
              </CardHeader>
              <CardContent className="px-0 pb-2">
                {tierBreakdown.length > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-5">Paket</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead className="hidden text-right sm:table-cell">Langganan</TableHead>
                        <TableHead className="hidden text-right sm:table-cell">Undangan</TableHead>
                        <TableHead className="w-36 pr-5 text-right">Porsi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tierBreakdown.map((item) => {
                        const pct = totalUsers > 0 ? (item.total / totalUsers) * 100 : 0
                        return (
                          <TableRow
                            key={item.tier}
                            tabIndex={0}
                            role="link"
                            aria-label={`Lihat daftar pengguna paket ${planLabelClean(item.tier)}`}
                            onClick={() => navigate(`/admin/pengguna?tier=${encodeURIComponent(item.tier)}`)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                navigate(`/admin/pengguna?tier=${encodeURIComponent(item.tier)}`)
                              }
                            }}
                            className="group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <TableCell className="pl-5 text-xs font-medium text-foreground">
                              <span className="inline-flex items-center gap-1.5">
                                {planLabelClean(item.tier)}
                                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/50 transition-transform duration-150 ease-out group-hover:translate-x-0.5 group-hover:text-foreground" />
                              </span>
                            </TableCell>
                            <TableCell className="text-right text-xs font-semibold tabular-nums text-foreground">
                              {formatInt(item.total)}
                            </TableCell>
                            <TableCell className="hidden text-right text-xs tabular-nums text-muted-foreground sm:table-cell">
                              {item.tier === 'free' || item.tier === 'pioneer' ? '—' : formatInt(item.billing_active)}
                            </TableCell>
                            <TableCell className="hidden text-right text-xs tabular-nums text-muted-foreground sm:table-cell">
                              {item.tier === 'free' ? '—' : formatInt(item.invite_or_manual)}
                            </TableCell>
                            <TableCell className="pr-5 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-secondary sm:block">
                                  <div
                                    className="h-full rounded-full bg-foreground/75 transition-[width] duration-200 ease-out"
                                    style={{ width: `${Math.min(100, Math.max(pct > 0 ? 3 : 0, pct))}%` }}
                                  />
                                </div>
                                <span className="w-10 text-xs tabular-nums text-muted-foreground">
                                  {formatShare(item.total, totalUsers)}
                                </span>
                              </div>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                ) : (
                  <div className="px-5 py-4">
                    <EmptyState
                      title="Belum ada data pengguna"
                      description="Distribusi paket akan muncul setelah akun pelanggan terdaftar."
                    />
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Kanan: Sumber Pendaftaran + Kesehatan Langganan */}
            <div className="flex flex-col gap-4 lg:col-span-5">
              <Card>
                <CardHeader>
                  <CardTitle>Sumber Pendaftaran</CardTitle>
                  <CardDescription>Asal masuk seluruh akun pelanggan terdaftar.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3.5">
                  <SourceBarRow
                    label="Pre-Register"
                    count={sources?.pre_register ?? 0}
                    total={totalUsers}
                    subtext={
                      (sources?.pre_register ?? 0) > 0
                        ? `${formatInt(sources?.pre_register_claimed ?? 0)} sudah klaim slot`
                        : undefined
                    }
                  />
                  <SourceBarRow
                    label="Undangan Admin"
                    count={sources?.invite ?? 0}
                    total={totalUsers}
                  />
                  <SourceBarRow
                    label="Pendaftaran Publik"
                    count={sources?.public ?? 0}
                    total={totalUsers}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Kesehatan Langganan</CardTitle>
                  <CardDescription>Status seluruh langganan berbayar pada sistem.</CardDescription>
                </CardHeader>
                <CardContent className="divide-y divide-border/70">
                  <HealthRow
                    dotClass="bg-emerald-500"
                    label="Berjalan"
                    desc="Langganan berbayar yang sedang aktif"
                    value={subs?.active ?? 0}
                  />
                  {(subs?.scheduled ?? 0) > 0 && (
                    <HealthRow
                      dotClass="bg-sky-500"
                      label="Terjadwal Rilis"
                      desc="Slot aktif mulai tanggal peluncuran"
                      value={subs?.scheduled ?? 0}
                    />
                  )}
                  <HealthRow
                    dotClass="bg-amber-500"
                    label="Masa Tenggang"
                    desc="Melewati jatuh tempo, menunggu pembayaran ulang"
                    value={subs?.grace ?? 0}
                    highlight={(subs?.grace ?? 0) > 0 ? 'warning' : undefined}
                  />
                  <HealthRow
                    dotClass="bg-muted-foreground/60"
                    label="Dijadwalkan Turun Paket"
                    desc="Beralih ke paket lebih rendah pada akhir periode"
                    value={subs?.scheduled_downgrade ?? 0}
                  />
                  <HealthRow
                    dotClass="bg-rose-500"
                    label="Tidak Melanjutkan"
                    desc="Masa tenggang habis atau dibatalkan"
                    value={subs?.not_renewed ?? 0}
                    subValue={
                      (subs?.not_renewed_in_period ?? 0) > 0
                        ? `${formatInt(subs?.not_renewed_in_period ?? 0)} periode ini`
                        : undefined
                    }
                  />
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </section>

      {/* 3. Alur Keuangan */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Alur Keuangan
          </h2>
          <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
            Periode terpilih · WIB
          </Badge>
        </div>

        {revenue.isError ? (
          <ReportErrorCard onRetry={() => void revenue.refetch()} />
        ) : revenue.isLoading ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <Skeleton className="h-64 rounded-xl lg:col-span-7" />
              <Skeleton className="h-64 rounded-xl lg:col-span-5" />
            </div>
            <Skeleton className="h-72 rounded-xl" />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Pemasukan per Paket */}
              <Card className="lg:col-span-7">
                <CardHeader>
                  <CardTitle>Pemasukan per Paket</CardTitle>
                  <CardDescription>
                    Kontribusi pendapatan kotor dari invoice berbayar pada periode terpilih.
                  </CardDescription>
                </CardHeader>
                <CardContent className="px-0 pb-2">
                  {byPlan.length > 0 ? (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-5">Paket</TableHead>
                          <TableHead className="text-right">Invoice</TableHead>
                          <TableHead className="text-right">Pendapatan</TableHead>
                          <TableHead className="w-32 pr-5 text-right">Porsi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {byPlan.map((row) => {
                          const pct = grossCents > 0 ? (row.paid_usd_cents / grossCents) * 100 : 0
                          return (
                            <TableRow key={row.plan_code}>
                              <TableCell className="pl-5 text-xs font-medium text-foreground">
                                {planLabelClean(row.plan_code)}
                              </TableCell>
                              <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                                {formatInt(row.count)}
                              </TableCell>
                              <TableCell className="text-right text-xs font-semibold tabular-nums text-foreground">
                                {formatUSD(row.paid_usd_cents)}
                              </TableCell>
                              <TableCell className="pr-5 text-right">
                                <div className="flex items-center justify-end gap-2">
                                  <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-secondary sm:block">
                                    <div
                                      className="h-full rounded-full bg-emerald-500/80 transition-[width] duration-200 ease-out"
                                      style={{ width: `${Math.min(100, Math.max(pct > 0 ? 4 : 0, pct))}%` }}
                                    />
                                  </div>
                                  <span className="w-10 text-xs tabular-nums text-muted-foreground">
                                    {formatShare(row.paid_usd_cents, grossCents)}
                                  </span>
                                </div>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  ) : (
                    <div className="px-5 py-4">
                      <EmptyState
                        title="Belum ada pemasukan per paket"
                        description="Pemasukan invoice berbayar pada periode ini akan dirinci di sini."
                      />
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Jenis Transaksi & Jalur Bayar */}
              <Card className="lg:col-span-5">
                <CardHeader>
                  <CardTitle>Jenis Transaksi dan Jalur Bayar</CardTitle>
                  <CardDescription>
                    Pemisahan transaksi berbayar, klaim promo gratis, dan metode settlement.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-foreground">Jenis Transaksi</p>
                    {byAction.length > 0 ? (
                      <div className="space-y-2">
                        {byAction.map((item) => (
                          <div
                            key={item.action}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="text-muted-foreground">
                              {ACTION_LABEL[item.action] ?? item.action}
                            </span>
                            <span className="tabular-nums text-foreground">
                              <span className="font-semibold">
                                {item.action === 'free_promo'
                                  ? `${formatInt(item.count)} klaim`
                                  : formatUSD(item.paid_usd_cents)}
                              </span>
                              {item.action !== 'free_promo' && (
                                <span className="ml-1.5 text-[11px] text-muted-foreground">
                                  · {formatInt(item.count)} invoice
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Belum ada transaksi pada periode ini.
                      </p>
                    )}
                  </div>

                  <div className="border-t border-border pt-4">
                    <p className="mb-2 text-xs font-semibold text-foreground">Jalur Bayar</p>
                    {byRail.length > 0 ? (
                      <div className="space-y-2.5">
                        {byRail.map((rail) => {
                          const meta = RAIL_LABEL[rail.rail] ?? {
                            title: rail.rail.toUpperCase(),
                            provider: 'Gateway',
                          }
                          return (
                            <div
                              key={rail.rail}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <div>
                                <p className="font-medium text-foreground">{meta.title}</p>
                                <p className="text-[11px] text-muted-foreground">
                                  {meta.provider} · {formatInt(rail.count)} invoice
                                </p>
                              </div>
                              <div className="text-right tabular-nums">
                                <p className="font-semibold text-foreground">
                                  {rail.rail === 'fiat' && rail.total_idr > 0
                                    ? formatIDR(rail.total_idr)
                                    : formatUSD(rail.paid_usd_cents)}
                                </p>
                                {rail.rail === 'fiat' && rail.total_idr > 0 && (
                                  <p className="text-[11px] text-muted-foreground">
                                    {formatUSD(rail.paid_usd_cents)}
                                  </p>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Belum ada settlement berbayar pada periode ini.
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Arus Kas Harian */}
            <Card>
              <CardHeader>
                <CardTitle>Arus Kas Harian</CardTitle>
                <CardDescription>
                  Hanya menghitung invoice lunas. Hari tanpa transaksi tidak ditampilkan.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {revenue.data && revenue.data.daily.length > 0 ? (
                  <>
                    <DailyCashflowBars days={revenue.data.daily} />

                    <div className="-mx-6 border-t border-border pt-2">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="pl-6">Tanggal</TableHead>
                            <TableHead className="text-right">Invoice</TableHead>
                            <TableHead className="text-right">Masuk</TableHead>
                            <TableHead className="text-right">Refund</TableHead>
                            <TableHead className="pr-6 text-right">Bersih</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {paginasiPendapatan.baris.map((row) => {
                            const net = row.net_usd_cents ?? row.paid_usd_cents - row.refund_usd_cents
                            return (
                              <TableRow key={row.date}>
                                <TableCell className="pl-6 text-xs tabular-nums text-foreground">
                                  {formatShortDateWIB(row.date)}
                                </TableCell>
                                <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                                  {formatInt(row.count)}
                                </TableCell>
                                <TableCell className="text-right text-xs tabular-nums text-foreground">
                                  {formatUSD(row.paid_usd_cents)}
                                </TableCell>
                                <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                                  {row.refund_usd_cents > 0 ? (
                                    <span className="text-rose-600 dark:text-rose-400">
                                      -{formatUSD(row.refund_usd_cents)}
                                    </span>
                                  ) : (
                                    '$0'
                                  )}
                                </TableCell>
                                <TableCell className="pr-6 text-right text-xs font-semibold tabular-nums text-foreground">
                                  {formatUSD(net)}
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                      <div className="border-t border-border px-6 pt-2">
                        <Pagination
                          page={paginasiPendapatan.page}
                          totalPages={paginasiPendapatan.totalPages}
                          shown={paginasiPendapatan.baris.length}
                          total={paginasiPendapatan.total}
                          unit="hari"
                          pageSize={paginasiPendapatan.pageSize}
                          onPageChange={paginasiPendapatan.setPage}
                          onPageSizeChange={paginasiPendapatan.setPageSize}
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-3 py-4">
                    <EmptyState
                      title="Belum ada transaksi lunas"
                      description="Tidak ada invoice lunas pada rentang tanggal ini. Perluas rentang tanggal untuk melihat riwayat sebelumnya."
                    />
                    {preset !== '90d' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-xs transition-transform duration-150 ease-out active:scale-[0.97]"
                        onClick={() => applyPreset('90d')}
                      >
                        Tampilkan 90 Hari
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </section>

      {/* 4. Pemakaian Kupon */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Pemakaian Kupon
          </h2>
          <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
            Periode terpilih · WIB
          </Badge>
        </div>

        {coupons.isError ? (
          <ReportErrorCard onRetry={() => void coupons.refetch()} />
        ) : coupons.isLoading ? (
          <Skeleton className="h-52 rounded-xl" />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Efektivitas Kupon dan Promo</CardTitle>
              <CardDescription>
                Jumlah pemakaian kupon dan total potongan harga pada periode terpilih.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0 pb-2">
              {coupons.data && coupons.data.items.length > 0 ? (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-5">Kode Kupon</TableHead>
                        <TableHead className="text-right">Dipakai</TableHead>
                        <TableHead className="text-right">Klaim Gratis</TableHead>
                        <TableHead className="pr-5 text-right">Total Potongan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginasiKupon.baris.map((row) => (
                        <TableRow key={row.code}>
                          <TableCell className="pl-5 font-mono text-xs font-medium text-foreground">
                            {row.code}
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums text-foreground">
                            {formatInt(row.uses)}
                          </TableCell>
                          <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                            {formatInt(row.free_uses ?? 0)}
                          </TableCell>
                          <TableCell className="pr-5 text-right text-xs font-semibold tabular-nums text-foreground">
                            {formatUSD(row.discount_usd_cents)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="border-t border-border px-5 pt-2">
                    <Pagination
                      page={paginasiKupon.page}
                      totalPages={paginasiKupon.totalPages}
                      shown={paginasiKupon.baris.length}
                      total={paginasiKupon.total}
                      unit="kupon"
                      pageSize={paginasiKupon.pageSize}
                      onPageChange={paginasiKupon.setPage}
                      onPageSizeChange={paginasiKupon.setPageSize}
                    />
                  </div>
                </>
              ) : (
                <div className="px-5 py-4">
                  <EmptyState
                    title="Belum ada kupon digunakan"
                    description="Pemakaian kupon pada rentang tanggal ini akan muncul di sini."
                  />
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </section>
    </div>
  )
}

function KpiCard({
  label,
  scope,
  value,
  detail,
  subDetail,
}: {
  label: string
  scope: string
  value: string
  detail: string
  subDetail?: string
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
        <span className="text-[10.5px] text-muted-foreground/80">{scope}</span>
      </div>
      <dd className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
        {value}
      </dd>
      <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">{detail}</p>
      {subDetail && (
        <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground/80">{subDetail}</p>
      )}
    </div>
  )
}

function SourceBarRow({
  label,
  count,
  total,
  subtext,
}: {
  label: string
  count: number
  total: number
  subtext?: string
}) {
  const pct = total > 0 ? (count / total) * 100 : 0
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <div>
          <span className="font-medium text-foreground">{label}</span>
          {subtext && <span className="ml-2 text-[11px] text-muted-foreground">{subtext}</span>}
        </div>
        <div className="shrink-0 tabular-nums">
          <span className="font-semibold text-foreground">{formatInt(count)}</span>
          <span className="ml-1.5 text-[11px] text-muted-foreground">
            {formatShare(count, total)}
          </span>
        </div>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full rounded-full bg-foreground/75 transition-[width] duration-200 ease-out"
          style={{ width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%` }}
        />
      </div>
    </div>
  )
}

function HealthRow({
  dotClass,
  label,
  desc,
  value,
  subValue,
  highlight,
}: {
  dotClass: string
  label: string
  desc: string
  value: number
  subValue?: string
  highlight?: 'warning'
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className={cn('h-2 w-2 shrink-0 rounded-full', dotClass)} aria-hidden="true" />
          <span className="text-xs font-medium text-foreground">{label}</span>
        </div>
        <p className="mt-0.5 pl-4 text-[11px] text-muted-foreground">{desc}</p>
      </div>
      <div className="shrink-0 text-right tabular-nums">
        <span
          className={cn(
            'text-sm font-semibold',
            highlight === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-foreground',
          )}
        >
          {formatInt(value)}
        </span>
        {subValue && <p className="text-[10.5px] text-muted-foreground">{subValue}</p>}
      </div>
    </div>
  )
}

function DailyCashflowBars({ days }: { days: RevenueDay[] }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const visible = days.slice(-30)
  const firstDay = visible[0]
  const lastDay = visible[visible.length - 1]
  const maxAbs = Math.max(
    100,
    ...visible.map((d) => Math.abs(d.net_usd_cents ?? d.paid_usd_cents - d.refund_usd_cents)),
  )
  const focused = activeIndex !== null ? visible[activeIndex] ?? null : lastDay ?? null
  const focusedNet = focused
    ? (focused.net_usd_cents ?? focused.paid_usd_cents - focused.refund_usd_cents)
    : 0

  return (
    <div className="space-y-2.5">
      {focused && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
          <span className="font-medium text-foreground">{formatShortDateWIB(focused.date)}</span>
          <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
            <span>{formatInt(focused.count)} invoice</span>
            <span>Masuk {formatUSD(focused.paid_usd_cents)}</span>
            {focused.refund_usd_cents > 0 && (
              <span className="text-rose-600 dark:text-rose-400">
                Refund -{formatUSD(focused.refund_usd_cents)}
              </span>
            )}
            <span className="font-semibold text-foreground">Bersih {formatUSD(focusedNet)}</span>
          </div>
        </div>
      )}

      <div
        className="flex h-28 items-end gap-1 border-b border-border/80 pt-2"
        role="img"
        aria-label="Grafik batang arus kas bersih harian"
        onMouseLeave={() => setActiveIndex(null)}
      >
        {visible.map((day, idx) => {
          const net = day.net_usd_cents ?? day.paid_usd_cents - day.refund_usd_cents
          const heightPct = Math.max(6, Math.round((Math.abs(net) / maxAbs) * 100))
          const isSelected = activeIndex === idx
          const isNegative = net < 0
          return (
            <button
              key={day.date}
              type="button"
              onMouseEnter={() => setActiveIndex(idx)}
              onFocus={() => setActiveIndex(idx)}
              aria-label={`${formatShortDateWIB(day.date)}: bersih ${formatUSD(net)}`}
              className="group flex h-full flex-1 items-end focus-visible:outline-none"
            >
              <span
                className={cn(
                  'block w-full rounded-t transition-opacity duration-150 ease-out',
                  isNegative ? 'bg-rose-500/80' : 'bg-emerald-500/80',
                  activeIndex !== null && !isSelected ? 'opacity-40' : 'opacity-100',
                )}
                style={{ height: `${heightPct}%` }}
              />
            </button>
          )
        })}
      </div>

      <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
        <span>{firstDay ? formatShortDateWIB(firstDay.date) : ''}</span>
        {visible.length > 1 && lastDay && <span>{formatShortDateWIB(lastDay.date)}</span>}
      </div>
    </div>
  )
}

function ExportMenu({ from, to }: { from: string; to: string }) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const triggerExport = (kind: 'revenue' | 'customers' | 'coupons') => {
    setOpen(false)
    window.open(adminReportApi.exportUrl(kind, from, to))
  }

  return (
    <div ref={menuRef} className="relative">
      <Button
        size="sm"
        variant="outline"
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        className="gap-1.5 text-xs transition-transform duration-150 ease-out active:scale-[0.97]"
        onClick={() => setOpen((prev) => !prev)}
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        Unduh CSV
        <ChevronDown
          className={cn('h-3.5 w-3.5 transition-transform duration-150 ease-out', open && 'rotate-180')}
          aria-hidden="true"
        />
      </Button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-1.5 w-48 origin-top-right rounded-xl border border-border bg-card p-1 shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => triggerExport('revenue')}
            className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition-colors hover:bg-secondary"
          >
            Arus Kas Harian
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => triggerExport('customers')}
            className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition-colors hover:bg-secondary"
          >
            Ringkasan Pengguna
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => triggerExport('coupons')}
            className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs text-foreground transition-colors hover:bg-secondary"
          >
            Pemakaian Kupon
          </button>
        </div>
      )}
    </div>
  )
}

function ReportErrorCard({ onRetry }: { onRetry: () => void }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-start justify-between gap-3 py-5 sm:flex-row sm:items-center">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-foreground">Data gagal dimuat</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Permintaan ke server tidak berhasil. Periksa koneksi lalu coba lagi.
            </p>
          </div>
        </div>
        <Button
          size="sm"
          variant="outline"
          type="button"
          onClick={onRetry}
          className="gap-1.5 text-xs transition-transform duration-150 ease-out active:scale-[0.97]"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Muat Ulang
        </Button>
      </CardContent>
    </Card>
  )
}
