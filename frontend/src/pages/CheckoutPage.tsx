import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, ArrowLeft, Check, Loader2, ShieldCheck, Sparkles, Tag, Wallet } from 'lucide-react'
import { useOptionalAuthContext } from '@/features/auth/auth-context'
import { request } from '@/lib/http'
import { publicPlanApi } from '@/lib/admin-api'
import { tierLabel, tierRank } from '@/lib/tier'
import { formatDateWIB, formatIDR, formatUSD } from '@/features/admin/lib/format'
import { cn } from '@/lib/utils'
import {
  Alert,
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
import { CheckoutMobileView, type CouponStatus } from '@/pages/components/CheckoutMobileView'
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
  billing_action?: string
  rail?: 'fiat' | 'crypto' | string
  payable_currency?: string
  amount_usd_cents?: number
  proration_usd_cents?: number
  discount_usd_cents?: number
  credit_usd_cents?: number
  total_usd_cents: number
  fx_rate?: number
  total_idr?: number
  fee_idr?: number
  status: string
  coupon_code?: string
  payment_method?: string
  payment_url?: string
  va_number?: string
  qr_string?: string
  created_at?: TimePair
  expires_at?: TimePair
  paid_at?: TimePair | null
}

const FALLBACK_WINDOW_MS = 24 * 60 * 60 * 1000

const PAID_CHECKOUT_STEPS = [
  { step: 1, label: 'Pilih Metode' },
  { step: 2, label: 'Bayar Tagihan' },
  { step: 3, label: 'Paket Aktif' },
] as const

const FREE_CHECKOUT_STEPS = [
  { step: 1, label: 'Konfirmasi' },
  { step: 2, label: 'Paket Aktif' },
] as const

export default function CheckoutPage() {
  const navigate = useNavigate()
  const auth = useOptionalAuthContext()
  const user = auth?.user ?? null
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const planCodeParam = params.get('paket') ?? 'basic'
  const voucherParam = (params.get('voucher') ?? '').trim().toUpperCase()
  const invoiceParam = params.get('invoice') ?? ''

  const [selectedMethod, setSelectedMethod] = useState<string>('SP')
  const [coupon, setCoupon] = useState(voucherParam)
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(voucherParam || null)
  const [useCredit, setUseCredit] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null)
  const [statusCheckHint, setStatusCheckHint] = useState<string | null>(null)
  const [createdInvoice, setCreatedInvoice] = useState<CheckoutInvoiceState | null>(null)

  const [initialTier, setInitialTier] = useState<string | null>(() => user?.tier ?? null)
  if (initialTier === null && user?.tier) {
    setInitialTier(user.tier)
  }
  const refreshedPaidInvoiceRef = useRef<string | null>(null)
  const lastAutoSyncAtRef = useRef<number>(0)
  const hintTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current)
      }
    }
  }, [])

  const customerInfo = useMemo(
    () => ({ name: user?.name, email: user?.email }),
    [user?.name, user?.email],
  )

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
      setScheduleNotice('Perubahan paket dijadwalkan aktif di akhir periode berjalan.')
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] })
    },
  })

  const activeInvoiceNumber = createdInvoice?.number ?? invoiceParam

  const invoiceQuery = useQuery({
    queryKey: ['billing', 'invoice', activeInvoiceNumber],
    queryFn: () => request<InvoiceDetailResponse>(`/billing/invoices/${encodeURIComponent(activeInvoiceNumber)}`),
    enabled: Boolean(activeInvoiceNumber),
    refetchInterval: (query) => {
      const status = query.state.data?.status ?? createdInvoice?.status
      return status === 'pending' ? 3000 : false
    },
  })

  const activeInvoice = useMemo<CheckoutInvoiceState | null>(() => {
    const polled = invoiceQuery.data
    if (polled) {
      return {
        number: polled.number,
        plan_code: polled.plan_code,
        billing_action: polled.billing_action ?? createdInvoice?.billing_action,
        rail: polled.rail || createdInvoice?.rail,
        payable_currency: polled.payable_currency || createdInvoice?.payable_currency,
        amount_usd_cents: polled.amount_usd_cents ?? createdInvoice?.amount_usd_cents,
        proration_usd_cents: polled.proration_usd_cents ?? createdInvoice?.proration_usd_cents,
        discount_usd_cents: polled.discount_usd_cents ?? createdInvoice?.discount_usd_cents,
        credit_usd_cents: polled.credit_usd_cents ?? createdInvoice?.credit_usd_cents,
        total_usd_cents: polled.total_usd_cents ?? createdInvoice?.total_usd_cents ?? 0,
        fx_rate: polled.fx_rate ?? createdInvoice?.fx_rate,
        total_idr: polled.total_idr ?? createdInvoice?.total_idr ?? 0,
        fee_idr: polled.fee_idr ?? createdInvoice?.fee_idr ?? 0,
        status: polled.status,
        coupon_code: polled.coupon_code || createdInvoice?.coupon_code,
        payment_method: polled.payment_method || createdInvoice?.payment_method,
        payment_url: polled.payment_url || createdInvoice?.payment_url,
        va_number: polled.va_number || createdInvoice?.va_number,
        qr_string: polled.qr_string || createdInvoice?.qr_string,
        created_at: polled.created_at ?? createdInvoice?.created_at,
        expires_at: polled.expires_at ?? createdInvoice?.expires_at,
        paid_at: polled.paid_at ?? createdInvoice?.paid_at,
      }
    }
    return createdInvoice
  }, [invoiceQuery.data, createdInvoice])

  useEffect(() => {
    const status = activeInvoice?.status
    const number = activeInvoice?.number
    if ((status === 'paid' || status === 'success') && number && refreshedPaidInvoiceRef.current !== number) {
      refreshedPaidInvoiceRef.current = number
      setStatusCheckHint(null)
      // Langsung segarkan profil & hak tier pengguna tanpa perlu refresh halaman.
      if (auth?.refreshUser) {
        void auth.refreshUser()
      } else {
        void queryClient.invalidateQueries({ queryKey: ['billing'] })
      }
    }
  }, [activeInvoice?.status, activeInvoice?.number, auth, queryClient])

  const effectivePlanCode = activeInvoice?.plan_code || planCodeParam
  const activePlan = useMemo(() => {
    return (plans.data ?? []).find((p) => p.code === effectivePlanCode) ?? null
  }, [plans.data, effectivePlanCode])
  const planDisplayName = tierLabel(effectivePlanCode)
  const benefits = activePlan ? formatPlanBenefits(activePlan) : []

  const basePrice = quote?.subtotal_usd_cents ?? activePlan?.price_usd_cents ?? 300
  const prorationDiscount = quote?.proration_usd_cents ?? 0
  const effectiveCouponDiscount = quote?.discount_usd_cents ?? 0
  const creditDiscount = quote?.credit_used_usd_cents ?? 0
  const finalPrice = quote ? quote.total_usd_cents : basePrice
  const fxRate = quote?.fx_rate || activePlan?.fx_rate || 0
  const downgradeNoCoupon = Boolean(quote?.downgrade_no_coupon)
  const requiresScheduleDowngrade = Boolean(quote?.requires_schedule_downgrade)
  const renewalBlockedReason = quote?.renewal_blocked_reason ?? null
  const renewalOpensAtWib = quote?.renewal_opens_at?.utc
    ? formatDateWIB(quote.renewal_opens_at.utc)
    : null
  const isUpgradeProration = quote?.billing_action === 'upgrade' && prorationDiscount > 0
  const couponEligibility = quote?.coupon_eligibility ?? null
  const couponIneligible = Boolean(couponEligibility && !couponEligibility.eligible)
  const isFreeCheckout = Boolean(quote) && finalPrice === 0 && !couponIneligible

  // Status kupon eksplisit agar kode acak tidak sempat memicu badge hijau sebelum verifikasi server selesai.
  const couponStatus: CouponStatus = !appliedCoupon
    ? 'idle'
    : quoteQuery.isFetching
      ? 'checking'
      : quoteQuery.isError
        ? 'invalid'
        : quote?.coupon_code && !couponIneligible
          ? 'applied'
          : 'idle'

  const couponErrorMessage =
    couponStatus === 'invalid'
      ? quoteQuery.error instanceof Error
        ? quoteQuery.error.message
        : 'Kode voucher tidak valid atau telah habis.'
      : null

  const checkoutReturnTo = `/app/langganan/bayar?${new URLSearchParams({
    paket: planCodeParam,
    ...(appliedCoupon ? { voucher: appliedCoupon } : {}),
  }).toString()}`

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
  const hasFiatMethod = paymentMethods.some((m) => m.category !== 'crypto' && m.rail !== 'crypto')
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
            : couponStatus === 'applied' && appliedCoupon
              ? appliedCoupon
              : !appliedCoupon && coupon.trim()
                ? coupon.trim().toUpperCase()
                : undefined,
          use_credit: useCredit,
          payment_method: isFreeCheckout ? undefined : currentMethod.code,
        },
      }),
    onSuccess: (result) => {
      const totalCents = result.total_usd_cents ?? finalPrice
      const isFreeRes = totalCents === 0
      setCreatedInvoice({
        number: result.invoice_number,
        plan_code: planCodeParam,
        billing_action: quote?.billing_action,
        rail: result.rail,
        payable_currency: result.payable_currency,
        amount_usd_cents: basePrice,
        proration_usd_cents: prorationDiscount,
        discount_usd_cents: effectiveCouponDiscount,
        credit_usd_cents: creditDiscount,
        total_usd_cents: totalCents,
        fx_rate: result.fx_rate,
        total_idr: result.total_idr ?? 0,
        fee_idr: result.fee_idr ?? 0,
        status: result.status,
        coupon_code: appliedCoupon ?? undefined,
        payment_method: isFreeRes ? undefined : (result.payment_method ?? currentMethod.code),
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
    const cleaned = coupon.trim().toUpperCase()
    if (!cleaned) return
    if (cleaned === appliedCoupon) {
      void quoteQuery.refetch()
      return
    }
    setAppliedCoupon(cleaned)
  }

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null)
    setCoupon('')
  }

  const syncInvoice = useMutation({
    mutationFn: ({ number }: { number: string; manual: boolean }) =>
      request<InvoiceDetailResponse>(`/billing/invoices/${encodeURIComponent(number)}/sync`, {
        method: 'POST',
      }),
    onSuccess: (updated, vars) => {
      queryClient.setQueryData(['billing', 'invoice', vars.number], updated)
      if (vars.manual && updated.status === 'pending') {
        setStatusCheckHint('Pembayaran belum masuk. Coba lagi beberapa detik setelah transfer.')
        if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current)
        hintTimerRef.current = window.setTimeout(() => setStatusCheckHint(null), 4000)
      } else if (updated.status !== 'pending') {
        setStatusCheckHint(null)
      }
    },
  })

  const cancelInvoiceMutation = useMutation({
    mutationFn: (number: string) =>
      request<InvoiceDetailResponse>(`/billing/invoices/${encodeURIComponent(number)}/cancel`, {
        method: 'POST',
      }),
  })

  const { reset: resetCheckout } = checkout
  const { mutate: triggerSyncInvoice } = syncInvoice

  const clearInvoiceSelection = useCallback(() => {
    setCreatedInvoice(null)
    setStatusCheckHint(null)
    resetCheckout()
    const next = new URLSearchParams(params)
    next.delete('invoice')
    setParams(next, { replace: true })
    void queryClient.invalidateQueries({ queryKey: ['billing', 'invoices'] })
    void queryClient.invalidateQueries({ queryKey: ['billing', 'quote'] })
  }, [resetCheckout, params, setParams, queryClient])

  const handleCopy = (text: string, key = 'default') => {
    if (!text) return
    void navigator.clipboard.writeText(text)
    setCopiedKey(key)
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current))
    }, 2000)
  }

  const handleCheckStatus = useCallback(() => {
    if (!activeInvoiceNumber) return
    setStatusCheckHint(null)
    lastAutoSyncAtRef.current = Date.now()
    triggerSyncInvoice({ number: activeInvoiceNumber, manual: true })
  }, [activeInvoiceNumber, triggerSyncInvoice])

  const handleResetInvoice = useCallback(async () => {
    if (activeInvoice && activeInvoice.status === 'pending') {
      try {
        const updated = await cancelInvoiceMutation.mutateAsync(activeInvoice.number)
        // Jika pembayaran ternyata sudah masuk tepat saat user klik ganti metode,
        // langsung tampilkan kwitansi lunas tanpa membuang invoice tersebut.
        if (updated.status === 'paid' || updated.status === 'success') {
          queryClient.setQueryData(['billing', 'invoice', updated.number], updated)
          return
        }
      } catch {
        // Tetap kembalikan ke pilihan metode walau pembatalan jaringan gagal;
        // backend Checkout juga otomatis membatalkan pending lama milik user.
      }
    }
    clearInvoiceSelection()
  }, [activeInvoice, cancelInvoiceMutation, clearInvoiceSelection, queryClient])

  const viewMode: 'form' | 'pending' | 'receipt' | 'expired' = !activeInvoice
    ? 'form'
    : activeInvoice.status === 'paid' || activeInvoice.status === 'success'
      ? 'receipt'
      : activeInvoice.status === 'expired' || activeInvoice.status === 'cancelled'
        ? 'expired'
        : 'pending'

  // Saat user kembali dari tab/aplikasi pembayaran (OxaPay / m-banking / e-wallet)
  // atau tiap 8 detik selama layar pending terlihat (misal scan QRIS dari perangkat lain),
  // langsung cek status aktif ke gateway agar tier terbuka seketika tanpa menunggu retry webhook.
  useEffect(() => {
    if (viewMode !== 'pending' || !activeInvoiceNumber) return
    const triggerAutoSync = () => {
      if (document.visibilityState === 'hidden') return
      const nowMs = Date.now()
      if (nowMs - lastAutoSyncAtRef.current < 3000) return
      lastAutoSyncAtRef.current = nowMs
      triggerSyncInvoice({ number: activeInvoiceNumber, manual: false })
    }
    const intervalId = window.setInterval(triggerAutoSync, 8000)
    window.addEventListener('focus', triggerAutoSync)
    document.addEventListener('visibilitychange', triggerAutoSync)
    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', triggerAutoSync)
      document.removeEventListener('visibilitychange', triggerAutoSync)
    }
  }, [viewMode, activeInvoiceNumber, triggerSyncInvoice])

  const previousTierName = useMemo(() => {
    if (!initialTier) return null
    if (tierRank(effectivePlanCode) > tierRank(initialTier)) {
      return tierLabel(initialTier)
    }
    return null
  }, [effectivePlanCode, initialTier])

  const isFreeFlow = isFreeCheckout || (activeInvoice !== null && activeInvoice.total_usd_cents === 0)
  const steps = isFreeFlow ? FREE_CHECKOUT_STEPS : PAID_CHECKOUT_STEPS
  const activeStep = isFreeFlow
    ? viewMode === 'receipt'
      ? 2
      : 1
    : viewMode === 'form'
      ? 1
      : viewMode === 'receipt'
        ? 3
        : 2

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
    if (activeInvoice?.paid_at?.wib) return `${activeInvoice.paid_at.wib} WIB`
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

  const canApplyCouponDesktop =
    Boolean(coupon.trim()) &&
    couponStatus !== 'checking' &&
    (coupon.trim().toUpperCase() !== appliedCoupon || couponStatus === 'invalid')

  return (
    <>
      <CheckoutMobileView
        mode={viewMode}
        planName={planDisplayName}
        previousTierName={previousTierName}
        planAudience={
          activePlan ? getPlanAudience(activePlan) : 'Akses pemantauan dan eksekusi sinyal trading.'
        }
        benefits={benefits}
        plansLoading={plans.isLoading}
        customer={customerInfo}
        methods={paymentMethods}
        selectedMethod={currentMethod.code}
        onSelectMethod={setSelectedMethod}
        currentMethod={currentMethod}
        invoiceMethod={invoiceMethod}
        copiedKey={copiedKey}
        onCopy={handleCopy}
        basePrice={basePrice}
        finalPrice={finalPrice}
        prorationDiscount={isUpgradeProration ? prorationDiscount : 0}
        creditDiscount={creditDiscount}
        minFloorApplied={Boolean(quote?.min_floor_applied)}
        downgradeNoCoupon={downgradeNoCoupon}
        requiresScheduleDowngrade={requiresScheduleDowngrade}
        renewalBlockedReason={renewalBlockedReason}
        renewalOpensAtWib={renewalOpensAtWib}
        isSchedulingDowngrade={scheduleDowngrade.isPending}
        scheduleNotice={scheduleNotice}
        onScheduleDowngrade={() => scheduleDowngrade.mutate()}
        fxRate={fxRate}
        estimatedTotal={estimatedTotal}
        estimatedTotalIDR={estimatedTotalIDR}
        coupon={coupon}
        onCouponChange={setCoupon}
        appliedCoupon={appliedCoupon}
        couponStatus={couponStatus}
        couponDiscount={effectiveCouponDiscount}
        couponError={couponErrorMessage}
        couponEligibility={couponEligibility}
        isFreeCheckout={isFreeCheckout}
        checkoutReturnTo={checkoutReturnTo}
        onRecheckEligibility={() => void quoteQuery.refetch()}
        isRecheckingEligibility={quoteQuery.isFetching}
        onApplyCoupon={handleApplyCoupon}
        onRemoveCoupon={handleRemoveCoupon}
        useCredit={useCredit}
        onUseCreditChange={setUseCredit}
        isSubmitting={checkout.isPending}
        isCheckingStatus={syncInvoice.isPending || invoiceQuery.isFetching}
        isResettingInvoice={cancelInvoiceMutation.isPending}
        statusCheckHint={statusCheckHint}
        errorMessage={errorMessage}
        onSubmit={() => checkout.mutate()}
        onCheckStatus={handleCheckStatus}
        onResetInvoice={() => void handleResetInvoice()}
        onBack={() => navigate('/langganan')}
        onOpenInvoices={() => navigate('/langganan/riwayat')}
        onOpenDashboard={() => navigate('/dashboard')}
        invoice={activeInvoice}
      />

      {/* Tampilan Desktop (>= lg) */}
      <div className="hidden flex-col gap-5 lg:flex">
        <PageHeader
          title="Checkout"
          description="Selesaikan pembayaran paket Anda"
          actions={
            <Button variant="outline" size="sm" onClick={() => navigate('/langganan')} className="gap-1.5 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Langganan
            </Button>
          }
        />

        {/* Stepper */}
        <ol
          aria-label="Tahapan checkout"
          className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs"
        >
          {steps.map((item, idx) => {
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
                {idx < steps.length - 1 && <span className="ml-2 h-px flex-1 bg-border" />}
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
            planName={planDisplayName}
            previousTierName={previousTierName}
            benefits={benefits}
            customer={customerInfo}
            remainingMs={remainingMs}
            paidAtLabel={paidAtLabel}
            copiedKey={copiedKey}
            isCheckingStatus={syncInvoice.isPending || invoiceQuery.isFetching}
            isResettingInvoice={cancelInvoiceMutation.isPending}
            statusCheckHint={statusCheckHint}
            onCopy={handleCopy}
            onCheckStatus={handleCheckStatus}
            onResetInvoice={() => void handleResetInvoice()}
          />
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* KOLOM KIRI (7 Kolom): Paket Ringkas + Kartu Pilihan Kanal Bayar */}
            <div className="space-y-5 lg:col-span-7">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-foreground" />
                    <CardTitle className="text-sm font-semibold">Paket yang Dipilih</CardTitle>
                  </div>
                </CardHeader>
                <CardContent>
                  {plans.isLoading ? (
                    <Skeleton className="h-24 w-full" />
                  ) : (
                    <div className="space-y-3 rounded-xl border border-border bg-secondary/20 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className="text-base font-bold text-foreground">Paket {planDisplayName}</h4>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                            {activePlan
                              ? getPlanAudience(activePlan)
                              : 'Akses pemantauan dan eksekusi sinyal trading.'}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-lg font-bold tabular-nums text-foreground">{formatUSD(basePrice)}</p>
                          <p className="text-[11px] text-muted-foreground">30 hari</p>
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
                  <CardHeader className="pb-4">
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <CardTitle className="text-sm font-semibold">Aktivasi Gratis</CardTitle>
                    </div>
                    <CardDescription className="text-xs leading-relaxed">
                      Gratis 30 hari pertama. Selanjutnya {formatUSD(basePrice)}/bulan.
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
                          <div className="grid grid-cols-2 gap-2.5">
                            {items.map((method) => {
                              const isSelected = currentMethod.code === method.code
                              return (
                                <button
                                  key={method.code}
                                  type="button"
                                  data-selected={isSelected}
                                  onClick={() => setSelectedMethod(method.code)}
                                  className={cn(
                                    'payment-method-card flex flex-col justify-between gap-3 rounded-xl border p-3.5 text-left transition-[border-color,background-color,transform] duration-150 ease-out active:scale-[0.98]',
                                    isSelected
                                      ? 'border-foreground bg-secondary/45 shadow-xs ring-1 ring-foreground/20'
                                      : 'border-border bg-card',
                                  )}
                                >
                                  <div className="flex w-full items-center justify-between gap-2">
                                    <PaymentChannelBadge code={method.code} active={isSelected} />
                                    <span
                                      className={cn(
                                        'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                                        isSelected ? 'border-foreground bg-foreground text-background' : 'border-muted-foreground/40',
                                      )}
                                    >
                                      {isSelected && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                                    </span>
                                  </div>
                                  <p className="truncate text-xs font-semibold text-foreground">{method.name}</p>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}
                    {!hasFiatMethod && (
                      <div className="rounded-xl border border-border/80 bg-secondary/30 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
                        Pembayaran Rupiah (QRIS &amp; Virtual Account) sedang dalam pemeliharaan.
                        Pembayaran otomatis saat ini tersedia via <span className="font-medium text-foreground">USDT (BEP20)</span>.
                        Untuk pembayaran transfer Rupiah manual, hubungi{' '}
                        <a
                          href="mailto:support@ilatrading.com"
                          className="font-medium text-foreground underline underline-offset-2"
                        >
                          support@ilatrading.com
                        </a>{' '}
                        atau admin di Discord resmi.
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}
            </div>

            {/* KOLOM KANAN (5 Kolom): Ringkasan Tagihan + Voucher & Kredit */}
            <div className="lg:col-span-5">
              <Card className="sticky top-20 border-border">
                <CardHeader className="border-b border-border pb-3">
                  <CardTitle className="text-sm font-bold">Ringkasan Tagihan</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  {/* Voucher & Saldo Kredit */}
                  <div className="space-y-2.5 rounded-xl border border-border bg-secondary/20 p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                      <Tag className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>{downgradeNoCoupon ? 'Saldo Kredit' : 'Voucher & Saldo Kredit'}</span>
                    </div>
                    {!downgradeNoCoupon && (
                      <>
                        <div className="flex gap-2">
                          <Label htmlFor="coupon-input" className="sr-only">
                            Kode Voucher
                          </Label>
                          <Input
                            id="coupon-input"
                            value={coupon}
                            onChange={(e) => setCoupon(e.target.value.toUpperCase())}
                            placeholder="Masukkan kode promo"
                            className="h-8 bg-background font-mono text-xs"
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={handleApplyCoupon}
                            disabled={!canApplyCouponDesktop}
                            className="h-8 shrink-0 text-xs font-semibold"
                          >
                            {couponStatus === 'checking' ? 'Cek...' : 'Terapkan'}
                          </Button>
                        </div>

                        {couponStatus === 'checking' && (
                          <div className="flex items-center gap-2 rounded-lg border border-border bg-background/80 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                            <span>Memeriksa kode voucher...</span>
                          </div>
                        )}

                        {couponStatus === 'invalid' && (
                          <div
                            role="alert"
                            className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11.5px] font-medium text-destructive"
                          >
                            <span className="flex items-center gap-1.5">
                              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                              <span>{couponErrorMessage || 'Kode voucher tidak valid atau telah habis.'}</span>
                            </span>
                            <button
                              type="button"
                              className="shrink-0 text-[11px] underline hover:opacity-80"
                              onClick={handleRemoveCoupon}
                            >
                              Hapus
                            </button>
                          </div>
                        )}

                        {couponStatus === 'applied' && appliedCoupon && (
                          <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11.5px] font-medium text-emerald-800 dark:text-emerald-300">
                            <span className="flex items-center gap-1.5">
                              <Check className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                Voucher <strong>{appliedCoupon}</strong> diterapkan
                              </span>
                            </span>
                            <button
                              type="button"
                              className="text-[11px] text-muted-foreground underline hover:text-foreground"
                              onClick={handleRemoveCoupon}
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
                      <span>Harga Paket</span>
                      <span className="font-medium tabular-nums text-foreground">{formatUSD(basePrice)}</span>
                    </div>
                    {isUpgradeProration && (
                      <div className="flex justify-between font-medium text-emerald-600 dark:text-emerald-400">
                        <span>Potongan sisa paket</span>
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
                        <span>Saldo Kredit</span>
                        <span className="tabular-nums">- {formatUSD(creditDiscount)}</span>
                      </div>
                    ) : useCredit ? (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Saldo Kredit</span>
                        <span>Dihitung saat terbit</span>
                      </div>
                    ) : null}
                    {quote?.min_floor_applied && (
                      <p className="rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                        Minimal transaksi $1.
                      </p>
                    )}

                    {!isFreeCheckout && (
                      <>
                        <div className="flex justify-between text-muted-foreground">
                          <span>Metode Dipilih</span>
                          <span className="font-medium text-foreground">{currentMethod.name}</span>
                        </div>
                        <div className="flex justify-between text-muted-foreground">
                          <span>Biaya Layanan</span>
                          <span
                            className={cn(
                              'font-medium tabular-nums',
                              currentFee.isFree ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground',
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
                        {!isCryptoSelected && fxRate > 0 && (
                          <div className="flex justify-between text-muted-foreground">
                            <span>Estimasi Kurs</span>
                            <span className="tabular-nums">1 USD = {formatIDR(Math.round(fxRate))}</span>
                          </div>
                        )}
                      </>
                    )}

                    <div className="flex items-baseline justify-between border-t border-border pt-3">
                      <div>
                        <p className="text-sm font-bold text-foreground">Total Pembayaran</p>
                        <p className="text-[11px] text-muted-foreground">
                          {isFreeCheckout
                            ? 'Masa aktif 30 hari'
                            : isCryptoSelected
                              ? 'USDT BEP20 · 30 hari'
                              : estimatedTotalIDR > 0
                                ? `Setara ${formatUSD(finalPrice)} · 30 hari`
                                : 'Masa aktif 30 hari'}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'text-2xl font-bold tracking-tight tabular-nums',
                          isFreeCheckout ? 'text-emerald-700 dark:text-emerald-400' : 'text-foreground',
                        )}
                      >
                        {isFreeCheckout
                          ? '$0 · Gratis'
                          : isCryptoSelected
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
                    {renewalBlockedReason ? (
                      <div className="space-y-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
                        <p className="leading-relaxed text-foreground">{renewalBlockedReason}</p>
                        {renewalOpensAtWib && (
                          <p className="text-[11px] text-muted-foreground">
                            Dibuka mulai <strong className="text-foreground">{renewalOpensAtWib}</strong>.
                          </p>
                        )}
                        <Button
                          variant="outline"
                          className="w-full text-xs font-semibold"
                          size="sm"
                          onClick={() => navigate('/langganan')}
                        >
                          Kembali ke Langganan
                        </Button>
                      </div>
                    ) : requiresScheduleDowngrade ? (
                      <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
                        <p className="leading-relaxed text-foreground">
                          Paket aktif masih berjalan. Perubahan ke {planDisplayName} berlaku setelah periode aktif berakhir.
                        </p>
                        <Button
                          className="w-full text-xs font-semibold"
                          size="sm"
                          disabled={scheduleDowngrade.isPending}
                          onClick={() => scheduleDowngrade.mutate()}
                        >
                          {scheduleDowngrade.isPending
                            ? 'Menyimpan...'
                            : `Pindah ke ${planDisplayName}`}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        className="w-full gap-1.5 text-xs font-semibold"
                        size="sm"
                        disabled={checkout.isPending || couponIneligible || couponStatus === 'checking'}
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
                    <div className="flex items-center justify-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>Transaksi terenkripsi dan diverifikasi otomatis</span>
                    </div>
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
