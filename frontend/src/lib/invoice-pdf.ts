import {
  ILA_LOGO_PDF_HEIGHT,
  ILA_LOGO_PDF_JPEG_BASE64,
  ILA_LOGO_PDF_WIDTH,
} from '@/lib/ila-logo-pdf'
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
const RIGHT_X = PAGE_W - MARGIN_X
const TOTALS_X = 295

const COLOR = {
  ink: [10 / 255, 10 / 255, 10 / 255] as RGB,
  body: [55 / 255, 65 / 255, 81 / 255] as RGB,
  muted: [107 / 255, 114 / 255, 128 / 255] as RGB,
  ruleStrong: [17 / 255, 24 / 255, 39 / 255] as RGB,
  ruleLight: [229 / 255, 231 / 255, 235 / 255] as RGB,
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
  CRYPTO_USDT_BEP20: 'USDT BEP20',
  USDT_BEP20: 'USDT BEP20',
  USDT: 'USDT BEP20',
}

const DATE_LONG_WIB = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jakarta',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
})

const DATE_SHORT_WIB = new Intl.DateTimeFormat('en-US', {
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

let cachedLogoJpegBytes: Uint8Array | null = null

function getLogoJpegBytes(): Uint8Array {
  if (cachedLogoJpegBytes) return cachedLogoJpegBytes
  const b64 = ILA_LOGO_PDF_JPEG_BASE64
  if (typeof atob === 'function') {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i)
    }
    cachedLogoJpegBytes = out
    return out
  }
  const buf = Buffer.from(b64, 'base64')
  cachedLogoJpegBytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  return cachedLogoJpegBytes
}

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
    .replace(/\u2022|\u00B7/g, ' - ')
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

function formatLongDateEn(pair?: TimePair | null): string {
  if (!pair) return '-'
  if (pair.utc) {
    const d = new Date(pair.utc)
    if (!Number.isNaN(d.getTime())) {
      return DATE_LONG_WIB.format(d)
    }
  }
  return pair.wib ? sanitizePdfText(pair.wib) : '-'
}

function formatShortDateEn(pair?: TimePair | null): string {
  if (!pair) return ''
  if (pair.utc) {
    const d = new Date(pair.utc)
    if (!Number.isNaN(d.getTime())) {
      return DATE_SHORT_WIB.format(d)
    }
  }
  return pair.wib ? sanitizePdfText(pair.wib) : ''
}

function formatPeriodRangeEn(start?: TimePair | null, end?: TimePair | null): string {
  const s = formatShortDateEn(start)
  const e = formatShortDateEn(end)
  if (s && e) return `${s} to ${e}`
  return '30-day billing period'
}

function resolveEnglishActionLabel(action?: string): string {
  switch ((action ?? '').trim().toLowerCase()) {
    case 'upgrade':
      return 'Plan upgrade'
    case 'extend':
      return 'Monthly renewal'
    case 'downgrade':
      return 'Plan change'
    default:
      return ''
  }
}

function resolveEnglishStatusText(status: string): string {
  switch (status.trim().toLowerCase()) {
    case 'paid':
    case 'success':
      return 'Paid'
    case 'pending':
      return 'Pending payment'
    case 'cancelled':
      return 'Cancelled'
    case 'refunded':
      return 'Refunded'
    case 'expired':
      return 'Expired'
    default:
      return status ? status.charAt(0).toUpperCase() + status.slice(1).toLowerCase() : 'Open'
  }
}

function resolvePaymentHistoryEntry(
  invoice: InvoiceDocumentData,
  hasIdrTotals: boolean,
  grandTotalIDR: number,
  methodFallbackName?: string,
): { method: string; detail: string } {
  const isFree = invoice.total_usd_cents === 0
  if (isFree) {
    if (invoice.coupon_code) {
      return {
        method: `Promotion ${invoice.coupon_code}`,
        detail: 'Settled in full with promotional code. No charge applied.',
      }
    }
    if ((invoice.credit_usd_cents ?? 0) > 0) {
      return {
        method: 'Account credit',
        detail: 'Settled in full with account credit balance.',
      }
    }
    return {
      method: 'Complimentary',
      detail: 'Complimentary plan activation. No charge applied.',
    }
  }

  const code = (invoice.payment_method ?? '').trim().toUpperCase()
  const baseMethod =
    (code && KNOWN_EN_METHOD_NAMES[code]) ||
    (methodFallbackName?.trim() ? sanitizePdfText(methodFallbackName) : '') ||
    (invoice.rail === 'crypto' || invoice.payable_currency === 'USD'
      ? 'USDT BEP20'
      : sanitizePdfText(invoice.payment_method || 'Online payment'))

  const gwRaw = (invoice.gateway ?? '').trim().toLowerCase()
  const gatewayName =
    gwRaw === 'oxapay' || invoice.rail === 'crypto' || invoice.payable_currency === 'USD'
      ? 'OxaPay'
      : gwRaw === 'duitku' || invoice.rail === 'fiat'
        ? 'Duitku'
        : gwRaw
          ? `${gwRaw.charAt(0).toUpperCase()}${gwRaw.slice(1)}`
          : ''

  const method = gatewayName ? `${baseMethod} via ${gatewayName}` : baseMethod
  const ref = invoice.gateway_ref || invoice.payment_id
  const detailParts: string[] = []

  if (hasIdrTotals) {
    if (invoice.fx_rate && invoice.fx_rate > 0) {
      detailParts.push(
        `Charged ${formatIdrEn(grandTotalIDR)} at 1 USD = ${IDR_FORMAT.format(Math.round(invoice.fx_rate))} IDR`,
      )
    } else {
      detailParts.push(`Charged ${formatIdrEn(grandTotalIDR)}`)
    }
  }
  if (ref) {
    detailParts.push(`Ref. ${ref}`)
  }

  return {
    method,
    detail: detailParts.join(', '),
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

  line(x1: number, topY1: number, x2: number, topY2: number, stroke: RGB, lineWidth = 0.6) {
    this.ops.push(
      `${rgbOps(stroke)} RG ${fmtNum(lineWidth)} w ${fmtNum(x1)} ${fmtNum(this.y(topY1))} m ${fmtNum(x2)} ${fmtNum(this.y(topY2))} l S`,
    )
  }

  image(name: string, x: number, topY: number, w: number, h: number) {
    this.ops.push(
      `q ${fmtNum(w)} 0 0 ${fmtNum(h)} ${fmtNum(x)} ${fmtNum(this.y(topY + h))} cm /${name} Do Q`,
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

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0
  for (const part of parts) total += part.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function assembleSinglePagePdf(contentStream: string, metadataTitle: string): Uint8Array {
  const safeTitle = escapePdfLiteral(sanitizePdfText(metadataTitle))
  const logoBytes = getLogoJpegBytes()

  const textObjects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtNum(PAGE_W)} ${fmtNum(PAGE_H)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> /XObject << /Im1 9 0 R >> >> /Contents 7 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n',
    `7 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`,
    `8 0 obj\n<< /Title (${safeTitle}) /Producer (Imaginary Liquidity Billing) /Creator (ILA Platform) >>\nendobj\n`,
  ]

  const imageObjPrefix =
    `9 0 obj\n<< /Type /XObject /Subtype /Image /Width ${ILA_LOGO_PDF_WIDTH} /Height ${ILA_LOGO_PDF_HEIGHT} ` +
    `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logoBytes.length} >>\nstream\n`
  const imageObjSuffix = '\nendstream\nendobj\n'

  // PDF 1.4 header + binary marker bytes.
  const headerBytes = new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a,
    0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
  ])

  const chunks: Uint8Array[] = [headerBytes]
  let byteOffset = headerBytes.length
  const offsets: number[] = []

  for (const objStr of textObjects) {
    offsets.push(byteOffset)
    const objBytes = encodeLatin1(objStr)
    chunks.push(objBytes)
    byteOffset += objBytes.length
  }

  // Object 9: embedded ILA logo JPEG XObject
  offsets.push(byteOffset)
  const imgPrefixBytes = encodeLatin1(imageObjPrefix)
  const imgSuffixBytes = encodeLatin1(imageObjSuffix)
  chunks.push(imgPrefixBytes, logoBytes, imgSuffixBytes)
  byteOffset += imgPrefixBytes.length + logoBytes.length + imgSuffixBytes.length

  const xrefStart = byteOffset
  let xref = `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    xref += `${String(offset).padStart(10, '0')} 00000 n \n`
  }

  const trailer =
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info 8 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF\n`

  chunks.push(encodeLatin1(xref + trailer))
  return concatBytes(chunks)
}

/**
 * Generates a clean, editorial A4 PDF (English, Stripe-style typography & rules)
 * for either an Invoice or a Payment Receipt, with the official ILA hourglass logo.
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
  const itemTitle =
    maxAccounts > 0
      ? `${planTitle}, ${maxAccounts === 1 ? '1 broker account' : `${maxAccounts} broker accounts`}`
      : planTitle
  const actionLabel = resolveEnglishActionLabel(invoice.billing_action)
  const periodLabel = formatPeriodRangeEn(invoice.period_start, invoice.period_end)
  const receiptNumber = formatReceiptNumber(invoice.number)

  const issueDateLong = formatLongDateEn(invoice.created_at)
  const dueDateLong = formatLongDateEn(invoice.expires_at ?? invoice.created_at)
  const paidDateLong = formatLongDateEn(invoice.paid_at ?? invoice.created_at)

  const displayTotal = isFree
    ? '$0.00'
    : isCrypto
      ? `${formatUsdExact(invoice.total_usd_cents)} USDT`
      : hasIdrTotals
        ? formatIdrEn(grandTotalIDR)
        : formatUsdExact(invoice.total_usd_cents)

  // 1. Header: Title (left) + Official ILA Hourglass Logo (right)
  page.text(isReceipt ? 'Receipt' : 'Invoice', MARGIN_X, 66, 'F2', 22, COLOR.ink)

  const logoH = 54
  const logoW = (logoH * ILA_LOGO_PDF_WIDTH) / ILA_LOGO_PDF_HEIGHT
  page.image('Im1', RIGHT_X - logoW, 36, logoW, logoH)

  // 2. Document identifiers directly beneath title (tight, scannable)
  const metaRows: Array<{ label: string; value: string; boldValue?: boolean }> = isReceipt
    ? [
        { label: 'Invoice number', value: invoice.number, boldValue: true },
        { label: 'Receipt number', value: receiptNumber },
        { label: 'Date paid', value: paidDateLong },
      ]
    : [
        { label: 'Invoice number', value: invoice.number, boldValue: true },
        { label: 'Date of issue', value: issueDateLong },
        { label: 'Date due', value: dueDateLong },
        { label: 'Status', value: resolveEnglishStatusText(invoice.status) },
      ]

  let y = 94
  for (const row of metaRows) {
    page.text(row.label, MARGIN_X, y, 'F2', 9, COLOR.ink)
    page.text(row.value, MARGIN_X + 86, y, row.boldValue ? 'F2' : 'F1', 9, COLOR.ink)
    y += 14.5
  }

  // 3. Issuer (left) & Bill to (right, aligned with totals column)
  const partyTop = y + 20
  page.text('Imaginary Liquidity', MARGIN_X, partyTop, 'F2', 9.5, COLOR.ink)
  page.text('ilatrading.com', MARGIN_X, partyTop + 14.5, 'F1', 9, COLOR.body)
  page.text('support@ilatrading.com', MARGIN_X, partyTop + 28.5, 'F1', 9, COLOR.body)

  page.text('Bill to', TOTALS_X, partyTop, 'F2', 9.5, COLOR.ink)
  const customerName = customer?.name?.trim()
  const customerEmail = customer?.email?.trim()
  let billY = partyTop + 14.5
  if (customerName) {
    page.text(truncateText(customerName, 'F1', 9, RIGHT_X - TOTALS_X), TOTALS_X, billY, 'F1', 9, COLOR.body)
    billY += 14
  }
  page.text(
    truncateText(customerEmail || 'ILA Platform Member', 'F1', 9, RIGHT_X - TOTALS_X),
    TOTALS_X,
    billY,
    'F1',
    9,
    COLOR.body,
  )

  // 4. Primary Statement Headline (single most important fact)
  const headlineY = partyTop + 68
  let headline: string
  if (isReceipt || paid) {
    headline = `${displayTotal} paid on ${paidDateLong}`
  } else if (invoice.status.trim().toLowerCase() === 'pending') {
    headline = `${displayTotal} due ${dueDateLong}`
  } else if (invoice.status.trim().toLowerCase() === 'expired') {
    headline = `${displayTotal} expired on ${dueDateLong}`
  } else {
    headline = `${displayTotal} ${resolveEnglishStatusText(invoice.status).toLowerCase()}`
  }
  page.text(headline, MARGIN_X, headlineY, 'F2', 15.5, COLOR.ink)

  // 5. Line Items Table (open editorial table with crisp rules, zero boxes)
  const tableHeaderY = headlineY + 34
  const qtyColX = 412
  const unitColX = 476

  page.text('Description', MARGIN_X, tableHeaderY, 'F1', 8.5, COLOR.body)
  page.text('Qty', qtyColX, tableHeaderY, 'F1', 8.5, COLOR.body, 'right')
  page.text('Unit price', unitColX, tableHeaderY, 'F1', 8.5, COLOR.body, 'right')
  page.text('Amount', RIGHT_X, tableHeaderY, 'F1', 8.5, COLOR.body, 'right')
  page.line(MARGIN_X, tableHeaderY + 7, RIGHT_X, tableHeaderY + 7, COLOR.ruleStrong, 0.85)

  const itemY = tableHeaderY + 24
  page.text(
    truncateText(itemTitle, 'F1', 9.5, 320),
    MARGIN_X,
    itemY,
    'F1',
    9.5,
    COLOR.ink,
  )
  page.text('1', qtyColX, itemY, 'F1', 9.5, COLOR.ink, 'right')
  page.text(formatUsdExact(subtotalUsdCents), unitColX, itemY, 'F1', 9.5, COLOR.ink, 'right')
  page.text(formatUsdExact(subtotalUsdCents), RIGHT_X, itemY, 'F1', 9.5, COLOR.ink, 'right')

  const itemSubtitle = actionLabel ? `${actionLabel}, ${periodLabel}` : periodLabel
  page.text(
    truncateText(itemSubtitle, 'F1', 8.5, 340),
    MARGIN_X,
    itemY + 14,
    'F1',
    8.5,
    COLOR.muted,
  )

  const itemBottomY = itemY + 26
  page.line(MARGIN_X, itemBottomY, RIGHT_X, itemBottomY, COLOR.ruleLight, 0.6)

  // 6. Right-aligned Totals Stack (no background fill, crisp hairlines between rows)
  const totalRows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Subtotal', value: formatUsdExact(subtotalUsdCents) },
  ]

  if ((invoice.discount_usd_cents ?? 0) > 0) {
    totalRows.push({
      label: invoice.coupon_code ? `Promotion ${invoice.coupon_code}` : 'Promotion',
      value: formatUsdExact(-(invoice.discount_usd_cents ?? 0)),
    })
  }
  if ((invoice.proration_usd_cents ?? 0) > 0) {
    totalRows.push({
      label: 'Proration credit',
      value: formatUsdExact(-(invoice.proration_usd_cents ?? 0)),
    })
  }
  if ((invoice.credit_usd_cents ?? 0) > 0) {
    totalRows.push({
      label: 'Account credit',
      value: formatUsdExact(-(invoice.credit_usd_cents ?? 0)),
    })
  }

  if (hasIdrTotals) {
    totalRows.push({ label: 'Total in USD', value: formatUsdExact(invoice.total_usd_cents) })
    if ((invoice.fee_idr ?? 0) > 0) {
      totalRows.push({ label: 'Payment channel fee', value: formatIdrEn(invoice.fee_idr ?? 0) })
    }
    totalRows.push({ label: 'Total', value: formatIdrEn(grandTotalIDR) })
  } else {
    totalRows.push({ label: 'Total', value: displayTotal })
  }

  if (isReceipt) {
    totalRows.push({ label: 'Amount paid', value: displayTotal, bold: true })
  } else if (paid) {
    totalRows.push({ label: 'Amount paid', value: displayTotal })
    totalRows.push({ label: 'Amount due', value: '$0.00', bold: true })
  } else {
    totalRows.push({ label: 'Amount due', value: displayTotal, bold: true })
  }

  let sumY = itemBottomY + 18
  for (let i = 0; i < totalRows.length; i += 1) {
    const row = totalRows[i]!
    const font: PdfFont = row.bold ? 'F2' : 'F1'
    page.text(row.label, TOTALS_X, sumY, font, 9.2, COLOR.ink)
    page.text(row.value, RIGHT_X, sumY, font, 9.2, COLOR.ink, 'right')
    if (i < totalRows.length - 1) {
      page.line(TOTALS_X, sumY + 7, RIGHT_X, sumY + 7, COLOR.ruleLight, 0.6)
    }
    sumY += 20
  }

  // 7. Payment history (for Receipt or Paid Invoice) OR concise Payment notes (Unpaid Invoice)
  const history = resolvePaymentHistoryEntry(invoice, hasIdrTotals, grandTotalIDR, methodFallbackName)
  const sectionTop = sumY + 30

  if (isReceipt || paid) {
    page.text('Payment history', MARGIN_X, sectionTop, 'F2', 13, COLOR.ink)

    const histHeaderY = sectionTop + 26
    const dateColX = 252
    const amountColX = 418

    page.text('Payment method', MARGIN_X, histHeaderY, 'F1', 8.5, COLOR.body)
    page.text('Date', dateColX, histHeaderY, 'F1', 8.5, COLOR.body)
    page.text('Amount paid', amountColX, histHeaderY, 'F1', 8.5, COLOR.body, 'right')
    page.text('Receipt number', RIGHT_X, histHeaderY, 'F1', 8.5, COLOR.body, 'right')
    page.line(MARGIN_X, histHeaderY + 7, RIGHT_X, histHeaderY + 7, COLOR.ruleStrong, 0.85)

    const histRowY = histHeaderY + 23
    page.text(
      truncateText(history.method, 'F1', 9.2, 196),
      MARGIN_X,
      histRowY,
      'F1',
      9.2,
      COLOR.ink,
    )
    page.text(paidDateLong, dateColX, histRowY, 'F1', 9.2, COLOR.ink)
    page.text(displayTotal, amountColX, histRowY, 'F1', 9.2, COLOR.ink, 'right')
    page.text(receiptNumber, RIGHT_X, histRowY, 'F1', 9.2, COLOR.ink, 'right')

    let nextLineY = histRowY + 14
    if (history.detail) {
      const detailLines = wrapText(history.detail, 'F1', 8.2, 340)
      for (const line of detailLines) {
        page.text(line, MARGIN_X, nextLineY, 'F1', 8.2, COLOR.muted)
        nextLineY += 12
      }
    }
    page.line(MARGIN_X, nextLineY + 6, RIGHT_X, nextLineY + 6, COLOR.ruleLight, 0.6)
  } else {
    page.text('Payment instructions', MARGIN_X, sectionTop, 'F2', 12, COLOR.ink)
    page.line(MARGIN_X, sectionTop + 8, RIGHT_X, sectionTop + 8, COLOR.ruleStrong, 0.85)

    let noteY = sectionTop + 24
    page.text(`Payment method: ${history.method}`, MARGIN_X, noteY, 'F1', 9, COLOR.ink)
    noteY += 15

    const statusLower = invoice.status.trim().toLowerCase()
    const statusNote =
      statusLower === 'pending'
        ? `Please complete payment before ${dueDateLong} to activate your subscription.`
        : statusLower === 'refunded'
          ? 'This invoice has been refunded. Contact support@ilatrading.com for assistance.'
          : 'This invoice is closed and no longer payable. Start a new checkout in ILA Platform if needed.'

    for (const line of wrapText(statusNote, 'F1', 8.8, RIGHT_X - MARGIN_X)) {
      page.text(line, MARGIN_X, noteY, 'F1', 8.8, COLOR.muted)
      noteY += 13
    }
  }

  // 8. Minimal Official Footer
  const footerRuleY = PAGE_H - 54
  page.line(MARGIN_X, footerRuleY, RIGHT_X, footerRuleY, COLOR.ruleLight, 0.6)
  page.text(
    'Imaginary Liquidity, ilatrading.com',
    MARGIN_X,
    footerRuleY + 16,
    'F1',
    8,
    COLOR.muted,
  )
  page.text('Page 1 of 1', RIGHT_X, footerRuleY + 16, 'F1', 8, COLOR.muted, 'right')

  const docTitle = isReceipt
    ? `Imaginary Liquidity Receipt ${receiptNumber}`
    : `Imaginary Liquidity Invoice ${invoice.number}`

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
