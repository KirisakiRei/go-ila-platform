import type { Tier } from '@/types/api'

/** Urutan baku seluruh tier yang dikenali platform (termasuk varian Plus & legacy Ultimate). */
export const ALL_TIERS: readonly Tier[] = [
  'free',
  'basic',
  'plus',
  'plus_3',
  'plus_5',
  'plus_10',
  'ultimate',
  'pioneer',
]

/** Varian paket Plus berdasarkan slot akun broker (2, 3, 5, 10). */
export const PLUS_TIERS: readonly Tier[] = ['plus', 'plus_3', 'plus_5', 'plus_10']

/** Paket berbayar yang tampil di etalase publik (Pioneer undangan privat, Ultimate legacy). */
export const PUBLIC_PAID_TIERS: readonly Tier[] = ['basic', 'plus', 'plus_3', 'plus_5', 'plus_10']

/** Label tampilan bersih untuk antarmuka pengguna (semua varian Plus tampil sebagai "Plus"). */
export const TIER_LABEL: Record<Tier, string> = {
  free: 'Free',
  basic: 'Basic',
  plus: 'Plus',
  plus_3: 'Plus',
  plus_5: 'Plus',
  plus_10: 'Plus',
  ultimate: 'Ultimate',
  pioneer: 'Pioneer',
}

/** Label rinci untuk panel admin agar varian kapasitas akun Plus tetap dapat dibedakan. */
export const TIER_LABEL_ADMIN: Record<Tier, string> = {
  free: 'Free',
  basic: 'Basic',
  plus: 'Plus · 2 akun',
  plus_3: 'Plus · 3 akun',
  plus_5: 'Plus · 5 akun',
  plus_10: 'Plus · 10 akun',
  ultimate: 'Ultimate · Legacy',
  pioneer: 'Pioneer',
}

export const TIER_LABEL_UPPER: Record<Tier, string> = {
  free: 'FREE',
  basic: 'BASIC',
  plus: 'PLUS',
  plus_3: 'PLUS',
  plus_5: 'PLUS',
  plus_10: 'PLUS',
  ultimate: 'ULTIMATE',
  pioneer: 'PIONEER',
}

export function normalizeTier(tier?: string | null): Tier {
  switch ((tier ?? '').toLowerCase()) {
    case 'basic':
      return 'basic'
    case 'plus':
      return 'plus'
    case 'plus_3':
      return 'plus_3'
    case 'plus_5':
      return 'plus_5'
    case 'plus_10':
      return 'plus_10'
    case 'ultimate':
      return 'ultimate'
    case 'pioneer':
      return 'pioneer'
    default:
      return 'free'
  }
}

export function isPlusTier(tier?: string | null): boolean {
  const t = normalizeTier(tier)
  return t === 'plus' || t === 'plus_3' || t === 'plus_5' || t === 'plus_10'
}

export function tierRank(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'free':
      return 0
    case 'basic':
      return 10
    case 'plus':
      return 20
    case 'plus_3':
      return 30
    case 'plus_5':
      return 40
    case 'ultimate':
      return 45
    case 'plus_10':
      return 50
    case 'pioneer':
      return 60
    default:
      return 0
  }
}

export function tierLabel(tier?: string | null): string {
  return TIER_LABEL[normalizeTier(tier)]
}

export function tierLabelAdmin(tier?: string | null): string {
  return TIER_LABEL_ADMIN[normalizeTier(tier)]
}

/** Eksekusi otomatis tersedia mulai Basic ke atas (semua paket berbayar). */
export function canAutoExecute(tier?: string | null): boolean {
  return normalizeTier(tier) !== 'free'
}

/** Konektor lokal (MT5 EA, Desktop Windows, Android APK) tersedia mulai Basic ke atas. */
export function canUseLocalConnector(tier?: string | null): boolean {
  return normalizeTier(tier) !== 'free'
}

/** Backtest historis sejak Pricing v2 hanya tersedia bagi Admin & Superadmin. */
export function canUseBacktest(_tier?: string | null, role?: string | null): boolean {
  return role === 'admin' || role === 'superadmin'
}

/** ILA AI tersedia mulai Basic ke atas. */
export function canUseAI(tier?: string | null): boolean {
  return normalizeTier(tier) !== 'free'
}

/**
 * Batas trade harian platform per akun broker:
 * - Free: 0 (diblokir)
 * - Basic, Plus (2/3/5/10), Pioneer: -1 (tanpa batas dari platform; user atur preferensi sendiri).
 */
export function tierMaxDailyTrades(tier?: string | null): number {
  return normalizeTier(tier) === 'free' ? 0 : -1
}

/** Ambang peringatan risiko overtrade harian (nonaktif pada Pricing v2). */
export function tierDailyTradeWarnAt(_tier?: string | null): number {
  return 0
}

export function tierMaxAccounts(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'pioneer':
    case 'plus_10':
      return 10
    case 'plus_5':
    case 'ultimate':
      return 5
    case 'plus_3':
      return 3
    case 'plus':
      return 2
    case 'basic':
      return 1
    default:
      return 0
  }
}

/** -1 berarti seluruh pair terbuka tanpa batas. */
export function tierMaxSymbols(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'free':
      return 1
    case 'basic':
      return 15
    default:
      return -1
  }
}

/** -1 berarti seluruh pair ILA 3.0 terbuka tanpa batas; 0 berarti terkunci. */
export function tierMaxSymbolsILA3(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'free':
    case 'basic':
      return 0
    default:
      return -1
  }
}

export function tierAIDailyQuota(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'pioneer':
      return 100
    case 'plus':
    case 'plus_3':
    case 'plus_5':
    case 'plus_10':
    case 'ultimate':
      return 80
    case 'basic':
      return 25
    default:
      return 0
  }
}

export function tierBacktestDailyQuota(_tier?: string | null): number {
  return 0
}

const PLUS_SUMMARY = (accounts: number) => ({
  label: 'Plus',
  badgeVariant: 'solid' as const,
  description: 'Semua pair terbuka, multi-akun, dan kuota AI lebih lega.',
  benefits: [
    `${accounts} akun broker aktif sekaligus`,
    'Seluruh pair ILA 2.0 terbuka tanpa batas',
    'Akses strategi ILA 3.0 di semua pair',
    'Asisten ILA AI hingga 80 pertanyaan per hari',
  ],
})

export const TIER_SUMMARY: Record<
  Tier,
  {
    label: string
    badgeVariant: 'muted' | 'outline' | 'solid'
    description: string
    benefits: string[]
  }
> = {
  free: {
    label: 'Free',
    badgeVariant: 'muted',
    description: 'Lihat cara radar ILA membaca peluang pasar.',
    benefits: [
      'Pantau 1 pair pilihan secara real-time',
      'Radar setup aktif di semua time cycle',
      '2 sinyal entry per cycle setiap hari',
      'Tanpa perlu menghubungkan akun broker',
    ],
  },
  basic: {
    label: 'Basic',
    badgeVariant: 'outline',
    description: 'Eksekusi sinyal langsung di akun broker Anda.',
    benefits: [
      '1 akun broker aktif',
      'Pantau hingga 15 pair di ILA 2.0',
      'Sinyal entry penuh di semua cycle tanpa kuota harian',
      'Eksekusi otomatis dan manual tanpa batas transaksi harian',
      'Koneksi lokal MT5 EA, Desktop Windows, dan Android',
      'Asisten ILA AI hingga 25 pertanyaan per hari',
    ],
  },
  plus: PLUS_SUMMARY(2),
  plus_3: PLUS_SUMMARY(3),
  plus_5: PLUS_SUMMARY(5),
  plus_10: PLUS_SUMMARY(10),
  ultimate: PLUS_SUMMARY(5),
  pioneer: {
    label: 'Pioneer',
    badgeVariant: 'solid',
    description: 'Akses khusus undangan dengan seluruh kapasitas penuh dan kuota AI tertinggi.',
    benefits: [
      '10 akun broker aktif sekaligus',
      'Seluruh pair ILA 2.0 dan ILA 3.0 terbuka tanpa batas',
      'Eksekusi otomatis dan manual tanpa batas transaksi harian',
      'Koneksi lokal MT5 EA, Desktop Windows, dan Android',
      'Asisten ILA AI hingga 100 pertanyaan per hari',
    ],
  },
}
