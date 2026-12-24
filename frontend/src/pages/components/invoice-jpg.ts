import { formatIDR, formatInvoice, formatUSD } from '@/features/admin/lib/format'
import { tierLabel, tierMaxAccounts } from '@/lib/tier'
import type { TimePair } from '@/types/api'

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
  total_idr: number
  fee_idr: number
  status: string
  coupon_code?: string
  payment_method?: string
  created_at?: TimePair
  paid_at?: TimePair | null
  expires_at?: TimePair
}

export type InvoiceCustomerInfo = {
  name?: string | null
  email?: string | null
}

const KNOWN_METHOD_NAMES: Record<string, string> = {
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

/** Menentukan label metode pembayaran yang akurat untuk invoice $0 gratis, fiat, maupun crypto. */
export function resolveInvoiceMethodLabel(
  invoice: Pick<
    InvoiceDocumentData,
    'total_usd_cents' | 'coupon_code' | 'credit_usd_cents' | 'payment_method' | 'rail' | 'payable_currency'
  >,
  fallbackName?: string,
): string {
  if (invoice.total_usd_cents === 0) {
    if (invoice.coupon_code) return 'Voucher Promo'
    if ((invoice.credit_usd_cents ?? 0) > 0) return 'Saldo Kredit'
    return 'Aktivasi Gratis'
  }
  const code = (invoice.payment_method ?? '').trim().toUpperCase()
  if (code && KNOWN_METHOD_NAMES[code]) {
    return KNOWN_METHOD_NAMES[code]
  }
  if (fallbackName && fallbackName.trim()) {
    return fallbackName.trim()
  }
  if (invoice.rail === 'crypto' || invoice.payable_currency === 'USD') {
    return 'USDT BEP20'
  }
  return invoice.payment_method?.trim() || 'Transfer Online'
}

export function resolveInvoiceStatusMeta(status: string): {
  label: string
  bg: string
  border: string
  text: string
} {
  switch (status.toLowerCase()) {
    case 'paid':
      return { label: 'LUNAS', bg: '#ECFDF5', border: '#A7F3D0', text: '#047857' }
    case 'pending':
      return { label: 'MENUNGGU PEMBAYARAN', bg: '#FFFBEB', border: '#FDE68A', text: '#B45309' }
    case 'expired':
      return { label: 'KEDALUWARSA', bg: '#F8FAFC', border: '#CBD5E1', text: '#475569' }
    case 'cancelled':
      return { label: 'DIBATALKAN', bg: '#FEF2F2', border: '#FECACA', text: '#B91C1C' }
    default:
      return { label: status.toUpperCase() || 'DIPROSES', bg: '#F8FAFC', border: '#CBD5E1', text: '#334155' }
  }
}

export function resolveBillingActionLabel(action?: string): string {
  switch ((action ?? '').toLowerCase()) {
    case 'upgrade':
      return 'Upgrade paket'
    case 'extend':
      return 'Perpanjangan 30 hari'
    case 'downgrade':
      return 'Perubahan paket'
    default:
      return 'Langganan bulanan · 30 hari'
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): number {
  const words = text.split(' ')
  let line = ''
  let currentY = y
  for (const word of words) {
    const testLine = line ? `${line} ${word}` : word
    if (ctx.measureText(testLine).width > maxWidth && line) {
      ctx.fillText(line, x, currentY)
      line = word
      currentY += lineHeight
    } else {
      line = testLine
    }
  }
  if (line) {
    ctx.fillText(line, x, currentY)
    currentY += lineHeight
  }
  return currentY
}

/**
 * Merender dokumen invoice bergaya Stripe/Midtrans ke HTML5 Canvas 2D dan mengembalikan data URL JPG.
 * Tanpa dependensi eksternal agar bundel tetap ringan dan rendering konsisten di semua browser.
 */
export function renderInvoiceJpgDataUrl(
  invoice: InvoiceDocumentData,
  customer?: InvoiceCustomerInfo,
  methodFallbackName?: string,
): string | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const width = 1200
  const height = 1600
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const FONT_SANS = 'Inter, "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif'
  const FONT_MONO = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace'
  const PAD = 84
  const CONTENT_W = width - PAD * 2

  const isFree = invoice.total_usd_cents === 0
  const isCrypto = !isFree && (invoice.rail === 'crypto' || invoice.payable_currency === 'USD')
  const planName = tierLabel(invoice.plan_code)
  const maxAccounts = tierMaxAccounts(invoice.plan_code)
  const methodLabel = resolveInvoiceMethodLabel(invoice, methodFallbackName)
  const statusMeta = resolveInvoiceStatusMeta(invoice.status)
  const subtotalUsdCents =
    invoice.amount_usd_cents && invoice.amount_usd_cents > 0
      ? invoice.amount_usd_cents
      : invoice.total_usd_cents + (invoice.discount_usd_cents ?? 0) + (invoice.proration_usd_cents ?? 0) + (invoice.credit_usd_cents ?? 0)
  const grandTotalIDR = (invoice.total_idr ?? 0) + (invoice.fee_idr ?? 0)

  // 1. Latar putih bersih + garis aksen atas
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = '#0F172A'
  ctx.fillRect(0, 0, width, 12)

  // 2. Header Brand (kiri) & Identitas Invoice (kanan)
  let y = 76
  drawRoundedRect(ctx, PAD, y, 54, 54, 14)
  ctx.fillStyle = '#0F172A'
  ctx.fill()

  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 24px ${FONT_SANS}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('ILA', PAD + 27, y + 28)

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#0F172A'
  ctx.font = `700 28px ${FONT_SANS}`
  ctx.fillText('ILA PLATFORM', PAD + 70, y + 2)

  ctx.fillStyle = '#64748B'
  ctx.font = `500 16px ${FONT_SANS}`
  ctx.fillText('Imaginary Liquidity · ilatrading.com', PAD + 70, y + 34)

  // Sisi kanan header: INVOICE + nomor + status pill
  ctx.textAlign = 'right'
  ctx.fillStyle = '#64748B'
  ctx.font = `700 14px ${FONT_SANS}`
  ctx.fillText('INVOICE', width - PAD, y)

  ctx.fillStyle = '#0F172A'
  ctx.font = `700 24px ${FONT_MONO}`
  ctx.fillText(`#${invoice.number}`, width - PAD, y + 22)

  // Pill status
  ctx.font = `700 13px ${FONT_SANS}`
  const pillTextW = ctx.measureText(statusMeta.label).width
  const pillW = pillTextW + 32
  const pillH = 32
  const pillX = width - PAD - pillW
  const pillY = y + 60
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 999)
  ctx.fillStyle = statusMeta.bg
  ctx.fill()
  ctx.strokeStyle = statusMeta.border
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = statusMeta.text
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(statusMeta.label, pillX + pillW / 2, pillY + pillH / 2 + 0.5)

  // Hairline pembatas header
  y = 200
  ctx.strokeStyle = '#E2E8F0'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(PAD, y)
  ctx.lineTo(width - PAD, y)
  ctx.stroke()

  // 3. Grid Metadata 2 Kolom (Ditagihkan Kepada vs Detail Pembayaran)
  y = 236
  const colMid = PAD + CONTENT_W * 0.52

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#64748B'
  ctx.font = `700 13px ${FONT_SANS}`
  ctx.fillText('DITAGIHKAN KEPADA', PAD, y)

  ctx.fillStyle = '#0F172A'
  ctx.font = `700 22px ${FONT_SANS}`
  const custName = customer?.name?.trim() || 'Pelanggan ILA Platform'
  ctx.fillText(custName, PAD, y + 28, CONTENT_W * 0.46)

  ctx.fillStyle = '#475569'
  ctx.font = `400 17px ${FONT_SANS}`
  const custEmail = customer?.email?.trim() || '-'
  ctx.fillText(custEmail, PAD, y + 60, CONTENT_W * 0.46)

  ctx.fillStyle = '#94A3B8'
  ctx.font = `400 15px ${FONT_SANS}`
  ctx.fillText('Penerbit: Imaginary Liquidity · ILA Platform', PAD, y + 96)

  // Kolom kanan: tabel kecil metadata
  const metaRows: [string, string][] = []
  if (invoice.created_at?.wib) {
    metaRows.push(['Tanggal Terbit', `${formatInvoice(invoice.created_at.wib)} WIB`])
  }
  if (invoice.status === 'paid' && invoice.paid_at?.wib) {
    metaRows.push(['Tanggal Dibayar', `${formatInvoice(invoice.paid_at.wib)} WIB`])
  } else if (invoice.expires_at?.wib) {
    metaRows.push(['Batas Pembayaran', `${formatInvoice(invoice.expires_at.wib)} WIB`])
  }
  metaRows.push(['Metode Pembayaran', methodLabel])
  if (invoice.coupon_code) {
    metaRows.push(['Kode Voucher', invoice.coupon_code.toUpperCase()])
  }

  let metaY = y
  for (const [k, v] of metaRows) {
    ctx.textAlign = 'left'
    ctx.fillStyle = '#64748B'
    ctx.font = `500 15px ${FONT_SANS}`
    ctx.fillText(k, colMid, metaY)

    ctx.textAlign = 'right'
    ctx.fillStyle = '#0F172A'
    ctx.font = `600 15px ${FONT_SANS}`
    ctx.fillText(v, width - PAD, metaY, CONTENT_W * 0.28)
    metaY += 32
  }

  // 4. Tabel Rincian Item (Stripe/Midtrans style)
  y = Math.max(y + 158, metaY + 34)

  // Header baris tabel
  drawRoundedRect(ctx, PAD, y, CONTENT_W, 48, 10)
  ctx.fillStyle = '#F8FAFC'
  ctx.fill()
  ctx.strokeStyle = '#E2E8F0'
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#64748B'
  ctx.font = `700 13px ${FONT_SANS}`
  ctx.textAlign = 'left'
  ctx.fillText('DESKRIPSI LAYANAN', PAD + 22, y + 24)
  ctx.textAlign = 'right'
  ctx.fillText('PERIODE', width - PAD - 220, y + 24)
  ctx.fillText('JUMLAH', width - PAD - 22, y + 24)

  // Baris utama paket
  y += 72
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#0F172A'
  ctx.font = `700 20px ${FONT_SANS}`
  ctx.fillText(`Paket ILA ${planName}`, PAD + 22, y)

  ctx.fillStyle = '#64748B'
  ctx.font = `400 15px ${FONT_SANS}`
  const subDesc =
    maxAccounts > 0
      ? `${resolveBillingActionLabel(invoice.billing_action)} · ${maxAccounts} akun broker aktif`
      : resolveBillingActionLabel(invoice.billing_action)
  ctx.fillText(subDesc, PAD + 22, y + 30)

  ctx.textAlign = 'right'
  ctx.fillStyle = '#475569'
  ctx.font = `500 16px ${FONT_SANS}`
  ctx.fillText('30 Hari', width - PAD - 220, y + 4)

  ctx.fillStyle = '#0F172A'
  ctx.font = `700 18px ${FONT_MONO}`
  ctx.fillText(formatUSD(subtotalUsdCents), width - PAD - 22, y + 3)

  y += 74
  ctx.strokeStyle = '#E2E8F0'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(PAD, y)
  ctx.lineTo(width - PAD, y)
  ctx.stroke()

  // Baris potongan jika ada
  const adjustments: { title: string; subtitle: string; amount: string }[] = []
  if ((invoice.proration_usd_cents ?? 0) > 0) {
    adjustments.push({
      title: 'Potongan sisa paket',
      subtitle: 'Sisa masa aktif paket sebelumnya',
      amount: `- ${formatUSD(invoice.proration_usd_cents!)}`,
    })
  }
  if ((invoice.discount_usd_cents ?? 0) > 0) {
    adjustments.push({
      title: invoice.coupon_code ? `Diskon Voucher ${invoice.coupon_code.toUpperCase()}` : 'Diskon Promo',
      subtitle: isFree ? 'Potongan penuh 100%' : 'Potongan kode voucher',
      amount: `- ${formatUSD(invoice.discount_usd_cents!)}`,
    })
  }
  if ((invoice.credit_usd_cents ?? 0) > 0) {
    adjustments.push({
      title: 'Saldo Kredit',
      subtitle: 'Penggunaan saldo kredit akun',
      amount: `- ${formatUSD(invoice.credit_usd_cents!)}`,
    })
  }

  for (const adj of adjustments) {
    y += 22
    ctx.textAlign = 'left'
    ctx.fillStyle = '#047857'
    ctx.font = `600 17px ${FONT_SANS}`
    ctx.fillText(adj.title, PAD + 22, y)

    ctx.fillStyle = '#64748B'
    ctx.font = `400 14px ${FONT_SANS}`
    ctx.fillText(adj.subtitle, PAD + 22, y + 25)

    ctx.textAlign = 'right'
    ctx.fillStyle = '#047857'
    ctx.font = `600 17px ${FONT_MONO}`
    ctx.fillText(adj.amount, width - PAD - 22, y + 4)

    y += 62
    ctx.strokeStyle = '#F1F5F9'
    ctx.beginPath()
    ctx.moveTo(PAD, y)
    ctx.lineTo(width - PAD, y)
    ctx.stroke()
  }

  // 5. Ringkasan Total (Rata kanan gaya Stripe)
  y += 38
  const sumX = PAD + CONTENT_W * 0.48
  const sumW = width - PAD - sumX

  const summaryRows: { label: string; value: string; muted?: boolean; emerald?: boolean }[] = [
    { label: 'Total Tagihan USD', value: formatUSD(invoice.total_usd_cents) },
  ]
  if (!isFree && !isCrypto) {
    if (invoice.fx_rate && invoice.fx_rate > 0) {
      summaryRows.push({
        label: 'Kurs Konversi',
        value: `1 USD = ${formatIDR(Math.round(invoice.fx_rate))}`,
        muted: true,
      })
    }
    summaryRows.push({
      label: 'Subtotal Rupiah',
      value: formatIDR(invoice.total_idr),
    })
    if ((invoice.fee_idr ?? 0) > 0) {
      summaryRows.push({
        label: 'Biaya Layanan',
        value: formatIDR(invoice.fee_idr),
        muted: true,
      })
    }
  } else if (isCrypto) {
    summaryRows.push({
      label: 'Jaringan Pembayaran',
      value: 'USDT · BEP20',
      muted: true,
    })
  } else if (isFree) {
    summaryRows.push({
      label: 'Biaya Pembayaran',
      value: 'Gratis',
      emerald: true,
    })
  }

  for (const row of summaryRows) {
    ctx.textAlign = 'left'
    ctx.fillStyle = row.muted ? '#64748B' : '#334155'
    ctx.font = `500 16px ${FONT_SANS}`
    ctx.fillText(row.label, sumX, y)

    ctx.textAlign = 'right'
    ctx.fillStyle = row.emerald ? '#047857' : row.muted ? '#475569' : '#0F172A'
    ctx.font = `600 16px ${FONT_MONO}`
    ctx.fillText(row.value, width - PAD, y)
    y += 34
  }

  // Kotak Total Akhir
  y += 14
  const totalBoxH = 82
  drawRoundedRect(ctx, sumX - 18, y, sumW + 18, totalBoxH, 14)
  ctx.fillStyle = isFree ? '#ECFDF5' : '#0F172A'
  ctx.fill()
  if (isFree) {
    ctx.strokeStyle = '#A7F3D0'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  const grandLabel = invoice.status === 'paid' ? 'TOTAL DIBAYAR' : 'TOTAL TAGIHAN'
  const grandValue = isFree
    ? '$0 · Gratis'
    : isCrypto
      ? `${formatUSD(invoice.total_usd_cents)} USDT`
      : formatIDR(grandTotalIDR)

  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = isFree ? '#047857' : '#CBD5E1'
  ctx.font = `700 13px ${FONT_SANS}`
  ctx.fillText(grandLabel, sumX + 6, y + totalBoxH / 2)

  ctx.textAlign = 'right'
  ctx.fillStyle = isFree ? '#065F46' : '#FFFFFF'
  ctx.font = `700 28px ${FONT_MONO}`
  ctx.fillText(grandValue, width - PAD - 20, y + totalBoxH / 2)

  // 6. Catatan & Footer Resmi di bagian bawah lembar
  const footerY = height - 188
  ctx.strokeStyle = '#E2E8F0'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(PAD, footerY)
  ctx.lineTo(width - PAD, footerY)
  ctx.stroke()

  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#0F172A'
  ctx.font = `600 15px ${FONT_SANS}`
  ctx.fillText('Catatan Transaksi', PAD, footerY + 26)

  ctx.fillStyle = '#64748B'
  ctx.font = `400 14px ${FONT_SANS}`
  drawWrappedText(
    ctx,
    'Invoice ini diterbitkan secara elektronik oleh Imaginary Liquidity melalui sistem ILA Platform dan berlaku sebagai bukti transaksi resmi tanpa tanda tangan basah.',
    PAD,
    footerY + 52,
    CONTENT_W * 0.64,
    22,
  )

  ctx.textAlign = 'right'
  ctx.fillStyle = '#0F172A'
  ctx.font = `600 15px ${FONT_SANS}`
  ctx.fillText('Imaginary Liquidity · ILA Platform', width - PAD, footerY + 26)

  ctx.fillStyle = '#64748B'
  ctx.font = `400 14px ${FONT_SANS}`
  ctx.fillText('https://ilatrading.com', width - PAD, footerY + 52)
  ctx.fillText('Bantuan: menu Laporkan Bug di dashboard', width - PAD, footerY + 74)

  return canvas.toDataURL('image/jpeg', 0.95)
}

/** Mengunduh file JPG invoice (`invoice-{number}.jpg`) langsung di browser pengguna. */
export function downloadInvoiceJpg(
  invoice: InvoiceDocumentData,
  customer?: InvoiceCustomerInfo,
  methodFallbackName?: string,
): boolean {
  const dataUrl = renderInvoiceJpgDataUrl(invoice, customer, methodFallbackName)
  if (!dataUrl) return false
  const anchor = document.createElement('a')
  anchor.href = dataUrl
  anchor.download = `invoice-${invoice.number}.jpg`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  return true
}
