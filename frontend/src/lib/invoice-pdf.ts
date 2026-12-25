import { tierLabel, tierMaxAccounts } from '@/lib/tier'
import type { TimePair } from '@/types/api'

export type InvoiceDocumentKind = 'invoice' | 'receipt'

export type InvoiceDocumentData = {
  number: string
  plan_code?: string
  billing_action?: string
  rail?: 'fiat' | 'crypto' | string
  payable_currency?: string
  amount_usd_cents?: number
  proration_usd_cents?: number
  discount_usd_cents?: number
  credit_usd_cents?: number
  total_usd_cents: number
  fx_rate?: number
  amount_idr?: number
  discount_idr?: number
  credit_idr?: number
  total_idr?: number
  fee_idr?: number
  status: string
  coupon_code?: string
  gateway?: string
  gateway_ref?: string
  payment_method?: string
  payment_id?: string
  period_start?: TimePair | null
  period_end?: TimePair | null
  created_at?: TimePair
  paid_at?: TimePair | null
  expires_at?: TimePair
}

export type InvoiceCustomerInfo = {
  name?: string | null
  email?: string | null
}

type RGB = readonly [number, number, number]
type PdfFont = 'F1' | 'F2' | 'F3'

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN_X = 48
const CONTENT_W = PAGE_W - MARGIN_X * 2

const COLOR = {
  ink: [15 / 255, 23 / 255, 42 / 255] as RGB,
  slate700: [51 / 255, 65 / 255, 85 / 255] as RGB,
  slate500: [100 / 255, 116 / 255, 139 / 255] as RGB,
  slate400: [148 / 255, 163 / 255, 184 / 255] as RGB,
  border: [226 / 255, 232 / 255, 240 / 255] as RGB,
  borderStrong: [203 / 255, 213 / 255, 225 / 255] as RGB,
  surface: [248 / 255, 250 / 255, 252 / 255] as RGB,
  white: [1, 1, 1] as RGB,
  emeraldText: [4 / 255, 120 / 255, 87 / 255] as RGB,
  emeraldBg: [236 / 255, 253 / 255, 245 / 255] as RGB,
  emeraldBorder: [167 / 255, 243 / 255, 208 / 255] as RGB,
  amberText: [180 / 255, 83 / 255, 9 / 255] as RGB,
  amberBg: [255 / 255, 251 / 255, 235 / 255] as RGB,
  amberBorder: [253 / 255, 230 / 255, 138 / 255] as RGB,
  redText: [185 / 255, 28 / 255, 28 / 255] as RGB,
  redBg: [254 / 255, 242 / 255, 242 / 255] as RGB,
  redBorder: [254 / 255, 202 / 255, 202 / 255] as RGB,
}

// Standard AFM glyph widths (per 1000 em) for ASCII 32..126 so right-aligned columns stay exact.
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]

const HELVETICA_BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
]

const KNOWN_EN_METHOD_NAMES: Record<string, string> = {
  SP: 'QRIS',
  BC: 'BCA Virtual Account',
  BR: 'BRI Virtual Account',
  BV: 'BSI Virtual Account',
  M2: 'Mandiri Virtual Account',
  DA: 'DANA',
  SA: 'ShopeePay',
  CRYPTO_USDT_BEP20: 'USDT (BEP20)',
  USDT_BEP20: 'USDT (BEP20)',
  USDT: 'USDT (BEP20)',
}

const DATE_TIME_WIB = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const DATE_ONLY_WIB = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const USD_FORMAT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const IDR_FORMAT = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0,
})

export function isInvoicePaid(status?: string | null): boolean {
  const s = (status ?? '').trim().toLowerCase()
  return s === 'paid' || s === 'success'
}

export function formatReceiptNumber(invoiceNumber: string): string {
  const trimmed = invoiceNumber.trim()
  if (!trimmed) return 'RCP-UNKNOWN'
  if (/^(INV|ILA)-/i.test(trimmed)) {
    return trimmed.replace(/^(INV|ILA)-/i, 'RCP-')
  }
  return `RCP-${trimmed}`
}

function sanitizePdfText(raw: string): string {
  const normalized = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022|\u00B7/g, ' | ')
    .replace(/\u2026/g, '...')
    .replace(/\s+/g, ' ')
    .trim()

  let out = ''
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i)
    if (code >= 32 && code <= 126) {
      out += normalized[i]
    }
  }
  return out
}

function escapePdfLiteral(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

function measureText(text: string, font: PdfFont, size: number): number {
  if (font === 'F3') {
    return (text.length * 600 * size) / 1000
  }
  const table = font === 'F2' ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS
  let units = 0
  for (let i = 0; i < text.length; i += 1) {
    const idx = text.charCodeAt(i) - 32
    units += idx >= 0 && idx < table.length ? table[idx]! : 556
  }
  return (units * size) / 1000
}

function truncateText(raw: string, font: PdfFont, size: number, maxWidth: number): string {
  const text = sanitizePdfText(raw)
  if (measureText(text, font, size) <= maxWidth) return text
  const suffix = '...'
  let out = text
  while (out.length > 1 && measureText(`${out}${suffix}`, font, size) > maxWidth) {
    out = out.slice(0, -1)
  }
  return `${out.trimEnd()}${suffix}`
}

function wrapText(raw: string, font: PdfFont, size: number, maxWidth: number): string[] {
  const text = sanitizePdfText(raw)
  if (!text) return []
  const words = text.split(' ')
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (measureText(candidate, font, size) <= maxWidth) {
      current = candidate
    } else {
      if (current) lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines
}

function formatUsdExact(cents: number): string {
  const abs = Math.abs(cents) / 100
  return cents < 0 ? `-$${USD_FORMAT.format(abs)}` : `$${USD_FORMAT.format(abs)}`
}

function formatIdrEn(amount: number): string {
  const abs = Math.abs(Math.round(amount))
  return amount < 0 ? `-IDR ${IDR_FORMAT.format(abs)}` : `IDR ${IDR_FORMAT.format(abs)}`
}

function formatDateTimeEn(pair?: TimePair | null): string {
  if (!pair) return '-'
  if (pair.utc) {
    const d = new Date(pair.utc)
    if (!Number.isNaN(d.getTime())) {
      return `${DATE_TIME_WIB.format(d)} WIB`
    }
  }
  return pair.wib ? `${sanitizePdfText(pair.wib)} WIB` : '-'
}

function formatDateOnlyEn(pair?: TimePair | null): string {
  if (!pair) return ''
  if (pair.utc) {
    const d = new Date(pair.utc)
    if (!Number.isNaN(d.getTime())) {
      return DATE_ONLY_WIB.format(d)
    }
  }
  return pair.wib ? sanitizePdfText(pair.wib) : ''
}

function formatPeriodRangeEn(start?: TimePair | null, end?: TimePair | null): string {
  const s = formatDateOnlyEn(start)
  const e = formatDateOnlyEn(end)
  if (s && e) return `${s} - ${e}`
  return '30 Days'
}

function resolveEnglishActionLabel(action?: string): string {
  switch ((action ?? '').trim().toLowerCase()) {
    case 'upgrade':
      return 'Plan Upgrade'
    case 'extend':
      return '30-Day Renewal'
    case 'downgrade':
      return 'Plan Change'
    default:
      return 'Monthly Subscription (30 Days)'
  }
}

function resolveEnglishMethodLabel(
  invoice: InvoiceDocumentData,
  methodFallbackName?: string,
): string {
  if (invoice.total_usd_cents === 0) {
    if (invoice.coupon_code) return `Promo Voucher (${invoice.coupon_code})`
    if ((invoice.credit_usd_cents ?? 0) > 0) return 'Account Credit'
    return 'Complimentary Activation'
  }
  const code = (invoice.payment_method ?? '').trim().toUpperCase()
  if (code && KNOWN_EN_METHOD_NAMES[code]) {
    return KNOWN_EN_METHOD_NAMES[code]
  }
  if (methodFallbackName && methodFallbackName.trim()) {
    return sanitizePdfText(methodFallbackName)
  }
  if (invoice.rail === 'crypto' || invoice.payable_currency === 'USD') {
    return 'USDT (BEP20)'
  }
  return sanitizePdfText(invoice.payment_method || 'Online Payment')
}

function resolveEnglishGatewayLabel(invoice: InvoiceDocumentData): string {
  if (invoice.total_usd_cents === 0) {
    if (invoice.coupon_code) return 'Internal Promo Activation (Free)'
    if ((invoice.credit_usd_cents ?? 0) > 0) return 'Internal Account Credit'
    return 'Internal Billing Activation'
  }
  const gw = (invoice.gateway ?? '').trim().toLowerCase()
  if (gw === 'oxapay' || invoice.rail === 'crypto' || invoice.payable_currency === 'USD') {
    return 'OxaPay (Crypto - USDT BEP20)'
  }
  if (gw === 'duitku' || invoice.rail === 'fiat') {
    return 'Duitku (Fiat - IDR)'
  }
  if (gw) {
    return `${gw.charAt(0).toUpperCase()}${gw.slice(1)}`
  }
  return 'ILA Platform Billing'
}

function resolveEnglishStatusStyle(status: string): {
  label: string
  bg: RGB
  border: RGB
  text: RGB
} {
  switch (status.trim().toLowerCase()) {
    case 'paid':
    case 'success':
      return {
        label: 'PAID',
        bg: COLOR.emeraldBg,
        border: COLOR.emeraldBorder,
        text: COLOR.emeraldText,
      }
    case 'pending':
      return {
        label: 'PENDING PAYMENT',
        bg: COLOR.amberBg,
        border: COLOR.amberBorder,
        text: COLOR.amberText,
      }
    case 'cancelled':
      return {
        label: 'CANCELLED',
        bg: COLOR.redBg,
        border: COLOR.redBorder,
        text: COLOR.redText,
      }
    case 'refunded':
      return {
        label: 'REFUNDED',
        bg: COLOR.surface,
        border: COLOR.borderStrong,
        text: COLOR.slate700,
      }
    case 'expired':
    default:
      return {
        label: status.trim().toLowerCase() === 'expired' ? 'EXPIRED' : (status.toUpperCase() || 'PROCESSED'),
        bg: COLOR.surface,
        border: COLOR.borderStrong,
        text: COLOR.slate500,
      }
  }
}

function fmtNum(n: number): string {
  return Number(n.toFixed(2)).toString()
}

function rgbOps(rgb: RGB): string {
  return `${fmtNum(rgb[0])} ${fmtNum(rgb[1])} ${fmtNum(rgb[2])}`
}

class PdfPageBuilder {
  private ops: string[] = []

  private y(topY: number): number {
    return PAGE_H - topY
  }

  fillRect(x: number, topY: number, w: number, h: number, fill: RGB) {
    this.ops.push(`${rgbOps(fill)} rg ${fmtNum(x)} ${fmtNum(this.y(topY + h))} ${fmtNum(w)} ${fmtNum(h)} re f`)
  }

  roundedRect(
    x: number,
    topY: number,
    w: number,
    h: number,
    r: number,
    fill?: RGB,
    stroke?: RGB,
    lineWidth = 0.8,
  ) {
    const radius = Math.min(r, w / 2, h / 2)
    const k = radius * 0.55228475
    const x0 = x
    const x1 = x + w
    const yBottom = this.y(topY + h)
    const yTop = this.y(topY)

    const path = [
      `${fmtNum(x0 + radius)} ${fmtNum(yTop)} m`,
      `${fmtNum(x1 - radius)} ${fmtNum(yTop)} l`,
      `${fmtNum(x1 - radius + k)} ${fmtNum(yTop)} ${fmtNum(x1)} ${fmtNum(yTop - radius + k)} ${fmtNum(x1)} ${fmtNum(yTop - radius)} c`,
      `${fmtNum(x1)} ${fmtNum(yBottom + radius)} l`,
      `${fmtNum(x1)} ${fmtNum(yBottom + radius - k)} ${fmtNum(x1 - radius + k)} ${fmtNum(yBottom)} ${fmtNum(x1 - radius)} ${fmtNum(yBottom)} c`,
      `${fmtNum(x0 + radius)} ${fmtNum(yBottom)} l`,
      `${fmtNum(x0 + radius - k)} ${fmtNum(yBottom)} ${fmtNum(x0)} ${fmtNum(yBottom + radius - k)} ${fmtNum(x0)} ${fmtNum(yBottom + radius)} c`,
      `${fmtNum(x0)} ${fmtNum(yTop - radius)} l`,
      `${fmtNum(x0)} ${fmtNum(yTop - radius + k)} ${fmtNum(x0 + radius - k)} ${fmtNum(yTop)} ${fmtNum(x0 + radius)} ${fmtNum(yTop)} c`,
      'h',
    ].join(' ')

    const styleParts: string[] = []
    if (fill) styleParts.push(`${rgbOps(fill)} rg`)
    if (stroke) styleParts.push(`${rgbOps(stroke)} RG ${fmtNum(lineWidth)} w`)
    const paintOp = fill && stroke ? 'B' : fill ? 'f' : 'S'
    this.ops.push(`${styleParts.join(' ')} ${path} ${paintOp}`)
  }

  line(x1: number, topY1: number, x2: number, topY2: number, stroke: RGB, lineWidth = 0.75) {
    this.ops.push(
      `${rgbOps(stroke)} RG ${fmtNum(lineWidth)} w ${fmtNum(x1)} ${fmtNum(this.y(topY1))} m ${fmtNum(x2)} ${fmtNum(this.y(topY2))} l S`,
    )
  }

  text(
    raw: string,
    x: number,
    baselineTopY: number,
    font: PdfFont,
    size: number,
    color: RGB,
    align: 'left' | 'right' | 'center' = 'left',
  ) {
    const clean = sanitizePdfText(raw)
    if (!clean) return
    const width = measureText(clean, font, size)
    let drawX = x
    if (align === 'right') drawX = x - width
    else if (align === 'center') drawX = x - width / 2

    this.ops.push(
      `BT ${rgbOps(color)} rg /${font} ${fmtNum(size)} Tf 1 0 0 1 ${fmtNum(drawX)} ${fmtNum(this.y(baselineTopY))} Tm (${escapePdfLiteral(clean)}) Tj ET`,
    )
  }

  buildStream(): string {
    return `${this.ops.join('\n')}\n`
  }
}

function encodeLatin1(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i += 1) {
    bytes[i] = str.charCodeAt(i) & 0xff
  }
  return bytes
}

function assembleSinglePagePdf(contentStream: string, metadataTitle: string): Uint8Array {
  const safeTitle = escapePdfLiteral(sanitizePdfText(metadataTitle))
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtNum(PAGE_W)} ${fmtNum(PAGE_H)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n',
    `7 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`,
    `8 0 obj\n<< /Title (${safeTitle}) /Producer (ILA Platform Billing) /Creator (ILA Platform) >>\nendobj\n`,
  ]

  const header = '%PDF-1.4\n'
  const offsets: number[] = []
  let body = header

  for (const obj of objects) {
    offsets.push(body.length)
    body += obj
  }

  const xrefStart = body.length
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    xref += `${String(offset).padStart(10, '0')} 00000 n \n`
  }

  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 8 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF\n`

  return encodeLatin1(body + xref + trailer)
}

/**
 * Generates a crisp, vector A4 PDF (in English) for either an Invoice or a Payment Receipt.
 */
export function buildInvoicePdfBytes(
  invoice: InvoiceDocumentData,
  kind: InvoiceDocumentKind,
  customer?: InvoiceCustomerInfo,
  methodFallbackName?: string,
): Uint8Array {
  const page = new PdfPageBuilder()
  const isReceipt = kind === 'receipt'
  const paid = isInvoicePaid(invoice.status)
  const isFree = invoice.total_usd_cents === 0
  const isCrypto = !isFree && (invoice.rail === 'crypto' || invoice.payable_currency === 'USD')
  const grandTotalIDR = (invoice.total_idr ?? 0) + (invoice.fee_idr ?? 0)
  const hasIdrTotals = !isFree && !isCrypto && grandTotalIDR > 0

  const subtotalUsdCents =
    invoice.amount_usd_cents && invoice.amount_usd_cents > 0
      ? invoice.amount_usd_cents
      : invoice.total_usd_cents +
        (invoice.discount_usd_cents ?? 0) +
        (invoice.proration_usd_cents ?? 0) +
        (invoice.credit_usd_cents ?? 0)

  const planBase = tierLabel(invoice.plan_code)
  const planTitle = planBase.toLowerCase().startsWith('ila') ? planBase : `ILA ${planBase}`
  const maxAccounts = tierMaxAccounts(invoice.plan_code)
  const accountsLabel = maxAccounts === 1 ? '1 MT5 Account' : `${maxAccounts} MT5 Accounts`
  const actionLabel = resolveEnglishActionLabel(invoice.billing_action)
  const periodLabel = formatPeriodRangeEn(invoice.period_start, invoice.period_end)
  const methodLabel = resolveEnglishMethodLabel(invoice, methodFallbackName)
  const gatewayLabel = resolveEnglishGatewayLabel(invoice)
  const receiptNumber = formatReceiptNumber(invoice.number)
  const statusStyle = resolveEnglishStatusStyle(isReceipt ? 'paid' : invoice.status)

  const primaryAmount = isFree
    ? '$0.00'
    : isCrypto
      ? `${formatUsdExact(invoice.total_usd_cents)} USDT`
      : hasIdrTotals
        ? formatIdrEn(grandTotalIDR)
        : formatUsdExact(invoice.total_usd_cents)

  // 1. Top accent bar
  page.fillRect(0, 0, PAGE_W, 6, COLOR.ink)

  // 2. Header: Brand (left) + Document title & status (right)
  page.roundedRect(MARGIN_X, 34, 38, 38, 8, COLOR.ink)
  page.text('ILA', MARGIN_X + 19, 57, 'F2', 13, COLOR.white, 'center')

  page.text('ILA PLATFORM', MARGIN_X + 50, 48, 'F2', 14, COLOR.ink)
  page.text('Imaginary Liquidity  |  ilatrading.com', MARGIN_X + 50, 62, 'F1', 9, COLOR.slate500)
  page.text('support@ilatrading.com', MARGIN_X + 50, 74, 'F1', 9, COLOR.slate500)

  const rightEdge = PAGE_W - MARGIN_X
  page.text(isReceipt ? 'PAYMENT RECEIPT' : 'INVOICE', rightEdge, 48, 'F2', 19, COLOR.ink, 'right')
  page.text(
    isReceipt ? receiptNumber : `#${invoice.number}`,
    rightEdge,
    64,
    'F3',
    10.5,
    COLOR.slate700,
    'right',
  )

  const pillTextW = measureText(statusStyle.label, 'F2', 8)
  const pillW = pillTextW + 20
  const pillH = 19
  page.roundedRect(rightEdge - pillW, 73, pillW, pillH, 9.5, statusStyle.bg, statusStyle.border, 0.8)
  page.text(statusStyle.label, rightEdge - pillW / 2, 85.5, 'F2', 8, statusStyle.text, 'center')

  // Header divider
  page.line(MARGIN_X, 108, rightEdge, 108, COLOR.border, 0.8)

  // 3. Metadata 2-column grid
  const metaTop = 128
  page.text(isReceipt ? 'RECEIVED FROM' : 'BILL TO', MARGIN_X, metaTop, 'F2', 8, COLOR.slate500)
  const customerName = truncateText(
    customer?.name?.trim() || 'ILA Platform Member',
    'F2',
    11,
    220,
  )
  const customerEmail = truncateText(customer?.email?.trim() || '-', 'F1', 9.5, 220)
  page.text(customerName, MARGIN_X, metaTop + 17, 'F2', 11, COLOR.ink)
  page.text(customerEmail, MARGIN_X, metaTop + 32, 'F1', 9.5, COLOR.slate500)

  // Right metadata column
  const metaLabelX = 316
  const metaRows: Array<{ label: string; value: string; mono?: boolean }> = isReceipt
    ? [
        { label: 'Receipt Number', value: receiptNumber, mono: true },
        { label: 'Invoice Reference', value: `#${invoice.number}`, mono: true },
        { label: 'Payment Date', value: formatDateTimeEn(invoice.paid_at ?? invoice.created_at) },
        { label: 'Service Period', value: periodLabel },
      ]
    : [
        { label: 'Invoice Number', value: `#${invoice.number}`, mono: true },
        { label: 'Issue Date', value: formatDateTimeEn(invoice.created_at) },
        { label: 'Due Date', value: formatDateTimeEn(invoice.expires_at ?? invoice.created_at) },
        { label: 'Service Period', value: periodLabel },
      ]

  let metaY = metaTop
  for (const row of metaRows) {
    page.text(row.label, metaLabelX, metaY, 'F1', 9, COLOR.slate500)
    page.text(
      truncateText(row.value, row.mono ? 'F3' : 'F2', 9, 152),
      rightEdge,
      metaY,
      row.mono ? 'F3' : 'F2',
      9,
      COLOR.ink,
      'right',
    )
    metaY += 16
  }

  // 4. Line Items Table
  const tableTop = Math.max(metaTop + 56, metaY + 12)
  const tableHeaderH = 26
  const tableRowH = 54
  page.roundedRect(MARGIN_X, tableTop, CONTENT_W, tableHeaderH + tableRowH, 6, COLOR.white, COLOR.border, 0.8)
  page.fillRect(MARGIN_X + 0.5, tableTop + 0.5, CONTENT_W - 1, tableHeaderH, COLOR.surface)
  page.line(MARGIN_X, tableTop + tableHeaderH, rightEdge, tableTop + tableHeaderH, COLOR.border, 0.8)

  page.text('DESCRIPTION', MARGIN_X + 14, tableTop + 16.5, 'F2', 8, COLOR.slate500)
  page.text('SERVICE PERIOD', MARGIN_X + 270, tableTop + 16.5, 'F2', 8, COLOR.slate500)
  page.text('AMOUNT', rightEdge - 14, tableTop + 16.5, 'F2', 8, COLOR.slate500, 'right')

  const rowBaseY = tableTop + tableHeaderH + 20
  page.text(
    truncateText(`${planTitle} (${accountsLabel})`, 'F2', 10.5, 244),
    MARGIN_X + 14,
    rowBaseY,
    'F2',
    10.5,
    COLOR.ink,
  )
  page.text(
    truncateText(actionLabel, 'F1', 8.8, 244),
    MARGIN_X + 14,
    rowBaseY + 15,
    'F1',
    8.8,
    COLOR.slate500,
  )

  page.text(
    truncateText(periodLabel, 'F1', 9, 130),
    MARGIN_X + 270,
    rowBaseY + 2,
    'F1',
    9,
    COLOR.slate700,
  )

  page.text(formatUsdExact(subtotalUsdCents), rightEdge - 14, rowBaseY + 2, 'F2', 10.5, COLOR.ink, 'right')

  // 5. Right-aligned breakdown rows
  let cursorY = tableTop + tableHeaderH + tableRowH + 22
  const sumLabelX = 290

  const breakdownRows: Array<{ label: string; value: string; accent?: RGB }> = [
    { label: 'Subtotal', value: formatUsdExact(subtotalUsdCents) },
  ]

  if ((invoice.discount_usd_cents ?? 0) > 0) {
    breakdownRows.push({
      label: invoice.coupon_code ? `Promo Discount (${invoice.coupon_code})` : 'Promo Discount',
      value: formatUsdExact(-(invoice.discount_usd_cents ?? 0)),
      accent: COLOR.emeraldText,
    })
  }
  if ((invoice.proration_usd_cents ?? 0) > 0) {
    breakdownRows.push({
      label: 'Proration Adjustment',
      value: formatUsdExact(-(invoice.proration_usd_cents ?? 0)),
      accent: COLOR.emeraldText,
    })
  }
  if ((invoice.credit_usd_cents ?? 0) > 0) {
    breakdownRows.push({
      label: 'Account Credit Applied',
      value: formatUsdExact(-(invoice.credit_usd_cents ?? 0)),
      accent: COLOR.emeraldText,
    })
  }

  breakdownRows.push({
    label: 'Net Total (USD)',
    value: formatUsdExact(invoice.total_usd_cents),
  })

  if (hasIdrTotals) {
    if (invoice.fx_rate && invoice.fx_rate > 0) {
      breakdownRows.push({
        label: 'Reference FX Rate',
        value: `1 USD = ${formatIdrEn(invoice.fx_rate)}`,
      })
    }
    if ((invoice.fee_idr ?? 0) > 0) {
      breakdownRows.push({
        label: 'Payment Channel Fee',
        value: formatIdrEn(invoice.fee_idr ?? 0),
      })
    }
    breakdownRows.push({
      label: 'Total Payable (IDR)',
      value: formatIdrEn(grandTotalIDR),
    })
  }

  for (const item of breakdownRows) {
    page.text(item.label, sumLabelX, cursorY, 'F1', 9.2, COLOR.slate500)
    page.text(item.value, rightEdge, cursorY, 'F2', 9.2, item.accent ?? COLOR.ink, 'right')
    cursorY += 17
  }

  // 6. Highlighted Total Box
  cursorY += 4
  const boxX = sumLabelX - 12
  const boxW = rightEdge - boxX
  const showBalanceRow = isReceipt || paid
  const totalBoxH = showBalanceRow ? 58 : 38
  page.roundedRect(boxX, cursorY, boxW, totalBoxH, 6, COLOR.surface, COLOR.borderStrong, 0.8)

  const primaryLabel = isReceipt ? 'AMOUNT PAID' : 'TOTAL DUE'
  page.text(primaryLabel, boxX + 12, cursorY + 23, 'F2', 9.5, COLOR.slate700)
  page.text(
    primaryAmount,
    rightEdge - 12,
    cursorY + 24,
    'F2',
    13.5,
    isFree || isReceipt ? COLOR.emeraldText : COLOR.ink,
    'right',
  )

  if (showBalanceRow) {
    page.line(boxX + 12, cursorY + 34, rightEdge - 12, cursorY + 34, COLOR.border, 0.6)
    page.text('Balance Due', boxX + 12, cursorY + 49, 'F1', 8.8, COLOR.slate500)
    page.text('$0.00', rightEdge - 12, cursorY + 49, 'F2', 9.5, COLOR.emeraldText, 'right')
  }

  // 7. Payment Information Card
  const cardTop = cursorY + totalBoxH + 24
  const referenceVal = invoice.gateway_ref || invoice.payment_id || invoice.number

  let noteText: string
  if (isFree) {
    noteText = invoice.coupon_code
      ? `Settled in full via promotional voucher (${invoice.coupon_code}). No additional charge required.`
      : 'Settled in full with zero balance due. No additional charge required.'
  } else if (isReceipt || paid) {
    noteText = `Payment confirmed. Your ${planTitle} subscription is active for the service period shown above.`
  } else if (invoice.status.toLowerCase() === 'pending') {
    noteText = 'Please complete payment before the due date to activate your subscription plan.'
  } else if (invoice.status.toLowerCase() === 'refunded') {
    noteText = 'This invoice has been refunded. Please contact support@ilatrading.com for assistance.'
  } else {
    noteText = 'This invoice is no longer payable. Create a new checkout in ILA Platform if needed.'
  }

  const noteLines = wrapText(noteText, 'F1', 8.8, CONTENT_W - 28)
  const cardH = 84 + Math.max(1, noteLines.length) * 13

  page.roundedRect(MARGIN_X, cardTop, CONTENT_W, cardH, 6, COLOR.surface, COLOR.border, 0.8)
  page.text(
    isReceipt ? 'PAYMENT DETAILS' : 'BILLING & PAYMENT INFORMATION',
    MARGIN_X + 14,
    cardTop + 18,
    'F2',
    8,
    COLOR.slate500,
  )

  const infoRows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: 'Payment Method', value: methodLabel },
    { label: 'Channel / Gateway', value: gatewayLabel },
    { label: 'Transaction Reference', value: referenceVal, mono: true },
  ]

  let infoY = cardTop + 36
  for (const row of infoRows) {
    page.text(row.label, MARGIN_X + 14, infoY, 'F1', 9, COLOR.slate500)
    page.text(
      truncateText(row.value, row.mono ? 'F3' : 'F2', 9, 310),
      MARGIN_X + 165,
      infoY,
      row.mono ? 'F3' : 'F2',
      9,
      COLOR.ink,
    )
    infoY += 15
  }

  page.line(MARGIN_X + 14, infoY - 3, rightEdge - 14, infoY - 3, COLOR.border, 0.6)
  let noteY = infoY + 11
  for (const line of noteLines) {
    page.text(line, MARGIN_X + 14, noteY, 'F1', 8.8, COLOR.slate700)
    noteY += 13
  }

  // 8. Official Footer
  const footerLineY = PAGE_H - 64
  page.line(MARGIN_X, footerLineY, rightEdge, footerLineY, COLOR.border, 0.75)

  const footerPrimary = isReceipt
    ? 'This receipt is an official proof of payment automatically issued by ILA Platform and requires no signature.'
    : 'This invoice was automatically generated by ILA Platform. For billing inquiries, contact support@ilatrading.com.'

  page.text(footerPrimary, PAGE_W / 2, footerLineY + 16, 'F1', 8.2, COLOR.slate500, 'center')
  page.text(
    'ILA Platform (Imaginary Liquidity)  |  https://ilatrading.com',
    PAGE_W / 2,
    footerLineY + 30,
    'F1',
    8,
    COLOR.slate400,
    'center',
  )

  const docTitle = isReceipt
    ? `ILA Platform Receipt ${receiptNumber}`
    : `ILA Platform Invoice ${invoice.number}`

  return assembleSinglePagePdf(page.buildStream(), docTitle)
}

function triggerPdfDownload(bytes: Uint8Array, filename: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
    return false
  }
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}

export function downloadInvoicePdf(
  invoice: InvoiceDocumentData,
  customer?: InvoiceCustomerInfo,
  methodFallbackName?: string,
): boolean {
  const bytes = buildInvoicePdfBytes(invoice, 'invoice', customer, methodFallbackName)
  return triggerPdfDownload(bytes, `invoice-${invoice.number}.pdf`)
}

export function downloadReceiptPdf(
  invoice: InvoiceDocumentData,
  customer?: InvoiceCustomerInfo,
  methodFallbackName?: string,
): boolean {
  if (!isInvoicePaid(invoice.status)) return false
  const bytes = buildInvoicePdfBytes(invoice, 'receipt', customer, methodFallbackName)
  return triggerPdfDownload(bytes, `receipt-${invoice.number}.pdf`)
}
