import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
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

type TimedPoint = {
  ts: number
  pt: ServerMetricPoint
}

function getRangeTimings(range: ServerMetricRange): {
  gapThresholdMs: number
  snapWindowMs: number
  anchorBucketMs: number
} {
  if (range === '7d') {
    return {
      gapThresholdMs: 3 * 60 * 60 * 1000,
      snapWindowMs: 90 * 60 * 1000,
      anchorBucketMs: 30 * 60 * 1000,
    }
  }
  if (range === '30d') {
    return {
      gapThresholdMs: 12 * 60 * 60 * 1000,
      snapWindowMs: 6 * 60 * 60 * 1000,
      anchorBucketMs: 2 * 60 * 60 * 1000,
    }
  }
  return {
    gapThresholdMs: 30 * 60 * 1000,
    snapWindowMs: 15 * 60 * 1000,
    anchorBucketMs: 2.5 * 60 * 1000,
  }
}

function findNearestPoint(
  points: TimedPoint[],
  targetTs: number,
  maxDistanceMs: number,
): TimedPoint | null {
  if (points.length === 0) return null
  let lo = 0
  let hi = points.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid]!.ts < targetTs) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  let best = points[lo]!
  let bestDist = Math.abs(best.ts - targetTs)
  if (lo > 0) {
    const prev = points[lo - 1]!
    const prevDist = Math.abs(prev.ts - targetTs)
    if (prevDist < bestDist) {
      best = prev
      bestDist = prevDist
    }
  }
  return bestDist <= maxDistanceMs ? best : null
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
  const svgId = useId()
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [chartWidth, setChartWidth] = useState(760)
  const [hoverTs, setHoverTs] = useState<number | null>(null)
  const [isPointerActive, setIsPointerActive] = useState(false)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const updateWidth = () => {
      const next = Math.round(el.getBoundingClientRect().width)
      if (next >= 240) setChartWidth(next)
    }
    updateWidth()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w && w >= 240) setChartWidth(Math.round(w))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const visibleNodes = useMemo(
    () =>
      nodes.filter(
        (n) => (nodeFilter === 'all' || n.node === nodeFilter) && n.series.length > 0,
      ),
    [nodes, nodeFilter],
  )

  const { gapThresholdMs, snapWindowMs, anchorBucketMs } = useMemo(
    () => getRangeTimings(range),
    [range],
  )

  // Setiap node mempertahankan seri waktunya sendiri agar perbedaan detik antar server
  // tidak memutus garis menjadi titik-titik terisolasi.
  const { seriesByNode, minTs, maxTs, anchors } = useMemo(() => {
    let min = Infinity
    let max = -Infinity
    const allTimestamps: number[] = []

    const mapped = visibleNodes.map((n) => {
      const byTs = new Map<number, ServerMetricPoint>()
      for (const pt of n.series) {
        const ts = new Date(pt.timestamp).getTime()
        if (Number.isNaN(ts)) continue
        byTs.set(ts, pt)
      }
      const points: TimedPoint[] = [...byTs.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([ts, pt]) => {
          if (ts < min) min = ts
          if (ts > max) max = ts
          allTimestamps.push(ts)
          return { ts, pt }
        })
      return {
        node: n.node,
        label: n.label,
        points,
      }
    })

    // Bangun titik jangkar scrub (untuk navigasi keyboard) dengan menggabungkan
    // timestamp berdekatan dalam satu bucket interval.
    allTimestamps.sort((a, b) => a - b)
    const mergedAnchors: number[] = []
    for (const ts of allTimestamps) {
      const last = mergedAnchors[mergedAnchors.length - 1]
      if (last === undefined || ts - last >= anchorBucketMs) {
        mergedAnchors.push(ts)
      }
    }

    return {
      seriesByNode: mapped,
      minTs: Number.isFinite(min) ? min : 0,
      maxTs: Number.isFinite(max) ? max : 0,
      anchors: mergedAnchors,
    }
  }, [visibleNodes, anchorBucketMs])

  const hasData = anchors.length > 0
  const activeTs = useMemo(() => {
    if (!hasData) return null
    if (hoverTs !== null && hoverTs >= minTs && hoverTs <= maxTs) return hoverTs
    return maxTs
  }, [hasData, hoverTs, minTs, maxTs])

  const activeSamples = useMemo(() => {
    if (activeTs === null) return []
    return seriesByNode.map((s) => ({
      node: s.node,
      label: s.label,
      sample: findNearestPoint(s.points, activeTs, snapWindowMs),
    }))
  }, [seriesByNode, activeTs, snapWindowMs])

  // Koordinat 1:1 terhadap piksel kontainer agar nol distorsi & hover 100% akurat.
  const height = 248
  const padLeft = 42
  const padRight = 40
  const padTop = 16
  const padBottom = 28
  const plotW = Math.max(120, chartWidth - padLeft - padRight)
  const plotH = height - padTop - padBottom
  const timeSpan = maxTs - minTs

  const xForTime = (ts: number) => {
    if (timeSpan <= 0) return padLeft + plotW / 2
    const ratio = (ts - minTs) / timeSpan
    return padLeft + Math.max(0, Math.min(1, ratio)) * plotW
  }
  const yFor = (val: number) => {
    const clamped = Math.max(0, Math.min(100, val))
    return padTop + plotH - (clamped / 100) * plotH
  }

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!hasData) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const relX = ((e.clientX - rect.left) / rect.width) * chartWidth
    const clampedX = Math.max(padLeft, Math.min(padLeft + plotW, relX))
    const ratio = (clampedX - padLeft) / plotW
    const targetTs = timeSpan > 0 ? minTs + ratio * timeSpan : maxTs

    // Snap halus ke jangkar terdekat agar angka readout stabil dan tepat di titik sampel.
    let bestTs = targetTs
    if (anchors.length > 0) {
      let lo = 0
      let hi = anchors.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (anchors[mid]! < targetTs) lo = mid + 1
        else hi = mid
      }
      bestTs = anchors[lo]!
      if (lo > 0 && Math.abs(anchors[lo - 1]! - targetTs) < Math.abs(bestTs - targetTs)) {
        bestTs = anchors[lo - 1]!
      }
    }
    setIsPointerActive(true)
    setHoverTs(bestTs)
  }

  const handlePointerLeave = () => {
    setIsPointerActive(false)
    setHoverTs(null)
  }

  const handleKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (anchors.length === 0) return
    const curTs = activeTs ?? anchors[anchors.length - 1]!
    let curIdx = anchors.length - 1
    let minDiff = Infinity
    for (let i = 0; i < anchors.length; i++) {
      const diff = Math.abs(anchors[i]! - curTs)
      if (diff < minDiff) {
        minDiff = diff
        curIdx = i
      }
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setHoverTs(anchors[Math.max(0, curIdx - 1)]!)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setHoverTs(anchors[Math.min(anchors.length - 1, curIdx + 1)]!)
    } else if (e.key === 'Home') {
      e.preventDefault()
      setHoverTs(anchors[0]!)
    } else if (e.key === 'End') {
      e.preventDefault()
      setHoverTs(anchors[anchors.length - 1]!)
    } else if (e.key === 'Escape') {
      setIsPointerActive(false)
      setHoverTs(null)
    }
  }

  // Label sumbu X merata sepanjang skala waktu aktual (responsif terhadap lebar layar).
  const xTicks = useMemo(() => {
    if (!hasData) return []
    if (timeSpan <= 0) return [{ ts: minTs, x: padLeft + plotW / 2, align: 'middle' as const }]
    const count = chartWidth < 460 ? 4 : chartWidth < 720 ? 5 : 6
    const out: { ts: number; x: number; align: 'start' | 'middle' | 'end' }[] = []
    for (let k = 0; k < count; k++) {
      const ratio = k / (count - 1)
      const ts = minTs + ratio * timeSpan
      const align = k === 0 ? 'start' : k === count - 1 ? 'end' : 'middle'
      out.push({ ts, x: padLeft + ratio * plotW, align })
    }
    return out
  }, [hasData, timeSpan, minTs, chartWidth, padLeft, plotW])

  const rangeTitle = RANGE_OPTIONS.find((r) => r.value === range)?.label ?? '1 Hari Terakhir'
  const metricLabel = METRIC_OPTIONS.find((m) => m.value === metric)?.label ?? 'RAM'
  const crosshairX = activeTs !== null ? xForTime(activeTs) : null
  const tooltipOnLeft = crosshairX !== null && crosshairX > padLeft + plotW * 0.62

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <CardTitle className="text-sm font-semibold text-foreground">
              Grafik Pemakaian {metricLabel} — {rangeTitle}
            </CardTitle>
            <CardDescription className="text-xs">
              {bucketLabel} · Geser kursor atau tekan panah kiri/kanan pada grafik untuk memeriksa tiap titik waktu.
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
                      'min-h-[30px] rounded-md px-2.5 text-xs font-medium transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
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
                      'min-h-[30px] rounded-md px-2.5 text-xs font-medium transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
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
        {!hasData ? (
          <EmptyState
            title="Belum ada riwayat grafik untuk rentang ini"
            description="Sampel direkam otomatis tiap 5 menit dan akan membentuk grafik begitu data terkumpul."
          />
        ) : (
          <>
            {/* Strip readout titik aktif / terbaru */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-xs tabular-nums">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'inline-block h-1.5 w-1.5 rounded-full',
                    hoverTs !== null ? 'bg-foreground' : 'bg-emerald-500',
                  )}
                  aria-hidden="true"
                />
                <span className="font-medium text-foreground">
                  {activeTs !== null ? formatDateTime(new Date(activeTs).toISOString()) : '—'}
                </span>
                {hoverTs === null && (
                  <span className="text-[11px] text-muted-foreground">(Terbaru)</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-4">
                {activeSamples.map(({ node, label, sample }) => {
                  const color = getNodeColor(node)
                  const val = sample ? extractMetricValue(sample.pt, metric) : null
                  const high = val !== null && val >= 80
                  return (
                    <span key={node} className="inline-flex items-center gap-1.5">
                      <span className={cn('h-2 w-2 rounded-full', color.dot)} aria-hidden="true" />
                      <span className="text-muted-foreground">{label}:</span>
                      <span
                        className={cn(
                          'font-semibold',
                          high ? 'text-amber-500 dark:text-amber-400' : 'text-foreground',
                        )}
                      >
                        {sample ? formatMetricPoint(sample.pt, metric) : '—'}
                      </span>
                    </span>
                  )
                })}
              </div>
            </div>

            {/* Canvas SVG 1:1 piksel responsif + floating tooltip */}
            <div ref={wrapRef} className="relative w-full">
              <svg
                role="img"
                tabIndex={0}
                aria-labelledby={`${svgId}-title ${svgId}-desc`}
                width={chartWidth}
                height={height}
                viewBox={`0 0 ${chartWidth} ${height}`}
                className="block h-[248px] w-full cursor-crosshair select-none touch-none outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onPointerMove={handlePointerMove}
                onPointerLeave={handlePointerLeave}
                onKeyDown={handleKeyDown}
              >
                <title id={`${svgId}-title`}>
                  Grafik Pemakaian {metricLabel} {rangeTitle}
                </title>
                <desc id={`${svgId}-desc`}>
                  Riwayat persentase pemakaian {metricLabel} VPS 1 dan VPS 2 dengan garis ambang peringatan 80 persen.
                </desc>

                <defs>
                  {seriesByNode.map((s) => {
                    const color = getNodeColor(s.node)
                    return (
                      <linearGradient
                        key={s.node}
                        id={`${svgId}-grad-${s.node}`}
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop offset="0%" stopColor={color.stroke} stopOpacity={0.2} />
                        <stop offset="85%" stopColor={color.stroke} stopOpacity={0.03} />
                        <stop offset="100%" stopColor={color.stroke} stopOpacity={0} />
                      </linearGradient>
                    )
                  })}
                </defs>

                {/* Grid Y: 0, 25, 50, 75, 100 */}
                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = yFor(tick)
                  return (
                    <g key={tick}>
                      <line
                        x1={padLeft}
                        x2={padLeft + plotW}
                        y1={y}
                        y2={y}
                        stroke="currentColor"
                        className="text-border"
                        strokeOpacity={tick === 0 ? 0.85 : 0.4}
                        strokeDasharray={tick === 0 ? undefined : '2 4'}
                      />
                      <text
                        x={padLeft - 8}
                        y={y + 3.5}
                        textAnchor="end"
                        className="fill-muted-foreground text-[11px] tabular-nums"
                      >
                        {tick}%
                      </text>
                    </g>
                  )
                })}

                {/* Garis ambang peringatan 80% + label langsung di tepi kanan */}
                <g>
                  <line
                    x1={padLeft}
                    x2={padLeft + plotW}
                    y1={yFor(80)}
                    y2={yFor(80)}
                    stroke="#f59e0b"
                    strokeOpacity={0.55}
                    strokeWidth={1}
                    strokeDasharray="4 4"
                  />
                  <rect
                    x={padLeft + plotW + 5}
                    y={yFor(80) - 8}
                    width={30}
                    height={16}
                    rx={4}
                    fill="#f59e0b"
                    fillOpacity={0.14}
                  />
                  <text
                    x={padLeft + plotW + 20}
                    y={yFor(80) + 3.5}
                    textAnchor="middle"
                    className="fill-amber-500 text-[10px] font-semibold tabular-nums"
                  >
                    80%
                  </text>
                </g>

                {/* Area gradient & garis kontinu per VPS */}
                {seriesByNode.map((s) => {
                  const color = getNodeColor(s.node)
                  const segments: { x: number; y: number }[][] = []
                  let current: { x: number; y: number }[] = []
                  let prevTs: number | null = null

                  for (const item of s.points) {
                    if (prevTs !== null && item.ts - prevTs > gapThresholdMs && current.length > 0) {
                      segments.push(current)
                      current = []
                    }
                    current.push({
                      x: xForTime(item.ts),
                      y: yFor(extractMetricValue(item.pt, metric)),
                    })
                    prevTs = item.ts
                  }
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
                              r={3}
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
                            <path d={areaD} fill={`url(#${svgId}-grad-${s.node})`} />
                            <path
                              d={lineD}
                              fill="none"
                              stroke={color.stroke}
                              strokeWidth={1.75}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </g>
                        )
                      })}
                    </g>
                  )
                })}

                {/* Crosshair instan (0ms delay) & titik sorot masing-masing seri */}
                {crosshairX !== null && (
                  <g pointerEvents="none">
                    <line
                      x1={crosshairX}
                      x2={crosshairX}
                      y1={padTop}
                      y2={padTop + plotH}
                      stroke="currentColor"
                      className="text-foreground"
                      strokeOpacity={isPointerActive ? 0.45 : 0.2}
                      strokeWidth={1}
                      strokeDasharray={isPointerActive ? '3 3' : '2 3'}
                    />
                    {activeSamples.map(({ node, sample }) => {
                      if (!sample) return null
                      const color = getNodeColor(node)
                      const cx = xForTime(sample.ts)
                      const cy = yFor(extractMetricValue(sample.pt, metric))
                      return (
                        <g key={node}>
                          <circle cx={cx} cy={cy} r={7.5} fill={color.stroke} fillOpacity={0.18} />
                          <circle
                            cx={cx}
                            cy={cy}
                            r={3.75}
                            fill={color.stroke}
                            stroke="var(--card, #09090b)"
                            strokeWidth={2}
                          />
                        </g>
                      )
                    })}
                  </g>
                )}

                {/* Label sumbu X */}
                {xTicks.map((t, idx) => (
                  <text
                    key={idx}
                    x={t.x}
                    y={height - 6}
                    textAnchor={t.align}
                    className="fill-muted-foreground text-[11px] tabular-nums"
                  >
                    {formatChartAxisTime(t.ts, range)}
                  </text>
                ))}
              </svg>

              {/* Floating tooltip pintar di samping crosshair saat di-hover */}
              {isPointerActive && crosshairX !== null && activeTs !== null && (
                <div
                  aria-hidden="true"
                  style={{
                    left: tooltipOnLeft
                      ? `${Math.max(padLeft + 4, crosshairX - 208)}px`
                      : `${Math.min(chartWidth - 204, crosshairX + 12)}px`,
                    top: `${padTop + 4}px`,
                  }}
                  className="pointer-events-none absolute z-10 w-[196px] rounded-lg border border-border bg-card/95 px-2.5 py-2 text-[11px] shadow-md backdrop-blur-xs tabular-nums"
                >
                  <p className="mb-1.5 border-b border-border/70 pb-1 font-medium text-muted-foreground">
                    {formatDateTime(new Date(activeTs).toISOString())}
                  </p>
                  <div className="space-y-1">
                    {activeSamples.map(({ node, label, sample }) => {
                      const color = getNodeColor(node)
                      const val = sample ? extractMetricValue(sample.pt, metric) : null
                      const high = val !== null && val >= 80
                      return (
                        <div key={node} className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                            <span
                              className={cn('h-2 w-2 shrink-0 rounded-full', color.dot)}
                            />
                            {label}
                          </span>
                          <span
                            className={cn(
                              'font-semibold',
                              high ? 'text-amber-500 dark:text-amber-400' : 'text-foreground',
                            )}
                          >
                            {sample ? formatMetricPoint(sample.pt, metric) : '—'}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Legenda & ringkasan periode */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3 text-xs text-muted-foreground tabular-nums">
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
                        Rata {avg.toFixed(1)}% · Puncak{' '}
                        <span
                          className={cn(
                            peak >= 80 && 'font-medium text-amber-500 dark:text-amber-400',
                          )}
                        >
                          {peak.toFixed(1)}%
                        </span>{' '}
                        ({n.summary.samples} sampel)
                      </span>
                    </span>
                  )
                })}
              </div>
              <span>Ambang peringatan 80%</span>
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
