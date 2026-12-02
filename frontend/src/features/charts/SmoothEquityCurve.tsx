import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Maximize2 } from 'lucide-react'
import { ChartFullscreenModal } from '@/features/charts/ChartFullscreenModal'
import {
  EASE_OUT,
  buildSmoothCurvePath,
} from '@/features/dashboard/lib/dashboard-metrics'
import { cn } from '@/lib/utils'

const DEFAULT_SVG_W = 560
const FULLSCREEN_SVG_W = 960
const FULLSCREEN_SVG_H = 380
const PAD = { top: 18, right: 16, bottom: 24, left: 54 }

export type SmoothCurvePoint = {
  key: string
  value: number
}

export type SmoothEquityCurveProps = {
  /** Daftar titik kurva (diurutkan kronologis). */
  points: SmoothCurvePoint[]
  /** Nilai patokan horizontal (0 untuk dashboard, modal awal untuk backtest). */
  baseline: number
  /** Kunci animasi unik saat periode/metrik berubah. */
  animationKey: string
  /** Label aksesibilitas SVG. */
  ariaLabel: string
  /** Formatter sumbu Y (atas, bawah, dan baseline). */
  formatAxis: (value: number) => string
  /** Formatter khusus label garis baseline (default pakai formatAxis(baseline)). */
  baselineLabel?: string
  /** Judul untuk mode layar penuh. */
  fullscreenTitle?: ReactNode
  /** Kontrol toolbar di header layar penuh. */
  fullscreenToolbar?: ReactNode
  /** Footer opsional di modal layar penuh. */
  fullscreenFooter?: ReactNode
  /** Label aria untuk dialog layar penuh. */
  fullscreenAriaLabel?: string
  /** Sembunyikan dot interaktif pada titik indeks 0 (mis. titik baseline 0 sintetis). */
  skipFirstDot?: boolean
  /** Render isi bar detail saat titik aktif di-hover/tap. */
  renderHoverDetail: (index: number) => ReactNode
  /** Render isi bar detail saat idle (tidak ada titik aktif). */
  renderIdleDetail: () => ReactNode
  /** Tampilkan tombol expand layar penuh di pojok kanan atas plot. */
  showExpandButton?: boolean
  /** Kontrol state fullscreen eksternal (opsional). */
  fullscreenOpen?: boolean
  onFullscreenChange?: (open: boolean) => void
}

/**
 * SmoothEquityCurve menyatukan tampilan grafik kurva ekuitas Dashboard & Backtest:
 * garis cubic spline halus, gradasi hijau di atas baseline / merah di bawah baseline,
 * titik hover interaktif, bar detail tanpa layout shift, dan mode layar penuh.
 */
export function SmoothEquityCurve({
  points,
  baseline,
  animationKey,
  ariaLabel,
  formatAxis,
  baselineLabel,
  fullscreenTitle = 'Kurva Ekuitas',
  fullscreenToolbar,
  fullscreenFooter,
  fullscreenAriaLabel,
  skipFirstDot = false,
  renderHoverDetail,
  renderIdleDetail,
  showExpandButton = false,
  fullscreenOpen,
  onFullscreenChange,
}: SmoothEquityCurveProps) {
  const areaGradId = useId()
  const strokeGradId = useId()
  const reduceMotion = useReducedMotion()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [measuredW, setMeasuredW] = useState(DEFAULT_SVG_W)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [internalFullscreen, setInternalFullscreen] = useState(false)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const next = Math.round(el.clientWidth)
      if (next >= 280) setMeasuredW(next)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const isFullscreen = fullscreenOpen ?? internalFullscreen
  const setFullscreen = (next: boolean) => {
    if (onFullscreenChange) {
      onFullscreenChange(next)
    } else {
      setInternalFullscreen(next)
    }
  }

  const inlineH = measuredW >= 720 ? 220 : 190

  const computeSeries = (svgW: number, svgH: number) => {
    const plotW = svgW - PAD.left - PAD.right
    const plotH = svgH - PAD.top - PAD.bottom

    const rawValues = points.map((pt) => pt.value)
    const minVal = Math.min(...rawValues, baseline)
    const maxVal = Math.max(...rawValues, baseline)
    const span = maxVal - minVal || 1
    const padSpan = span * 0.14
    const lo = minVal - padSpan
    const hi = maxVal + padSpan
    const range = hi - lo || 1

    const toX = (i: number) =>
      rawValues.length <= 1 ? PAD.left + plotW : PAD.left + (i / (rawValues.length - 1)) * plotW
    const toY = (v: number) => PAD.top + ((hi - v) / range) * plotH

    const coords = rawValues.map((v, i) => ({ x: toX(i), y: toY(v), value: v }))
    const linePath = buildSmoothCurvePath(coords)

    const baseY = toY(baseline)
    const basePct = Math.max(0, Math.min(100, ((baseY - PAD.top) / plotH) * 100))
    const first = coords[0]
    const last = coords[coords.length - 1]
    const areaPath =
      first && last
        ? `${linePath} L ${last.x.toFixed(1)} ${baseY.toFixed(1)} L ${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`
        : ''

    return { coords, linePath, areaPath, baseY, basePct, hi, lo, minVal, maxVal }
  }

  const inlineSeries = useMemo(
    () => computeSeries(measuredW, inlineH),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, baseline, measuredW, inlineH],
  )
  const fullscreenSeries = useMemo(
    () => (isFullscreen ? computeSeries(FULLSCREEN_SVG_W, FULLSCREEN_SVG_H) : inlineSeries),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, baseline, isFullscreen, inlineSeries],
  )

  const pointColor = (v: number) =>
    v > baseline ? '#10b981' : v < baseline ? '#f43f5e' : '#71717a'

  // Saat titik terlalu banyak (mis. backtest > 45 trade), kurangi kepadatan dot
  // visual agar grafik tetap rapi, namun seluruh titik tetap bisa di-hover lewat
  // zona interaktif.
  const showAllDots = points.length <= 45

  const renderCurve = (isExpanded: boolean) => {
    const svgW = isExpanded ? FULLSCREEN_SVG_W : measuredW
    const svgH = isExpanded ? FULLSCREEN_SVG_H : inlineH
    const series = isExpanded ? fullscreenSeries : inlineSeries
    const basePct = series.basePct
    const strokeSoftUp = series.minVal >= baseline ? basePct : Math.max(0, basePct - 3.5)
    const strokeSoftDown = series.maxVal <= baseline ? basePct : Math.min(100, basePct + 3.5)
    const areaSoftUp = Math.max(0, basePct - 2)
    const areaSoftDown = Math.min(100, basePct + 2)
    const activeCoord = hoverIdx !== null ? series.coords[hoverIdx] ?? null : null
    const strokeId = isExpanded ? `${strokeGradId}-fs` : strokeGradId
    const areaId = isExpanded ? `${areaGradId}-fs` : areaGradId

    return (
      <div
        ref={isExpanded ? undefined : containerRef}
        className={cn(
          'relative flex w-full min-w-0 flex-1 flex-col',
          isExpanded && 'min-h-0 justify-between p-4 sm:p-6',
        )}
      >
        {showExpandButton && !isExpanded && (
          <div className="mb-1 flex justify-end">
            <button
              type="button"
              onClick={() => setFullscreen(true)}
              aria-label="Perbesar kurva ekuitas ke layar penuh"
              title="Layar penuh"
              className="press inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-secondary/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          style={isExpanded ? undefined : { height: svgH }}
          className={cn(
            'block w-full select-none overflow-visible',
            isExpanded ? 'min-h-0 flex-1 touch-none' : 'touch-pan-y',
          )}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={ariaLabel}
          onPointerLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient
              id={strokeId}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={PAD.top}
              x2="0"
              y2={svgH - PAD.bottom}
            >
              <stop offset="0%" stopColor="#10b981" />
              <stop offset={`${strokeSoftUp.toFixed(2)}%`} stopColor="#10b981" />
              <stop offset={`${strokeSoftDown.toFixed(2)}%`} stopColor="#f43f5e" />
              <stop offset="100%" stopColor="#f43f5e" />
            </linearGradient>

            <linearGradient
              id={areaId}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={PAD.top}
              x2="0"
              y2={svgH - PAD.bottom}
            >
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.26" />
              <stop offset={`${areaSoftUp.toFixed(2)}%`} stopColor="#10b981" stopOpacity="0.05" />
              <stop offset={`${basePct.toFixed(2)}%`} stopColor="#10b981" stopOpacity="0.01" />
              <stop offset={`${basePct.toFixed(2)}%`} stopColor="#f43f5e" stopOpacity="0.01" />
              <stop offset={`${areaSoftDown.toFixed(2)}%`} stopColor="#f43f5e" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.26" />
            </linearGradient>
          </defs>

          {/* Garis baseline */}
          <line
            x1={PAD.left}
            y1={series.baseY}
            x2={svgW - PAD.right}
            y2={series.baseY}
            className="stroke-border"
            strokeDasharray="4 4"
            strokeWidth="1"
          />
          <text
            x={PAD.left - 8}
            y={series.baseY + 3}
            textAnchor="end"
            className="fill-muted-foreground font-mono text-[10px]"
          >
            {baselineLabel ?? formatAxis(baseline)}
          </text>
          <text
            x={PAD.left - 8}
            y={PAD.top + 6}
            textAnchor="end"
            className="fill-muted-foreground font-mono text-[10px]"
          >
            {formatAxis(series.hi)}
          </text>
          <text
            x={PAD.left - 8}
            y={svgH - PAD.bottom}
            textAnchor="end"
            className="fill-muted-foreground font-mono text-[10px]"
          >
            {formatAxis(series.lo)}
          </text>

          {/* Area fill */}
          {series.areaPath && (
            <motion.path
              key={`area-${isExpanded ? 'fs' : 'in'}-${animationKey}`}
              d={series.areaPath}
              fill={`url(#${areaId})`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: reduceMotion ? 0.12 : 0.35, ease: EASE_OUT }}
            />
          )}

          {/* Garis kurva utama beranimasi */}
          {series.linePath && (
            <motion.path
              key={`line-${isExpanded ? 'fs' : 'in'}-${animationKey}`}
              d={series.linePath}
              fill="none"
              stroke={`url(#${strokeId})`}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={reduceMotion ? { opacity: 0 } : { pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{
                duration: reduceMotion ? 0.15 : 0.55,
                ease: EASE_OUT,
              }}
            />
          )}

          {/* Crosshair vertikal saat hover */}
          {activeCoord && (
            <line
              x1={activeCoord.x}
              y1={PAD.top}
              x2={activeCoord.x}
              y2={svgH - PAD.bottom}
              className="stroke-foreground/30"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          )}

          {/* Titik-titik interaktif */}
          {series.coords.map((c, idx) => {
            if (skipFirstDot && idx === 0) return null
            const pt = points[idx]
            if (!pt) return null
            const isLast = idx === series.coords.length - 1
            const isHovered = hoverIdx === idx
            const dotVisible = showAllDots || isLast || isHovered
            const dotFill = pointColor(c.value)
            return (
              <g key={pt.key}>
                {dotVisible && (
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={isHovered ? 5 : isLast ? 3.8 : 2.5}
                    fill={dotFill}
                    className="stroke-background"
                    strokeWidth={isHovered || isLast ? 2 : 1}
                  />
                )}
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={showAllDots ? 14 : 10}
                  fill="transparent"
                  className="cursor-pointer"
                  onPointerEnter={() => setHoverIdx(idx)}
                  onClick={() => setHoverIdx((prev) => (prev === idx ? null : idx))}
                />
              </g>
            )
          })}
        </svg>

        {/* Detail Hover Bar (tanpa layout shift) */}
        <div className="mt-1 flex min-h-[24px] shrink-0 items-center justify-between border-t border-border/60 pt-2 text-[11.5px]">
          <AnimatePresence mode="wait">
            {hoverIdx !== null && points[hoverIdx] ? (
              <motion.div
                key={points[hoverIdx]!.key}
                initial={{ opacity: 0, y: 2 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14, ease: EASE_OUT }}
                className="flex w-full flex-wrap items-center justify-between gap-2"
              >
                {renderHoverDetail(hoverIdx)}
              </motion.div>
            ) : (
              <motion.div
                key="idle"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                className="flex w-full flex-wrap items-center justify-between gap-2 text-muted-foreground"
              >
                {renderIdleDetail()}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    )
  }

  return (
    <>
      {renderCurve(false)}
      <ChartFullscreenModal
        open={isFullscreen}
        onClose={() => setFullscreen(false)}
        title={fullscreenTitle}
        toolbar={fullscreenToolbar}
        footer={fullscreenFooter}
        ariaLabel={fullscreenAriaLabel}
      >
        {renderCurve(true)}
      </ChartFullscreenModal>
    </>
  )
}
