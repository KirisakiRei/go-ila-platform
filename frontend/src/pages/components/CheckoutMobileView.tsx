import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  Wallet,
} from 'lucide-react'
import { Alert, Button, Skeleton } from '@/components/ui'
import { formatIDR, formatUSD } from '@/features/admin/lib/format'
import { cn } from '@/lib/utils'
import type { PlanBenefit } from '@/pages/public/lib/plan-benefits'
import {
  PAYMENT_CATEGORIES,
  downloadReceipt,
  formatCountdown,
  formatFeeDisplay,
  getCategoryLabel,
  getPaymentSteps,
  type CheckoutInvoiceState,
  type PaymentMethodOption,
} from '@/pages/components/checkout-payment'
import { resolveInvoiceMethodLabel, type InvoiceCustomerInfo } from '@/pages/components/invoice-jpg'
import { PaymentChannelBadge, QrisCanvas } from '@/pages/components/QrisCanvas'
import { PromoEligibilityPanel } from '@/pages/components/PromoEligibilityPanel'
import type { CouponEligibility } from '@/types/admin'

type CheckoutMode = 'form' | 'pending' | 'receipt' | 'expired'
export type CouponStatus = 'idle' | 'checking' | 'invalid' | 'applied'

type CheckoutMobileViewProps = {
  mode: CheckoutMode
  planName: string
  planAudience: string
  benefits: PlanBenefit[]
  plansLoading: boolean
  customer?: InvoiceCustomerInfo
  methods: PaymentMethodOption[]
  selectedMethod: string
  onSelectMethod: (code: string) => void
  currentMethod: PaymentMethodOption
  invoiceMethod: PaymentMethodOption
  copied: boolean
  onCopy: (text: string) => void
  basePrice: number
  finalPrice: number
  prorationDiscount?: number
  creditDiscount?: number
  minFloorApplied?: boolean
  downgradeNoCoupon?: boolean
  requiresScheduleDowngrade?: boolean
  isSchedulingDowngrade?: boolean
  scheduleNotice?: string | null
  onScheduleDowngrade?: () => void
  fxRate?: number
  estimatedTotal: number
  estimatedTotalIDR?: number
  coupon: string
  onCouponChange: (value: string) => void
  appliedCoupon: string | null
  couponStatus: CouponStatus
  couponDiscount: number
  couponError?: string | null
  couponEligibility?: CouponEligibility | null
  isFreeCheckout?: boolean
  checkoutReturnTo?: string
  onRecheckEligibility?: () => void
  isRecheckingEligibility?: boolean
  onApplyCoupon: () => void
  onRemoveCoupon: () => void
  useCredit: boolean
  onUseCreditChange: (value: boolean) => void
  isSubmitting: boolean
  isCheckingStatus: boolean
  errorMessage: string | null
  onSubmit: () => void
  onCheckStatus: () => void
  onResetInvoice: () => void
  onBack: () => void
  onOpenInvoices: () => void
  onOpenDashboard: () => void
  invoice: CheckoutInvoiceState | null
}

const FALLBACK_WINDOW_MS = 24 * 60 * 60 * 1000

export function CheckoutMobileView({
  mode,
  planName,
  planAudience,
  benefits,
  plansLoading,
  customer,
  methods,
  selectedMethod,
  onSelectMethod,
  currentMethod,
  invoiceMethod,
  copied,
  onCopy,
  basePrice,
  finalPrice,
  prorationDiscount = 0,
  creditDiscount = 0,
  minFloorApplied = false,
  downgradeNoCoupon = false,
  requiresScheduleDowngrade = false,
  isSchedulingDowngrade = false,
  scheduleNotice = null,
  onScheduleDowngrade,
  fxRate,
  estimatedTotal,
  estimatedTotalIDR,
  coupon,
  onCouponChange,
  appliedCoupon,
  couponStatus,
  couponDiscount,
  couponError = null,
  couponEligibility = null,
  isFreeCheckout = false,
  checkoutReturnTo = '/app/langganan/bayar',
  onRecheckEligibility,
  isRecheckingEligibility = false,
  onApplyCoupon,
  onRemoveCoupon,
  useCredit,
  onUseCreditChange,
  isSubmitting,
  isCheckingStatus,
  errorMessage,
  onSubmit,
  onCheckStatus,
  onResetInvoice,
  onBack,
  onOpenInvoices,
  onOpenDashboard,
  invoice,
}: CheckoutMobileViewProps) {
  const expiresAtUtc = invoice?.expires_at?.utc ?? null
  const expiresAt = useMemo(() => {
    if (!expiresAtUtc) return null
    const parsed = new Date(expiresAtUtc).getTime()
    return Number.isFinite(parsed) ? parsed : null
  }, [expiresAtUtc])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expiresAt || mode !== 'pending') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [expiresAt, mode])

  const remainingMs = expiresAt ? Math.max(0, expiresAt - now) : FALLBACK_WINDOW_MS
  const paidAtLabel = useMemo(() => {
    if (invoice?.paid_at?.wib) return invoice.paid_at.wib
    return (
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date()) + ' WIB'
    )
  }, [invoice?.paid_at?.wib])

  const currentFee = formatFeeDisplay(currentMethod)
  const isCryptoSelected = currentMethod.category === 'crypto' || currentMethod.rail === 'crypto'
  const isFreeInvoice = Boolean(invoice && invoice.total_usd_cents === 0)
  const isCryptoInvoice = Boolean(
    invoice &&
      !isFreeInvoice &&
      (invoice.rail === 'crypto' || invoice.payable_currency === 'USD' || invoiceMethod.category === 'crypto'),
  )
  const invoiceGrandTotalIDR = invoice ? invoice.total_idr + (invoice.fee_idr ?? 0) : 0
  const invoiceDisplayTotal = invoice
    ? isFreeInvoice
      ? '$0 · Gratis'
      : isCryptoInvoice
        ? formatUSD(invoice.total_usd_cents)
        : formatIDR(invoiceGrandTotalIDR)
    : formatUSD(finalPrice)
  const methodDisplay = invoice ? resolveInvoiceMethodLabel(invoice, invoiceMethod.name) : currentMethod.name

  const summaryTotalLabel = isFreeCheckout
    ? '$0 · Gratis'
    : isCryptoSelected
      ? formatUSD(estimatedTotal)
      : estimatedTotalIDR && estimatedTotalIDR > 0
        ? formatIDR(estimatedTotalIDR)
        : formatUSD(estimatedTotal)

  const paymentSteps = getPaymentSteps(invoice?.payment_method ?? invoiceMethod.code, invoiceMethod.category)
  const couponIneligible = Boolean(couponEligibility && !couponEligibility.eligible)
  const canApplyCoupon =
    Boolean(coupon.trim()) &&
    couponStatus !== 'checking' &&
    (coupon.trim().toUpperCase() !== appliedCoupon || couponStatus === 'invalid')

  return (
    <div className="flex flex-col gap-4 pb-2 lg:hidden">
      {/* Header */}
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Kembali"
          className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground active:scale-95"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight text-foreground">
            {mode === 'receipt'
              ? isFreeInvoice
                ? 'Aktivasi Paket'
                : 'Pembayaran Berhasil'
              : mode === 'expired'
                ? 'Tagihan Berakhir'
                : mode === 'pending'
                  ? 'Detail Pembayaran'
                  : 'Checkout'}
          </h1>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
            {mode === 'receipt'
              ? `Paket ${planName} aktif selama 30 hari.`
              : mode === 'pending'
                ? 'Selesaikan pembayaran sebelum batas waktu berakhir.'
                : 'Konfirmasi paket dan selesaikan transaksi.'}
          </p>
        </div>
      </div>

      {errorMessage && <Alert variant="destructive">{errorMessage}</Alert>}

      {mode === 'form' && (
        <>
          {/* Ringkasan paket */}
          <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
            {plansLoading ? (
              <Skeleton className="h-28 w-full rounded-xl" />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-background">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                        Paket Dipilih
                      </p>
                      <h2 className="text-sm font-bold tracking-tight text-foreground">Paket {planName}</h2>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-base font-bold tabular-nums text-foreground">{formatUSD(basePrice)}</p>
                    <p className="text-[10px] text-muted-foreground">30 hari</p>
                  </div>
                </div>
                <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">{planAudience}</p>
                {benefits.length > 0 && (
                  <ul className="mt-3 grid grid-cols-1 gap-1.5 border-t border-border/70 pt-3">
                    {benefits.map((benefit) => (
                      <li key={benefit.label} className="flex items-start gap-2 text-[11.5px] text-foreground">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <span className="leading-snug">{benefit.label}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          {/* Metode pembayaran: Card Grid 2 kolom */}
          {isFreeCheckout ? (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4 shadow-xs">
              <div className="flex items-center gap-2">
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-[13px] font-bold tracking-tight text-foreground">Aktivasi Gratis</h2>
              </div>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
                Total bulan pertama $0. Paket langsung aktif selama 30 hari tanpa memilih metode pembayaran.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center gap-2 border-b border-border px-3.5 py-3">
                <Wallet className="h-4 w-4 text-muted-foreground" />
                <h2 className="text-[13px] font-bold tracking-tight text-foreground">Metode Pembayaran</h2>
              </div>
              <div className="space-y-4 p-3.5">
                {PAYMENT_CATEGORIES.map((group) => {
                  const items = methods.filter((m) => m.category === group.id)
                  if (items.length === 0) return null
                  return (
                    <div key={group.id} className="space-y-2">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                        {group.label}
                      </p>
                      <div className={cn('grid gap-2.5', items.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}>
                        {items.map((method) => {
                          const isSelected = selectedMethod === method.code
                          const fee = formatFeeDisplay(method)
                          const isSingle = items.length === 1
                          return (
                            <button
                              key={method.code}
                              type="button"
                              onClick={() => onSelectMethod(method.code)}
                              className={cn(
                                'rounded-xl border p-3 text-left transition-all active:scale-[0.99]',
                                isSingle
                                  ? 'flex items-center justify-between gap-3'
                                  : 'flex flex-col justify-between gap-2.5',
                                isSelected
                                  ? 'border-foreground bg-secondary/45 ring-1 ring-foreground/20'
                                  : 'border-border bg-card active:bg-secondary/30',
                              )}
                            >
                              {isSingle ? (
                                <>
                                  <div className="flex min-w-0 items-center gap-3">
                                    <PaymentChannelBadge code={method.code} active={isSelected} />
                                    <div className="min-w-0 space-y-1">
                                      <p className="truncate text-xs font-semibold text-foreground">{method.name}</p>
                                      <span
                                        className={cn(
                                          'inline-block rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                                          fee.isFree
                                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                            : 'bg-secondary text-muted-foreground',
                                        )}
                                      >
                                        {fee.label}
                                      </span>
                                    </div>
                                  </div>
                                  <span
                                    className={cn(
                                      'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                                      isSelected
                                        ? 'border-foreground bg-foreground text-background'
                                        : 'border-muted-foreground/40',
                                    )}
                                  >
                                    {isSelected && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <div className="flex w-full items-center justify-between gap-2">
                                    <PaymentChannelBadge code={method.code} active={isSelected} />
                                    <span
                                      className={cn(
                                        'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                                        isSelected
                                          ? 'border-foreground bg-foreground text-background'
                                          : 'border-muted-foreground/40',
                                      )}
                                    >
                                      {isSelected && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                                    </span>
                                  </div>
                                  <div className="space-y-1">
                                    <p className="line-clamp-1 text-xs font-semibold text-foreground">{method.name}</p>
                                    <span
                                      className={cn(
                                        'inline-block rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                                        fee.isFree
                                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                          : 'bg-secondary text-muted-foreground',
                                      )}
                                    >
                                      {fee.label}
                                    </span>
                                  </div>
                                </>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Voucher & kredit */}
          <div className="rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex items-center gap-2 border-b border-border px-3.5 py-3">
              <Tag className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-[13px] font-bold tracking-tight text-foreground">Voucher &amp; Kredit</h2>
            </div>
            <div className="space-y-3 p-3.5">
              {downgradeNoCoupon ? (
                <p className="rounded-lg border border-border bg-secondary/40 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
                  Pembayaran downgrade berlaku harga penuh tanpa voucher.
                </p>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      value={coupon}
                      onChange={(event) => onCouponChange(event.target.value.toUpperCase())}
                      placeholder="Masukkan kode promo"
                      aria-label="Kode voucher"
                      className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 font-mono text-xs uppercase outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={onApplyCoupon}
                      disabled={!canApplyCoupon}
                      className="h-10 shrink-0 px-3.5 text-xs font-semibold"
                    >
                      {couponStatus === 'checking' ? 'Cek...' : 'Terapkan'}
                    </Button>
                  </div>

                  {couponStatus === 'checking' && (
                    <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2 text-[11.5px] text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      <span>Memeriksa kode voucher...</span>
                    </div>
                  )}

                  {couponStatus === 'invalid' && (
                    <div
                      role="alert"
                      className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11.5px] font-medium text-destructive"
                    >
                      <span className="flex items-center gap-1.5">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{couponError || 'Kode voucher tidak valid atau telah habis.'}</span>
                      </span>
                      <button
                        type="button"
                        onClick={onRemoveCoupon}
                        className="shrink-0 rounded-md px-2 py-1 text-[11px] font-semibold underline"
                      >
                        Hapus
                      </button>
                    </div>
                  )}

                  {couponStatus === 'applied' && appliedCoupon && (
                    <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11.5px] font-medium text-emerald-800 dark:text-emerald-300">
                      <span className="flex items-center gap-1.5 truncate">
                        <Check className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Voucher {appliedCoupon} diterapkan</span>
                      </span>
                      <button
                        type="button"
                        onClick={onRemoveCoupon}
                        className="ml-2 shrink-0 rounded-md px-2 py-1 text-[11px] font-semibold underline"
                      >
                        Hapus
                      </button>
                    </div>
                  )}

                  {couponEligibility && (
                    <PromoEligibilityPanel
                      eligibility={couponEligibility}
                      returnTo={checkoutReturnTo}
                      onRecheck={() => onRecheckEligibility?.()}
                      isRechecking={isRecheckingEligibility}
                    />
                  )}
                </>
              )}

              <label className="flex min-h-[38px] cursor-pointer items-center gap-2.5 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={useCredit}
                  onChange={(event) => onUseCreditChange(event.target.checked)}
                  className="h-4 w-4 rounded border-input accent-foreground"
                />
                <span className="leading-snug">Gunakan saldo kredit akun jika tersedia</span>
              </label>
            </div>
          </div>

          {/* Rincian harga */}
          <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
            <h2 className="text-[13px] font-bold tracking-tight text-foreground">Rincian Harga</h2>
            <div className="mt-2.5 space-y-2 text-[11.5px]">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Harga paket</span>
                <span className="font-medium tabular-nums text-foreground">{formatUSD(basePrice)}</span>
              </div>
              {prorationDiscount > 0 && (
                <div className="flex justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                  <span>Potongan prorata</span>
                  <span className="font-semibold tabular-nums">- {formatUSD(prorationDiscount)}</span>
                </div>
              )}
              {couponDiscount > 0 && (
                <div className="flex justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                  <span>Diskon voucher</span>
                  <span className="font-semibold tabular-nums">- {formatUSD(couponDiscount)}</span>
                </div>
              )}
              {creditDiscount > 0 ? (
                <div className="flex justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                  <span>Saldo kredit</span>
                  <span className="font-semibold tabular-nums">- {formatUSD(creditDiscount)}</span>
                </div>
              ) : useCredit ? (
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Saldo kredit</span>
                  <span className="text-muted-foreground">Dihitung saat terbit</span>
                </div>
              ) : null}
              {minFloorApplied && (
                <p className="rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[10.5px] text-muted-foreground">
                  Minimal tagihan gateway $1.00 berlaku untuk transaksi berbayar.
                </p>
              )}
              {!isFreeCheckout && (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Biaya layanan</span>
                    <span
                      className={cn(
                        'font-medium tabular-nums',
                        currentFee.isFree ? 'text-emerald-700 dark:text-emerald-400' : 'text-foreground',
                      )}
                    >
                      {isCryptoSelected
                        ? 'Network fee BEP20'
                        : currentFee.isFree
                          ? 'Gratis'
                          : currentMethod.fee_idr > 0
                            ? `+ ${formatIDR(currentMethod.fee_idr)}`
                            : 'Ditanggung pembeli'}
                    </span>
                  </div>
                  {!isCryptoSelected && fxRate && fxRate > 0 ? (
                    <div className="flex justify-between gap-2 text-muted-foreground">
                      <span>Kurs estimasi</span>
                      <span className="tabular-nums">1 USD = {formatIDR(Math.round(fxRate))}</span>
                    </div>
                  ) : null}
                </>
              )}
              <div className="flex items-baseline justify-between border-t border-border/70 pt-2.5">
                <span className="font-bold text-foreground">Total</span>
                <span
                  className={cn(
                    'text-base font-bold tabular-nums',
                    isFreeCheckout ? 'text-emerald-700 dark:text-emerald-400' : 'text-foreground',
                  )}
                >
                  {summaryTotalLabel}
                </span>
              </div>
            </div>
          </div>

          {scheduleNotice && <Alert>{scheduleNotice}</Alert>}

          {/* Tombol konfirmasi sticky */}
          <div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 -mx-4 mt-1 border-t border-border bg-card/95 px-4 py-3 backdrop-blur-xl">
            {requiresScheduleDowngrade ? (
              <Button
                className="w-full text-xs font-semibold"
                size="sm"
                disabled={isSchedulingDowngrade}
                onClick={onScheduleDowngrade}
              >
                {isSchedulingDowngrade ? 'Menjadwalkan...' : 'Jadwalkan Ganti Paket'}
              </Button>
            ) : (
              <Button
                className="w-full text-xs font-semibold"
                size="sm"
                disabled={isSubmitting || couponIneligible || couponStatus === 'checking'}
                onClick={onSubmit}
              >
                {isSubmitting
                  ? isFreeCheckout
                    ? 'Mengaktifkan Paket...'
                    : 'Memproses...'
                  : isFreeCheckout
                    ? 'Aktifkan Paket Gratis'
                    : 'Lanjut ke Pembayaran'}
              </Button>
            )}
          </div>
        </>
      )}

      {mode === 'pending' && invoice && (
        <>
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-amber-500/40 bg-background/70 text-amber-700 dark:text-amber-400">
                <Clock className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-bold text-amber-800 dark:text-amber-300">Menunggu Pembayaran</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-amber-800/80 dark:text-amber-300/80">
                  Status diperbarui otomatis setiap 5 detik.
                </p>
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-background/70 px-2 py-1">
                  <Clock className="h-3 w-3 text-amber-700 dark:text-amber-400" />
                  <span className="text-[10.5px] font-medium text-amber-800 dark:text-amber-300">Sisa waktu</span>
                  <span className="font-mono text-[11.5px] font-bold tabular-nums text-amber-900 dark:text-amber-200">
                    {formatCountdown(remainingMs)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 text-center shadow-xs">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Total Tagihan
            </p>
            <p className="mt-1 text-2xl font-bold tracking-tight tabular-nums text-foreground">
              {invoiceDisplayTotal}
            </p>
            {isCryptoInvoice ? (
              <p className="mt-1 text-[10.5px] text-muted-foreground">USDT BEP20 · OxaPay</p>
            ) : invoice.fee_idr > 0 ? (
              <p className="mt-1 text-[10.5px] text-muted-foreground tabular-nums">
                Paket {formatIDR(invoice.total_idr)} + Biaya layanan {formatIDR(invoice.fee_idr)}
              </p>
            ) : null}
            <p className="mt-1 text-[10.5px] text-muted-foreground">
              Invoice <span className="font-mono font-semibold text-foreground">{invoice.number}</span>
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <PaymentChannelBadge code={invoice.payment_method ?? invoiceMethod.code} active />
                <p className="text-[12px] font-semibold text-foreground">{invoiceMethod.name}</p>
              </div>
              <span className="rounded-md border border-border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                {getCategoryLabel(invoiceMethod.category)}
              </span>
            </div>

            {invoice.qr_string ? (
              <div className="mt-3 flex flex-col items-center rounded-xl border border-border bg-secondary/30 p-4">
                <QrisCanvas value={invoice.qr_string} invoiceNumber={invoice.number} size={216} />
                <p className="mt-2.5 text-center text-[10.5px] leading-relaxed text-muted-foreground">
                  Pindai QRIS dengan e-wallet atau aplikasi m-banking Anda.
                </p>
              </div>
            ) : invoice.va_number ? (
              <div className="mt-3 rounded-xl border border-border bg-secondary/30 p-3">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Nomor Virtual Account
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <p className="break-all font-mono text-sm font-bold tracking-wide text-foreground">
                    {invoice.va_number}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0 gap-1 text-[10.5px] font-semibold"
                    onClick={() => onCopy(invoice.va_number ?? '')}
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Tersalin' : 'Salin'}
                  </Button>
                </div>
              </div>
            ) : invoice.payment_url ? (
              <div className="mt-3 space-y-2.5 rounded-xl border border-border bg-secondary/30 p-3.5 text-center">
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Selesaikan pembayaran pada halaman resmi, lalu kembali ke tab ini.
                </p>
                <Button size="sm" className="w-full gap-1.5 text-xs font-semibold" asChild>
                  <a href={invoice.payment_url} target="_blank" rel="noopener noreferrer">
                    {isCryptoInvoice ? 'Bayar via OxaPay' : `Lanjutkan ke ${invoiceMethod.name}`}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </div>
            ) : (
              <div className="mt-3 rounded-xl border border-border bg-secondary/30 p-3 text-[11px] text-muted-foreground">
                Tagihan <span className="font-mono font-semibold text-foreground">{invoice.number}</span> siap
                diproses.
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
            <p className="text-[12px] font-bold tracking-tight text-foreground">Panduan Pembayaran</p>
            <ol className="mt-2.5 space-y-2.5">
              {paymentSteps.map((step, index) => (
                <li key={step} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-secondary text-[10px] font-bold text-foreground">
                    {index + 1}
                  </span>
                  <span className="text-[11.5px] leading-snug text-muted-foreground">{step}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 -mx-4 mt-1 border-t border-border bg-card/95 px-4 py-3 backdrop-blur-xl">
            <div className="flex items-center gap-2">
              {invoice.va_number ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 gap-1 text-[11px] font-semibold"
                  onClick={() => onCopy(invoice.va_number ?? '')}
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copied ? 'Tersalin' : 'Salin VA'}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 gap-1 text-[11px] font-semibold"
                  onClick={onOpenInvoices}
                >
                  Riwayat
                </Button>
              )}
              <Button
                size="sm"
                className="flex-1 gap-1 text-[11px] font-semibold"
                disabled={isCheckingStatus}
                onClick={onCheckStatus}
              >
                {isCheckingStatus ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <BadgeCheck className="h-3.5 w-3.5" />
                )}
                {isCheckingStatus ? 'Memeriksa...' : 'Cek Status'}
              </Button>
            </div>
            <p className="mt-1.5 text-center text-[10px] text-muted-foreground">
              Status diperbarui otomatis ·{' '}
              <button type="button" onClick={onResetInvoice} className="font-semibold text-foreground underline">
                Ganti metode
              </button>
            </p>
          </div>
        </>
      )}

      {mode === 'expired' && invoice && (
        <div className="space-y-4 rounded-2xl border border-border bg-card p-5 text-center shadow-xs">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertCircle className="h-6 w-6" />
          </span>
          <div>
            <h2 className="text-base font-bold text-foreground">
              {invoice.status === 'cancelled' ? 'Tagihan Dibatalkan' : 'Tagihan Kedaluwarsa'}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Invoice <span className="font-mono font-semibold text-foreground">{invoice.number}</span> sudah tidak
              dapat dibayar. Buat tagihan baru untuk melanjutkan.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Button size="sm" className="w-full text-xs font-semibold" onClick={onResetInvoice}>
              Buat Tagihan Baru
            </Button>
            <Button size="sm" variant="outline" className="w-full text-xs font-semibold" onClick={onOpenInvoices}>
              Riwayat Tagihan
            </Button>
          </div>
        </div>
      )}

      {mode === 'receipt' && invoice && (
        <>
          <div className="flex flex-col items-center rounded-2xl border border-border bg-card px-4 py-6 text-center shadow-xs">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-9 w-9" strokeWidth={2.2} />
            </span>
            <h2 className="mt-3 text-[17px] font-bold tracking-tight text-foreground">
              {isFreeInvoice ? 'Paket Berhasil Diaktifkan' : 'Pembayaran Berhasil'}
            </h2>
            <p className="mt-1 max-w-[260px] text-[11.5px] leading-relaxed text-muted-foreground">
              Paket {planName} sudah aktif pada akun Anda selama 30 hari.
            </p>
            <p
              className={cn(
                'mt-3 text-2xl font-bold tracking-tight tabular-nums',
                isFreeInvoice ? 'text-emerald-700 dark:text-emerald-400' : 'text-foreground',
              )}
            >
              {invoiceDisplayTotal}
            </p>
            <span className="mt-2 inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
              <Check className="h-3 w-3" />
              Lunas
            </span>
          </div>

          <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
            <h2 className="text-[12.5px] font-bold tracking-tight text-foreground">Rincian Transaksi</h2>
            <dl className="mt-2.5 space-y-2 text-[11.5px]">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">No. Invoice</dt>
                <dd className="flex items-center gap-1 font-mono font-semibold text-foreground">
                  {invoice.number}
                  <button
                    type="button"
                    onClick={() => onCopy(invoice.number)}
                    aria-label="Salin nomor invoice"
                    className="text-muted-foreground active:scale-95"
                  >
                    {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  </button>
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Paket</dt>
                <dd className="text-right font-medium text-foreground">Paket {planName}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Metode</dt>
                <dd className="text-right font-medium text-foreground">{methodDisplay}</dd>
              </div>
              {invoice.coupon_code && (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-muted-foreground">Kode Voucher</dt>
                  <dd className="font-mono font-semibold text-foreground">{invoice.coupon_code.toUpperCase()}</dd>
                </div>
              )}
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Waktu</dt>
                <dd className="text-right font-medium text-foreground">{paidAtLabel}</dd>
              </div>
            </dl>
            <div className="mt-3 rounded-xl border border-border bg-secondary/30 p-3">
              {!isFreeInvoice && !isCryptoInvoice && invoice.fee_idr > 0 && (
                <div className="mb-2 space-y-1.5 border-b border-border/70 pb-2 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span className="tabular-nums text-foreground">{formatIDR(invoice.total_idr)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Biaya layanan</span>
                    <span className="tabular-nums text-foreground">{formatIDR(invoice.fee_idr)}</span>
                  </div>
                </div>
              )}
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-bold text-foreground">Total Dibayar</span>
                <span
                  className={cn(
                    'font-bold tabular-nums',
                    isFreeInvoice ? 'text-emerald-700 dark:text-emerald-400' : 'text-foreground',
                  )}
                >
                  {invoiceDisplayTotal}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-dashed border-border bg-card p-3.5">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                Invoice resmi tercatat di sistem Rekavia dan dapat diunduh kapan saja dari Riwayat Tagihan.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Button className="h-10 w-full text-xs font-semibold" size="sm" onClick={onOpenDashboard}>
              Buka Dashboard
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                className="h-10 w-full gap-1.5 text-xs font-semibold"
                size="sm"
                onClick={() => downloadReceipt(invoice, planName, methodDisplay, paidAtLabel, customer)}
              >
                <Download className="h-3.5 w-3.5" />
                Invoice JPG
              </Button>
              <Button variant="outline" className="h-10 w-full gap-1.5 text-xs font-semibold" size="sm" asChild>
                <Link to={`/langganan/invoice/${encodeURIComponent(invoice.number)}`}>
                  <FileText className="h-3.5 w-3.5" />
                  Detail Invoice
                </Link>
              </Button>
            </div>
            <Button variant="ghost" className="h-9 w-full text-xs text-muted-foreground" size="sm" onClick={onOpenInvoices}>
              Lihat Riwayat Tagihan
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
