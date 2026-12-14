import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  Skeleton,
} from '@/components/ui'
import { adminSignalApi } from '@/lib/admin-api'
import { useDebouncedValue } from '@/features/admin/hooks/use-debounce'
import { AdminSignalLogTable } from '@/features/admin/signals/AdminSignalLogTable'
import { AdminSignalPairsGrid } from '@/features/admin/signals/AdminSignalPairsGrid'
import { STATUS_FILTER_OPTIONS } from '@/features/admin/signals/formatters'
import { cn } from '@/lib/utils'

type ViewMode = 'pair' | 'log'
type StrategyTab = 'ila-2.0' | 'ila-3.0'

const ALLOWED_PAGE_SIZES = new Set([10, 20, 50, 100])

function isoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function defaultRange(): { from: string; to: string } {
  const to = new Date()
  const from = new Date()
  from.setDate(from.getDate() - 7)
  return { from: isoDate(from), to: isoDate(to) }
}

/**
 * AdminSignalsPage menyediakan dua sudut pandang:
 *  1. Pantauan Pair (default): menampilkan pair yang aktif di-subscribe user
 *     lengkap dengan ringkasan cycle dan jumlah subscriber.
 *  2. Log Sinyal: tabel riwayat terbitan sinyal dengan filter tersembunyi dan pagination.
 */
export default function AdminSignalsPage() {
  const range = useMemo(() => defaultRange(), [])
  const [params, setParams] = useSearchParams()

  const view: ViewMode = params.get('view') === 'log' ? 'log' : 'pair'
  const pairStrategy: StrategyTab = params.get('strategy') === 'ila-3.0' ? 'ila-3.0' : 'ila-2.0'
  const includeEmpty = params.get('include_empty') === '1'

  const from = params.get('from') || range.from
  const to = params.get('to') || range.to
  const status = params.get('status') || ''
  const logStrategy = params.get('log_strategy') || ''

  const rawPage = Number(params.get('page') || '1')
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1
  const rawPerPage = Number(params.get('per_page') || '20')
  const perPage = ALLOWED_PAGE_SIZES.has(rawPerPage) ? rawPerPage : 20

  const [searchInput, setSearchInput] = useState(() => params.get('q') || params.get('symbol') || '')
  const debouncedSearch = useDebouncedValue(searchInput.trim(), 250)
  const [filtersOpen, setFiltersOpen] = useState(false)

  const updateParams = (patch: Record<string, string>, resetPage = true) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (resetPage) next.delete('page')
    setParams(next, { replace: true })
  }

  // Sinkronkan pencarian yang sudah di-debounce ke query string tanpa mereset halaman saat paginasi diklik.
  const prevDebouncedRef = useRef(debouncedSearch)
  useEffect(() => {
    if (prevDebouncedRef.current === debouncedSearch) return
    prevDebouncedRef.current = debouncedSearch
    const next = new URLSearchParams(params)
    next.delete('symbol')
    if (debouncedSearch) next.set('q', debouncedSearch)
    else next.delete('q')
    next.delete('page')
    setParams(next, { replace: true })
  }, [debouncedSearch, params, setParams])

  const activeFilterCount = useMemo(() => {
    if (view === 'pair') {
      return includeEmpty ? 1 : 0
    }
    let count = 0
    if (status) count += 1
    if (logStrategy) count += 1
    if (from !== range.from || to !== range.to) count += 1
    return count
  }, [view, includeEmpty, status, logStrategy, from, to, range.from, range.to])

  const pairsQuery = useQuery({
    queryKey: ['admin', 'signals', 'pairs', debouncedSearch, pairStrategy, includeEmpty],
    queryFn: () =>
      adminSignalApi.pairs({
        q: debouncedSearch || undefined,
        strategy: pairStrategy,
        include_empty: includeEmpty ? 'true' : undefined,
      }),
    enabled: view === 'pair',
  })

  const logQueryParams = useMemo(
    () => ({
      page,
      per_page: perPage,
      from,
      to,
      status: status || undefined,
      q: debouncedSearch || undefined,
      strategy: logStrategy || undefined,
    }),
    [page, perPage, from, to, status, debouncedSearch, logStrategy],
  )

  const logQuery = useQuery({
    queryKey: ['admin', 'signals', 'log', logQueryParams],
    queryFn: () => adminSignalApi.list(logQueryParams),
    enabled: view === 'log',
  })

  const resetAll = () => {
    setSearchInput('')
    prevDebouncedRef.current = ''
    const next = new URLSearchParams()
    if (view === 'log') next.set('view', 'log')
    if (view === 'pair' && pairStrategy === 'ila-3.0') next.set('strategy', 'ila-3.0')
    setParams(next, { replace: true })
  }

  return (
    <>
      <PageHeader
        title="Sinyal & Trace"
        description="Pantau progres sinyal per pair, jumlah subscriber aktif, dan riwayat distribusinya."
        actions={
          <div
            role="group"
            aria-label="Mode tampilan sinyal"
            className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
          >
            <button
              type="button"
              aria-pressed={view === 'pair'}
              onClick={() => updateParams({ view: '' }, true)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                view === 'pair'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Pantauan Pair
            </button>
            <button
              type="button"
              aria-pressed={view === 'log'}
              onClick={() => updateParams({ view: 'log' }, true)}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                view === 'log'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Log Sinyal
            </button>
          </div>
        }
      />

      {/* Toolbar utama 1 baris: searchbar + tab metode + tombol filter tersembunyi */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="Cari simbol pair"
              placeholder="Cari simbol, mis. XAUUSD atau BTC..."
              className="pl-8 pr-8"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Hapus pencarian"
                onClick={() => setSearchInput('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {view === 'pair' && (
            <div
              role="tablist"
              aria-label="Pilih metode analisis"
              className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
            >
              {(['ila-2.0', 'ila-3.0'] as const).map((strat) => {
                const selected = pairStrategy === strat
                return (
                  <button
                    key={strat}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => updateParams({ strategy: strat === 'ila-2.0' ? '' : strat }, false)}
                    className={cn(
                      'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                      selected
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {strat === 'ila-2.0' ? 'ILA 2.0' : 'ILA 3.0'}
                  </button>
                )
              })}
            </div>
          )}

          <Button
            type="button"
            variant={filtersOpen || activeFilterCount > 0 ? 'secondary' : 'outline'}
            size="sm"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
            className="h-9 gap-1.5"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Filter
            {activeFilterCount > 0 && (
              <Badge variant="outline" className="ml-0.5 px-1.5 py-0 text-[10px] tabular-nums">
                {activeFilterCount}
              </Badge>
            )}
          </Button>
        </div>

        {/* Panel filter tersembunyi */}
        {filtersOpen && (
          <Card className="p-3.5">
            {view === 'pair' ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={includeEmpty}
                    onChange={(event) =>
                      updateParams({ include_empty: event.target.checked ? '1' : '' }, false)
                    }
                    className="h-4 w-4 rounded border-border"
                  />
                  <span>Tampilkan juga pair katalog yang belum punya subscriber</span>
                </label>
                {activeFilterCount > 0 && (
                  <Button type="button" variant="ghost" size="sm" onClick={resetAll}>
                    Atur ulang
                  </Button>
                )}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div>
                  <Label htmlFor="signal-from">Dari tanggal (WIB)</Label>
                  <Input
                    id="signal-from"
                    type="date"
                    className="mt-1"
                    value={from}
                    max={to}
                    onChange={(event) => updateParams({ from: event.target.value, to }, true)}
                  />
                </div>
                <div>
                  <Label htmlFor="signal-to">Sampai tanggal (WIB)</Label>
                  <Input
                    id="signal-to"
                    type="date"
                    className="mt-1"
                    value={to}
                    min={from}
                    onChange={(event) => updateParams({ from, to: event.target.value }, true)}
                  />
                </div>
                <div>
                  <Label htmlFor="signal-status">Status</Label>
                  <Select
                    id="signal-status"
                    className="mt-1"
                    value={status}
                    onChange={(event) => updateParams({ status: event.target.value }, true)}
                  >
                    {STATUS_FILTER_OPTIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="signal-strategy">Metode</Label>
                  <Select
                    id="signal-strategy"
                    className="mt-1"
                    value={logStrategy}
                    onChange={(event) => updateParams({ log_strategy: event.target.value }, true)}
                  >
                    <option value="">Semua metode</option>
                    <option value="ila-2.0">ILA 2.0</option>
                    <option value="ila-3.0">ILA 3.0</option>
                  </Select>
                </div>
                <div className="flex items-end">
                  <Button type="button" variant="outline" size="sm" className="w-full" onClick={resetAll}>
                    Atur ulang
                  </Button>
                </div>
              </div>
            )}
          </Card>
        )}
      </div>

      {/* Konten sesuai mode */}
      {view === 'pair' ? (
        pairsQuery.isLoading ? (
          <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-44 w-full rounded-xl" />
            ))}
          </div>
        ) : pairsQuery.isError ? (
          <EmptyState
            title="Ringkasan pair gagal dimuat"
            description={
              pairsQuery.error instanceof Error ? pairsQuery.error.message : 'Silakan coba lagi.'
            }
          />
        ) : (
          <AdminSignalPairsGrid
            pairs={pairsQuery.data ?? []}
            strategy={pairStrategy}
            includeEmpty={includeEmpty}
            hasSearch={Boolean(debouncedSearch)}
            onResetFilters={resetAll}
            onShowEmpty={() => updateParams({ include_empty: '1' }, false)}
          />
        )
      ) : logQuery.isLoading ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      ) : logQuery.isError ? (
        <EmptyState
          title="Daftar sinyal gagal dimuat"
          description={
            logQuery.error instanceof Error ? logQuery.error.message : 'Silakan coba lagi.'
          }
        />
      ) : (
        <AdminSignalLogTable
          rows={logQuery.data?.data ?? []}
          meta={logQuery.data?.meta}
          page={page}
          perPage={perPage}
          isFetching={logQuery.isFetching}
          onPageChange={(nextPage) => updateParams({ page: String(nextPage) }, false)}
          onPageSizeChange={(nextSize) => updateParams({ per_page: String(nextSize) }, true)}
          onResetFilters={resetAll}
        />
      )}
    </>
  )
}
