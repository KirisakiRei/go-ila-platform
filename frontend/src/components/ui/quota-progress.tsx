import { cn } from '@/lib/utils'

export type QuotaUrgency = 'high' | 'medium' | 'low' | 'critical'

/**
 * Menentukan tingkat urgensi dari rasio kuota tersisa:
 * >50% hijau, 26–50% kuning, 11–25% oranye, <=10% (termasuk 0) merah.
 */
export function quotaUrgencyLevel(remaining: number, max: number): QuotaUrgency {
  if (max <= 0 || remaining <= 0) return 'critical'
  const ratio = Math.min(1, remaining / max)
  if (ratio > 0.5) return 'high'
  if (ratio > 0.25) return 'medium'
  if (ratio > 0.1) return 'low'
  return 'critical'
}

const DEFAULT_TONE: Record<QuotaUrgency, { text: string; bar: string; dot: string; border: string }> = {
  high: {
    text: 'text-emerald-700 dark:text-emerald-400',
    bar: 'bg-emerald-500',
    dot: 'bg-emerald-500',
    border: 'border-emerald-500/25',
  },
  medium: {
    text: 'text-amber-700 dark:text-amber-400',
    bar: 'bg-amber-500',
    dot: 'bg-amber-500',
    border: 'border-amber-500/30',
  },
  low: {
    text: 'text-orange-700 dark:text-orange-400',
    bar: 'bg-orange-500',
    dot: 'bg-orange-500',
    border: 'border-orange-500/35',
  },
  critical: {
    text: 'text-rose-700 dark:text-rose-400',
    bar: 'bg-rose-500',
    dot: 'bg-rose-500',
    border: 'border-rose-500/40',
  },
}

const DARK_TONE: Record<QuotaUrgency, { text: string; bar: string; dot: string; border: string }> = {
  high: {
    text: 'text-emerald-300',
    bar: 'bg-emerald-400',
    dot: 'bg-emerald-400',
    border: 'border-emerald-400/25',
  },
  medium: {
    text: 'text-amber-300',
    bar: 'bg-amber-400',
    dot: 'bg-amber-400',
    border: 'border-amber-400/30',
  },
  low: {
    text: 'text-orange-300',
    bar: 'bg-orange-400',
    dot: 'bg-orange-400',
    border: 'border-orange-400/35',
  },
  critical: {
    text: 'text-rose-300',
    bar: 'bg-rose-500',
    dot: 'bg-rose-400',
    border: 'border-rose-400/40',
  },
}

export function QuotaProgressBar({
  remaining,
  max,
  variant = 'default',
  lang = 'id',
  className,
}: {
  remaining: number
  max: number
  variant?: 'default' | 'dark'
  lang?: 'id' | 'en'
  className?: string
}) {
  if (max <= 0) return null

  const safeRemaining = Math.max(0, Math.min(max, remaining))
  const used = max - safeRemaining
  const rawPct = Math.round((used / max) * 100)
  const displayPct = safeRemaining > 0 && rawPct >= 100 ? 99 : rawPct
  const barWidthPct = used > 0 && displayPct < 2 ? 2 : displayPct

  const level = quotaUrgencyLevel(safeRemaining, max)
  const tone = variant === 'dark' ? DARK_TONE[level] : DEFAULT_TONE[level]
  const isFull = safeRemaining === 0

  const leftLabel =
    lang === 'en'
      ? isFull
        ? `All slots claimed · 0 of ${max}`
        : `${safeRemaining} of ${max} slots left`
      : isFull
        ? `Kuota penuh · 0 dari ${max} slot`
        : `Sisa ${safeRemaining} slot dari ${max}`

  const rightLabel =
    lang === 'en' ? `${displayPct}% claimed` : `${displayPct}% terisi`

  return (
    <div
      data-urgency={level}
      className={cn(
        'space-y-2 rounded-xl border px-3.5 py-3',
        variant === 'dark'
          ? cn('bg-white/[0.03]', tone.border)
          : cn('bg-card', tone.border),
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3 text-xs tabular-nums">
        <span className={cn('inline-flex items-center gap-2 font-semibold', tone.text)}>
          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', tone.dot)} aria-hidden="true" />
          <span>{leftLabel}</span>
        </span>
        <span
          className={cn(
            'text-[11px] font-medium',
            variant === 'dark' ? 'text-zinc-400' : 'text-muted-foreground',
          )}
        >
          {rightLabel}
        </span>
      </div>

      <div
        role="progressbar"
        aria-label={leftLabel}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={used}
        className={cn(
          'h-2 w-full overflow-hidden rounded-full',
          variant === 'dark' ? 'bg-white/10' : 'bg-secondary',
        )}
      >
        <div
          className={cn(
            'h-full rounded-full transition-all duration-300 motion-reduce:transition-none',
            tone.bar,
          )}
          style={{ width: `${barWidthPct}%` }}
        />
      </div>
    </div>
  )
}
