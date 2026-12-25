import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ExternalLink, FileText, Receipt } from 'lucide-react'
import { adminInvoiceApi } from '@/lib/admin-api'
import {
  downloadInvoicePdf,
  downloadReceiptPdf,
  isInvoicePaid,
} from '@/lib/invoice-pdf'
import { formatIDR, formatInvoice, formatUSD } from '@/features/admin/lib/format'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import { tierLabelAdmin } from '@/lib/tier'
import type { AdminUserDetail, CreditSummary } from '@/types/admin'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Pagination,
  Select,
  Skeleton,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import {
  CREDIT_KIND_LABEL,
  INVOICE_STATUS_LABEL,
  SUBSCRIPTION_STATUS_LABEL,
} from './formatters'

export function UserBillingTab({
  user,
  credit,
  onOpenChangeTier,
  onOpenAdjustCredit,
}: {
  user: AdminUserDetail
  credit?: CreditSummary
  onOpenChangeTier: () => void
  onOpenAdjustCredit: () => void
}) {
  const { can } = usePermissions()
  const [invoiceStatus, setInvoiceStatus] = useState('')
  const [invoicePage, setInvoicePage] = useState(1)

  const invoices = useQuery({
    queryKey: ['admin', 'user', user.id, 'invoices', invoiceStatus, invoicePage],
    queryFn: () =>
      adminInvoiceApi.list({
        q: user.id,
        status: invoiceStatus || undefined,
        page: invoicePage,
        per_page: 10,
      }),
    enabled: can('billing.view'),
  })

  const sub = user.subscription
  const tierSource = sub
    ? 'Langganan'
    : user.tier === 'free'
      ? 'Bawaan'
      : 'Manual'

  const invoiceRows = invoices.data?.data ?? []
  const invoiceMeta = invoices.data?.meta

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="text-sm">Paket & masa berlaku</CardTitle>
            {can('user.tier') && user.status !== 'deleted' && (
              <Button variant="outline" size="sm" onClick={onOpenChangeTier}>
                Ubah paket
              </Button>
            )}
          </CardHeader>
          <CardContent className="grid gap-2.5 text-xs">
            <Row label="Paket aktif" value={<Badge variant={user.tier === 'free' ? 'default' : 'solid'}>{tierLabelAdmin(user.tier)}</Badge>} />
            <Row label="Sumber" value={tierSource} />
            <Row
              label="Mulai paket"
              value={user.tier_started_at ? `${formatInvoice(user.tier_started_at.wib)} WIB` : '-'}
            />
            <Row
              label="Berakhir"
              value={user.tier_expires_at ? `${formatInvoice(user.tier_expires_at.wib)} WIB` : user.tier === 'free' ? '-' : 'Tanpa batas'}
            />
            {sub && (
              <>
                <Row
                  label="Status langganan"
                  value={SUBSCRIPTION_STATUS_LABEL[sub.status] ?? sub.status}
                />
                <Row
                  label="Periode berjalan"
                  value={`${formatInvoice(sub.period_start.wib)} s/d ${formatInvoice(sub.period_end.wib)}`}
                />
                <Row
                  label="Perpanjangan"
                  value={sub.cancel_at_period_end ? 'Berhenti di akhir periode' : 'Otomatis'}
                />
                {sub.scheduled_plan_code && (
                  <Row label="Paket terjadwal" value={sub.scheduled_plan_code} />
                )}
              </>
            )}

            {user.grace_until && (
              <Row label="Masa tenggang" value={`Sampai ${formatInvoice(user.grace_until.wib)} WIB`} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="text-sm">Saldo kredit</CardTitle>
            {can('billing.voucher') && user.status !== 'deleted' && (
              <Button variant="outline" size="sm" onClick={onOpenAdjustCredit}>
                Atur kredit
              </Button>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {credit ? (
              <>
                <div className="rounded-md border border-border bg-secondary/20 px-3.5 py-2.5">
                  <p className="text-[11px] text-muted-foreground">Saldo saat ini</p>
                  <p className="mt-0.5 text-xl font-semibold tabular-nums text-foreground">
                    {formatUSD(credit.balance_usd_cents)}
                  </p>
                </div>
                {credit.history.length > 0 ? (
                  <div className="max-h-56 overflow-auto rounded-md border border-border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Waktu</TableHead>
                          <TableHead>Jenis</TableHead>
                          <TableHead className="text-right">Nominal</TableHead>
                          <TableHead className="text-right">Saldo</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {credit.history.map((entry) => (
                          <TableRow key={entry.id}>
                            <TableCell className="text-xs text-muted-foreground">
                              {formatInvoice(entry.created_at.wib)}
                            </TableCell>
                            <TableCell className="text-xs">
                              <div>{CREDIT_KIND_LABEL[entry.kind] ?? entry.kind}</div>
                              {entry.reason && (
                                <p className="max-w-[200px] truncate text-[11px] text-muted-foreground" title={entry.reason}>
                                  {entry.reason}
                                </p>
                              )}
                            </TableCell>
                            <TableCell className="text-right text-xs font-medium tabular-nums">
                              {entry.delta_usd_cents >= 0 ? '+' : ''}
                              {formatUSD(entry.delta_usd_cents)}
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                              {formatUSD(entry.balance_after_usd_cents)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">Belum ada mutasi kredit.</p>
                )}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">Data kredit tidak tersedia untuk role ini.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2 pb-3">
          <CardTitle className="text-sm">Riwayat invoice</CardTitle>
          <div className="flex items-center gap-2">
            {can('billing.view') && (
              <>
                <Select
                  aria-label="Filter status invoice"
                  value={invoiceStatus}
                  onChange={(event) => {
                    setInvoiceStatus(event.target.value)
                    setInvoicePage(1)
                  }}
                  className="h-8 w-36 text-xs"
                >
                  <option value="">Semua status</option>
                  <option value="paid">Lunas</option>
                  <option value="pending">Menunggu</option>
                  <option value="expired">Kedaluwarsa</option>
                  <option value="refunded">Dikembalikan</option>
                </Select>
                <Button variant="outline" size="sm" asChild>
                  <Link to="/admin/tagihan">
                    Buka tagihan
                    <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {!can('billing.view') ? (
            <p className="text-xs text-muted-foreground">Role Anda tidak punya akses melihat invoice.</p>
          ) : invoices.isLoading ? (
            <Skeleton className="h-28 w-full" />
          ) : invoiceRows.length === 0 ? (
            <p className="text-xs text-muted-foreground">Belum ada invoice.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nomor</TableHead>
                    <TableHead>Paket</TableHead>
                    <TableHead>Metode</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead>Kupon</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Tanggal (WIB)</TableHead>
                    <TableHead className="text-right">PDF</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoiceRows.map((inv) => (
                    <TableRow key={inv.id}>
                      <TableCell className="font-mono text-xs">{inv.number}</TableCell>
                      <TableCell className="text-xs">{inv.plan_code}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {inv.payment_method || inv.gateway || inv.rail}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        <div>{formatUSD(inv.total_usd_cents)}</div>
                        {(inv.total_idr ?? 0) > 0 && (
                          <div className="text-[11px] text-muted-foreground">
                            {formatIDR(inv.total_idr ?? 0)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{inv.coupon_code || '-'}</TableCell>
                      <TableCell>
                        <StatusPill tone={inv.status === 'paid' ? 'outline' : inv.status === 'pending' ? 'muted' : 'solid'}>
                          {INVOICE_STATUS_LABEL[inv.status] ?? inv.status}
                        </StatusPill>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatInvoice((inv.paid_at ?? inv.created_at).wib)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2 text-[11px]"
                            title={`Unduh Invoice PDF ${inv.number}`}
                            onClick={() =>
                              downloadInvoicePdf(inv, {
                                name: inv.user_name || user.name,
                                email: inv.user_email || user.email,
                              })
                            }
                          >
                            <FileText className="h-3 w-3" aria-hidden="true" />
                            Invoice
                          </Button>
                          {isInvoicePaid(inv.status) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 gap-1 px-2 text-[11px]"
                              title={`Unduh Receipt PDF ${inv.number}`}
                              onClick={() =>
                                downloadReceiptPdf(inv, {
                                  name: inv.user_name || user.name,
                                  email: inv.user_email || user.email,
                                })
                              }
                            >
                              <Receipt className="h-3 w-3" aria-hidden="true" />
                              Receipt
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {invoiceMeta && invoiceMeta.total_pages > 1 && (
                <div className="border-t border-border pt-3">
                  <Pagination
                    page={invoicePage}
                    totalPages={invoiceMeta.total_pages}
                    shown={invoiceRows.length}
                    total={invoiceMeta.total_items ?? invoiceMeta.total}
                    unit="invoice"
                    onPageChange={setInvoicePage}
                  />
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/60 pb-2 last:border-b-0 last:pb-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-foreground">{value}</span>
    </div>
  )
}
