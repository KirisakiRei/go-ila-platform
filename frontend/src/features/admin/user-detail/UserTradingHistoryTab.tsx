import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Download, ExternalLink, Lock } from 'lucide-react'
import { adminUserApi } from '@/lib/admin-api'
import { formatInvoice } from '@/features/admin/lib/format'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import type { AdminAccountItem } from '@/types/admin'
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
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
  usePaginasiLokal,
} from '@/components/ui'

type SubView = 'positions' | 'signals' | 'executions'

export function UserTradingHistoryTab({
  userID,
  accounts,
}: {
  userID: string
  accounts: AdminAccountItem[]
}) {
  const { can } = usePermissions()
  const [unlocked, setUnlocked] = useState(false)
  const [view, setView] = useState<SubView>('positions')
  const [accountFilter, setAccountFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [modeFilter, setModeFilter] = useState<'all' | 'live' | 'dry'>('all')

  const accountLabelMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const acc of accounts) {
      map.set(acc.id, acc.label || acc.external_account_id || acc.broker_type)
    }
    return map
  }, [accounts])

  const positions = useQuery({
    queryKey: ['admin', 'user', userID, 'positions'],
    queryFn: () => adminUserApi.positions(userID),
    enabled: unlocked && can('trade.view'),
  })

  const events = useQuery({
    queryKey: ['admin', 'user', userID, 'trading-events'],
    queryFn: () => adminUserApi.tradingEvents(userID),
    enabled: unlocked && can('trade.view') && (view === 'signals' || view === 'executions'),
  })

  const filteredPositions = useMemo(() => {
    return (positions.data ?? []).filter((row) => {
      if (accountFilter && row.broker_account_id !== accountFilter) return false
      if (statusFilter && row.status.toLowerCase() !== statusFilter) return false
      if (modeFilter === 'live' && row.is_dry_run) return false
      if (modeFilter === 'dry' && !row.is_dry_run) return false
      return true
    })
  }, [positions.data, accountFilter, statusFilter, modeFilter])

  const filteredSignals = useMemo(() => {
    return (events.data?.signals ?? []).filter((row) => {
      if (accountFilter && row.broker_account_id !== accountFilter) return false
      return true
    })
  }, [events.data?.signals, accountFilter])

  const filteredExecutions = useMemo(() => {
    return (events.data?.executions ?? []).filter((row) => {
      if (accountFilter && row.broker_account_id !== accountFilter) return false
      return true
    })
  }, [events.data?.executions, accountFilter])

  const posPager = usePaginasiLokal(filteredPositions)
  const sigPager = usePaginasiLokal(filteredSignals)
  const execPager = usePaginasiLokal(filteredExecutions)

  if (!can('trade.view')) {
    return (
      <EmptyState
        title="Akses terbatas"
        description="Role Anda tidak punya izin melihat riwayat trading."
      />
    )
  }

  if (!unlocked) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/40 text-muted-foreground">
              <Lock className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-foreground">Data trading sensitif</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Membuka posisi, sinyal dilewati, atau log eksekusi dicatat di jejak audit.
              </p>
            </div>
          </div>
          <Button size="sm" onClick={() => setUnlocked(true)}>
            Buka data trading
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant={view === 'positions' ? 'default' : 'outline'}
            onClick={() => setView('positions')}
          >
            Posisi ({filteredPositions.length})
          </Button>
          <Button
            size="sm"
            variant={view === 'signals' ? 'default' : 'outline'}
            onClick={() => setView('signals')}
          >
            Sinyal & tolakan ({filteredSignals.length})
          </Button>
          <Button
            size="sm"
            variant={view === 'executions' ? 'default' : 'outline'}
            onClick={() => setView('executions')}
          >
            Log eksekusi ({filteredExecutions.length})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Filter akun broker"
            value={accountFilter}
            onChange={(event) => setAccountFilter(event.target.value)}
            className="h-8 w-40 text-xs"
          >
            <option value="">Semua akun</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.label || acc.external_account_id || acc.broker_type}
              </option>
            ))}
          </Select>

          {view === 'positions' && (
            <>
              <Select
                aria-label="Filter status posisi"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                className="h-8 w-32 text-xs"
              >
                <option value="">Semua status</option>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
              </Select>
              <Select
                aria-label="Filter mode posisi"
                value={modeFilter}
                onChange={(event) => setModeFilter(event.target.value as 'all' | 'live' | 'dry')}
                className="h-8 w-32 text-xs"
              >
                <option value="all">Live & dry-run</option>
                <option value="live">Live saja</option>
                <option value="dry">Dry-run saja</option>
              </Select>
              {can('trade.export') && (
                <Button variant="outline" size="sm" asChild>
                  <a href={adminUserApi.positionsExportUrl(userID)} download>
                    <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Ekspor CSV
                  </a>
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {view === 'positions' && (
        positions.isLoading ? (
          <Skeleton className="h-44 w-full" />
        ) : filteredPositions.length === 0 ? (
          <EmptyState title="Belum ada posisi" description="Tidak ada posisi yang sesuai filter." />
        ) : (
          <Card className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Simbol</TableHead>
                  <TableHead>Akun</TableHead>
                  <TableHead>Arah</TableHead>
                  <TableHead>Lot</TableHead>
                  <TableHead>Harga (Entry / Exit)</TableHead>
                  <TableHead>Proteksi</TableHead>
                  <TableHead className="text-right">P/L & R</TableHead>
                  <TableHead>Waktu (WIB)</TableHead>
                  <TableHead className="text-right">Trace</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {posPager.baris.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className="font-medium text-[13px]">{row.symbol}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {row.strategy_version}
                        {row.htf && row.ltf ? ` · ${row.htf}/${row.ltf}` : ''}
                        {row.is_dry_run ? ' · Dry-run' : ''}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {row.broker_account_id
                        ? accountLabelMap.get(row.broker_account_id) ?? row.broker_account_id.slice(0, 8)
                        : '-'}
                    </TableCell>
                    <TableCell className="text-xs uppercase">
                      <Badge variant="default">{row.direction}</Badge>
                    </TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {row.lot_size ? row.lot_size.toFixed(2) : '-'}
                    </TableCell>
                    <TableCell className="text-xs tabular-nums text-muted-foreground">
                      <div>In: {row.open_price}</div>
                      {row.exit_price > 0 && <div>Out: {row.exit_price}</div>}
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="flex flex-wrap gap-1">
                        <StatusPill tone={row.status === 'open' ? 'outline' : 'muted'}>
                          {row.status}
                        </StatusPill>
                        {row.breakeven_moved_at && <Badge variant="default">BE</Badge>}
                        {row.partial_closed_at && <Badge variant="default">Partial</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      <div className="font-medium">
                        {row.profit_loss >= 0 ? '+' : ''}
                        {row.profit_loss.toFixed(2)} {row.currency || ''}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {row.outcome_r >= 0 ? '+' : ''}
                        {row.outcome_r.toFixed(2)}R
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <div>{formatInvoice(row.opened_at.wib)}</div>
                      {row.closed_at && (
                        <div className="text-[11px]">Tutup {formatInvoice(row.closed_at.wib)}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.source_signal_id && can('signal.trace') ? (
                        <Button variant="ghost" size="sm" asChild>
                          <Link to={`/admin/sinyal/${encodeURIComponent(row.source_signal_id)}`}>
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">Trace sinyal</span>
                          </Link>
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">-</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t border-border px-3 py-2">
              <Pagination
                page={posPager.page}
                totalPages={posPager.totalPages}
                shown={posPager.baris.length}
                total={posPager.total}
                unit="posisi"
                pageSize={posPager.pageSize}
                onPageChange={posPager.setPage}
                onPageSizeChange={posPager.setPageSize}
              />
            </div>
          </Card>
        )
      )}

      {view === 'signals' && (
        events.isLoading ? (
          <Skeleton className="h-44 w-full" />
        ) : filteredSignals.length === 0 ? (
          <EmptyState title="Belum ada riwayat sinyal" description="Belum ada catatan sinyal untuk pengguna ini." />
        ) : (
          <Card className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Simbol</TableHead>
                  <TableHead>Akun</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Alasan penolakan</TableHead>
                  <TableHead>Evaluasi</TableHead>
                  <TableHead>Waktu (WIB)</TableHead>
                  <TableHead className="text-right">Trace</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sigPager.baris.map((sig) => (
                  <TableRow key={`${sig.signal_id}-${sig.broker_account_id}`}>
                    <TableCell>
                      <div className="font-medium text-[13px]">{sig.symbol || '-'}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {sig.direction}
                        {sig.htf && sig.ltf ? ` · ${sig.htf}/${sig.ltf}` : ''}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {sig.broker_account_id
                        ? accountLabelMap.get(sig.broker_account_id) ?? sig.broker_account_id.slice(0, 8)
                        : '-'}
                    </TableCell>
                    <TableCell>
                      <Badge variant="default">{sig.status}</Badge>
                    </TableCell>
                    <TableCell className="max-w-xs text-xs text-muted-foreground">
                      {sig.reject_reason || '-'}
                    </TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {sig.eval_status ? `${sig.eval_status}${sig.eval_r_lower ? ` (${sig.eval_r_lower.toFixed(1)}R)` : ''}` : '-'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatInvoice(sig.created_at.wib)}
                    </TableCell>
                    <TableCell className="text-right">
                      {can('signal.trace') ? (
                        <Button variant="ghost" size="sm" asChild>
                          <Link to={`/admin/sinyal/${encodeURIComponent(sig.signal_id)}`}>
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">Trace sinyal</span>
                          </Link>
                        </Button>
                      ) : (
                        '-'
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t border-border px-3 py-2">
              <Pagination
                page={sigPager.page}
                totalPages={sigPager.totalPages}
                shown={sigPager.baris.length}
                total={sigPager.total}
                unit="sinyal"
                pageSize={sigPager.pageSize}
                onPageChange={sigPager.setPage}
                onPageSizeChange={sigPager.setPageSize}
              />
            </div>
          </Card>
        )
      )}

      {view === 'executions' && (
        events.isLoading ? (
          <Skeleton className="h-44 w-full" />
        ) : filteredExecutions.length === 0 ? (
          <EmptyState title="Belum ada log eksekusi" description="Belum ada percobaan eksekusi order tercatat." />
        ) : (
          <Card className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Waktu (WIB)</TableHead>
                  <TableHead>Akun</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Keterangan gagal</TableHead>
                  <TableHead className="text-right">Trace</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {execPager.baris.map((ex) => (
                  <TableRow key={ex.id}>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatInvoice(ex.created_at.wib)}
                    </TableCell>
                    <TableCell className="text-xs">
                      {accountLabelMap.get(ex.broker_account_id) ?? ex.broker_account_id.slice(0, 8)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={ex.status === 'failed' ? 'solid' : 'default'}>{ex.status}</Badge>
                    </TableCell>
                    <TableCell className="max-w-sm text-xs text-muted-foreground">
                      {ex.failure_reason || '-'}
                    </TableCell>
                    <TableCell className="text-right">
                      {ex.signal_id && can('signal.trace') ? (
                        <Button variant="ghost" size="sm" asChild>
                          <Link to={`/admin/sinyal/${encodeURIComponent(ex.signal_id)}`}>
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">Trace sinyal</span>
                          </Link>
                        </Button>
                      ) : (
                        '-'
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t border-border px-3 py-2">
              <Pagination
                page={execPager.page}
                totalPages={execPager.totalPages}
                shown={execPager.baris.length}
                total={execPager.total}
                unit="eksekusi"
                pageSize={execPager.pageSize}
                onPageChange={execPager.setPage}
                onPageSizeChange={execPager.setPageSize}
              />
            </div>
          </Card>
        )
      )}
    </div>
  )
}
