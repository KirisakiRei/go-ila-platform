import { useContext, useMemo, useState } from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import { ArrowRight, Check, RefreshCw, Sparkles } from 'lucide-react'
import { Button, Skeleton } from '@/components/ui'
import {
  buildPresetChips,
  computeTradeManagementHash,
  fallbackOfficialPresetItems,
  fmtTotalR,
  fmtWinRate,
  PRESET_CHIP_TONE_CLASS,
  resolvePresetTotalR,
} from '@/features/accounts/lib/trade-management-hash'
import { TradeManagementPresetsModal } from '@/features/accounts/components/TradeManagementPresetsModal'
import { useTradeManagementPresets } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type {
  PartialCloseRule,
  SLMoveRule,
  TradeManagementPresetItem,
} from '@/types/api'

export type PresetContextScope = {
  symbol?: string
  htf?: string
  ltf?: string
}

type PopularPresetsShelfProps = {
  targetRR: number | null
  slRules: SLMoveRule[]
  partialRules: PartialCloseRule[]
  onApply: (preset: {
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }) => void
  contextScope?: PresetContextScope
  compact?: boolean
  /** Override opsional tombol "Lihat Semua" (mis. navigasi ke halaman khusus di mobile/tablet). */
  onOpenAll?: () => void
}

function PopularPresetsShelfInner({
  targetRR,
  slRules,
  partialRules,
  onApply,
  contextScope,
  compact,
  onOpenAll,
  hasQueryClient,
}: PopularPresetsShelfProps & { hasQueryClient: boolean }) {
  const [modalOpen, setModalOpen] = useState(false)
  const [appliedHash, setAppliedHash] = useState<string | null>(null)

  const currentHash = useMemo(
    () => computeTradeManagementHash(targetRR, slRules, partialRules),
    [targetRR, slRules, partialRules],
  )

  const handleApply = (preset: {
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }) => {
    setAppliedHash(computeTradeManagementHash(preset.targetRR, preset.slRules, preset.partialRules))
    onApply(preset)
  }

  const showDraftNotice = appliedHash !== null && appliedHash === currentHash

  const fallbackItems = useMemo(() => fallbackOfficialPresetItems(), [])

  const shelfQuery = useMemo(
    () => ({
      page: 1,
      per_page: 3,
      symbol: contextScope?.symbol,
      htf: contextScope?.htf,
      ltf: contextScope?.ltf,
      sort: 'recommended' as const,
      qualified_only: true as const,
      current_hash: currentHash,
    }),
    [contextScope?.symbol, contextScope?.htf, contextScope?.ltf, currentHash],
  )

  return (
    <PopularPresetsShelfContent
      shelfQuery={shelfQuery}
      currentHash={currentHash}
      fallbackItems={fallbackItems}
      targetRR={targetRR}
      slRules={slRules}
      partialRules={partialRules}
      onApply={handleApply}
      showDraftNotice={showDraftNotice}
      contextScope={contextScope}
      compact={compact}
      hasQueryClient={hasQueryClient}
      modalOpen={modalOpen}
      onOpenModal={() => {
        if (onOpenAll) {
          onOpenAll()
          return
        }
        setModalOpen(true)
      }}
      onCloseModal={() => setModalOpen(false)}
    />
  )
}

function PopularPresetsShelfContent({
  shelfQuery,
  currentHash,
  fallbackItems,
  targetRR,
  slRules,
  partialRules,
  onApply,
  showDraftNotice,
  contextScope,
  compact,
  hasQueryClient,
  modalOpen,
  onOpenModal,
  onCloseModal,
}: {
  shelfQuery: {
    page: number
    per_page: number
    symbol?: string
    htf?: string
    ltf?: string
    sort: 'recommended'
    qualified_only: true
    current_hash: string
  }
  currentHash: string
  fallbackItems: TradeManagementPresetItem[]
  targetRR: number | null
  slRules: SLMoveRule[]
  partialRules: PartialCloseRule[]
  onApply: PopularPresetsShelfProps['onApply']
  showDraftNotice: boolean
  contextScope?: PresetContextScope
  compact?: boolean
  hasQueryClient: boolean
  modalOpen: boolean
  onOpenModal: () => void
  onCloseModal: () => void
}) {
  if (hasQueryClient) {
    return (
      <PopularPresetsShelfConnected
        shelfQuery={shelfQuery}
        currentHash={currentHash}
        fallbackItems={fallbackItems}
        targetRR={targetRR}
        slRules={slRules}
        partialRules={partialRules}
        onApply={onApply}
        showDraftNotice={showDraftNotice}
        contextScope={contextScope}
        compact={compact}
        modalOpen={modalOpen}
        onOpenModal={onOpenModal}
        onCloseModal={onCloseModal}
      />
    )
  }

  return (
    <ShelfView
      items={fallbackItems}
      currentHash={currentHash}
      isLoading={false}
      isError={false}
      scopeLabel={undefined}
      onRetry={undefined}
      onApply={onApply}
      showDraftNotice={showDraftNotice}
      onOpenModal={undefined}
      compact={compact}
    />
  )
}

function PopularPresetsShelfConnected({
  shelfQuery,
  currentHash,
  fallbackItems,
  targetRR,
  slRules,
  partialRules,
  onApply,
  showDraftNotice,
  contextScope,
  compact,
  modalOpen,
  onOpenModal,
  onCloseModal,
}: {
  shelfQuery: {
    page: number
    per_page: number
    symbol?: string
    htf?: string
    ltf?: string
    sort: 'recommended'
    qualified_only: true
    current_hash: string
  }
  currentHash: string
  fallbackItems: TradeManagementPresetItem[]
  targetRR: number | null
  slRules: SLMoveRule[]
  partialRules: PartialCloseRule[]
  onApply: PopularPresetsShelfProps['onApply']
  showDraftNotice: boolean
  contextScope?: PresetContextScope
  compact?: boolean
  modalOpen: boolean
  onOpenModal: () => void
  onCloseModal: () => void
}) {
  const { data, isLoading, isError, refetch } = useTradeManagementPresets(shelfQuery, true)
  const items = data?.data?.items && data.data.items.length > 0 ? data.data.items : fallbackItems
  const scopeResolved = data?.data?.scope_resolved
  const scopeLabel =
    contextScope?.symbol && contextScope?.htf && contextScope?.ltf
      ? scopeResolved?.fallback_used
        ? scopeResolved.fallback_label
        : `Data ${contextScope.symbol} · ${contextScope.htf}–${contextScope.ltf}`
      : scopeResolved?.fallback_used
        ? scopeResolved.fallback_label
        : undefined

  return (
    <>
      <ShelfView
        items={items}
        currentHash={currentHash}
        isLoading={isLoading && !data}
        isError={isError && !data}
        scopeLabel={scopeLabel}
        onRetry={() => void refetch()}
        onApply={onApply}
        showDraftNotice={showDraftNotice}
        onOpenModal={onOpenModal}
        compact={compact}
      />
      <TradeManagementPresetsModal
        open={modalOpen}
        onClose={onCloseModal}
        currentHash={currentHash}
        targetRR={targetRR}
        slRules={slRules}
        partialRules={partialRules}
        initialScope={contextScope}
        onApply={(preset) => {
          onApply(preset)
          onCloseModal()
        }}
      />
    </>
  )
}

function ShelfView({
  items,
  currentHash,
  isLoading,
  isError,
  scopeLabel,
  onRetry,
  onApply,
  showDraftNotice,
  onOpenModal,
  compact,
}: {
  items: TradeManagementPresetItem[]
  currentHash: string
  isLoading: boolean
  isError: boolean
  scopeLabel?: string
  onRetry?: () => void
  onApply: PopularPresetsShelfProps['onApply']
  showDraftNotice: boolean
  onOpenModal?: () => void
  compact?: boolean
}) {
  const isCustom = !items.some((item) => item.trade_mgmt_hash === currentHash)

  return (
    <div className="space-y-2.5">
      {/* Sub-header rak: label konteks + status Custom + Lihat Semua */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-foreground">Setelan Populer</span>
          {scopeLabel && (
            <span className="rounded-md border border-border/80 bg-secondary/45 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {scopeLabel}
            </span>
          )}
          {isCustom && !isLoading && (
            <span className="rounded-md border border-border bg-secondary/60 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
              Custom
            </span>
          )}
        </div>

        {onOpenModal && (
          <button
            type="button"
            onClick={onOpenModal}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 text-[11px] font-semibold text-foreground transition-[transform,color] duration-150 ease-out hover:text-foreground/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] sm:min-h-[30px]"
          >
            <span>Lihat Semua</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>

      {showDraftNotice && (
        <p role="status" aria-live="polite" className="text-[11px] text-muted-foreground">
          Setelan diterapkan ke form. Klik Simpan untuk mengaktifkannya.
        </p>
      )}

      {isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-3 py-2 text-[11px] text-muted-foreground">
          <span>Statistik komunitas gagal dimuat. Menampilkan setelan resmi ILA.</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Coba lagi
            </button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="flex gap-2.5 overflow-hidden md:grid md:grid-cols-3 md:gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton
              key={i}
              className="h-[154px] w-[84%] shrink-0 rounded-xl sm:w-[62%] md:w-auto"
            />
          ))}
        </div>
      ) : (
        <div
          role="list"
          aria-label="Rekomendasi setelan populer Trade Management"
          className={cn(
            'flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-1.5 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
            'md:mx-0 md:grid md:grid-cols-3 md:gap-3 md:overflow-visible md:px-0 md:pb-0',
          )}
        >
          {items.slice(0, 3).map((item) => {
            const active = item.trade_mgmt_hash === currentHash
            const chips = buildPresetChips(item.target_rr, item.sl_rules, item.partial_rules)
            const maxVisibleChips = 3
            const visibleChips = chips.slice(0, maxVisibleChips)
            const extraChips = chips.length - visibleChips.length
            const hasRealTrades = item.total_trades > 0
            const totalR = resolvePresetTotalR(item)
            const accountSummary =
              item.active_account_count > 0
                ? `${item.active_account_count.toLocaleString('id-ID')} akun aktif`
                : `${item.unique_account_count.toLocaleString('id-ID')} akun`

            return (
              <div
                key={item.trade_mgmt_hash}
                role="listitem"
                className={cn(
                  'flex w-[84%] shrink-0 snap-start flex-col justify-between rounded-xl border bg-card p-3 transition-[border-color,box-shadow,background-color] duration-150 ease-out sm:w-[62%] md:w-auto',
                  compact ? 'p-2.5' : 'p-3',
                  active
                    ? 'border-foreground bg-secondary/20 ring-1 ring-foreground/20'
                    : 'border-border/80 hover:border-foreground/30',
                )}
              >
                <div className="space-y-2">
                  {/* Baris Atas: Badge peringkat / Resmi ILA */}
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none',
                        item.is_qualified && item.rank === 1
                          ? 'border-foreground/25 bg-foreground text-background'
                          : item.is_official && !item.is_qualified
                            ? 'border-border bg-secondary/65 text-foreground'
                            : 'border-border/80 bg-secondary/45 text-muted-foreground',
                      )}
                    >
                      {item.is_official && !item.is_qualified && (
                        <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                      )}
                      {item.badge}
                    </span>
                    {item.scope_hint && (
                      <span className="truncate text-[10px] text-muted-foreground">
                        {item.scope_hint}
                      </span>
                    )}
                  </div>

                  {/* Judul Ringkas hanya untuk preset resmi ILA; preset komunitas langsung tampilkan chips */}
                  {item.is_official && (
                    <p
                      title={item.hint || item.label}
                      className="truncate text-xs font-semibold tracking-tight text-foreground"
                    >
                      {item.label}
                    </p>
                  )}

                  {/* Chip Parameter */}
                  <div className="flex flex-wrap items-center gap-1">
                    {visibleChips.map((chip, idx) => (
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
                    {extraChips > 0 && (
                      <span className="inline-flex items-center rounded border border-border bg-secondary/50 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-muted-foreground tabular-nums">
                        +{extraChips}
                      </span>
                    )}
                  </div>
                </div>

                {/* Statistik + Tombol Terapkan */}
                <div className="mt-3 space-y-2 border-t border-border/60 pt-2.5">
                  {hasRealTrades ? (
                    <div className="space-y-0.5 tabular-nums">
                      <div className="flex items-baseline gap-1.5 text-xs">
                        <span className="font-bold text-foreground">{fmtWinRate(item.win_rate)} WR</span>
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
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      <p className="text-[11px] font-medium text-foreground">
                        {item.is_official ? 'Rekomendasi Awal' : 'Belum cukup data'}
                      </p>
                      <p className="truncate text-[10.5px] text-muted-foreground">
                        {item.active_account_count > 0
                          ? `${item.active_account_count} akun aktif`
                          : item.hint || 'Menunggu histori trade real'}
                      </p>
                    </div>
                  )}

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
                    className="h-9 w-full gap-1 text-[11px] font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.98] disabled:opacity-75 sm:h-8"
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
            )
          })}
        </div>
      )}
    </div>
  )
}

export function PopularPresetsShelf(props: PopularPresetsShelfProps) {
  const queryClient = useContext(QueryClientContext)
  return <PopularPresetsShelfInner {...props} hasQueryClient={Boolean(queryClient)} />
}
