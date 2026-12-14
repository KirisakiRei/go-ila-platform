import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Paperclip } from 'lucide-react'
import {
  BUG_MAKS_LAMPIRAN_MB,
  BUG_MAX_LAMPIRAN_BYTE,
  bugApi,
  type BugDetail,
  type BugStatus,
} from '@/lib/bug-api'
import { Can } from '@/features/admin/components/Can'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { formatDate } from '@/lib/format'
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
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
import { cn } from '@/lib/utils'

const LABEL_STATUS: Record<BugStatus, string> = {
  baru: 'Baru',
  ditinjau: 'Ditinjau',
  selesai: 'Selesai',
  ditolak: 'Ditolak',
}

const VARIAN_STATUS: Record<BugStatus, 'muted' | 'outline' | 'solid'> = {
  baru: 'solid',
  ditinjau: 'outline',
  selesai: 'muted',
  ditolak: 'muted',
}

/**
 * AdminBugReportsPage menampilkan laporan bug pengguna untuk ditriage.
 *
 * Detail laporan dan form balasan tampil di Drawer sisi kanan agar konteks tabel
 * tetap terlihat. Lampiran dibuka lewat tautan biasa agar cookie sesi admin ikut
 * terkirim; server mengirimnya sebagai unduhan.
 */
export default function AdminBugReportsPage() {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState('')
  const [kategori, setKategori] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(20)
  const [dipilih, setDipilih] = useState<BugDetail | null>(null)
  const [notice, setNotice] = useState<AdminNotice | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'bug-reports', status, kategori, page, perPage],
    queryFn: () =>
      bugApi.adminList({
        status: status || undefined,
        category: kategori || undefined,
        page,
        per_page: perPage,
      }),
  })

  const rows = data?.data ?? []
  const meta = data?.meta
  const totalItems = meta?.total_items ?? meta?.total ?? rows.length
  const totalPages = Math.max(1, meta?.total_pages ?? 1)
  const hasFilter = status !== '' || kategori !== ''
  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: ['admin', 'bug-reports'] })

  const ubah = useMutation({
    mutationFn: ({
      id,
      next,
      note,
      lampiran,
    }: {
      id: string
      next: BugStatus
      note: string
      lampiran?: File | null
    }) =>
      lampiran
        ? bugApi.adminReply(id, { note, attachment: lampiran }).then(() => undefined)
        : bugApi.adminUpdate(id, { status: next, note }),
    onSuccess: () => {
      setNotice({ kind: 'success', text: 'Status laporan bug diperbarui.' })
      setDipilih(null)
      invalidate()
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memperbarui status laporan.',
      }),
  })

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Laporan Bug"
        description="Laporan yang dikirim pengguna, siap ditriage."
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="flex w-full flex-col gap-1 sm:w-44">
            <Label htmlFor="filter-status">Status</Label>
            <Select
              id="filter-status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value)
                setPage(1)
              }}
            >
              <option value="">Semua</option>
              <option value="baru">Baru</option>
              <option value="ditinjau">Ditinjau</option>
              <option value="selesai">Selesai</option>
              <option value="ditolak">Ditolak</option>
            </Select>
          </div>
          <div className="flex w-full flex-col gap-1 sm:w-48">
            <Label htmlFor="filter-kategori">Kategori</Label>
            <Select
              id="filter-kategori"
              value={kategori}
              onChange={(e) => {
                setKategori(e.target.value)
                setPage(1)
              }}
            >
              <option value="">Semua</option>
              <option value="tampilan">Tampilan</option>
              <option value="sinyal">Sinyal</option>
              <option value="eksekusi">Eksekusi</option>
              <option value="akun-broker">Akun broker</option>
              <option value="login">Login</option>
              <option value="kinerja">Kinerja</option>
              <option value="lainnya">Lainnya</option>
            </Select>
          </div>
          {hasFilter && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setStatus('')
                setKategori('')
                setPage(1)
              }}
            >
              Reset filter
            </Button>
          )}
        </div>

        {isLoading ? (
          <Skeleton className="h-40 w-full rounded-xl" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="Belum ada laporan"
            description={
              hasFilter
                ? 'Tidak ada laporan bug yang cocok dengan filter.'
                : 'Laporan pengguna akan muncul di sini.'
            }
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="hidden sm:table-cell">Tanggal</TableHead>
                  <TableHead>Kategori</TableHead>
                  <TableHead>Judul</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const active = dipilih?.id === row.id
                  return (
                    <TableRow key={row.id} className={cn(active && 'bg-secondary/50')}>
                      <TableCell className="hidden text-xs sm:table-cell">
                        {formatDate(row.created_at)}
                      </TableCell>
                      <TableCell className="text-xs">{row.category}</TableCell>
                      <TableCell className="max-w-[280px] truncate text-xs font-medium">
                        {row.title}
                        {row.attachments.length > 0 && (
                          <span className="ml-1 inline-flex items-center gap-0.5 text-muted-foreground">
                            <Paperclip className="h-3 w-3" aria-hidden="true" />
                            {row.attachments.length}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={VARIAN_STATUS[row.status]}>
                          {LABEL_STATUS[row.status] ?? row.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" onClick={() => setDipilih(row)}>
                          Buka
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <div className="border-t border-border px-3 py-2">
              <Pagination
                page={meta?.current_page ?? meta?.page ?? page}
                totalPages={totalPages}
                shown={rows.length}
                total={totalItems}
                unit="laporan"
                pageSize={perPage}
                onPageChange={setPage}
                onPageSizeChange={(next) => {
                  setPerPage(next)
                  setPage(1)
                }}
              />
            </div>
          </>
        )}
      </Card>

      <Drawer
        open={Boolean(dipilih)}
        onClose={() => setDipilih(null)}
        title={dipilih?.title ?? 'Detail Laporan Bug'}
        description={
          dipilih
            ? `${dipilih.category} · ${formatDate(dipilih.created_at)} · pengguna ${dipilih.user_id}`
            : undefined
        }
        size="lg"
      >
        {dipilih && (
          <div className="flex flex-col gap-4">
            <p className="whitespace-pre-wrap rounded-lg border border-border bg-secondary/30 p-3 text-[13px] text-foreground">
              {dipilih.body}
            </p>

            <div className="grid gap-1 text-xs text-muted-foreground">
              {dipilih.page_url && <p>Halaman: {dipilih.page_url}</p>}
              {dipilih.user_agent && <p className="break-all">Perangkat: {dipilih.user_agent}</p>}
            </div>

            {dipilih.attachments.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-semibold text-foreground">Lampiran</p>
                {dipilih.attachments.map((att) => (
                  <a
                    key={att.id}
                    href={bugApi.attachmentUrl(dipilih.id, att.id)}
                    className="inline-flex items-center gap-1.5 text-xs text-foreground underline underline-offset-2"
                  >
                    <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                    {att.file_name} ({Math.ceil(att.size_bytes / 1024)} KB)
                  </a>
                ))}
              </div>
            )}

            <TriageForm
              key={dipilih.id}
              awal={dipilih.status}
              catatanAwal={dipilih.admin_note}
              sedangKirim={ubah.isPending}
              onSubmit={(next, note, lampiran) =>
                ubah.mutate({ id: dipilih.id, next, note, lampiran })
              }
            />
          </div>
        )}
      </Drawer>
    </div>
  )
}

/** TriageForm mengubah status dan menambah catatan untuk pelapor. */
function TriageForm({
  awal,
  catatanAwal,
  sedangKirim,
  onSubmit,
}: {
  awal: BugStatus
  catatanAwal: string
  sedangKirim: boolean
  onSubmit: (next: BugStatus, note: string, lampiran?: File | null) => void
}) {
  const [next, setNext] = useState<BugStatus>(awal)
  const [note, setNote] = useState(catatanAwal)
  const [lampiran, setLampiran] = useState<File | null>(null)
  const [galatBerkas, setGalatBerkas] = useState<string | null>(null)

  const effectiveStatus: BugStatus = lampiran ? 'selesai' : next

  function pilihBerkas(file: File | undefined) {
    setGalatBerkas(null)
    if (!file) {
      setLampiran(null)
      return
    }
    if (
      !['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'].includes(file.type)
    ) {
      setLampiran(null)
      setGalatBerkas('Lampiran harus gambar (png, jpg, webp, gif) atau PDF.')
      return
    }
    if (file.size > BUG_MAX_LAMPIRAN_BYTE) {
      setLampiran(null)
      setGalatBerkas(`Ukuran lampiran maksimal ${BUG_MAKS_LAMPIRAN_MB} MB.`)
      return
    }
    setLampiran(file)
    setNext('selesai')
  }

  return (
    <Can permission="user.edit">
      <div className="flex flex-col gap-3 border-t border-border pt-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex w-full flex-col gap-1 sm:w-44">
            <Label htmlFor="triage-status">Ubah status</Label>
            <Select
              id="triage-status"
              value={effectiveStatus}
              disabled={Boolean(lampiran)}
              onChange={(e) => setNext(e.target.value as BugStatus)}
            >
              <option value="baru">Baru</option>
              <option value="ditinjau">Ditinjau</option>
              <option value="selesai">Selesai</option>
              <option value="ditolak">Ditolak</option>
            </Select>
          </div>
          <Button
            size="sm"
            isLoading={sedangKirim}
            onClick={() => onSubmit(effectiveStatus, note, lampiran)}
          >
            Simpan
          </Button>
        </div>
        {lampiran && (
          <p className="text-xs text-muted-foreground">
            Status otomatis dikunci ke <strong>Selesai</strong> karena lampiran tanggapan dipilih.
          </p>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="triage-catatan">Catatan untuk pelapor (opsional)</Label>
          <textarea
            id="triage-catatan"
            value={note}
            rows={3}
            maxLength={2000}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="triage-lampiran">Lampiran tanggapan (opsional)</Label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="triage-lampiran"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
              onChange={(e) => pilihBerkas(e.target.files?.[0])}
              className="text-xs text-muted-foreground file:mr-2 file:rounded-md file:border file:border-border file:bg-card file:px-2.5 py-1 file:text-xs file:font-semibold file:text-foreground"
            />
            {lampiran && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setLampiran(null)}>
                Hapus lampiran
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {lampiran
              ? `Lampiran terpilih: ${lampiran.name}`
              : 'Gambar atau PDF, maksimal 1 MB. Menyertakan lampiran otomatis menutup laporan sebagai selesai.'}
          </p>
          {galatBerkas && (
            <p className="text-xs text-destructive" role="alert">
              {galatBerkas}
            </p>
          )}
        </div>
      </div>
    </Can>
  )
}
