import type { Tier } from '@/types/api'

/** Urutan baku seluruh 5 tier resmi platform. */
export const ALL_TIERS: readonly Tier[] = ['free', 'basic', 'plus', 'ultimate', 'pioneer']

/** Paket berbayar yang tampil di etalase publik (Pioneer bersifat undangan privat). */
export const PUBLIC_PAID_TIERS: readonly Tier[] = ['basic', 'plus', 'ultimate']

/** Label tampilan tunggal untuk semua 5 tier. */
export const TIER_LABEL: Record<Tier, string> = {
  free: 'Free',
  basic: 'Basic',
  plus: 'Plus',
  ultimate: 'Ultimate',
  pioneer: 'Pioneer',
}

export const TIER_LABEL_UPPER: Record<Tier, string> = {
  free: 'FREE',
  basic: 'BASIC',
  plus: 'PLUS',
  ultimate: 'ULTIMATE',
  pioneer: 'PIONEER',
}

export function normalizeTier(tier?: string | null): Tier {
  switch ((tier ?? '').toLowerCase()) {
    case 'basic':
      return 'basic'
    case 'plus':
      return 'plus'
    case 'ultimate':
      return 'ultimate'
    case 'pioneer':
      return 'pioneer'
    default:
      return 'free'
  }
}

export function tierLabel(tier?: string | null): string {
  return TIER_LABEL[normalizeTier(tier)]
}

/** Eksekusi otomatis tersedia pada Plus, Ultimate, dan Pioneer. */
export function canAutoExecute(tier?: string | null): boolean {
  const t = normalizeTier(tier)
  return t === 'plus' || t === 'ultimate' || t === 'pioneer'
}

/** Konektor lokal (MT5 EA, Desktop Windows, Android APK) eksklusif Ultimate & Pioneer. */
export function canUseLocalConnector(tier?: string | null): boolean {
  const t = normalizeTier(tier)
  return t === 'ultimate' || t === 'pioneer'
}

/** Backtest historis tersedia mulai Plus ke atas. */
export function canUseBacktest(tier?: string | null): boolean {
  const t = normalizeTier(tier)
  return t === 'plus' || t === 'ultimate' || t === 'pioneer'
}

/** ILA AI tersedia mulai Basic ke atas (dibatasi watchlist aktif user). */
export function canUseAI(tier?: string | null): boolean {
  return normalizeTier(tier) !== 'free'
}

/** Batas trade harian per akun broker (reset 00:00 WIB). */
export function tierMaxDailyTrades(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'pioneer':
    case 'ultimate':
      return 5
    case 'plus':
      return 3
    case 'basic':
      return 1
    default:
      return 0
  }
}

/** Ambang peringatan risiko overtrade harian (Ultimate = 3, lainnya nonaktif). */
export function tierDailyTradeWarnAt(tier?: string | null): number {
  return normalizeTier(tier) === 'ultimate' ? 3 : 0
}

export function tierMaxAccounts(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'pioneer':
      return 10
    case 'ultimate':
      return 5
    case 'plus':
      return 2
    case 'basic':
      return 1
    default:
      return 0
  }
}

export function tierMaxSymbols(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'pioneer':
      return 20
    case 'ultimate':
      return 15
    case 'plus':
      return 12
    case 'basic':
      return 6
    default:
      return 1
  }
}

export function tierMaxSymbolsILA3(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'pioneer':
      return 20
    case 'ultimate':
      return 15
    case 'plus':
      return 12
    case 'basic':
      return 1
    default:
      return 0
  }
}

export function tierAIDailyQuota(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'pioneer':
    case 'ultimate':
      return 100
    case 'plus':
      return 50
    case 'basic':
      return 20
    default:
      return 0
  }
}

export function tierBacktestDailyQuota(tier?: string | null): number {
  switch (normalizeTier(tier)) {
    case 'pioneer':
      return 30
    case 'ultimate':
      return 20
    case 'plus':
      return 10
    default:
      return 0
  }
}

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
    description: 'Pantau 1 pair & 2 cycle pada strategi ILA 2.0 secara real-time tanpa delay.',
    benefits: [
      '1 pair pantauan (ILA 2.0)',
      'Maksimal 2 time cycle aktif',
      'Sinyal real-time tanpa delay',
      'Mode pantau / simulasi (tanpa eksekusi)',
    ],
  },
  basic: {
    label: 'Basic',
    badgeVariant: 'outline',
    description: '6 pair ILA 2.0 + 1 pair ILA 3.0 semua cycle, eksekusi manual 1 trade/hari, & ILA AI.',
    benefits: [
      '1 akun broker cloud',
      '6 pair ILA 2.0 + 1 pair ILA 3.0 (semua cycle)',
      'Eksekusi manual maksimal 1 trade/hari',
      'ILA AI (20 pesan/hari, pair terpantau)',
    ],
  },
  plus: {
    label: 'Plus',
    badgeVariant: 'solid',
    description: 'Eksekusi otomatis di 2 akun broker, 12 pair ILA 2.0 & 3.0, plus Backtest historis.',
    benefits: [
      '2 akun broker cloud',
      '12 pair ILA 2.0 & ILA 3.0 (semua cycle)',
      'Eksekusi otomatis maks 3 trade/hari/akun',
      'Backtest historis (10 run/hari) & ILA AI (50 pesan/hari)',
    ],
  },
  ultimate: {
    label: 'Ultimate',
    badgeVariant: 'solid',
    description: '5 akun broker, 15 pair, hingga 5 trade/hari, & akses eksklusif Konektor Lokal (MT5 EA, Desktop, Android APK).',
    benefits: [
      '5 akun broker (cloud & konektor lokal)',
      '15 pair ILA 2.0 & ILA 3.0 (semua cycle)',
      'Eksekusi otomatis maks 5 trade/hari/akun (peringatan di trade ke-3)',
      'Konektor Lokal: MT5 EA, Desktop (.exe), & Android (.apk)',
      'Backtest historis (20 run/hari) & ILA AI (100 pesan/hari)',
    ],
  },
  pioneer: {
    label: 'Pioneer',
    badgeVariant: 'solid',
    description: 'Akses inner circle khusus undangan dengan seluruh fitur penuh dan batas tertinggi.',
    benefits: [
      '10 akun broker (cloud & konektor lokal)',
      '20 pair ILA 2.0 & ILA 3.0 (semua cycle)',
      'Eksekusi otomatis maks 5 trade/hari/akun',
      'Akses penuh MT5 EA, Desktop, Android APK',
      'Backtest historis (30 run/hari) & ILA AI (100 pesan/hari)',
    ],
  },
}
