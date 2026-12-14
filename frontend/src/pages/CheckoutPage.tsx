import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, ShieldCheck, Sparkles, Tag, Wallet } from 'lucide-react'
import { request } from '@/lib/http'
import { publicPlanApi } from '@/lib/admin-api'
import { formatIDR, formatUSD } from '@/features/admin/lib/format'
import { cn } from '@/lib/utils'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PageHeader,
  Skeleton,
} from '@/components/ui'
import { formatPlanBenefits, getPlanAudience } from '@/pages/public/lib/plan-benefits'
import { CheckoutMobileView } from '@/pages/components/CheckoutMobileView'
import { CheckoutPaymentView } from '@/pages/components/CheckoutPaymentView'
import {
  estimateIDRFromUSDCents,
  FALLBACK_PAYMENT_METHODS,
  PAYMENT_CATEGORIES,
  formatFeeDisplay,
  type CheckoutInvoiceState,
  type PaymentMethodOption,
} from '@/pages/components/checkout-payment'
import { PaymentChannelBadge } from '@/pages/components/QrisCanvas'
import { PromoEligibilityPanel } from '@/pages/components/PromoEligibilityPanel'
import type { BillingSubscription, PriceQuote } from '@/types/admin'
import type { TimePair } from '@/types/api'

type CheckoutResult = {
  invoice_number: string
  rail?: 'fiat' | 'crypto' | string
  payable_currency?: string
  total_usd_cents: number
  fx_rate?: number
  total_idr?: number
  fee_idr?: number
  payment_method?: string
  reference?: string
  payment_url?: string
  va_number?: string
  qr_string?: string
  expires_at?: TimePair
  status: string
}

type InvoiceDetailResponse = {
  number: string
  plan_code: string
  rail?: 'fiat' | 'crypto' | string
  payable_currency?: string
  total_usd_cents: number
  fx_rate?: number
  total_idr?: number
  fee_idr?: number
  status: string
  payment_method?: string
  payment_url?: string
  va_number?: string
  qr_string?: string
  expires_at?: TimePair
  paid_at?: TimePair | null
}

const FALLBACK_WINDOW_MS = 24 * 60 * 60 * 1000

const CHECKOUT_STEPS = [
  { step: 1, label: 'Pilih Metode' },
  { step: 2, label: 'Bayar Tagihan' },
  { step: 3, label: 'Paket Aktif' },
] as const

export default function CheckoutPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const planCodeParam = params.get('paket') ?? 'basic'
  const voucherParam = (params.get('voucher') ?? '').trim().toUpperCase()
  const invoiceParam = params.get('invoice') ?? ''

  const [selectedMethod, setSelectedMethod] = useState<string>('SP')
  const [coupon, setCoupon] = useState(voucherParam)
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(voucherParam || null)
  const [couponDiscount, setCouponDiscount] = useState<number>(0)
  const [useCredit, setUseCredit] = useState(false)
  const [copied, setCopied] = useState(false)
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null)
  const [createdInvoice, setCreatedInvoice] = useState<CheckoutInvoiceState | null>(null)

  const plans = useQuery({ queryKey: ['billing', 'my-plans'], queryFn: publicPlanApi.listMine })

  const quoteQuery = useQuery({
    queryKey: ['billing', 'quote', planCodeParam, appliedCoupon ?? '', useCredit],
    queryFn: () => {
      const qs = new URLSearchParams({ plan_code: planCodeParam })
      if (appliedCoupon) qs.set('coupon_code', appliedCoupon)
      if (useCredit) qs.set('use_credit', 'true')
      return request<PriceQuote>(`/billing/quote?${qs.toString()}`)
    },
    enabled: Boolean(planCodeParam) && !invoiceParam && !createdInvoice,
    retry: false,
  })
  const quote = quoteQuery.data ?? null

  const scheduleDowngrade = useMutation({
    mutationFn: () =>
      request<BillingSubscription>('/billing/downgrade/schedule', {
        method: 'POST',
        body: { plan_code: planCodeParam },
      }),
    onSuccess: () => {
      setScheduleNotice('Perubahan paket dijadwalkan untuk aktif otomatis di akhir periode berjalan.')
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] })
    },
  })

  const activeInvoiceNumber = createdInvoice?.number ?? invoiceParam

  // Polling status tagihan setiap 5 detik selama masih menunggu pembayaran.
  const invoiceQuery = useQuery({
    queryKey: ['billing', 'invoice', activeInvoiceNumber],
    queryFn: () => request<InvoiceDetailResponse>(`/billing/invoices/${encodeURIComponent(activeInvoiceNumber)}`),
    enabled: Boolean(activeInvoiceNumber),
    refetchInterval: (query) => {
      const status = query.state.data?.status ?? createdInvoice?.status
      return status === 'pending' ? 5000 : false
    },
  })

  // Gabungkan hasil langsung checkout dengan pembaruan polling agar data QR/VA tetap terjaga.
  const activeInvoice = useMemo<CheckoutInvoiceState | null>(() => {
    const polled = invoiceQuery.data
    if (polled) {
      return {
        number: polled.number,
        plan_code: polled.plan_code,
        rail: polled.rail || createdInvoice?.rail,
        payable_currency: polled.payable_currency || createdInvoice?.payable_currency,
        total_usd_cents: polled.total_usd_cents ?? createdInvoice?.total_usd_cents ?? 0,
        fx_rate: polled.fx_rate ?? createdInvoice?.fx_rate,
        total_idr: polled.total_idr ?? createdInvoice?.total_idr ?? 0,
        fee_idr: polled.fee_idr ?? createdInvoice?.fee_idr ?? 0,
        status: polled.status,
        payment_method: polled.payment_method || createdInvoice?.payment_method,
        payment_url: polled.payment_url || createdInvoice?.payment_url,
        va_number: polled.va_number || createdInvoice?.va_number,
        qr_string: polled.qr_string || createdInvoice?.qr_string,
        expires_at: polled.expires_at ?? createdInvoice?.expires_at,
        paid_at: polled.paid_at ?? createdInvoice?.paid_at,
      }
    }
    return createdInvoice
  }, [invoiceQuery.data, createdInvoice])

  useEffect(() => {
    if (activeInvoice?.status === 'paid') {
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] })
      void queryClient.invalidateQueries({ queryKey: ['billing', 'invoices'] })
      void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] })
    }
  }, [activeInvoice?.status, queryClient])

  const effectivePlanCode = activeInvoice?.plan_code || planCodeParam
  const activePlan = useMemo(() => {
    return (plans.data ?? []).find((p) => p.code === effectivePlanCode) ?? null
  }, [plans.data, effectivePlanCode])

  const benefits = activePlan ? formatPlanBenefits(activePlan) : []
  const basePrice = quote?.subtotal_usd_cents ?? activePlan?.price_usd_cents ?? 300
  const prorationDiscount = quote?.proration_usd_cents ?? 0
  const effectiveCouponDiscount = quote ? quote.discount_usd_cents : couponDiscount
  const creditDiscount = quote?.credit_used_usd_cents ?? 0
  const finalPrice = quote ? quote.total_usd_cents : Math.max(0, basePrice - effectiveCouponDiscount)
  const fxRate = quote?.fx_rate || activePlan?.fx_rate || 0
  const downgradeNoCoupon = Boolean(quote?.downgrade_no_coupon)
  const requiresScheduleDowngrade = Boolean(quote?.requires_schedule_downgrade)
  const isUpgradeProration = quote?.billing_action === 'upgrade' && prorationDiscount > 0
  const couponEligibility = quote?.coupon_eligibility ?? null
  const couponIneligible = Boolean(couponEligibility && !couponEligibility.eligible)
  const isFreeCheckout = Boolean(quote) && finalPrice === 0 && !couponIneligible
  const checkoutReturnTo = `/app/langganan/bayar?${new URLSearchParams({
    paket: planCodeParam,
    ...(appliedCoupon ? { voucher: appliedCoupon } : {}),
  }).toString()}`

  // Ambil daftar metode & biaya layanan dinamis dari gateway (Fiat + Crypto).
  const methodsQuery = useQuery({
    queryKey: ['billing', 'payment-methods', finalPrice],
    queryFn: () => request<PaymentMethodOption[]>(`/billing/payment-methods?amount_usd_cents=${finalPrice}`),
    enabled: finalPrice > 0,
    staleTime: 5 * 60 * 1000,
  })

  const paymentMethods = useMemo<PaymentMethodOption[]>(() => {
    if (methodsQuery.data && methodsQuery.data.length > 0) {
      return methodsQuery.data
    }
    return FALLBACK_PAYMENT_METHODS
  }, [methodsQuery.data])

  const currentMethod = useMemo(() => {
    return paymentMethods.find((m) => m.code === selectedMethod) ?? paymentMethods[0] ?? FALLBACK_PAYMENT_METHODS[0]!
  }, [paymentMethods, selectedMethod])

  const invoiceMethod = useMemo(() => {
    const code = activeInvoice?.payment_method?.toUpperCase()
    if (code) {
      const found = paymentMethods.find((m) => m.code.toUpperCase() === code)
      if (found) return found
    }
    return currentMethod
  }, [activeInvoice?.payment_method, paymentMethods, currentMethod])

  const isCryptoSelected = currentMethod.category === 'crypto' || currentMethod.rail === 'crypto'
  const estimatedSubtotalIDR = estimateIDRFromUSDCents(finalPrice, fxRate)
  const estimatedTotal = finalPrice
  const estimatedTotalIDR =
    estimatedSubtotalIDR > 0
      ? estimatedSubtotalIDR + (currentMethod.fee_by_customer ? currentMethod.fee_idr : 0)
      : 0

  const checkout = useMutation({
    mutationFn: () =>
      request<CheckoutResult>('/billing/checkout', {
        method: 'POST',
        body: {
          plan_code: planCodeParam,
          coupon_code: downgradeNoCoupon
            ? undefined
            : (appliedCoupon ?? (coupon.trim() ? coupon.trim().toUpperCase() : undefined)),
          use_credit: useCredit,
          payment_method: isFreeCheckout ? undefined : selectedMethod,
        },
      }),
    onSuccess: (result) => {
      setCreatedInvoice({
        number: result.invoice_number,
        plan_code: planCodeParam,
        rail: result.rail,
        payable_currency: result.payable_currency,
        total_usd_cents: result.total_usd_cents ?? finalPrice,
        fx_rate: result.fx_rate,
        total_idr: result.total_idr ?? 0,
        fee_idr: result.fee_idr ?? 0,
        status: result.status,
        payment_method: result.payment_method ?? selectedMethod,
        reference: result.reference,
        payment_url: result.payment_url,
        va_number: result.va_number,
        qr_string: result.qr_string,
        expires_at: result.expires_at,
      })
      const next = new URLSearchParams(params)
      next.set('invoice', result.invoice_number)
      setParams(next, { replace: true })
    },
  })

  const handleApplyCoupon = () => {
    if (!coupon.trim()) return
    setAppliedCoupon(coupon.trim().toUpperCase())
    setCouponDiscount(Math.round(basePrice * 0.1))
  }

  const handleCopy = (text: string) => {
    if (!text) return
    void navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleResetInvoice = () => {
    setCreatedInvoice(null)
    checkout.reset()
    const next = new URLSearchParams(params)
    next.delete('invoice')
    setParams(next, { replace: true })
  }

  const viewMode: 'form' | 'pending' | 'receipt' | 'expired' = !activeInvoice
    ? 'form'
    : activeInvoice.status === 'paid' || activeInvoice.status === 'success'
      ? 'receipt'
      : activeInvoice.status === 'expired' || activeInvoice.status === 'cancelled'
        ? 'expired'
        : 'pending'

  const activeStep = viewMode === 'form' ? 1 : viewMode === 'receipt' ? 3 : 2

  const expiresAtUtc = activeInvoice?.expires_at?.utc ?? null
  const expiresAtMs = useMemo(() => {
    if (!expiresAtUtc) return null
    const parsed = new Date(expiresAtUtc).getTime()
    return Number.isFinite(parsed) ? parsed : null
  }, [expiresAtUtc])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expiresAtMs || viewMode !== 'pending') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [expiresAtMs, viewMode])

  const remainingMs = expiresAtMs ? Math.max(0, expiresAtMs - now) : FALLBACK_WINDOW_MS
  const currentFee = formatFeeDisplay(currentMethod)

  const paidAtLabel = useMemo(() => {
    if (activeInvoice?.paid_at?.wib) return activeInvoice.paid_at.wib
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
  }, [activeInvoice?.paid_at?.wib])

  const errorMessage = checkout.isError
    ? checkout.error instanceof Error
      ? checkout.error.message
      : 'Gagal membuat tagihan transaksi.'
    : invoiceQuery.isError && !activeInvoice
      ? invoiceQuery.error instanceof Error
        ? invoiceQuery.error.message
        : 'Tagihan tidak ditemukan.'
      : null

  return (
    <>
      <CheckoutMobileView
        mode={viewMode}
        planCode={effectivePlanCode}
        planName={activePlan?.name ?? 'Paket Langganan'}
        planAudience={
          activePlan ? getPlanAudience(activePlan) : 'Akses pemantauan dan eksekusi sinyal trading.'
        }
        benefits={benefits}
        plansLoading={plans.isLoading}
        methods={paymentMethods}
        selectedMethod={selectedMethod}
        onSelectMethod={setSelectedMethod}
        currentMethod={currentMethod}
        invoiceMethod={invoiceMethod}
        copied={copied}
        onCopy={handleCopy}
        basePrice={basePrice}
        finalPrice={finalPrice}
        prorationDiscount={isUpgradeProration ? prorationDiscount : 0}
        creditDiscount={creditDiscount}
        minFloorApplied={Boolean(quote?.min_floor_applied)}
        downgradeNoCoupon={downgradeNoCoupon}
        requiresScheduleDowngrade={requiresScheduleDowngrade}
        isSchedulingDowngrade={scheduleDowngrade.isPending}
        scheduleNotice={scheduleNotice}
        onScheduleDowngrade={() => scheduleDowngrade.mutate()}
        fxRate={fxRate}
        estimatedTotal={estimatedTotal}
        estimatedTotalIDR={estimatedTotalIDR}
        coupon={coupon}
        onCouponChange={setCoupon}
        appliedCoupon={appliedCoupon}
        couponDiscount={effectiveCouponDiscount}
        couponError={
          appliedCoupon && quoteQuery.isError
            ? quoteQuery.error instanceof Error
              ? quoteQuery.error.message
              : 'Kode voucher tidak dapat diterapkan.'
            : null
        }
        couponEligibility={couponEligibility}
        isFreeCheckout={isFreeCheckout}
        checkoutReturnTo={checkoutReturnTo}
        onRecheckEligibility={() => void quoteQuery.refetch()}
        isRecheckingEligibility={quoteQuery.isFetching}
        onApplyCoupon={handleApplyCoupon}
        onRemoveCoupon={() => {
          setAppliedCoupon(null)
          setCouponDiscount(0)
          setCoupon('')
        }}
        useCredit={useCredit}
        onUseCreditChange={setUseCredit}
        isSubmitting={checkout.isPending}
        isCheckingStatus={invoiceQuery.isFetching}
        errorMessage={errorMessage}
        onSubmit={() => checkout.mutate()}
        onCheckStatus={() => void invoiceQuery.refetch()}
        onResetInvoice={handleResetInvoice}
        onBack={() => navigate('/langganan')}
        onOpenInvoices={() => navigate('/langganan')}
        onOpenDashboard={() => navigate('/dashboard')}
        invoice={activeInvoice}
      />

      {/* Tampilan Desktop (>= lg) */}
      <div className="hidden flex-col gap-5 lg:flex">
        <PageHeader
          title="Checkout & Pembayaran"
          description="Selesaikan pembayaran langsung di halaman ini. Status langganan diperbarui otomatis."
          actions={
            <Button variant="outline" size="sm" onClick={() => navigate('/langganan')} className="gap-1.5 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Pilihan Paket
            </Button>
          }
        />

        {/* Stepper 3 langkah terstruktur */}
        <ol
          aria-label="Tahapan checkout"
          className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs"
        >
          {CHECKOUT_STEPS.map((item, idx) => {
            const isDone = activeStep > item.step
            const isCurrent = activeStep === item.step
            return (
              <li key={item.step} className="flex flex-1 items-center gap-2">
                <span
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold transition-colors',
                    isDone
                      ? 'bg-emerald-600 text-white dark:bg-emerald-500'
                      : isCurrent
                        ? 'bg-foreground text-background'
                        : 'border border-border bg-secondary text-muted-foreground',
                  )}
                >
                  {isDone ? <Check className="h-3.5 w-3.5" /> : item.step}
                </span>
                <span
                  className={cn(
                    'font-medium',
                    isCurrent || isDone ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {item.label}
                </span>
                {idx < CHECKOUT_STEPS.length - 1 && <span className="ml-2 h-px flex-1 bg-border" />}
              </li>
            )
          })}
        </ol>

        {errorMessage && <Alert variant="destructive">{errorMessage}</Alert>}

        {invoiceParam && !activeInvoice && invoiceQuery.isLoading ? (
          <div className="grid gap-6 lg:grid-cols-12">
            <Skeleton className="h-96 rounded-2xl lg:col-span-7" />
            <Skeleton className="h-80 rounded-2xl lg:col-span-5" />
          </div>
        ) : viewMode !== 'form' && activeInvoice ? (
          <CheckoutPaymentView
            mode={viewMode}
            invoice={activeInvoice}
            invoiceMethod={invoiceMethod}
            planName={activePlan?.name ?? effectivePlanCode.toUpperCase()}
            remainingMs={remainingMs}
            paidAtLabel={paidAtLabel}
            copied={copied}
            isCheckingStatus={invoiceQuery.isFetching}
            onCopy={handleCopy}
            onCheckStatus={() => void invoiceQuery.refetch()}
            onResetInvoice={handleResetInvoice}
          />
        ) : (
          /* LANGKAH 1: PILIH METODE & KONFIRMASI (2 KOLOM RAPI) */
          <div className="grid gap-6 lg:grid-cols-12">
            {/* KOLOM KIRI (7 Kolom): Paket Ringkas + Pilihan Kanal Bayar */}
            <div className="space-y-5 lg:col-span-7">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-foreground" />
                      <CardTitle className="text-sm font-semibold">Paket yang Dipilih</CardTitle>
                    </div>
                    <Badge variant="outline" className="text-xs uppercase">
                      {effectivePlanCode}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  {plans.isLoading ? (
                    <Skeleton className="h-24 w-full" />
                  ) : (
                    <div className="space-y-3 rounded-xl border border-border bg-secondary/20 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className="text-base font-bold text-foreground">
                            {activePlan?.name ?? 'Paket Langganan'}
                          </h4>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                            {activePlan
                              ? getPlanAudience(activePlan)
                              : 'Akses pemantauan dan eksekusi sinyal trading.'}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-lg font-bold tabular-nums text-foreground">{formatUSD(basePrice)}</p>
                          <p className="text-[11px] text-muted-foreground">/ 30 hari</p>
                        </div>
                      </div>
                      {benefits.length > 0 && (
                        <ul className="grid gap-1.5 border-t border-border/80 pt-3 text-xs sm:grid-cols-2">
                          {benefits.map((b) => (
                            <li key={b.label} className="flex items-center gap-1.5 text-foreground">
                              <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span className="truncate">{b.label}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              {isFreeCheckout ? (
                <Card className="border-emerald-500/30 bg-emerald-500/[0.05]">
                  <CardHeader className="pb-3">
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <CardTitle className="text-sm font-semibold">Aktivasi Tanpa Pembayaran ($0)</CardTitle>
                    </div>
                    <CardDescription className="text-xs leading-relaxed">
                      Total tagihan bulan pertama Anda $0. Paket langsung aktif selama 30 hari tanpa perlu memilih
                      metode pembayaran. Bulan berikutnya berlaku tarif normal paket ({formatUSD(basePrice)}/bulan)
                      bila Anda memperpanjang.
                    </CardDescription>
                  </CardHeader>
                </Card>
              ) : (
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex items-center gap-2">
                      <Wallet className="h-4 w-4 text-foreground" />
                      <CardTitle className="text-sm font-semibold">Pilih Metode Pembayaran</CardTitle>
                    </div>
                    <CardDescription className="text-xs">
                      QRIS bebas biaya layanan (mendukung DANA, ShopeePay, GoPay, OVO &amp; m-banking). Virtual Account
                      menampilkan biaya kanal secara transparan.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {PAYMENT_CATEGORIES.map((group) => {
                      const items = paymentMethods.filter((m) => m.category === group.id)
                      if (items.length === 0) return null
                      return (
                        <div key={group.id} className="space-y-2">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {group.label}
                          </p>
                          <div className="space-y-2">
                            {items.map((method) => {
                              const isSelected = selectedMethod === method.code
                              const fee = formatFeeDisplay(method)
                              return (
                                <button
                                  key={method.code}
                                  type="button"
                                  onClick={() => setSelectedMethod(method.code)}
                                  className={cn(
                                    'flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-all',
                                    isSelected
                                      ? 'border-foreground bg-secondary/40 shadow-xs'
                                      : 'border-border bg-card hover:border-foreground/40 hover:bg-secondary/20',
                                  )}
                                >
                                  <div className="flex min-w-0 items-center gap-3">
                                    <PaymentChannelBadge code={method.code} />
                                    <div className="min-w-0">
                                      <p className="truncate text-xs font-semibold text-foreground">{method.name}</p>
                                      <p className="truncate text-[11px] text-muted-foreground">{method.description}</p>
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2.5">
                                    <span
                                      className={cn(
                                        'rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums',
                                        fee.isFree
                                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                          : 'bg-secondary text-muted-foreground',
                                      )}
                                    >
                                      {fee.label}
                                    </span>
                                    <span
                                      className={cn(
                                        'flex h-4 w-4 items-center justify-center rounded-full border',
                                        isSelected ? 'border-foreground bg-foreground' : 'border-muted-foreground/40',
                                      )}
                                    >
                                      {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-background" />}
                                    </span>
                                  </div>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}
                  </CardContent>
                </Card>
              )}
            </div>

            {/* KOLOM KANAN (5 Kolom): Ringkasan Tagihan + Voucher & Kredit Terpadu */}
            <div className="lg:col-span-5">
              <Card className="sticky top-20 border-border">
                <CardHeader className="border-b border-border pb-3">
                  <CardTitle className="text-sm font-bold">Ringkasan Tagihan</CardTitle>
                  <CardDescription className="text-xs">Rincian harga &amp; promo sebelum tagihan terbit.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  {/* Voucher & Saldo Kredit terpadu di ringkasan */}
                  <div className="space-y-2.5 rounded-xl border border-border bg-secondary/20 p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                      <Tag className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Voucher &amp; Saldo Kredit</span>
                    </div>
                    {downgradeNoCoupon ? (
                      <p className="rounded-lg border border-border bg-background/80 px-2.5 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                        Pembayaran downgrade paket berlaku harga penuh tanpa kupon atau voucher.
                      </p>
                    ) : (
                      <>
                        <div className="flex gap-2">
                          <Label htmlFor="coupon-input" className="sr-only">
                            Kode Voucher
                          </Label>
                          <Input
                            id="coupon-input"
                            value={coupon}
                            onChange={(e) => setCoupon(e.target.value.toUpperCase())}
                            placeholder="Kode promo (opsional)"
                            className="h-8 bg-background font-mono text-xs"
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={handleApplyCoupon}
                            disabled={!coupon.trim()}
                            className="h-8 shrink-0 text-xs font-semibold"
                          >
                            Terapkan
                          </Button>
                        </div>
                        {appliedCoupon && quoteQuery.isError && (
                          <p className="text-[11px] text-destructive">
                            {quoteQuery.error instanceof Error
                              ? quoteQuery.error.message
                              : 'Kode voucher tidak dapat diterapkan.'}
                          </p>
                        )}
                        {appliedCoupon && !quoteQuery.isError && !couponIneligible && (
                          <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11.5px] font-medium text-emerald-800 dark:text-emerald-300">
                            <span>
                              Voucher <strong>{appliedCoupon}</strong> diterapkan
                            </span>
                            <button
                              type="button"
                              className="text-[11px] text-muted-foreground underline hover:text-foreground"
                              onClick={() => {
                                setAppliedCoupon(null)
                                setCouponDiscount(0)
                                setCoupon('')
                              }}
                            >
                              Hapus
                            </button>
                          </div>
                        )}
                        {couponEligibility && (
                          <PromoEligibilityPanel
                            eligibility={couponEligibility}
                            returnTo={checkoutReturnTo}
                            onRecheck={() => void quoteQuery.refetch()}
                            isRechecking={quoteQuery.isFetching}
                          />
                        )}
                      </>
                    )}
                    <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-foreground">
                      <input
                        type="checkbox"
                        checked={useCredit}
                        onChange={(e) => setUseCredit(e.target.checked)}
                        className="rounded border-input accent-foreground"
                      />
                      <span>Gunakan saldo kredit akun jika tersedia</span>
                    </label>
                  </div>

                  {/* Breakdown harga */}
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Harga Paket ({activePlan?.name ?? effectivePlanCode})</span>
                      <span className="font-medium tabular-nums text-foreground">{formatUSD(basePrice)}</span>
                    </div>
                    {isUpgradeProration && (
                      <div className="flex justify-between font-medium text-emerald-600 dark:text-emerald-400">
                        <span>Potongan Prorata Sisa Paket Lama</span>
                        <span className="tabular-nums">- {formatUSD(prorationDiscount)}</span>
                      </div>
                    )}
                    {effectiveCouponDiscount > 0 && (
                      <div className="flex justify-between font-medium text-emerald-600 dark:text-emerald-400">
                        <span>Potongan Voucher</span>
                        <span className="tabular-nums">- {formatUSD(effectiveCouponDiscount)}</span>
                      </div>
                    )}
                    {creditDiscount > 0 ? (
                      <div className="flex justify-between font-medium text-emerald-600 dark:text-emerald-400">
                        <span>Saldo Kredit Digunakan</span>
                        <span className="tabular-nums">- {formatUSD(creditDiscount)}</span>
                      </div>
                    ) : useCredit ? (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Saldo Kredit</span>
                        <span>Dihitung otomatis saat terbit</span>
                      </div>
                    ) : null}
                    {quote?.min_floor_applied && (
                      <p className="rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                        Minimal tagihan gateway $1.00 diterapkan untuk transaksi berbayar.
                      </p>
                    )}
                    {!isFreeCheckout && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Metode Dipilih</span>
                        <span className="font-medium text-foreground">{currentMethod.name}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-muted-foreground">
                      <span>Biaya Layanan</span>
                      <span
                        className={cn(
                          'font-medium tabular-nums',
                          currentFee.isFree ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground',
                        )}
                      >
                        {isCryptoSelected
                          ? 'Network fee (BEP20)'
                          : currentFee.isFree
                            ? 'Gratis'
                            : currentMethod.fee_idr > 0
                              ? `+ ${formatIDR(currentMethod.fee_idr)}`
                              : 'Ditanggung pembeli'}
                      </span>
                    </div>
                    {!isCryptoSelected && fxRate > 0 && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Estimasi Kurs</span>
                        <span className="tabular-nums">1 USD ≈ {formatIDR(Math.round(fxRate))}</span>
                      </div>
                    )}
                    <div className="flex items-baseline justify-between border-t border-border pt-3">
                      <div>
                        <p className="text-sm font-bold text-foreground">Total Pembayaran</p>
                        <p className="text-[11px] text-muted-foreground">
                          {isCryptoSelected
                            ? 'Dibayar dalam USDT (BEP20)'
                            : estimatedTotalIDR > 0
                              ? `Setara ${formatUSD(finalPrice)} · Masa aktif 30 hari`
                              : 'Masa aktif 30 hari'}
                        </p>
                      </div>
                      <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                        {isCryptoSelected
                          ? formatUSD(estimatedTotal)
                          : estimatedTotalIDR > 0
                            ? formatIDR(estimatedTotalIDR)
                            : formatUSD(estimatedTotal)}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    {isUpgradeProration && (
                      <p className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11.5px] text-emerald-800 dark:text-emerald-300">
                        Upgrade aktif langsung hari ini untuk 30 hari penuh.
                      </p>
                    )}
                    {scheduleNotice && <Alert>{scheduleNotice}</Alert>}
                    {requiresScheduleDowngrade ? (
                      <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
                        <p className="leading-relaxed text-foreground">
                          Paket Anda saat ini masih aktif. Perubahan ke paket lebih rendah dijadwalkan untuk mulai
                          pada akhir periode berjalan tanpa potongan voucher.
                        </p>
                        <Button
                          className="w-full text-xs font-semibold"
                          size="sm"
                          disabled={scheduleDowngrade.isPending}
                          onClick={() => scheduleDowngrade.mutate()}
                        >
                          {scheduleDowngrade.isPending
                            ? 'Menjadwalkan…'
                            : 'Jadwalkan Ganti Paket di Akhir Periode'}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        className="w-full gap-1.5 text-xs font-semibold"
                        size="sm"
                        disabled={checkout.isPending || couponIneligible}
                        onClick={() => checkout.mutate()}
                      >
                        {checkout.isPending
                          ? isFreeCheckout
                            ? 'Mengaktifkan Paket...'
                            : 'Memproses Tagihan...'
                          : isFreeCheckout
                            ? 'Aktifkan Paket Gratis'
                            : 'Konfirmasi & Buat Tagihan'}
                      </Button>
                    )}
                    <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
                      Dengan melanjutkan, Anda menyetujui Ketentuan Layanan dan Kebijakan Pengembalian Dana ILA
                      Platform.
                    </p>
                  </div>

                  <div className="flex items-center justify-center gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Transaksi aman &amp; verifikasi otomatis</span>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
