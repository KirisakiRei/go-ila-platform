import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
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
import type { PlanBenefit } from '@/pages/public/lib/plan-benefits'

type CheckoutPaymentViewProps = {
  mode: 'pending' | 'receipt' | 'expired'
  invoice: CheckoutInvoiceState
  invoiceMethod: PaymentMethodOption
  planName: string
  previousTierName?: string | null
  benefits?: PlanBenefit[]
  customer?: InvoiceCustomerInfo
  remainingMs: number
  paidAtLabel: string
  copiedKey: string | null
  isCheckingStatus: boolean
  isResettingInvoice?: boolean
  statusCheckHint?: string | null
  onCopy: (text: string, key?: string) => void
  onCheckStatus: () => void
  onResetInvoice: () => void
}

function AnimatedSuccessMark() {
  return (
    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-600 ring-1 ring-emerald-500/25 dark:text-emerald-400">
      <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7" aria-hidden="true">
        <path
          d="M5 12.5L9.8 17.2L19 7.8"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="ui-check-draw"
        />
      </svg>
    </div>
  )
}

/** Tampilan desktop langkah pembayaran (Menunggu Pembayaran, Bukti Lunas/Aktivasi Gratis, atau Kedaluwarsa). */
export function CheckoutPaymentView({
  mode,
  invoice,
  invoiceMethod,
  planName,
  previousTierName,
  benefits = [],
  customer,
  remainingMs,
  paidAtLabel,
  copiedKey,
  isCheckingStatus,
  isResettingInvoice = false,
  statusCheckHint = null,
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
  const copyAmountValue = isCrypto
    ? (invoice.total_usd_cents / 100).toFixed(invoice.total_usd_cents % 100 === 0 ? 0 : 2)
    : String(grandTotalIDR)
  const methodDisplay = resolveInvoiceMethodLabel(invoice, invoiceMethod.name)
  const steps = getPaymentSteps(invoice.payment_method ?? invoiceMethod.code, invoiceMethod.category)
  const showUpgradePill = Boolean(previousTierName && previousTierName !== planName)

  if (mode === 'receipt') {
    const visibleBenefits = benefits.slice(0, 4)
    return (
      <div className="ui-receipt-enter mx-auto w-full max-w-2xl">
        <Card className="overflow-hidden border-border">
          <CardHeader className="border-b border-border bg-emerald-500/[0.05] pb-5 text-center">
            <AnimatedSuccessMark />
            <div className="mt-3 flex justify-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {showUpgradePill ? (
                  <>
                    <span className="opacity-75">{previousTierName}</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    <span>{planName} Aktif</span>
                  </>
                ) : (
                  <>
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>Paket {planName} Aktif</span>
                  </>
                )}
              </span>
            </div>
            <CardTitle className="mt-2.5 text-lg font-bold">
              {isFreeInvoice ? 'Paket Berhasil Diaktifkan' : 'Pembayaran Berhasil'}
            </CardTitle>
            <CardDescription className="text-xs">
              Seluruh fitur <strong className="text-foreground">Paket {planName}</strong> langsung terbuka pada akun Anda selama 30 hari.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 pt-6">
            {visibleBenefits.length > 0 && (
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.03] p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  Fitur yang Kini Aktif
                </p>
                <ul className="mt-2.5 grid gap-2 text-xs sm:grid-cols-2">
                  {visibleBenefits.map((benefit, index) => (
                    <li
                      key={benefit.label}
                      style={{ '--stagger-index': index } as CSSProperties}
                      className="ui-stagger-item flex items-center gap-2 text-foreground"
                    >
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="truncate">{benefit.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-xl border border-border bg-secondary/20 p-4">
              <dl className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <dt className="text-muted-foreground">Nomor Invoice</dt>
                  <dd className="flex items-center gap-1.5 font-mono font-semibold text-foreground">
                    {invoice.number}
                    <button
                      type="button"
                      onClick={() => onCopy(invoice.number, 'invoice')}
                      aria-label="Salin nomor invoice"
                      className="text-muted-foreground transition-colors hover:text-foreground active:scale-95"
                    >
                      {copiedKey === 'invoice' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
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
                  className="gap-1.5 text-xs transition-transform duration-150 ease-out active:scale-[0.97]"
                  onClick={() => downloadReceipt(invoice, planName, methodDisplay, paidAtLabel, customer)}
                >
                  <Download className="h-3.5 w-3.5" />
                  Unduh Invoice JPG
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  asChild
                  className="gap-1.5 text-xs transition-transform duration-150 ease-out active:scale-[0.97]"
                >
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
                <Button
                  size="sm"
                  asChild
                  className="text-xs transition-transform duration-150 ease-out active:scale-[0.97]"
                >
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
              <Button size="sm" onClick={onResetInvoice} className="active:scale-[0.97]">
                Pilih Metode Pembayaran
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Mode 'pending': 2 kolom (kiri instrumen & panduan, kanan Total Tagihan bersih + Aksi + Detail Tagihan terpisah).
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
                    className="gap-1.5 text-xs font-semibold transition-transform duration-150 ease-out active:scale-[0.97]"
                    onClick={() => onCopy(invoice.va_number ?? '', 'va')}
                  >
                    {copiedKey === 'va' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedKey === 'va' ? 'Tersalin' : 'Salin Nomor'}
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
                <Button
                  size="sm"
                  className="gap-1.5 px-5 text-xs font-semibold transition-transform duration-150 ease-out active:scale-[0.97]"
                  asChild
                >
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

      {/* Kolom Kanan (5): Card Total Tagihan Bersih + Aksi, dan Card Detail Tagihan Terpisah */}
      <div className="space-y-4 lg:col-span-5">
        <div className="sticky top-20 space-y-4">
          <Card className="border-border">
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
              {/* Hero Total Tagihan: bersih, hanya nominal utama */}
              <div className="rounded-xl border border-border bg-secondary/20 px-4 py-5 text-center">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Total Tagihan
                </p>
                <p className="mt-1.5 text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
                  {displayTotal}
                </p>
                {!isFreeInvoice && (isCrypto ? invoice.total_usd_cents > 0 : grandTotalIDR > 0) && (
                  <button
                    type="button"
                    onClick={() => onCopy(copyAmountValue, 'amount')}
                    className="mt-2.5 inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground active:scale-[0.97]"
                  >
                    {copiedKey === 'amount' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                        <span>Nominal tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Salin nominal</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <Button
                  className="w-full gap-1.5 text-xs font-semibold transition-transform duration-150 ease-out active:scale-[0.97]"
                  size="sm"
                  disabled={isCheckingStatus || isResettingInvoice}
                  onClick={onCheckStatus}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', isCheckingStatus && 'animate-spin')} />
                  {isCheckingStatus ? 'Memeriksa ke Gateway...' : 'Cek Status Sekarang'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full gap-1.5 text-xs transition-transform duration-150 ease-out active:scale-[0.97]"
                  disabled={isResettingInvoice || isCheckingStatus}
                  onClick={onResetInvoice}
                >
                  {isResettingInvoice ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  {isResettingInvoice ? 'Membatalkan Tagihan...' : 'Ganti Metode Pembayaran'}
                </Button>
                {statusCheckHint && (
                  <p className="rounded-lg border border-border bg-secondary/35 px-3 py-2 text-center text-[11px] text-muted-foreground">
                    {statusCheckHint}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-center gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Terverifikasi otomatis segera setelah pembayaran masuk</span>
              </div>
            </CardContent>
          </Card>

          {/* Detail Tagihan terpisah di luar card Total Tagihan */}
          <Card className="border-border">
            <CardHeader className="pb-2.5">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Detail Tagihan
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">Nomor Invoice</dt>
                  <dd className="flex items-center gap-1.5 font-mono font-semibold text-foreground">
                    {invoice.number}
                    <button
                      type="button"
                      onClick={() => onCopy(invoice.number, 'invoice')}
                      aria-label="Salin nomor invoice"
                      className="text-muted-foreground transition-colors hover:text-foreground active:scale-95"
                    >
                      {copiedKey === 'invoice' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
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
                {!isCrypto ? (
                  <>
                    <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
                      <dt className="text-muted-foreground">Subtotal Paket</dt>
                      <dd className="font-medium tabular-nums text-foreground">{formatIDR(invoice.total_idr)}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Biaya Layanan</dt>
                      <dd
                        className={cn(
                          'font-medium tabular-nums',
                          invoice.fee_idr > 0 ? 'text-foreground' : 'text-emerald-700 dark:text-emerald-400',
                        )}
                      >
                        {invoice.fee_idr > 0 ? formatIDR(invoice.fee_idr) : 'Gratis'}
                      </dd>
                    </div>
                    {invoice.total_usd_cents > 0 && invoice.fx_rate ? (
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-muted-foreground">Kurs Acuan</dt>
                        <dd className="tabular-nums text-muted-foreground">
                          {formatUSD(invoice.total_usd_cents)} · 1 USD = {formatIDR(Math.round(invoice.fx_rate))}
                        </dd>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
                    <dt className="text-muted-foreground">Jaringan</dt>
                    <dd className="text-muted-foreground">USDT BEP20 (Network fee pengirim)</dd>
                  </div>
                )}
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
