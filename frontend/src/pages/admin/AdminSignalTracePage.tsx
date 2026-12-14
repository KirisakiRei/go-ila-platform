import { useMemo } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Compass,
  Crosshair,
  ExternalLink,
  Layers,
  Minus,
  Target,
  Zap,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Pagination,
  Skeleton,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TradeStatusGroup,
  usePaginasiLokal,
} from '@/components/ui'
import { AdminTabs } from '@/features/admin/components/AdminTabs'
import { formatInvoice } from '@/features/admin/lib/format'
import { formatFeedLabel } from '@/features/signals/lib/feed-label'
import { adminSignalApi } from '@/lib/admin-api'
import { formatMoney, formatNumber, formatR } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  formatBrokerLabel,
  formatCycleMeta,
  formatDirection,
  formatExecutionStatus,
  formatReasonText,
  formatRR,
  formatSignalPrice,
  formatSignalStatus,
  formatStrategyLabel,
  formatUserDisplay,
  hasActionableLevels,
  parseCleanAnalysisPoints,
} from '@/features/admin/signals/formatters'

type TraceTab = 'analisis' | 'distribusi' | 'status' | 'eksekusi'

function parseTraceTab(raw: string | null): TraceTab {
  if (raw === 'distribusi' || raw === 'status' || raw === 'eksekusi') return raw
  return 'analisis'
}

/**
 * AdminSignalTracePage menampilkan perjalanan satu sinyal: ringkasan analisis,
 * penerima, perubahan status, dan eksekusi/posisi broker. Membuka halaman ini
 * tercatat di jejak audit.
 */
export default function AdminSignalTracePage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const activeTab = parseTraceTab(params.get('tab'))

  const setTab = (next: TraceTab) => {
    const updated = new URLSearchParams(params)
    if (next === 'analisis') updated.delete('tab')
    else updated.set('tab', next)
    setParams(updated, { replace: true })
  }

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin', 'signals', 'trace', id],
    queryFn: () => adminSignalApi.trace(id),
    enabled: Boolean(id),
    // Telusur tercatat di audit, jadi jangan menarik ulang otomatis.
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })

  const recipients = useMemo(() => data?.recipients ?? [], [data])
  const events = useMemo(() => data?.events ?? [], [data])
  const executions = useMemo(() => data?.executions ?? [], [data])
  const positions = useMemo(() => data?.positions ?? [], [data])

  const pagRecipients = usePaginasiLokal(recipients, 10)
  const pagEvents = usePaginasiLokal(events, 10)
  const pagExecutions = usePaginasiLokal(executions, 10)
  const pagPositions = usePaginasiLokal(positions, 10)

  const signal = data?.signal
  const statusMeta = formatSignalStatus(signal?.status)
  const dirMeta = formatDirection(signal?.direction)
  const cycleMeta = formatCycleMeta(signal?.strategy_version, signal?.htf, signal?.ltf)
  const actionable = signal ? hasActionableLevels(signal) : false
  const analysisPoints = useMemo(
    () => parseCleanAnalysisPoints(signal?.summary, signal?.strategy_version),
    [signal?.summary, signal?.strategy_version],
  )
  const cancelReasonText = formatReasonText(signal?.cancel_reason)

  const DirIcon =
    dirMeta.kind === 'bullish'
      ? ArrowUpRight
      : dirMeta.kind === 'bearish'
        ? ArrowDownRight
        : Minus

  const pairHref = signal
    ? `/admin/sinyal/pair/${encodeURIComponent(signal.symbol)}${
        signal.feed_source ? `?feed=${encodeURIComponent(signal.feed_source)}` : ''
      }`
    : '/admin/sinyal'

  return (
    <>
      <PageHeader
        title={signal ? `Trace ${signal.symbol}` : 'Trace Sinyal'}
        description="Riwayat distribusi, perubahan status, dan eksekusi order dari sinyal ini."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {signal && (
              <Button asChild variant="outline" size="sm">
                <Link to={pairHref}>
                  Detail Pair
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/sinyal">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Kembali ke daftar
              </Link>
            </Button>
          </div>
        }
      />

      {isLoading && (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-20 w-full rounded-xl" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-20 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      )}

      {isError && (
        <EmptyState
          title="Perjalanan sinyal gagal dimuat"
          description={error instanceof Error ? error.message : 'Sinyal mungkin tidak ditemukan.'}
        />
      )}

      {data && signal && (
        <div className="space-y-5">
          {/* Header Identitas Sinyal (gaya Card standar admin) */}
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold tracking-tight text-foreground">
                  {signal.symbol}
                </span>
                {signal.feed_source && (
                  <Badge variant="outline" className="text-[10.5px] uppercase">
                    {formatFeedLabel(signal.feed_source)}
                  </Badge>
                )}
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold',
                    dirMeta.kind === 'bullish' &&
                      'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                    dirMeta.kind === 'bearish' &&
                      'bg-rose-500/10 text-rose-700 dark:text-rose-400',
                    dirMeta.kind === 'neutral' && 'bg-secondary text-muted-foreground',
                  )}
                >
                  <DirIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  {dirMeta.label}
                </span>
                <Badge variant="outline" className="text-[11px]">
                  {formatStrategyLabel(signal.strategy_version)}
                </Badge>
                {cycleMeta.pairText !== '-' && (
                  <span className="text-xs text-muted-foreground">
                    {cycleMeta.name} ({cycleMeta.pairText})
                  </span>
                )}
              </div>

              <span title={statusMeta.description}>
                <StatusPill tone={statusMeta.tone}>{statusMeta.label}</StatusPill>
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Diterbitkan: {signal.published_at?.wib ? `${formatInvoice(signal.published_at.wib)} WIB` : '-'}
              </span>
              <span className="tabular-nums">
                Berlaku sampai: {signal.expires_at?.wib ? `${formatInvoice(signal.expires_at.wib)} WIB` : '-'}
              </span>
            </div>
          </Card>

          {/* 1 Baris Ringkasan KPI (4 kartu seragam tanpa border-l-4) */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="p-3.5">
              <span className="text-[11px] font-medium text-muted-foreground">Distribusi</span>
              <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                {signal.recipients} user
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {signal.executed} tereksekusi
              </p>
            </Card>

            <Card className="p-3.5">
              <span className="text-[11px] font-medium text-muted-foreground">Entry</span>
              <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                {actionable ? formatSignalPrice(signal.symbol, signal.entry_price) : 'Menunggu'}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {actionable ? 'Harga rencana entry' : 'Menunggu konfirmasi CISD'}
              </p>
            </Card>

            <Card className="p-3.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                Stop Loss / Take Profit
              </span>
              {actionable ? (
                <div className="mt-1 space-y-0.5 text-xs font-semibold tabular-nums">
                  <p className="text-rose-600 dark:text-rose-400">
                    SL {formatSignalPrice(signal.symbol, signal.stop_loss)}
                  </p>
                  <p className="text-emerald-600 dark:text-emerald-400">
                    TP {formatSignalPrice(signal.symbol, signal.take_profit)}
                  </p>
                </div>
              ) : (
                <p className="mt-1 text-lg font-semibold text-muted-foreground">-</p>
              )}
            </Card>

            <Card className="p-3.5">
              <span className="text-[11px] font-medium text-muted-foreground">Risk : Reward</span>
              <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                {actionable ? formatRR(signal.risk_reward) : '-'}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {positions.length} posisi terbentuk
              </p>
            </Card>
          </div>

          {/* Konten Terstruktur dalam Tab dengan Pagination */}
          <AdminTabs
            ariaLabel="Tab detail trace sinyal"
            activeTab={activeTab}
            onChange={setTab}
            tabs={[
              { id: 'analisis', label: 'Analisis' },
              { id: 'distribusi', label: `Distribusi (${recipients.length})` },
              { id: 'status', label: `Riwayat Status (${events.length})` },
              {
                id: 'eksekusi',
                label: `Eksekusi & Posisi (${positions.length + executions.length})`,
              },
            ]}
          >
            {activeTab === 'analisis' && (
              <Card>
                <CardHeader className="border-b border-border/60 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Compass className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <CardTitle className="text-sm">Ringkasan Struktur Pasar</CardTitle>
                    </div>
                    <Badge variant="outline" className="text-[11px]">
                      {formatStrategyLabel(signal.strategy_version)}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs">
                    Ringkasan struktur pasar dan syarat entry yang terdeteksi.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 pt-4">
                  {analysisPoints.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Belum ada ringkasan analisis tertulis untuk sinyal ini.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {analysisPoints.map((pt) => {
                        const Icon =
                          pt.kind === 'sweep'
                            ? Crosshair
                            : pt.kind === 'trigger'
                              ? Zap
                              : pt.kind === 'target'
                                ? Target
                                : Layers
                        return (
                          <div
                            key={pt.id}
                            className="flex items-start gap-3 rounded-lg border border-border/70 bg-secondary/20 p-3"
                          >
                            <Icon
                              className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-xs font-semibold text-foreground">{pt.title}</p>
                              <p className="text-xs leading-relaxed text-muted-foreground">
                                {pt.detail}
                              </p>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {cancelReasonText && (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                      <strong className="font-semibold">Alasan pembatalan:</strong>{' '}
                      {cancelReasonText}
                    </div>
                  )}

                  <dl className="grid gap-3 border-t border-border/60 pt-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Arah</dt>
                      <dd className="mt-0.5 font-medium text-foreground">{dirMeta.label}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Cycle</dt>
                      <dd className="mt-0.5 font-medium text-foreground">
                        {cycleMeta.pairText !== '-'
                          ? `${cycleMeta.name} (${cycleMeta.pairText})`
                          : '-'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Versi Engine</dt>
                      <dd className="mt-0.5 font-medium text-foreground">
                        {signal.engine_version || '-'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">ID Sinyal</dt>
                      <dd className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {signal.signal_id}
                      </dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>
            )}

            {activeTab === 'distribusi' && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm">Distribusi Pengguna</CardTitle>
                  <CardDescription className="text-xs">
                    Status pengiriman dan keputusan eksekusi pada setiap user penerima sinyal.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {recipients.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Belum ada user yang menerima sinyal ini.
                    </p>
                  ) : (
                    <>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Pengguna</TableHead>
                            <TableHead>Akun Broker</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Keterangan</TableHead>
                            <TableHead className="text-right">Waktu (WIB)</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pagRecipients.baris.map((row, idx) => {
                            const userInfo = formatUserDisplay(
                              row.user_name,
                              row.user_email,
                              row.user_id,
                            )
                            const brokerInfo = formatBrokerLabel(
                              row.broker_account_label,
                              row.broker_type,
                              row.broker_account_id,
                            )
                            const st = formatSignalStatus(row.status)
                            const reason = formatReasonText(row.reject_reason)
                            const waktu = row.decided_at?.wib || row.created_at?.wib

                            return (
                              <TableRow key={`${row.user_id}-${idx}`}>
                                <TableCell>
                                  <Link
                                    to={`/admin/pengguna/${row.user_id}`}
                                    className="flex flex-col hover:underline"
                                  >
                                    <span className="font-medium text-foreground">
                                      {userInfo.primary}
                                    </span>
                                    {userInfo.secondary && (
                                      <span className="text-[11px] text-muted-foreground">
                                        {userInfo.secondary}
                                      </span>
                                    )}
                                  </Link>
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-col">
                                    <span className="text-xs font-medium text-foreground">
                                      {brokerInfo.primary}
                                    </span>
                                    {brokerInfo.secondary && (
                                      <span className="text-[10.5px] text-muted-foreground">
                                        {brokerInfo.secondary}
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="whitespace-nowrap">
                                  <StatusPill tone={st.tone}>{st.label}</StatusPill>
                                </TableCell>
                                <TableCell className="max-w-xs text-xs text-muted-foreground">
                                  {reason
                                    ? reason
                                    : row.position_id
                                      ? 'Order sudah menjadi posisi broker.'
                                      : '-'}
                                </TableCell>
                                <TableCell className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                                  {waktu ? formatInvoice(waktu) : '-'}
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>

                      <Pagination
                        page={pagRecipients.page}
                        totalPages={pagRecipients.totalPages}
                        shown={pagRecipients.baris.length}
                        total={pagRecipients.total}
                        unit="penerima"
                        pageSize={pagRecipients.pageSize}
                        onPageChange={pagRecipients.setPage}
                        onPageSizeChange={pagRecipients.setPageSize}
                      />
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            {activeTab === 'status' && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm">Riwayat Perubahan Status</CardTitle>
                  <CardDescription className="text-xs">
                    Urutan perubahan status sinyal pada setiap user.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {events.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Belum ada perubahan status yang tercatat.
                    </p>
                  ) : (
                    <>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Pengguna</TableHead>
                            <TableHead>Perubahan Status</TableHead>
                            <TableHead>Alasan</TableHead>
                            <TableHead className="text-right">Waktu (WIB)</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pagEvents.baris.map((row, idx) => {
                            const userInfo = formatUserDisplay(
                              row.user_name,
                              row.user_email,
                              row.user_id,
                            )
                            const fromSt = row.from_status
                              ? formatSignalStatus(row.from_status)
                              : null
                            const toSt = formatSignalStatus(row.to_status)
                            const reason = formatReasonText(row.reason)

                            return (
                              <TableRow key={`${row.user_id}-${row.created_at?.utc}-${idx}`}>
                                <TableCell>
                                  <Link
                                    to={`/admin/pengguna/${row.user_id}`}
                                    className="flex flex-col hover:underline"
                                  >
                                    <span className="font-medium text-foreground">
                                      {userInfo.primary}
                                    </span>
                                    {userInfo.secondary && (
                                      <span className="text-[11px] text-muted-foreground">
                                        {userInfo.secondary}
                                      </span>
                                    )}
                                  </Link>
                                </TableCell>
                                <TableCell className="whitespace-nowrap">
                                  <div className="inline-flex flex-wrap items-center gap-1.5">
                                    {fromSt && (
                                      <>
                                        <StatusPill tone={fromSt.tone}>{fromSt.label}</StatusPill>
                                        <ArrowRight
                                          className="h-3 w-3 text-muted-foreground"
                                          aria-hidden="true"
                                        />
                                      </>
                                    )}
                                    <StatusPill tone={toSt.tone}>{toSt.label}</StatusPill>
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-xs text-xs text-muted-foreground">
                                  {reason ?? 'Transisi normal'}
                                </TableCell>
                                <TableCell className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                                  {row.created_at?.wib ? formatInvoice(row.created_at.wib) : '-'}
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>

                      <Pagination
                        page={pagEvents.page}
                        totalPages={pagEvents.totalPages}
                        shown={pagEvents.baris.length}
                        total={pagEvents.total}
                        unit="perubahan"
                        pageSize={pagEvents.pageSize}
                        onPageChange={pagEvents.setPage}
                        onPageSizeChange={pagEvents.setPageSize}
                      />
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            {activeTab === 'eksekusi' && (
              <div className="space-y-4">
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm">Posisi Broker</CardTitle>
                    <CardDescription className="text-xs">
                      Order dan posisi broker yang terbentuk dari sinyal ini.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {positions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Belum ada posisi broker yang terbentuk.
                      </p>
                    ) : (
                      <>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Pengguna</TableHead>
                              <TableHead>Akun Broker</TableHead>
                              <TableHead className="text-right">Lot &amp; Harga</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead className="text-right">Hasil</TableHead>
                              <TableHead className="text-right">Dibuka (WIB)</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {pagPositions.baris.map((row) => {
                              const userInfo = formatUserDisplay(
                                row.user_name,
                                row.user_email,
                                row.user_id,
                              )
                              const brokerInfo = formatBrokerLabel(
                                row.broker_account_label,
                                row.broker_type,
                                row.broker_account_id,
                              )
                              return (
                                <TableRow key={row.id}>
                                  <TableCell>
                                    {row.user_id ? (
                                      <Link
                                        to={`/admin/pengguna/${row.user_id}`}
                                        className="flex flex-col hover:underline"
                                      >
                                        <span className="font-medium text-foreground">
                                          {userInfo.primary}
                                        </span>
                                        {userInfo.secondary && (
                                          <span className="text-[11px] text-muted-foreground">
                                            {userInfo.secondary}
                                          </span>
                                        )}
                                      </Link>
                                    ) : (
                                      <span className="text-xs text-muted-foreground">-</span>
                                    )}
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex flex-col">
                                      <span className="text-xs font-medium text-foreground">
                                        {brokerInfo.primary}
                                      </span>
                                      {brokerInfo.secondary && (
                                        <span className="text-[10.5px] text-muted-foreground">
                                          {brokerInfo.secondary}
                                        </span>
                                      )}
                                    </div>
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                                    <span className="font-medium text-foreground">
                                      {row.lot_size != null ? `${formatNumber(row.lot_size, 2)} lot` : '-'}
                                    </span>
                                    <span className="block text-[11px] text-muted-foreground">
                                      @ {formatSignalPrice(row.symbol, row.open_price)}
                                    </span>
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap">
                                    <TradeStatusGroup
                                      status={row.status}
                                      breakeven={Boolean(row.breakeven_moved_at)}
                                      partial={Boolean(row.partial_closed_at)}
                                    />
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap text-right text-xs font-semibold tabular-nums">
                                    <span
                                      className={
                                        row.profit_loss > 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : row.profit_loss < 0
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : 'text-muted-foreground'
                                      }
                                    >
                                      {formatMoney(row.profit_loss, row.currency)} (
                                      {formatR(row.outcome_r)})
                                    </span>
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                                    {row.opened_at?.wib ? formatInvoice(row.opened_at.wib) : '-'}
                                  </TableCell>
                                </TableRow>
                              )
                            })}
                          </TableBody>
                        </Table>

                        <Pagination
                          page={pagPositions.page}
                          totalPages={pagPositions.totalPages}
                          shown={pagPositions.baris.length}
                          total={pagPositions.total}
                          unit="posisi"
                          pageSize={pagPositions.pageSize}
                          onPageChange={pagPositions.setPage}
                          onPageSizeChange={pagPositions.setPageSize}
                        />
                      </>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm">Riwayat Klaim Eksekusi</CardTitle>
                    <CardDescription className="text-xs">
                      Catatan permintaan eksekusi ke akun broker untuk mencegah pengiriman ganda.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {executions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Belum ada klaim eksekusi yang tercatat.
                      </p>
                    ) : (
                      <>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Pengguna</TableHead>
                              <TableHead>Akun Broker</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead className="text-right">Waktu (WIB)</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {pagExecutions.baris.map((row, idx) => {
                              const userInfo = formatUserDisplay(
                                row.user_name,
                                row.user_email,
                                row.user_id,
                              )
                              const brokerInfo = formatBrokerLabel(
                                row.broker_account_label,
                                row.broker_type,
                                row.broker_account_id,
                              )
                              const execSt = formatExecutionStatus(row.status)

                              return (
                                <TableRow key={`${row.user_id}-${row.broker_account_id}-${idx}`}>
                                  <TableCell>
                                    <Link
                                      to={`/admin/pengguna/${row.user_id}`}
                                      className="flex flex-col hover:underline"
                                    >
                                      <span className="font-medium text-foreground">
                                        {userInfo.primary}
                                      </span>
                                      {userInfo.secondary && (
                                        <span className="text-[11px] text-muted-foreground">
                                          {userInfo.secondary}
                                        </span>
                                      )}
                                    </Link>
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex flex-col">
                                      <span className="text-xs font-medium text-foreground">
                                        {brokerInfo.primary}
                                      </span>
                                      {brokerInfo.secondary && (
                                        <span className="text-[10.5px] text-muted-foreground">
                                          {brokerInfo.secondary}
                                        </span>
                                      )}
                                    </div>
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap">
                                    <StatusPill tone={execSt.tone}>{execSt.label}</StatusPill>
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                                    {row.created_at?.wib ? formatInvoice(row.created_at.wib) : '-'}
                                  </TableCell>
                                </TableRow>
                              )
                            })}
                          </TableBody>
                        </Table>

                        <Pagination
                          page={pagExecutions.page}
                          totalPages={pagExecutions.totalPages}
                          shown={pagExecutions.baris.length}
                          total={pagExecutions.total}
                          unit="klaim"
                          pageSize={pagExecutions.pageSize}
                          onPageChange={pagExecutions.setPage}
                          onPageSizeChange={pagExecutions.setPageSize}
                        />
                      </>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}
          </AdminTabs>
        </div>
      )}
    </>
  )
}
