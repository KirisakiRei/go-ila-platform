import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronRight, FileText, Receipt } from 'lucide-react'
import { useOptionalAuthContext } from '@/features/auth/auth-context'
import { request } from '@/lib/http'
import { tierLabel } from '@/lib/tier'
import { formatIDR, formatInvoice, formatUSD } from '@/features/admin/lib/format'
import {
  downloadInvoicePdf,
  downloadReceiptPdf,
  isInvoicePaid,
  type InvoiceDocumentData,
} from '@/lib/invoice-pdf'
import { resolveInvoiceMethodLabel } from '@/pages/components/invoice-jpg'
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import { cn } from '@/lib/utils'

type InvoiceRow = InvoiceDocumentData & {
  id: string
}

type InvoiceFilter = 'all' | 'paid' | 'pending' | 'expired'

const DEFAULT_STATUS_BADGE = {
  label: 'Kedaluwarsa',
  className: 'border-border bg-muted text-muted-foreground',
}

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  paid: {
    label: 'Lunas',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  pending: {
    label: 'Menunggu',
    className: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  expired: DEFAULT_STATUS_BADGE,
  cancelled: {
    label: 'Dibatalkan',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
}

function formatRowAmount(row: InvoiceRow): { primary: string; secondary?: string } {
  if (row.total_usd_cents === 0) {
    return { primary: '$0', secondary: 'Gratis' }
  }
  if (row.rail === 'crypto' || row.payable_currency === 'USD') {
    return { primary: formatUSD(row.total_usd_cents), secondary: 'USDT BEP20' }
  }
  const grandTotalIDR = (row.total_idr ?? 0) + (row.fee_idr ?? 0)
  if (grandTotalIDR > 0) {
    return { primary: formatIDR(grandTotalIDR), secondary: formatUSD(row.total_usd_cents) }
  }
  return { primary: formatUSD(row.total_usd_cents) }
}

export default function BillingHistoryPage() {
  const navigate = useNavigate()
  const auth = useOptionalAuthContext()
  const customer = { name: auth?.user?.name, email: auth?.user?.email }
  const [filter, setFilter] = useState<InvoiceFilter>('all')

  const invoicesQuery = useQuery({
    queryKey: ['billing', 'invoices'],
    queryFn: () => request<InvoiceRow[]>('/billing/invoices'),
  })

  const items = useMemo(() => invoicesQuery.data ?? [], [invoicesQuery.data])

  const counts = useMemo(() => {
    const base: Record<InvoiceFilter, number> = { all: items.length, paid: 0, pending: 0, expired: 0 }
    for (const row of items) {
      if (row.status === 'paid') base.paid += 1
      else if (row.status === 'pending') base.pending += 1
      else base.expired += 1
    }
    return base
  }, [items])

  const filtered = useMemo(() => {
    if (filter === 'all') return items
    if (filter === 'expired') return items.filter((row) => row.status !== 'paid' && row.status !== 'pending')
    return items.filter((row) => row.status === filter)
  }, [items, filter])

  const filterTabs: { id: InvoiceFilter; label: string }[] = [
    { id: 'all', label: 'Semua' },
    { id: 'paid', label: 'Lunas' },
    { id: 'pending', label: 'Menunggu' },
    { id: 'expired', label: 'Dibatalkan / Berakhir' },
  ]

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link
            to="/langganan"
            className="inline-flex items-center gap-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Kembali ke Langganan
          </Link>
          <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            Riwayat Tagihan
          </h1>
          <p className="text-xs text-muted-foreground sm:text-sm">
            Daftar tagihan dan invoice langganan Anda
          </p>
        </div>
      </div>

      {/* Filter status */}
      <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-none">
        {filterTabs.map((tab) => {
          const active = filter === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                active
                  ? 'bg-foreground text-background'
                  : 'border border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              <span>{tab.label}</span>
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                  active ? 'bg-background/20 text-background' : 'bg-muted text-muted-foreground',
                )}
              >
                {counts[tab.id]}
              </span>
            </button>
          )
        })}
      </div>

      {invoicesQuery.isLoading ? (
        <div className="space-y-2.5">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Skeleton key={idx} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-10">
            <EmptyState
              icon={<Receipt className="h-5 w-5" />}
              title={items.length === 0 ? 'Belum ada riwayat tagihan' : 'Tidak ada tagihan pada filter ini'}
              description={
                items.length === 0
                  ? 'Riwayat tagihan muncul setelah Anda berlangganan.'
                  : 'Coba pilih status lain untuk melihat tagihan lainnya.'
              }
              action={
                items.length === 0 ? (
                  <Button asChild size="sm">
                    <Link to="/langganan">Lihat Paket Langganan</Link>
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setFilter('all')}>
                    Tampilkan Semua
                  </Button>
                )
              }
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Tampilan tabel desktop */}
          <Card className="hidden overflow-hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>No. Invoice</TableHead>
                  <TableHead>Paket</TableHead>
                  <TableHead>Metode</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Tanggal</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((row) => {
                  const statusCfg = STATUS_BADGE[row.status] ?? DEFAULT_STATUS_BADGE
                  const amount = formatRowAmount(row)
                  const methodLabel = resolveInvoiceMethodLabel(row)
                  const dateLabel = formatInvoice(row.paid_at?.wib ?? row.created_at?.wib)
                  return (
                    <TableRow
                      key={row.id}
                      onClick={() => navigate(`/langganan/invoice/${encodeURIComponent(row.number)}`)}
                      className="cursor-pointer transition-colors hover:bg-muted/40"
                    >
                      <TableCell className="font-mono text-xs font-semibold text-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                          {row.number}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs font-medium text-foreground">
                        Paket {tierLabel(row.plan_code)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{methodLabel}</TableCell>
                      <TableCell className="text-right text-xs font-semibold tabular-nums">
                        <span className="text-foreground">{amount.primary}</span>
                        {amount.secondary && (
                          <span className="block text-[10.5px] font-normal text-muted-foreground">
                            {amount.secondary}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn('text-[10.5px]', statusCfg.className)}>
                          {statusCfg.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {dateLabel ? `${dateLabel} WIB` : '-'}
                      </TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          {row.status === 'pending' && (
                            <Button asChild size="sm" className="h-7 px-2.5 text-[11px]">
                              <Link to={`/langganan/bayar?invoice=${encodeURIComponent(row.number)}`}>
                                Bayar
                              </Link>
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2 text-[11px]"
                            title={`Unduh Invoice PDF ${row.number}`}
                            onClick={() => downloadInvoicePdf(row, customer)}
                          >
                            <FileText className="h-3 w-3" />
                            Invoice
                          </Button>
                          {isInvoicePaid(row.status) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 gap-1 px-2 text-[11px]"
                              title={`Unduh Receipt PDF ${row.number}`}
                              onClick={() => downloadReceiptPdf(row, customer)}
                            >
                              <Receipt className="h-3 w-3" />
                              Receipt
                            </Button>
                          )}
                          <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-[11px]">
                            <Link to={`/langganan/invoice/${encodeURIComponent(row.number)}`}>
                              Detail
                            </Link>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </Card>

          {/* Tampilan kartu mobile */}
          <div className="flex flex-col gap-2.5 md:hidden">
            {filtered.map((row) => {
              const statusCfg = STATUS_BADGE[row.status] ?? DEFAULT_STATUS_BADGE
              const amount = formatRowAmount(row)
              const methodLabel = resolveInvoiceMethodLabel(row)
              const dateLabel = formatInvoice(row.paid_at?.wib ?? row.created_at?.wib)
              return (
                <div
                  key={row.id}
                  className="overflow-hidden rounded-xl border border-border bg-card"
                >
                  <Link
                    to={`/langganan/invoice/${encodeURIComponent(row.number)}`}
                    className="flex items-center justify-between gap-3 p-3.5 transition-colors hover:bg-muted/30 active:scale-[0.99]"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-mono text-xs font-semibold text-foreground">
                          {row.number}
                        </span>
                        <Badge variant="outline" className={cn('px-1.5 py-0 text-[10px]', statusCfg.className)}>
                          {statusCfg.label}
                        </Badge>
                      </div>
                      <p className="text-xs font-medium text-foreground">
                        Paket {tierLabel(row.plan_code)} · {methodLabel}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {dateLabel ? `${dateLabel} WIB` : '-'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-right">
                      <div>
                        <p className="text-xs font-bold tabular-nums text-foreground">{amount.primary}</p>
                        {amount.secondary && (
                          <p className="text-[10.5px] tabular-nums text-muted-foreground">{amount.secondary}</p>
                        )}
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </div>
                  </Link>
                  <div className="flex items-center gap-2 border-t border-border/70 bg-muted/20 px-3.5 py-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 flex-1 gap-1.5 text-[11px]"
                      onClick={() => downloadInvoicePdf(row, customer)}
                    >
                      <FileText className="h-3 w-3" />
                      Invoice PDF
                    </Button>
                    {isInvoicePaid(row.status) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 flex-1 gap-1.5 text-[11px]"
                        onClick={() => downloadReceiptPdf(row, customer)}
                      >
                        <Receipt className="h-3 w-3" />
                        Receipt PDF
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
