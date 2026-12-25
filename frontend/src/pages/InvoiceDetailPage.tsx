import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Check, Copy, CreditCard, FileText, FileWarning, Receipt } from 'lucide-react'
import { useOptionalAuthContext } from '@/features/auth/auth-context'
import { request } from '@/lib/http'
import { tierLabel, tierMaxAccounts } from '@/lib/tier'
import { formatIDR, formatInvoice, formatUSD } from '@/features/admin/lib/format'
import {
  downloadInvoicePdf,
  downloadReceiptPdf,
  isInvoicePaid,
  type InvoiceDocumentData,
} from '@/lib/invoice-pdf'
import {
  resolveBillingActionLabel,
  resolveInvoiceMethodLabel,
} from '@/pages/components/invoice-jpg'
import { Badge, Button, Card, CardContent, EmptyState, Skeleton } from '@/components/ui'
import { cn } from '@/lib/utils'

type InvoiceDetailRes = InvoiceDocumentData & {
  id: string
}

const DEFAULT_STATUS_STYLE = {
  label: 'Kedaluwarsa',
  className: 'border-border bg-muted text-muted-foreground',
}

const STATUS_STYLE: Record<string, { label: string; className: string }> = {
  paid: {
    label: 'Lunas',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  pending: {
    label: 'Menunggu Pembayaran',
    className: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  expired: DEFAULT_STATUS_STYLE,
  cancelled: {
    label: 'Dibatalkan',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
}

export default function InvoiceDetailPage() {
  const { number = '' } = useParams<{ number: string }>()
  const auth = useOptionalAuthContext()
  const user = auth?.user ?? null
  const [copied, setCopied] = useState(false)

  const detailQuery = useQuery({
    queryKey: ['billing-invoice-detail', number],
    queryFn: () => request<InvoiceDetailRes>(`/billing/invoices/${encodeURIComponent(number)}`),
    enabled: Boolean(number),
  })

  const invoice = detailQuery.data

  const handleCopyNumber = async () => {
    if (!invoice?.number || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(invoice.number)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard bisa diblokir pada konteks non-HTTPS.
    }
  }

  const handleDownloadInvoicePdf = () => {
    if (!invoice) return
    downloadInvoicePdf(invoice, { name: user?.name, email: user?.email })
  }

  const handleDownloadReceiptPdf = () => {
    if (!invoice || !isInvoicePaid(invoice.status)) return
    downloadReceiptPdf(invoice, { name: user?.name, email: user?.email })
  }

  if (detailQuery.isLoading) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <Skeleton className="h-9 w-48 rounded-lg" />
        <Skeleton className="h-[520px] w-full rounded-2xl" />
      </div>
    )
  }

  if (detailQuery.isError || !invoice) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <Link
          to="/langganan/riwayat"
          className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Kembali ke Riwayat Tagihan
        </Link>
        <Card>
          <CardContent className="py-10">
            <EmptyState
              icon={<FileWarning className="h-5 w-5" />}
              title="Invoice tidak ditemukan"
              description="Nomor tagihan tidak tersedia atau tidak terdaftar pada akun Anda."
              action={
                <Button asChild size="sm">
                  <Link to="/langganan/riwayat">Lihat Riwayat Tagihan</Link>
                </Button>
              }
            />
          </CardContent>
        </Card>
      </div>
    )
  }

  const isFree = invoice.total_usd_cents === 0
  const isCrypto = !isFree && (invoice.rail === 'crypto' || invoice.payable_currency === 'USD')
  const statusStyle = STATUS_STYLE[invoice.status] ?? DEFAULT_STATUS_STYLE
  const planName = tierLabel(invoice.plan_code)
  const maxAccounts = tierMaxAccounts(invoice.plan_code)
  const methodLabel = resolveInvoiceMethodLabel(invoice)
  const subtotalUsdCents =
    invoice.amount_usd_cents && invoice.amount_usd_cents > 0
      ? invoice.amount_usd_cents
      : invoice.total_usd_cents +
        (invoice.discount_usd_cents ?? 0) +
        (invoice.proration_usd_cents ?? 0) +
        (invoice.credit_usd_cents ?? 0)
  const grandTotalIDR = (invoice.total_idr ?? 0) + (invoice.fee_idr ?? 0)

  const grandValue = isFree
    ? '$0 · Gratis'
    : isCrypto
      ? `${formatUSD(invoice.total_usd_cents)} USDT`
      : formatIDR(grandTotalIDR)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      {/* Bar navigasi & aksi */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link
          to="/langganan/riwayat"
          className="inline-flex w-fit items-center gap-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Riwayat Tagihan
        </Link>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {invoice.status === 'pending' && (
            <Button asChild size="sm" className="h-10 flex-1 gap-1.5 sm:h-9 sm:flex-initial">
              <Link to={`/langganan/bayar?invoice=${encodeURIComponent(invoice.number)}`}>
                <CreditCard className="h-3.5 w-3.5" />
                Lanjutkan Pembayaran
              </Link>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadInvoicePdf}
            className="h-10 flex-1 gap-1.5 sm:h-9 sm:flex-initial"
          >
            <FileText className="h-3.5 w-3.5" />
            Unduh Invoice PDF
          </Button>
          {isInvoicePaid(invoice.status) && (
            <Button
              size="sm"
              onClick={handleDownloadReceiptPdf}
              className="h-10 flex-1 gap-1.5 sm:h-9 sm:flex-initial"
            >
              <Receipt className="h-3.5 w-3.5" />
              Unduh Receipt PDF
            </Button>
          )}
        </div>
      </div>

      {/* Lembar Invoice bergaya Stripe / Midtrans */}
      <Card className="overflow-hidden border-border shadow-xs">
        <div className="h-1.5 w-full bg-foreground" />
        <CardContent className="space-y-6 p-5 sm:p-8">
          {/* Header brand & identitas invoice */}
          <div className="flex flex-col justify-between gap-4 border-b border-border pb-6 sm:flex-row sm:items-start">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-foreground text-xs font-bold tracking-tight text-background">
                ILA
              </span>
              <div>
                <p className="text-base font-bold tracking-tight text-foreground">ILA PLATFORM</p>
                <p className="text-xs text-muted-foreground">Imaginary Liquidity · ilatrading.com</p>
              </div>
            </div>

            <div className="space-y-1.5 sm:text-right">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Invoice
              </p>
              <div className="flex items-center gap-1.5 sm:justify-end">
                <span className="font-mono text-base font-bold text-foreground">#{invoice.number}</span>
                <button
                  type="button"
                  onClick={handleCopyNumber}
                  title="Salin nomor invoice"
                  aria-label="Salin nomor invoice"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
              <div>
                <Badge variant="outline" className={cn('text-[11px] font-semibold', statusStyle.className)}>
                  {statusStyle.label}
                </Badge>
              </div>
            </div>
          </div>

          {/* Grid metadata pelanggan & transaksi */}
          <div className="grid gap-6 sm:grid-cols-2">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Ditagihkan Kepada
              </p>
              <p className="text-sm font-semibold text-foreground">
                {user?.name?.trim() || 'Pelanggan ILA Platform'}
              </p>
              <p className="text-xs text-muted-foreground">{user?.email || '-'}</p>
            </div>

            <div className="space-y-2 text-xs">
              {invoice.created_at?.wib && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Tanggal Terbit</span>
                  <span className="font-medium text-foreground">{formatInvoice(invoice.created_at.wib)} WIB</span>
                </div>
              )}
              {invoice.status === 'paid' && invoice.paid_at?.wib ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Tanggal Dibayar</span>
                  <span className="font-medium text-foreground">{formatInvoice(invoice.paid_at.wib)} WIB</span>
                </div>
              ) : invoice.expires_at?.wib ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Batas Pembayaran</span>
                  <span className="font-medium text-foreground">{formatInvoice(invoice.expires_at.wib)} WIB</span>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Metode Pembayaran</span>
                <span className="font-medium text-foreground">{methodLabel}</span>
              </div>
              {invoice.coupon_code && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Kode Voucher</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                    {invoice.coupon_code.toUpperCase()}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Tabel rincian layanan */}
          <div className="overflow-hidden rounded-xl border border-border">
            <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-border bg-muted/40 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Deskripsi Layanan</span>
              <span className="hidden text-right sm:block">Periode</span>
              <span className="text-right">Jumlah</span>
            </div>

            <div className="divide-y divide-border/70">
              <div className="grid grid-cols-[1fr_auto] items-center gap-3 px-4 py-3.5 sm:grid-cols-[1fr_auto_auto]">
                <div>
                  <p className="text-sm font-semibold text-foreground">Paket ILA {planName}</p>
                  <p className="text-xs text-muted-foreground">
                    {resolveBillingActionLabel(invoice.billing_action)}
                    {maxAccounts > 0 ? ` · ${maxAccounts} akun broker aktif` : ''}
                  </p>
                </div>
                <span className="hidden text-right text-xs text-muted-foreground sm:block">30 Hari</span>
                <span className="text-right font-mono text-sm font-semibold tabular-nums text-foreground">
                  {formatUSD(subtotalUsdCents)}
                </span>
              </div>

              {(invoice.proration_usd_cents ?? 0) > 0 && (
                <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-400">
                  <div>
                    <p className="font-semibold">Potongan sisa paket</p>
                    <p className="text-[11px] text-muted-foreground">Sisa masa aktif paket sebelumnya</p>
                  </div>
                  <span className="font-mono font-semibold tabular-nums">
                    - {formatUSD(invoice.proration_usd_cents!)}
                  </span>
                </div>
              )}

              {(invoice.discount_usd_cents ?? 0) > 0 && (
                <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-400">
                  <div>
                    <p className="font-semibold">
                      {invoice.coupon_code
                        ? `Diskon Voucher ${invoice.coupon_code.toUpperCase()}`
                        : 'Diskon Promo'}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {isFree ? 'Potongan penuh 100%' : 'Potongan kode voucher'}
                    </p>
                  </div>
                  <span className="font-mono font-semibold tabular-nums">
                    - {formatUSD(invoice.discount_usd_cents!)}
                  </span>
                </div>
              )}

              {(invoice.credit_usd_cents ?? 0) > 0 && (
                <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-400">
                  <div>
                    <p className="font-semibold">Saldo Kredit</p>
                    <p className="text-[11px] text-muted-foreground">Penggunaan saldo kredit akun</p>
                  </div>
                  <span className="font-mono font-semibold tabular-nums">
                    - {formatUSD(invoice.credit_usd_cents!)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Ringkasan total kanan */}
          <div className="flex justify-end">
            <div className="w-full max-w-sm space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Total Tagihan USD</span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {formatUSD(invoice.total_usd_cents)}
                </span>
              </div>

              {!isFree && !isCrypto && (
                <>
                  {invoice.fx_rate && invoice.fx_rate > 0 && (
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span>Kurs Konversi</span>
                      <span className="font-mono tabular-nums">
                        1 USD = {formatIDR(Math.round(invoice.fx_rate))}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Subtotal Rupiah</span>
                    <span className="font-mono font-medium tabular-nums text-foreground">
                      {formatIDR(invoice.total_idr)}
                    </span>
                  </div>
                  {(invoice.fee_idr ?? 0) > 0 && (
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span>Biaya Layanan</span>
                      <span className="font-mono tabular-nums">{formatIDR(invoice.fee_idr)}</span>
                    </div>
                  )}
                </>
              )}

              {isCrypto && (
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Jaringan Pembayaran</span>
                  <span className="font-mono">USDT · BEP20</span>
                </div>
              )}

              {isFree && (
                <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Biaya Pembayaran</span>
                  <span className="font-semibold">Gratis</span>
                </div>
              )}

              <div
                className={cn(
                  'mt-3 flex items-center justify-between rounded-xl px-4 py-3',
                  isFree
                    ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : 'bg-foreground text-background',
                )}
              >
                <span className="text-[11px] font-semibold uppercase tracking-wider opacity-85">
                  {invoice.status === 'paid' ? 'Total Dibayar' : 'Total Tagihan'}
                </span>
                <span className="font-mono text-lg font-bold tabular-nums">{grandValue}</span>
              </div>
            </div>
          </div>

          {/* Catatan resmi */}
          <div className="flex flex-col justify-between gap-3 border-t border-border pt-5 text-[11.5px] text-muted-foreground sm:flex-row sm:items-end">
            <p className="max-w-md leading-relaxed">
              Invoice ini diterbitkan secara elektronik oleh Imaginary Liquidity melalui ILA Platform dan berlaku sebagai
              bukti transaksi resmi tanpa tanda tangan basah.
            </p>
            <p className="shrink-0 font-medium text-foreground sm:text-right">ilatrading.com</p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
