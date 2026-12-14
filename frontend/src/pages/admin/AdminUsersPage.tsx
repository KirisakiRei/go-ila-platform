import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SlidersHorizontal } from 'lucide-react'
import { useDebouncedValue } from '@/features/admin/hooks/use-debounce'
import { formatInvoice } from '@/features/admin/lib/format'
import { adminUserApi } from '@/lib/admin-api'
import { Can } from '@/features/admin/components/Can'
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
import { ALL_TIERS, tierLabel } from '@/lib/tier'
import type { AdminCreateUserPayload, AdminUserListItem } from '@/types/admin'
import type { Tier } from '@/types/api'

const STATUS_LABEL: Record<string, string> = {
  active: 'Aktif',
  suspended: 'Ditangguhkan',
  banned: 'Diblokir',
  deleted: 'Dihapus',
}

/**
 * AdminUsersPage menampilkan pelanggan dengan pencarian dan filter.
 * Saldo dan kredensial tidak pernah muncul di daftar (plans/07 §2).
 */
export default function AdminUsersPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '')
  const status = searchParams.get('status') ?? ''
  const tier = searchParams.get('tier') ?? ''
  const accounts = searchParams.get('accounts') ?? ''
  const trial = searchParams.get('trial') ?? ''
  const role = searchParams.get('role') ?? ''
  const from = searchParams.get('from') ?? ''
  const to = searchParams.get('to') ?? ''
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1)
  const ukuranHalaman = Math.max(10, Number(searchParams.get('per_page') ?? '20') || 20)

  const advancedCount = [accounts, trial, role, from, to].filter(Boolean).length
  const [showAdvanced, setShowAdvanced] = useState(() => advancedCount > 0)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [notice, setNotice] = useState<AdminNotice | null>(null)

  const updateParam = (patch: Record<string, string | null>, resetPage = true) => {
    const next = new URLSearchParams(searchParams)
    for (const [k, v] of Object.entries(patch)) {
      if (!v) next.delete(k)
      else next.set(k, v)
    }
    if (resetPage) next.delete('page')
    setSearchParams(next, { replace: true })
  }

  const hasAnyFilter =
    Boolean(search.trim()) || Boolean(status) || Boolean(tier) || advancedCount > 0

  const resetAllFilters = () => {
    setSearch('')
    setSearchParams(new URLSearchParams(), { replace: true })
  }

  const queryClient = useQueryClient()
  const debounced = useDebouncedValue(search, 300)

  const query = useMemo(
    () => ({
      page,
      per_page: ukuranHalaman,
      q: debounced,
      status,
      tier,
      accounts,
      trial,
      role,
      from,
      to,
    }),
    [page, ukuranHalaman, debounced, status, tier, accounts, trial, role, from, to],
  )

  const exportUrl = useMemo(() => {
    // Ekspor mengikuti filter yang sedang aktif, bukan seluruh basis pengguna.
    const params = new URLSearchParams({ q: debounced, status, tier, accounts, trial, role, from, to })
    for (const [key, value] of [...params]) {
      if (!value) params.delete(key)
    }
    const qs = params.toString()
    return `/api/v1/admin/users-export${qs ? `?${qs}` : ''}`
  }, [debounced, status, tier, accounts, trial, role, from, to])

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin', 'users', query],
    queryFn: () => adminUserApi.list(query),
  })

  const createUser = useMutation({
    mutationFn: (payload: AdminCreateUserPayload) => adminUserApi.create(payload),
    onSuccess: () => {
      setNotice({ kind: 'success', text: 'Pengguna pelanggan berhasil dibuat.' })
      setShowCreateModal(false)
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
    },
    onError: (err) => {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal membuat pengguna.',
      })
    },
  })

  const rows: AdminUserListItem[] = data?.data ?? []
  const meta = data?.meta

  return (
    <>
      <PageHeader
        title="Pengguna"
        description="Daftar pelanggan beserta tier dan status. Membuka detail tercatat di jejak audit."
        actions={
          <div className="flex flex-wrap gap-2">
            <Can permission="user.edit">
              <Button size="sm" onClick={() => setShowCreateModal(true)}>
                + Tambah Pengguna
              </Button>
            </Can>
            <Can permission="user.export">
              <Button variant="outline" size="sm" onClick={() => window.open(exportUrl)}>
                Ekspor CSV
              </Button>
            </Can>
          </div>
        }
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      <Card className="space-y-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Cari nama, email, atau ID"
            value={search}
            aria-label="Cari pengguna"
            onChange={(event) => {
              const val = event.target.value
              setSearch(val)
              updateParam({ q: val.trim() || null })
            }}
            className="min-w-[200px] flex-1"
          />
          <Select
            aria-label="Filter status"
            value={status}
            onChange={(event) => updateParam({ status: event.target.value || null })}
            className="w-full sm:w-40"
          >
            <option value="">Semua status</option>
            <option value="active">Aktif</option>
            <option value="suspended">Ditangguhkan</option>
            <option value="banned">Diblokir</option>
            <option value="deleted">Dihapus</option>
          </Select>
          <Select
            aria-label="Filter tier"
            value={tier}
            onChange={(event) => updateParam({ tier: event.target.value || null })}
            className="w-full sm:w-40"
          >
            <option value="">Semua tier</option>
            {ALL_TIERS.map((t) => (
              <option key={t} value={t}>
                {tierLabel(t)}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
            className="gap-1.5"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Filter lanjutan
            {advancedCount > 0 && (
              <Badge variant="solid" className="px-1.5 py-0 tabular-nums">
                {advancedCount}
              </Badge>
            )}
          </Button>
          {hasAnyFilter && (
            <Button type="button" variant="ghost" size="sm" onClick={resetAllFilters}>
              Reset
            </Button>
          )}
        </div>

        {showAdvanced && (
          <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-accounts">Akun broker</Label>
              <Select
                id="filter-accounts"
                value={accounts}
                onChange={(event) => updateParam({ accounts: event.target.value || null })}
              >
                <option value="">Semua akun broker</option>
                <option value="yes">Punya akun broker</option>
                <option value="no">Belum punya akun</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-trial">Riwayat uji coba</Label>
              <Select
                id="filter-trial"
                value={trial}
                onChange={(event) => updateParam({ trial: event.target.value || null })}
              >
                <option value="">Semua pengguna</option>
                <option value="yes">Pernah memakai trial</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-role">Peran</Label>
              <Select
                id="filter-role"
                value={role}
                onChange={(event) => updateParam({ role: event.target.value || null })}
              >
                <option value="">Semua peran</option>
                <option value="admin">Admin</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-from">Terdaftar mulai</Label>
              <Input
                id="filter-from"
                type="date"
                value={from}
                onChange={(event) => updateParam({ from: event.target.value || null })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-to">Terdaftar sampai</Label>
              <Input
                id="filter-to"
                type="date"
                value={to}
                onChange={(event) => updateParam({ to: event.target.value || null })}
              />
            </div>
          </div>
        )}
      </Card>

      {isLoading && (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      )}

      {isError && (
        <EmptyState
          title="Daftar pengguna gagal dimuat"
          description={error instanceof Error ? error.message : 'Silakan coba lagi.'}
        />
      )}

      {!isLoading && !isError && rows.length === 0 && (
        <EmptyState
          title="Tidak ada pengguna cocok"
          description="Ubah kata kunci atau filter untuk melihat hasil lain."
        />
      )}

      {rows.length > 0 && (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pengguna</TableHead>
                <TableHead>Tier</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Akun</TableHead>
                <TableHead className="hidden md:table-cell">Terdaftar (WIB)</TableHead>
                <TableHead className="hidden lg:table-cell">Login terakhir</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <Link
                      to={`/admin/pengguna/${row.id}`}
                      className="flex flex-col gap-0.5 hover:underline"
                    >
                      <span className="text-[13px] font-medium">{row.name}</span>
                      <span className="text-xs text-muted-foreground">{row.email}</span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.tier === 'free' ? 'outline' : 'default'}>
                      {tierLabel(row.tier)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">
                    {STATUS_LABEL[row.status] ?? row.status}
                  </TableCell>
                  <TableCell className="hidden text-right text-xs tabular-nums sm:table-cell">
                    {row.account_count}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                    {formatInvoice(row.created_at.wib)}
                  </TableCell>
                  <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                    {row.last_login_at ? formatInvoice(row.last_login_at.wib) : '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button asChild variant="outline" size="sm" className="h-8 px-2.5 text-xs">
                      <Link to={`/admin/pengguna/${row.id}`}>Kelola</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="border-t border-border px-3 py-2">
            <Pagination
              page={meta?.page ?? page}
              totalPages={meta?.total_pages ?? 1}
              shown={rows.length}
              total={meta?.total ?? rows.length}
              unit="pengguna"
              pageSize={ukuranHalaman}
              onPageChange={(berikut) => updateParam({ page: String(berikut) }, false)}
              onPageSizeChange={(ukuran) => updateParam({ per_page: String(ukuran) }, true)}
            />
          </div>
        </Card>
      )}

      {showCreateModal && (
        <CreateCustomerModal
          pending={createUser.isPending}
          onClose={() => setShowCreateModal(false)}
          onSubmit={(payload) => createUser.mutate(payload)}
        />
      )}
    </>
  )
}

function CreateCustomerModal({
  pending,
  onClose,
  onSubmit,
}: {
  pending: boolean
  onClose: () => void
  onSubmit: (payload: AdminCreateUserPayload) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [tier, setTier] = useState<Tier>('free')

  const emailSah = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const nameSah = name.trim().length >= 2
  const usernameSah = username.trim() === '' || /^[a-z0-9._-]{3,32}$/.test(username.trim().toLowerCase())
  const passwordSah = password.length >= 8 && password.length <= 72
  const cocok = password === confirmPassword && password.length > 0
  const siap = nameSah && emailSah && usernameSah && passwordSah && cocok

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Tambah pengguna pelanggan"
      description="Akun ini adalah pelanggan (bukan staf/admin). Tidak memerlukan verifikasi email dan langsung aktif."
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            size="sm"
            isLoading={pending}
            disabled={!siap}
            onClick={() =>
              onSubmit({
                name: name.trim(),
                email: email.trim().toLowerCase(),
                username: username.trim().toLowerCase() || undefined,
                password,
                tier,
              })
            }
          >
            Buat pelanggan
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="customer-name">Nama lengkap</Label>
          <Input
            id="customer-name"
            className="mt-1"
            value={name}
            placeholder="mis. Budi Santoso"
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div>
          <Label htmlFor="customer-email">Alamat email</Label>
          <Input
            id="customer-email"
            type="email"
            className="mt-1"
            value={email}
            placeholder="mis. budi@gmail.com"
            onChange={(event) => setEmail(event.target.value)}
          />
          {email.trim() !== '' && !emailSah && (
            <p className="mt-1 text-[11px] text-destructive">Format email belum valid.</p>
          )}
        </div>

        <div>
          <Label htmlFor="customer-username">Username (opsional)</Label>
          <Input
            id="customer-username"
            className="mt-1"
            value={username}
            placeholder="Kosongkan untuk otomatis dari email"
            onChange={(event) => setUsername(event.target.value)}
          />
          {username.trim() !== '' && !usernameSah && (
            <p className="mt-1 text-[11px] text-destructive">3-32 huruf kecil, angka, titik, atau strip.</p>
          )}
        </div>

        <div>
          <Label htmlFor="customer-tier">Tier layanan awal</Label>
          <Select
            id="customer-tier"
            className="mt-1"
            value={tier}
            onChange={(event) => setTier(event.target.value as Tier)}
          >
            {ALL_TIERS.map((t) => (
              <option key={t} value={t}>
                {tierLabel(t)}
                {t === 'pioneer' ? ' (Undangan Khusus)' : ''}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <Label htmlFor="customer-password">Kata sandi</Label>
          <Input
            id="customer-password"
            type="password"
            className="mt-1"
            value={password}
            placeholder="Minimal 8 karakter"
            onChange={(event) => setPassword(event.target.value)}
          />
          {password !== '' && !passwordSah && (
            <p className="mt-1 text-[11px] text-destructive">Minimal 8 karakter.</p>
          )}
        </div>

        <div className="sm:col-span-2">
          <Label htmlFor="customer-confirm-password">Konfirmasi kata sandi</Label>
          <Input
            id="customer-confirm-password"
            type="password"
            className="mt-1"
            value={confirmPassword}
            placeholder="Ketik ulang kata sandi di atas"
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
          {confirmPassword !== '' && !cocok && (
            <p className="mt-1 text-[11px] text-destructive">Kata sandi tidak sama.</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
