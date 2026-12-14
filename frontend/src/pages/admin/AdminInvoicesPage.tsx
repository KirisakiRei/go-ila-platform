import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { adminInvoiceApi } from '@/lib/admin-api'
import { dollarsToCents, formatIDR, formatInvoice, formatUSD } from '@/features/admin/lib/format'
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
  EmptyState,
  Input,
  Label,
  Modal,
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

/**
 * AdminInvoicesPage adalah buku tagihan.
 *
 * Dua kekuasaan ada di sini: mencatat pembayaran manual (transfer bank) dan
 * mencatat refund. Keduanya mengubah uang, jadi keduanya wajib beralasan dan
 * tercatat di jejak audit. Refund tidak menurunkan tier otomatis; mencabut
 * akses adalah keputusan bisnis terpisah.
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
        text: 'Pembayaran manual dicatat. Hak paket diberikan sesuai periode invoice.',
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
        text: 'Refund dicatat. Tier tidak berubah otomatis.',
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
        description="Pembayaran manual dan refund dicatat di sini; keduanya meninggalkan jejak audit."
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Cari nomor invoice atau ID pengguna"
            aria-label="Cari invoice"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
            className="min-w-[200px] flex-1"
          />
          <Select
            aria-label="Filter status invoice"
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
              ? 'Tidak ada invoice yang cocok dengan filter saat ini.'
              : 'Invoice muncul setelah pengguna checkout.'
          }
        />
      )}

      {rows.length > 0 && (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nomor</TableHead>
                <TableHead>Paket</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="hidden md:table-cell">Periode</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Tindakan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="text-xs font-medium">{row.number}</TableCell>
                  <TableCell className="text-xs uppercase">{row.plan_code}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    <span>{formatUSD(row.total_usd_cents)}</span>
                    {row.rail === 'fiat' && row.total_idr ? (
                      <span className="block text-[11px] text-muted-foreground">
                        Fiat · {formatIDR(row.total_idr)}
                      </span>
                    ) : row.rail === 'crypto' ? (
                      <span className="block text-[11px] text-muted-foreground">Crypto · USDT</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                    {formatInvoice(row.period_start.wib)} → {formatInvoice(row.period_end.wib)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.status === 'paid' ? 'solid' : 'default'}>
                      {STATUS_TEXT[row.status] ?? row.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {row.status === 'pending' && can('billing.manual') ? (
                      <Button size="sm" variant="outline" onClick={() => setSelected(row)}>
                        Catat pembayaran
                      </Button>
                    ) : row.status === 'paid' && can('billing.refund') ? (
                      <Button size="sm" variant="outline" onClick={() => setSelected(row)}>
                        Refund
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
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
                unit="invoice"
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

      {selected?.status === 'pending' && (
        <MarkPaidModal
          key={selected.id}
          invoice={selected}
          pending={markPaid.isPending}
          onClose={() => setSelected(null)}
          onSubmit={(amount, note) => markPaid.mutate({ id: selected.id, amount, note })}
        />
      )}

      {selected?.status === 'paid' && (
        <RefundModal
          key={selected.id}
          invoice={selected}
          pending={refund.isPending}
          onClose={() => setSelected(null)}
          onSubmit={(amount, reason, paymentId) =>
            refund.mutate({ id: selected.id, amount, reason, paymentId })
          }
        />
      )}
    </>
  )
}

function MarkPaidModal({
  invoice,
  pending,
  onClose,
  onSubmit,
}: {
  invoice: AdminInvoiceItem
  pending: boolean
  onClose: () => void
  onSubmit: (amount: number, note: string) => void
}) {
  const [amount, setAmount] = useState(String(invoice.total_usd_cents / 100))
  const [note, setNote] = useState('')

  return (
    <Modal
      open
      onClose={pending ? () => {} : onClose}
      title={`Catat pembayaran manual — ${invoice.number}`}
      description="Hanya untuk transfer yang sudah masuk. Nominal di bawah total tagihan akan ditolak."
      size="md"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="manual-amount">Nominal diterima (USD, contoh: 3 atau 5)</Label>
          <Input
            id="manual-amount"
            value={amount}
            inputMode="decimal"
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="manual-note">Catatan / bukti transfer</Label>
          <Input id="manual-note" value={note} onChange={(event) => setNote(event.target.value)} />
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button size="sm" variant="outline" onClick={onClose} disabled={pending}>
          Batal
        </Button>
        <Button
          size="sm"
          disabled={pending || note.trim().length < 3 || dollarsToCents(amount) <= 0}
          onClick={() => onSubmit(dollarsToCents(amount), note)}
        >
          {pending ? 'Menyimpan...' : 'Tandai lunas'}
        </Button>
      </div>
    </Modal>
  )
}

function RefundModal({
  invoice,
  pending,
  onClose,
  onSubmit,
}: {
  invoice: AdminInvoiceItem
  pending: boolean
  onClose: () => void
  onSubmit: (amount: number, reason: string, paymentId: string) => void
}) {
  const [amount, setAmount] = useState(String(invoice.total_usd_cents / 100))
  const [reason, setReason] = useState('')
  const [paymentId, setPaymentId] = useState(invoice.payment_id ?? '')

  return (
    <Modal
      open
      onClose={pending ? () => {} : onClose}
      title={`Catat refund — ${invoice.number}`}
      description="Refund tidak menurunkan tier secara otomatis. Total refund tidak boleh melebihi nilai pembayaran."
      size="md"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="refund-amount">Nominal refund (USD, contoh: 3)</Label>
          <Input
            id="refund-amount"
            value={amount}
            inputMode="decimal"
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="refund-payment">ID pembayaran</Label>
          <Input
            id="refund-payment"
            value={paymentId}
            placeholder={invoice.payment_id ? undefined : 'Masukkan ID pembayaran'}
            onChange={(event) => setPaymentId(event.target.value)}
            className="font-mono text-xs"
          />
          {invoice.payment_id && (
            <span className="text-xs text-muted-foreground">Terisi otomatis dari transaksi lunas.</span>
          )}
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="refund-reason">Alasan (minimal 5 karakter)</Label>
          <Input id="refund-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button size="sm" variant="outline" onClick={onClose} disabled={pending}>
          Batal
        </Button>
        <Button
          size="sm"
          variant="destructive"
          disabled={
            pending ||
            reason.trim().length < 5 ||
            paymentId.trim() === '' ||
            dollarsToCents(amount) <= 0
          }
          onClick={() => onSubmit(dollarsToCents(amount), reason, paymentId.trim())}
        >
          {pending ? 'Memproses...' : 'Catat refund'}
        </Button>
      </div>
    </Modal>
  )
}
