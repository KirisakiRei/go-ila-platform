import { formatPrice } from '@/lib/format'
import type { Signal, SignalHtfSweep } from '@/types/api'
import type { ChartMarkerSpec, PriceLineSpec } from '../PriceChart'
import { arahBearish } from './direction'
import type { ChartTheme } from './theme'
import type { ZoneSpec } from './zonePrimitive'

export type ChartOverlayBundle = {
  priceLines: PriceLineSpec[]
  markers: ChartMarkerSpec[]
  zones: ZoneSpec[]
}

const EMPTY_OVERLAYS: ChartOverlayBundle = { priceLines: [], markers: [], zones: [] }

function resolveSweepLevel(sweep: SignalHtfSweep): number {
  const bearish = arahBearish(sweep.direction)
  const swept = sweep.swept_candle
  const fromCandle = bearish ? (swept?.high ?? 0) : (swept?.low ?? 0)
  if (Number.isFinite(fromCandle) && fromCandle > 0) return fromCandle
  const fallback = (sweep as SignalHtfSweep & { sweep_level?: number }).sweep_level ?? 0
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0
}

function resolveSweepTimeSec(sweep: SignalHtfSweep): number {
  const kandidat = [sweep.sweep_time, sweep.sweep_candle?.timestamp]
  for (const nilai of kandidat) {
    if (!nilai) continue
    const ms = new Date(nilai).getTime()
    if (Number.isFinite(ms)) return Math.floor(ms / 1000)
  }
  return 0
}

/**
 * buildILA2ChartOverlays menyusun overlay chart khusus strategi ILA 2.0
 * (HTF: Sweep Likuiditas, SL Sweep, Target DOL, kotak FVG; LTF: CISD Trigger).
 * Terpisah penuh dari ILA 3.0 agar perubahan strategi tidak saling memengaruhi.
 */
export function buildILA2ChartOverlays(
  signal: Signal,
  panel: 'htf' | 'ltf',
  theme: ChartTheme,
  digits: number,
): ChartOverlayBundle {
  const priceLines: PriceLineSpec[] = []
  const markers: ChartMarkerSpec[] = []
  const zones: ZoneSpec[] = []

  if (panel === 'htf') {
    const sweep = signal.htf_sweep
    if (!sweep) return EMPTY_OVERLAYS

    if (sweep.detected || sweep.sweep_in_progress) {
      const level = resolveSweepLevel(sweep)
      if (level > 0) {
        priceLines.push({
          price: level,
          color: theme.sweep,
          title: 'Sweep Likuiditas',
          style: 'dashed',
          width: 2,
        })
      }

      const waktuSweep = resolveSweepTimeSec(sweep)
      if (waktuSweep > 0) {
        markers.push({
          time: waktuSweep,
          position: arahBearish(sweep.direction) ? 'aboveBar' : 'belowBar',
          color: theme.sweep,
          shape: 'circle',
          text: 'Sweep',
        })
      }

      if (sweep.stop_loss > 0) {
        priceLines.push({
          price: sweep.stop_loss,
          color: theme.stopLoss,
          title: `SL Sweep ${formatPrice(sweep.stop_loss, digits)}`,
          style: 'dotted',
          width: 1,
        })
      }
      if (sweep.target_dol > 0) {
        priceLines.push({
          price: sweep.target_dol,
          color: theme.takeProfit,
          title: `Target DOL ${formatPrice(sweep.target_dol, digits)}`,
          style: 'dotted',
          width: 1,
        })
      }
    }

    if (sweep.fvg && sweep.fvg.top > 0 && sweep.fvg.bottom > 0) {
      const start = sweep.fvg.candle3_time
        ? Math.floor(new Date(sweep.fvg.candle3_time).getTime() / 1000)
        : undefined
      zones.push({
        from: sweep.fvg.top,
        to: sweep.fvg.bottom,
        color: theme.fvg,
        borderColor: theme.fvgBorder,
        label: `${sweep.fvg.type || 'FVG'} ${formatPrice(sweep.fvg.bottom, digits)} - ${formatPrice(sweep.fvg.top, digits)}`,
        timeFrom: start && Number.isFinite(start) ? start : undefined,
      })
    }

    return { priceLines, markers, zones }
  }

  const cisd = signal.cisd
  if (cisd?.detected && cisd.cisd_level > 0) {
    priceLines.push({
      price: cisd.cisd_level,
      color: theme.cisd,
      title: 'CISD Trigger',
      style: 'dashed',
      width: 2,
    })

    const rawTime = cisd.break_candle?.timestamp || cisd.break_time
    if (rawTime) {
      const waktuBreak = Math.floor(new Date(rawTime).getTime() / 1000)
      if (Number.isFinite(waktuBreak)) {
        markers.push({
          time: waktuBreak,
          position: arahBearish(cisd.direction) ? 'aboveBar' : 'belowBar',
          color: theme.cisd,
          shape: 'circle',
          text: 'CISD',
        })
      }
    }
  }

  return { priceLines, markers, zones }
}

/**
 * buildILA3ChartOverlays menyusun overlay chart khusus strategi ILA 3.0
 * secara mandiri dari ILA 2.0 agar pengembangan fitur Quarterly/SSMT/Zone TP
 * pada ILA 3.0 tidak menyentuh alur ILA 2.0.
 */
export function buildILA3ChartOverlays(
  signal: Signal,
  panel: 'htf' | 'ltf',
  theme: ChartTheme,
  digits: number,
): ChartOverlayBundle {
  const priceLines: PriceLineSpec[] = []
  const markers: ChartMarkerSpec[] = []
  const zones: ZoneSpec[] = []

  if (panel === 'htf') {
    const sweep = signal.htf_sweep
    if (!sweep) return EMPTY_OVERLAYS

    if (sweep.detected || sweep.sweep_in_progress) {
      const level = resolveSweepLevel(sweep)
      if (level > 0) {
        priceLines.push({
          price: level,
          color: theme.sweep,
          title: 'Sweep Likuiditas',
          style: 'dashed',
          width: 2,
        })
      }

      const waktuSweep = resolveSweepTimeSec(sweep)
      if (waktuSweep > 0) {
        markers.push({
          time: waktuSweep,
          position: arahBearish(sweep.direction) ? 'aboveBar' : 'belowBar',
          color: theme.sweep,
          shape: 'circle',
          text: 'Sweep',
        })
      }

      if (sweep.stop_loss > 0) {
        priceLines.push({
          price: sweep.stop_loss,
          color: theme.stopLoss,
          title: `SL Sweep ${formatPrice(sweep.stop_loss, digits)}`,
          style: 'dotted',
          width: 1,
        })
      }
      if (sweep.target_dol > 0) {
        priceLines.push({
          price: sweep.target_dol,
          color: theme.takeProfit,
          title: `Target DOL ${formatPrice(sweep.target_dol, digits)}`,
          style: 'dotted',
          width: 1,
        })
      }
    }

    if (sweep.fvg && sweep.fvg.top > 0 && sweep.fvg.bottom > 0) {
      const start = sweep.fvg.candle3_time
        ? Math.floor(new Date(sweep.fvg.candle3_time).getTime() / 1000)
        : undefined
      zones.push({
        from: sweep.fvg.top,
        to: sweep.fvg.bottom,
        color: theme.fvg,
        borderColor: theme.fvgBorder,
        label: `${sweep.fvg.type || 'FVG'} ${formatPrice(sweep.fvg.bottom, digits)} - ${formatPrice(sweep.fvg.top, digits)}`,
        timeFrom: start && Number.isFinite(start) ? start : undefined,
      })
    }

    return { priceLines, markers, zones }
  }

  const cisd = signal.cisd
  if (cisd?.detected && cisd.cisd_level > 0) {
    priceLines.push({
      price: cisd.cisd_level,
      color: theme.cisd,
      title: 'CISD Trigger',
      style: 'dashed',
      width: 2,
    })

    const rawTime = cisd.break_candle?.timestamp || cisd.break_time
    if (rawTime) {
      const waktuBreak = Math.floor(new Date(rawTime).getTime() / 1000)
      if (Number.isFinite(waktuBreak)) {
        markers.push({
          time: waktuBreak,
          position: arahBearish(cisd.direction) ? 'aboveBar' : 'belowBar',
          color: theme.cisd,
          shape: 'circle',
          text: 'CISD',
        })
      }
    }
  }

  return { priceLines, markers, zones }
}

/**
 * buildSignalChartOverlays memetakan overlay chart ke builder strategi yang tepat
 * (`ila-3.0` vs `ila-2.0`) tanpa mencampur logika kedua versi.
 */
export function buildSignalChartOverlays(
  signal: Signal | undefined,
  panel: 'htf' | 'ltf',
  theme: ChartTheme,
  digits: number,
): ChartOverlayBundle {
  if (!signal) return EMPTY_OVERLAYS
  if ((signal.strategy_version || '').toLowerCase() === 'ila-3.0') {
    return buildILA3ChartOverlays(signal, panel, theme, digits)
  }
  return buildILA2ChartOverlays(signal, panel, theme, digits)
}
