import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, Plus, SlidersHorizontal, Trash2, Info } from 'lucide-react'
import { Button, Input, Label, Switch } from '@/components/ui'
import {
  PopularPresetsShelf,
  type PresetContextScope,
} from '@/features/accounts/components/PopularPresetsShelf'
import { InfoTooltip } from '@/features/accounts/components/InfoTooltip'
import { TradeManagementTimeline } from '@/features/accounts/components/TradeManagementTimeline'
import type {
  AccountCycleOverrideSummary,
  BrokerAccount,
  PartialCloseRule,
  SLMoveRule,
} from '@/types/api'

export const MIN_TARGET_RR = 1.0
export const MAX_TARGET_RR = 6.0
export const MAX_PROTECTION_STEPS = 4
export const MAX_TOTAL_PARTIAL_PERCENT = 90
export const MIN_PROTECTION_TRIGGER_R = 0.25
export const MIN_SL_MOVE_GAP_R = 0.25

const TARGET_RR_PRESETS = [2, 3, 4, 5, 6] as const

export type TradeManagementPreset = {
  id: string
  label: string
  hint: string
  targetRR: number | null
  slRules: SLMoveRule[]
  partialRules: PartialCloseRule[]
}

export const TRADE_MANAGEMENT_PRESETS: TradeManagementPreset[] = [
  {
    id: 'standard-2r',
    label: 'Standard 2R',
    hint: 'TP ikuti sinyal, SL pindah ke BE saat +1R',
    targetRR: null,
    slRules: [{ trigger_r: 1, move_sl_to_r: 0 }],
    partialRules: [],
  },
  {
    id: 'safe-runner-3r',
    label: 'Safe Runner 3R',
    hint: 'TP 3R, trail SL 2 tahap, partial 50% di +1.5R',
    targetRR: 3,
    slRules: [
      { trigger_r: 1, move_sl_to_r: 0 },
      { trigger_r: 2, move_sl_to_r: 1 },
    ],
    partialRules: [{ trigger_r: 1.5, percent: 50 }],
  },
  {
    id: 'swing-trail-5r',
    label: 'Swing Trail 5R',
    hint: 'TP 5R, trail SL 3 tahap, partial 30% + 40%',
    targetRR: 5,
    slRules: [
      { trigger_r: 1, move_sl_to_r: 0 },
      { trigger_r: 2, move_sl_to_r: 1 },
      { trigger_r: 3.5, move_sl_to_r: 2 },
    ],
    partialRules: [
      { trigger_r: 1.5, percent: 30 },
      { trigger_r: 3, percent: 40 },
    ],
  },
]

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function normalizeAccountSLRules(account: BrokerAccount): SLMoveRule[] {
  if (Array.isArray(account.sl_rules)) {
    return account.sl_rules.map((r) => ({
      trigger_r: round2(Number(r.trigger_r) || 0),
      move_sl_to_r: round2(Number(r.move_sl_to_r) || 0),
    }))
  }
  if (account.breakeven_enabled) {
    const tr = Number(account.breakeven_trigger_r)
    return [{ trigger_r: tr >= MIN_PROTECTION_TRIGGER_R ? round2(tr) : 1, move_sl_to_r: 0 }]
  }
  return []
}

export function normalizeAccountPartialRules(account: BrokerAccount): PartialCloseRule[] {
  if (Array.isArray(account.partial_rules)) {
    return account.partial_rules.map((r) => ({
      trigger_r: round2(Number(r.trigger_r) || 0),
      percent: Math.round(Number(r.percent) || 0),
    }))
  }
  if (account.partial_close_enabled) {
    const tr = Number(account.partial_close_trigger_r)
    const pct = Math.round(Number(account.partial_close_percent) || 50)
    return [
      {
        trigger_r: tr >= MIN_PROTECTION_TRIGGER_R ? round2(tr) : 1,
        percent: Math.min(MAX_TOTAL_PARTIAL_PERCENT, Math.max(5, pct)),
      },
    ]
  }
  return []
}

export function normalizeAccountTargetRR(account: BrokerAccount): number | null {
  if (account.target_rr == null) return null
  const n = Number(account.target_rr)
  if (!Number.isFinite(n) || n < MIN_TARGET_RR) return null
  return round2(Math.min(MAX_TARGET_RR, n))
}

export type TradeManagementValidation = {
  valid: boolean
  targetRRError: string | null
  slErrors: Record<number, string>
  partialErrors: Record<number, string>
  partialTotalError: string | null
  firstError: string | null
}

export function validateTradeManagement(
  targetRR: number | null,
  slRules: SLMoveRule[],
  partialRules: PartialCloseRule[],
): TradeManagementValidation {
  let targetRRError: string | null = null
  const effectiveRR = targetRR ?? 2.0

  if (targetRR !== null) {
    if (!Number.isFinite(targetRR) || targetRR < MIN_TARGET_RR || targetRR > MAX_TARGET_RR) {
      targetRRError = `Target RR harus antara ${MIN_TARGET_RR.toFixed(1)}R sampai ${MAX_TARGET_RR.toFixed(1)}R.`
    }
  }

  const maxTrigger = round2(effectiveRR - MIN_SL_MOVE_GAP_R)
  const slErrors: Record<number, string> = {}
  const partialErrors: Record<number, string> = {}

  if (slRules.length > MAX_PROTECTION_STEPS) {
    slErrors[slRules.length - 1] = `Maksimal ${MAX_PROTECTION_STEPS} tahap Auto Move SL.`
  }

  const seenSLTriggers = new Set<number>()
  // Cek urutan setelah sorting untuk memastikan kenaikan SL konsisten.
  const sortedSL = slRules
    .map((r, idx) => ({ ...r, idx }))
    .sort((a, b) => a.trigger_r - b.trigger_r)

  let prevMove = -Infinity
  for (const item of sortedSL) {
    const tr = round2(item.trigger_r)
    const mv = round2(item.move_sl_to_r)
    if (!Number.isFinite(item.trigger_r) || tr < MIN_PROTECTION_TRIGGER_R) {
      slErrors[item.idx] = `Trigger minimal +${MIN_PROTECTION_TRIGGER_R}R.`
      continue
    }
    if (tr > maxTrigger + 1e-6) {
      slErrors[item.idx] = `Trigger tidak boleh melebihi +${maxTrigger}R (0,25R di bawah Target TP).`
      continue
    }
    if (seenSLTriggers.has(tr)) {
      slErrors[item.idx] = `Trigger +${tr}R duplikat dengan tahap lain.`
      continue
    }
    seenSLTriggers.add(tr)

    if (!Number.isFinite(item.move_sl_to_r) || mv < 0) {
      slErrors[item.idx] = 'Target SL minimal 0R (Break Even).'
      continue
    }
    if (mv > round2(tr - MIN_SL_MOVE_GAP_R) + 1e-6) {
      slErrors[item.idx] = `Target SL maksimal +${Math.max(0, round2(tr - MIN_SL_MOVE_GAP_R))}R (minimal 0,25R di bawah trigger).`
      continue
    }
    if (mv <= prevMove) {
      slErrors[item.idx] = 'Target SL harus lebih tinggi dari tahap sebelumnya.'
      continue
    }
    prevMove = mv
  }

  const seenPartialTriggers = new Set<number>()
  let totalPct = 0
  partialRules.forEach((rule, idx) => {
    const tr = round2(rule.trigger_r)
    const pct = rule.percent
    if (!Number.isFinite(rule.trigger_r) || tr < MIN_PROTECTION_TRIGGER_R) {
      partialErrors[idx] = `Trigger minimal +${MIN_PROTECTION_TRIGGER_R}R.`
      return
    }
    if (tr > maxTrigger + 1e-6) {
      partialErrors[idx] = `Trigger tidak boleh melebihi +${maxTrigger}R (0,25R di bawah Target TP).`
      return
    }
    if (seenPartialTriggers.has(tr)) {
      partialErrors[idx] = `Trigger +${tr}R duplikat dengan tahap lain.`
      return
    }
    seenPartialTriggers.add(tr)

    if (!Number.isInteger(pct) || pct < 5 || pct > MAX_TOTAL_PARTIAL_PERCENT) {
      partialErrors[idx] = `Persentase harus bilangan bulat 5% – ${MAX_TOTAL_PARTIAL_PERCENT}%.`
      return
    }
    totalPct += pct
  })

  const partialTotalError =
    totalPct > MAX_TOTAL_PARTIAL_PERCENT
      ? `Total partial close ${totalPct}% melebihi batas maksimal ${MAX_TOTAL_PARTIAL_PERCENT}% (sisakan minimal 10% untuk runner ke TP).`
      : null

  const firstSL = Object.values(slErrors)[0] ?? null
  const firstPartial = Object.values(partialErrors)[0] ?? null
  const firstError = targetRRError ?? firstSL ?? firstPartial ?? partialTotalError

  return {
    valid: !firstError,
    targetRRError,
    slErrors,
    partialErrors,
    partialTotalError,
    firstError,
  }
}

export function rulesEqualSL(a: SLMoveRule[], b: SLMoveRule[]): boolean {
  if (a.length !== b.length) return false
  return a.every((item, idx) => {
    const o = b[idx]
    return (
      !!o &&
      round2(item.trigger_r) === round2(o.trigger_r) &&
      round2(item.move_sl_to_r) === round2(o.move_sl_to_r)
    )
  })
}

export function rulesEqualPartial(a: PartialCloseRule[], b: PartialCloseRule[]): boolean {
  if (a.length !== b.length) return false
  return a.every((item, idx) => {
    const o = b[idx]
    return !!o && round2(item.trigger_r) === round2(o.trigger_r) && Math.round(item.percent) === Math.round(o.percent)
  })
}

type TradeManagementSectionProps = {
  targetRR: number | null
  onTargetRRChange: (val: number | null) => void
  slRules: SLMoveRule[]
  onSLRulesChange: (rules: SLMoveRule[]) => void
  partialRules: PartialCloseRule[]
  onPartialRulesChange: (rules: PartialCloseRule[]) => void
  validation: TradeManagementValidation
  isLocalConnector: boolean
  presetContext?: PresetContextScope
  embedded?: boolean
  accountOverrides?: AccountCycleOverrideSummary[]
  onManageOverrides?: () => void
}

export function TradeManagementSection({
  targetRR,
  onTargetRRChange,
  slRules,
  onSLRulesChange,
  partialRules,
  onPartialRulesChange,
  validation,
  isLocalConnector,
  presetContext,
  embedded = false,
  accountOverrides,
  onManageOverrides,
}: TradeManagementSectionProps) {
  const reduceMotion = useReducedMotion()
  const effectiveRR = targetRR ?? 2.0
  const maxTrigger = round2(effectiveRR - MIN_SL_MOVE_GAP_R)
  const slEnabled = slRules.length > 0
  const partialEnabled = partialRules.length > 0
  const totalPartialPct = partialRules.reduce((sum, r) => sum + (Number.isFinite(r.percent) ? r.percent : 0), 0)
  const runnerPct = Math.max(0, 100 - totalPartialPct)

  const applyPreset = (preset: {
    targetRR: number | null
    slRules: SLMoveRule[]
    partialRules: PartialCloseRule[]
  }) => {
    onTargetRRChange(preset.targetRR)
    onSLRulesChange(preset.slRules.map((r) => ({ ...r })))
    onPartialRulesChange(preset.partialRules.map((r) => ({ ...r })))
  }

  const toggleSL = (checked: boolean) => {
    if (!checked) {
      onSLRulesChange([])
      return
    }
    const defaultTrigger = Math.min(1, maxTrigger)
    onSLRulesChange([{ trigger_r: Math.max(MIN_PROTECTION_TRIGGER_R, defaultTrigger), move_sl_to_r: 0 }])
  }

  const addSLStep = () => {
    if (slRules.length >= MAX_PROTECTION_STEPS) return
    const last = slRules[slRules.length - 1]
    const nextTrigger = last ? round2(Math.min(maxTrigger, last.trigger_r + 1)) : Math.min(1, maxTrigger)
    const nextMove = last
      ? round2(Math.min(Math.max(0, nextTrigger - MIN_SL_MOVE_GAP_R), last.move_sl_to_r + 1))
      : 0
    onSLRulesChange([...slRules, { trigger_r: nextTrigger, move_sl_to_r: nextMove }])
  }

  const updateSLStep = (idx: number, patch: Partial<SLMoveRule>) => {
    onSLRulesChange(slRules.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  }

  const removeSLStep = (idx: number) => {
    onSLRulesChange(slRules.filter((_, i) => i !== idx))
  }

  const togglePartial = (checked: boolean) => {
    if (!checked) {
      onPartialRulesChange([])
      return
    }
    const defaultTrigger = Math.min(1, maxTrigger)
    onPartialRulesChange([{ trigger_r: Math.max(MIN_PROTECTION_TRIGGER_R, defaultTrigger), percent: 50 }])
  }

  const addPartialStep = () => {
    if (partialRules.length >= MAX_PROTECTION_STEPS) return
    const remainingBudget = MAX_TOTAL_PARTIAL_PERCENT - totalPartialPct
    if (remainingBudget < 5) return
    const last = partialRules[partialRules.length - 1]
    const nextTrigger = last ? round2(Math.min(maxTrigger, last.trigger_r + 1)) : Math.min(1, maxTrigger)
    const suggestedPct = Math.min(remainingBudget, 30)
    onPartialRulesChange([...partialRules, { trigger_r: nextTrigger, percent: suggestedPct }])
  }

  const updatePartialStep = (idx: number, patch: Partial<PartialCloseRule>) => {
    onPartialRulesChange(partialRules.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  }

  const removePartialStep = (idx: number) => {
    onPartialRulesChange(partialRules.filter((_, i) => i !== idx))
  }

  const hasMultiStep = slRules.length > 1 || partialRules.length > 1

  return (
    <section className={embedded ? 'space-y-5' : 'space-y-5 py-6'}>
      {/* Header + Rak Top 3 Setelan Populer */}
      <div className="space-y-3">
        {!embedded && (
          <div className="flex items-center gap-1.5">
            <h3 className="text-xs font-semibold text-foreground">Trade Management</h3>
            <InfoTooltip
              align="left"
              label="Info Trade Management"
              content="Atur Target Risk:Reward (TP) hingga 6R, serta otomatisasi geser Stop Loss dan Partial Close bertahap begitu posisi profit."
            />
          </div>
        )}

        <PopularPresetsShelf
          targetRR={targetRR}
          slRules={slRules}
          partialRules={partialRules}
          onApply={applyPreset}
          contextScope={presetContext}
          compact={embedded}
        />
      </div>

      {/* Visual R-Timeline */}
      <TradeManagementTimeline
        targetRR={targetRR}
        slRules={slRules}
        partialRules={partialRules}
      />

      {/* A. Target Risk : Reward */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="custom-target-rr" className="text-xs font-medium">
            Target Risk : Reward (Take Profit)
          </Label>
          <InfoTooltip
            label="Info Target Risk Reward"
            content="Mode Ikuti Sinyal memakai TP asli dari engine (~2R). Pilih 2R–6R atau isi angka custom (1.0R–6.0R) untuk memperpanjang target TP otomatis."
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border/80 bg-muted/40 p-1"
            role="group"
            aria-label="Pilihan Target Risk Reward"
          >
            <button
              type="button"
              aria-pressed={targetRR === null}
              onClick={() => onTargetRRChange(null)}
              className={`min-h-[32px] rounded-md px-2.5 text-xs font-medium transition-colors duration-150 ${
                targetRR === null
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Ikuti Sinyal
            </button>
            {TARGET_RR_PRESETS.map((rr) => {
              const active = targetRR === rr
              return (
                <button
                  key={rr}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onTargetRRChange(rr)}
                  className={`min-h-[32px] min-w-[38px] rounded-md px-2.5 text-xs font-semibold tabular-nums transition-colors duration-150 ${
                    active
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {rr}R
                </button>
              )
            })}
          </div>

          <div className="relative w-28">
            <Input
              id="custom-target-rr"
              type="number"
              min={MIN_TARGET_RR}
              max={MAX_TARGET_RR}
              step={0.5}
              placeholder="Custom"
              value={targetRR === null ? '' : String(targetRR)}
              onChange={(e) => {
                const raw = e.target.value.trim()
                if (raw === '') {
                  onTargetRRChange(null)
                  return
                }
                const parsed = Number(raw)
                if (Number.isFinite(parsed)) onTargetRRChange(parsed)
              }}
              aria-label="Custom Target RR"
              className="h-9 pr-7 text-xs tabular-nums"
            />
            <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center font-mono text-[11px] font-medium text-muted-foreground">
              R
            </span>
          </div>
        </div>

        {validation.targetRRError && (
          <p className="text-[11px] text-destructive">{validation.targetRRError}</p>
        )}
      </div>

      {/* B. Auto Move SL (Multi-Step Break Even & Trailing) */}
      <div className="rounded-xl border border-border/75 bg-card p-3.5 sm:p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="auto-move-sl-switch" className="cursor-pointer text-xs font-semibold text-foreground">
                Auto Move SL
              </Label>
              <InfoTooltip
                align="left"
                label="Info Auto Move SL"
                content="Geser Stop Loss otomatis bertahap (maks. 4 tahap) saat profit mencapai level R. Isi 0R untuk Break Even tepat di harga entry. Jika trigger sama dengan Partial Close, SL digeser lebih dulu."
              />
            </div>
            <p className="text-[11px] text-muted-foreground">Break Even &amp; Trailing</p>
          </div>
          <Switch
            id="auto-move-sl-switch"
            checked={slEnabled}
            onCheckedChange={toggleSL}
            aria-label="Aktifkan Auto Move SL"
            className="shrink-0"
          />
        </div>

        <AnimatePresence initial={false}>
          {slEnabled && (
            <motion.div
              key="sl-rules-panel"
              initial={reduceMotion ? { opacity: 1 } : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
              className="overflow-hidden"
            >
              <div className="mt-3.5 space-y-2.5 border-t border-border/60 pt-3.5">
                <AnimatePresence initial={false}>
                  {slRules.map((rule, idx) => {
                    const rowError = validation.slErrors[idx]
                    return (
                      <motion.div
                        key={`sl-row-${idx}`}
                        layout={!reduceMotion}
                        initial={reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.98, y: -3 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={
                          reduceMotion
                            ? { opacity: 0 }
                            : { opacity: 0, scale: 0.98, transition: { duration: 0.14, ease: [0.23, 1, 0.32, 1] } }
                        }
                        transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                        className="space-y-1"
                      >
                        <div className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-2 rounded-lg border border-border/70 bg-secondary/20 p-2.5 text-xs sm:flex sm:items-center sm:gap-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-sky-500/15 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                              {idx + 1}
                            </span>
                            <span className="text-[11px] font-medium text-foreground sm:hidden">
                              Tahap {idx + 1}
                            </span>
                          </div>

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => removeSLStep(idx)}
                            aria-label={`Hapus tahap Move SL ${idx + 1}`}
                            className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive active:scale-[0.95] sm:order-last sm:ml-auto sm:h-8 sm:w-8"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>

                          <div className="col-span-2 grid grid-cols-2 gap-2.5 sm:flex sm:flex-1 sm:items-center sm:gap-2.5">
                            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                              <span className="text-[11px] text-muted-foreground sm:whitespace-nowrap">
                                Saat profit
                              </span>
                              <div className="relative sm:w-20">
                                <Input
                                  type="number"
                                  step={0.25}
                                  min={MIN_PROTECTION_TRIGGER_R}
                                  max={maxTrigger}
                                  value={Number.isFinite(rule.trigger_r) ? rule.trigger_r : ''}
                                  onChange={(e) => updateSLStep(idx, { trigger_r: Number(e.target.value) })}
                                  aria-label={`Trigger R Move SL tahap ${idx + 1}`}
                                  className="h-8 pr-6 text-xs tabular-nums"
                                />
                                <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center font-mono text-[10px] text-muted-foreground">
                                  R
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                              <span className="text-[11px] text-muted-foreground sm:whitespace-nowrap">
                                <span className="hidden sm:inline">→ </span>Geser SL ke
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => updateSLStep(idx, { move_sl_to_r: 0 })}
                                  aria-pressed={rule.move_sl_to_r === 0}
                                  className={`h-8 shrink-0 rounded-md border px-2 text-[11px] font-medium transition-[transform,colors] duration-150 active:scale-[0.96] ${
                                    rule.move_sl_to_r === 0
                                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                      : 'border-input bg-background text-muted-foreground hover:text-foreground'
                                  }`}
                                >
                                  BE
                                </button>
                                <div className="relative min-w-0 flex-1 sm:w-20 sm:flex-none">
                                  <Input
                                    type="number"
                                    step={0.25}
                                    min={0}
                                    max={Math.max(0, round2(rule.trigger_r - MIN_SL_MOVE_GAP_R))}
                                    value={Number.isFinite(rule.move_sl_to_r) ? rule.move_sl_to_r : ''}
                                    onChange={(e) => updateSLStep(idx, { move_sl_to_r: Number(e.target.value) })}
                                    aria-label={`Target SL tahap ${idx + 1}`}
                                    className="h-8 pr-6 text-xs tabular-nums"
                                  />
                                  <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center font-mono text-[10px] text-muted-foreground">
                                    R
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                        {rowError && <p className="pl-1 text-[11px] text-destructive">{rowError}</p>}
                      </motion.div>
                    )
                  })}
                </AnimatePresence>

                <div className="flex items-center justify-between pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addSLStep}
                    disabled={slRules.length >= MAX_PROTECTION_STEPS}
                    className="h-8 gap-1 text-xs active:scale-[0.97]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Tahap
                  </Button>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {slRules.length}/{MAX_PROTECTION_STEPS} tahap
                  </span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* C. Auto Partial Close (Multi-Step, Basis Lot Awal) */}
      <div className="rounded-xl border border-border/75 bg-card p-3.5 sm:p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="auto-partial-switch" className="cursor-pointer text-xs font-semibold text-foreground">
                Auto Partial Close
              </Label>
              <InfoTooltip
                align="left"
                label="Info Auto Partial Close"
                content="Tutup sebagian posisi otomatis (maks. 4 tahap). Persentase selalu dihitung dari lot awal posisi, maksimal total 90% agar minimal 10% tetap berjalan ke TP."
              />
            </div>
            {partialEnabled ? (
              <span
                className={`inline-block rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums ${
                  totalPartialPct > MAX_TOTAL_PARTIAL_PERCENT
                    ? 'bg-destructive/15 text-destructive'
                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                Terpakai {totalPartialPct}% · Sisa {runnerPct}%
              </span>
            ) : (
              <p className="text-[11px] text-muted-foreground">Take profit bertahap dari lot awal</p>
            )}
          </div>
          <Switch
            id="auto-partial-switch"
            checked={partialEnabled}
            onCheckedChange={togglePartial}
            aria-label="Aktifkan Auto Partial Close"
            className="shrink-0"
          />
        </div>

        <AnimatePresence initial={false}>
          {partialEnabled && (
            <motion.div
              key="partial-rules-panel"
              initial={reduceMotion ? { opacity: 1 } : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
              className="overflow-hidden"
            >
              <div className="mt-3.5 space-y-2.5 border-t border-border/60 pt-3.5">
                <AnimatePresence initial={false}>
                  {partialRules.map((rule, idx) => {
                    const rowError = validation.partialErrors[idx]
                    return (
                      <motion.div
                        key={`pc-row-${idx}`}
                        layout={!reduceMotion}
                        initial={reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.98, y: -3 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={
                          reduceMotion
                            ? { opacity: 0 }
                            : { opacity: 0, scale: 0.98, transition: { duration: 0.14, ease: [0.23, 1, 0.32, 1] } }
                        }
                        transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                        className="space-y-1"
                      >
                        <div className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-2 rounded-lg border border-border/70 bg-secondary/20 p-2.5 text-xs sm:flex sm:items-center sm:gap-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                              {idx + 1}
                            </span>
                            <span className="text-[11px] font-medium text-foreground sm:hidden">
                              Tahap {idx + 1}
                            </span>
                          </div>

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => removePartialStep(idx)}
                            aria-label={`Hapus tahap Partial Close ${idx + 1}`}
                            className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive active:scale-[0.95] sm:order-last sm:ml-auto sm:h-8 sm:w-8"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>

                          <div className="col-span-2 grid grid-cols-2 gap-2.5 sm:flex sm:flex-1 sm:items-center sm:gap-2.5">
                            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                              <span className="text-[11px] text-muted-foreground sm:whitespace-nowrap">
                                Saat profit
                              </span>
                              <div className="relative sm:w-20">
                                <Input
                                  type="number"
                                  step={0.25}
                                  min={MIN_PROTECTION_TRIGGER_R}
                                  max={maxTrigger}
                                  value={Number.isFinite(rule.trigger_r) ? rule.trigger_r : ''}
                                  onChange={(e) => updatePartialStep(idx, { trigger_r: Number(e.target.value) })}
                                  aria-label={`Trigger R Partial Close tahap ${idx + 1}`}
                                  className="h-8 pr-6 text-xs tabular-nums"
                                />
                                <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center font-mono text-[10px] text-muted-foreground">
                                  R
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                              <span className="text-[11px] text-muted-foreground sm:whitespace-nowrap">
                                <span className="hidden sm:inline">→ </span>Tutup{' '}
                                <span className="sm:hidden">(% lot)</span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                <div className="relative min-w-0 flex-1 sm:w-20 sm:flex-none">
                                  <Input
                                    type="number"
                                    inputMode="numeric"
                                    step={5}
                                    min={5}
                                    max={MAX_TOTAL_PARTIAL_PERCENT}
                                    value={Number.isFinite(rule.percent) ? rule.percent : ''}
                                    onChange={(e) => updatePartialStep(idx, { percent: Math.round(Number(e.target.value)) })}
                                    aria-label={`Persentase Partial Close tahap ${idx + 1}`}
                                    className="h-8 pr-6 text-xs tabular-nums"
                                  />
                                  <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center font-mono text-[10px] text-muted-foreground">
                                    %
                                  </span>
                                </div>
                                <span className="hidden text-muted-foreground sm:inline">lot awal</span>
                              </div>
                            </div>
                          </div>
                        </div>
                        {rowError && <p className="pl-1 text-[11px] text-destructive">{rowError}</p>}
                      </motion.div>
                    )
                  })}
                </AnimatePresence>

                {validation.partialTotalError && (
                  <p className="text-[11px] text-destructive">{validation.partialTotalError}</p>
                )}

                <div className="flex items-center justify-between pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addPartialStep}
                    disabled={
                      partialRules.length >= MAX_PROTECTION_STEPS ||
                      totalPartialPct >= MAX_TOTAL_PARTIAL_PERCENT
                    }
                    className="h-8 gap-1 text-xs active:scale-[0.97]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Tahap
                  </Button>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {partialRules.length}/{MAX_PROTECTION_STEPS} tahap
                  </span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Catatan halus khusus akun konektor lokal bila multi-step aktif */}
      {isLocalConnector && hasMultiStep && (
        <div className="flex items-start gap-2 rounded-lg border border-border/70 bg-muted/35 px-3 py-2 text-[11px] text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground/70" aria-hidden="true" />
          <span>
            Target RR langsung aktif di semua konektor. Multi-step SL/Partial di MT5 EA / Desktop / Android memerlukan pembaruan konektor versi terbaru; versi lama tetap menjalankan tahap 1.
          </span>
        </div>
      )}

      {/* Indikator ringkas bila akun punya override khusus per time cycle */}
      {!embedded && accountOverrides && accountOverrides.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-secondary/25 px-3.5 py-2.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-foreground" aria-hidden="true" />
            <span className="truncate">
              <strong className="font-semibold text-foreground">
                {accountOverrides.length} cycle
              </strong>{' '}
              memakai setelan khusus (
              {accountOverrides
                .slice(0, 2)
                .map((o) => `${o.symbol} ${o.htf}–${o.ltf}`)
                .join(', ')}
              {accountOverrides.length > 2 ? `, +${accountOverrides.length - 2} lainnya` : ''})
            </span>
          </div>
          {onManageOverrides && (
            <button
              type="button"
              onClick={onManageOverrides}
              className="inline-flex shrink-0 items-center gap-1 font-semibold text-foreground transition-colors hover:text-foreground/75"
            >
              <span>Kelola di Pengaturan Pair</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </section>
  )
}
