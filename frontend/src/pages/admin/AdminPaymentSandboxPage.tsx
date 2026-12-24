import { useEffect, useMemo, useState, type ComponentProps } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ExternalLink, ShieldCheck, Wallet } from 'lucide-react'
import { adminPaymentGatewayApi } from '@/lib/admin-api'
import { formatIDR, formatUSD } from '@/features/admin/lib/format'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import { useInviteOnly } from '@/lib/use-invite-only'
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

const PRESET_AMOUNTS = [
  { label: 'ILA Basic ($3)', cents: 300 },
  { label: 'ILA Plus 2 Akun ($5)', cents: 500 },
  { label: 'ILA Plus 5 Akun ($10)', cents: 1000 },
  { label: 'Tes $1', cents: 100 },
]

const FALLBACK_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * Tab Sandbox Pembayaran — khusus Dashboard Admin (tersembunyi total dari user
 * biasa saat INVITE_ONLY aktif). Memakai UI checkout yang sama agar admin bisa
 * menguji rail Fiat (Duitku Sandbox) maupun Crypto (OxaPay Sandbox) tanpa
 * menyentuh tabel invoice pelanggan.
 */
export default function AdminPaymentSandboxPage() {
  const { can } = usePermissions()
  const inviteOnly = useInviteOnly()
  const canRunSandbox = can('billing.manual')

  const [amountUSDCents, setAmountUSDCents] = useState<number>(300)
  const [selectedMethod, setSelectedMethod] = useState<string>('SP')
  const [customerEmail, setCustomerEmail] = useState('sandbox-tester@ilatrading.com')
  const [customerName, setCustomerName] = useState('Tester Sandbox ILA')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [sandboxInvoice, setSandboxInvoice] = useState<CheckoutInvoiceState | null>(null)

  const overview = useQuery({
    queryKey: ['admin', 'payment-gateway', 'overview', amountUSDCents],
    queryFn: () => adminPaymentGatewayApi.overview(amountUSDCents),
    staleTime: 60 * 1000,
  })

  const methods = useMemo<PaymentMethodOption[]>(() => {
    if (overview.data?.methods && overview.data.methods.length > 0) {
      return overview.data.methods
    }
    return FALLBACK_PAYMENT_METHODS
  }, [overview.data?.methods])

  const currentMethod = useMemo(() => {
    return methods.find((m) => m.code === selectedMethod) ?? methods[0] ?? FALLBACK_PAYMENT_METHODS[0]!
  }, [methods, selectedMethod])

  const isCryptoSelected = currentMethod.category === 'crypto' || currentMethod.rail === 'crypto'

  const invoiceMethod = useMemo(() => {
    const code = sandboxInvoice?.payment_method?.toUpperCase()
    if (code) {
      const found = methods.find((m) => m.code.toUpperCase() === code)
      if (found) return found
    }
    return currentMethod
  }, [sandboxInvoice?.payment_method, methods, currentMethod])

  const isCryptoInvoice = sandboxInvoice?.rail === 'crypto'
  const statusTargetId = isCryptoInvoice
    ? sandboxInvoice?.reference || sandboxInvoice?.number || ''
    : sandboxInvoice?.number || ''

  // Polling status langsung ke Duitku / OxaPay Sandbox tiap 5 detik selama masih pending.
  const statusQuery = useQuery({
    queryKey: ['admin', 'payment-gateway', 'sandbox-status', statusTargetId, sandboxInvoice?.rail ?? 'fiat'],
    queryFn: () =>
      adminPaymentGatewayApi.sandboxStatus(
        statusTargetId,
        isCryptoInvoice ? 'crypto' : 'fiat',
      ),
    enabled: Boolean(statusTargetId),
    refetchInterval: (q) => {
      const st = q.state.data?.status ?? sandboxInvoice?.status
      return st === 'pending' ? 5000 : false
    },
  })

  const activeInvoice = useMemo<CheckoutInvoiceState | null>(() => {
    if (!sandboxInvoice) return null
    if (!statusQuery.data) return sandboxInvoice
    return {
      ...sandboxInvoice,
      status: statusQuery.data.status || sandboxInvoice.status,
    }
  }, [sandboxInvoice, statusQuery.data])

  const createSandbox = useMutation({
    mutationFn: () =>
      adminPaymentGatewayApi.sandboxCheckout({
        rail: isCryptoSelected ? 'crypto' : 'fiat',
        amount_usd_cents: amountUSDCents,
        payment_method: selectedMethod,
        customer_email: customerEmail.trim() || undefined,
        customer_name: customerName.trim() || undefined,
      }),
    onSuccess: (res) => {
      setSandboxInvoice({
        number: res.invoice_number,
        rail: res.rail ?? (isCryptoSelected ? 'crypto' : 'fiat'),
        payable_currency: res.payable_currency ?? (isCryptoSelected ? 'USD' : 'IDR'),
        total_usd_cents: res.total_usd_cents ?? amountUSDCents,
        fx_rate: res.fx_rate,
        total_idr: res.total_idr ?? 0,
        fee_idr: res.fee_idr ?? 0,
        status: res.status,
        payment_method: res.payment_method ?? selectedMethod,
        reference: res.reference,
        payment_url: res.payment_url,
        va_number: res.va_number,
        qr_string: res.qr_string,
        expires_at: res.expires_at,
      })
    },
  })

  const handleCopy = (text: string, key = 'default') => {
    if (!text) return
    void navigator.clipboard.writeText(text)
    setCopiedKey(key)
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000)
  }

  const expiresAtUtc = activeInvoice?.expires_at?.utc ?? null
  const expiresAtMs = useMemo(() => {
    if (!expiresAtUtc) return null
    const parsed = new Date(expiresAtUtc).getTime()
    return Number.isFinite(parsed) ? parsed : null
  }, [expiresAtUtc])

  const currentFee = formatFeeDisplay(currentMethod)
  const fxRate = overview.data?.fx_rate ?? 0
  const estimatedSubtotalIDR = estimateIDRFromUSDCents(amountUSDCents, fxRate)
  const estimatedTotalIDR =
    estimatedSubtotalIDR > 0
      ? estimatedSubtotalIDR + (currentMethod.fee_by_customer ? currentMethod.fee_idr : 0)
      : 0
  const selectedRailStatus = isCryptoSelected ? overview.data?.crypto : (overview.data?.fiat ?? overview.data)
  const selectedRailReady = Boolean(selectedRailStatus?.is_sandbox && selectedRailStatus?.ready)

  const paidAtLabel = useMemo(
    () =>
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date()) + ' WIB',
    [],
  )

  const viewMode: 'form' | 'pending' | 'receipt' | 'expired' = !activeInvoice
    ? 'form'
    : activeInvoice.status === 'paid'
      ? 'receipt'
      : activeInvoice.status === 'expired' || activeInvoice.status === 'cancelled'
        ? 'expired'
        : 'pending'

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sandbox Pembayaran"
        description="Uji coba rail Fiat (Duitku) dan Crypto (OxaPay) di lingkungan sandbox terisolasi tanpa memengaruhi tagihan pelanggan."
      />

      {/* Banner status gateway & isolasi produksi */}
      <Card className="border-border">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-foreground">Payment Gateway &amp; Uji Coba Sandbox</span>
              <Badge variant="outline" className="font-mono text-[10.5px] uppercase">
                Fiat: {overview.data?.fiat?.provider ?? overview.data?.provider ?? 'duitku'} (
                {overview.data?.fiat?.env ?? overview.data?.env ?? 'sandbox'})
              </Badge>
              {overview.data?.crypto && overview.data.crypto.provider !== 'manual' && (
                <Badge variant="outline" className="font-mono text-[10.5px] uppercase">
                  Crypto: {overview.data.crypto.provider} ({overview.data.crypto.env})
                </Badge>
              )}
              {fxRate > 0 && (
                <Badge variant="muted" className="font-mono text-[10.5px] tabular-nums">
                  Kurs: 1 USD ≈ {formatIDR(Math.round(fxRate))}
                </Badge>
              )}
              {inviteOnly && (
                <Badge variant="muted" className="text-[10.5px]">
                  User Publik Terkunci (Invite-Only)
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Uji coba langsung rail Fiat (Duitku QRIS + Bank VA) dan rail Crypto (OxaPay USDT BEP20 Sandbox)
              tanpa memengaruhi tagihan pelanggan atau membuka halaman bayar ke publik.
            </p>
          </div>
          {overview.data?.callback_url && (
            <div className="rounded-lg border border-border bg-secondary/30 px-3 py-1.5 text-right">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Webhook URL</p>
              <p className="font-mono text-[11px] text-foreground">{overview.data.callback_url}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {overview.isError && (
        <Alert variant="destructive">
          {overview.error instanceof Error ? overview.error.message : 'Gagal memuat konfigurasi gateway.'}
        </Alert>
      )}

      {createSandbox.isError && (
        <Alert variant="destructive">
          {createSandbox.error instanceof Error
            ? createSandbox.error.message
            : 'Gagal membuat transaksi sandbox Duitku.'}
        </Alert>
      )}

      {overview.data && !selectedRailStatus?.is_sandbox && (
        <Alert variant="destructive">
          Rail <strong>{isCryptoSelected ? 'Crypto' : 'Fiat'}</strong> sedang tidak berada di mode{' '}
          <strong>sandbox</strong>. Simulator dinonaktifkan untuk rail ini demi keamanan.
        </Alert>
      )}

      {overview.isLoading ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <Skeleton className="h-96 rounded-2xl lg:col-span-7" />
          <Skeleton className="h-72 rounded-2xl lg:col-span-5" />
        </div>
      ) : viewMode !== 'form' && activeInvoice ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-secondary/20 px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">
                Respon live status {isCryptoInvoice ? 'OxaPay' : 'Duitku'}:
              </span>
              <span className="font-mono font-semibold text-foreground">
                {statusQuery.data
                  ? `status=${statusQuery.data.raw_status} (${statusQuery.data.status_message || statusQuery.data.status})${statusQuery.data.reference ? ` · ref=${statusQuery.data.reference}` : ''}`
                  : 'Menunggu respon…'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'pending' && activeInvoice.va_number && (
                <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[11px] font-semibold" asChild>
                  <a
                    href="https://sandbox.duitku.com/payment/demo/demosuccesstransaction.aspx"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Buka Simulator VA Duitku
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </Button>
              )}
              {viewMode === 'pending' && !activeInvoice.va_number && !activeInvoice.qr_string && activeInvoice.payment_url && (
                <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[11px] font-semibold" asChild>
                  <a href={activeInvoice.payment_url} target="_blank" rel="noopener noreferrer">
                    Buka Sandbox E-Wallet
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </Button>
              )}
              <Button size="sm" variant="ghost" className="h-7 gap-1 text-[11px]" asChild>
                <a
                  href="https://sandbox.duitku.com/merchant/Report"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Laporan Duitku
                  <ExternalLink className="h-3 w-3" />
                </a>
              </Button>
            </div>
          </div>
          <SandboxPaymentViewWithCountdown
            expiresAtMs={expiresAtMs}
            tickActive={activeInvoice.status === 'pending'}
            mode={viewMode}
            invoice={activeInvoice}
            invoiceMethod={invoiceMethod}
            planName={`Uji Coba Sandbox (${formatUSD(activeInvoice.total_usd_cents)})`}
            paidAtLabel={paidAtLabel}
            copiedKey={copiedKey}
            isCheckingStatus={statusQuery.isFetching}
            onCopy={handleCopy}
            onCheckStatus={() => void statusQuery.refetch()}
            onResetInvoice={() => {
              setSandboxInvoice(null)
              createSandbox.reset()
            }}
          />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Kolom Kiri (7): Pilihan Metode Pembayaran Live Duitku */}
          <div className="space-y-5 lg:col-span-7">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <Wallet className="h-4 w-4 text-foreground" />
                  <CardTitle className="text-sm font-semibold">Pilih Channel Duitku Sandbox</CardTitle>
                </div>
                <CardDescription className="text-xs">
                  Biaya layanan ditarik langsung dari Duitku Sandbox. QRIS ShopeePay bebas biaya layanan (ditanggung
                  merchant).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {PAYMENT_CATEGORIES.map((group) => {
                  const items = methods.filter((m) => m.category === group.id)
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
                                'flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-all',
                                isSelected
                                  ? 'border-foreground bg-secondary/60 shadow-xs'
                                  : 'border-border bg-card hover:border-foreground/30',
                              )}
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <PaymentChannelBadge code={method.code} active={isSelected} />
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-foreground">{method.name}</p>
                                  <p className="truncate text-[11px] text-muted-foreground">{method.description}</p>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2.5">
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
                                <span
                                  className={cn(
                                    'flex h-4 w-4 items-center justify-center rounded-full border',
                                    isSelected ? 'border-foreground bg-foreground' : 'border-input',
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
          </div>

          {/* Kolom Kanan (5): Parameter Uji Coba & Ringkasan */}
          <div className="lg:col-span-5">
            <Card className="sticky top-20 border-border">
              <CardHeader className="border-b border-border pb-3">
                <CardTitle className="text-sm font-bold">Parameter Uji Coba Sandbox</CardTitle>
                <CardDescription className="text-xs">
                  Order ID memakai prefiks <span className="font-mono">ILA-SBX-*</span> (tidak dicatat sebagai invoice
                  user).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 pt-4">
                <div className="space-y-2">
                  <Label className="text-xs">Nominal Uji Coba (USD)</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {PRESET_AMOUNTS.map((preset) => (
                      <Button
                        key={preset.cents}
                        type="button"
                        size="sm"
                        variant={amountUSDCents === preset.cents ? 'default' : 'outline'}
                        onClick={() => setAmountUSDCents(preset.cents)}
                        className="h-7 px-2.5 text-[11px]"
                      >
                        {preset.label}
                      </Button>
                    ))}
                  </div>
                  <Input
                    type="number"
                    min={1}
                    step={0.5}
                    aria-label="Nominal kustom dalam USD"
                    value={amountUSDCents / 100}
                    onChange={(e) => {
                      const dollars = Number(e.target.value)
                      if (Number.isFinite(dollars) && dollars >= 1) {
                        setAmountUSDCents(Math.round(dollars * 100))
                      }
                    }}
                    className="h-8 font-mono text-xs tabular-nums"
                  />
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="sbx-name" className="text-[11px]">
                      Nama Tester
                    </Label>
                    <Input
                      id="sbx-name"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="sbx-email" className="text-[11px]">
                      Email Tester
                    </Label>
                    <Input
                      id="sbx-email"
                      type="email"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-2 border-t border-border pt-3 text-xs">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Nominal Paket</span>
                    <span className="font-medium tabular-nums text-foreground">{formatUSD(amountUSDCents)}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Metode</span>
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
                        ? 'Network fee (BEP20)'
                        : currentFee.isFree
                          ? 'Gratis'
                          : currentMethod.fee_idr > 0
                            ? `+ ${formatIDR(currentMethod.fee_idr)}`
                            : 'Ditanggung pembeli'}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between border-t border-border pt-2.5">
                    <span className="text-sm font-bold text-foreground">Total Bayar</span>
                    <span className="text-xl font-bold tracking-tight tabular-nums text-foreground">
                      {isCryptoSelected
                        ? formatUSD(amountUSDCents)
                        : estimatedTotalIDR > 0
                          ? formatIDR(estimatedTotalIDR)
                          : formatUSD(amountUSDCents)}
                    </span>
                  </div>
                </div>

                <Button
                  className="w-full text-xs font-semibold"
                  size="sm"
                  disabled={!canRunSandbox || createSandbox.isPending || !selectedRailReady}
                  onClick={() => createSandbox.mutate()}
                >
                  {createSandbox.isPending ? 'Membuat Transaksi Sandbox...' : 'Buat Transaksi Sandbox'}
                </Button>

                <div className="flex items-center justify-center gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    Hanya muncul di Dashboard Admin · {isCryptoSelected ? 'OxaPay HMAC-SHA512' : 'Duitku HMAC-SHA256'}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * SandboxPaymentViewWithCountdown mengisolasi timer 1 detik pada leaf component
 * sehingga root AdminPaymentSandboxPage tidak re-render setiap detik.
 */
function SandboxPaymentViewWithCountdown({
  expiresAtMs,
  tickActive,
  ...rest
}: Omit<ComponentProps<typeof CheckoutPaymentView>, 'remainingMs'> & {
  expiresAtMs: number | null
  tickActive: boolean
}) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!expiresAtMs || !tickActive) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [expiresAtMs, tickActive])

  const remainingMs = expiresAtMs ? Math.max(0, expiresAtMs - now) : FALLBACK_WINDOW_MS
  return <CheckoutPaymentView {...rest} remainingMs={remainingMs} />
}
