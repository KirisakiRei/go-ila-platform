import { useMemo } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Shield, Scissors, Target } from 'lucide-react'
import type { PartialCloseRule, SLMoveRule } from '@/types/api'

type TradeManagementTimelineProps = {
  targetRR: number | null
  slRules: SLMoveRule[]
  partialRules: PartialCloseRule[]
}

type TimelineEvent = {
  id: string
  triggerR: number
  kind: 'sl' | 'partial'
  label: string
  detail: string
}

function fmtR(v: number): string {
  const rounded = Math.round(v * 100) / 100
  if (rounded === 0) return 'BE'
  const txt = Number.isInteger(rounded) ? String(rounded) : String(rounded)
  return rounded > 0 ? `+${txt}R` : `${txt}R`
}

export function TradeManagementTimeline({
  targetRR,
  slRules,
  partialRules,
}: TradeManagementTimelineProps) {
  const reduceMotion = useReducedMotion()
  const effectiveMaxR = targetRR && targetRR >= 1 ? targetRR : 2
  const totalPartialPct = partialRules.reduce((acc, r) => acc + (Number.isFinite(r.percent) ? r.percent : 0), 0)
  const runnerPct = Math.max(0, 100 - totalPartialPct)

  const events = useMemo<TimelineEvent[]>(() => {
    const list: TimelineEvent[] = []
    slRules.forEach((rule, idx) => {
      if (!Number.isFinite(rule.trigger_r) || rule.trigger_r <= 0) return
      list.push({
        id: `sl-${idx}-${rule.trigger_r}-${rule.move_sl_to_r}`,
        triggerR: rule.trigger_r,
        kind: 'sl',
        label: rule.move_sl_to_r === 0 ? 'SL → BE' : `SL → ${fmtR(rule.move_sl_to_r)}`,
        detail: `Saat profit ${fmtR(rule.trigger_r)}, geser SL ke ${rule.move_sl_to_r === 0 ? 'Break Even (0R)' : fmtR(rule.move_sl_to_r)}`,
      })
    })
    partialRules.forEach((rule, idx) => {
      if (!Number.isFinite(rule.trigger_r) || rule.trigger_r <= 0) return
      list.push({
        id: `pc-${idx}-${rule.trigger_r}-${rule.percent}`,
        triggerR: rule.trigger_r,
        kind: 'partial',
        label: `TP ${rule.percent}%`,
        detail: `Saat profit ${fmtR(rule.trigger_r)}, tutup ${rule.percent}% dari lot awal`,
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

  // Posisi pada track: -1R = 0%, 0R = 1/(maxR+1), +maxR = 100%.
  const pctOfR = (r: number) => {
    const span = effectiveMaxR + 1
    const raw = ((r + 1) / span) * 100
    return Math.min(94, Math.max(6, raw))
  }

  const entryPct = pctOfR(0)

  return (
    <div
      className="rounded-xl border border-border/80 bg-secondary/25 p-3.5 sm:p-4"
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
                  initial={reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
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
              {events.map((ev) => (
                <motion.span
                  key={ev.id}
                  layout={!reduceMotion}
                  initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
                  transition={{ duration: 0.16 }}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                    ev.kind === 'sl'
                      ? 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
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
                </motion.span>
              ))}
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

      {/* Mobile (< 640px): Compact Vertical Step List */}
      <div className="mt-3 space-y-1.5 sm:hidden">
        <div className="flex items-center gap-2 text-[11px]">
          <span className="h-2 w-2 rounded-full bg-rose-500" aria-hidden="true" />
          <span className="w-12 font-mono font-semibold text-rose-600 dark:text-rose-400 tabular-nums">-1R</span>
          <span className="text-muted-foreground">Stop Loss awal</span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <span className="h-2 w-2 rounded-full bg-foreground" aria-hidden="true" />
          <span className="w-12 font-mono font-semibold text-foreground tabular-nums">0R</span>
          <span className="text-muted-foreground">Harga Entry</span>
        </div>
        {events.map((ev) => (
          <div key={ev.id} className="flex items-center gap-2 text-[11px]">
            <span
              className={`h-2 w-2 rounded-full ${ev.kind === 'sl' ? 'bg-sky-500' : 'bg-emerald-500'}`}
              aria-hidden="true"
            />
            <span className="w-12 font-mono font-semibold text-foreground tabular-nums">{fmtR(ev.triggerR)}</span>
            <span className="font-medium text-foreground">{ev.label}</span>
          </div>
        ))}
        <div className="flex items-center gap-2 text-[11px]">
          <span className="h-2 w-2 rounded-full bg-emerald-600 dark:bg-emerald-400" aria-hidden="true" />
          <span className="w-12 font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {targetRR ? `+${effectiveMaxR}R` : 'Sinyal'}
          </span>
          <span className="text-muted-foreground">
            Take Profit ({runnerPct}% sisa lot)
          </span>
        </div>
      </div>
    </div>
  )
}
