import { formatIDR } from '@/features/admin/lib/format'
import {
  downloadInvoicePdf,
  downloadReceiptPdf,
  isInvoicePaid,
  type InvoiceCustomerInfo,
} from '@/lib/invoice-pdf'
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
  gateway?: string
  gateway_ref?: string
  payment_method?: string
  reference?: string
  payment_url?: string
  va_number?: string
  qr_string?: string
  period_start?: TimePair | null
  period_end?: TimePair | null
  created_at?: TimePair
  expires_at?: TimePair
  paid_at?: TimePair | null
}

/** Daftar 5 channel Duitku aktif (QRIS + 4 VA); fallback saat API metode belum menjawab. */
export const FALLBACK_PAYMENT_METHODS: PaymentMethodOption[] = [
  {
    code: 'SP',
    name: 'QRIS',
    category: 'qris',
    description: 'Scan lewat e-wallet atau m-banking',
    fee_idr: 0,
    fee_by_customer: false,
  },
  {
    code: 'BC',
    name: 'BCA Virtual Account',
    category: 'va',
    description: 'Transfer via myBCA, BCA mobile, atau ATM BCA',
    fee_idr: 0,
    fee_by_customer: true,
  },
  {
    code: 'BR',
    name: 'BRI Virtual Account',
    category: 'va',
    description: 'Transfer via BRImo atau ATM BRI',
    fee_idr: 0,
    fee_by_customer: true,
  },
  {
    code: 'BV',
    name: 'BSI Virtual Account',
    category: 'va',
    description: 'Transfer via BYOND atau ATM BSI',
    fee_idr: 0,
    fee_by_customer: true,
  },
  {
    code: 'M2',
    name: 'Mandiri Virtual Account',
    category: 'va',
    description: "Transfer via Livin' atau ATM Mandiri",
    fee_idr: 0,
    fee_by_customer: true,
  },
]

export const PAYMENT_CATEGORIES: { id: PaymentCategory; label: string }[] = [
  { id: 'qris', label: 'QRIS' },
  { id: 'va', label: 'Virtual Account' },
  { id: 'ewallet', label: 'E-Wallet' },
  { id: 'crypto', label: 'Crypto · USDT' },
]

export function getCategoryLabel(category: PaymentCategory): string {
  if (category === 'qris') return 'QRIS'
  if (category === 'ewallet') return 'E-Wallet'
  if (category === 'crypto') return 'USDT BEP20'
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
    return { label: 'Network fee', isFree: false }
  }
  if (!method.fee_by_customer) {
    return { label: 'Gratis', isFree: true }
  }
  if (method.fee_idr > 0) {
    return { label: `+${formatIDR(method.fee_idr)}`, isFree: false }
  }
  return { label: 'Biaya bank', isFree: false }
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
      "Buka e-wallet atau m-banking yang mendukung QRIS seperti DANA, ShopeePay, GoPay, OVO, BCA mobile, BRImo, atau Livin'.",
      'Pilih menu Scan QRIS lalu pindai kode QR di atas, atau unggah gambar QR yang telah diunduh.',
      'Periksa nama merchant dan nominal tagihan, lalu konfirmasi pembayaran.',
      'Status invoice akan otomatis berubah menjadi Lunas begitu dana diterima.',
    ]
  }
  if (code === 'BC') {
    return [
      'Buka aplikasi BCA mobile atau myBCA.',
      'Pilih menu Transfer lalu pilih BCA Virtual Account.',
      'Masukkan nomor Virtual Account di atas dan periksa detail tagihan.',
      'Masukkan PIN untuk konfirmasi. Paket aktif otomatis setelah pembayaran terverifikasi.',
    ]
  }
  if (code === 'BR') {
    return [
      'Buka aplikasi BRImo atau ATM BRI.',
      'Pilih menu BRIVA lalu masukkan nomor Virtual Account di atas.',
      'Pastikan nama tagihan dan nominal pembayaran sudah sesuai.',
      'Konfirmasi dengan PIN BRImo Anda. Status tagihan diperbarui otomatis.',
    ]
  }
  if (code === 'BV') {
    return [
      'Buka aplikasi BYOND by BSI atau BSI Mobile.',
      'Pilih menu Bayar lalu Virtual Account, kemudian masukkan nomor di atas.',
      'Periksa nominal pembayaran dan konfirmasi dengan PIN Anda.',
      'Status pembayaran diperbarui otomatis begitu transfer berhasil.',
    ]
  }
  if (code === 'M2') {
    return [
      "Buka aplikasi Livin' by Mandiri atau ATM Mandiri.",
      'Pilih menu Bayar lalu Multipayment, kemudian masukkan nomor Virtual Account di atas.',
      'Pastikan detail tagihan dan nominal sudah sesuai, lalu konfirmasi transaksi.',
      'Paket akan aktif otomatis begitu konfirmasi diterima sistem.',
    ]
  }
  if (code === 'CRYPTO_USDT_BEP20' || code === 'USDT_BEP20' || code === 'USDT' || category === 'crypto') {
    return [
      'Buka halaman pembayaran OxaPay lewat tombol di atas.',
      'Pilih aset USDT pada jaringan BNB Smart Chain BEP20 dan kirim sesuai nominal.',
      'Tunggu konfirmasi blockchain sekitar 15 sampai 60 detik. Biaya jaringan ditanggung pengirim.',
      'Kembali ke halaman ini setelah selesai. Paket aktif otomatis setelah konfirmasi diterima.',
    ]
  }
  if (code === 'DA' || code === 'SA' || category === 'ewallet') {
    const appName = code === 'DA' ? 'DANA' : code === 'SA' ? 'ShopeePay' : 'e-wallet'
    return [
      `Klik tombol Lanjutkan ke ${appName} untuk membuka halaman otorisasi pembayaran.`,
      `Masuk ke akun ${appName}, periksa nominal, lalu masukkan PIN.`,
      'Kembali ke halaman ini setelah selesai. Status tagihan akan otomatis berubah menjadi Lunas.',
    ]
  }
  return [
    'Selesaikan pembayaran sesuai instruksi kanal yang Anda pilih.',
    'Pastikan nominal transfer sesuai hingga digit terakhir.',
    'Status tagihan akan otomatis diperbarui setelah pembayaran diverifikasi.',
  ]
}

/** Mengunduh invoice visual bergaya Stripe/Midtrans dalam format JPG. */
export function downloadReceipt(
  invoice: CheckoutInvoiceState,
  _planName: string,
  methodName: string,
  _paidAt?: string,
  customer?: InvoiceCustomerInfo,
) {
  const doc = {
    ...invoice,
    gateway_ref: invoice.gateway_ref || invoice.reference,
  }
  if (isInvoicePaid(invoice.status)) {
    downloadReceiptPdf(doc, customer, methodName)
    return
  }
  downloadInvoicePdf(doc, customer, methodName)
}
