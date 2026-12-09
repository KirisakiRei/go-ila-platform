import { useMemo, useState } from 'react'
import { RotateCcw, Save, SlidersHorizontal } from 'lucide-react'
import { Button, Modal, Skeleton } from '@/components/ui'
import {
  TradeManagementSection,
  normalizeAccountPartialRules,
  normalizeAccountSLRules,
  normalizeAccountTargetRR,
  validateTradeManagement,
} from '@/features/accounts/components/TradeManagementSection'
import { buildPresetChips, type PresetChip } from '@/features/accounts/lib/trade-management-hash'
import { useAccounts, useSetPairTimeframeTradeManagement } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type {
  BrokerAccount,
  PartialCloseRule,
  SLMoveRule,
  StrategyVersion,
  TimeframeSwitchItem,
} from '@/types/api'

type CycleTradeManagementModalProps = {
  open: boolean
  onClose: () => void
  accountId: string
  accountLabel: string
  symbol: string
  strategy: StrategyVersion
  pair: TimeframeSwitchItem
  cycleLabel: string
}

const CHIP_TONE_CLASS: Record<PresetChip['tone'], string> = {
  tp: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  sl: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  partial: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300',
}

export function CycleTradeManagementModal(props: CycleTradeManagementModalProps) {
  const { open, onClose, accountId, accountLabel, symbol, strategy, pair, cycleLabel } = props
  const { data: accounts = [], isLoading: loadingAccounts } = useAccounts()
  const account: BrokerAccount | undefined = useMemo(
    () => accounts.find((a) => a.id === accountId),
    [accounts, accountId],
  )

  if (!open) return null

  if (loadingAccounts && !account) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        size="2xl"
        title={`Trade Management — ${symbol} · ${cycleLabel}`}
        description={`Memuat konfigurasi akun ${accountLabel}...`}
      >
        <Skeleton className="h-40 w-full rounded-xl" />
      </Modal>
    )
  }

  return (
    <CycleTradeManagementEditor
      key={`${accountId}:${symbol}:${strategy}:${pair.htf}:${pair.ltf}:${account ? 'ready' : 'init'}`}
      open={open}
      onClose={onClose}
      account={account}
      accountId={accountId}
      accountLabel={accountLabel}
      symbol={symbol}
      strategy={strategy}
      pair={pair}
      cycleLabel={cycleLabel}
    />
  )
}

function CycleTradeManagementEditor({
  open,
  onClose,
  account,
  accountId,
  accountLabel,
  symbol,
  strategy,
  pair,
  cycleLabel,
}: CycleTradeManagementModalProps & { account?: BrokerAccount }) {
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

  const hasInitialOverride = Boolean(pair.has_trade_management_override)
  const [useAccountDefault, setUseAccountDefault] = useState(!hasInitialOverride)
  const [targetRR, setTargetRR] = useState<number | null>(() =>
    hasInitialOverride ? (pair.target_rr ?? null) : defaultTargetRR,
  )
  const [slRules, setSLRules] = useState<SLMoveRule[]>(() =>
    (hasInitialOverride ? (pair.sl_rules ?? []) : defaultSLRules).map((r) => ({ ...r })),
  )
  const [partialRules, setPartialRules] = useState<PartialCloseRule[]>(() =>
    (hasInitialOverride ? (pair.partial_rules ?? []) : defaultPartialRules).map((r) => ({ ...r })),
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const validation = useMemo(
    () => validateTradeManagement(targetRR, slRules, partialRules),
    [targetRR, slRules, partialRules],
  )

  const saveMutation = useSetPairTimeframeTradeManagement(accountId, symbol)
  const defaultChips = useMemo(
    () => buildPresetChips(defaultTargetRR, defaultSLRules, defaultPartialRules),
    [defaultTargetRR, defaultSLRules, defaultPartialRules],
  )

  const handleSave = () => {
    setErrorMsg(null)
    if (!useAccountDefault && !validation.valid) {
      setErrorMsg(validation.firstError ?? 'Periksa kembali parameter Trade Management.')
      return
    }
    saveMutation.mutate(
      {
        symbol,
        strategy,
        htf: pair.htf,
        ltf: pair.ltf,
        use_account_default: useAccountDefault,
        target_rr: useAccountDefault ? null : targetRR,
        sl_rules: useAccountDefault ? [] : slRules,
        partial_rules: useAccountDefault ? [] : partialRules,
      },
      {
        onSuccess: () => {
          onClose()
        },
        onError: (err) => {
          setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan setelan cycle.')
        },
      },
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="2xl"
      title={`Trade Management — ${symbol} · ${cycleLabel}`}
      description={`Akun ${account?.label || accountLabel}. Gunakan Default Akun atau atur parameter TP, Auto Move SL, dan Partial Close khusus untuk time cycle ini.`}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {pair.has_trade_management_override && !useAccountDefault ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setUseAccountDefault(true)}
              className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset ke Default Akun
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Batal
            </Button>
            <Button
              type="button"
              size="sm"
              isLoading={saveMutation.isPending}
              disabled={!useAccountDefault && !validation.valid}
              onClick={handleSave}
              className="gap-1.5"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {useAccountDefault ? 'Gunakan Default Akun' : 'Simpan Setelan Cycle'}
            </Button>
          </div>
        </div>
      }
    >
      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {errorMsg}
        </div>
      )}

      {/* Mode Selector: Default Akun vs Khusus Cycle */}
      <div
        role="radiogroup"
        aria-label="Mode Trade Management untuk time cycle"
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      >
        <button
          type="button"
          role="radio"
          aria-checked={useAccountDefault}
          onClick={() => setUseAccountDefault(true)}
          className={cn(
            'rounded-xl border p-3 text-left transition-[border-color,background-color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            useAccountDefault
              ? 'border-foreground bg-secondary/35'
              : 'border-border bg-card hover:border-foreground/30',
          )}
        >
          <p className="text-xs font-semibold text-foreground">Ikuti Default Akun</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Otomatis mengikuti setelan utama pada Tab Risiko &amp; Mode akun ini.
          </p>
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={!useAccountDefault}
          onClick={() => setUseAccountDefault(false)}
          className={cn(
            'rounded-xl border p-3 text-left transition-[border-color,background-color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            !useAccountDefault
              ? 'border-foreground bg-secondary/35'
              : 'border-border bg-card hover:border-foreground/30',
          )}
        >
          <div className="flex items-center gap-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5 text-foreground" aria-hidden="true" />
            <p className="text-xs font-semibold text-foreground">Atur Khusus Cycle Ini</p>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Gunakan Target RR, Auto Move SL, dan Partial Close tersendiri untuk {cycleLabel}.
          </p>
        </button>
      </div>

      {useAccountDefault ? (
        <div className="space-y-2.5 rounded-xl border border-border/80 bg-secondary/20 p-4">
          <p className="text-xs font-semibold text-foreground">
            Ringkasan Setelan Default Akun Saat Ini
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {defaultChips.map((chip, idx) => (
              <span
                key={`${chip.tone}-${idx}`}
                className={cn(
                  'inline-flex items-center rounded border px-2 py-1 font-mono text-[11px] font-medium leading-none tabular-nums',
                  CHIP_TONE_CLASS[chip.tone],
                )}
              >
                {chip.label}
              </span>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Setiap perubahan di Tab Risiko &amp; Mode akun ini akan otomatis berlaku untuk{' '}
            <strong className="text-foreground">
              {symbol} · {cycleLabel}
            </strong>
            .
          </p>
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
        />
      )}
    </Modal>
  )
}
