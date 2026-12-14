import { formatNumber, formatPrice } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { ILA2_SLOTS, ILA3_SLOTS } from '@/features/signals/lib/signal-slots'
import { SIGNAL_LABEL, SIGNAL_TONE } from '@/features/signals/lib/status'
import type { SignalStatus } from '@/types/api'

export type PillTone = 'neutral' | 'solid' | 'outline' | 'muted'

export const STATUS_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Semua status' },
  { value: 'READY_TO_ENTRY', label: 'Siap entry' },
  { value: 'WAIT_LTF_CISD', label: 'Menunggu CISD' },
  { value: 'WAIT_HTF_CANDLE_CLOSE', label: 'Konfirmasi HTF' },
  { value: 'WAIT_HTF_SWEEP', label: 'Pantau HTF' },
  { value: 'CONSUMED', label: 'Dieksekusi' },
  { value: 'ACKED', label: 'Disetujui user' },
  { value: 'OPPORTUNITY', label: 'Menunggu persetujuan' },
  { value: 'REJECTED', label: 'Ditahan / ditolak' },
  { value: 'SKIPPED', label: 'Dilewati' },
  { value: 'EXPIRED', label: 'Kedaluwarsa' },
  { value: 'INVALIDATED', label: 'Setup batal' },
  { value: 'CANCELLED', label: 'Dibatalkan' },
  { value: 'SUPERSEDED', label: 'Digantikan setup baru' },
]

const EXTRA_STATUS_LABELS: Record<string, { label: string; tone: PillTone; description: string }> = {
  WAIT_HTF_SWEEP: {
    label: 'Pantau HTF',
    tone: 'neutral',
    description: 'Menunggu harga menyapu likuiditas di timeframe besar.',
  },
  WAIT_HTF_CANDLE_CLOSE: {
    label: 'Konfirmasi HTF',
    tone: 'outline',
    description: 'Sweep sudah terjadi, menunggu penutupan candle HTF.',
  },
  WAIT_LTF_CISD: {
    label: 'Menunggu CISD',
    tone: 'outline',
    description: 'Menunggu perubahan struktur harga di timeframe kecil.',
  },
  READY_TO_ENTRY: {
    label: 'Siap entry',
    tone: 'solid',
    description: 'Setup lengkap dan siap dieksekusi.',
  },
  INVALIDATED: {
    label: 'Setup batal',
    tone: 'muted',
    description: 'Harga menembus batas invalidasi sebelum entry.',
  },
  ACKED: {
    label: 'Disetujui user',
    tone: 'outline',
    description: 'User sudah menyetujui eksekusi sinyal ini.',
  },
  CONSUMED: {
    label: 'Dieksekusi',
    tone: 'solid',
    description: 'Order berhasil dikirim ke akun broker.',
  },
  OPPORTUNITY: {
    label: 'Menunggu persetujuan',
    tone: 'outline',
    description: 'Ditampilkan sebagai peluang manual ke user.',
  },
  EXPIRED: {
    label: 'Kedaluwarsa',
    tone: 'muted',
    description: 'Masa berlaku sinyal habis sebelum tereksekusi.',
  },
  CANCELLED: {
    label: 'Dibatalkan',
    tone: 'muted',
    description: 'Dibatalkan oleh sistem atau aturan risiko.',
  },
  SUPERSEDED: {
    label: 'Digantikan setup baru',
    tone: 'muted',
    description: 'Ada setup baru pada pair dan cycle yang sama.',
  },
  REJECTED: {
    label: 'Ditahan / ditolak',
    tone: 'muted',
    description: 'Tidak dijalankan karena aturan risiko atau pilihan user.',
  },
  SKIPPED: {
    label: 'Dilewati',
    tone: 'muted',
    description: 'Dilewati oleh user atau batas akun.',
  },
}

function humanizeCode(raw: string): string {
  const clean = raw.trim().replace(/[_-]+/g, ' ').toLowerCase()
  if (!clean) return '-'
  return clean.charAt(0).toUpperCase() + clean.slice(1)
}

export function formatSignalStatus(raw?: string): {
  label: string
  tone: PillTone
  description: string
} {
  if (!raw) {
    return { label: 'Belum ada sinyal', tone: 'muted', description: 'Belum ada progres terbaru.' }
  }
  const key = raw.trim().toUpperCase()
  const extra = EXTRA_STATUS_LABELS[key]
  if (extra) return extra

  const sharedLabel = SIGNAL_LABEL[key as SignalStatus]
  const sharedTone = SIGNAL_TONE[key as SignalStatus]
  if (sharedLabel) {
    return {
      label: sharedLabel,
      tone: sharedTone ?? 'neutral',
      description: sharedLabel,
    }
  }
  return { label: humanizeCode(key), tone: 'neutral', description: humanizeCode(key) }
}

const EXECUTION_STATUS_MAP: Record<string, { label: string; tone: PillTone }> = {
  CLAIMED: { label: 'Sedang diproses', tone: 'outline' },
  SUBMITTED: { label: 'Dikirim ke broker', tone: 'outline' },
  SENT: { label: 'Dikirim ke broker', tone: 'outline' },
  FILLED: { label: 'Tereksekusi', tone: 'solid' },
  EXECUTED: { label: 'Tereksekusi', tone: 'solid' },
  SUCCESS: { label: 'Tereksekusi', tone: 'solid' },
  COMPLETED: { label: 'Tereksekusi', tone: 'solid' },
  FAILED: { label: 'Gagal eksekusi', tone: 'muted' },
  ERROR: { label: 'Gagal eksekusi', tone: 'muted' },
  CANCELLED: { label: 'Dibatalkan', tone: 'muted' },
  EXPIRED: { label: 'Kedaluwarsa', tone: 'muted' },
  SKIPPED: { label: 'Dilewati', tone: 'muted' },
}

export function formatExecutionStatus(raw?: string): { label: string; tone: PillTone } {
  const key = (raw ?? '').trim().toUpperCase()
  if (!key) return { label: '-', tone: 'muted' }
  return EXECUTION_STATUS_MAP[key] ?? { label: humanizeCode(key), tone: 'neutral' }
}

const REASON_LABELS: Record<string, string> = {
  open_position: 'Masih ada posisi terbuka di akun broker.',
  daily_quota: 'Batas jumlah trade harian akun sudah tercapai.',
  daily_win: 'Target menang harian sudah tercapai, akun dikunci.',
  two_strike: 'Akun dikunci karena mencapai batas rugi beruntun.',
  account_frozen: 'Akun broker sedang dibekukan.',
  account_inactive: 'Akun broker tidak aktif.',
  account_disconnected: 'Koneksi ke akun broker sedang terputus.',
  manual_mode: 'Mode akun diatur manual, menunggu klik user.',
  not_auto: 'Auto-eksekusi tidak aktif untuk cycle ini.',
  not_watched: 'Cycle ini tidak dipantau oleh user.',
  strategy_disabled: 'Metode analisis belum diaktifkan di akun.',
  tier_limit: 'Melebihi kuota paket langganan user.',
  free_quota: 'Kuota sinyal harian paket Free sudah habis.',
  insufficient_balance: 'Saldo atau margin akun tidak mencukupi.',
  risk_limit: 'Melampaui batas risiko harian akun.',
  market_closed: 'Pasar sedang tutup.',
  expired: 'Masa berlaku sinyal sudah habis.',
  superseded: 'Digantikan oleh setup baru.',
  invalidated: 'Setup batal karena struktur harga berubah.',
  user_rejected: 'Ditolak langsung oleh user.',
  user_skipped: 'Dilewati oleh user.',
  price_moved: 'Harga sudah bergerak terlalu jauh dari level entry.',
  no_broker_account: 'User belum menghubungkan akun broker.',
  maintenance: 'Platform sedang dalam mode pemeliharaan.',
}

export function formatReasonText(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null
  const trimmed = raw.trim()
  const normalized = trimmed.toLowerCase().replace(/[\s-]+/g, '_')
  if (REASON_LABELS[normalized]) {
    return REASON_LABELS[normalized]
  }
  // Jika sudah berbentuk kalimat utuh dari backend, bersihkan emoji dan spasi berlebih.
  if (trimmed.includes(' ')) {
    return stripLeadingIcons(trimmed)
  }
  return humanizeCode(trimmed)
}

export function formatDirection(direction?: string): {
  label: string
  kind: 'bullish' | 'bearish' | 'neutral'
} {
  const dir = (direction ?? '').trim().toUpperCase()
  if (dir === 'BULLISH' || dir === 'BUY' || dir === 'LONG') {
    return { label: 'Bullish', kind: 'bullish' }
  }
  if (dir === 'BEARISH' || dir === 'SELL' || dir === 'SHORT') {
    return { label: 'Bearish', kind: 'bearish' }
  }
  return { label: 'Netral', kind: 'neutral' }
}

export function formatStrategyLabel(raw?: string): string {
  const key = (raw ?? '').trim().toLowerCase()
  if (key === 'ila-3.0' || key === 'ila 3.0' || key === 'ila3') return 'ILA 3.0'
  return 'ILA 2.0'
}

export function canonicalTF(raw?: string): string {
  const n = (raw ?? '').trim().toUpperCase().replace(/[\s\-_]+/g, '')
  switch (n) {
    case 'W':
    case 'W1':
    case '1W':
      return 'W'
    case 'D':
    case 'D1':
    case '1D':
      return 'D1'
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

export function matchCanonicalTF(a?: string, b?: string): boolean {
  const ca = canonicalTF(a)
  const cb = canonicalTF(b)
  return Boolean(ca && cb && ca === cb)
}

export function formatCycleMeta(
  strategy: string | undefined,
  htf?: string,
  ltf?: string,
): { name: string; pairText: string; shortName: string } {
  const normStrat = (strategy ?? '').toLowerCase() === 'ila-3.0' ? 'ila-3.0' : 'ila-2.0'
  const cHtf = canonicalTF(htf)
  const cLtf = canonicalTF(ltf)

  if (!cHtf && !cLtf) {
    return { name: 'Cycle umum', pairText: '-', shortName: '-' }
  }

  if (normStrat === 'ila-3.0') {
    const found = ILA3_SLOTS.find(
      (slot) => matchCanonicalTF(slot.htf, cHtf) && matchCanonicalTF(slot.ltf, cLtf),
    )
    if (found) {
      return {
        name: found.cycle,
        pairText: found.label,
        shortName: found.cycle.replace(/\s+Cycle$/i, ''),
      }
    }
  } else {
    const found = ILA2_SLOTS.find(
      (slot) => matchCanonicalTF(slot.htf, cHtf) && matchCanonicalTF(slot.ltf, cLtf),
    )
    if (found) {
      return {
        name: found.cycle,
        pairText: found.label,
        shortName: found.cycle.replace(/\s+Cycle$/i, ''),
      }
    }
  }

  const pairText = cHtf && cLtf ? `${cHtf} / ${cLtf}` : cHtf || cLtf
  return { name: pairText, pairText, shortName: pairText }
}

export function hasActionableLevels(signal: {
  entry_price?: number
  stop_loss?: number
  take_profit?: number
}): boolean {
  return (signal.entry_price ?? 0) > 0 || (signal.stop_loss ?? 0) > 0 || (signal.take_profit ?? 0) > 0
}

export function formatSignalPrice(symbol: string, value?: number): string {
  if (!value || value <= 0) return '-'
  return formatPrice(value, priceDigits(symbol, value))
}

export function formatRR(value?: number): string {
  if (!value || value <= 0) return '-'
  return `1 : ${formatNumber(value)}`
}

function stripLeadingIcons(text: string): string {
  return text
    .replace(/^(?:\p{Extended_Pictographic}|\uFE0F|[\s•\-_])+/gu, '')
    .replace(/(?:\p{Extended_Pictographic}|\uFE0F)/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function cleanSummaryText(raw?: string): string {
  if (!raw || !raw.trim()) return ''
  const withoutHeader = raw.replace(/^.*SETUP[^\n:]+:\s*/i, '')
  const lines = withoutHeader
    .split(/(?:•|\n)+/)
    .map((line) => stripLeadingIcons(line))
    .filter((line) => line && !/^level:\s*entry=/i.test(line) && !/^entry=/i.test(line))
  return lines.join('. ')
}

export type CleanAnalysisPoint = {
  id: string
  title: string
  detail: string
  kind: 'sweep' | 'trigger' | 'target' | 'context'
}

export function parseCleanAnalysisPoints(
  rawSummary?: string,
  strategyVersion?: string,
): CleanAnalysisPoint[] {
  if (!rawSummary || !rawSummary.trim()) return []
  const cleaned = rawSummary.replace(/^.*SETUP[^\n:]+:\s*/i, '').trim()
  const parts = cleaned
    .split(/(?:•|\n)+/)
    .map((part) => stripLeadingIcons(part))
    .filter((part) => part && !/^level:\s*entry=/i.test(part) && !/^entry=/i.test(part))

  const isIla3 = (strategyVersion ?? '').toLowerCase() === 'ila-3.0'
  return parts.map((detail, idx) => {
    if (isIla3) {
      if (/htf|macro|q1/i.test(detail)) {
        return { id: `htf-${idx}`, title: 'Arah HTF & Level Utama', detail, kind: 'sweep' }
      }
      if (/mtf|reversal|retrace|internal|smt/i.test(detail)) {
        return { id: `mtf-${idx}`, title: 'Struktur MTF', detail, kind: 'trigger' }
      }
      if (/ltf|cisd|entry\s*1|entry\s*2|trigger|break/i.test(detail)) {
        return { id: `ltf-${idx}`, title: 'Konfirmasi CISD (LTF)', detail, kind: 'trigger' }
      }
      if (/stdev|target|tp\s*1|dol|proyeksi|fibo/i.test(detail)) {
        return { id: `target-${idx}`, title: 'Target & Risk-Reward', detail, kind: 'target' }
      }
      return { id: `ctx-${idx}`, title: 'Konteks Pasar', detail, kind: 'context' }
    }

    if (/sweep|fvg|sibi|bisi|c2|masuk ke|menyapu|liquidity|erl|irl|htf/i.test(detail)) {
      return { id: `sweep-${idx}`, title: 'Level HTF (C2)', detail, kind: 'sweep' }
    }
    if (/cisd|trigger|break|tembus|valid|konfirmasi|reversal|ltf/i.test(detail)) {
      return { id: `trigger-${idx}`, title: 'Konfirmasi CISD (LTF)', detail, kind: 'trigger' }
    }
    if (/stdev|target|tp\s*1|dol|rr|proyeksi|fibo/i.test(detail)) {
      return { id: `target-${idx}`, title: 'Target & Risk-Reward', detail, kind: 'target' }
    }
    return { id: `ctx-${idx}`, title: 'Konteks Pasar', detail, kind: 'context' }
  })
}

export function formatBrokerLabel(
  label?: string,
  brokerType?: string,
  fallbackId?: string,
): { primary: string; secondary?: string } {
  const cleanLabel = (label ?? '').trim()
  const cleanType = (brokerType ?? '').trim().toUpperCase()
  if (cleanLabel) {
    return { primary: cleanLabel, secondary: cleanType || undefined }
  }
  if (cleanType) {
    return { primary: `Akun ${cleanType}` }
  }
  if (fallbackId && fallbackId.trim()) {
    return { primary: `Akun #${fallbackId.trim().slice(0, 6)}` }
  }
  return { primary: '-' }
}

export function formatUserDisplay(
  name?: string,
  email?: string,
  userId?: string,
): { primary: string; secondary?: string } {
  const cleanName = (name ?? '').trim()
  const cleanEmail = (email ?? '').trim()
  if (cleanName) {
    return { primary: cleanName, secondary: cleanEmail || undefined }
  }
  if (cleanEmail) {
    return { primary: cleanEmail }
  }
  if (userId && userId.trim()) {
    return { primary: `User #${userId.trim().slice(0, 6)}` }
  }
  return { primary: '-' }
}
