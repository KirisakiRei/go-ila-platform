import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, FileText, Receipt, ReceiptText, RotateCcw } from 'lucide-react'
import { adminInvoiceApi } from '@/lib/admin-api'
import {
  downloadInvoicePdf,
  downloadReceiptPdf,
  isInvoicePaid,
} from '@/lib/invoice-pdf'
import {
  dollarsToCents,
  formatDateWIB,
  formatIDR,
  formatInvoice,
  formatUSD,
} from '@/features/admin/lib/format'
import { useDebouncedValue } from '@/features/admin/hooks/use-debounce'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import type { AdminInvoiceItem } from '@/types/admin'

const STATUS_TEXT: Record<string, string> = {
  pending: 'Menunggu bayar',
  paid: 'Lunas',
  expired: 'Kedaluwarsa',
  cancelled: 'Dibatalkan',
  refunded: 'Direfund',
}

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  basic: 'Basic',
  plus: 'Plus 2 Akun',
  plus_3: 'Plus 3 Akun',
  plus_5: 'Plus 5 Akun',
  plus_10: 'Plus 10 Akun',
  pro: 'Pro',
  ultimate: 'Ultimate',
  pioneer: 'Pioneer',
}

const ACTION_LABELS: Record<string, string> = {
  new: 'Langganan baru',
  renew: 'Perpanjangan',
  upgrade: 'Upgrade paket',
  downgrade: 'Turun paket',
}

function formatPlanLabel(code: string | undefined): string {
  if (!code) return '—'
  return PLAN_LABELS[code.toLowerCase()] ?? code.toUpperCase()
}

function formatActionLabel(invoice: AdminInvoiceItem): string {
  const action = invoice.billing_action || 'new'
  if (action === 'upgrade' && invoice.replaced_plan_code) {
    return `Upgrade dari ${formatPlanLabel(invoice.replaced_plan_code)}`
  }
  return ACTION_LABELS[action] ?? action
}

function formatRailLabel(invoice: AdminInvoiceItem): string {
  if (invoice.total_usd_cents === 0 && invoice.coupon_code) return 'Promo gratis'
  if (invoice.rail === 'crypto') return 'Crypto · USDT'
  if (invoice.rail === 'fiat') return 'Fiat · IDR'
  return invoice.rail || '—'
}

/**
 * AdminInvoicesPage menampilkan daftar tagihan lintas pengguna dengan drawer
 * rincian lengkap. Aksi pelunasan manual dan pencatatan refund diletakkan di
 * dalam drawer detail agar admin memeriksa isi tagihan terlebih dahulu.
 */
export default function AdminInvoicesPage() {
  const queryClient = useQueryClient()
  const { can } = usePermissions()
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(20)
  const debouncedSearch = useDebouncedValue(search, 300)
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [selected, setSelected] = useState<AdminInvoiceItem | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'invoices', status, debouncedSearch, page, perPage],
    queryFn: () =>
      adminInvoiceApi.list({ status, q: debouncedSearch, page, per_page: perPage }),
  })

  const rows = useMemo(() => data?.data ?? [], [data])
  const meta = data?.meta
  const totalItems = meta?.total_items ?? meta?.total ?? rows.length
  const totalPages = Math.max(1, meta?.total_pages ?? 1)
  const hasFilter = status !== '' || search.trim() !== ''

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'invoices'] })
    void queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] })
  }

  const markPaid = useMutation({
    mutationFn: (payload: { id: string; amount: number; note: string }) =>
      adminInvoiceApi.markPaid(payload.id, { amount_usd_cents: payload.amount, note: payload.note }),
    onSuccess: () => {
      setNotice({
        kind: 'success',
        text: 'Pembayaran manual dicatat. Paket aktif sesuai periode tagihan.',
      })
      setSelected(null)
      invalidate()
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal mencatat pembayaran.',
      }),
  })

  const refund = useMutation({
    mutationFn: (payload: { id: string; amount: number; reason: string; paymentId: string }) =>
      adminInvoiceApi.refund(payload.id, {
        payment_id: payload.paymentId,
        amount_usd_cents: payload.amount,
        reason: payload.reason,
      }),
    onSuccess: () => {
      setNotice({
        kind: 'success',
        text: 'Refund dicatat di pembukuan. Tier pengguna tidak berubah otomatis.',
      })
      setSelected(null)
      invalidate()
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal mencatat refund.',
      }),
  })

  return (
    <>
      <PageHeader
        title="Tagihan"
        description="Periksa rincian transaksi, status pembayaran, kupon, dan periode aktif setiap tagihan pengguna."
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Cari nomor tagihan, nama, email, atau ID pengguna"
            aria-label="Cari tagihan"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
            className="min-w-[220px] flex-1"
          />
          <Select
            aria-label="Filter status tagihan"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value)
              setPage(1)
            }}
            className="w-full sm:w-44"
          >
            <option value="">Semua status</option>
            <option value="pending">Menunggu bayar</option>
            <option value="paid">Lunas</option>
            <option value="expired">Kedaluwarsa</option>
            <option value="cancelled">Dibatalkan</option>
            <option value="refunded">Direfund</option>
          </Select>
          {hasFilter && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setSearch('')
                setStatus('')
                setPage(1)
              }}
            >
              Reset filter
            </Button>
          )}
        </div>
      </Card>

      {isLoading && <Skeleton className="h-40 w-full" />}

      {!isLoading && rows.length === 0 && (
        <EmptyState
          title="Belum ada tagihan"
          description={
            hasFilter
              ? 'Tidak ada tagihan yang cocok dengan filter saat ini.'
              : 'Tagihan muncul setelah pengguna membuat pesanan paket.'
          }
        />
      )}

      {rows.length > 0 && (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tagihan</TableHead>
                <TableHead>Pengguna</TableHead>
                <TableHead>Paket</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={row.id}
                  onClick={() => setSelected(row)}
                  className="cursor-pointer transition-colors hover:bg-secondary/40"
                >
                  <TableCell className="whitespace-nowrap">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      {row.number}
                    </span>
                    <span className="block text-[11px] text-muted-foreground tabular-nums">
                      {formatInvoice(row.created_at.wib)}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[220px]">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {row.user_name || row.user_email || row.user_id}
                    </span>
                    {row.user_name && row.user_email ? (
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {row.user_email}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className="text-xs font-medium text-foreground">
                      {formatPlanLabel(row.plan_code)}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {formatActionLabel(row)}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                    <span className="font-medium text-foreground">
                      {formatUSD(row.total_usd_cents)}
                    </span>
                    {row.rail === 'fiat' && row.total_idr ? (
                      <span className="block text-[11px] text-muted-foreground">
                        {formatIDR(row.total_idr)}
                      </span>
                    ) : row.coupon_code && row.total_usd_cents === 0 ? (
                      <span className="block text-[11px] text-muted-foreground">
                        Kupon {row.coupon_code}
                      </span>
                    ) : (
                      <span className="block text-[11px] text-muted-foreground">
                        {formatRailLabel(row)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Badge variant={row.status === 'paid' ? 'solid' : 'default'}>
                      {STATUS_TEXT[row.status] ?? row.status}
                    </Badge>
                  </TableCell>
                  <TableCell
                    className="whitespace-nowrap text-right"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2 text-[11px]"
                        title={`Unduh Invoice PDF ${row.number}`}
                        onClick={() =>
                          downloadInvoicePdf(row, {
                            name: row.user_name,
                            email: row.user_email,
                          })
                        }
                      >
                        <FileText className="h-3 w-3" aria-hidden="true" />
                        Invoice
                      </Button>
                      {isInvoicePaid(row.status) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2 text-[11px]"
                          title={`Unduh Receipt PDF ${row.number}`}
                          onClick={() =>
                            downloadReceiptPdf(row, {
                              name: row.user_name,
                              email: row.user_email,
                            })
                          }
                        >
                          <Receipt className="h-3 w-3" aria-hidden="true" />
                          Receipt
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setSelected(row)}>
                        Detail
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {totalItems > 0 && (
            <div className="border-t border-border px-3 py-2">
              <Pagination
                page={meta?.current_page ?? meta?.page ?? page}
                totalPages={totalPages}
                shown={rows.length}
                total={totalItems}
                unit="tagihan"
                pageSize={perPage}
                onPageChange={setPage}
                onPageSizeChange={(next) => {
                  setPerPage(next)
                  setPage(1)
                }}
              />
            </div>
          )}
        </Card>
      )}

      {selected && (
        <InvoiceDetailDrawer
          key={selected.id}
          invoice={selected}
          canMarkPaid={can('billing.manual')}
          canRefund={can('billing.refund')}
          markPaidPending={markPaid.isPending}
          refundPending={refund.isPending}
          onClose={() => setSelected(null)}
          onMarkPaid={(amount, note) => markPaid.mutate({ id: selected.id, amount, note })}
          onRefund={(amount, reason, paymentId) =>
            refund.mutate({ id: selected.id, amount, reason, paymentId })
          }
        />
      )}
    </>
  )
}

function DetailRow({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-xs">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd
        className={`min-w-0 text-right font-medium text-foreground break-all tabular-nums ${
          mono ? 'font-mono text-[11.5px]' : ''
        }`}
      >
        {value}
      </dd>
    </div>
  )
}

function InvoiceDetailDrawer({
  invoice,
  canMarkPaid,
  canRefund,
  markPaidPending,
  refundPending,
  onClose,
  onMarkPaid,
  onRefund,
}: {
  invoice: AdminInvoiceItem
  canMarkPaid: boolean
  canRefund: boolean
  markPaidPending: boolean
  refundPending: boolean
  onClose: () => void
  onMarkPaid: (amount: number, note: string) => void
  onRefund: (amount: number, reason: string, paymentId: string) => void
}) {
  const [manualOpen, setManualOpen] = useState(false)
  const [manualAmount, setManualAmount] = useState(String(invoice.total_usd_cents / 100))
  const [manualNote, setManualNote] = useState('')

  const [refundOpen, setRefundOpen] = useState(false)
  const [refundAmount, setRefundAmount] = useState(String(invoice.total_usd_cents / 100))
  const [refundReason, setRefundReason] = useState('')
  const [refundPaymentId, setRefundPaymentId] = useState(invoice.payment_id ?? '')

  const busy = markPaidPending || refundPending
  const showManualSection = invoice.status === 'pending' && canMarkPaid
  const showRefundSection =
    invoice.status === 'paid' && invoice.total_usd_cents > 0 && canRefund

  const hasFiatBreakdown =
    invoice.rail === 'fiat' &&
    Boolean(invoice.total_idr || invoice.amount_idr || invoice.fx_rate)

  return (
    <Drawer
      open
      onClose={busy ? () => {} : onClose}
      size="lg"
      title={
        <div className="flex flex-wrap items-center gap-2">
          <ReceiptText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <span className="font-mono">{invoice.number}</span>
          <Badge variant={invoice.status === 'paid' ? 'solid' : 'default'}>
            {STATUS_TEXT[invoice.status] ?? invoice.status}
          </Badge>
        </div>
      }
      description={`${formatPlanLabel(invoice.plan_code)} · ${formatActionLabel(invoice)}`}
      footer={
        <div className="flex items-center justify-between gap-2">
          <Link
            to={`/admin/pengguna/${invoice.user_id}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground underline-offset-4 hover:underline"
          >
            <span>Buka profil pengguna</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
          <Button type="button" size="sm" variant="outline" onClick={onClose} disabled={busy}>
            Tutup
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Ringkasan nominal utama */}
        <div className="rounded-xl border border-border bg-secondary/30 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Total tagihan
          </p>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {formatUSD(invoice.total_usd_cents)}
            </p>
            {invoice.rail === 'fiat' && invoice.total_idr ? (
              <p className="text-sm font-medium text-muted-foreground tabular-nums">
                {formatIDR(invoice.total_idr)}
              </p>
            ) : (
              <Badge variant="outline" className="text-[11px]">
                {formatRailLabel(invoice)}
              </Badge>
            )}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Periode aktif: {formatDateWIB(invoice.period_start.utc)} –{' '}
            {formatDateWIB(invoice.period_end.utc)}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5 text-xs"
              onClick={() =>
                downloadInvoicePdf(invoice, {
                  name: invoice.user_name,
                  email: invoice.user_email,
                })
              }
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              Unduh Invoice PDF
            </Button>
            {isInvoicePaid(invoice.status) && (
              <Button
                type="button"
                size="sm"
                className="gap-1.5 text-xs"
                onClick={() =>
                  downloadReceiptPdf(invoice, {
                    name: invoice.user_name,
                    email: invoice.user_email,
                  })
                }
              >
                <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                Unduh Receipt PDF
              </Button>
            )}
          </div>
        </div>

        {/* Pemilik tagihan */}
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Pemilik tagihan
          </h3>
          <dl className="divide-y divide-border/60 rounded-lg border border-border px-3.5 py-1">
            <DetailRow label="Nama" value={invoice.user_name || '—'} />
            <DetailRow label="Email" value={invoice.user_email || '—'} />
            <DetailRow label="ID pengguna" value={invoice.user_id} mono />
          </dl>
        </section>

        {/* Rincian harga */}
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Rincian harga
          </h3>
          <dl className="divide-y divide-border/60 rounded-lg border border-border px-3.5 py-1">
            <DetailRow label="Harga dasar paket" value={formatUSD(invoice.amount_usd_cents)} />
            {invoice.discount_usd_cents > 0 && (
              <DetailRow
                label={invoice.coupon_code ? `Diskon kupon ${invoice.coupon_code}` : 'Diskon kupon'}
                value={`-${formatUSD(invoice.discount_usd_cents)}`}
              />
            )}
            {invoice.proration_usd_cents && invoice.proration_usd_cents > 0 ? (
              <DetailRow
                label="Potongan prorata"
                value={`-${formatUSD(invoice.proration_usd_cents)}`}
              />
            ) : null}
            {invoice.credit_usd_cents > 0 && (
              <DetailRow
                label="Pemakaian saldo kredit"
                value={`-${formatUSD(invoice.credit_usd_cents)}`}
              />
            )}
            <DetailRow label="Total akhir USD" value={formatUSD(invoice.total_usd_cents)} />
            {hasFiatBreakdown && (
              <>
                {invoice.fx_rate ? (
                  <DetailRow
                    label="Kurs acuan"
                    value={`1 USD = ${formatIDR(Math.round(invoice.fx_rate))}`}
                  />
                ) : null}
                {invoice.amount_idr ? (
                  <DetailRow label="Subtotal IDR" value={formatIDR(invoice.amount_idr)} />
                ) : null}
                {invoice.discount_idr ? (
                  <DetailRow label="Diskon IDR" value={`-${formatIDR(invoice.discount_idr)}`} />
                ) : null}
                {invoice.credit_idr ? (
                  <DetailRow label="Saldo kredit IDR" value={`-${formatIDR(invoice.credit_idr)}`} />
                ) : null}
                {invoice.fee_idr ? (
                  <DetailRow label="Biaya pembayaran" value={formatIDR(invoice.fee_idr)} />
                ) : null}
                {invoice.total_idr ? (
                  <DetailRow label="Total akhir IDR" value={formatIDR(invoice.total_idr)} />
                ) : null}
              </>
            )}
          </dl>
        </section>

        {/* Pembayaran dan jadwal */}
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Pembayaran dan waktu
          </h3>
          <dl className="divide-y divide-border/60 rounded-lg border border-border px-3.5 py-1">
            <DetailRow label="Kanal" value={formatRailLabel(invoice)} />
            <DetailRow label="Metode bayar" value={invoice.payment_method || '—'} />
            <DetailRow label="Penyedia gateway" value={invoice.gateway || '—'} />
            {invoice.gateway_ref && (
              <DetailRow label="Referensi gateway" value={invoice.gateway_ref} mono />
            )}
            {invoice.va_number && <DetailRow label="Nomor VA" value={invoice.va_number} mono />}
            {invoice.coupon_code && (
              <DetailRow label="Kode kupon" value={invoice.coupon_code} mono />
            )}
            {invoice.payment_id && (
              <DetailRow label="ID pembayaran" value={invoice.payment_id} mono />
            )}
            <DetailRow label="Dibuat pada" value={`${formatInvoice(invoice.created_at.wib)} WIB`} />
            <DetailRow label="Batas bayar" value={`${formatInvoice(invoice.expires_at.wib)} WIB`} />
            {invoice.paid_at && (
              <DetailRow label="Lunas pada" value={`${formatInvoice(invoice.paid_at.wib)} WIB`} />
            )}
            <DetailRow
              label="Masa aktif paket"
              value={`${formatInvoice(invoice.period_start.wib)} – ${formatInvoice(invoice.period_end.wib)}`}
            />
          </dl>
        </section>

        {/* Pelunasan manual untuk tagihan pending */}
        {showManualSection && (
          <section className="rounded-lg border border-border bg-secondary/20">
            <button
              type="button"
              aria-expanded={manualOpen}
              onClick={() => setManualOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left text-xs font-semibold text-foreground transition-colors hover:bg-secondary/40"
            >
              <span>Catat pembayaran manual</span>
              <ChevronDown
                className={`h-4 w-4 text-muted-foreground transition-transform ${manualOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
            {manualOpen && (
              <div className="space-y-3 border-t border-border px-3.5 py-3">
                <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                  Gunakan hanya jika dana transfer sudah masuk. Nominal di bawah total tagihan akan ditolak sistem.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="manual-amount" className="text-xs">
                      Nominal diterima USD
                    </Label>
                    <Input
                      id="manual-amount"
                      value={manualAmount}
                      inputMode="decimal"
                      placeholder="Contoh: 3 atau 5"
                      onChange={(event) => setManualAmount(event.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="manual-note" className="text-xs">
                      Catatan bukti transfer
                    </Label>
                    <Input
                      id="manual-note"
                      value={manualNote}
                      placeholder="Nomor referensi atau nama pengirim"
                      onChange={(event) => setManualNote(event.target.value)}
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      markPaidPending ||
                      manualNote.trim().length < 3 ||
                      dollarsToCents(manualAmount) <= 0
                    }
                    onClick={() => onMarkPaid(dollarsToCents(manualAmount), manualNote.trim())}
                  >
                    {markPaidPending ? 'Menyimpan…' : 'Tandai lunas'}
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Pencatatan refund manual — terlipat sebagai aksi sekunder */}
        {showRefundSection && (
          <section className="rounded-lg border border-border/80 bg-secondary/15">
            <button
              type="button"
              aria-expanded={refundOpen}
              onClick={() => setRefundOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary/40 hover:text-foreground"
            >
              <span className="flex items-center gap-2">
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pencatatan refund manual</span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${refundOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
            {refundOpen && (
              <div className="space-y-3 border-t border-border px-3.5 py-3">
                <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                  Mencatat pengembalian dana pada pembukuan admin. Aksi ini tidak mengirim dana otomatis ke gateway dan tidak mengubah tier pengguna secara otomatis.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="refund-amount" className="text-xs">
                      Nominal refund USD
                    </Label>
                    <Input
                      id="refund-amount"
                      value={refundAmount}
                      inputMode="decimal"
                      onChange={(event) => setRefundAmount(event.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="refund-payment" className="text-xs">
                      ID pembayaran
                    </Label>
                    <Input
                      id="refund-payment"
                      value={refundPaymentId}
                      placeholder={invoice.payment_id ? undefined : 'Masukkan ID pembayaran'}
                      onChange={(event) => setRefundPaymentId(event.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <Label htmlFor="refund-reason" className="text-xs">
                      Alasan pencatatan refund
                    </Label>
                    <Input
                      id="refund-reason"
                      value={refundReason}
                      placeholder="Minimal 5 karakter untuk jejak audit"
                      onChange={(event) => setRefundReason(event.target.value)}
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={
                      refundPending ||
                      refundReason.trim().length < 5 ||
                      refundPaymentId.trim() === '' ||
                      dollarsToCents(refundAmount) <= 0
                    }
                    onClick={() =>
                      onRefund(
                        dollarsToCents(refundAmount),
                        refundReason.trim(),
                        refundPaymentId.trim(),
                      )
                    }
                  >
                    {refundPending ? 'Memproses…' : 'Catat refund'}
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </Drawer>
  )
}
