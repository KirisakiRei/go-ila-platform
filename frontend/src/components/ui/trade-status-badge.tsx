import { cn } from '@/lib/utils'

export type UnifiedTradeStatus =
  | 'CLOSED_TP'
  | 'CLOSED_SL'
  | 'CLOSED_MANUAL'
  | 'OPEN'
  | 'UNTRACKED'
  | 'TP'
  | 'SL'
  | 'RUNNING'
  | 'PENDING'
  | 'NO_ENTRY'
  | 'UNKNOWN'
  | 'EXPIRED'
  | 'tp'
  | 'sl'
  | 'open'
  | 'closed'
  | 'draft'
  | string

type BadgeConfig = {
  label: string
  shortLabel: string
  toneClass: string
}

const GREEN_TONE =
  'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
const RED_TONE =
  'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
const BLUE_TONE =
  'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300'
const NEUTRAL_TONE =
  'border-border bg-secondary/75 text-foreground'
const MUTED_TONE =
  'border-border bg-secondary/50 text-muted-foreground'

export const PROTECTION_TONES = {
  partial: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  breakeven: 'border-violet-500/35 bg-violet-500/12 text-violet-700 dark:text-violet-300',
} as const

export function resolveTradeStatus(status: UnifiedTradeStatus): BadgeConfig {
  switch (status) {
    case 'CLOSED_TP':
    case 'TP':
    case 'tp':
      return { label: 'Take Profit', shortLabel: 'TP', toneClass: GREEN_TONE }
    case 'CLOSED_SL':
    case 'SL':
    case 'sl':
      return { label: 'Stop Loss', shortLabel: 'SL', toneClass: RED_TONE }
    case 'OPEN':
    case 'RUNNING':
    case 'open':
      return { label: 'Sedang Berlangsung', shortLabel: 'Berlangsung', toneClass: BLUE_TONE }
    case 'CLOSED_MANUAL':
      return { label: 'Tutup Manual', shortLabel: 'Manual', toneClass: NEUTRAL_TONE }
    case 'closed':
      return { label: 'Selesai', shortLabel: 'Selesai', toneClass: NEUTRAL_TONE }
    case 'draft':
      return { label: 'Draft', shortLabel: 'Draft', toneClass: MUTED_TONE }
    case 'EXPIRED':
      return { label: 'Belum Tuntas', shortLabel: 'Kedaluwarsa', toneClass: MUTED_TONE }
    case 'PENDING':
      return { label: 'Menunggu', shortLabel: 'Menunggu', toneClass: MUTED_TONE }
    case 'NO_ENTRY':
      return { label: 'Tidak Masuk', shortLabel: 'Tidak Masuk', toneClass: MUTED_TONE }
    case 'UNKNOWN':
      return { label: 'Tidak Pasti', shortLabel: 'Tidak Pasti', toneClass: MUTED_TONE }
    case 'UNTRACKED':
      return { label: 'Untracked', shortLabel: 'Untracked', toneClass: MUTED_TONE }
    default:
      return { label: status || '—', shortLabel: status || '—', toneClass: MUTED_TONE }
  }
}

const PILL_BASE =
  'inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-tight'

/**
 * Badge status trade tunggal yang konsisten di seluruh tabel (Posisi, Riwayat,
 * Sinyal, Dashboard, Backtest, dan Jurnal Manual).
 */
export function TradeStatusBadge({
  status,
  compact = false,
  className,
}: {
  status: UnifiedTradeStatus
  compact?: boolean
  className?: string
}) {
  const cfg = resolveTradeStatus(status)
  return (
    <span className={cn(PILL_BASE, cfg.toneClass, className)}>
      {compact ? cfg.shortLabel : cfg.label}
    </span>
  )
}

/**
 * Kelompok badge status posisi lengkap beserta chip proteksi (Partial / Break Even)
 * apabila sudah terpicu pada posisi tersebut.
 */
export function TradeStatusGroup({
  status,
  breakeven = false,
  partial = false,
  compact = false,
  className,
}: {
  status: UnifiedTradeStatus
  breakeven?: boolean
  partial?: boolean
  compact?: boolean
  className?: string
}) {
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      <TradeStatusBadge status={status} compact={compact} />
      {partial && (
        <span
          className={cn(PILL_BASE, PROTECTION_TONES.partial)}
          title="Sebagian volume posisi sudah ditutup (Auto Partial Close)"
        >
          {compact ? '+Partial' : '+ Partial'}
        </span>
      )}
      {breakeven && (
        <span
          className={cn(PILL_BASE, PROTECTION_TONES.breakeven)}
          title="Stop Loss telah dipindahkan ke harga entry (Auto Break Even)"
        >
          {compact ? '+BE' : '+ Break Even'}
        </span>
      )}
    </span>
  )
}
