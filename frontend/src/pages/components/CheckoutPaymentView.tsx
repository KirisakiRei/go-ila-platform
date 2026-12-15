import { Link } from 'react-router-dom'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react'
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui'
import { formatIDR, formatUSD } from '@/features/admin/lib/format'
import { cn } from '@/lib/utils'
import {
  downloadReceipt,
  formatCountdown,
  getCategoryLabel,
  getPaymentSteps,
  type CheckoutInvoiceState,
  type PaymentMethodOption,
} from '@/pages/components/checkout-payment'
import { resolveInvoiceMethodLabel, type InvoiceCustomerInfo } from '@/pages/components/invoice-jpg'
import { PaymentChannelBadge, QrisCanvas } from '@/pages/components/QrisCanvas'

type CheckoutPaymentViewProps = {
  mode: 'pending' | 'receipt' | 'expired'
  invoice: CheckoutInvoiceState
  invoiceMethod: PaymentMethodOption
  planName: string
  customer?: InvoiceCustomerInfo
  remainingMs: number
  paidAtLabel: string
  copied: boolean
  isCheckingStatus: boolean
  onCopy: (text: string) => void
  onCheckStatus: () => void
  onResetInvoice: () => void
}

/** Tampilan desktop langkah pembayaran (Menunggu Pembayaran, Bukti Lunas/Aktivasi Gratis, atau Kedaluwarsa). */
export function CheckoutPaymentView({
  mode,
  invoice,
  invoiceMethod,
  planName,
  customer,
  remainingMs,
  paidAtLabel,
  copied,
  isCheckingStatus,
  onCopy,
  onCheckStatus,
  onResetInvoice,
}: CheckoutPaymentViewProps) {
  const isFreeInvoice = invoice.total_usd_cents === 0
  const isCrypto =
    !isFreeInvoice &&
    (invoice.rail === 'crypto' || invoice.payable_currency === 'USD' || invoiceMethod.category === 'crypto')
  const grandTotalIDR = invoice.total_idr + (invoice.fee_idr ?? 0)
  const displayTotal = isFreeInvoice
    ? '$0 · Gratis'
    : isCrypto
      ? formatUSD(invoice.total_usd_cents)
      : formatIDR(grandTotalIDR)
  const methodDisplay = resolveInvoiceMethodLabel(invoice, invoiceMethod.name)
  const steps = getPaymentSteps(invoice.payment_method ?? invoiceMethod.code, invoiceMethod.category)

  if (mode === 'receipt') {
    return (
      <div className="mx-auto w-full max-w-2xl">
        <Card className="border-border">
          <CardHeader className="border-b border-border bg-emerald-500/5 pb-5 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <CardTitle className="mt-3 text-lg font-bold">
              {isFreeInvoice ? 'Paket Berhasil Diaktifkan' : 'Pembayaran Berhasil'}
            </CardTitle>
            <CardDescription className="text-xs">
              Paket <strong className="text-foreground">{planName}</strong> aktif pada akun Anda selama 30 hari.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 pt-6">
            <div className="rounded-xl border border-border bg-secondary/20 p-4">
              <dl className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <dt className="text-muted-foreground">Nomor Invoice</dt>
                  <dd className="flex items-center gap-1.5 font-mono font-semibold text-foreground">
                    {invoice.number}
                    <button
                      type="button"
                      onClick={() => onCopy(invoice.number)}
                      aria-label="Salin nomor invoice"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-muted-foreground">Paket</dt>
                  <dd className="font-medium text-foreground">Paket {planName}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-muted-foreground">Metode</dt>
                  <dd className="font-medium text-foreground">{methodDisplay}</dd>
                </div>
                {invoice.coupon_code && (
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">Kode Voucher</dt>
                    <dd className="font-mono font-semibold text-foreground">{invoice.coupon_code.toUpperCase()}</dd>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <dt className="text-muted-foreground">Waktu Aktivasi</dt>
                  <dd className="font-medium text-foreground">{paidAtLabel}</dd>
                </div>
                {!isFreeInvoice && !isCrypto && invoice.fee_idr > 0 && (
                  <>
                    <div className="flex items-center justify-between border-t border-border/70 pt-2.5">
                      <dt className="text-muted-foreground">Subtotal Paket</dt>
                      <dd className="tabular-nums text-foreground">{formatIDR(invoice.total_idr)}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-muted-foreground">Biaya Layanan</dt>
                      <dd className="tabular-nums text-foreground">{formatIDR(invoice.fee_idr)}</dd>
                    </div>
                  </>
                )}
                <div className="flex items-center justify-between border-t border-border pt-2.5">
                  <dt className="font-semibold text-foreground">Total Dibayar</dt>
                  <dd
                    className={cn(
                      'text-lg font-bold tabular-nums',
                      isFreeInvoice ? 'text-emerald-700 dark:text-emerald-400' : 'text-foreground',
                    )}
                  >
                    {displayTotal}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-xs"
                  onClick={() => downloadReceipt(invoice, planName, methodDisplay, paidAtLabel, customer)}
                >
                  <Download className="h-3.5 w-3.5" />
                  Unduh Invoice JPG
                </Button>
                <Button variant="outline" size="sm" asChild className="gap-1.5 text-xs">
                  <Link to={`/langganan/invoice/${encodeURIComponent(invoice.number)}`}>
                    <FileText className="h-3.5 w-3.5" />
                    Detail Invoice
                  </Link>
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" asChild className="text-xs">
                  <Link to="/langganan/riwayat">Riwayat Tagihan</Link>
                </Button>
                <Button size="sm" asChild className="text-xs">
                  <Link to="/dashboard">Buka Dashboard</Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (mode === 'expired') {
    return (
      <div className="mx-auto w-full max-w-xl">
        <Card className="border-border">
          <CardContent className="space-y-4 p-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertCircle className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-base font-bold text-foreground">
                {invoice.status === 'cancelled' ? 'Tagihan Dibatalkan' : 'Batas Waktu Pembayaran Berakhir'}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Invoice <span className="font-mono font-semibold text-foreground">{invoice.number}</span> sudah tidak
                aktif. Buat tagihan baru untuk melanjutkan berlangganan.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <Button variant="outline" size="sm" asChild>
                <Link to="/langganan/riwayat">Riwayat Tagihan</Link>
              </Button>
              <Button size="sm" onClick={onResetInvoice}>
                Buat Tagihan Baru
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Mode 'pending': 2 kolom (kiri instrumen & panduan, kanan status & ringkasan sticky).
  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <Card className="border-border">
          <CardHeader className="border-b border-border pb-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <PaymentChannelBadge code={invoice.payment_method ?? invoiceMethod.code} active />
                <div>
                  <CardTitle className="text-sm font-bold">{invoiceMethod.name}</CardTitle>
                  <CardDescription className="text-xs">
                    Selesaikan sebelum batas waktu berakhir.
                  </CardDescription>
                </div>
              </div>
              <Badge variant="outline" className="text-[10.5px] uppercase">
                {getCategoryLabel(invoiceMethod.category)}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-5 pt-5">
            {invoice.qr_string ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-secondary/20 p-6">
                <QrisCanvas value={invoice.qr_string} invoiceNumber={invoice.number} size={236} />
                <p className="max-w-sm text-center text-xs text-muted-foreground">
                  Pindai QRIS dengan e-wallet atau aplikasi m-banking Anda.
                </p>
              </div>
            ) : invoice.va_number ? (
              <div className="space-y-3 rounded-xl border border-border bg-secondary/20 p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Nomor Virtual Account
                </p>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-4 py-3">
                  <p className="font-mono text-xl font-bold tracking-wider text-foreground tabular-nums">
                    {invoice.va_number}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 text-xs font-semibold"
                    onClick={() => onCopy(invoice.va_number ?? '')}
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Tersalin' : 'Salin Nomor'}
                  </Button>
                </div>
                <p className="text-[11.5px] text-muted-foreground">
                  Nominal pembayaran tampil otomatis pada layar konfirmasi bank Anda.
                </p>
              </div>
            ) : invoice.payment_url ? (
              <div className="space-y-4 rounded-xl border border-border bg-secondary/20 p-5 text-center">
                <p className="mx-auto max-w-md text-xs leading-relaxed text-muted-foreground">
                  {isCrypto ? (
                    <>
                      Selesaikan pembayaran <strong className="text-foreground">{formatUSD(invoice.total_usd_cents)}</strong>{' '}
                      via <strong className="text-foreground">{invoiceMethod.name}</strong> di halaman OxaPay, lalu
                      kembali ke tab ini.
                    </>
                  ) : (
                    <>
                      Lanjutkan pembayaran via <strong className="text-foreground">{invoiceMethod.name}</strong> pada
                      halaman otorisasi, lalu kembali ke tab ini.
                    </>
                  )}
                </p>
                <Button size="sm" className="gap-1.5 px-5 text-xs font-semibold" asChild>
                  <a href={invoice.payment_url} target="_blank" rel="noopener noreferrer">
                    {isCrypto ? 'Bayar via OxaPay' : `Lanjutkan ke ${invoiceMethod.name}`}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-secondary/20 p-4 text-xs text-muted-foreground">
                Tagihan <span className="font-mono font-semibold text-foreground">{invoice.number}</span> tercatat dan
                menunggu konfirmasi pembayaran.
              </div>
            )}

            <div className="space-y-2.5 border-t border-border pt-4">
              <p className="text-xs font-semibold text-foreground">Cara Pembayaran</p>
              <ol className="space-y-2">
                {steps.map((step, idx) => (
                  <li key={step} className="flex items-start gap-2.5 text-xs text-muted-foreground">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-secondary text-[10px] font-bold text-foreground">
                      {idx + 1}
                    </span>
                    <span className="leading-relaxed">{step}</span>
                  </li>
                ))}
              </ol>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Kolom Kanan (5): Status Live, Countdown, Nominal & Aksi */}
      <div className="lg:col-span-5">
        <Card className="sticky top-20 border-border">
          <CardHeader className="border-b border-border bg-secondary/25 pb-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
                </span>
                <CardTitle className="text-sm font-bold">Menunggu Pembayaran</CardTitle>
              </div>
              <Badge variant="outline" className="gap-1 font-mono text-[11px] tabular-nums">
                <Clock className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                {formatCountdown(remainingMs)}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            <div className="rounded-xl border border-border bg-secondary/20 p-4 text-center">
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                Total Tagihan
              </p>
              <p className="mt-1 text-2xl font-extrabold tracking-tight text-foreground tabular-nums">
                {displayTotal}
              </p>
              {isCrypto ? (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  USDT BEP20 · Network fee ditanggung pengirim
                </p>
              ) : invoice.fee_idr > 0 ? (
                <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                  Paket {formatIDR(invoice.total_idr)} + Biaya layanan {formatIDR(invoice.fee_idr)}
                </p>
              ) : (
                <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  Bebas biaya layanan
                </p>
              )}
              {!isCrypto && invoice.total_usd_cents > 0 && invoice.fx_rate ? (
                <p className="mt-1 text-[10.5px] text-muted-foreground tabular-nums">
                  Setara {formatUSD(invoice.total_usd_cents)} · 1 USD = {formatIDR(Math.round(invoice.fx_rate))}
                </p>
              ) : null}
            </div>

            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Nomor Invoice</dt>
                <dd className="flex items-center gap-1.5 font-mono font-semibold text-foreground">
                  {invoice.number}
                  <button
                    type="button"
                    onClick={() => onCopy(invoice.number)}
                    aria-label="Salin nomor invoice"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Paket</dt>
                <dd className="font-medium text-foreground">Paket {planName}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Metode</dt>
                <dd className="font-medium text-foreground">{invoiceMethod.name}</dd>
              </div>
            </dl>

            <div className="space-y-2 border-t border-border pt-3">
              <Button
                className="w-full gap-1.5 text-xs font-semibold"
                size="sm"
                disabled={isCheckingStatus}
                onClick={onCheckStatus}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', isCheckingStatus && 'animate-spin')} />
                {isCheckingStatus ? 'Memeriksa Status...' : 'Cek Status Sekarang'}
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={onResetInvoice}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  Ganti Metode
                </Button>
                <Button variant="outline" size="sm" className="text-xs" asChild>
                  <Link to="/langganan/riwayat">Riwayat Tagihan</Link>
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Status diperbarui otomatis setiap 5 detik</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
