import { formatIDR, formatUSD } from '@/features/admin/lib/format'
import type { TimePair } from '@/types/api'

export type PaymentCategory = 'qris' | 'va' | 'ewallet' | 'crypto'

export type PaymentMethodOption = {
  code: string
  name: string
  category: PaymentCategory
  rail?: 'fiat' | 'crypto'
  currency?: string
  description: string
  fee_idr: number
  fee_by_customer: boolean
  image_url?: string
}

export type CheckoutInvoiceState = {
  number: string
  plan_code?: string
  rail?: 'fiat' | 'crypto' | string
  payable_currency?: string
  total_usd_cents: number
  fx_rate?: number
  total_idr: number
  fee_idr: number
  status: string
  payment_method?: string
  reference?: string
  payment_url?: string
  va_number?: string
  qr_string?: string
  expires_at?: TimePair
  paid_at?: TimePair | null
}

/** Daftar 5 channel Duitku aktif (QRIS + 4 VA); fallback saat API metode belum menjawab. */
export const FALLBACK_PAYMENT_METHODS: PaymentMethodOption[] = [
  {
    code: 'SP',
    name: 'QRIS (ShopeePay)',
    category: 'qris',
    description: 'Scan dari semua e-wallet (DANA, ShopeePay, GoPay, OVO) & m-banking',
    fee_idr: 0,
    fee_by_customer: false,
  },
  {
    code: 'BC',
    name: 'BCA Virtual Account',
    category: 'va',
    description: 'Transfer otomatis via myBCA, BCA mobile, atau ATM BCA',
    fee_idr: 0,
    fee_by_customer: true,
  },
  {
    code: 'BR',
    name: 'BRI Virtual Account (BRIVA)',
    category: 'va',
    description: 'Transfer otomatis via BRImo atau ATM BRI',
    fee_idr: 0,
    fee_by_customer: true,
  },
  {
    code: 'BV',
    name: 'BSI Virtual Account',
    category: 'va',
    description: 'Transfer otomatis via BYOND / BSI Mobile atau ATM BSI',
    fee_idr: 0,
    fee_by_customer: true,
  },
  {
    code: 'M2',
    name: 'Mandiri Virtual Account',
    category: 'va',
    description: "Transfer otomatis via Livin' by Mandiri atau ATM Mandiri",
    fee_idr: 0,
    fee_by_customer: true,
  },
]

export const PAYMENT_CATEGORIES: { id: PaymentCategory; label: string }[] = [
  { id: 'qris', label: 'QRIS (Rupiah)' },
  { id: 'va', label: 'Transfer Bank — Virtual Account (Rupiah)' },
  { id: 'ewallet', label: 'E-Wallet (Rupiah)' },
  { id: 'crypto', label: 'Crypto (USDT BEP20)' },
]

export function getCategoryLabel(category: PaymentCategory): string {
  if (category === 'qris') return 'QRIS'
  if (category === 'ewallet') return 'E-Wallet'
  if (category === 'crypto') return 'Crypto (USDT)'
  return 'Virtual Account'
}

export function getChannelShortLabel(code?: string): string {
  switch ((code ?? '').toUpperCase()) {
    case 'SP':
      return 'QRIS'
    case 'BC':
      return 'BCA'
    case 'BR':
      return 'BRI'
    case 'BV':
      return 'BSI'
    case 'M2':
      return 'MDR'
    case 'DA':
      return 'DANA'
    case 'SA':
      return 'SPAY'
    case 'CRYPTO_USDT_BEP20':
    case 'USDT_BEP20':
    case 'USDT':
      return 'USDT'
    default:
      return (code ?? 'PAY').toUpperCase().slice(0, 4)
  }
}

export function formatFeeDisplay(method: PaymentMethodOption): { label: string; isFree: boolean } {
  if (method.category === 'crypto' || method.rail === 'crypto') {
    return { label: 'Network fee (BEP20)', isFree: false }
  }
  if (!method.fee_by_customer) {
    return { label: 'Gratis biaya layanan', isFree: true }
  }
  if (method.fee_idr > 0) {
    return { label: `+ ${formatIDR(method.fee_idr)}`, isFree: false }
  }
  return { label: 'Biaya layanan pembeli', isFree: false }
}

/** Menghitung estimasi IDR bulat kelipatan Rp 500 dari sen USD & kurs USD->IDR. */
export function estimateIDRFromUSDCents(usdCents: number, fxRate?: number): number {
  if (!usdCents || usdCents <= 0 || !fxRate || fxRate <= 0) return 0
  const raw = (usdCents * fxRate) / 100
  const rounded = Math.round(raw / 500) * 500
  return rounded > 0 ? rounded : 500
}

export function formatCountdown(ms: number): string {
  if (ms <= 0) return '00:00:00'
  const totalSeconds = Math.floor(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':')
}

export function getPaymentSteps(methodCode?: string, category?: PaymentCategory): string[] {
  const code = (methodCode ?? '').toUpperCase()
  if (code === 'SP' || category === 'qris') {
    return [
      "Buka aplikasi e-wallet atau m-banking yang mendukung QRIS (ShopeePay, DANA, GoPay, OVO, BCA mobile, BRImo, Livin', BYOND).",
      'Pilih menu Scan / Bayar QRIS, lalu pindai kode QR di atas (atau unggah hasil unduhan QR).',
      'Periksa nama merchant dan nominal pembayaran, lalu konfirmasi transaksi.',
      'Halaman ini akan otomatis berubah menjadi Lunas begitu pembayaran diterima.',
    ]
  }
  if (code === 'BC') {
    return [
      'Buka aplikasi BCA mobile (m-BCA) atau myBCA.',
      'Pilih menu Transfer lalu pilih BCA Virtual Account.',
      'Masukkan nomor Virtual Account di atas dan periksa detail tagihan.',
      'Masukkan PIN Anda untuk konfirmasi; paket aktif otomatis dalam hitungan detik.',
    ]
  }
  if (code === 'BR') {
    return [
      'Buka aplikasi BRImo atau ATM BRI.',
      'Pilih menu BRIVA lalu masukkan nomor Virtual Account di atas.',
      'Pastikan nama tagihan dan nominal pembayaran sudah sesuai.',
      'Konfirmasi dengan PIN BRImo Anda; status tagihan diperbarui otomatis.',
    ]
  }
  if (code === 'BV') {
    return [
      'Buka aplikasi BYOND by BSI / BSI Mobile.',
      'Pilih menu Bayar / Virtual Account, lalu masukkan nomor Virtual Account di atas.',
      'Periksa nominal pembayaran dan konfirmasi dengan PIN Anda.',
      'Status pembayaran diperbarui otomatis begitu transfer berhasil.',
    ]
  }
  if (code === 'M2') {
    return [
      "Buka aplikasi Livin' by Mandiri atau ATM Mandiri.",
      'Pilih menu Bayar / Multipayment lalu masukkan nomor Virtual Account di atas.',
      'Pastikan detail tagihan dan nominal sudah sesuai, lalu konfirmasi transaksi.',
      'Paket akan aktif otomatis begitu konfirmasi diterima sistem.',
    ]
  }
  if (code === 'CRYPTO_USDT_BEP20' || code === 'USDT_BEP20' || code === 'USDT' || category === 'crypto') {
    return [
      'Klik tombol "Bayar dengan Crypto (OxaPay)" untuk membuka halaman invoice resmi OxaPay.',
      'Pilih aset USDT pada jaringan BNB Smart Chain (BEP20) dan kirim sesuai nominal yang tertera.',
      'Tunggu konfirmasi jaringan blockchain (±15–60 detik); biaya jaringan ditanggung pengirim.',
      'Setelah selesai, kembali ke halaman ini — paket Anda akan aktif otomatis begitu konfirmasi diterima.',
    ]
  }
  if (code === 'DA' || code === 'SA' || category === 'ewallet') {
    const appName = code === 'DA' ? 'DANA' : code === 'SA' ? 'ShopeePay' : 'e-wallet'
    return [
      `Klik tombol "Lanjutkan ke ${appName}" untuk membuka halaman otorisasi pembayaran.`,
      `Masuk ke akun ${appName} Anda, periksa nominal, dan masukkan PIN.`,
      'Setelah selesai, kembali ke halaman ini — status tagihan akan otomatis berubah menjadi Lunas.',
    ]
  }
  return [
    'Selesaikan pembayaran sesuai instruksi kanal yang Anda pilih.',
    'Pastikan nominal transfer sesuai hingga digit terakhir.',
    'Status tagihan akan otomatis diperbarui setelah pembayaran diverifikasi.',
  ]
}

/** Mengunduh bukti pembayaran sederhana langsung di perangkat, tanpa endpoint tambahan. */
export function downloadReceipt(
  invoice: CheckoutInvoiceState,
  planName: string,
  methodName: string,
  paidAt?: string,
) {
  const isCrypto = invoice.rail === 'crypto' || invoice.payable_currency === 'USD'
  const grandTotalIDR = invoice.total_idr + (invoice.fee_idr ?? 0)
  const amountLines = isCrypto
    ? [`Total Dibayar    : ${formatUSD(invoice.total_usd_cents)} (USDT BEP20)`]
    : [
        `Harga Paket      : ${formatUSD(invoice.total_usd_cents)}`,
        ...(invoice.fx_rate ? [`Kurs Snapshot    : 1 USD = ${formatIDR(Math.round(invoice.fx_rate))}`] : []),
        `Subtotal Rupiah  : ${formatIDR(invoice.total_idr)}`,
        ...(invoice.fee_idr > 0 ? [`Biaya Layanan    : ${formatIDR(invoice.fee_idr)}`] : []),
        `Total Dibayar    : ${formatIDR(grandTotalIDR)}`,
      ]
  const lines = [
    'ILA PLATFORM — BUKTI PEMBAYARAN',
    '----------------------------------------',
    `No. Invoice      : ${invoice.number}`,
    `Paket            : ${planName}`,
    `Metode Bayar     : ${methodName}`,
    `Status           : LUNAS`,
    `Tanggal          : ${paidAt ?? '-'}`,
    ...amountLines,
    '----------------------------------------',
    'Bukti pembayaran sah dan tercatat pada sistem ILA Platform.',
  ]
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `bukti-${invoice.number}.txt`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}
