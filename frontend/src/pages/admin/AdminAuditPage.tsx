import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { adminAuditApi, adminUserApi } from '@/lib/admin-api'
import { formatInvoice } from '@/features/admin/lib/format'
import { useDebouncedValue } from '@/features/admin/hooks/use-debounce'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import {
  Button,
  Card,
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
import type { AuditEntry } from '@/types/admin'

const TARGET_TYPE_OPTIONS = [
  { value: 'user', label: 'Pengguna' },
  { value: 'account', label: 'Akun broker' },
  { value: 'invoice', label: 'Invoice' },
  { value: 'plan', label: 'Paket' },
  { value: 'coupon', label: 'Kupon' },
  { value: 'credit_code', label: 'Kode kredit' },
  { value: 'setting', label: 'Pengaturan sistem' },
  { value: 'role', label: 'Role & izin' },
  { value: 'pair', label: 'Katalog pair' },
  { value: 'invite', label: 'Undangan' },
  { value: 'bug', label: 'Laporan bug' },
  { value: 'cms', label: 'Konten & halaman' },
  { value: 'legal', label: 'Dokumen legal' },
  { value: 'system', label: 'Mode sistem' },
] as const

/**
 * AdminAuditPage menampilkan jejak audit.
 *
 * Rentang tanggal WAJIB: tanpa batas, halaman ini akan memindai seluruh tabel
 * yang tumbuh paling cepat (plans/24 §4.3). Bawaannya 7 hari terakhir.
 */
export default function AdminAuditPage() {
  const { can } = usePermissions()
  const today = useMemo(() => new Date(), [])
  const defaultFrom = useMemo(
    () => isoDate(new Date(today.getTime() - 6 * 24 * 60 * 60 * 1000)),
    [today],
  )
  const defaultTo = useMemo(() => isoDate(today), [today])

  const [from, setFrom] = useState(defaultFrom)
  const [to, setTo] = useState(defaultTo)
  const [action, setAction] = useState('')
  const [targetType, setTargetType] = useState('')
  const [actorID, setActorID] = useState('')
  const debouncedActorID = useDebouncedValue(actorID, 300)
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [trail, setTrail] = useState<string[]>([])
  const [ukuranHalaman, setUkuranHalaman] = useState(50)

  const staffQuery = useQuery({
    queryKey: ['admin', 'users', 'staff-options'],
    queryFn: () => adminUserApi.list({ role: 'admin', per_page: 100 }),
    enabled: can('user.view'),
    staleTime: 60_000,
  })

  const query = useMemo(
    () => ({
      from,
      to,
      action,
      target_type: targetType,
      actor_id: debouncedActorID,
      cursor,
      per_page: ukuranHalaman,
    }),
    [from, to, action, targetType, debouncedActorID, cursor, ukuranHalaman],
  )

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin', 'audit', query],
    queryFn: () => adminAuditApi.list(query),
  })

  const catalog = useQuery({ queryKey: ['admin', 'audit-catalog'], queryFn: adminAuditApi.catalog })

  const rows: AuditEntry[] = data?.data ?? []
  const meta = data?.meta
  const staffList = staffQuery.data?.data ?? []

  const hasCustomFilter =
    from !== defaultFrom ||
    to !== defaultTo ||
    action !== '' ||
    targetType !== '' ||
    actorID.trim() !== ''

  const resetCursor = () => {
    setCursor(undefined)
    setTrail([])
  }

  const resetFilters = () => {
    setFrom(defaultFrom)
    setTo(defaultTo)
    setAction('')
    setTargetType('')
    setActorID('')
    resetCursor()
  }

  return (
    <>
      <PageHeader
        title="Jejak Audit"
        description="Setiap tindakan admin tercatat. Catatan ini tidak bisa diubah atau dihapus siapa pun."
      />

      <Card className="space-y-3 p-3.5">
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="flex flex-col gap-1">
            <Label htmlFor="from">Dari (WIB)</Label>
            <Input
              id="from"
              type="date"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value)
                resetCursor()
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="to">Sampai (WIB)</Label>
            <Input
              id="to"
              type="date"
              value={to}
              onChange={(event) => {
                setTo(event.target.value)
                resetCursor()
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="action">Aksi</Label>
            <Select
              id="action"
              value={action}
              onChange={(event) => {
                setAction(event.target.value)
                resetCursor()
              }}
            >
              <option value="">Semua aksi</option>
              {(catalog.data ?? []).map((item) => (
                <option key={item.action} value={item.action}>
                  {item.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="target">Jenis sasaran</Label>
            <Select
              id="target"
              value={targetType}
              onChange={(event) => {
                setTargetType(event.target.value)
                resetCursor()
              }}
            >
              <option value="">Semua sasaran</option>
              {TARGET_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="actor">Pelaku (Staf)</Label>
            {staffList.length > 0 ? (
              <Select
                id="actor"
                value={actorID}
                onChange={(event) => {
                  setActorID(event.target.value)
                  resetCursor()
                }}
              >
                <option value="">Semua staf</option>
                {staffList.map((staff) => (
                  <option key={staff.id} value={staff.id}>
                    {staff.name} ({staff.email})
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                id="actor"
                value={actorID}
                placeholder="ID atau email admin"
                onChange={(event) => {
                  setActorID(event.target.value)
                  resetCursor()
                }}
              />
            )}
          </div>
        </div>

        {hasCustomFilter && (
          <div className="flex justify-end">
            <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
              Reset filter
            </Button>
          </div>
        )}
      </Card>

      {isLoading && <Skeleton className="h-40 w-full" />}

      {isError && (
        <EmptyState
          title="Jejak audit gagal dimuat"
          description={
            error instanceof Error ? error.message : 'Persempit rentang tanggal lalu coba lagi.'
          }
        />
      )}

      {!isLoading && !isError && rows.length === 0 && (
        <EmptyState
          title="Tidak ada aktivitas"
          description="Tidak ada tindakan pada rentang dan filter ini."
        />
      )}

      {rows.length > 0 && (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Waktu (WIB)</TableHead>
                <TableHead>Aksi</TableHead>
                <TableHead>Pelaku</TableHead>
                <TableHead className="hidden md:table-cell">Sasaran</TableHead>
                <TableHead>Alasan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {formatInvoice(row.created_at.wib)}
                  </TableCell>
                  <TableCell className="text-xs font-medium">{row.action}</TableCell>
                  <TableCell className="text-xs">
                    {row.actor_email || row.actor_id || 'sistem'}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                    {row.target_type ? `${row.target_type}:${row.target_id.slice(0, 8)}` : '—'}
                  </TableCell>
                  <TableCell className="max-w-[22rem] truncate text-xs text-muted-foreground">
                    {row.reason || '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="border-t border-border px-3 py-2">
            <Pagination
              page={trail.length + 1}
              totalPages={meta?.next_cursor ? trail.length + 2 : trail.length + 1}
              shown={rows.length}
              total={meta?.total ?? rows.length}
              unit={meta?.approx_total ? 'perkiraan baris' : 'baris'}
              pageSize={ukuranHalaman}
              onPageChange={(berikut) => {
                if (berikut > trail.length + 1) {
                  if (!meta?.next_cursor) return
                  setTrail([...trail, meta.next_cursor])
                  setCursor(meta.next_cursor)
                  return
                }
                const next = trail.slice(0, Math.max(0, berikut - 1))
                setTrail(next)
                setCursor(next[next.length - 1])
              }}
              onPageSizeChange={(ukuran) => {
                setUkuranHalaman(ukuran)
                resetCursor()
              }}
            />
          </div>
        </Card>
      )}
    </>
  )
}

/** isoDate mengubah tanggal menjadi YYYY-MM-DD untuk input tanggal. */
function isoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
