import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  Wallet,
} from 'lucide-react'
import { request } from '@/lib/http'
import { publicPlanApi } from '@/lib/admin-api'
import { formatIDR } from '@/features/admin/lib/format'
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
import {
  FALLBACK_PAYMENT_METHODS,
  PAYMENT_CATEGORIES,
  downloadReceipt,
  formatCountdown,
  formatFeeDisplay,
  getCategoryLabel,
  getPaymentSteps,
  type CheckoutInvoiceState,
  type PaymentMethodOption,
} from '@/pages/components/checkout-payment'
import { PaymentCategoryIcon, QrisCanvas } from '@/pages/components/QrisCanvas'
import type { TimePair } from '@/types/api'

type CheckoutResult = {
  invoice_number: string
  total_idr: number
  fee_idr?: number
  payment_method?: string
  payment_url?: string
  va_number?: string
  qr_string?: string
  expires_at?: TimePair
  status: string
}

type InvoiceDetailResponse = {
  number: string
  plan_code: string
  total_idr: number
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

export default function CheckoutPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const planCodeParam = params.get('paket') ?? 'basic'
  const invoiceParam = params.get('invoice') ?? ''

  const [selectedMethod, setSelectedMethod] = useState<string>('SP')
  const [coupon, setCoupon] = useState('')
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null)
  const [couponDiscount, setCouponDiscount] = useState<number>(0)
  const [useCredit, setUseCredit] = useState(false)
  const [copied, setCopied] = useState(false)
  const [createdInvoice, setCreatedInvoice] = useState<CheckoutInvoiceState | null>(null)

  const plans = useQuery({ queryKey: ['public', 'plans'], queryFn: publicPlanApi.list })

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
        total_idr: polled.total_idr,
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
    }
  }, [activeInvoice?.status, queryClient])

  const effectivePlanCode = activeInvoice?.plan_code || planCodeParam
  const activePlan = useMemo(() => {
    return (plans.data ?? []).find((p) => p.code === effectivePlanCode) ?? null
  }, [plans.data, effectivePlanCode])

  const benefits = activePlan ? formatPlanBenefits(activePlan) : []
  const basePrice = activePlan?.price_idr ?? 299000
  const finalPrice = Math.max(0, basePrice - couponDiscount)

  // Ambil daftar metode & biaya layanan dinamis dari gateway (fallback ke 7 kanal aktif).
  const methodsQuery = useQuery({
    queryKey: ['billing', 'payment-methods', finalPrice],
    queryFn: () => request<PaymentMethodOption[]>(`/billing/payment-methods?amount=${finalPrice}`),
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

  const estimatedTotal = finalPrice + (currentMethod.fee_by_customer ? currentMethod.fee_idr : 0)

  const checkout = useMutation({
    mutationFn: () =>
      request<CheckoutResult>('/billing/checkout', {
        method: 'POST',
        body: {
          plan_code: planCodeParam,
          coupon_code: appliedCoupon ?? (coupon.trim() ? coupon.trim().toUpperCase() : undefined),
          use_credit: useCredit,
          payment_method: selectedMethod,
        },
      }),
    onSuccess: (result) => {
      setCreatedInvoice({
        number: result.invoice_number,
        plan_code: planCodeParam,
        total_idr: result.total_idr,
        fee_idr: result.fee_idr ?? 0,
        status: result.status,
        payment_method: result.payment_method ?? selectedMethod,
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

  // Hitung mundur batas bayar untuk desktop.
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
  const invoiceGrandTotal = activeInvoice ? activeInvoice.total_idr + (activeInvoice.fee_idr ?? 0) : estimatedTotal
  const currentFee = formatFeeDisplay(currentMethod)
  const paymentSteps = getPaymentSteps(activeInvoice?.payment_method ?? invoiceMethod.code, invoiceMethod.category)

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
        estimatedTotal={estimatedTotal}
        coupon={coupon}
        onCouponChange={setCoupon}
        appliedCoupon={appliedCoupon}
        couponDiscount={couponDiscount}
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
      <div className="hidden flex-col gap-6 lg:flex">
        <PageHeader
          title="Checkout & Pembayaran"
          description="Pilih metode pembayaran langsung di halaman ini. Status langganan diperbarui otomatis."
          actions={
            <Button variant="outline" size="sm" onClick={() => navigate('/langganan')} className="gap-1.5 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Pilihan Paket
            </Button>
          }
        />

        {errorMessage && <Alert variant="destructive">{errorMessage}</Alert>}

        {invoiceParam && !activeInvoice && invoiceQuery.isLoading ? (
          <div className="mx-auto w-full max-w-2xl">
            <Skeleton className="h-96 w-full rounded-2xl" />
          </div>
        ) : viewMode === 'receipt' && activeInvoice ? (
          /* KONDISI LUNAS / BUKTI PEMBAYARAN */
          <div className="mx-auto w-full max-w-2xl space-y-6">
            <Card className="border-border">
              <CardHeader className="border-b border-border bg-emerald-500/5 pb-5 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <CardTitle className="mt-3 text-lg font-bold">Pembayaran Berhasil Diterima</CardTitle>
                <CardDescription className="text-xs">
                  Paket <strong className="text-foreground">{activePlan?.name ?? effectivePlanCode.toUpperCase()}</strong>{' '}
                  sudah aktif pada akun Anda.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5 pt-6">
                <div className="rounded-xl border border-border bg-secondary/20 p-4">
                  <dl className="space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <dt className="text-muted-foreground">Nomor Invoice</dt>
                      <dd className="flex items-center gap-1.5 font-mono font-semibold text-foreground">
                        {activeInvoice.number}
                        <button
                          type="button"
                          onClick={() => handleCopy(activeInvoice.number)}
                          aria-label="Salin nomor invoice"
                          className="text-muted-foreground hover:text-foreground"
                        >
                          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-muted-foreground">Metode Pembayaran</dt>
                      <dd className="font-medium text-foreground">{invoiceMethod.name}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-muted-foreground">Waktu Pembayaran</dt>
                      <dd className="font-medium text-foreground">{paidAtLabel}</dd>
                    </div>
                    <div className="flex items-center justify-between border-t border-border pt-2.5">
                      <dt className="font-semibold text-foreground">Total Dibayar</dt>
                      <dd className="text-lg font-bold tabular-nums text-foreground">
                        {formatIDR(invoiceGrandTotal)}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5 text-xs"
                    onClick={() =>
                      downloadReceipt(
                        activeInvoice,
                        activePlan?.name ?? effectivePlanCode,
                        invoiceMethod.name,
                        paidAtLabel,
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    Unduh Bukti Pembayaran
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" asChild>
                      <Link to="/langganan">Riwayat Tagihan</Link>
                    </Button>
                    <Button size="sm" asChild>
                      <Link to="/dashboard">Buka Dashboard</Link>
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        ) : viewMode === 'expired' && activeInvoice ? (
          /* KONDISI KEDALUWARSA / DIBATALKAN */
          <div className="mx-auto w-full max-w-xl">
            <Card className="border-border">
              <CardContent className="space-y-4 p-6 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                  <AlertCircle className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    {activeInvoice.status === 'cancelled' ? 'Tagihan Dibatalkan' : 'Batas Waktu Pembayaran Berakhir'}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Invoice <span className="font-mono font-semibold text-foreground">{activeInvoice.number}</span>{' '}
                    sudah tidak aktif. Silakan buat tagihan baru untuk melanjutkan berlangganan.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-2">
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/langganan">Kembali ke Langganan</Link>
                  </Button>
                  <Button size="sm" onClick={handleResetInvoice}>
                    Buat Tagihan Baru
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        ) : viewMode === 'pending' && activeInvoice ? (
          /* KONDISI MENUNGGU PEMBAYARAN (QRIS / VA / E-WALLET LANGSUNG DI UI KITA) */
          <div className="mx-auto w-full max-w-2xl space-y-6">
            <Card className="border-border">
              <CardHeader className="border-b border-border bg-secondary/30 pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
                      </span>
                      <CardTitle className="text-base font-bold">Menunggu Pembayaran</CardTitle>
                    </div>
                    <CardDescription className="mt-1 text-xs">
                      Nomor Invoice:{' '}
                      <strong className="font-mono text-foreground">{activeInvoice.number}</strong>
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="gap-1.5 font-mono text-xs tabular-nums">
                    <Clock className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                    Sisa {formatCountdown(remainingMs)}
                  </Badge>
                </div>
              </CardHeader>

              <CardContent className="space-y-6 pt-6">
                <div className="space-y-2 rounded-xl border border-border bg-card p-4 text-center">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Total Yang Harus Dibayar
                  </p>
                  <p className="text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
                    {formatIDR(invoiceGrandTotal)}
                  </p>
                  {activeInvoice.fee_idr > 0 ? (
                    <p className="text-xs text-muted-foreground tabular-nums">
                      Paket {formatIDR(activeInvoice.total_idr)} + Biaya layanan {formatIDR(activeInvoice.fee_idr)}
                    </p>
                  ) : (
                    <p className="text-xs text-emerald-700 dark:text-emerald-400">
                      Bebas biaya layanan — bayar sesuai nominal persis.
                    </p>
                  )}
                </div>

                {/* Instruksi Pembayaran sesuai kanal */}
                <div className="space-y-4 rounded-xl border border-border bg-secondary/20 p-5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-foreground">
                        <PaymentCategoryIcon category={invoiceMethod.category} className="h-4 w-4" />
                      </span>
                      <p className="text-sm font-semibold text-foreground">{invoiceMethod.name}</p>
                    </div>
                    <Badge variant="outline" className="text-[10px] uppercase">
                      {getCategoryLabel(invoiceMethod.category)}
                    </Badge>
                  </div>

                  {activeInvoice.qr_string ? (
                    <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-background/70 p-5">
                      <QrisCanvas value={activeInvoice.qr_string} invoiceNumber={activeInvoice.number} size={236} />
                      <p className="max-w-sm text-center text-xs text-muted-foreground">
                        Pindai QRIS di atas dengan ShopeePay, DANA, GoPay, OVO, atau aplikasi m-banking Anda.
                      </p>
                    </div>
                  ) : activeInvoice.va_number ? (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-3.5">
                      <div>
                        <p className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                          Nomor Virtual Account
                        </p>
                        <p className="mt-0.5 font-mono text-lg font-bold tracking-wider text-foreground">
                          {activeInvoice.va_number}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 text-xs font-semibold"
                        onClick={() => handleCopy(activeInvoice.va_number ?? '')}
                      >
                        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copied ? 'Tersalin!' : 'Salin Nomor'}
                      </Button>
                    </div>
                  ) : activeInvoice.payment_url ? (
                    <div className="space-y-3 rounded-xl border border-border bg-background p-4 text-center">
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Pembayaran melalui <strong className="text-foreground">{invoiceMethod.name}</strong> memerlukan
                        otorisasi PIN di aplikasi. Klik tombol di bawah untuk melanjutkan, lalu kembali ke halaman ini.
                      </p>
                      <Button size="sm" className="gap-1.5 text-xs font-semibold" asChild>
                        <a href={activeInvoice.payment_url} target="_blank" rel="noopener noreferrer">
                          Lanjutkan ke {invoiceMethod.name}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </Button>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-border bg-background p-3.5 text-xs text-muted-foreground">
                      Tagihan <span className="font-mono font-semibold text-foreground">{activeInvoice.number}</span>{' '}
                      telah tercatat dan menunggu konfirmasi pembayaran.
                    </div>
                  )}

                  <div className="space-y-1.5 pt-1 text-xs text-muted-foreground">
                    <p className="font-semibold text-foreground">Panduan Pembayaran:</p>
                    <ol className="list-decimal space-y-1 pl-4">
                      {paymentSteps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <RefreshCw className={cn('h-3.5 w-3.5', invoiceQuery.isFetching && 'animate-spin')} />
                    <span>Memeriksa status pembayaran otomatis setiap 5 detik</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={invoiceQuery.isFetching}
                      onClick={() => void invoiceQuery.refetch()}
                      className="gap-1.5 text-xs"
                    >
                      <RefreshCw className={cn('h-3.5 w-3.5', invoiceQuery.isFetching && 'animate-spin')} />
                      Cek Status Sekarang
                    </Button>
                    <Button variant="outline" size="sm" asChild>
                      <Link to="/langganan">Riwayat Tagihan</Link>
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        ) : (
          /* FORM CHECKOUT (2 KOLOM) */
          <div className="grid gap-6 lg:grid-cols-12">
            {/* KOLOM KIRI (7 Kolom) */}
            <div className="space-y-6 lg:col-span-7">
              {/* Kartu Produk */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-foreground" />
                      <CardTitle className="text-sm font-semibold">Produk yang Dipilih</CardTitle>
                    </div>
                    <Badge variant="outline" className="text-xs uppercase">
                      {effectivePlanCode}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {plans.isLoading ? (
                    <Skeleton className="h-24 w-full" />
                  ) : (
                    <div className="space-y-3 rounded-xl border border-border bg-secondary/20 p-4">
                      <div className="flex items-start justify-between gap-2">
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
                          <p className="text-lg font-bold tabular-nums text-foreground">{formatIDR(basePrice)}</p>
                          <p className="text-[11px] text-muted-foreground">/ 30 hari</p>
                        </div>
                      </div>
                      <div className="border-t border-border/80 pt-3">
                        <p className="mb-1.5 text-[11px] font-semibold uppercase text-muted-foreground">
                          Benefit Utama:
                        </p>
                        <ul className="grid gap-1.5 text-xs sm:grid-cols-2">
                          {benefits.map((b) => (
                            <li key={b.label} className="flex items-center gap-1.5 text-foreground">
                              <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span className="truncate">{b.label}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Pilihan Metode Pembayaran dikelompokkan (QRIS / VA / E-Wallet) */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <Wallet className="h-4 w-4 text-foreground" />
                    <CardTitle className="text-sm font-semibold">Pilih Metode Pembayaran</CardTitle>
                  </div>
                  <CardDescription className="text-xs">
                    QRIS bebas biaya layanan. Virtual Account &amp; E-Wallet mengenakan biaya kanal sesuai ketentuan
                    penyedia.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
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
                                aria-pressed={isSelected}
                                className={cn(
                                  'flex w-full items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-all',
                                  isSelected
                                    ? 'border-foreground bg-secondary/60 shadow-sm'
                                    : 'border-border bg-card hover:border-foreground/30',
                                )}
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <span
                                    className={cn(
                                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-foreground',
                                      isSelected
                                        ? 'border-foreground bg-foreground text-background'
                                        : 'border-border bg-secondary',
                                    )}
                                  >
                                    <PaymentCategoryIcon category={method.category} className="h-4 w-4" />
                                  </span>
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-foreground">{method.name}</p>
                                    <p className="text-[11px] text-muted-foreground">{method.description}</p>
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-3">
                                  <span
                                    className={cn(
                                      'rounded-md px-2 py-0.5 text-[10.5px] font-semibold tabular-nums',
                                      fee.isFree
                                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                                        : 'bg-secondary text-muted-foreground',
                                    )}
                                  >
                                    {fee.label}
                                  </span>
                                  <div
                                    className={cn(
                                      'flex h-4 w-4 items-center justify-center rounded-full border',
                                      isSelected ? 'border-foreground bg-foreground' : 'border-input',
                                    )}
                                  >
                                    {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-background" />}
                                  </div>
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

              {/* Voucher & Saldo Kredit */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <Tag className="h-4 w-4 text-foreground" />
                    <CardTitle className="text-sm font-semibold">Voucher &amp; Saldo Kredit</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex gap-2">
                    <div className="flex-1 space-y-1">
                      <Label htmlFor="coupon-input" className="sr-only">
                        Kode Voucher
                      </Label>
                      <Input
                        id="coupon-input"
                        value={coupon}
                        onChange={(e) => setCoupon(e.target.value.toUpperCase())}
                        placeholder="Masukkan kode promo (misal: HEMAT20)"
                        className="font-mono text-xs"
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleApplyCoupon}
                      disabled={!coupon.trim()}
                      className="text-xs font-semibold"
                    >
                      Terapkan
                    </Button>
                  </div>
                  {appliedCoupon && (
                    <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                      <span>
                        Voucher <strong>{appliedCoupon}</strong> diterapkan!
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
                  <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={useCredit}
                      onChange={(e) => setUseCredit(e.target.checked)}
                      className="rounded border-input accent-foreground"
                    />
                    <span>Gunakan saldo kredit akun saya jika tersedia</span>
                  </label>
                </CardContent>
              </Card>
            </div>

            {/* KOLOM KANAN (5 Kolom): Ringkasan Pesanan */}
            <div className="space-y-4 lg:col-span-5">
              <Card className="sticky top-20 border-border">
                <CardHeader className="border-b border-border pb-3">
                  <CardTitle className="text-sm font-bold">Ringkasan Tagihan</CardTitle>
                  <CardDescription className="text-xs">Rincian harga sebelum transaksi diproses.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  <div className="space-y-2.5 text-xs">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Harga Paket ({activePlan?.name ?? effectivePlanCode})</span>
                      <span className="font-medium tabular-nums text-foreground">{formatIDR(basePrice)}</span>
                    </div>
                    {couponDiscount > 0 && (
                      <div className="flex justify-between font-medium text-emerald-600 dark:text-emerald-400">
                        <span>Potongan Voucher Promo</span>
                        <span className="tabular-nums">- {formatIDR(couponDiscount)}</span>
                      </div>
                    )}
                    {useCredit && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Potongan Saldo Kredit</span>
                        <span>Diterapkan saat checkout</span>
                      </div>
                    )}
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
                        {currentFee.isFree
                          ? 'Gratis'
                          : currentMethod.fee_idr > 0
                            ? `+ ${formatIDR(currentMethod.fee_idr)}`
                            : 'Ditanggung pembeli'}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between border-t border-border pt-3">
                      <div>
                        <p className="text-sm font-bold text-foreground">Total Pembayaran</p>
                        <p className="text-[11px] text-muted-foreground">Masa aktif 30 hari</p>
                      </div>
                      <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                        {formatIDR(estimatedTotal)}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-2 pt-2">
                    <Button
                      className="w-full gap-1.5 text-xs font-semibold"
                      size="sm"
                      disabled={checkout.isPending}
                      onClick={() => checkout.mutate()}
                    >
                      {checkout.isPending ? 'Memproses Pesanan...' : 'Konfirmasi & Buat Tagihan'}
                    </Button>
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
