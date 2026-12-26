import { priceDigits } from '@/lib/pricePrecision'

export function formatShowcaseMoney(amount: number, currency = 'USD'): string {
  const cur = (currency || 'USD').toUpperCase()
  const abs = Math.abs(amount)
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  const sign = amount < 0 ? '-' : ''
  if (cur === 'USD') {
    return `${sign}$${formatted}`
  }
  return `${sign}${formatted} ${cur}`
}

export function formatSignedShowcaseMoney(amount: number, currency = 'USD'): string {
  const cur = (currency || 'USD').toUpperCase()
  const abs = Math.abs(amount)
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : ''
  if (cur === 'USD') {
    return `${sign}$${formatted}`
  }
  return `${sign}${formatted} ${cur}`
}

export function formatSignedPercent(pct: number): string {
  const sign = pct > 0 ? '+' : ''
  return `${sign}${pct.toFixed(2)}%`
}

export function formatSignedR(r: number): string {
  const sign = r > 0 ? '+' : ''
  return `${sign}${r.toFixed(2)}R`
}

export function formatShowcasePrice(symbol: string, price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '—'
  const digits = priceDigits(symbol, price)
  return price.toFixed(digits)
}

export function formatShowcaseDateTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return (
    new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Jakarta',
    }).format(d) + ' WIB'
  )
}

export function formatShowcaseShortDate(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(d)
}

export function formatCycle(htf?: string, ltf?: string): string {
  const h = (htf || '').trim().toUpperCase()
  const l = (ltf || '').trim().toUpperCase()
  if (h && l) return `${h}/${l}`
  return h || l || 'H4/M15'
}

export function formatStrategyLabel(version?: string): string {
  const v = (version || '').toLowerCase().trim()
  if (v === 'ila_3_0' || v === 'ila3' || v === 'ila_3') return 'ILA 3.0'
  if (v === 'ila_2_0' || v === 'ila2' || v === 'ila_2' || !v) return 'ILA 2.0'
  return v.toUpperCase().replace(/_/g, ' ')
}

export function positionOutcomeBadge(
  status: string,
  pnl: number,
  breakevenMovedAt?: string | null,
): {
  label: string
  tone: 'win' | 'loss' | 'neutral' | 'open'
} {
  if (status === 'OPEN') {
    return { label: 'OPEN', tone: 'open' }
  }
  if (status === 'CLOSED_TP') {
    return { label: 'TP', tone: 'win' }
  }
  if (status === 'CLOSED_SL') {
    if (pnl >= 0 && breakevenMovedAt) {
      return { label: 'BE', tone: 'neutral' }
    }
    return { label: 'SL', tone: 'loss' }
  }
  if (pnl > 0) return { label: 'MANUAL', tone: 'win' }
  if (pnl < 0) return { label: 'MANUAL', tone: 'loss' }
  return { label: 'MANUAL', tone: 'neutral' }
}
