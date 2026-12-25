import { useMemo } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Clock,
  Minus,
  Users,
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
} from '@/components/ui'
import { Can } from '@/features/admin/components/Can'
import { formatInvoice } from '@/features/admin/lib/format'
import { formatFeedLabel, getFeedLogo } from '@/features/signals/lib/feed-label'
import { ILA2_SLOTS, ILA3_SLOTS } from '@/features/signals/lib/signal-slots'
import { adminSignalApi } from '@/lib/admin-api'
import { cn } from '@/lib/utils'
import type { AdminSignalCycleSlot, AdminSignalItem } from '@/types/admin'
import {
  canonicalTF,
  cleanSummaryText,
  formatDirection,
  formatRR,
  formatSignalPrice,
  formatSignalStatus,
  hasActionableLevels,
  matchCanonicalTF,
} from '@/features/admin/signals/formatters'

type StrategyTab = 'ila-2.0' | 'ila-3.0'

const ALLOWED_PAGE_SIZES = new Set([10, 20, 50, 100])

type MergedCycleCard = {
  key: string
  cycleName: string
  label: string
  htf: string
  ltf: string
  subscriberCount: number
  autoAccountCount: number
  latestSignal?: AdminSignalItem
}

function isoDateDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function buildCycleCards(
  strategy: StrategyTab,
  backendCycles: AdminSignalCycleSlot[],
): MergedCycleCard[] {
  const baseSlots = strategy === 'ila-3.0' ? ILA3_SLOTS : ILA2_SLOTS
  const stratCycles = backendCycles.filter(
    (c) => (c.strategy || 'ila-2.0').toLowerCase() === strategy,
  )
  const used = new Set<number>()

  const cards: MergedCycleCard[] = baseSlots.map((slot) => {
    const idx = stratCycles.findIndex(
      (c, i) => !used.has(i) && matchCanonicalTF(c.htf, slot.htf) && matchCanonicalTF(c.ltf, slot.ltf),
    )
    const found = idx >= 0 ? stratCycles[idx] : undefined
    if (idx >= 0) used.add(idx)
    const htf = canonicalTF(slot.htf)
    const ltf = canonicalTF(slot.ltf)
    return {
      key: `${htf}-${ltf}`,
      cycleName: slot.cycle,
      label: slot.label,
      htf,
      ltf,
      subscriberCount: found?.subscriber_count ?? 0,
      autoAccountCount: found?.auto_account_count ?? 0,
      latestSignal: found?.latest_signal,
    }
  })

  // Sertakan slot tambahan jika ada data cycle di luar slot baku.
  stratCycles.forEach((c, idx) => {
    if (used.has(idx)) return
    const htf = canonicalTF(c.htf)
    const ltf = canonicalTF(c.ltf)
    if (!htf || !ltf) return
    cards.push({
      key: `${htf}-${ltf}`,
      cycleName: `${htf} / ${ltf}`,
      label: `${htf} · ${ltf}`,
      htf,
      ltf,
      subscriberCount: c.subscriber_count,
      autoAccountCount: c.auto_account_count,
      latestSignal: c.latest_signal,
    })
  })

  return cards
}

export default function AdminSignalPairDetailPage() {
  const { symbol: rawSymbol = '' } = useParams()
  const symbol = decodeURIComponent(rawSymbol).trim().toUpperCase()
  const [params, setParams] = useSearchParams()

  const feedParam = (params.get('feed') || '').trim().toUpperCase()
  const strategy: StrategyTab = params.get('strategy') === 'ila-3.0' ? 'ila-3.0' : 'ila-2.0'
  const slotParam = params.get('slot') || ''
  const showAllCycles = params.get('all_cycles') === '1'
  const rawPage = Number(params.get('page') || '1')
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1
  const rawPerPage = Number(params.get('per_page') || '20')
  const perPage = ALLOWED_PAGE_SIZES.has(rawPerPage) ? rawPerPage : 20

  const updateParams = (patch: Record<string, string>, resetPage = true) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    if (resetPage) next.delete('page')
    setParams(next, { replace: true })
  }

  const pairQuery = useQuery({
    queryKey: ['admin', 'signals', 'pair-detail', symbol],
    queryFn: () =>
      adminSignalApi.pairs({
        symbol,
        include_empty: 'true',
      }),
    enabled: Boolean(symbol),
  })

  const pairFeeds = useMemo(() => pairQuery.data ?? [], [pairQuery.data])
  const activePair = useMemo(() => {
    if (pairFeeds.length === 0) return null
    if (feedParam) {
      const matched = pairFeeds.find((p) => (p.feed_source || '').toUpperCase() === feedParam)
      if (matched) return matched
    }
    return pairFeeds[0]
  }, [pairFeeds, feedParam])

  const allCards = useMemo(
    () => buildCycleCards(strategy, activePair?.cycles ?? []),
    [strategy, activePair],
  )

  const subscribedCards = useMemo(
    () => allCards.filter((c) => c.subscriberCount > 0),
    [allCards],
  )

  const visibleCards = useMemo(() => {
    if (showAllCycles || subscribedCards.length === 0) return allCards
    return subscribedCards
  }, [showAllCycles, subscribedCards, allCards])

  const selectedCard = useMemo(() => {
    if (slotParam) {
      const found = visibleCards.find((c) => c.key === slotParam)
      if (found) return found
    }
    return visibleCards[0] ?? null
  }, [visibleCards, slotParam])

  const historyRange = useMemo(
    () => ({ from: isoDateDaysAgo(30), to: isoDateDaysAgo(0) }),
    [],
  )

  const historyQuery = useQuery({
    queryKey: [
      'admin',
      'signals',
      'pair-history',
      symbol,
      activePair?.feed_source ?? '',
      strategy,
      selectedCard?.htf ?? '',
      selectedCard?.ltf ?? '',
      page,
      perPage,
    ],
    queryFn: () =>
      adminSignalApi.list({
        symbol,
        feed_source: activePair?.feed_source || undefined,
        strategy,
        htf: selectedCard?.htf || undefined,
        ltf: selectedCard?.ltf || undefined,
        from: historyRange.from,
        to: historyRange.to,
        page,
        per_page: perPage,
      }),
    enabled: Boolean(symbol && selectedCard),
  })

  const ila2Subs = useMemo(
    () =>
      (activePair?.cycles ?? [])
        .filter((c) => (c.strategy || 'ila-2.0').toLowerCase() === 'ila-2.0')
        .reduce((acc, c) => Math.max(acc, c.subscriber_count), 0),
    [activePair],
  )
  const ila3Subs = useMemo(
    () =>
      (activePair?.cycles ?? [])
        .filter((c) => (c.strategy || '').toLowerCase() === 'ila-3.0')
        .reduce((acc, c) => Math.max(acc, c.subscriber_count), 0),
    [activePair],
  )

  const historyRows = historyQuery.data?.data ?? []
  const historyMeta = historyQuery.data?.meta
  const latest = selectedCard?.latestSignal

  return (
    <>
      <PageHeader
        title={symbol || 'Detail Pair'}
        description={
          activePair
            ? `${activePair.display_name ? `${activePair.display_name} · ` : ''}${activePair.total_subscribers} subscriber aktif · ${activePair.total_auto_accounts} akun auto-trade · ${activePair.executed_recent} order dalam 7 hari terakhir.`
            : 'Pantauan cycle aktif, jumlah subscriber, dan riwayat sinyal untuk pair ini.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {pairFeeds.length > 1 && (
              <div
                role="group"
                aria-label="Pilih feed server"
                className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
              >
                {pairFeeds.map((pf) => {
                  const isCurrent = (pf.feed_source || '') === (activePair?.feed_source || '')
                  return (
                    <button
                      key={pf.feed_source || 'default'}
                      type="button"
                      onClick={() => updateParams({ feed: pf.feed_source, slot: '' }, true)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium uppercase transition-colors',
                        isCurrent
                          ? 'bg-card text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {getFeedLogo(pf.feed_source) && (
                        <img
                          src={getFeedLogo(pf.feed_source) ?? undefined}
                          alt=""
                          aria-hidden="true"
                          draggable={false}
                          className="h-3 w-3 rounded-full object-contain"
                        />
                      )}
                      <span>{formatFeedLabel(pf.feed_source) || 'Bawaan'}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {pairFeeds.length <= 1 && activePair?.feed_source && (
              <Badge variant="outline" className="gap-1 px-2.5 py-1 text-[11px] uppercase">
                {getFeedLogo(activePair.feed_source) && (
                  <img
                    src={getFeedLogo(activePair.feed_source) ?? undefined}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="h-3 w-3 rounded-full object-contain"
                  />
                )}
                <span>{formatFeedLabel(activePair.feed_source)}</span>
              </Badge>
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

      {pairQuery.isLoading ? (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-10 w-64" />
          <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      ) : pairQuery.isError ? (
        <EmptyState
          title="Data pair gagal dimuat"
          description={
            pairQuery.error instanceof Error ? pairQuery.error.message : 'Silakan coba lagi.'
          }
        />
      ) : (
        <div className="space-y-5">
          {/* Tab Pemisah Metode: ILA 2.0 vs ILA 3.0 (mengacu pada Radar & Sinyal user) */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border">
            <div
              role="tablist"
              aria-label={`Metode analisis untuk ${symbol}`}
              className="flex items-center gap-1"
            >
              {(
                [
                  { id: 'ila-2.0' as const, label: 'ILA 2.0', subs: ila2Subs },
                  { id: 'ila-3.0' as const, label: 'ILA 3.0', subs: ila3Subs },
                ] as const
              ).map((tabItem) => {
                const isSelected = strategy === tabItem.id
                return (
                  <button
                    key={tabItem.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() =>
                      updateParams(
                        {
                          strategy: tabItem.id === 'ila-2.0' ? '' : tabItem.id,
                          slot: '',
                        },
                        true,
                      )
                    }
                    className={cn(
                      'relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors',
                      isSelected
                        ? 'border-foreground text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span>{tabItem.label}</span>
                    <span
                      className="inline-flex items-center gap-1 rounded-md bg-secondary/70 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground"
                      title="Jumlah subscriber tertinggi di metode ini"
                    >
                      <Users className="h-3 w-3" aria-hidden="true" />
                      {tabItem.subs}
                    </span>
                  </button>
                )
              })}
            </div>

            {subscribedCards.length > 0 && subscribedCards.length < allCards.length && (
              <label className="mb-1.5 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={showAllCycles}
                  onChange={(event) =>
                    updateParams({ all_cycles: event.target.checked ? '1' : '' }, false)
                  }
                  className="h-3.5 w-3.5 rounded border-border"
                />
                <span>Tampilkan cycle tanpa subscriber</span>
              </label>
            )}
          </div>

          {/* Strip Kartu Cycle dengan jumlah subscriber per cycle */}
          <div
            role="group"
            aria-label="Pilih Time Cycle"
            className={cn(
              'grid gap-2.5 sm:grid-cols-2',
              visibleCards.length >= 5
                ? 'lg:grid-cols-5'
                : visibleCards.length === 4
                  ? 'lg:grid-cols-4'
                  : 'lg:grid-cols-3',
            )}
          >
            {visibleCards.map((card) => {
              const isSelected = selectedCard?.key === card.key
              const status = formatSignalStatus(card.latestSignal?.status)
              const dir = card.latestSignal ? formatDirection(card.latestSignal.direction) : null
              const hasSubs = card.subscriberCount > 0

              return (
                <button
                  key={card.key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => updateParams({ slot: card.key }, true)}
                  className={cn(
                    'flex flex-col justify-between gap-2.5 rounded-xl border p-3 text-left transition-colors',
                    isSelected
                      ? 'border-foreground bg-card ring-1 ring-foreground shadow-xs'
                      : hasSubs
                        ? 'border-border bg-card hover:border-foreground/40 hover:bg-secondary/20'
                        : 'border-dashed border-border/80 bg-secondary/15 opacity-75 hover:opacity-100',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-foreground">
                        {card.cycleName}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground">{card.label}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/50 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground"
                        title={`${card.subscriberCount} user memantau cycle ini`}
                      >
                        <Users className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                        {card.subscriberCount}
                      </span>
                      {card.autoAccountCount > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 rounded-md border border-border bg-secondary/50 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground"
                          title={`${card.autoAccountCount} akun auto-trade`}
                        >
                          <Zap className="h-3 w-3 text-amber-500" aria-hidden="true" />
                          {card.autoAccountCount}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5">
                    <StatusPill tone={status.tone} className="text-[10px]">
                      {status.label}
                    </StatusPill>
                    {dir && dir.kind !== 'neutral' && (
                      <span
                        className={cn(
                          'text-[11px] font-semibold',
                          dir.kind === 'bullish'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400',
                        )}
                      >
                        {dir.label}
                      </span>
                    )}
                  </div>
                </button>
              )
            })}
          </div>

          {/* Ringkasan Progres Cycle Terpilih */}
          {selectedCard && (
            <Card>
              <CardHeader className="border-b border-border/60 pb-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="text-sm">
                        {selectedCard.cycleName} ({selectedCard.label})
                      </CardTitle>
                      <StatusPill tone={formatSignalStatus(latest?.status).tone}>
                        {formatSignalStatus(latest?.status).label}
                      </StatusPill>
                    </div>
                    <CardDescription className="mt-1 text-xs">
                      Dipantau oleh {selectedCard.subscriberCount} user
                      {selectedCard.autoAccountCount > 0
                        ? ` dengan ${selectedCard.autoAccountCount} akun auto-eksekusi.`
                        : '.'}
                    </CardDescription>
                  </div>

                  {latest && (
                    <Can permission="signal.trace">
                      <Button asChild size="sm" variant="outline" className="gap-1 text-xs">
                        <Link to={`/admin/sinyal/${latest.signal_id}`}>
                          Buka Trace Terakhir
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </Button>
                    </Can>
                  )}
                </div>
              </CardHeader>
              <CardContent className="pt-4">
                {!latest ? (
                  <p className="text-xs text-muted-foreground">
                    Belum ada progres sinyal yang tercatat untuk cycle ini dalam 14 hari terakhir.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {hasActionableLevels(latest) ? (
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="rounded-lg border border-border bg-secondary/20 p-3">
                          <span className="text-[11px] text-muted-foreground">Entry</span>
                          <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
                            {formatSignalPrice(latest.symbol, latest.entry_price)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border bg-secondary/20 p-3">
                          <span className="text-[11px] text-muted-foreground">Stop Loss</span>
                          <p className="mt-0.5 text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                            {formatSignalPrice(latest.symbol, latest.stop_loss)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border bg-secondary/20 p-3">
                          <span className="text-[11px] text-muted-foreground">Take Profit</span>
                          <p className="mt-0.5 text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                            {formatSignalPrice(latest.symbol, latest.take_profit)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border bg-secondary/20 p-3">
                          <span className="text-[11px] text-muted-foreground">Risk : Reward</span>
                          <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
                            {formatRR(latest.risk_reward)}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Level entry, stop loss, dan take profit baru terbentuk setelah konfirmasi CISD.
                      </p>
                    )}

                    {cleanSummaryText(latest.summary) && (
                      <p className="rounded-lg border border-border/70 bg-secondary/20 p-3 text-xs leading-relaxed text-muted-foreground">
                        {cleanSummaryText(latest.summary)}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        Terakhir diperbarui:{' '}
                        {formatInvoice(latest.updated_at?.wib || latest.published_at?.wib || '-')} WIB
                      </span>
                      <span className="tabular-nums">
                        Distribusi: <strong className="text-foreground">{latest.recipients}</strong>{' '}
                        user · <strong className="text-foreground">{latest.executed}</strong> order
                      </span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Riwayat Sinyal pada Cycle Terpilih (dengan pagination server-side) */}
          {selectedCard && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">
                  Riwayat Sinyal {selectedCard.cycleName} (30 Hari Terakhir)
                </CardTitle>
                <CardDescription className="text-xs">
                  Klik Trace untuk melihat distribusi user, perubahan status, dan posisi broker.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {historyQuery.isLoading ? (
                  <div className="space-y-2" aria-busy="true">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Skeleton key={i} className="h-10 w-full" />
                    ))}
                  </div>
                ) : historyRows.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Belum ada riwayat sinyal pada cycle ini dalam 30 hari terakhir.
                  </p>
                ) : (
                  <>
                    <Table className="[&_th]:px-2.5 [&_td]:px-2.5">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Arah</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Level Harga</TableHead>
                          <TableHead className="text-right">Distribusi</TableHead>
                          <TableHead className="text-right">Waktu (WIB)</TableHead>
                          <TableHead className="text-right">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {historyRows.map((row) => {
                          const dir = formatDirection(row.direction)
                          const st = formatSignalStatus(row.status)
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
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold',
                                    dir.kind === 'bullish' &&
                                      'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
                                    dir.kind === 'bearish' &&
                                      'bg-rose-500/10 text-rose-700 dark:text-rose-400',
                                    dir.kind === 'neutral' && 'bg-secondary text-muted-foreground',
                                  )}
                                >
                                  <DirIcon className="h-3 w-3" aria-hidden="true" />
                                  {dir.label}
                                </span>
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                <StatusPill tone={st.tone}>{st.label}</StatusPill>
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-xs tabular-nums">
                                {actionable ? (
                                  <span>
                                    Entry {formatSignalPrice(row.symbol, row.entry_price)} · SL{' '}
                                    {formatSignalPrice(row.symbol, row.stop_loss)} · TP{' '}
                                    {formatSignalPrice(row.symbol, row.take_profit)}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">Menunggu konfirmasi</span>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                                {row.recipients} user · {row.executed} order
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                                {row.published_at?.wib ? formatInvoice(row.published_at.wib) : '-'}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right">
                                <Can permission="signal.trace">
                                  <Button
                                    asChild
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 px-2.5 text-xs"
                                  >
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

                    <Pagination
                      page={historyMeta?.current_page ?? historyMeta?.page ?? page}
                      totalPages={Math.max(1, historyMeta?.total_pages ?? 1)}
                      shown={historyRows.length}
                      total={historyMeta?.total_items ?? historyMeta?.total ?? historyRows.length}
                      unit="sinyal"
                      pageSize={perPage}
                      disabled={historyQuery.isFetching}
                      onPageChange={(nextPage) => updateParams({ page: String(nextPage) }, false)}
                      onPageSizeChange={(nextSize) =>
                        updateParams({ per_page: String(nextSize) }, true)
                      }
                    />
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </>
  )
}
