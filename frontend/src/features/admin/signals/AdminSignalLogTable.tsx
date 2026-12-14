import { Link } from 'react-router-dom'
import { ArrowDownRight, ArrowRight, ArrowUpRight, Minus } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Pagination,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import { Can } from '@/features/admin/components/Can'
import { formatInvoice } from '@/features/admin/lib/format'
import { formatFeedLabel } from '@/features/signals/lib/feed-label'
import { cn } from '@/lib/utils'
import type { AdminSignalItem } from '@/types/admin'
import type { PaginationMeta } from '@/types/api'
import {
  formatCycleMeta,
  formatDirection,
  formatRR,
  formatSignalPrice,
  formatSignalStatus,
  formatStrategyLabel,
  hasActionableLevels,
} from './formatters'

type AdminSignalLogTableProps = {
  rows: AdminSignalItem[]
  meta?: PaginationMeta
  page: number
  perPage: number
  isFetching?: boolean
  onPageChange: (nextPage: number) => void
  onPageSizeChange: (nextSize: number) => void
  onResetFilters: () => void
}

export function AdminSignalLogTable({
  rows,
  meta,
  page,
  perPage,
  isFetching,
  onPageChange,
  onPageSizeChange,
  onResetFilters,
}: AdminSignalLogTableProps) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title="Tidak ada sinyal pada rentang ini"
        description="Ubah rentang tanggal atau hapus filter untuk melihat data sinyal lain."
        action={
          <Button size="sm" variant="outline" onClick={onResetFilters}>
            Atur ulang filter
          </Button>
        }
      />
    )
  }

  return (
    <div className="space-y-3">
      <Table className="[&_th]:px-2.5 [&_td]:px-2.5">
        <TableHeader>
          <TableRow>
            <TableHead>Simbol</TableHead>
            <TableHead>Cycle &amp; Metode</TableHead>
            <TableHead>Arah</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Level Harga</TableHead>
            <TableHead className="text-right">Distribusi</TableHead>
            <TableHead className="text-right">Waktu (WIB)</TableHead>
            <TableHead className="text-right">Aksi</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const dir = formatDirection(row.direction)
            const status = formatSignalStatus(row.status)
            const cycle = formatCycleMeta(row.strategy_version, row.htf, row.ltf)
            const actionable = hasActionableLevels(row)
            const DirIcon =
              dir.kind === 'bullish'
                ? ArrowUpRight
                : dir.kind === 'bearish'
                  ? ArrowDownRight
                  : Minus

            return (
              <TableRow key={row.signal_id}>
                <TableCell className="whitespace-nowrap">
                  <div className="flex flex-col">
                    <Link
                      to={`/admin/sinyal/pair/${encodeURIComponent(row.symbol)}${
                        row.feed_source ? `?feed=${encodeURIComponent(row.feed_source)}` : ''
                      }`}
                      className="font-semibold text-foreground hover:underline"
                    >
                      {row.symbol}
                    </Link>
                    {row.feed_source && (
                      <span className="text-[11px] text-muted-foreground">
                        {formatFeedLabel(row.feed_source)}
                      </span>
                    )}
                  </div>
                </TableCell>

                <TableCell className="whitespace-nowrap">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px]">
                      {formatStrategyLabel(row.strategy_version)}
                    </Badge>
                    <span className="text-xs font-medium text-foreground">{cycle.shortName}</span>
                  </div>
                  {cycle.pairText !== '-' && cycle.pairText !== cycle.shortName && (
                    <span className="block font-mono text-[10.5px] text-muted-foreground">
                      {cycle.pairText}
                    </span>
                  )}
                </TableCell>

                <TableCell className="whitespace-nowrap">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold',
                      dir.kind === 'bullish' &&
                        'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                      dir.kind === 'bearish' && 'bg-rose-500/10 text-rose-700 dark:text-rose-400',
                      dir.kind === 'neutral' && 'bg-secondary text-muted-foreground',
                    )}
                  >
                    <DirIcon className="h-3 w-3" aria-hidden="true" />
                    {dir.label}
                  </span>
                </TableCell>

                <TableCell className="whitespace-nowrap">
                  <span title={status.description}>
                    <StatusPill tone={status.tone}>{status.label}</StatusPill>
                  </span>
                </TableCell>

                <TableCell className="whitespace-nowrap text-xs">
                  {actionable ? (
                    <div className="space-y-0.5 tabular-nums">
                      <div className="font-medium text-foreground">
                        Entry {formatSignalPrice(row.symbol, row.entry_price)}
                        {row.risk_reward > 0 && (
                          <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                            ({formatRR(row.risk_reward)})
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        SL {formatSignalPrice(row.symbol, row.stop_loss)} · TP{' '}
                        {formatSignalPrice(row.symbol, row.take_profit)}
                      </div>
                    </div>
                  ) : (
                    <span className="text-muted-foreground">Menunggu konfirmasi</span>
                  )}
                </TableCell>

                <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                  <span className="font-medium text-foreground">{row.recipients}</span>
                  <span className="text-muted-foreground"> user · </span>
                  <span className="font-medium text-foreground">{row.executed}</span>
                  <span className="text-muted-foreground"> order</span>
                </TableCell>

                <TableCell className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                  {row.published_at?.wib ? formatInvoice(row.published_at.wib) : '-'}
                </TableCell>

                <TableCell className="whitespace-nowrap text-right">
                  <Can permission="signal.trace">
                    <Button asChild size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-xs">
                      <Link to={`/admin/sinyal/${row.signal_id}`}>
                        Trace
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </Button>
                  </Can>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>

      <Card className="px-3 py-2">
        <Pagination
          page={meta?.current_page ?? meta?.page ?? page}
          totalPages={Math.max(1, meta?.total_pages ?? 1)}
          shown={rows.length}
          total={meta?.total_items ?? meta?.total ?? rows.length}
          unit="sinyal"
          pageSize={perPage}
          disabled={isFetching}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      </Card>
    </div>
  )
}
