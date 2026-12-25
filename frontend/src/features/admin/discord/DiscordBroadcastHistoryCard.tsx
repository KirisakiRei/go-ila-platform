import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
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
import { adminSystemApi } from '@/lib/system-api'
import { formatDateTime } from '@/lib/format'
import type { DiscordBroadcastItem } from '@/types/system'

function evalBadge(item: DiscordBroadcastItem) {
  const status = (item.eval_status || '').toUpperCase()
  if (status === 'TP') {
    const r = item.eval_r_lower > 0 ? item.eval_r_lower : item.risk_reward || 2
    return (
      <Badge
        variant="outline"
        className="border-emerald-500/40 tabular-nums text-emerald-600 dark:text-emerald-400"
      >
        TP +{r.toFixed(1)}R
      </Badge>
    )
  }
  if (status === 'SL') {
    return (
      <Badge
        variant="outline"
        className="border-rose-500/40 tabular-nums text-rose-600 dark:text-rose-400"
      >
        SL -1.0R
      </Badge>
    )
  }
  if (status === 'NO_ENTRY') {
    return <Badge variant="default">No Entry</Badge>
  }
  return <Badge variant="muted">Running</Badge>
}

export function DiscordBroadcastHistoryCard({ availableSymbols }: { availableSymbols: string[] }) {
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(10)
  const [symbol, setSymbol] = useState('')
  const [status, setStatus] = useState('')

  const { data, isLoading, isError, isFetching } = useQuery({
    queryKey: ['admin', 'system', 'discord', 'broadcasts', page, perPage, symbol, status],
    queryFn: () =>
      adminSystemApi.discordBroadcasts({
        page,
        per_page: perPage,
        symbol,
        status,
      }),
    placeholderData: (prev) => prev,
  })

  const rows = data?.data ?? []
  const meta = data?.meta
  const totalItems = meta?.total_items ?? rows.length
  const totalPages = Math.max(1, meta?.total_pages ?? 1)
  const currentPage = meta?.current_page ?? meta?.page ?? page
  const hasFilter = symbol !== '' || status !== ''

  return (
    <Card>
      <CardHeader className="border-b border-border/70 pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-sm">Riwayat Kiriman</CardTitle>
            <CardDescription className="text-xs">
              Sinyal yang terkirim ke Discord beserta hasil evaluasi otomatisnya.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Filter pair riwayat siaran"
              value={symbol}
              onChange={(e) => {
                setSymbol(e.target.value)
                setPage(1)
              }}
              className="h-8 w-36 text-xs"
            >
              <option value="">Semua pair</option>
              {availableSymbols.map((sym) => (
                <option key={sym} value={sym}>
                  {sym}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter hasil evaluasi siaran"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value)
                setPage(1)
              }}
              className="h-8 w-36 text-xs"
            >
              <option value="">Semua hasil</option>
              <option value="RUNNING">Running</option>
              <option value="TP">TP</option>
              <option value="SL">SL</option>
              <option value="NO_ENTRY">No Entry</option>
            </Select>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {isLoading ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
        ) : isError ? (
          <div className="px-6 py-8 text-center text-xs text-destructive">
            Gagal memuat riwayat kiriman Discord. Coba muat ulang halaman.
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-muted-foreground">
            {hasFilter
              ? 'Tidak ada kiriman yang cocok dengan filter pair atau hasil.'
              : 'Belum ada sinyal yang dikirim ke Discord.'}
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Waktu</TableHead>
                  <TableHead>Pair</TableHead>
                  <TableHead>Arah</TableHead>
                  <TableHead>Cycle</TableHead>
                  <TableHead>Hasil</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                      {formatDateTime(item.sent_at)}
                    </TableCell>
                    <TableCell className="font-mono text-xs font-semibold">
                      {item.symbol}
                      {item.feed_source && (
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          {item.feed_source}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={
                          item.direction === 'BUY'
                            ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                            : 'border-rose-500/40 text-rose-600 dark:text-rose-400'
                        }
                      >
                        {item.direction}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {item.strategy_version.toUpperCase()} · {item.htf}/{item.ltf}
                    </TableCell>
                    <TableCell>{evalBadge(item)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="border-t border-border px-3 py-2">
              <Pagination
                page={currentPage}
                totalPages={totalPages}
                shown={rows.length}
                total={totalItems}
                unit="kiriman"
                pageSize={perPage}
                onPageChange={setPage}
                onPageSizeChange={(next) => {
                  setPerPage(next)
                  setPage(1)
                }}
                disabled={isFetching}
              />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
