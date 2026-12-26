import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  LineChart,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react'
import { publicShowcaseApi } from '@/lib/showcase-api'
import { SmoothEquityCurve } from '@/features/charts/SmoothEquityCurve'
import { ShowcaseHeroStats } from '@/features/showcase/ShowcaseHeroStats'
import { Mt5InvestorModal } from '@/features/showcase/Mt5InvestorModal'
import { ShowcaseTradeDetailDrawer } from '@/features/showcase/ShowcaseTradeDetailDrawer'
import {
  formatCycle,
  formatShowcaseDateTime,
  formatShowcaseMoney,
  formatShowcasePrice,
  formatShowcaseShortDate,
  formatSignedR,
  formatSignedShowcaseMoney,
  positionOutcomeBadge,
} from '@/features/showcase/formatters'
import type { PublicShowcasePositionItem } from '@/types/showcase'
import { cn } from '@/lib/utils'

const PER_PAGE = 20

export default function PublicShowcasePage() {
  const { slug = '' } = useParams<{ slug: string }>()
  const [symbolFilter, setSymbolFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [investorModalOpen, setInvestorModalOpen] = useState(false)
  const [selectedPosition, setSelectedPosition] = useState<PublicShowcasePositionItem | null>(null)

  // Tetap tidak terindeks mesin pencari selama masih mode unlisted / preview Head.
  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    return () => {
      document.head.removeChild(meta)
    }
  }, [])

  const overviewQuery = useQuery({
    queryKey: ['public-showcase-overview', slug],
    queryFn: () => publicShowcaseApi.overview(slug),
    enabled: Boolean(slug),
    staleTime: 20_000,
    refetchInterval: 30_000,
    retry: false,
  })

  const tradesQuery = useQuery({
    queryKey: ['public-showcase-trades', slug, page, symbolFilter, statusFilter],
    queryFn: () =>
      publicShowcaseApi.trades(slug, {
        page,
        per_page: PER_PAGE,
        symbol: symbolFilter || undefined,
        status: statusFilter || undefined,
      }),
    enabled: Boolean(slug) && Boolean(overviewQuery.data),
    staleTime: 20_000,
    refetchInterval: 30_000,
  })

  const overview = overviewQuery.data
  const currency = overview?.currency || 'USD'

  useEffect(() => {
    if (overview?.title) {
      document.title = `${overview.title} · ILA Live Showcase`
    }
  }, [overview?.title])

  const curvePoints = useMemo(() => {
    if (!overview) return []
    return overview.equity_curve.map((pt, idx) => ({
      key: `${idx}-${pt.time}`,
      value: pt.balance,
    }))
  }, [overview])

  const handleResetFilters = () => {
    setSymbolFilter('')
    setStatusFilter('')
    setPage(1)
  }

  if (overviewQuery.isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="space-y-6 animate-pulse">
          <div className="h-8 w-64 rounded bg-muted" />
          <div className="h-4 w-96 max-w-full rounded bg-muted" />
          <div className="h-44 w-full rounded-lg border border-border bg-muted/40" />
          <div className="h-64 w-full rounded-lg border border-border bg-muted/40" />
        </div>
      </div>
    )
  }

  if (overviewQuery.isError || !overview) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-24 text-center sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Halaman Live Trade belum tersedia
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Tautan ini belum aktif atau alamatnya tidak ditemukan.
        </p>
      </div>
    )
  }

  const trades = tradesQuery.data?.data ?? []
  const meta = tradesQuery.data?.meta

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
        {/* Header Verifikasi */}
        <header className="flex flex-col gap-5 pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono font-medium',
                  overview.is_live_connected
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'border-border bg-muted/60 text-muted-foreground',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    overview.is_live_connected
                      ? 'bg-emerald-600 animate-pulse motion-reduce:animate-none dark:bg-emerald-400'
                      : 'bg-muted-foreground/60',
                  )}
                />
                {overview.is_live_connected ? 'LIVE · Terhubung ke MT5' : 'Menunggu sinkronisasi MT5'}
              </span>

              {overview.broker_display_name && (
                <span className="font-mono text-muted-foreground">
                  {overview.broker_display_name}
                </span>
              )}
              {overview.account_tier_label && (
                <span className="font-mono text-muted-foreground">
                  · {overview.account_tier_label}
                </span>
              )}
            </div>

            <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {overview.title}
            </h1>
            {overview.subtitle && (
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                {overview.subtitle}
              </p>
            )}

            <p className="mt-3 font-mono text-xs text-muted-foreground tabular-nums">
              Mulai {formatShowcaseShortDate(overview.started_at)} · Modal Awal{' '}
              <span className="text-foreground">
                {formatShowcaseMoney(overview.stats.initial_balance, currency)}
              </span>
              {overview.last_synced_at
                ? ` · Sinkron terakhir ${formatShowcaseDateTime(overview.last_synced_at)}`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {overview.investor_access && (
              <button
                type="button"
                onClick={() => setInvestorModalOpen(true)}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-foreground px-4 py-2.5 text-xs font-medium text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2"
              >
                <Terminal className="h-3.5 w-3.5" />
                <span>Lihat Langsung di MT5</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void overviewQuery.refetch()
                void tradesQuery.refetch()
              }}
              disabled={overviewQuery.isFetching}
              aria-label="Muat ulang data performa"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-background px-3.5 py-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground disabled:opacity-50"
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', overviewQuery.isFetching && 'animate-spin')}
              />
              <span>Muat ulang</span>
            </button>
          </div>
        </header>

        {/* Asimetris Hero Stats Band */}
        <ShowcaseHeroStats stats={overview.stats} currency={currency} />

        {/* Kurva Ekuitas */}
        <section className="mt-10" aria-label="Kurva pertumbuhan ekuitas">
          <div className="mb-4 flex items-baseline justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                Kurva Ekuitas
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Perkembangan saldo terealisasi sejak {formatShowcaseShortDate(overview.started_at)}
              </p>
            </div>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {overview.stats.total_trades} transaksi selesai
            </span>
          </div>

          <div className="rounded-xl border border-border bg-background p-4 sm:p-5">
            <SmoothEquityCurve
              points={curvePoints}
              baseline={overview.stats.initial_balance}
              animationKey={`${overview.slug}-${overview.equity_curve.length}-${overview.stats.balance}`}
              ariaLabel={`Kurva ekuitas ${overview.title}`}
              formatAxis={(v) => formatShowcaseMoney(v, currency)}
              baselineLabel={`Modal ${formatShowcaseMoney(overview.stats.initial_balance, currency)}`}
              fullscreenTitle={`${overview.title} · Kurva Ekuitas`}
              showExpandButton
              renderIdleDetail={() => (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>Arahkan kursor atau ketuk titik kurva untuk melihat hasil tiap transaksi.</span>
                  <span className="font-mono text-foreground tabular-nums">
                    {formatShowcaseMoney(overview.stats.initial_balance, currency)} →{' '}
                    {formatShowcaseMoney(overview.stats.balance, currency)}
                  </span>
                </div>
              )}
              renderHoverDetail={(idx) => {
                const pt = overview.equity_curve[idx]
                if (!pt) return null
                if (idx === 0) {
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
                      <span className="text-muted-foreground">
                        Saldo Awal · {formatShowcaseShortDate(pt.time)}
                      </span>
                      <span className="font-semibold text-foreground">
                        {formatShowcaseMoney(pt.balance, currency)}
                      </span>
                    </div>
                  )
                }
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
                    <span className="text-muted-foreground">
                      {pt.symbol ? `${pt.symbol} · ` : ''}
                      {formatShowcaseDateTime(pt.time)}
                    </span>
                    <div className="flex items-center gap-3">
                      <span
                        className={cn(
                          'font-medium',
                          pt.pnl > 0 && 'text-emerald-700 dark:text-emerald-400',
                          pt.pnl < 0 && 'text-red-600 dark:text-red-400',
                          pt.pnl === 0 && 'text-muted-foreground',
                        )}
                      >
                        {formatSignedShowcaseMoney(pt.pnl, currency)} ({formatSignedR(pt.r)})
                      </span>
                      <span className="font-semibold text-foreground">
                        Saldo {formatShowcaseMoney(pt.balance, currency)}
                      </span>
                    </div>
                  </div>
                )
              }}
            />
          </div>
        </section>

        {/* Posisi Aktif (OPEN) */}
        <section className="mt-10" aria-label="Posisi sedang berjalan">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Posisi Aktif ({overview.open_positions.length})
            </h2>
            <span className="text-xs text-muted-foreground">
              Klik posisi untuk melihat chart HTF/LTF live
            </span>
          </div>

          {overview.open_positions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-4 py-5 text-xs text-muted-foreground">
              Belum ada posisi terbuka saat ini. ILA sedang menunggu setup yang terkonfirmasi.
            </div>
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {overview.open_positions.map((pos) => (
                <button
                  key={pos.id}
                  type="button"
                  onClick={() => setSelectedPosition(pos)}
                  className="flex w-full flex-col gap-3 bg-background px-4 py-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground sm:flex-row sm:items-center sm:justify-between sm:px-5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-foreground">
                        {pos.symbol}
                      </span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold',
                          pos.direction === 'BUY'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
                        )}
                      >
                        {pos.direction}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {formatCycle(pos.htf, pos.ltf)} · {pos.lot_size.toFixed(2)} lot
                      </span>
                      {pos.breakeven_moved_at && (
                        <span className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                          BE Aktif
                        </span>
                      )}
                      {pos.partial_closed_at && (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                          Partial {pos.partial_closed_lot ? `${pos.partial_closed_lot.toFixed(2)} lot` : ''}
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-xs text-muted-foreground tabular-nums">
                      Entry {formatShowcasePrice(pos.symbol, pos.open_price)} · SL{' '}
                      {formatShowcasePrice(pos.symbol, pos.stop_loss)} · TP{' '}
                      {formatShowcasePrice(pos.symbol, pos.take_profit)} · #{pos.ticket_number || '-'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-4 sm:justify-end">
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatShowcaseDateTime(pos.opened_at)}
                    </span>
                    <span className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground">
                      <LineChart className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Lihat Chart</span>
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Riwayat Trade Tertutup (Paginated + Filter) */}
        <section className="mt-10" aria-label="Riwayat posisi tertutup">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                Riwayat Transaksi
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Semua transaksi yang sudah ditutup. Pilih salah satu baris untuk lihat chart dan detailnya.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter pair"
                value={symbolFilter}
                onChange={(e) => {
                  setSymbolFilter(e.target.value)
                  setPage(1)
                }}
                className="min-h-10 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
              >
                <option value="">Semua Pair</option>
                {overview.symbols.map((sym) => (
                  <option key={sym} value={sym}>
                    {sym}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter status penutupan"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value)
                  setPage(1)
                }}
                className="min-h-10 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
              >
                <option value="">Semua Status</option>
                <option value="CLOSED_TP">Take Profit (TP)</option>
                <option value="CLOSED_SL">Stop Loss / BE</option>
                <option value="CLOSED_MANUAL">Tutup Manual</option>
              </select>

              {(symbolFilter || statusFilter) && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex min-h-10 items-center rounded-md px-3 text-xs font-medium text-muted-foreground underline-offset-2 hover:bg-muted hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {tradesQuery.isLoading ? (
            <div className="h-44 animate-pulse rounded-xl border border-border bg-muted/30" />
          ) : trades.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
              Belum ada riwayat trade tertutup yang sesuai filter.
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border">
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-[11px] font-medium text-muted-foreground">
                      <th className="px-4 py-3">Pair</th>
                      <th className="px-4 py-3">Cycle</th>
                      <th className="px-4 py-3">Waktu Tutup</th>
                      <th className="px-4 py-3">Entry → Exit</th>
                      <th className="px-4 py-3 text-right">Lot</th>
                      <th className="px-4 py-3 text-right">Real P/L</th>
                      <th className="px-4 py-3 text-right">Hasil R</th>
                      <th className="px-4 py-3 text-center">Status</th>
                      <th className="px-4 py-3 text-right">Tiket</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {trades.map((pos) => {
                      const badge = positionOutcomeBadge(
                        pos.status,
                        pos.profit_loss,
                        pos.breakeven_moved_at,
                      )
                      const rowCur = pos.currency || currency
                      return (
                        <tr
                          key={pos.id}
                          tabIndex={0}
                          role="button"
                          aria-label={`Lihat detail chart ${pos.symbol} ${pos.direction}`}
                          onClick={() => setSelectedPosition(pos)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setSelectedPosition(pos)
                            }
                          }}
                          className="cursor-pointer transition-colors hover:bg-muted/40 focus-visible:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground"
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold text-foreground">
                                {pos.symbol}
                              </span>
                              <span
                                className={cn(
                                  'rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                                  pos.direction === 'BUY'
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
                                )}
                              >
                                {pos.direction}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-muted-foreground">
                            {formatCycle(pos.htf, pos.ltf)}
                          </td>
                          <td className="px-4 py-3 font-mono text-muted-foreground tabular-nums">
                            {formatShowcaseDateTime(pos.closed_at || pos.opened_at)}
                          </td>
                          <td className="px-4 py-3 font-mono text-foreground tabular-nums">
                            {formatShowcasePrice(pos.symbol, pos.open_price)} →{' '}
                            {formatShowcasePrice(pos.symbol, pos.exit_price)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-muted-foreground tabular-nums">
                            {(pos.initial_lot_size || pos.lot_size).toFixed(2)}
                          </td>
                          <td
                            className={cn(
                              'px-4 py-3 text-right font-mono font-semibold tabular-nums',
                              pos.profit_loss > 0 && 'text-emerald-700 dark:text-emerald-400',
                              pos.profit_loss < 0 && 'text-red-600 dark:text-red-400',
                              pos.profit_loss === 0 && 'text-muted-foreground',
                            )}
                          >
                            {formatSignedShowcaseMoney(pos.profit_loss, rowCur)}
                          </td>
                          <td
                            className={cn(
                              'px-4 py-3 text-right font-mono tabular-nums',
                              pos.outcome_r > 0 && 'text-emerald-700 dark:text-emerald-400',
                              pos.outcome_r < 0 && 'text-red-600 dark:text-red-400',
                              pos.outcome_r === 0 && 'text-muted-foreground',
                            )}
                          >
                            {formatSignedR(pos.outcome_r)}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span
                              className={cn(
                                'inline-block rounded border px-2 py-0.5 font-mono text-[10px] font-medium',
                                badge.tone === 'win' &&
                                  'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
                                badge.tone === 'loss' &&
                                  'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300',
                                badge.tone === 'neutral' &&
                                  'border-border bg-muted text-muted-foreground',
                              )}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-muted-foreground">
                            #{pos.ticket_number || '-'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Compact List */}
              <div className="divide-y divide-border md:hidden">
                {trades.map((pos) => {
                  const badge = positionOutcomeBadge(
                    pos.status,
                    pos.profit_loss,
                    pos.breakeven_moved_at,
                  )
                  const rowCur = pos.currency || currency
                  return (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => setSelectedPosition(pos)}
                      className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-foreground">
                            {pos.symbol}
                          </span>
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                              pos.direction === 'BUY'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
                            )}
                          >
                            {pos.direction}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {badge.label}
                          </span>
                        </div>
                        <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {formatShowcaseDateTime(pos.closed_at || pos.opened_at)}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p
                          className={cn(
                            'text-sm font-semibold',
                            pos.profit_loss > 0 && 'text-emerald-700 dark:text-emerald-400',
                            pos.profit_loss < 0 && 'text-red-600 dark:text-red-400',
                            pos.profit_loss === 0 && 'text-muted-foreground',
                          )}
                        >
                          {formatSignedShowcaseMoney(pos.profit_loss, rowCur)}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {formatSignedR(pos.outcome_r)}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* Pagination */}
              {meta && meta.total_pages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/20 px-4 py-3 text-xs">
                  <span className="font-mono text-muted-foreground tabular-nums">
                    Halaman {meta.current_page} / {meta.total_pages} ({meta.total_items} transaksi)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex min-h-10 items-center gap-1 rounded-md border border-border bg-background px-3 py-1.5 font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>Sebelumnya</span>
                    </button>
                    <button
                      type="button"
                      disabled={page >= meta.total_pages}
                      onClick={() => setPage((p) => p + 1)}
                      className="inline-flex min-h-10 items-center gap-1 rounded-md border border-border bg-background px-3 py-1.5 font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground disabled:opacity-40"
                    >
                      <span>Berikutnya</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Quiet Transparency Footer */}
        <footer className="mt-12 flex flex-col gap-2 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <span>
              Semua transaksi dan hasil di halaman ini ditarik langsung dari MT5 tanpa input manual.
            </span>
          </div>
          <span className="font-mono tabular-nums">
            Diperbarui {formatShowcaseDateTime(overview.generated_at)}
          </span>
        </footer>
      </div>

      {/* Modal Investor Password MT5 */}
      {overview.investor_access && (
        <Mt5InvestorModal
          open={investorModalOpen}
          onClose={() => setInvestorModalOpen(false)}
          title={overview.title}
          brokerDisplayName={overview.broker_display_name}
          access={overview.investor_access}
        />
      )}

      {/* Drawer Detail Posisi + Chart HTF/LTF */}
      <ShowcaseTradeDetailDrawer
        slug={overview.slug}
        position={selectedPosition}
        currency={currency}
        onClose={() => setSelectedPosition(null)}
      />
    </div>
  )
}
