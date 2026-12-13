import { useEffect, useState } from 'react'

export type ChartTimezoneId = 'ny' | 'wib' | 'utc'

export type ChartTimezoneOption = {
  id: ChartTimezoneId
  iana: string
  shortLabel: string
  title: string
}

export const CHART_TIMEZONES: ReadonlyArray<ChartTimezoneOption> = [
  {
    id: 'ny',
    iana: 'America/New_York',
    shortLabel: 'NY',
    title: 'Waktu New York (sinkron engine ILA, ikut DST EST/EDT)',
  },
  {
    id: 'wib',
    iana: 'Asia/Jakarta',
    shortLabel: 'WIB',
    title: 'Waktu Indonesia Barat (UTC+7)',
  },
  {
    id: 'utc',
    iana: 'UTC',
    shortLabel: 'UTC',
    title: 'Coordinated Universal Time (UTC+0)',
  },
]

const STORAGE_KEY = 'ila_chart_tz'
const SYNC_EVENT = 'ila:chart-tz-change'

export function getChartTimezoneOption(id: ChartTimezoneId): ChartTimezoneOption {
  return CHART_TIMEZONES.find((t) => t.id === id) ?? CHART_TIMEZONES[0]!
}

export function readSavedChartTimezone(): ChartTimezoneId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === 'ny' || raw === 'wib' || raw === 'utc') return raw
  } catch {
    // Abaikan bila storage dibatasi browser.
  }
  return 'ny'
}

export function saveChartTimezone(id: ChartTimezoneId): void {
  try {
    localStorage.setItem(STORAGE_KEY, id)
  } catch {
    // Abaikan bila storage dibatasi browser.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<ChartTimezoneId>(SYNC_EVENT, { detail: id }))
  }
}

/**
 * useChartTimezone menyinkronkan pilihan timezone antar semua chart pada halaman
 * (default: America/New_York agar selaras 100% dengan Time Cycle & CISD engine ILA).
 */
export function useChartTimezone(): [ChartTimezoneId, (next: ChartTimezoneId) => void] {
  const [tz, setTz] = useState<ChartTimezoneId>(() => readSavedChartTimezone())

  useEffect(() => {
    const onChange = (event: Event) => {
      const next = (event as CustomEvent<ChartTimezoneId>).detail
      if (next === 'ny' || next === 'wib' || next === 'utc') {
        setTz(next)
      }
    }
    window.addEventListener(SYNC_EVENT, onChange)
    return () => window.removeEventListener(SYNC_EVENT, onChange)
  }, [])

  const update = (next: ChartTimezoneId) => {
    setTz(next)
    saveChartTimezone(next)
  }

  return [tz, update]
}

function toDateFromChartTime(time: number | string | { year: number; month: number; day: number }): Date | null {
  if (typeof time === 'number') {
    if (!Number.isFinite(time)) return null
    return new Date(time * 1000)
  }
  if (typeof time === 'string') {
    const d = new Date(time)
    return Number.isNaN(d.getTime()) ? null : d
  }
  if (time && typeof time === 'object' && 'year' in time) {
    return new Date(Date.UTC(time.year, time.month - 1, time.day))
  }
  return null
}

/** Format waktu crosshair chart sesuai timezone pilihan (contoh: "11 Dec · 15:00 NY"). */
export function formatChartCrosshairTime(
  time: number | string | { year: number; month: number; day: number },
  tzId: ChartTimezoneId,
): string {
  const date = toDateFromChartTime(time)
  if (!date) return ''
  const opt = getChartTimezoneOption(tzId)
  const dayPart = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    timeZone: opt.iana,
  }).format(date)
  const timePart = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: opt.iana,
  }).format(date)
  return `${dayPart} · ${timePart} ${opt.shortLabel}`
}

/**
 * Format label sumbu X lightweight-charts sesuai TickMarkType:
 * 0 = Year, 1 = Month, 2 = DayOfMonth, 3 = Time, 4 = TimeWithSeconds.
 */
export function formatChartTickMark(
  time: number | string | { year: number; month: number; day: number },
  tickMarkType: number,
  tzId: ChartTimezoneId,
): string {
  const date = toDateFromChartTime(time)
  if (!date) return ''
  const opt = getChartTimezoneOption(tzId)
  switch (tickMarkType) {
    case 0:
      return new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: opt.iana }).format(date)
    case 1:
      return new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: opt.iana }).format(date)
    case 2:
      return new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        timeZone: opt.iana,
      }).format(date)
    case 4:
      return new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
        timeZone: opt.iana,
      }).format(date)
    default:
      return new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: opt.iana,
      }).format(date)
  }
}
