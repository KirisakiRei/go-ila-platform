import { describe, expect, it } from 'vitest'
import { formatChartCrosshairTime, formatChartTickMark } from './chartTimezone'

describe('chartTimezone', () => {
  // 2026-12-11T20:00:00Z -> EST (UTC-5) = 11 Dec 15:00 NY; WIB (UTC+7) = 12 Dec 03:00 WIB
  const winterUnix = Date.UTC(2026, 11, 11, 20, 0, 0) / 1000
  // 2026-07-15T16:00:00Z -> EDT (UTC-4, DST aktif) = 15 Jul 12:00 NY
  const summerUnix = Date.UTC(2026, 6, 15, 16, 0, 0) / 1000

  it('formats NY time syncing with DST (EST winter / EDT summer)', () => {
    expect(formatChartCrosshairTime(winterUnix, 'ny')).toBe('11 Dec · 15:00 NY')
    expect(formatChartCrosshairTime(summerUnix, 'ny')).toBe('15 Jul · 12:00 NY')
  })

  it('formats WIB and UTC crosshair and tick marks cleanly', () => {
    expect(formatChartCrosshairTime(winterUnix, 'wib')).toBe('12 Dec · 03:00 WIB')
    expect(formatChartCrosshairTime(winterUnix, 'utc')).toBe('11 Dec · 20:00 UTC')
    expect(formatChartTickMark(winterUnix, 3, 'ny')).toBe('15:00')
    expect(formatChartTickMark(winterUnix, 2, 'wib')).toBe('12 Dec')
  })
})
