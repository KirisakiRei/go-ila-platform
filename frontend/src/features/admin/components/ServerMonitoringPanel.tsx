import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Cpu, HardDrive, MemoryStick, RefreshCw, Server } from 'lucide-react'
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
  StatusDot,
} from '@/components/ui'
import { adminSystemApi } from '@/lib/system-api'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import type {
  ServerMetricPoint,
  ServerMetricRange,
  ServerNodeReport,
} from '@/types/system'

type MetricKind = 'cpu' | 'ram' | 'disk'

const RANGE_OPTIONS: { value: ServerMetricRange; label: string; shortLabel: string }[] = [
  { value: '1d', label: '1 Hari Terakhir', shortLabel: '1 Hari' },
  { value: '7d', label: '7 Hari Terakhir', shortLabel: '7 Hari' },
  { value: '30d', label: '30 Hari Terakhir', shortLabel: '30 Hari' },
]

const METRIC_OPTIONS: { value: MetricKind; label: string }[] = [
  { value: 'cpu', label: 'CPU' },
  { value: 'ram', label: 'RAM' },
  { value: 'disk', label: 'Disk' },
]

const DEFAULT_NODE_COLOR = {
  stroke: '#10b981',
  fill: 'rgba(16, 185, 129, 0.14)',
  dot: 'bg-emerald-500',
  label: 'VPS 2',
}

const NODE_COLORS: Record<string, typeof DEFAULT_NODE_COLOR> = {
  vps1: {
    stroke: '#0ea5e9',
    fill: 'rgba(14, 165, 233, 0.14)',
    dot: 'bg-sky-500',
    label: 'VPS 1',
  },
  vps2: DEFAULT_NODE_COLOR,
}

function getNodeColor(node: string) {
  return NODE_COLORS[node] ?? DEFAULT_NODE_COLOR
}

/**
 * ServerMonitoringPanel menampilkan kondisi resource VPS 1 (Engine) dan VPS 2 (Platform)
 * dengan kartu status ringkas serta grafik riwayat 1d / 7d / 30d yang ringan.
 */
export function ServerMonitoringPanel() {
  const [range, setRange] = useState<ServerMetricRange>('1d')
  const [metric, setMetric] = useState<MetricKind>('ram')
  const [nodeFilter, setNodeFilter] = useState<'all' | 'vps1' | 'vps2'>('all')

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['admin', 'system', 'servers', range],
    queryFn: () => adminSystemApi.servers(range),
    refetchInterval: 60_000,
    placeholderData: (prev) => prev,
  })

  const nodes = data?.nodes ?? []

  return (
    <div className="space-y-5">
      {/* Bilah kontrol rentang & status sampling */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <h2 className="text-sm font-semibold text-foreground">
            Resource Server VPS 1 &amp; VPS 2
          </h2>
          <p className="text-xs text-muted-foreground tabular">
            {data
              ? `Sampling tiap ${Math.round(data.sample_interval_sec / 60)} menit · ${data.bucket_label} · Retensi otomatis ${data.retention_days} hari`
              : 'Mengambil metrik CPU, RAM, Disk, Swap, dan Load Average secara berkala.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Rentang waktu grafik server"
            className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = range === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setRange(opt.value)}
                  className={cn(
                    'press min-h-[34px] rounded-md px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {opt.shortLabel}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            aria-label="Muat ulang data server"
            className="press inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-secondary/60 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')}
              aria-hidden="true"
            />
            <span>Segarkan</span>
          </button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          Gagal memuat telemetri server. Pastikan migrasi tabel <code>server_metrics</code> sudah berjalan.
        </Alert>
      )}

      {isLoading && !data && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-64 w-full rounded-xl" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      )}

      {data && (
        <>
          {/* Kartu ringkasan per VPS */}
          <div className="grid gap-4 lg:grid-cols-2">
            {nodes.map((node) => (
              <ServerResourceCard key={node.node} report={node} range={range} />
            ))}
          </div>

          {/* Grafik riwayat resource */}
          <ServerHistoryChartCard
            nodes={nodes}
            range={range}
            metric={metric}
            onMetricChange={setMetric}
            nodeFilter={nodeFilter}
            onNodeFilterChange={setNodeFilter}
            bucketLabel={data.bucket_label}
          />
        </>
      )}
    </div>
  )
}

function ServerResourceCard({
  report,
  range,
}: {
  report: ServerNodeReport
  range: ServerMetricRange
}) {
  const latest = report.latest
  const color = getNodeColor(report.node)
  const statusLabel =
    report.status === 'online'
      ? 'Online'
      : report.status === 'stale'
        ? 'Kedaluwarsa'
        : 'Belum ada data'
  const dotState =
    report.status === 'online' ? 'online' : report.status === 'stale' ? 'idle' : 'offline'

  const rangeLabel = RANGE_OPTIONS.find((r) => r.value === range)?.shortLabel ?? '1 Hari'

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={cn('h-2.5 w-2.5 shrink-0 rounded-full', color.dot)}
                aria-hidden="true"
              />
              <CardTitle className="text-sm font-semibold text-foreground">
                {report.label}
              </CardTitle>
              <span className="text-xs text-muted-foreground">· {report.role}</span>
            </div>
            <CardDescription className="mt-1 text-xs tabular">
              {latest
                ? `${latest.cpu_cores || '—'} vCPU · Laporan terakhir ${formatDateTime(latest.sampled_at)}`
                : 'Menunggu sampel pertama dari agen internal'}
            </CardDescription>
          </div>
          <Badge variant={report.status === 'online' ? 'solid' : 'outline'} className="shrink-0">
            <StatusDot state={dotState} label={statusLabel} className="mr-1.5" />
            {statusLabel}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {!latest ? (
          <EmptyState
            icon={<Server className="h-5 w-5" aria-hidden="true" />}
            title={`Belum ada metrik untuk ${report.label}`}
            description={
              report.node === 'vps1'
                ? 'Metrik VPS 1 akan muncul otomatis setelah Engine di VPS 1 diperbarui dan mengirim sampel melalui jalur log mTLS.'
                : 'Sampel pertama sedang dikumpulkan dan akan tampil otomatis dalam beberapa detik.'
            }
          />
        ) : (
          <>
            <div className="space-y-3">
              <ResourceMeter
                icon={<Cpu className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
                label="CPU"
                percent={latest.cpu_percent}
                primaryValue={`${latest.cpu_percent.toFixed(1)}%`}
                secondaryValue={`Rata ${report.summary.avg_cpu.toFixed(1)}% · Puncak ${report.summary.peak_cpu.toFixed(1)}% (${rangeLabel})`}
              />

              <ResourceMeter
                icon={
                  <MemoryStick className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                }
                label="RAM"
                percent={latest.ram_percent}
                primaryValue={`${latest.ram_used_mb} / ${latest.ram_total_mb} MB (${latest.ram_percent.toFixed(1)}%)`}
                secondaryValue={
                  latest.swap_total_mb > 0
                    ? `Swap ${latest.swap_used_mb} / ${latest.swap_total_mb} MB · Puncak ${report.summary.peak_ram.toFixed(1)}%`
                    : `Rata ${report.summary.avg_ram.toFixed(1)}% · Puncak ${report.summary.peak_ram.toFixed(1)}%`
                }
              />

              <ResourceMeter
                icon={
                  <HardDrive className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                }
                label="Disk"
                percent={latest.disk_percent}
                primaryValue={`${latest.disk_used_gb.toFixed(1)} / ${latest.disk_total_gb.toFixed(1)} GB (${latest.disk_percent.toFixed(1)}%)`}
                secondaryValue={`Puncak ${report.summary.peak_disk.toFixed(1)}% (${rangeLabel})`}
              />
            </div>

            <div className="grid grid-cols-3 gap-3 border-t border-border/80 pt-3 text-xs">
              <div>
                <p className="text-muted-foreground">Uptime</p>
                <p className="mt-0.5 font-medium text-foreground tabular">
                  {formatUptime(latest.uptime_sec)}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Load (1/5/15m)</p>
                <p className="mt-0.5 font-medium text-foreground tabular">
                  {latest.load_1.toFixed(2)} / {latest.load_5.toFixed(2)} /{' '}
                  {latest.load_15.toFixed(2)}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Goroutines</p>
                <p className="mt-0.5 font-medium text-foreground tabular">
                  {latest.goroutines.toLocaleString('id-ID')}
                </p>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function ResourceMeter({
  icon,
  label,
  percent,
  primaryValue,
  secondaryValue,
}: {
  icon: React.ReactNode
  label: string
  percent: number
  primaryValue: string
  secondaryValue: string
}) {
  const clamped = Math.max(0, Math.min(100, percent))
  const barTone =
    clamped >= 90
      ? 'bg-red-500'
      : clamped >= 80
        ? 'bg-amber-500'
        : 'bg-foreground/85'

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          {icon}
          {label}
        </span>
        <span className="font-semibold text-foreground tabular">{primaryValue}</span>
      </div>
      <div
        role="progressbar"
        aria-label={`Pemakaian ${label}`}
        aria-valuenow={Math.round(clamped)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 w-full overflow-hidden rounded-full bg-secondary"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-200 ease-out',
            barTone,
          )}
          style={{ width: `${clamped}%` }}
        />
      </div>
      <p className="text-[11.5px] text-muted-foreground tabular">{secondaryValue}</p>
    </div>
  )
}

function ServerHistoryChartCard({
  nodes,
  range,
  metric,
  onMetricChange,
  nodeFilter,
  onNodeFilterChange,
  bucketLabel,
}: {
  nodes: ServerNodeReport[]
  range: ServerMetricRange
  metric: MetricKind
  onMetricChange: (m: MetricKind) => void
  nodeFilter: 'all' | 'vps1' | 'vps2'
  onNodeFilterChange: (n: 'all' | 'vps1' | 'vps2') => void
  bucketLabel: string
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const visibleNodes = useMemo(
    () =>
      nodes.filter(
        (n) => (nodeFilter === 'all' || n.node === nodeFilter) && n.series.length > 0,
      ),
    [nodes, nodeFilter],
  )

  // Gabungkan seluruh timestamp unik dari node yang tampil untuk sumbu X bersama
  const { timeline, seriesByNode } = useMemo(() => {
    const timeSet = new Set<number>()
    const lookup = new Map<string, Map<number, ServerMetricPoint>>()

    for (const n of visibleNodes) {
      const m = new Map<number, ServerMetricPoint>()
      for (const pt of n.series) {
        const ts = new Date(pt.timestamp).getTime()
        if (Number.isNaN(ts)) continue
        timeSet.add(ts)
        m.set(ts, pt)
      }
      lookup.set(n.node, m)
    }

    const sorted = [...timeSet].sort((a, b) => a - b)
    const mapped = visibleNodes.map((n) => {
      const m = lookup.get(n.node) ?? new Map<number, ServerMetricPoint>()
      return {
        node: n.node,
        label: n.label,
        points: sorted.map((ts) => m.get(ts) ?? null),
      }
    })

    return { timeline: sorted, seriesByNode: mapped }
  }, [visibleNodes])

  const activeIdx =
    hoverIdx !== null && hoverIdx < timeline.length
      ? hoverIdx
      : timeline.length > 0
        ? timeline.length - 1
        : null

  const activeTimestamp = activeIdx !== null ? timeline[activeIdx] : null

  // Dimensi viewBox responsif
  const width = 760
  const height = 220
  const padLeft = 40
  const padRight = 14
  const padTop = 14
  const padBottom = 26
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom

  const xFor = (idx: number) => {
    if (timeline.length <= 1) return padLeft + plotW / 2
    return padLeft + (idx / (timeline.length - 1)) * plotW
  }
  const yFor = (val: number) => {
    const clamped = Math.max(0, Math.min(100, val))
    return padTop + plotH - (clamped / 100) * plotH
  }

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (timeline.length === 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const relX = ((e.clientX - rect.left) / rect.width) * width
    const clampedX = Math.max(padLeft, Math.min(padLeft + plotW, relX))
    const ratio = (clampedX - padLeft) / plotW
    const idx = Math.round(ratio * Math.max(0, timeline.length - 1))
    setHoverIdx(idx)
  }

  const handleKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (timeline.length === 0) return
    const cur = activeIdx ?? timeline.length - 1
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setHoverIdx(Math.max(0, cur - 1))
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setHoverIdx(Math.min(timeline.length - 1, cur + 1))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setHoverIdx(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setHoverIdx(timeline.length - 1)
    }
  }

  // Label sumbu X maksimal 5 titik agar tidak tumpang tindih
  const xTicks = useMemo(() => {
    const n = timeline.length
    if (n === 0) return []
    if (n <= 5) return timeline.map((ts, i) => ({ ts, i }))
    const count = 5
    const out: { ts: number; i: number }[] = []
    for (let k = 0; k < count; k++) {
      const i = Math.round((k / (count - 1)) * (n - 1))
      const ts = timeline[i]
      if (ts !== undefined) out.push({ ts, i })
    }
    return out
  }, [timeline])

  const rangeTitle = RANGE_OPTIONS.find((r) => r.value === range)?.label ?? '1 Hari Terakhir'
  const metricLabel = METRIC_OPTIONS.find((m) => m.value === metric)?.label ?? 'RAM'

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <CardTitle className="text-sm font-semibold text-foreground">
              Grafik Pemakaian {metricLabel} — {rangeTitle}
            </CardTitle>
            <CardDescription className="text-xs">
              {bucketLabel} · Arahkan kursor atau gunakan tombol panah kiri/kanan pada grafik untuk melihat detail tiap titik waktu.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Pemilih metrik */}
            <div
              role="radiogroup"
              aria-label="Jenis resource grafik"
              className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
            >
              {METRIC_OPTIONS.map((opt) => {
                const active = metric === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onMetricChange(opt.value)}
                    className={cn(
                      'press min-h-[30px] rounded-md px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      active
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>

            {/* Filter node */}
            <div
              role="radiogroup"
              aria-label="Filter server grafik"
              className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
            >
              {(
                [
                  { value: 'all', label: 'Semua' },
                  { value: 'vps1', label: 'VPS 1' },
                  { value: 'vps2', label: 'VPS 2' },
                ] as const
              ).map((opt) => {
                const active = nodeFilter === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => onNodeFilterChange(opt.value)}
                    className={cn(
                      'press min-h-[30px] rounded-md px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      active
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {timeline.length === 0 ? (
          <EmptyState
            title="Belum ada riwayat grafik untuk rentang ini"
            description="Sampel direkam otomatis tiap 5 menit dan akan membentuk grafik begitu data terkumpul."
          />
        ) : (
          <>
            {/* Readout titik aktif */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-secondary/25 px-3 py-2 text-xs tabular">
              <span className="font-medium text-muted-foreground">
                {activeTimestamp ? formatDateTime(new Date(activeTimestamp).toISOString()) : '—'}
              </span>
              <div className="flex flex-wrap items-center gap-4">
                {seriesByNode.map((s) => {
                  const pt = activeIdx !== null ? s.points[activeIdx] : null
                  const color = getNodeColor(s.node)
                  return (
                    <span key={s.node} className="inline-flex items-center gap-1.5">
                      <span className={cn('h-2 w-2 rounded-full', color.dot)} aria-hidden="true" />
                      <span className="text-muted-foreground">{s.label}:</span>
                      <span className="font-semibold text-foreground">
                        {pt ? formatMetricPoint(pt, metric) : '—'}
                      </span>
                    </span>
                  )
                })}
              </div>
            </div>

            {/* Canvas SVG responsif */}
            <div className="w-full overflow-hidden">
              <svg
                role="img"
                tabIndex={0}
                aria-label={`Grafik ${metricLabel} ${rangeTitle}`}
                viewBox={`0 0 ${width} ${height}`}
                className="h-[210px] w-full select-none outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-[240px]"
                onPointerMove={handlePointerMove}
                onPointerLeave={() => setHoverIdx(null)}
                onKeyDown={handleKeyDown}
              >
                {/* Grid Y: 0, 25, 50, 75, 100 */}
                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = yFor(tick)
                  return (
                    <g key={tick}>
                      <line
                        x1={padLeft}
                        x2={width - padRight}
                        y1={y}
                        y2={y}
                        stroke="currentColor"
                        className="text-border"
                        strokeOpacity={tick === 0 ? 0.9 : 0.45}
                        strokeDasharray={tick === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={padLeft - 8}
                        y={y + 3.5}
                        textAnchor="end"
                        className="fill-muted-foreground text-[10px] tabular"
                      >
                        {tick}%
                      </text>
                    </g>
                  )
                })}

                {/* Garis ambang peringatan 80% */}
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={yFor(80)}
                  y2={yFor(80)}
                  stroke="#f59e0b"
                  strokeOpacity={0.35}
                  strokeDasharray="4 4"
                />

                {/* Area & Garis per VPS */}
                {seriesByNode.map((s) => {
                  const color = getNodeColor(s.node)
                  const segments: { x: number; y: number }[][] = []
                  let current: { x: number; y: number }[] = []

                  s.points.forEach((pt, idx) => {
                    if (!pt) {
                      if (current.length > 0) {
                        segments.push(current)
                        current = []
                      }
                      return
                    }
                    current.push({ x: xFor(idx), y: yFor(extractMetricValue(pt, metric)) })
                  })
                  if (current.length > 0) segments.push(current)

                  return (
                    <g key={s.node}>
                      {segments.map((seg, segIdx) => {
                        const first = seg[0]
                        const last = seg[seg.length - 1]
                        if (!first || !last) return null
                        if (seg.length === 1) {
                          return (
                            <circle
                              key={segIdx}
                              cx={first.x}
                              cy={first.y}
                              r={3.5}
                              fill={color.stroke}
                            />
                          )
                        }
                        const lineD = seg
                          .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                          .join(' ')
                        const baseY = yFor(0).toFixed(1)
                        const areaD = `${lineD} L${last.x.toFixed(1)},${baseY} L${first.x.toFixed(1)},${baseY} Z`
                        return (
                          <g key={segIdx}>
                            <path d={areaD} fill={color.fill} />
                            <path
                              d={lineD}
                              fill="none"
                              stroke={color.stroke}
                              strokeWidth={2}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </g>
                        )
                      })}
                    </g>
                  )
                })}

                {/* Crosshair & titik sorot */}
                {activeIdx !== null && (
                  <g>
                    <line
                      x1={xFor(activeIdx)}
                      x2={xFor(activeIdx)}
                      y1={padTop}
                      y2={padTop + plotH}
                      stroke="currentColor"
                      className="text-foreground/40"
                      strokeDasharray="2 2"
                    />
                    {seriesByNode.map((s) => {
                      const pt = s.points[activeIdx]
                      if (!pt) return null
                      const color = getNodeColor(s.node)
                      return (
                        <circle
                          key={s.node}
                          cx={xFor(activeIdx)}
                          cy={yFor(extractMetricValue(pt, metric))}
                          r={4}
                          fill={color.stroke}
                          stroke="var(--background, #ffffff)"
                          strokeWidth={1.75}
                        />
                      )
                    })}
                  </g>
                )}

                {/* Label sumbu X */}
                {xTicks.map((t) => (
                  <text
                    key={t.i}
                    x={xFor(t.i)}
                    y={height - 6}
                    textAnchor={
                      t.i === 0
                        ? 'start'
                        : t.i === timeline.length - 1
                          ? 'end'
                          : 'middle'
                    }
                    className="fill-muted-foreground text-[10px] tabular"
                  >
                    {formatChartAxisTime(t.ts, range)}
                  </text>
                ))}
              </svg>
            </div>

            {/* Legenda & ringkasan periode */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3 text-xs text-muted-foreground tabular">
              <div className="flex flex-wrap items-center gap-4">
                {visibleNodes.map((n) => {
                  const color = getNodeColor(n.node)
                  const avg =
                    metric === 'cpu'
                      ? n.summary.avg_cpu
                      : metric === 'ram'
                        ? n.summary.avg_ram
                        : n.summary.avg_disk
                  const peak =
                    metric === 'cpu'
                      ? n.summary.peak_cpu
                      : metric === 'ram'
                        ? n.summary.peak_ram
                        : n.summary.peak_disk
                  return (
                    <span key={n.node} className="inline-flex items-center gap-1.5">
                      <span className={cn('h-2 w-2 rounded-full', color.dot)} aria-hidden="true" />
                      <span className="font-medium text-foreground">{n.label}</span>
                      <span>
                        Rata {avg.toFixed(1)}% · Puncak {peak.toFixed(1)}% ({n.summary.samples} sampel)
                      </span>
                    </span>
                  )
                })}
              </div>
              <span>Garis putus kuning = ambang 80%</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function extractMetricValue(pt: ServerMetricPoint, kind: MetricKind): number {
  if (kind === 'cpu') return pt.cpu_percent
  if (kind === 'ram') return pt.ram_percent
  return pt.disk_percent
}

function formatMetricPoint(pt: ServerMetricPoint, kind: MetricKind): string {
  if (kind === 'cpu') return `${pt.cpu_percent.toFixed(1)}% (load ${pt.load_1.toFixed(2)})`
  if (kind === 'ram') return `${pt.ram_percent.toFixed(1)}% (${pt.ram_used_mb} MB)`
  return `${pt.disk_percent.toFixed(1)}% (${pt.disk_used_gb.toFixed(1)} GB)`
}

function formatChartAxisTime(ts: number, range: ServerMetricRange): string {
  const d = new Date(ts)
  if (range === '1d') {
    return d.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  }
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })
}

function formatUptime(sec: number): string {
  if (!sec || sec <= 0) return '—'
  const days = Math.floor(sec / 86400)
  const hours = Math.floor((sec % 86400) / 3600)
  const mins = Math.floor((sec % 3600) / 60)
  if (days > 0) return `${days}h ${hours}j`
  if (hours > 0) return `${hours}j ${mins}m`
  return `${mins}m`
}
