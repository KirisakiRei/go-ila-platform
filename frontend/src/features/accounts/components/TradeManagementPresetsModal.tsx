import { useMemo, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Check, ChevronDown, ChevronUp, RefreshCw, SlidersHorizontal, Sparkles, Trophy, X } from 'lucide-react'
import { Button, Drawer, MobileSubpageHeader, Pagination, Select, Skeleton } from '@/components/ui'
import { TradeManagementTimeline } from '@/features/accounts/components/TradeManagementTimeline'
import {
  buildPresetChips,
  fallbackOfficialPresetItems,
  fmtTotalR,
  fmtWinRate,
  PRESET_CHIP_TONE_CLASS,
  resolvePresetTotalR,
} from '@/features/accounts/lib/trade-management-hash'
import type { PresetContextScope } from '@/features/accounts/components/PopularPresetsShelf'
import { useTradeManagementPresets } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type {
  PartialCloseRule,
  SLMoveRule,
  TradeManagementPresetSort,
  TradeManagementPresetStyle,
} from '@/types/api'

export type TradeManagementPresetsModalProps = {
  open: boolean
  onClose: () => void
  currentHash: string
  targetRR: number | null
  slRules: SLMoveRule[]
  partialRules: PartialCloseRule[]
  initialScope?: PresetContextScope
  onApply: (preset: {
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }) => void
  asPage?: boolean
  onBack?: () => void
  backLabel?: string
}

const STYLE_OPTIONS: Array<{ value: TradeManagementPresetStyle; label: string }> = [
  { value: 'all', label: 'Semua' },
  { value: 'official', label: 'Resmi ILA' },
  { value: 'conservative', label: 'Konservatif (≤2R)' },
  { value: 'balanced', label: 'Seimbang (2.5–3.5R)' },
  { value: 'runner', label: 'Runner (≥4R)' },
]

const SORT_OPTIONS: Array<{ value: TradeManagementPresetSort; label: string }> = [
  { value: 'recommended', label: 'Rekomendasi' },
  { value: 'popular', label: 'Populer' },
  { value: 'winrate', label: 'Winrate' },
  { value: 'total_r', label: 'Total R' },
]

const EASE_OUT = [0.23, 1, 0.32, 1] as const

export function TradeManagementPresetsModal(props: TradeManagementPresetsModalProps) {
  if (!props.open) return null
  return <TradeManagementPresetsModalInner {...props} />
}

function TradeManagementPresetsModalInner({
  open,
  onClose,
  currentHash,
  initialScope,
  onApply,
  asPage = false,
  onBack,
  backLabel = 'Kembali',
}: TradeManagementPresetsModalProps) {
  const reduceMotion = useReducedMotion()
  const [symbol, setSymbol] = useState(initialScope?.symbol ?? '')
  const [cycleKey, setCycleKey] = useState(
    initialScope?.htf && initialScope?.ltf ? `${initialScope.htf}|${initialScope.ltf}` : '',
  )
  const [style, setStyle] = useState<TradeManagementPresetStyle>('all')
  const [sort, setSort] = useState<TradeManagementPresetSort>('recommended')
  const [page, setPage] = useState(1)
  const [expandedHash, setExpandedHash] = useState<string | null>(null)
  const [filterOpen, setFilterOpen] = useState(false)

  const [htf, ltf] = useMemo(() => {
    if (!cycleKey) return ['', '']
    const parts = cycleKey.split('|')
    return [parts[0] ?? '', parts[1] ?? '']
  }, [cycleKey])

  const query = useMemo(
    () => ({
      page,
      per_page: 10,
      symbol: symbol || undefined,
      htf: htf || undefined,
      ltf: ltf || undefined,
      style,
      sort,
      qualified_only: false,
      current_hash: currentHash,
    }),
    [page, symbol, htf, ltf, style, sort, currentHash],
  )

  const { data, isLoading, isFetching, isError, refetch } = useTradeManagementPresets(query, open)
  const payload = data?.data
  const meta = data?.meta
  const items = payload?.items ?? (isError ? fallbackOfficialPresetItems() : [])
  const currentConfig = payload?.current_config
  const scopeResolved = payload?.scope_resolved
  const filterSymbols = payload?.filters?.symbols ?? []
  const filterCycles = payload?.filters?.cycles ?? []

  const totalItems = meta?.total_items ?? meta?.total ?? items.length
  const totalPages = Math.max(1, meta?.total_pages ?? 1)
  const currentPage = meta?.current_page ?? meta?.page ?? page

  const resetFilters = () => {
    setSymbol('')
    setCycleKey('')
    setStyle('all')
    setSort('recommended')
    setPage(1)
  }

  const currentTotalR = currentConfig ? resolvePresetTotalR(currentConfig) : 0

  const selectedCycleLabel = useMemo(() => {
    if (!cycleKey) return ''
    const matched = filterCycles.find((c) => `${c.htf}|${c.ltf}` === cycleKey)
    if (matched) return matched.label
    return htf && ltf ? `${htf} · ${ltf}` : cycleKey
  }, [cycleKey, filterCycles, htf, ltf])

  const selectedStyleLabel = STYLE_OPTIONS.find((opt) => opt.value === style)?.label ?? ''
  const selectedSortLabel = SORT_OPTIONS.find((opt) => opt.value === sort)?.label ?? ''

  const activeFilterCount =
    (symbol ? 1 : 0) +
    (cycleKey ? 1 : 0) +
    (style !== 'all' ? 1 : 0) +
    (sort !== 'recommended' ? 1 : 0)

  const filterFormFields = (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="block text-[11px] font-medium text-muted-foreground">Pair</span>
          <Select
            aria-label="Filter Pair"
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value)
              setPage(1)
            }}
            className="h-9 w-full rounded-lg px-2.5 text-xs"
          >
            <option value="">Semua Pair</option>
            {filterSymbols.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </label>

        <label className="space-y-1.5">
          <span className="block text-[11px] font-medium text-muted-foreground">Time Cycle</span>
          <Select
            aria-label="Filter Time Cycle"
            value={cycleKey}
            onChange={(e) => {
              setCycleKey(e.target.value)
              setPage(1)
            }}
            className="h-9 w-full rounded-lg px-2.5 text-xs"
          >
            <option value="">Semua Time Cycle</option>
            {filterCycles.map((c) => (
              <option key={`${c.htf}|${c.ltf}`} value={`${c.htf}|${c.ltf}`}>
                {c.label}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {/* Pilihan Gaya (grid seragam agar tombol sejajar rapi) */}
      <div className="space-y-1.5 border-t border-border/60 pt-3">
        <span className="block text-[11px] font-medium text-muted-foreground">Gaya Trading</span>
        <div
          role="group"
          aria-label="Filter gaya trading"
          className="grid grid-cols-2 gap-1.5 sm:grid-cols-3"
        >
          {STYLE_OPTIONS.map((opt) => {
            const active = style === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setStyle(opt.value)
                  setPage(1)
                }}
                className={cn(
                  'min-h-[36px] rounded-lg border px-2.5 text-center text-[11.5px] font-medium transition-[background-color,border-color,color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Pengurutan (grid 2x2 di mobile, 4 kolom di tablet/desktop) */}
      <div className="space-y-1.5 border-t border-border/60 pt-3">
        <span className="block text-[11px] font-medium text-muted-foreground">Urutkan</span>
        <div
          role="group"
          aria-label="Urutkan daftar setelan"
          className="grid grid-cols-2 gap-1 rounded-xl border border-border/80 bg-muted/40 p-1 sm:grid-cols-4"
        >
          {SORT_OPTIONS.map((opt) => {
            const active = sort === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setSort(opt.value)
                  setPage(1)
                }}
                className={cn(
                  'min-h-[34px] rounded-lg px-2 text-center text-[11.5px] font-medium transition-[background-color,color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Tombol Aksi Filter */}
      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={activeFilterCount === 0}
          onClick={resetFilters}
          className="h-9 px-3 text-xs text-muted-foreground hover:text-foreground"
        >
          Reset
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => setFilterOpen(false)}
          className="h-9 px-4 text-xs font-semibold"
        >
          Terapkan Filter
        </Button>
      </div>
    </div>
  )

  const content = (
    <>
      {/* 1. Banner Ringkasan Setelan Aktif Pengguna */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/30 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <Trophy className="h-3.5 w-3.5 shrink-0 text-foreground" aria-hidden="true" />
          {currentConfig ? (
            <p className="text-foreground tabular-nums">
              <span className="font-semibold">Setelan Anda:</span> Peringkat{' '}
              <span className="font-bold">
                #{currentConfig.rank} dari {currentConfig.total_ranked}
              </span>
              {currentConfig.total_trades > 0 ? (
                <>
                  {' · '}
                  <span className="font-semibold">{fmtWinRate(currentConfig.win_rate)} WR</span>
                  {' · '}
                  <span
                    className={cn(
                      'font-semibold',
                      currentTotalR > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : currentTotalR < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-muted-foreground',
                    )}
                  >
                    {fmtTotalR(currentTotalR)}
                  </span>{' '}
                  <span className="text-muted-foreground">({currentConfig.total_trades} trade)</span>
                </>
              ) : (
                <span className="text-muted-foreground"> · Belum ada histori trade</span>
              )}
            </p>
          ) : (
            <p className="text-muted-foreground">
              <span className="font-semibold text-foreground">Setelan Custom baru</span> — belum
              tercatat di statistik komunitas pada filter ini.
            </p>
          )}
        </div>
        {scopeResolved?.fallback_used && scopeResolved.fallback_label && (
          <span className="rounded-md border border-border bg-background px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
            Menampilkan {scopeResolved.fallback_label}
          </span>
        )}
      </div>

      {/* 2. Bar Filter Ringkas + Chip Aktif */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={filterOpen || activeFilterCount > 0 ? 'default' : 'outline'}
              onClick={() => setFilterOpen((prev) => !prev)}
              aria-expanded={filterOpen}
              className="h-9 gap-1.5 rounded-lg px-3 text-xs font-semibold"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Filter</span>
              {activeFilterCount > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-background/20 px-1 font-mono text-[10px] font-bold tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </Button>

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-9 items-center rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
              >
                Reset
              </button>
            )}
          </div>

          <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
            {totalItems > 0 ? `${totalItems} setelan` : 'Memuat…'}
          </span>
        </div>

        {/* Chip ringkasan filter aktif agar mudah dibaca & dicabut satu per satu */}
        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {symbol && (
              <button
                type="button"
                onClick={() => {
                  setSymbol('')
                  setPage(1)
                }}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
              >
                <span>Pair: {symbol}</span>
                <X className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              </button>
            )}
            {cycleKey && (
              <button
                type="button"
                onClick={() => {
                  setCycleKey('')
                  setPage(1)
                }}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
              >
                <span>Cycle: {selectedCycleLabel}</span>
                <X className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              </button>
            )}
            {style !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  setStyle('all')
                  setPage(1)
                }}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
              >
                <span>Gaya: {selectedStyleLabel}</span>
                <X className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              </button>
            )}
            {sort !== 'recommended' && (
              <button
                type="button"
                onClick={() => {
                  setSort('recommended')
                  setPage(1)
                }}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
              >
                <span>Urut: {selectedSortLabel}</span>
                <X className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {/* Mode Drawer (Desktop): panel filter inline yang mulus agar tidak terjadi nested drawer */}
        {!asPage && (
          <AnimatePresence initial={false}>
            {filterOpen && (
              <motion.div
                key="inline-filter-panel"
                initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                transition={{ duration: 0.18, ease: EASE_OUT }}
                className="overflow-hidden"
              >
                <div className="rounded-xl border border-border/80 bg-card p-3.5">
                  {filterFormFields}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </div>

      {/* 3. Daftar Setelan */}
      {isError && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs text-muted-foreground">
          <span>Gagal memuat daftar lengkap dari server.</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void refetch()} className="h-7 gap-1 text-[11px]">
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Coba lagi
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-secondary/20 px-4 py-8 text-center">
          <p className="text-xs font-semibold text-foreground">
            Belum ada setelan yang cocok dengan filter ini
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Coba ubah filter gaya atau tampilkan semua pair &amp; time cycle.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={resetFilters} className="mt-3 h-8 text-xs">
            Reset Filter
          </Button>
        </div>
      ) : (
        <div className={cn('space-y-2', isFetching && 'opacity-75 transition-opacity duration-150')}>
          {items.map((item) => {
            const active = item.trade_mgmt_hash === currentHash
            const expanded = expandedHash === item.trade_mgmt_hash
            const chips = buildPresetChips(item.target_rr, item.sl_rules, item.partial_rules)
            const hasTrades = item.total_trades > 0
            const totalR = resolvePresetTotalR(item)
            const accountSummary =
              item.active_account_count > 0
                ? `${item.active_account_count.toLocaleString('id-ID')} akun aktif`
                : `${item.unique_account_count.toLocaleString('id-ID')} akun`

            return (
              <div
                key={item.trade_mgmt_hash}
                className={cn(
                  'overflow-hidden rounded-xl border bg-card transition-[border-color,background-color] duration-150 ease-out',
                  active ? 'border-foreground bg-secondary/15' : 'border-border/80',
                )}
              >
                <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
                  {/* Kiri: Peringkat + Identitas Preset (nama resmi atau deretan chip) */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    {item.is_official ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex h-5 min-w-[26px] items-center justify-center rounded-md border border-border bg-secondary/55 px-1.5 font-mono text-[10.5px] font-bold text-foreground tabular-nums">
                            #{item.rank}
                          </span>
                          <span className="truncate text-xs font-semibold text-foreground">
                            {item.label}
                          </span>
                          <span className="inline-flex items-center gap-0.5 rounded-md border border-border bg-secondary/50 px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                            <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                            Resmi ILA
                          </span>
                          {!item.is_qualified && hasTrades && (
                            <span
                              title="Minimal 15 trade dari 2 akun berbeda untuk masuk peringkat utama."
                              className="rounded-md border border-border/80 bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                            >
                              Data terbatas
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          {chips.map((chip, idx) => (
                            <span
                              key={`${chip.tone}-${idx}`}
                              className={cn(
                                'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none tabular-nums',
                                PRESET_CHIP_TONE_CLASS[chip.tone],
                              )}
                            >
                              {chip.label}
                            </span>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex h-5 min-w-[26px] items-center justify-center rounded-md border border-border bg-secondary/55 px-1.5 font-mono text-[10.5px] font-bold text-foreground tabular-nums">
                          #{item.rank}
                        </span>
                        {chips.map((chip, idx) => (
                          <span
                            key={`${chip.tone}-${idx}`}
                            className={cn(
                              'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-medium leading-none tabular-nums',
                              PRESET_CHIP_TONE_CLASS[chip.tone],
                            )}
                          >
                            {chip.label}
                          </span>
                        ))}
                        {!item.is_qualified && hasTrades && (
                          <span
                            title="Minimal 15 trade dari 2 akun berbeda untuk masuk peringkat utama."
                            className="rounded-md border border-border/80 bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                          >
                            Data terbatas
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Kanan: Metrik + Aksi */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-2.5 sm:flex-nowrap sm:justify-end sm:border-t-0 sm:pt-0">
                    <div className="text-left tabular-nums sm:text-right">
                      {hasTrades ? (
                        <>
                          <div className="flex items-baseline gap-1.5 text-xs sm:justify-end">
                            <span className="font-bold text-foreground">
                              {fmtWinRate(item.win_rate)} WR
                            </span>
                            <span className="text-muted-foreground">·</span>
                            <span
                              className={cn(
                                'font-semibold',
                                totalR > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : totalR < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {fmtTotalR(totalR)}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-muted-foreground">
                            {item.total_trades.toLocaleString('id-ID')} trade · {accountSummary}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-[11px] font-medium text-foreground">Rekomendasi Awal</p>
                          <p className="text-[10.5px] text-muted-foreground">
                            {item.active_account_count > 0
                              ? `${item.active_account_count} akun aktif`
                              : 'Belum ada histori trade'}
                          </p>
                        </>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedHash((prev) =>
                            prev === item.trade_mgmt_hash ? null : item.trade_mgmt_hash,
                          )
                        }
                        className="h-9 gap-1 px-2.5 text-[11px] transition-[transform,background-color] duration-150 ease-out active:scale-[0.98] sm:h-8"
                      >
                        <span>Detail</span>
                        {expanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant={active ? 'outline' : 'default'}
                        disabled={active}
                        aria-label={active ? `${item.label} sedang dipakai` : `Terapkan ${item.label}`}
                        onClick={() =>
                          onApply({
                            targetRR: item.target_rr,
                            slRules: item.sl_rules.map((r) => ({ ...r })),
                            partialRules: item.partial_rules.map((r) => ({ ...r })),
                          })
                        }
                        className="h-9 gap-1 px-3 text-[11px] font-semibold transition-[transform,background-color] duration-150 ease-out active:scale-[0.98] disabled:opacity-75 sm:h-8"
                      >
                        {active ? (
                          <>
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Dipakai</span>
                          </>
                        ) : (
                          'Terapkan'
                        )}
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Inline Detail Preview */}
                <AnimatePresence initial={false}>
                  {expanded && (
                    <motion.div
                      initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                      transition={{ duration: 0.18, ease: EASE_OUT }}
                      className="overflow-hidden border-t border-border/60 bg-secondary/20"
                    >
                      <div className="space-y-2.5 p-3">
                        {hasTrades && (
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground tabular-nums">
                            <span>
                              Menang:{' '}
                              <strong className="text-emerald-600 dark:text-emerald-400">
                                {item.win_trades}
                              </strong>
                            </span>
                            <span>
                              Break Even:{' '}
                              <strong className="text-foreground">{item.breakeven_trades}</strong>
                            </span>
                            <span>
                              Kalah:{' '}
                              <strong className="text-rose-600 dark:text-rose-400">
                                {item.loss_trades}
                              </strong>
                            </span>
                          </div>
                        )}
                        <TradeManagementTimeline
                          embedded
                          targetRR={item.target_rr}
                          slRules={item.sl_rules}
                          partialRules={item.partial_rules}
                        />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )
          })}
        </div>
      )}

      {/* 4. Pagination */}
      {totalItems > 0 && totalPages > 1 && (
        <Pagination
          page={currentPage}
          totalPages={totalPages}
          shown={items.length}
          total={totalItems}
          unit="setelan"
          onPageChange={(next) => {
            setPage(next)
            setExpandedHash(null)
          }}
          disabled={isFetching}
        />
      )}
    </>
  )

  if (asPage) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4 pb-6">
        <MobileSubpageHeader
          backLabel={backLabel}
          onBack={onBack ?? onClose}
          title="Setelan Populer Komunitas"
          description="Bandingkan hasil trade real komunitas berdasarkan Target RR, Move SL, dan Partial Close."
        />
        <div className="space-y-4">{content}</div>

        {/* Drawer Filter (satu lapis di atas halaman, bebas nested drawer) */}
        <Drawer
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          size="md"
          title="Filter & Urutkan Setelan"
          description="Saring setelan komunitas berdasarkan pair, time cycle, gaya, dan urutan."
        >
          {filterFormFields}
        </Drawer>
      </div>
    )
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      size="xl"
      title="Setelan Populer Komunitas"
      description="Bandingkan hasil trade real komunitas berdasarkan Target RR, Move SL, dan Partial Close."
      bodyClassName="space-y-4"
    >
      {content}
    </Drawer>
  )
}
