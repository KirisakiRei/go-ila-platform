import { describe, expect, it } from 'vitest'
import { formatMoney, normalizeCurrencyCode, resolveDisplayCurrency } from './format'

describe('formatMoney multi-currency', () => {
  it('formats USC cleanly without throwing', () => {
    expect(formatMoney(1031, 'USC')).toBe('1.031,00 USC')
    expect(formatMoney(-45.5, 'usx')).toBe('-45,50 USC')
  })

  it('formats IDR without decimal noise', () => {
    const out = formatMoney(5000000, 'IDR')
    expect(out).toContain('Rp')
    expect(out).toContain('5.000.000')
    expect(out).not.toContain(',00')
  })

  it('formats USDT and falls back safely on unknown codes', () => {
    expect(formatMoney(250.5, 'USDT')).toBe('250,50 USDT')
    expect(formatMoney(12.34, 'XYZ')).toContain('12,34')
    expect(formatMoney(12.34, 'XYZ')).toContain('XYZ')
    expect(formatMoney(12.34, 'MICRO')).toBe('12,34 MICRO')
  })

  it('defaults to USD when currency is omitted', () => {
    expect(formatMoney(100)).toContain('100')
    expect(normalizeCurrencyCode(undefined)).toBe('USD')
  })

  it('detects mixed vs single currency across items', () => {
    expect(resolveDisplayCurrency([{ currency: 'USC' }, { currency: 'USC' }])).toEqual({
      currency: 'USC',
      mixed: false,
    })
    expect(resolveDisplayCurrency([{ currency: 'USD' }, { currency: 'IDR' }])).toEqual({
      currency: '',
      mixed: true,
    })
  })
})
