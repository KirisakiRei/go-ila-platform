import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Laptop, RefreshCw, Smartphone, Terminal } from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Pagination,
  Select,
  Skeleton,
  StatusDot,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import { useDebouncedValue } from '@/features/admin/hooks/use-debounce'
import { adminSystemApi } from '@/lib/system-api'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { ClientVersionType } from '@/types/system'

const CLIENT_META: Record<ClientVersionType, { label: string; short: string; icon: typeof Laptop }> = {
  desktop: { label: 'Desktop Windows', short: 'Desktop', icon: Laptop },
  mt5_ea: { label: 'MT5 EA', short: 'MT5 EA', icon: Terminal },
  mt4_ea: { label: 'MT4 EA', short: 'MT4 EA', icon: Terminal },
  android: { label: 'Mobile Android', short: 'Android', icon: Smartphone },
}

/**
 * AdminClientVersionsPanel merangkum versi Desktop Windows, MT5 EA, dan Mobile
 * Android yang dipakai seluruh pengguna agar admin dapat memantau siapa saja
 * yang belum memperbarui aplikasi secara massal.
 */
export function AdminClientVersionsPanel() {
  const [clientType, setClientType] = useState<string>('')
  const [status, setStatus] = useState<string>('')
  const [onlineOnly, setOnlineOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(20)

  const debouncedSearch = useDebouncedValue(search, 250)

  const query = useQuery({
    queryKey: ['admin', 'system', 'client-versions', { page, perPage, clientType, status, onlineOnly, q: debouncedSearch }],
    queryFn: () =>
      adminSystemApi.clientVersions({
        page,
        per_page: perPage,
        client_type: clientType,
        status,
        online_only: onlineOnly,
        q: debouncedSearch,
      }),
    refetchInterval: 30_000,
  })

  const report = query.data?.data
  const meta = query.data?.meta
  const items = report?.items ?? []

  const totalItems = meta?.total_items ?? meta?.total ?? items.length
  const totalPages = meta?.total_pages ?? 1
  const currentPage = meta?.current_page ?? meta?.page ?? page

  const toggleTypeCard = (next: ClientVersionType) => {
    setPage(1)
    setClientType((cur) => (cur === next ? '' : next))
  }

  const hasFilter = Boolean(clientType || status || onlineOnly || search.trim())
  const resetFilters = () => {
    setClientType('')
    setStatus('')
    setOnlineOnly(false)
    setSearch('')
    setPage(1)
  }

  return (
    <div className="space-y-4">
      {query.isError && <Alert variant="destructive">Gagal memuat ringkasan versi klien.</Alert>}

      {query.isLoading && !report && (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-28 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      )}

      {report && (
        <>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {report.summary.map((s) => {
              const info = CLIENT_META[s.client_type]
              const Icon = info.icon
              const selected = clientType === s.client_type
              return (
                <button
                  key={s.client_type}
                  type="button"
                  onClick={() => toggleTypeCard(s.client_type)}
                  className={cn(
                    'rounded-xl border bg-card p-4 text-left transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected ? 'border-foreground ring-1 ring-foreground/20' : 'border-border',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <span className="text-sm font-semibold text-foreground">{info.label}</span>
                    </div>
                    <Badge variant="outline">
                      {s.latest_version ? `Rilis v${s.latest_version}` : 'Manifest kosong'}
                    </Badge>
                  </div>

                  <div className="mt-3 flex items-baseline justify-between gap-2">
                    <div>
                      <p className="text-2xl font-semibold tabular-nums text-foreground">{s.total}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {s.online} online · {s.up_to_date} terbaru
                      </p>
                    </div>
                    {s.outdated > 0 ? (
                      <Badge variant="solid">{s.outdated} perlu update</Badge>
                    ) : (
                      <Badge variant="muted">Semua terbaru</Badge>
                    )}
                  </div>
                </button>
              )
            })}
          </div>

          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-sm">Daftar Versi Klien Pengguna</CardTitle>
                  <CardDescription className="text-xs">
                    Diurutkan dari yang perlu update terlebih dahulu. Versi Mobile Android tercatat
                    otomatis saat pengguna membuka aplikasi.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">
                    {report.total_outdated} perlu update / {report.total_clients} total
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void query.refetch()}
                    disabled={query.isFetching}
                  >
                    <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', query.isFetching && 'animate-spin')} />
                    Muat ulang
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setPage(1)
                  }}
                  placeholder="Cari email, nama, akun, server, atau versi…"
                  className="w-full sm:w-64"
                  aria-label="Cari klien pengguna"
                />
                <Select
                  value={clientType}
                  onChange={(e) => {
                    setClientType(e.target.value)
                    setPage(1)
                  }}
                  className="w-auto min-w-[150px]"
                  aria-label="Filter tipe klien"
                >
                  <option value="">Semua tipe</option>
                  <option value="desktop">Desktop Windows</option>
                  <option value="mt5_ea">MT5 EA</option>
                  <option value="mt4_ea">MT4 EA</option>
                  <option value="android">Mobile Android</option>
                </Select>
                <Select
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value)
                    setPage(1)
                  }}
                  className="w-auto min-w-[145px]"
                  aria-label="Filter status versi"
                >
                  <option value="">Semua status</option>
                  <option value="outdated">Perlu update</option>
                  <option value="up_to_date">Versi terbaru</option>
                </Select>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={onlineOnly}
                    onChange={(e) => {
                      setOnlineOnly(e.target.checked)
                      setPage(1)
                    }}
                    className="h-3.5 w-3.5 rounded border-border"
                  />
                  Online saja
                </label>
                {hasFilter && (
                  <Button type="button" size="sm" variant="ghost" onClick={resetFilters}>
                    Reset filter
                  </Button>
                )}
              </div>

              {items.length === 0 ? (
                <EmptyState
                  title="Tidak ada klien yang cocok"
                  description={
                    hasFilter
                      ? 'Coba ubah atau reset filter untuk melihat klien lainnya.'
                      : 'Belum ada perangkat Desktop, MT5 EA, atau Android yang melapor.'
                  }
                />
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Pengguna</TableHead>
                        <TableHead>Klien &amp; Akun / Perangkat</TableHead>
                        <TableHead>Versi</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Terakhir Aktif</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {items.map((item, idx) => {
                        const info = CLIENT_META[item.client_type]
                        const Icon = info.icon
                        const rowKey = `${item.source}-${item.user_id}-${item.account_id ?? item.device_name ?? idx}`
                        return (
                          <TableRow key={rowKey}>
                            <TableCell className="align-top">
                              <Link
                                to={`/admin/users/${item.user_id}`}
                                className="font-medium text-foreground hover:underline"
                              >
                                {item.user_name || item.user_email}
                              </Link>
                              <p className="text-[11px] text-muted-foreground">{item.user_email}</p>
                            </TableCell>
                            <TableCell className="align-top">
                              <div className="flex items-center gap-1.5 font-medium text-foreground">
                                <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                <span>{info.label}</span>
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                {item.account_label
                                  ? `${item.account_label}${item.broker_server ? ` · ${item.broker_server}` : ''}`
                                  : item.device_name || '-'}
                              </p>
                            </TableCell>
                            <TableCell className="align-top font-mono text-xs">
                              <div className="font-medium text-foreground">
                                {item.current_version ? `v${item.current_version}` : 'Belum terlapor'}
                              </div>
                              {item.latest_version && (
                                <p className="font-sans text-[11px] text-muted-foreground">
                                  Terbaru v{item.latest_version}
                                </p>
                              )}
                            </TableCell>
                            <TableCell className="align-top">
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge variant={item.outdated ? 'solid' : 'muted'}>
                                  {item.outdated ? 'Perlu update' : 'Terbaru'}
                                </Badge>
                                {item.managed_vps && <Badge variant="outline">Managed VPS</Badge>}
                              </div>
                            </TableCell>
                            <TableCell className="align-top text-xs">
                              <div className="flex items-center gap-1.5">
                                <StatusDot
                                  state={item.online ? 'online' : 'offline'}
                                  label={item.online ? 'Online' : 'Offline'}
                                />
                                <span className="text-foreground">{item.online ? 'Online' : 'Offline'}</span>
                              </div>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                {item.last_seen_at ? formatDateTime(item.last_seen_at) : '-'}
                              </p>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}

              <Pagination
                page={currentPage}
                totalPages={totalPages}
                shown={items.length}
                total={totalItems}
                unit="klien"
                pageSize={perPage}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPerPage(size)
                  setPage(1)
                }}
                disabled={query.isFetching}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
