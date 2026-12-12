import type {
  CycleBiasFilter,
  CycleHTFTypeFilter,
  TimeframeSwitchItem,
  TimeframeSwitchMatrix,
} from '@/types/api'

export function normalizeBiasFilter(v?: string | null): CycleBiasFilter {
  const s = (v ?? '').trim().toLowerCase()
  if (s === 'bullish') return 'bullish'
  if (s === 'bearish') return 'bearish'
  return 'both'
}

export function normalizeHTFTypeFilter(v?: string | null): CycleHTFTypeFilter {
  const s = (v ?? '').trim().toLowerCase()
  if (s === 'erl') return 'erl'
  if (s === 'irl') return 'irl'
  return 'both'
}

export function hasCustomCycleFilter(
  item?: Pick<TimeframeSwitchItem, 'bias_filter' | 'htf_type_filter'> | null,
): boolean {
  if (!item) return false
  return (
    normalizeBiasFilter(item.bias_filter) !== 'both' ||
    normalizeHTFTypeFilter(item.htf_type_filter) !== 'both'
  )
}

export const BIAS_FILTER_META: Record<
  CycleBiasFilter,
  {
    label: string
    shortLabel: string
    onlyLabel: string
    hint: string
    activeClass: string
    chipClass: string
  }
> = {
  both: {
    label: 'Semua Arah',
    shortLabel: 'Both',
    onlyLabel: 'Semua Arah',
    hint: 'Bullish & Bearish',
    activeClass:
      'border-foreground bg-foreground text-background shadow-xs',
    chipClass:
      'border-border bg-secondary/60 text-foreground',
  },
  bullish: {
    label: 'Bullish',
    shortLabel: 'Bullish',
    onlyLabel: 'Bullish Only',
    hint: 'Hanya setup BUY',
    activeClass:
      'border-emerald-600/50 bg-emerald-500/15 text-emerald-800 dark:border-emerald-400/50 dark:bg-emerald-500/15 dark:text-emerald-300 shadow-xs',
    chipClass:
      'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  bearish: {
    label: 'Bearish',
    shortLabel: 'Bearish',
    onlyLabel: 'Bearish Only',
    hint: 'Hanya setup SELL',
    activeClass:
      'border-rose-600/50 bg-rose-500/15 text-rose-800 dark:border-rose-400/50 dark:bg-rose-500/15 dark:text-rose-300 shadow-xs',
    chipClass:
      'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
}

export const HTF_TYPE_FILTER_META: Record<
  CycleHTFTypeFilter,
  {
    label: string
    shortLabel: string
    onlyLabel: string
    hint: string
    activeClass: string
    chipClass: string
  }
> = {
  both: {
    label: 'Semua HTF',
    shortLabel: 'Both',
    onlyLabel: 'ERL & IRL',
    hint: 'ERL & IRL',
    activeClass:
      'border-foreground bg-foreground text-background shadow-xs',
    chipClass:
      'border-border bg-secondary/60 text-foreground',
  },
  erl: {
    label: 'ERL',
    shortLabel: 'ERL',
    onlyLabel: 'ERL Only',
    hint: 'Swing High / Low',
    activeClass:
      'border-amber-600/50 bg-amber-500/15 text-amber-800 dark:border-amber-400/50 dark:bg-amber-500/15 dark:text-amber-300 shadow-xs',
    chipClass:
      'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  irl: {
    label: 'IRL',
    shortLabel: 'IRL',
    onlyLabel: 'IRL Only',
    hint: 'FVG (SIBI / BISI)',
    activeClass:
      'border-sky-600/50 bg-sky-500/15 text-sky-800 dark:border-sky-400/50 dark:bg-sky-500/15 dark:text-sky-300 shadow-xs',
    chipClass:
      'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
}

export function describeCycleFilterImpact(
  bias: CycleBiasFilter,
  htfType: CycleHTFTypeFilter,
): string {
  if (bias === 'both' && htfType === 'both') {
    return 'Semua setup (Bullish & Bearish dari ERL maupun IRL) masuk ke radar, notifikasi, dan eksekusi.'
  }
  const parts: string[] = []
  if (bias !== 'both') parts.push(bias === 'bullish' ? 'Bullish (BUY)' : 'Bearish (SELL)')
  if (htfType !== 'both') {
    parts.push(htfType === 'erl' ? 'key level ERL (Swing)' : 'key level IRL (FVG)')
  }
  return `Hanya setup ${parts.join(' dari ')} yang masuk ke radar, notifikasi, dan eksekusi. Setup lainnya disembunyikan.`
}

function canonCycleKey(htf: string, ltf: string): string {
  const norm = (s: string) => {
    const n = (s || '').toUpperCase().replace(/[\s\-_]+/g, '')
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
  return `${norm(htf)}|${norm(ltf)}`
}

export type ActiveCycleFilterBadge = {
  bias: CycleBiasFilter
  htfType: CycleHTFTypeFilter
  /** True bila multi-akun memiliki kombinasi filter berbeda pada cycle ini. */
  mixed: boolean
  /** Ringkasan singkat mis. "Bullish · IRL Only" */
  summaryText: string
}

/**
 * buildCycleFilterMap menyusun peta filter aktif per slot cycle untuk radar UI.
 * Hanya cycle yang dipantau (watch=true) dan memiliki filter non-default yang dimasukkan.
 */
export function buildCycleFilterMap(
  matrix: TimeframeSwitchMatrix | null | undefined,
  strategy: 'ila-2.0' | 'ila-3.0',
): Map<string, ActiveCycleFilterBadge> {
  const out = new Map<string, ActiveCycleFilterBadge>()
  const group = matrix?.groups?.find((g) => g.strategy === strategy)
  if (!group || group.accounts.length === 0) return out

  const grouped = new Map<string, Array<{ bias: CycleBiasFilter; htfType: CycleHTFTypeFilter }>>()
  for (const account of group.accounts) {
    for (const pair of account.pairs) {
      if (!pair.watch) continue
      const key = canonCycleKey(pair.htf, pair.ltf)
      const list = grouped.get(key) ?? []
      list.push({
        bias: normalizeBiasFilter(pair.bias_filter),
        htfType: normalizeHTFTypeFilter(pair.htf_type_filter),
      })
      grouped.set(key, list)
    }
  }

  for (const [key, list] of grouped.entries()) {
    const anyCustom = list.some((x) => x.bias !== 'both' || x.htfType !== 'both')
    if (!anyCustom) continue

    const biases = new Set(list.map((x) => x.bias))
    const htfTypes = new Set(list.map((x) => x.htfType))
    const bias: CycleBiasFilter = biases.size === 1 ? list[0]!.bias : 'both'
    const htfType: CycleHTFTypeFilter = htfTypes.size === 1 ? list[0]!.htfType : 'both'
    const mixed = biases.size > 1 || htfTypes.size > 1

    const tokens: string[] = []
    if (bias !== 'both') tokens.push(BIAS_FILTER_META[bias].shortLabel)
    if (htfType !== 'both') tokens.push(HTF_TYPE_FILTER_META[htfType].shortLabel)

    const summaryText = mixed
      ? 'Filter Khusus per Akun'
      : tokens.length === 2
        ? `${tokens[0]} & ${tokens[1]} Only`
        : tokens.length === 1
          ? `${tokens[0]} Only`
          : 'Filter Khusus'

    out.set(key, { bias, htfType, mixed, summaryText })
  }

  return out
}

export function getCycleFilterForSlot(
  map: Map<string, ActiveCycleFilterBadge> | null | undefined,
  slot: { htf: string; ltf: string } | null | undefined,
): ActiveCycleFilterBadge | undefined {
  if (!map || !slot) return undefined
  return map.get(canonCycleKey(slot.htf, slot.ltf))
}
