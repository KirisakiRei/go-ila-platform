import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Layers,
  Lock,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { Alert, Badge, Button, Drawer, MobileSubpageHeader, Skeleton, Switch } from '@/components/ui'
import {
  TradeManagementSection,
  normalizeAccountPartialRules,
  normalizeAccountSLRules,
  normalizeAccountTargetRR,
  validateTradeManagement,
} from '@/features/accounts/components/TradeManagementSection'
import { buildPresetChips, type PresetChip } from '@/features/accounts/lib/trade-management-hash'
import {
  BIAS_FILTER_META,
  HTF_TYPE_FILTER_META,
  describeCycleFilterImpact,
  hasCustomCycleFilter,
  normalizeBiasFilter,
  normalizeHTFTypeFilter,
} from '@/features/signals/lib/cycle-filter'
import { getCycleBadge } from '@/features/signals/lib/status'
import {
  useAccounts,
  useSetPairTimeframeTradeManagement,
  useSetStrategySwitch,
  useSetTimeframeSwitch,
  useStrategySwitchMatrix,
  useTimeframeSwitchMatrix,
} from '@/lib/queries'
import { cn } from '@/lib/utils'
import type {
  BrokerAccount,
  CycleBiasFilter,
  CycleHTFTypeFilter,
  PartialCloseRule,
  SLMoveRule,
  StrategyVersion,
  TimeframeSwitchAccount,
  TimeframeSwitchItem,
} from '@/types/api'

type Metode = 'ila-2.0' | 'ila-3.0'

type EditingCycleTarget = {
  accountId: string
  accountLabel: string
  isVirtualWatch: boolean
  strategy: Metode
  htf: string
  ltf: string
  cycleLabel: string
}

const METODE_LABEL: Record<Metode, string> = {
  'ila-2.0': 'ILA 2.0',
  'ila-3.0': 'ILA 3.0',
}

const TM_CHIP_TONE_CLASS: Record<PresetChip['tone'], string> = {
  tp: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  sl: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  partial: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300',
}

function normTF(tf: string): string {
  const n = (tf || '').toUpperCase().replace(/[\s\-_]+/g, '')
  switch (n) {
    case 'D':
    case 'D1':
    case '1D':
      return 'D'
    case 'W':
    case 'W1':
    case '1W':
      return 'W'
    case '4H':
    case 'H4':
      return 'H4'
    case '1H':
    case 'H1':
      return 'H1'
    case '15M':
    case 'M15':
      return 'M15'
    case '5M':
    case 'M5':
      return 'M5'
    case '1M':
    case 'M1':
      return 'M1'
    default:
      return n
  }
}

/**
 * PengaturanPairModal (Drawer 2-View) menyatukan saklar metode, toggle Pantau &
 * Eksekusi per Time Cycle, serta sub-panel Advanced (Filter Bias, Tipe HTF, dan
 * override Trade Management) tanpa modal bertumpuk.
 *
 * Desktop: Slide-over dari kanan. Mobile: Bottom sheet dengan handle bar.
 */
export type CycleAppliedPreset = {
  accountId: string
  strategy: Metode
  htf: string
  ltf: string
  targetRR: number | null
  slRules: SLMoveRule[]
  partialRules: PartialCloseRule[]
}

export function PengaturanPairModal({
  open,
  onClose,
  symbol,
  initialStrategy,
  adaIla3,
  ila3UnderDev = false,
  ila3TierLocked = false,
  accountId,
  accountLabel,
  initialCycle,
  asPage = false,
  onBack,
  backLabel = 'Kembali',
  appliedCyclePreset = null,
  onConsumeAppliedCyclePreset,
  onOpenCommunityPresets,
}: {
  open: boolean
  onClose: () => void
  symbol: string
  initialStrategy: Metode
  adaIla3: boolean
  ila3UnderDev?: boolean
  ila3TierLocked?: boolean
  /** Jika diisi, drawer hanya menampilkan konfigurasi satu akun tersebut (mode tab Akun Broker). */
  accountId?: string
  /** Nama akun (dipakai di judul drawer saat `accountId` diisi). */
  accountLabel?: string
  /** Jika diisi, drawer langsung membuka sub-panel Advanced untuk cycle tersebut (mis. dari chip filter). */
  initialCycle?: { htf: string; ltf: string } | null
  /** Render View 1 sebagai halaman penuh (khusus mobile/tablet); Advanced tetap dibuka sebagai Drawer tunggal. */
  asPage?: boolean
  onBack?: () => void
  backLabel?: string
  /** Draft preset yang baru dipilih dari halaman Setelan Populer Komunitas untuk cycle tertentu. */
  appliedCyclePreset?: CycleAppliedPreset | null
  onConsumeAppliedCyclePreset?: () => void
  /** Handler opsional untuk membuka halaman Setelan Populer Komunitas (menghindari nested drawer). */
  onOpenCommunityPresets?: (ctx: {
    accountId: string
    strategy: Metode
    symbol: string
    htf: string
    ltf: string
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }) => void
}) {
  const [selectedTab, setSelectedTab] = useState<Metode | null>(null)
  const [manualEditing, setManualEditing] = useState<EditingCycleTarget | null>(null)
  const [dismissedCycleKey, setDismissedCycleKey] = useState<string | null>(null)
  const [expandedAccounts, setExpandedAccounts] = useState<Record<string, boolean>>({})
  const initialCycleKey = initialCycle ? `${normTF(initialCycle.htf)}|${normTF(initialCycle.ltf)}` : null
  const ila3Selectable = adaIla3 && !ila3UnderDev
  const tab: Metode = !ila3Selectable ? 'ila-2.0' : (selectedTab ?? initialStrategy)

  const handleClose = () => {
    setSelectedTab(null)
    setManualEditing(null)
    setDismissedCycleKey(null)
    setExpandedAccounts({})
    onClose()
  }

  const {
    data: stratMatrix,
    isLoading: loadingStrat,
    isError: errorStrat,
  } = useStrategySwitchMatrix(open ? symbol : null)
  const {
    data: tfMatrix,
    isLoading: loadingTf,
    isError: errorTf,
  } = useTimeframeSwitchMatrix(open ? symbol : null)

  const ubahMetode = useSetStrategySwitch(symbol)
  const ubahTf = useSetTimeframeSwitch(symbol)
  const mutasiError = ubahTf.error ?? ubahMetode.error

  const tabs: Metode[] =
    ila3Selectable || ila3UnderDev || ila3TierLocked ? ['ila-2.0', 'ila-3.0'] : ['ila-2.0']
  const allAccounts = useMemo(() => stratMatrix?.accounts ?? [], [stratMatrix])
  const accounts = useMemo(
    () => (accountId ? allAccounts.filter((a) => a.account_id === accountId) : allAccounts),
    [accountId, allAccounts],
  )
  const tfGroup = tfMatrix?.groups?.find((g) => g.strategy === tab)
  const autoAllowed = Boolean(tfMatrix?.auto_allowed)
  const isSingleAccount = Boolean(accountId)
  const isMultiAccount = accounts.length > 1
  const isWatchOnlyScope =
    !isSingleAccount && accounts.length === 1 && accounts[0]?.broker_type === 'watch'

  // Ringkasan status per akun pada tab metode aktif agar di mode multi-broker
  // akun yang aktif Eksekusi/Pantau selalu terlihat paling atas tanpa scroll.
  const accountEntries = useMemo(() => {
    const entries = accounts.map((account, originalIndex) => {
      const metodeNyala = Boolean(account.strategies[tab])
      const tfAccount = tfGroup?.accounts.find((a) => a.account_id === account.account_id)
      const pairDiizinkan = tfAccount?.pair_allowed !== false
      const pairs = metodeNyala && tfAccount ? tfAccount.pairs : []
      const watchCount = pairs.filter((p) => p.watch).length
      const autoCount =
        autoAllowed && pairDiizinkan ? pairs.filter((p) => p.watch && p.auto).length : 0
      const priority = autoCount > 0 ? 0 : watchCount > 0 ? 1 : metodeNyala ? 2 : 3
      return {
        account,
        tfAccount,
        metodeNyala,
        pairDiizinkan,
        watchCount,
        autoCount,
        priority,
        originalIndex,
      }
    })
    if (entries.length <= 1) return entries
    return entries.sort((a, b) => a.priority - b.priority || a.originalIndex - b.originalIndex)
  }, [accounts, tab, tfGroup, autoAllowed])

  const multiSummary = useMemo(() => {
    let accountsWithAuto = 0
    let accountsWithWatch = 0
    for (const entry of accountEntries) {
      if (entry.autoCount > 0) accountsWithAuto++
      if (entry.watchCount > 0) accountsWithWatch++
    }
    return {
      total: accountEntries.length,
      accountsWithAuto,
      accountsWithWatch,
    }
  }, [accountEntries])

  const toggleAccordion = (accId: string) => {
    setExpandedAccounts((prev) => ({ ...prev, [accId]: !prev[accId] }))
  }

  // Bila dibuka lewat tombol gear pada satu cycle spesifik dan user hanya punya
  // 1 akun (atau mode watch-only), langsung arahkan ke View 2 Advanced cycle tsb.
  const autoInitialTarget = useMemo<EditingCycleTarget | null>(() => {
    if (
      !open ||
      !initialCycle ||
      !initialCycleKey ||
      dismissedCycleKey === initialCycleKey ||
      accounts.length !== 1 ||
      !tfGroup
    ) {
      return null
    }
    const onlyAcc = accounts[0]
    if (!onlyAcc || !onlyAcc.strategies[tab]) return null
    const tfAcc = tfGroup.accounts.find((a) => a.account_id === onlyAcc.account_id)
    if (!tfAcc) return null
    const matched = tfAcc.pairs.find(
      (p) => normTF(p.htf) === normTF(initialCycle.htf) && normTF(p.ltf) === normTF(initialCycle.ltf),
    )
    if (!matched) return null
    const cycle = getCycleBadge(tab, matched.htf, matched.ltf)
    const tfLabel = `${matched.htf} · ${matched.ltf}`
    return {
      accountId: onlyAcc.account_id,
      accountLabel: onlyAcc.label || accountLabel || 'Akun Trading',
      isVirtualWatch: onlyAcc.broker_type === 'watch',
      strategy: tab,
      htf: matched.htf,
      ltf: matched.ltf,
      cycleLabel: cycle ? `${cycle} (${tfLabel})` : tfLabel,
    }
  }, [open, initialCycle, initialCycleKey, dismissedCycleKey, accounts, tfGroup, tab, accountLabel])

  // Bila datang kembali dari halaman Setelan Populer Komunitas dengan draft preset untuk cycle tertentu,
  // otomatis buka sub-panel Advanced cycle tersebut dalam kondisi draft siap simpan.
  const presetAutoTarget = useMemo<EditingCycleTarget | null>(() => {
    if (!appliedCyclePreset || !tfMatrix) return null
    const grp = tfMatrix.groups?.find((g) => g.strategy === appliedCyclePreset.strategy)
    const acc = grp?.accounts.find((a) => a.account_id === appliedCyclePreset.accountId)
    if (!acc) return null
    const matched = acc.pairs.find(
      (p) =>
        normTF(p.htf) === normTF(appliedCyclePreset.htf) &&
        normTF(p.ltf) === normTF(appliedCyclePreset.ltf),
    )
    if (!matched) return null
    const stratAcc = accounts.find((a) => a.account_id === acc.account_id)
    const cycle = getCycleBadge(appliedCyclePreset.strategy, matched.htf, matched.ltf)
    const tfLabel = `${matched.htf} · ${matched.ltf}`
    return {
      accountId: acc.account_id,
      accountLabel: acc.label || accountLabel || 'Akun Broker',
      isVirtualWatch: stratAcc?.broker_type === 'watch',
      strategy: appliedCyclePreset.strategy,
      htf: matched.htf,
      ltf: matched.ltf,
      cycleLabel: cycle ? `${cycle} (${tfLabel})` : tfLabel,
    }
  }, [appliedCyclePreset, tfMatrix, accounts, accountLabel])

  const editingCycle = manualEditing ?? presetAutoTarget ?? autoInitialTarget

  const activeEditAccount = useMemo<TimeframeSwitchAccount | undefined>(() => {
    if (!editingCycle || !tfMatrix) return undefined
    const grp = tfMatrix.groups?.find((g) => g.strategy === editingCycle.strategy)
    return grp?.accounts.find((a) => a.account_id === editingCycle.accountId)
  }, [editingCycle, tfMatrix])

  const activeEditPair = useMemo<TimeframeSwitchItem | undefined>(() => {
    if (!editingCycle || !activeEditAccount) return undefined
    return activeEditAccount.pairs.find(
      (p) => p.htf === editingCycle.htf && p.ltf === editingCycle.ltf,
    )
  }, [editingCycle, activeEditAccount])

  const toggleTf = (
    account: { account_id: string; pairs: TimeframeSwitchItem[] },
    strategy: StrategyVersion,
    target: TimeframeSwitchItem,
    perubahan: Partial<TimeframeSwitchItem>,
  ) => {
    const pairs = account.pairs.map((pair) =>
      pair.htf === target.htf && pair.ltf === target.ltf ? { ...pair, ...perubahan } : pair,
    )
    ubahTf.mutate({ accountID: account.account_id, strategy, pairs })
  }

  const exitSubView = () => {
    setManualEditing(null)
    if (appliedCyclePreset) {
      onConsumeAppliedCyclePreset?.()
    }
    if (initialCycleKey) {
      setDismissedCycleKey(initialCycleKey)
    }
  }

  const matchedAppliedPreset =
    appliedCyclePreset &&
    editingCycle &&
    appliedCyclePreset.accountId === editingCycle.accountId &&
    appliedCyclePreset.strategy === editingCycle.strategy &&
    normTF(appliedCyclePreset.htf) === normTF(editingCycle.htf) &&
    normTF(appliedCyclePreset.ltf) === normTF(editingCycle.ltf)
      ? appliedCyclePreset
      : null

  const advancedDrawer =
    editingCycle && activeEditAccount && activeEditPair ? (
      <CycleAdvancedDrawerView
        key={`${editingCycle.accountId}:${symbol}:${editingCycle.strategy}:${activeEditPair.htf}:${activeEditPair.ltf}:${activeEditPair.bias_filter ?? 'both'}:${activeEditPair.htf_type_filter ?? 'both'}:${activeEditPair.has_trade_management_override ? 'ov' : 'def'}:${matchedAppliedPreset ? 'preset' : 'base'}`}
        open={open}
        onClose={asPage ? exitSubView : handleClose}
        onBack={exitSubView}
        symbol={symbol}
        target={editingCycle}
        tfAccount={activeEditAccount}
        pair={activeEditPair}
        ubahTf={ubahTf}
        initialPreset={matchedAppliedPreset}
        onOpenCommunityPresets={onOpenCommunityPresets}
      />
    ) : null

  // Mode Drawer Desktop: View 2 menggantikan View 1 di dalam drawer yang sama.
  if (!asPage && advancedDrawer) {
    return advancedDrawer
  }

  const modalTitle = accountLabel ? `Konfigurasi ${symbol} — ${accountLabel}` : `Pengaturan ${symbol}`
  const modalDescription = isSingleAccount
    ? 'Atur metode, pantauan, filter arah/HTF, dan eksekusi otomatis per time cycle.'
    : isWatchOnlyScope
      ? 'Pilih time cycle dan filter arah/HTF yang ingin dipantau pada radar Anda.'
      : 'Atur metode, pantauan, filter arah/HTF, serta eksekusi otomatis tiap time cycle.'

  const methodTabs =
    tabs.length > 1 ? (
      <div
        role="tablist"
        aria-label={`Metode pengaturan ${symbol}`}
        className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
      >
        {tabs.map((m) => {
          const aktif = tab === m
          const isLockedDev = m === 'ila-3.0' && ila3UnderDev
          const isLockedTier = m === 'ila-3.0' && !ila3UnderDev && ila3TierLocked
          const isLockedIla3 = isLockedDev || isLockedTier
          return (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={aktif}
              disabled={isLockedIla3}
              title={
                isLockedDev
                  ? 'ILA 3.0 sedang dalam tahap pengembangan'
                  : isLockedTier
                    ? 'ILA 3.0 tersedia mulai paket Plus'
                    : undefined
              }
              onClick={() => {
                if (!isLockedIla3) setSelectedTab(m)
              }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isLockedIla3
                  ? 'cursor-not-allowed text-muted-foreground/60'
                  : aktif
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {isLockedTier && <Lock className="h-3 w-3" aria-hidden="true" />}
              <span>{METODE_LABEL[m]}</span>
              {isLockedDev && (
                <Badge variant="outline" className="px-1 py-0 text-[10px] font-medium">
                  Dev
                </Badge>
              )}
              {isLockedTier && (
                <Badge variant="outline" className="px-1 py-0 text-[10px] font-medium">
                  Plus
                </Badge>
              )}
            </button>
          )
        })}
      </div>
    ) : undefined

  // View 1: Daftar Metode & Time Cycle
  const mainBody = (
      <div className="space-y-4">
        {mutasiError && (
          <Alert variant="destructive" className="text-xs">
            {mutasiError instanceof Error
              ? mutasiError.message
              : 'Gagal menyimpan pengaturan. Coba lagi sesaat.'}
          </Alert>
        )}

        {loadingStrat || loadingTf ? (
          <div className="space-y-3">
            <Skeleton className="h-44 w-full rounded-xl" />
          </div>
        ) : errorStrat || errorTf ? (
          <div className="rounded-xl border border-border bg-secondary/20 px-4 py-6 text-center text-xs text-muted-foreground">
            Gagal memuat pengaturan akun untuk {symbol}. Tutup lalu coba buka kembali.
          </div>
        ) : accounts.length === 0 ? (
          <div className="rounded-xl border border-border bg-secondary/20 px-4 py-6 text-center text-xs text-muted-foreground">
            {isSingleAccount
              ? `Data pengaturan ${symbol} untuk akun ini belum tersedia. Muat ulang halaman atau coba sesaat lagi.`
              : `Belum ada akun trading terhubung. Hubungkan akun terlebih dahulu untuk mengatur ${symbol}.`}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Bar ringkasan seluruh broker di paling atas untuk mode multi-broker */}
            {isMultiAccount && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/35 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">
                    {multiSummary.total} Akun Trading
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Pilih akun untuk atur cycle
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {multiSummary.accountsWithAuto > 0 && (
                    <span className="inline-flex items-center rounded-md border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                      {multiSummary.accountsWithAuto} Eksekusi Aktif
                    </span>
                  )}
                  {multiSummary.accountsWithWatch > 0 && (
                    <span className="inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-[10.5px] font-medium text-foreground">
                      {multiSummary.accountsWithWatch} Pantau
                    </span>
                  )}
                  {multiSummary.accountsWithAuto === 0 && multiSummary.accountsWithWatch === 0 && (
                    <span className="text-[11px] text-muted-foreground">Semua nonaktif</span>
                  )}
                </div>
              </div>
            )}

            {accountEntries.map(
              ({ account, tfAccount, metodeNyala, pairDiizinkan, watchCount, autoCount }) => {
                const sibukMetode =
                  ubahMetode.isPending && ubahMetode.variables?.accountID === account.account_id
                const sibukTf =
                  ubahTf.isPending &&
                  ubahTf.variables?.accountID === account.account_id &&
                  ubahTf.variables?.strategy === tab
                const namaAkun = account.label || accountLabel || 'Akun Trading'
                const isVirtualWatch = account.broker_type === 'watch'
                const isExpanded = !isMultiAccount || Boolean(expandedAccounts[account.account_id])

                return (
                  <section
                    key={account.account_id}
                    className="overflow-hidden rounded-xl border border-border bg-card"
                  >
                    {/* Header Akun: tombol accordion di multi-broker, header langsung di single-account */}
                    {isMultiAccount ? (
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-controls={`pair-acc-panel-${account.account_id}`}
                        onClick={() => toggleAccordion(account.account_id)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 bg-secondary/35 px-4 py-3 text-left transition-colors hover:bg-secondary/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                          isExpanded && 'border-b border-border',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-bold text-foreground">
                              {namaAkun}
                            </span>
                            {isVirtualWatch ? (
                              <Badge variant="outline" className="text-[9.5px]">
                                Mode Pantau
                              </Badge>
                            ) : (
                              <span className="font-mono text-[10px] uppercase text-muted-foreground">
                                {account.broker_type}
                              </span>
                            )}
                            {!account.is_active && (
                              <Badge variant="outline" className="text-[9.5px]">
                                Nonaktif
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {!metodeNyala ? (
                            <span className="inline-flex items-center rounded-md border border-border bg-background/70 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                              Off
                            </span>
                          ) : (
                            <>
                              {autoCount > 0 && (
                                <span className="inline-flex items-center rounded-md border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                                  {autoCount} Eksekusi
                                </span>
                              )}
                              {watchCount > 0 && (
                                <span className="inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-[10.5px] font-medium text-foreground">
                                  {watchCount} Pantau
                                </span>
                              )}
                              {autoCount === 0 && watchCount === 0 && (
                                <span className="inline-flex items-center rounded-md border border-border bg-background/70 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                                  Belum dipantau
                                </span>
                              )}
                            </>
                          )}
                          <ChevronDown
                            className={cn(
                              'h-4 w-4 text-muted-foreground transition-transform duration-150',
                              isExpanded && 'rotate-180',
                            )}
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/35 px-4 py-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-bold text-foreground">
                              {namaAkun}
                            </span>
                            {isVirtualWatch ? (
                              <Badge variant="outline" className="text-[9.5px]">
                                Mode Pantau
                              </Badge>
                            ) : (
                              <span className="font-mono text-[10px] uppercase text-muted-foreground">
                                {account.broker_type}
                              </span>
                            )}
                            {!account.is_active && (
                              <Badge variant="outline" className="text-[9.5px]">
                                Nonaktif
                              </Badge>
                            )}
                            {metodeNyala && autoCount > 0 && (
                              <span className="inline-flex items-center rounded-md border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                {autoCount} Eksekusi
                              </span>
                            )}
                            {metodeNyala && watchCount > 0 && (
                              <span className="inline-flex items-center rounded-md border border-border bg-background px-2 py-0.5 text-[10px] font-medium text-foreground">
                                {watchCount} Pantau
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="ml-auto flex shrink-0 items-center gap-2.5">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {metodeNyala ? `${METODE_LABEL[tab]} Aktif` : `${METODE_LABEL[tab]} Nonaktif`}
                          </span>
                          <Switch
                            aria-label={`Aktifkan ${METODE_LABEL[tab]} untuk ${namaAkun}`}
                            checked={metodeNyala}
                            loading={sibukMetode}
                            onCheckedChange={(nilai) =>
                              ubahMetode.mutate({
                                accountID: account.account_id,
                                strategies: { ...account.strategies, [tab]: nilai },
                              })
                            }
                          />
                        </div>
                      </div>
                    )}

                    {/* Isi panel akun */}
                    {isExpanded && (
                      <div id={`pair-acc-panel-${account.account_id}`}>
                        {isMultiAccount && (
                          <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-secondary/15 px-4 py-2.5">
                            <span className="text-[11px] font-medium text-muted-foreground">
                              {metodeNyala
                                ? `${METODE_LABEL[tab]} Aktif`
                                : `${METODE_LABEL[tab]} Nonaktif`}
                            </span>
                            <Switch
                              aria-label={`Aktifkan ${METODE_LABEL[tab]} untuk ${namaAkun}`}
                              checked={metodeNyala}
                              loading={sibukMetode}
                              onCheckedChange={(nilai) =>
                                ubahMetode.mutate({
                                  accountID: account.account_id,
                                  strategies: { ...account.strategies, [tab]: nilai },
                                })
                              }
                            />
                          </div>
                        )}

                        {/* Daftar Time Cycle */}
                        {!metodeNyala ? (
                          <div className="px-4 py-4 text-xs text-muted-foreground">
                            Aktifkan saklar{' '}
                            <span className="font-semibold text-foreground">
                              {METODE_LABEL[tab]}
                            </span>{' '}
                            di atas untuk memilih time cycle yang dipantau dan dieksekusi pada akun
                            ini.
                          </div>
                        ) : !tfAccount || tfAccount.pairs.length === 0 ? (
                          <div className="px-4 py-4 text-xs text-muted-foreground">
                            Daftar time cycle {METODE_LABEL[tab]} sedang diselaraskan dengan engine.
                            Coba muat ulang sesaat lagi.
                          </div>
                        ) : (
                          <div className="divide-y divide-border/60">
                            <div className="flex items-center justify-between gap-3 bg-secondary/15 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                              <span>{tab === 'ila-2.0' ? 'Time Cycle' : 'Siklus Timeframe'}</span>
                              <div className="flex shrink-0 items-center gap-4">
                                <span className="w-12 text-center">Pantau</span>
                                {autoAllowed && <span className="w-14 text-center">Eksekusi</span>}
                              </div>
                            </div>

                            {tfAccount.pairs.map((pair) => {
                              const cycle = getCycleBadge(tab, pair.htf, pair.ltf)
                              const tfLabel = `${pair.htf} · ${pair.ltf}`
                              const hasOverride =
                                !isVirtualWatch && Boolean(pair.has_trade_management_override)
                              const bias = normalizeBiasFilter(pair.bias_filter)
                              const htfType = normalizeHTFTypeFilter(pair.htf_type_filter)
                              const hasFilter = hasCustomCycleFilter(pair)
                              const hasAnyCustom = hasFilter || hasOverride

                              return (
                                <div
                                  key={`${account.account_id}-${pair.htf}-${pair.ltf}`}
                                  className="space-y-2.5 px-4 py-3"
                                >
                                  {/* Baris atas: Nama Cycle + Switch Pantau & Eksekusi */}
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="min-w-0">
                                      <p className="truncate text-xs font-semibold text-foreground">
                                        {cycle ?? tfLabel}
                                      </p>
                                      {cycle && (
                                        <p className="font-mono text-[10.5px] text-muted-foreground">
                                          {tfLabel}
                                        </p>
                                      )}
                                    </div>

                                    <div className="flex shrink-0 items-center gap-4">
                                      <div className="flex w-12 justify-center">
                                        <Switch
                                          aria-label={`Pantau ${cycle ?? tfLabel} untuk ${namaAkun}`}
                                          checked={pair.watch}
                                          loading={sibukTf}
                                          onCheckedChange={(nilai) =>
                                            toggleTf(tfAccount, tab, pair, {
                                              watch: nilai,
                                              auto: nilai ? pair.auto : false,
                                            })
                                          }
                                        />
                                      </div>
                                      {autoAllowed && (
                                        <div className="flex w-14 justify-center">
                                          <Switch
                                            aria-label={`Eksekusi ${cycle ?? tfLabel} untuk ${namaAkun}`}
                                            checked={pairDiizinkan ? pair.auto : false}
                                            loading={sibukTf}
                                            disabled={!pair.watch || !pairDiizinkan}
                                            title={
                                              !pairDiizinkan
                                                ? `${symbol} tidak dicentang di Pengaturan Pair akun ini`
                                                : !pair.watch
                                                  ? 'Nyalakan Pantau lebih dulu'
                                                  : undefined
                                            }
                                            onCheckedChange={(nilai) =>
                                              toggleTf(tfAccount, tab, pair, {
                                                watch: pair.watch,
                                                auto: nilai,
                                              })
                                            }
                                          />
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {/* Baris bawah: Ringkasan chip filter/override + tombol Advanced */}
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                      {bias !== 'both' && (
                                        <span
                                          className={cn(
                                            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold leading-none',
                                            BIAS_FILTER_META[bias].chipClass,
                                          )}
                                        >
                                          {bias === 'bullish' ? (
                                            <TrendingUp className="h-3 w-3" aria-hidden="true" />
                                          ) : (
                                            <TrendingDown className="h-3 w-3" aria-hidden="true" />
                                          )}
                                          {BIAS_FILTER_META[bias].shortLabel}
                                        </span>
                                      )}
                                      {htfType !== 'both' && (
                                        <span
                                          className={cn(
                                            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-semibold leading-none',
                                            HTF_TYPE_FILTER_META[htfType].chipClass,
                                          )}
                                        >
                                          {HTF_TYPE_FILTER_META[htfType].shortLabel}
                                        </span>
                                      )}
                                      {hasOverride && (
                                        <span className="inline-flex max-w-[200px] items-center truncate rounded-md border border-foreground/25 bg-secondary/70 px-2 py-0.5 text-[10.5px] font-medium leading-none text-foreground">
                                          {pair.trade_management_summary || 'TM Khusus'}
                                        </span>
                                      )}
                                      {!hasAnyCustom && (
                                        <span className="text-[11px] text-muted-foreground">
                                          {isVirtualWatch
                                            ? 'Standar · Semua arah & HTF'
                                            : 'Standar · Default akun'}
                                        </span>
                                      )}
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        setManualEditing({
                                          accountId: account.account_id,
                                          accountLabel: namaAkun,
                                          isVirtualWatch,
                                          strategy: tab,
                                          htf: pair.htf,
                                          ltf: pair.ltf,
                                          cycleLabel: cycle ? `${cycle} (${tfLabel})` : tfLabel,
                                        })
                                      }
                                      aria-label={`Pengaturan lanjutan ${cycle ?? tfLabel} untuk ${namaAkun}`}
                                      className={cn(
                                        'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                                        hasAnyCustom
                                          ? 'border-foreground/30 bg-secondary/60 text-foreground hover:border-foreground/55'
                                          : 'border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground',
                                      )}
                                    >
                                      <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                                      <span>Advanced</span>
                                      <ChevronRight className="h-3 w-3 opacity-70" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              )
                            })}

                            {autoAllowed && !pairDiizinkan && (
                              <div className="bg-secondary/20 px-4 py-2.5 text-[11px] text-muted-foreground">
                                Eksekusi otomatis nonaktif karena {symbol} belum dicentang di
                                Pengaturan Pair akun ini. Setelan pantau tetap mengikuti pilihan
                                Anda.
                              </div>
                            )}

                            {!autoAllowed && (
                              <div className="bg-secondary/10 px-4 py-2.5 text-[11px] text-muted-foreground">
                                {isVirtualWatch
                                  ? 'Mode pantau tanpa akun trading — hubungkan akun trading di menu Akun Trading untuk mengaktifkan eksekusi otomatis.'
                                  : 'Eksekusi otomatis tidak tersedia pada paket saat ini.'}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )
              },
            )}
          </div>
        )}
      </div>
  )

  if (asPage) {
    return (
      <>
        <div className="mx-auto w-full max-w-3xl space-y-4 pb-6">
          <MobileSubpageHeader
            backLabel={backLabel}
            onBack={onBack ?? handleClose}
            title={modalTitle}
            description={modalDescription}
          />
          {methodTabs && <div>{methodTabs}</div>}
          {mainBody}
        </div>
        {advancedDrawer}
      </>
    )
  }

  return (
    <Drawer
      open={open}
      onClose={handleClose}
      size="lg"
      title={modalTitle}
      description={modalDescription}
      headerExtra={methodTabs}
    >
      {mainBody}
    </Drawer>
  )
}

function CycleAdvancedDrawerView({
  open,
  onClose,
  onBack,
  symbol,
  target,
  tfAccount,
  pair,
  ubahTf,
  initialPreset = null,
  onOpenCommunityPresets,
}: {
  open: boolean
  onClose: () => void
  onBack: () => void
  symbol: string
  target: EditingCycleTarget
  tfAccount: TimeframeSwitchAccount
  pair: TimeframeSwitchItem
  ubahTf: ReturnType<typeof useSetTimeframeSwitch>
  initialPreset?: CycleAppliedPreset | null
  onOpenCommunityPresets?: (ctx: {
    accountId: string
    strategy: Metode
    symbol: string
    htf: string
    ltf: string
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }) => void
}) {
  const { data: accounts = [] } = useAccounts()
  const account: BrokerAccount | undefined = useMemo(
    () => (target.isVirtualWatch ? undefined : accounts.find((a) => a.id === target.accountId)),
    [accounts, target.accountId, target.isVirtualWatch],
  )

  const defaultTargetRR = useMemo(
    () => (account ? normalizeAccountTargetRR(account) : null),
    [account],
  )
  const defaultSLRules = useMemo(
    () => (account ? normalizeAccountSLRules(account) : []),
    [account],
  )
  const defaultPartialRules = useMemo(
    () => (account ? normalizeAccountPartialRules(account) : []),
    [account],
  )

  // State Filter Bias & Tipe HTF
  const initialBias = normalizeBiasFilter(pair.bias_filter)
  const initialHTFType = normalizeHTFTypeFilter(pair.htf_type_filter)
  const [biasFilter, setBiasFilter] = useState<CycleBiasFilter>(initialBias)
  const [htfTypeFilter, setHTFTypeFilter] = useState<CycleHTFTypeFilter>(initialHTFType)

  // State Override Trade Management (hanya akun broker)
  const hasInitialOverride = !target.isVirtualWatch && Boolean(pair.has_trade_management_override)
  const [useAccountDefault, setUseAccountDefault] = useState(
    initialPreset ? false : !hasInitialOverride,
  )
  const [targetRR, setTargetRR] = useState<number | null>(() =>
    initialPreset
      ? initialPreset.targetRR
      : hasInitialOverride
        ? (pair.target_rr ?? null)
        : defaultTargetRR,
  )
  const [slRules, setSLRules] = useState<SLMoveRule[]>(() =>
    (initialPreset
      ? initialPreset.slRules
      : hasInitialOverride
        ? (pair.sl_rules ?? [])
        : defaultSLRules
    ).map((r) => ({ ...r })),
  )
  const [partialRules, setPartialRules] = useState<PartialCloseRule[]>(() =>
    (initialPreset
      ? initialPreset.partialRules
      : hasInitialOverride
        ? (pair.partial_rules ?? [])
        : defaultPartialRules
    ).map((r) => ({ ...r })),
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const validation = useMemo(
    () => validateTradeManagement(targetRR, slRules, partialRules),
    [targetRR, slRules, partialRules],
  )

  const saveTM = useSetPairTimeframeTradeManagement(target.accountId, symbol)
  const isBusy = ubahTf.isPending || saveTM.isPending

  const defaultChips = useMemo(
    () => buildPresetChips(defaultTargetRR, defaultSLRules, defaultPartialRules),
    [defaultTargetRR, defaultSLRules, defaultPartialRules],
  )

  const filterChanged = biasFilter !== initialBias || htfTypeFilter !== initialHTFType
  const tmModeChanged = !target.isVirtualWatch && (!useAccountDefault || hasInitialOverride)

  const handleSave = async () => {
    setErrorMsg(null)
    if (!target.isVirtualWatch && !useAccountDefault && !validation.valid) {
      setErrorMsg(validation.firstError ?? 'Periksa kembali parameter Trade Management.')
      return
    }

    try {
      if (filterChanged) {
        const nextPairs = tfAccount.pairs.map((p) =>
          p.htf === pair.htf && p.ltf === pair.ltf
            ? { ...p, bias_filter: biasFilter, htf_type_filter: htfTypeFilter }
            : p,
        )
        await ubahTf.mutateAsync({
          accountID: target.accountId,
          strategy: target.strategy,
          pairs: nextPairs,
        })
      }

      if (tmModeChanged) {
        await saveTM.mutateAsync({
          symbol,
          strategy: target.strategy,
          htf: pair.htf,
          ltf: pair.ltf,
          use_account_default: useAccountDefault,
          target_rr: useAccountDefault ? null : targetRR,
          sl_rules: useAccountDefault ? [] : slRules,
          partial_rules: useAccountDefault ? [] : partialRules,
        })
      }

      onBack()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan cycle.')
    }
  }

  const handleResetAll = () => {
    setBiasFilter('both')
    setHTFTypeFilter('both')
    setUseAccountDefault(true)
    setTargetRR(defaultTargetRR)
    setSLRules(defaultSLRules.map((r) => ({ ...r })))
    setPartialRules(defaultPartialRules.map((r) => ({ ...r })))
    setErrorMsg(null)
  }

  const isAlreadyStandard =
    biasFilter === 'both' && htfTypeFilter === 'both' && (target.isVirtualWatch || useAccountDefault)

  const impactToneClass =
    biasFilter === 'bullish' && htfTypeFilter === 'both'
      ? 'border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-900 dark:text-emerald-200'
      : biasFilter === 'bearish' && htfTypeFilter === 'both'
        ? 'border-rose-500/30 bg-rose-500/[0.07] text-rose-900 dark:text-rose-200'
        : htfTypeFilter === 'erl' && biasFilter === 'both'
          ? 'border-amber-500/30 bg-amber-500/[0.07] text-amber-900 dark:text-amber-200'
          : htfTypeFilter === 'irl' && biasFilter === 'both'
            ? 'border-sky-500/30 bg-sky-500/[0.07] text-sky-900 dark:text-sky-200'
            : 'border-border bg-secondary/35 text-foreground'

  return (
    <Drawer
      open={open}
      onClose={onClose}
      size="lg"
      headerLeading={
        <button
          type="button"
          onClick={onBack}
          aria-label="Kembali ke daftar time cycle"
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      }
      title={target.cycleLabel}
      description={`${symbol} · ${target.accountLabel} · ${METODE_LABEL[target.strategy]}`}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleResetAll}
            disabled={isBusy || isAlreadyStandard}
            className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Standar
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onBack}
              disabled={isBusy}
            >
              Batal
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleSave()}
              disabled={isBusy || (!target.isVirtualWatch && !useAccountDefault && !validation.valid)}
              isLoading={isBusy}
              className="gap-1.5"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Simpan
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        {errorMsg && (
          <Alert variant="destructive" className="text-xs">
            {errorMsg}
          </Alert>
        )}

        {/* Section 1: Filter Pantauan & Eksekusi (Bias + Tipe HTF) */}
        <section className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold tracking-tight text-foreground">
              Filter Pantauan &amp; Eksekusi
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Batasi arah dan jenis key level HTF khusus cycle ini. Setup di luar filter tidak
              tampil di radar, notifikasi, maupun eksekusi.
            </p>
          </div>

          {/* Segmented Control: Bias Arah */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">Bias Arah</span>
              <span className="text-[11px] text-muted-foreground">
                {BIAS_FILTER_META[biasFilter].hint}
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label="Filter Bias Arah"
              className="grid grid-cols-3 gap-2"
            >
              {(['both', 'bullish', 'bearish'] as CycleBiasFilter[]).map((opt) => {
                const selected = biasFilter === opt
                const meta = BIAS_FILTER_META[opt]
                return (
                  <button
                    key={opt}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setBiasFilter(opt)}
                    className={cn(
                      'flex flex-col items-center justify-center gap-1 rounded-xl border px-2.5 py-2.5 text-center transition-[border-color,background-color,color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      selected
                        ? meta.activeClass
                        : 'border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground',
                    )}
                  >
                    <span className="inline-flex items-center gap-1 text-xs font-semibold">
                      {opt === 'bullish' ? (
                        <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : opt === 'bearish' ? (
                        <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {meta.shortLabel}
                    </span>
                    <span
                      className={cn(
                        'text-[10px] leading-tight',
                        selected ? 'opacity-85' : 'text-muted-foreground',
                      )}
                    >
                      {opt === 'both' ? 'Buy & Sell' : opt === 'bullish' ? 'Buy Only' : 'Sell Only'}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Segmented Control: Tipe HTF (ERL / IRL) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">Tipe Key Level HTF</span>
              <span className="text-[11px] text-muted-foreground">
                {HTF_TYPE_FILTER_META[htfTypeFilter].hint}
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label="Filter Tipe Key Level HTF"
              className="grid grid-cols-3 gap-2"
            >
              {(['both', 'erl', 'irl'] as CycleHTFTypeFilter[]).map((opt) => {
                const selected = htfTypeFilter === opt
                const meta = HTF_TYPE_FILTER_META[opt]
                return (
                  <button
                    key={opt}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setHTFTypeFilter(opt)}
                    className={cn(
                      'flex flex-col items-center justify-center gap-1 rounded-xl border px-2.5 py-2.5 text-center transition-[border-color,background-color,color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      selected
                        ? meta.activeClass
                        : 'border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground',
                    )}
                  >
                    <span className="inline-flex items-center gap-1 text-xs font-semibold">
                      {opt === 'erl' ? (
                        <Target className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : opt === 'irl' ? (
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {meta.shortLabel}
                    </span>
                    <span
                      className={cn(
                        'text-[10px] leading-tight',
                        selected ? 'opacity-85' : 'text-muted-foreground',
                      )}
                    >
                      {opt === 'both' ? 'ERL & IRL' : opt === 'erl' ? 'Swing H/L' : 'FVG SIBI/BISI'}
                    </span>
                  </button>
                )
              })}
            </div>
            {target.strategy === 'ila-3.0' && (
              <p className="text-[11px] text-muted-foreground">
                Filter tipe ERL/IRL aktif penuh di New ILA 2.0 dan telah disiapkan untuk pembaruan
                ILA 3.0.
              </p>
            )}
          </div>

          {/* Preview dampak 1 baris */}
          <div className={cn('rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed', impactToneClass)}>
            <div className="flex flex-wrap items-center gap-1.5">
              {biasFilter !== 'both' && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold leading-none',
                    BIAS_FILTER_META[biasFilter].chipClass,
                  )}
                >
                  {biasFilter === 'bullish' ? (
                    <TrendingUp className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="h-3 w-3" aria-hidden="true" />
                  )}
                  {BIAS_FILTER_META[biasFilter].onlyLabel}
                </span>
              )}
              {htfTypeFilter !== 'both' && (
                <span
                  className={cn(
                    'inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-semibold leading-none',
                    HTF_TYPE_FILTER_META[htfTypeFilter].chipClass,
                  )}
                >
                  {HTF_TYPE_FILTER_META[htfTypeFilter].onlyLabel}
                </span>
              )}
            </div>
            <p className={cn('text-[11.5px]', (biasFilter !== 'both' || htfTypeFilter !== 'both') && 'mt-1.5')}>
              {describeCycleFilterImpact(biasFilter, htfTypeFilter)}
            </p>
          </div>
        </section>

        {/* Section 2: Trade Management Khusus Cycle (khusus akun broker) */}
        {!target.isVirtualWatch && (
          <section className="space-y-3 border-t border-border pt-5">
            <div>
              <h3 className="text-sm font-semibold tracking-tight text-foreground">
                Trade Management Cycle
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Atur Target RR, Auto Move SL, dan Partial Close tersendiri untuk {target.cycleLabel}{' '}
                atau ikuti default akun.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setUseAccountDefault(true)
                  setErrorMsg(null)
                }}
                className={cn(
                  'rounded-xl border p-3 text-left transition-[border-color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  useAccountDefault
                    ? 'border-foreground bg-secondary/40'
                    : 'border-border bg-card hover:border-foreground/30',
                )}
              >
                <p className="text-xs font-semibold text-foreground">Ikuti Default Akun</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Mewarisi setelan Risiko &amp; Mode akun {target.accountLabel}.
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (useAccountDefault && !hasInitialOverride) {
                    setTargetRR(defaultTargetRR)
                    setSLRules(defaultSLRules.map((r) => ({ ...r })))
                    setPartialRules(defaultPartialRules.map((r) => ({ ...r })))
                  }
                  setUseAccountDefault(false)
                  setErrorMsg(null)
                }}
                className={cn(
                  'rounded-xl border p-3 text-left transition-[border-color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  !useAccountDefault
                    ? 'border-foreground bg-secondary/40'
                    : 'border-border bg-card hover:border-foreground/30',
                )}
              >
                <div className="flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-foreground" aria-hidden="true" />
                  <p className="text-xs font-semibold text-foreground">Atur Khusus Cycle Ini</p>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Target RR, Auto Move SL, dan Partial Close khusus cycle ini.
                </p>
              </button>
            </div>

            {useAccountDefault ? (
              <div className="space-y-2 rounded-xl border border-border/80 bg-secondary/20 p-3.5">
                <p className="text-xs font-semibold text-foreground">
                  Ringkasan Default Akun Saat Ini
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {defaultChips.map((chip, idx) => (
                    <span
                      key={`${chip.tone}-${idx}`}
                      className={cn(
                        'inline-flex items-center rounded border px-2 py-1 font-mono text-[11px] font-medium leading-none tabular-nums',
                        TM_CHIP_TONE_CLASS[chip.tone],
                      )}
                    >
                      {chip.label}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <TradeManagementSection
                targetRR={targetRR}
                onTargetRRChange={setTargetRR}
                slRules={slRules}
                onSLRulesChange={setSLRules}
                partialRules={partialRules}
                onPartialRulesChange={setPartialRules}
                validation={validation}
                isLocalConnector={Boolean(account?.execution_via && account.execution_via !== 'cloud')}
                presetContext={{ symbol, htf: pair.htf, ltf: pair.ltf }}
                embedded
                onOpenAllPresets={
                  onOpenCommunityPresets
                    ? () =>
                        onOpenCommunityPresets({
                          accountId: target.accountId,
                          strategy: target.strategy,
                          symbol,
                          htf: pair.htf,
                          ltf: pair.ltf,
                          targetRR,
                          slRules,
                          partialRules,
                        })
                    : undefined
                }
              />
            )}
          </section>
        )}
      </div>
    </Drawer>
  )
}
