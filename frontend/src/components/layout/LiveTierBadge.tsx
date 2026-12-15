import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui'
import { tierLabel, tierRank } from '@/lib/tier'
import { cn } from '@/lib/utils'

type LiveTierBadgeProps = {
  tier?: string | null
  variant?: 'muted' | 'solid'
  className?: string
}

/**
 * Menampilkan label tier aktif pengguna dan memberi kilau halus satu kali
 * ketika tier naik secara live tanpa muat ulang halaman.
 */
export function LiveTierBadge({ tier, variant = 'muted', className }: LiveTierBadgeProps) {
  const prevTierRef = useRef(tier)
  const [upgraded, setUpgraded] = useState(false)

  useEffect(() => {
    const prev = prevTierRef.current
    prevTierRef.current = tier
    if (!prev || prev === tier) return
    if (tierRank(tier) > tierRank(prev)) {
      setUpgraded(true)
      const timer = window.setTimeout(() => setUpgraded(false), 1200)
      return () => window.clearTimeout(timer)
    }
  }, [tier])

  if (variant === 'solid') {
    return (
      <span
        className={cn(
          'rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider transition-colors duration-200',
          upgraded
            ? 'ui-tier-upgraded bg-emerald-600 text-white dark:bg-emerald-500'
            : 'bg-foreground text-background',
          className,
        )}
      >
        {tierLabel(tier)}
      </span>
    )
  }

  return (
    <Badge
      variant="muted"
      className={cn(
        'transition-colors duration-200',
        upgraded &&
          'ui-tier-upgraded border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        className,
      )}
    >
      {tierLabel(tier)}
    </Badge>
  )
}
