import type {
  PartialCloseRule,
  SLMoveRule,
  TradeManagementPresetItem,
} from '@/types/api'

function round2(v: number): number {
  if (!Number.isFinite(v)) return 0
  const r = Math.round(v * 100) / 100
  return r === 0 ? 0 : r
}

/**
 * Implementasi SHA-256 sinkron murni JS agar hashing kanonik berjalan identik
 * dengan Go `model.CanonicalizeTradeManagement` di browser (termasuk localhost
 * HTTP) maupun lingkungan tes Vitest/jsdom tanpa ketergantungan async WebCrypto.
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function sha256Hex(asciiInput: string): string {
  const bytes = new TextEncoder().encode(asciiInput)
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19
  const w = new Uint32Array(64)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!
      const w2 = w[i - 2]!
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3)
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10)
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0
    }
    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('')
}

/**
 * Menghasilkan fingerprint 16-karakter hex yang identik dengan backend Go
 * `model.CanonicalizeTradeManagement`.
 */
export function computeTradeManagementHash(
  targetRR: number | null,
  slRules: SLMoveRule[],
  partialRules: PartialCloseRule[],
): string {
  const rr = targetRR != null && targetRR > 0 && Number.isFinite(targetRR) ? round2(targetRR) : 0
  const normSL = slRules
    .map((r) => ({
      trigger_r: round2(Number(r.trigger_r) || 0),
      move_sl_to_r: round2(Number(r.move_sl_to_r) || 0),
    }))
    .filter((r) => r.trigger_r > 0 && r.move_sl_to_r >= 0 && r.move_sl_to_r < r.trigger_r)
    .sort((a, b) =>
      a.trigger_r !== b.trigger_r ? a.trigger_r - b.trigger_r : a.move_sl_to_r - b.move_sl_to_r,
    )
  const normPartial = partialRules
    .map((r) => ({
      trigger_r: round2(Number(r.trigger_r) || 0),
      percent: Math.round(Number(r.percent) || 0),
    }))
    .filter((r) => r.trigger_r > 0 && r.percent >= 5 && r.percent <= 100)
    .sort((a, b) =>
      a.trigger_r !== b.trigger_r ? a.trigger_r - b.trigger_r : a.percent - b.percent,
    )

  const canonical = JSON.stringify({
    target_rr: rr,
    sl_rules: normSL,
    partial_rules: normPartial,
  })
  return sha256Hex(canonical).slice(0, 16)
}

export type PresetChip = {
  tone: 'tp' | 'sl' | 'partial'
  label: string
}

export const PRESET_CHIP_TONE_CLASS: Record<PresetChip['tone'], string> = {
  tp: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  sl: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  partial: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300',
}

export function resolvePresetTotalR(item: {
  total_r?: number
  avg_r: number
  total_trades: number
}): number {
  if (typeof item.total_r === 'number' && Number.isFinite(item.total_r)) {
    if (item.total_r !== 0 || item.total_trades <= 0 || item.avg_r === 0) {
      return Math.round(item.total_r * 100) / 100
    }
  }
  return Math.round(item.avg_r * item.total_trades * 100) / 100
}

export function fmtTotalR(v: number): string {
  if (!Number.isFinite(v)) return '0R'
  const rounded = Math.round(v * 10) / 10
  if (rounded === 0) return '0R'
  const text = Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)
  return rounded > 0 ? `+${text}R` : `${text}R`
}

export function fmtWinRate(v: number): string {
  return `${(Math.round(v * 10) / 10).toFixed(1)}%`
}

function fmtR(v: number): string {
  const r = round2(v)
  return r === 0 ? 'BE' : `${r}R`
}

export function buildPresetChips(
  targetRR: number | null,
  slRules: SLMoveRule[],
  partialRules: PartialCloseRule[],
): PresetChip[] {
  const chips: PresetChip[] = [
    {
      tone: 'tp',
      label: targetRR != null && targetRR > 0 ? `TP ${round2(targetRR)}R` : 'TP Sinyal',
    },
  ]
  for (const r of slRules) {
    chips.push({
      tone: 'sl',
      label: `SL ${fmtR(r.trigger_r)}→${fmtR(r.move_sl_to_r)}`,
    })
  }
  for (const r of partialRules) {
    chips.push({
      tone: 'partial',
      label: `Partial ${fmtR(r.trigger_r)}·${r.percent}%`,
    })
  }
  return chips
}

export function fallbackOfficialPresetItems(): TradeManagementPresetItem[] {
  const defs: Array<{
    label: string
    hint: string
    style_bucket: string
    target_rr: number | null
    sl_rules: SLMoveRule[]
    partial_rules: PartialCloseRule[]
  }> = [
    {
      label: 'Standard 2R',
      hint: 'TP ikuti sinyal, SL pindah ke BE saat +1R',
      style_bucket: 'conservative',
      target_rr: null,
      sl_rules: [{ trigger_r: 1, move_sl_to_r: 0 }],
      partial_rules: [],
    },
    {
      label: 'Safe Runner 3R',
      hint: 'TP 3R, trail SL 2 tahap, partial 50% di +1.5R',
      style_bucket: 'balanced',
      target_rr: 3,
      sl_rules: [
        { trigger_r: 1, move_sl_to_r: 0 },
        { trigger_r: 2, move_sl_to_r: 1 },
      ],
      partial_rules: [{ trigger_r: 1.5, percent: 50 }],
    },
    {
      label: 'Swing Trail 5R',
      hint: 'TP 5R, trail SL 3 tahap, partial 30% + 40%',
      style_bucket: 'runner',
      target_rr: 5,
      sl_rules: [
        { trigger_r: 1, move_sl_to_r: 0 },
        { trigger_r: 2, move_sl_to_r: 1 },
        { trigger_r: 3.5, move_sl_to_r: 2 },
      ],
      partial_rules: [
        { trigger_r: 1.5, percent: 30 },
        { trigger_r: 3, percent: 40 },
      ],
    },
  ]

  return defs.map((d, idx) => ({
    rank: idx + 1,
    badge: 'Resmi ILA',
    trade_mgmt_hash: computeTradeManagementHash(d.target_rr, d.sl_rules, d.partial_rules),
    label: d.label,
    hint: d.hint,
    is_official: true,
    is_qualified: false,
    style_bucket: d.style_bucket,
    target_rr: d.target_rr,
    sl_rules: d.sl_rules,
    partial_rules: d.partial_rules,
    win_rate: 0,
    total_r: 0,
    avg_r: 0,
    total_trades: 0,
    win_trades: 0,
    breakeven_trades: 0,
    loss_trades: 0,
    active_account_count: 0,
    unique_account_count: 0,
  }))
}
