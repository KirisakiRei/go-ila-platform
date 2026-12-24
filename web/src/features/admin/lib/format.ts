/**
 * formatUSD memformat nominal dalam sen USD (int64) ke tampilan dolar.
 * Nominal bulat tampil ringkas ($3), sedangkan pecahan tampil 2 desimal ($2.50).
 */
export function formatUSD(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—'
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents) / 100
  const hasFraction = Math.abs(cents) % 100 !== 0
  return `${sign}${new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(abs)}`
}

/** dollarsToCents mengubah input dolar (mis. "3.5" atau "3,50") menjadi sen bulat. */
export function dollarsToCents(raw: string | number): number {
  const normalized = String(raw).trim().replace(',', '.')
  const parsed = Number(normalized)
  if (!Number.isFinite(parsed)) return 0
  return Math.round(parsed * 100)
}

/**
 * formatIDR memformat rupiah untuk dokumen, estimasi kurs, dan settlement Fiat.
 * Selalu tanpa desimal: nominal tagihan rupiah bulat.
 */
export function formatIDR(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value)
}

/**
 * formatInvoice meneruskan string waktu WIB yang sudah diformat server.
 * Server yang menghitung zona, bukan browser (plans/22 §6.3).
 */
export function formatInvoice(wib: string | undefined): string {
  return wib && wib.trim() !== '' ? wib : '—'
}

/**
 * formatDateWIB memformat ISO UTC dari server ke tanggal ringkas WIB (mis. "15 Feb 2027").
 */
export function formatDateWIB(utcIso: string | undefined): string {
  if (!utcIso || utcIso.trim() === '') return '—'
  const date = new Date(utcIso)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(date)
}

/** formatPercent menampilkan potongan kupon dalam persen. */
export function formatPercent(value: number): string {
  return `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(value)}%`
}
