import { Link } from 'react-router-dom'
import { ArrowRight, Users, Zap } from 'lucide-react'
import { Badge, Button, Card, EmptyState, StatusPill } from '@/components/ui'
import { formatFeedLabel, getFeedLogo } from '@/features/signals/lib/feed-label'
import { formatInvoice } from '@/features/admin/lib/format'
import type { AdminSignalPairOverview } from '@/types/admin'
import { formatCycleMeta, formatSignalStatus } from './formatters'

type AdminSignalPairsGridProps = {
  pairs: AdminSignalPairOverview[]
  strategy: 'ila-2.0' | 'ila-3.0'
  includeEmpty: boolean
  hasSearch: boolean
  onResetFilters: () => void
  onShowEmpty: () => void
}

export function AdminSignalPairsGrid({
  pairs,
  strategy,
  includeEmpty,
  hasSearch,
  onResetFilters,
  onShowEmpty,
}: AdminSignalPairsGridProps) {
  if (pairs.length === 0) {
    return (
      <EmptyState
        title={hasSearch ? 'Pair tidak ditemukan' : 'Belum ada pair yang di-subscribe'}
        description={
          hasSearch
            ? 'Coba kata kunci lain atau hapus pencarian untuk melihat semua pair aktif.'
            : 'Saat user mulai menambahkan pair ke Watchlist, ringkasan pantauannya muncul di sini.'
        }
        action={
          hasSearch ? (
            <Button size="sm" variant="outline" onClick={onResetFilters}>
              Hapus pencarian
            </Button>
          ) : !includeEmpty ? (
            <Button size="sm" variant="outline" onClick={onShowEmpty}>
              Tampilkan semua pair katalog
            </Button>
          ) : undefined
        }
      />
    )
  }

  return (
    <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
      {pairs.map((pair) => {
        const strategyCycles = pair.cycles.filter(
          (c) => (c.strategy || 'ila-2.0').toLowerCase() === strategy,
        )
        const activeCycles = strategyCycles.filter((c) => c.subscriber_count > 0)
        const visibleCycles = (activeCycles.length > 0 ? activeCycles : strategyCycles).slice(0, 4)
        const latestUpdate = strategyCycles
          .map((c) => c.latest_signal?.updated_at?.wib || c.latest_signal?.published_at?.wib || '')
          .filter(Boolean)
          .sort()
          .pop()

        const detailParams = new URLSearchParams()
        if (pair.feed_source) detailParams.set('feed', pair.feed_source)
        detailParams.set('strategy', strategy)
        const detailHref = `/admin/sinyal/pair/${encodeURIComponent(pair.symbol)}?${detailParams.toString()}`

        return (
          <Card
            key={`${pair.symbol}-${pair.feed_source || 'default'}`}
            className="flex flex-col justify-between overflow-hidden transition-colors hover:border-foreground/30"
          >
            <div className="p-4">
              {/* Header: Simbol, feed, dan total subscriber */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[16px] font-semibold tracking-tight text-foreground">
                      {pair.symbol}
                    </h3>
                    {pair.feed_source && (
                      <Badge variant="outline" className="gap-1 text-[10px] font-medium uppercase">
                        {getFeedLogo(pair.feed_source) && (
                          <img
                            src={getFeedLogo(pair.feed_source) ?? undefined}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                            className="h-3 w-3 shrink-0 rounded-full object-contain"
                          />
                        )}
                        <span>{formatFeedLabel(pair.feed_source)}</span>
                      </Badge>
                    )}
                  </div>
                  {pair.display_name && (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {pair.display_name}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/50 px-2 py-0.5 text-xs font-medium tabular-nums text-foreground"
                    title="Total user yang memantau pair ini"
                  >
                    <Users className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    {pair.total_subscribers}
                  </span>
                  {pair.total_auto_accounts > 0 && (
                    <span
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/50 px-2 py-0.5 text-xs font-medium tabular-nums text-foreground"
                      title="Akun broker dengan auto-eksekusi aktif"
                    >
                      <Zap className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                      {pair.total_auto_accounts}
                    </span>
                  )}
                </div>
              </div>

              {/* Ringkasan cycle aktif pada metode terpilih */}
              <div className="mt-3.5 space-y-1.5">
                {visibleCycles.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
                    Belum ada cycle dipantau di {strategy === 'ila-3.0' ? 'ILA 3.0' : 'ILA 2.0'}.
                  </p>
                ) : (
                  visibleCycles.map((slot) => {
                    const meta = formatCycleMeta(strategy, slot.htf, slot.ltf)
                    const status = formatSignalStatus(slot.latest_signal?.status)
                    return (
                      <div
                        key={`${slot.htf}-${slot.ltf}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-medium text-foreground">
                            {meta.shortName}
                          </span>
                          <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                            {meta.pairText}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span
                            className="inline-flex items-center gap-0.5 text-[11px] tabular-nums text-muted-foreground"
                            title={`${slot.subscriber_count} user memantau cycle ini`}
                          >
                            <Users className="h-3 w-3" aria-hidden="true" />
                            {slot.subscriber_count}
                          </span>
                          <StatusPill tone={status.tone} className="text-[10px]">
                            {status.label}
                          </StatusPill>
                        </div>
                      </div>
                    )
                  })
                )}
                {activeCycles.length > 4 && (
                  <p className="text-[11px] text-muted-foreground">
                    +{activeCycles.length - 4} cycle lain aktif dipantau
                  </p>
                )}
              </div>
            </div>

            {/* Footer: Order 7 hari & tombol detail */}
            <div className="flex items-center justify-between gap-2 border-t border-border bg-secondary/20 px-4 py-2.5 text-xs text-muted-foreground">
              <div className="flex min-w-0 items-center gap-2 truncate">
                <span className="tabular-nums">
                  <strong className="font-semibold text-foreground">{pair.executed_recent}</strong>{' '}
                  order (7h)
                </span>
                {latestUpdate && (
                  <span className="truncate text-[11px] tabular-nums">
                    · {formatInvoice(latestUpdate)} WIB
                  </span>
                )}
              </div>

              <Button asChild size="sm" variant="outline" className="h-7 shrink-0 gap-1 px-2.5 text-xs">
                <Link to={detailHref}>
                  Lihat Pair
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </Card>
        )
      })}
    </div>
  )
}
