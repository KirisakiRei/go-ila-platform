import { useMemo, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Shield, Scissors, Target } from 'lucide-react'
import type { PartialCloseRule, SLMoveRule } from '@/types/api'

type TradeManagementTimelineProps = {
  targetRR: number | null
  slRules: SLMoveRule[]
  partialRules: PartialCloseRule[]
  embedded?: boolean
}

type TimelineEvent = {
  id: string
  triggerR: number
  kind: 'sl' | 'partial'
  label: string
  detail: string
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const

function fmtR(v: number): string {
  const rounded = Math.round(v * 100) / 100
  if (rounded === 0) return 'BE'
  return rounded > 0 ? `+${rounded}R` : `${rounded}R`
}

export function TradeManagementTimeline({
  targetRR,
  slRules,
  partialRules,
  embedded = false,
}: TradeManagementTimelineProps) {
  const reduceMotion = useReducedMotion()
  const [openTipId, setOpenTipId] = useState<string | null>(null)
  const effectiveMaxR = targetRR && targetRR >= 1 ? targetRR : 2
  const totalPartialPct = partialRules.reduce((acc, r) => acc + (Number.isFinite(r.percent) ? r.percent : 0), 0)
  const runnerPct = Math.max(0, 100 - totalPartialPct)

  const events = useMemo<TimelineEvent[]>(() => {
    const list: TimelineEvent[] = []
    slRules.forEach((rule, idx) => {
      if (!Number.isFinite(rule.trigger_r) || rule.trigger_r <= 0 || !Number.isFinite(rule.move_sl_to_r)) return
      list.push({
        id: `sl-${idx}-${rule.trigger_r}-${rule.move_sl_to_r}`,
        triggerR: rule.trigger_r,
        kind: 'sl',
        label: rule.move_sl_to_r === 0 ? 'SL → BE' : `SL → ${fmtR(rule.move_sl_to_r)}`,
        detail:
          rule.move_sl_to_r === 0
            ? `Saat profit sentuh ${fmtR(rule.trigger_r)}, SL digeser ke titik impas (BE / 0R).`
            : `Saat profit sentuh ${fmtR(rule.trigger_r)}, SL digeser ke ${fmtR(rule.move_sl_to_r)} untuk kunci profit.`,
      })
    })
    partialRules.forEach((rule, idx) => {
      if (!Number.isFinite(rule.trigger_r) || rule.trigger_r <= 0 || !Number.isFinite(rule.percent)) return
      list.push({
        id: `pc-${idx}-${rule.trigger_r}-${rule.percent}`,
        triggerR: rule.trigger_r,
        kind: 'partial',
        label: `TP ${rule.percent}%`,
        detail: `Saat profit sentuh ${fmtR(rule.trigger_r)}, tutup sebagian ${rule.percent}% posisi (partial TP).`,
      })
    })
    // Jika trigger R sama, SL dijalankan lebih dulu sebelum Partial Close.
    return list.sort((a, b) => {
      if (a.triggerR !== b.triggerR) return a.triggerR - b.triggerR
      return a.kind === 'sl' && b.kind === 'partial' ? -1 : a.kind === 'partial' && b.kind === 'sl' ? 1 : 0
    })
  }, [slRules, partialRules])

  // Grup berdasarkan triggerR agar marker dengan R sama tampil rapi bertumpuk di satu titik track.
  const groupedTriggers = useMemo(() => {
    const map = new Map<number, TimelineEvent[]>()
    for (const ev of events) {
      const key = Math.round(ev.triggerR * 100) / 100
      const bucket = map.get(key)
      if (bucket) bucket.push(ev)
      else map.set(key, [ev])
    }
    return Array.from(map.entries()).map(([triggerR, items]) => ({ triggerR, items }))
  }, [events])

  // Urutan menurun (R tertinggi di atas) untuk diagram vertikal mobile ala Long Position.
  const groupedTriggersDesc = useMemo(
    () => [...groupedTriggers].reverse(),
    [groupedTriggers],
  )

  // Posisi pada track: -1R = 0%, 0R = 1/(maxR+1), +maxR = 100%.
  const pctOfR = (r: number) => {
    const span = effectiveMaxR + 1
    const raw = ((r + 1) / span) * 100
    return Math.min(94, Math.max(6, raw))
  }

  const entryPct = pctOfR(0)
  // Tinggi minimum zona profit pada mobile naik proporsional terhadap Target RR, tetap ringkas.
  const mobileRewardMinH = 64 + Math.min(5, Math.max(0, effectiveMaxR - 1)) * 10

  return (
    <div
      className={
        embedded
          ? 'border-t border-border/50 pt-3'
          : 'rounded-xl border border-border/80 bg-secondary/25 p-3.5 sm:p-4'
      }
      aria-label="Pratinjau jalur Trade Management"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-foreground">Peta Eksekusi Posisi</span>
        <div className="flex flex-wrap items-center gap-3 text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-sky-500" aria-hidden="true" />
            Move SL ({slRules.length})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            Partial ({partialRules.length})
          </span>
          <span className="font-medium text-foreground">
            Target: {targetRR ? `+${effectiveMaxR}R` : 'Ikuti Sinyal (~2R)'}
          </span>
        </div>
      </div>

      {/* Desktop / Tablet: Horizontal Interactive R-Track */}
      <div className="mt-5 hidden sm:block">
        <div className="relative h-16 px-2">
          {/* Base Track */}
          <div className="absolute left-2 right-2 top-6 h-1.5 rounded-full bg-border/80" />
          {/* Risk Segment (-1R to 0R) */}
          <motion.div
            layout={!reduceMotion}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="absolute left-2 top-6 h-1.5 rounded-l-full bg-rose-500/45"
            style={{ width: `calc(${entryPct}% - 8px)` }}
          />
          {/* Reward Segment (0R to TP) */}
          <motion.div
            layout={!reduceMotion}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-2 top-6 h-1.5 rounded-r-full bg-emerald-500/45"
            style={{ left: `${entryPct}%` }}
          />

          {/* Node SL Awal (-1R) */}
          <div className="absolute left-2 top-4 flex -translate-x-1/2 flex-col items-center">
            <span className="h-3.5 w-3.5 rounded-full border-2 border-rose-500 bg-background" />
            <span className="mt-1.5 font-mono text-[10px] font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
              -1R
            </span>
            <span className="text-[10px] text-muted-foreground">SL</span>
          </div>

          {/* Node Entry (0R) */}
          <motion.div
            layout={!reduceMotion}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="absolute top-4 flex -translate-x-1/2 flex-col items-center"
            style={{ left: `${entryPct}%` }}
          >
            <span className="h-3.5 w-3.5 rounded-full border-2 border-foreground bg-background" />
            <span className="mt-1.5 font-mono text-[10px] font-semibold text-foreground tabular-nums">
              0R
            </span>
            <span className="text-[10px] text-muted-foreground">Entry</span>
          </motion.div>

          {/* Milestone Markers */}
          <AnimatePresence initial={false}>
            {groupedTriggers.map((group) => {
              const leftPct = pctOfR(group.triggerR)
              const hasSL = group.items.some((it) => it.kind === 'sl')
              const hasPartial = group.items.some((it) => it.kind === 'partial')
              const dotClass =
                hasSL && hasPartial
                  ? 'border-sky-500 bg-emerald-500'
                  : hasSL
                    ? 'border-sky-500 bg-sky-500'
                    : 'border-emerald-500 bg-emerald-500'
              return (
                <motion.div
                  key={group.triggerR}
                  layout={!reduceMotion}
                  initial={reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.92 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                  className="absolute top-4 flex -translate-x-1/2 flex-col items-center"
                  style={{ left: `${leftPct}%` }}
                >
                  <span
                    className={`h-3.5 w-3.5 rounded-full border-2 shadow-xs ${dotClass}`}
                    title={group.items.map((it) => it.detail).join(' · ')}
                  />
                  <span className="mt-1.5 font-mono text-[10px] font-semibold text-foreground tabular-nums">
                    {fmtR(group.triggerR)}
                  </span>
                </motion.div>
              )
            })}
          </AnimatePresence>

          {/* Node Target TP */}
          <div className="absolute right-2 top-4 flex translate-x-1/2 flex-col items-center">
            <span className="h-3.5 w-3.5 rounded-full border-2 border-emerald-600 bg-emerald-500 dark:border-emerald-400" />
            <span className="mt-1.5 font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
              {targetRR ? `+${effectiveMaxR}R` : 'Sinyal'}
            </span>
            <span className="text-[10px] text-muted-foreground">TP</span>
          </div>
        </div>

        {/* Ordered Milestone Chips (no overlap even with 4+4 rules) */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
          {events.length === 0 ? (
            <span className="text-[11px] text-muted-foreground">
              Belum ada aturan otomatis. Posisi berjalan penuh 100% sampai SL atau TP.
            </span>
          ) : (
            <AnimatePresence initial={false}>
              {events.map((ev) => {
                const isOpen = openTipId === ev.id
                return (
                  <motion.div
                    key={ev.id}
                    layout={!reduceMotion}
                    initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
                    transition={{ duration: 0.16 }}
                    className="group/chip relative inline-flex"
                  >
                    <button
                      type="button"
                      aria-label={ev.detail}
                      onClick={() => setOpenTipId((prev) => (prev === ev.id ? null : ev.id))}
                      onBlur={() => setOpenTipId((prev) => (prev === ev.id ? null : prev))}
                      className={`inline-flex cursor-help items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums transition-[border-color,background-color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        ev.kind === 'sl'
                          ? 'border-sky-500/30 bg-sky-500/10 text-sky-700 hover:border-sky-500/60 dark:text-sky-300'
                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:border-emerald-500/60 dark:text-emerald-300'
                      }`}
                    >
                      {ev.kind === 'sl' ? (
                        <Shield className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <Scissors className="h-3 w-3 shrink-0" aria-hidden="true" />
                      )}
                      <span className="font-mono">{fmtR(ev.triggerR)}</span>
                      <span className="opacity-70">→</span>
                      <span>{ev.label}</span>
                    </button>
                    <div
                      role="tooltip"
                      className={`pointer-events-none absolute bottom-full left-0 z-30 mb-1.5 w-max max-w-[240px] origin-bottom-left rounded-lg border border-border bg-popover px-2.5 py-1.5 text-left text-[11px] font-normal leading-snug text-popover-foreground shadow-md transition-[opacity,transform] duration-150 ease-out ${
                        isOpen
                          ? 'scale-100 opacity-100'
                          : 'scale-95 opacity-0 group-hover/chip:scale-100 group-hover/chip:opacity-100 group-focus-within/chip:scale-100 group-focus-within/chip:opacity-100'
                      }`}
                    >
                      {ev.detail}
                    </div>
                  </motion.div>
                )
              })}
            </AnimatePresence>
          )}
          {events.length > 0 && (
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
              <Target className="h-3 w-3 text-emerald-500" aria-hidden="true" />
              Sisa {runnerPct}% ke TP {targetRR ? `+${effectiveMaxR}R` : 'Sinyal'}
            </span>
          )}
        </div>
      </div>

      {/* Mobile (< 640px): Vertical Long Position Diagram ala TradingView */}
      <div className="mt-3.5 sm:hidden" aria-label="Diagram vertikal rasio Risk Reward">
        <div className="overflow-hidden rounded-lg border border-border/70 bg-background/60">
          {/* Reward Zone (TP di atas → Entry 0R) */}
          <div className="relative border-t-2 border-emerald-500 bg-emerald-500/[0.08] px-3 py-2.5 dark:bg-emerald-500/[0.11]">
            {/* Rel vertikal hijau (pusat 18px sejajar dengan semua node) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 left-[17px] top-3 w-[2px] rounded-t-full bg-emerald-500/75"
            />

            {/* Header level Take Profit */}
            <div className="relative flex items-center justify-between gap-2 pl-5">
              <span
                aria-hidden="true"
                className="absolute left-0 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-emerald-600 bg-emerald-500 ring-2 ring-background dark:border-emerald-400"
              />
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                  {targetRR ? `+${effectiveMaxR}R` : 'Sinyal'}
                </span>
                <span className="text-[10.5px] font-medium text-emerald-700/80 dark:text-emerald-300/80">
                  TP
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300 tabular-nums">
                <Target className="h-3 w-3 shrink-0" aria-hidden="true" />
                Sisa {runnerPct}% lot
              </span>
            </div>

            {/* Area milestone di dalam zona profit (urutan R tertinggi ke terendah) */}
            <motion.div
              layout={!reduceMotion}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              style={{ minHeight: `${mobileRewardMinH}px` }}
              className="relative mt-2.5 flex flex-col justify-center gap-2 py-1"
            >
              {groupedTriggersDesc.length === 0 ? (
                <div className="pl-5 text-[11px] text-muted-foreground">
                  Belum ada proteksi · berjalan penuh 100% ke TP
                </div>
              ) : (
                <AnimatePresence initial={false}>
                  {groupedTriggersDesc.map((group) => {
                    const hasSL = group.items.some((it) => it.kind === 'sl')
                    const hasPartial = group.items.some((it) => it.kind === 'partial')
                    const dotClass =
                      hasSL && hasPartial
                        ? 'border-sky-500 bg-emerald-500'
                        : hasSL
                          ? 'border-sky-500 bg-sky-500'
                          : 'border-emerald-500 bg-emerald-500'
                    const lineClass =
                      hasSL && !hasPartial
                        ? 'border-sky-500/35'
                        : 'border-emerald-500/35'

                    return (
                      <motion.div
                        key={group.triggerR}
                        layout={!reduceMotion}
                        initial={reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={
                          reduceMotion
                            ? { opacity: 0 }
                            : { opacity: 0, scale: 0.96, transition: { duration: 0.14, ease: EASE_OUT } }
                        }
                        transition={{ duration: 0.18, ease: EASE_OUT }}
                        className="relative flex items-center gap-2 pl-5"
                      >
                        <span
                          aria-hidden="true"
                          className={`absolute left-[1px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border-2 ring-2 ring-background ${dotClass}`}
                        />
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-foreground tabular-nums">
                          {fmtR(group.triggerR)}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`min-w-[12px] flex-1 border-t border-dashed ${lineClass}`}
                        />
                        <div className="flex flex-wrap justify-end gap-1">
                          {group.items.map((ev) => {
                            const mobileKey = `m-${ev.id}`
                            const isOpen = openTipId === mobileKey
                            return (
                              <div key={ev.id} className="group/mchip relative inline-flex">
                                <button
                                  type="button"
                                  aria-label={ev.detail}
                                  onClick={() =>
                                    setOpenTipId((prev) => (prev === mobileKey ? null : mobileKey))
                                  }
                                  onBlur={() =>
                                    setOpenTipId((prev) => (prev === mobileKey ? null : prev))
                                  }
                                  className={`inline-flex cursor-help items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums transition-[border-color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                    ev.kind === 'sl'
                                      ? 'border-sky-500/35 bg-sky-500/12 text-sky-700 hover:border-sky-500/60 dark:text-sky-300'
                                      : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 hover:border-emerald-500/60 dark:text-emerald-300'
                                  }`}
                                >
                                  {ev.kind === 'sl' ? (
                                    <Shield className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                  ) : (
                                    <Scissors className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                  )}
                                  <span>{ev.label}</span>
                                </button>
                                <div
                                  role="tooltip"
                                  className={`pointer-events-none absolute bottom-full right-0 z-30 mb-1.5 w-max max-w-[220px] origin-bottom-right rounded-lg border border-border bg-popover px-2.5 py-1.5 text-left text-[11px] font-normal leading-snug text-popover-foreground shadow-md transition-[opacity,transform] duration-150 ease-out ${
                                    isOpen
                                      ? 'scale-100 opacity-100'
                                      : 'scale-95 opacity-0 group-hover/mchip:scale-100 group-hover/mchip:opacity-100 group-focus-within/mchip:scale-100 group-focus-within/mchip:opacity-100'
                                  }`}
                                >
                                  {ev.detail}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              )}
            </motion.div>
          </div>

          {/* Garis Entry (0R) */}
          <div className="relative flex items-center justify-between border-y border-foreground/30 bg-background/95 px-3 py-1.5">
            <span
              aria-hidden="true"
              className="absolute left-[12px] top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-foreground bg-background"
            />
            <span className="pl-5 font-mono text-[11px] font-bold text-foreground tabular-nums">
              0R
            </span>
            <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
              Entry
            </span>
          </div>

          {/* Risk Zone (Entry 0R → SL -1R di bawah) */}
          <div className="relative flex min-h-[52px] flex-col justify-end border-b-2 border-rose-500 bg-rose-500/[0.08] px-3 py-2.5 dark:bg-rose-500/[0.11]">
            {/* Rel vertikal merah (pusat 18px sejajar dengan semua node) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-3 left-[17px] top-0 w-[2px] rounded-b-full bg-rose-500/75"
            />
            <div className="relative flex items-center justify-between gap-2 pl-5">
              <span
                aria-hidden="true"
                className="absolute left-0 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-rose-500 bg-background ring-2 ring-background"
              />
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[11px] font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                  -1R
                </span>
                <span className="text-[10.5px] font-medium text-rose-600/80 dark:text-rose-400/80">
                  SL
                </span>
              </div>
              <span className="text-[10.5px] text-rose-700/80 dark:text-rose-300/80">
                Stop Loss awal
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
