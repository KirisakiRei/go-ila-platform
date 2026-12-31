import type { PublicPlan } from '@/types/admin'
import type { PublicLang } from '@/lib/public-lang'
import { isPlusTier, tierMaxAccounts } from '@/lib/tier'

export type FeatureTooltipCopy = {
  title: string
  description: string
  /** Subpath relatif di bawah /bantuan atau /panduan (mis. '' atau '/zona-waktu'). */
  helpSubpath?: string
  /** Tautan eksternal opsional di dalam popover (mis. invite Discord). */
  externalUrl?: string
  /** Label tombol tautan eksternal opsional. */
  externalLabel?: string
}

export type PlanBenefit = {
  id: string
  label: string
  included: boolean
  /** Badge ringkas opsional di sebelah label (mis. "Khusus 10 Akun"). */
  badge?: string
  tooltip: FeatureTooltipCopy
}

export type PlanBenefitGroup = {
  id: 'signals' | 'execution' | 'ai' | 'mentorship'
  title: string
  items: PlanBenefit[]
}

export type PlanCardCopy = {
  headline: string
  subtitle: string
  ctaDefault: string
  microCopy?: string
  groups: PlanBenefitGroup[]
  /** Daftar datar seluruh item kartu (mempertahankan kompatibilitas utilitas & tes). */
  benefits: PlanBenefit[]
}

export type PlanCardCopyOptions = {
  /** Tautan komunitas Discord untuk tombol CTA di popover Discord ILA AI. */
  discordUrl?: string
}

export type ComparisonCell =
  | { kind: 'check' }
  | { kind: 'cross' }
  | { kind: 'text'; text: string; emphasize?: boolean }

export type ComparisonRow = {
  id: string
  label: string
  tooltip: FeatureTooltipCopy
  value: (plan: PublicPlan) => ComparisonCell
}

export type ComparisonGroup = {
  id: 'signals' | 'execution' | 'ai' | 'mentorship'
  title: string
  rows: ComparisonRow[]
}

type FeatureTooltips = Record<
  | 'ila2_pairs'
  | 'daily_signals'
  | 'market_sessions'
  | 'ila3_strategy'
  | 'trading_accounts'
  | 'execution_mode'
  | 'position_management'
  | 'local_connectors'
  | 'discord_ai'
  | 'private_ai_plus'
  | 'private_ai_pro'
  | 'live_education'
  | 'live_trade_plus'
  | 'live_trade_pro'
  | 'live_trade_free'
  | 'bonus_vps',
  FeatureTooltipCopy
>

function getFeatureTooltips(lang: PublicLang, discordUrl?: string): FeatureTooltips {
  const cleanDiscord = discordUrl?.trim() || undefined

  if (lang === 'en') {
    return {
      ila2_pairs: {
        title: 'Monitor your selected pairs',
        description:
          'Select Forex, gold, or crypto pairs monitored by the ILA engine. If you reach your pair limit, remove one pair from your watchlist before adding another.',
        helpSubpath: '',
      },
      daily_signals: {
        title: 'Confirmed entry signals',
        description:
          'Each valid ILA structure generates a trade plan with Entry, Stop Loss, and Take Profit levels. New signals appear automatically when all rules pass.',
        helpSubpath: '/zona-waktu',
      },
      market_sessions: {
        title: 'Asia, London, and New York coverage',
        description:
          'The system monitors price action across the Asia, London, and New York sessions. Session schedules follow market time zones so active setups stay visible.',
        helpSubpath: '/zona-waktu',
      },
      ila3_strategy: {
        title: 'Next-generation ILA 3.0 strategy',
        description:
          'The ILA 3.0 strategy reads liquidity structure and market confirmation with stricter filtering across all supported pairs.',
      },
      trading_accounts: {
        title: 'Connect your trading accounts',
        description:
          'Link one or more trading accounts to receive order execution from the dashboard. You can configure a separate risk profile for each trading account.',
        helpSubpath: '',
      },
      execution_mode: {
        title: 'Automated or one-click execution',
        description:
          'When a signal confirms, the system sends the order to your trading account or waits for your click. Lot size is calculated automatically from your risk limit.',
      },
      position_management: {
        title: 'Automated position management',
        description:
          'Automatically manages open positions based on your Risk-to-Reward milestones: moves Stop Loss to breakeven, locks in gains with stepped SL rules, and takes partial profits automatically when price hits your configured targets.',
      },
      local_connectors: {
        title: 'Execute from your local device',
        description:
          'Connect MetaTrader 5 through the EA, the Windows Desktop app, or the Android app. If your device is offline when a signal arrives, the system skips the late order.',
        helpSubpath: '',
      },
      discord_ai: {
        title: 'Discord ILA AI (Community Access)',
        description:
          'Ask market and signal questions directly in the ILA Discord server. Usage is shared across community members in Discord channels.',
        externalUrl: cleanDiscord,
        externalLabel: 'Join Discord →',
      },
      private_ai_plus: {
        title: 'Private ILA AI in Dashboard',
        description:
          'Private chat with ILA AI right inside your dashboard without sharing quota with other members, up to 15 questions per day. Resets at 00:00 WIB.',
      },
      private_ai_pro: {
        title: 'Higher Private ILA AI Quota',
        description:
          'Private chat with ILA AI directly inside your dashboard with a larger quota of up to 35 questions per day for deeper analysis. Resets at 00:00 WIB.',
      },
      live_education: {
        title: 'Periodic Monthly Live Education',
        description:
          'Periodic monthly education and strategy walkthrough sessions with the ILA team. Schedules are announced on Discord.',
      },
      live_trade_free: {
        title: 'Live Trade Sessions',
        description:
          'Interactive live trading sessions with the ILA team are available starting on Plus (ILA 2.0) and Pro (ILA 2.0 & ILA 3.0).',
      },
      live_trade_plus: {
        title: 'Weekly Live Trade (ILA 2.0)',
        description:
          'Periodic weekly live trading sessions using ILA 2.0 following market momentum. Schedules are announced on Discord.',
      },
      live_trade_pro: {
        title: 'Near-Daily Active Live Trade (ILA 2.0 & 3.0)',
        description:
          'Regular live trading sessions for ILA 2.0 & ILA 3.0 almost every active trading day following market conditions. Schedules are announced on Discord.',
      },
      bonus_vps: {
        title: 'Bonus 2 Managed VPS Slots (Pro 10 Exclusive)',
        description:
          'Exclusive bonus for Pro 10 Accounts: up to 2 complimentary Managed VPS MT5 slots for 2 trading accounts, subject to slot availability.',
      },
    }
  }

  return {
    ila2_pairs: {
      title: 'Pantau pair sesuai pilihanmu',
      description:
        'Pilih pair Forex, emas, atau kripto untuk dipantau mesin analisis ILA. Kalau batas pair sudah penuh, nonaktifkan satu pair di Daftar Pantau sebelum menambah pair baru.',
      helpSubpath: '',
    },
    daily_signals: {
      title: 'Sinyal entry terkonfirmasi',
      description:
        'Setiap konfirmasi struktur ILA menghasilkan rencana transaksi berisi harga Entry, Stop Loss, dan Take Profit. Sinyal baru muncul otomatis saat seluruh syarat terpenuhi.',
      helpSubpath: '/zona-waktu',
    },
    market_sessions: {
      title: 'Cakupan sesi Asia, London, dan New York',
      description:
        'Sistem memantau pergerakan harga pada sesi Asia, London, dan New York di semua timeframe aktif. Jadwal sesi mengikuti zona waktu pasar agar peluang tetap terpantau.',
      helpSubpath: '/zona-waktu',
    },
    ila3_strategy: {
      title: 'Model strategi generasi lanjutan',
      description:
        'Strategi ILA 3.0 membaca struktur likuiditas dan konfirmasi pasar dengan penyaringan lanjutan di seluruh pair yang didukung.',
    },
    trading_accounts: {
      title: 'Hubungkan Akun Trading kamu',
      description:
        'Tautkan satu atau beberapa Akun Trading untuk menerima eksekusi order dari dashboard. Kamu bisa atur profil risiko terpisah untuk tiap Akun Trading.',
      helpSubpath: '',
    },
    execution_mode: {
      title: 'Kirim order otomatis atau satu klik',
      description:
        'Saat sinyal terkonfirmasi, sistem bisa kirim order langsung ke Akun Trading atau tunggu persetujuanmu dulu. Ukuran lot dihitung otomatis sesuai batas risikomu.',
    },
    position_management: {
      title: 'Manajemen posisi otomatis',
      description:
        'Mengawal posisi berjalan otomatis sesuai target Risk-to-Reward kamu: geser Stop Loss ke titik impas (Break Even), kunci profit lewat penyesuaian SL bertahap, dan tutup sebagian lot (Partial Close) saat harga mencapai target.',
    },
    local_connectors: {
      title: 'Eksekusi langsung dari perangkatmu',
      description:
        'Hubungkan MetaTrader 5 lewat EA, aplikasi Desktop Windows, atau Android. Kalau perangkat sedang offline saat sinyal muncul, sistem tidak memaksa order terlambat.',
      helpSubpath: '',
    },
    discord_ai: {
      title: 'Discord ILA AI (Akses Komunitas)',
      description:
        'Tanya analisis pasar dan sinyal langsung di server Discord ILA. Kuota digunakan bersama seluruh member komunitas di dalam channel Discord.',
      externalUrl: cleanDiscord,
      externalLabel: 'Gabung Discord →',
    },
    private_ai_plus: {
      title: 'Private ILA AI di Dashboard',
      description:
        'Akses chat ILA AI pribadi langsung di dashboard tanpa antre atau berbagi kuota dengan member lain, hingga 15 pertanyaan per hari. Direset otomatis pukul 00:00 WIB.',
    },
    private_ai_pro: {
      title: 'Kuota Private ILA AI Lebih Besar',
      description:
        'Akses chat ILA AI pribadi langsung di dashboard dengan kuota lebih besar hingga 35 pertanyaan per hari untuk analisis mendalam. Direset otomatis pukul 00:00 WIB.',
    },
    live_education: {
      title: 'Live Education Berkala Bulanan',
      description:
        'Sesi edukasi dan bedah strategi secara berkala setiap bulan bersama tim ILA. Jadwal diumumkan di Discord.',
    },
    live_trade_free: {
      title: 'Sesi Live Trade',
      description:
        'Sesi live trading bersama tim ILA tersedia mulai paket Plus (ILA 2.0) dan Pro (ILA 2.0 & ILA 3.0).',
    },
    live_trade_plus: {
      title: 'Live Trade ILA 2.0 Mingguan',
      description:
        'Sesi live trading ILA 2.0 secara berkala setiap minggu mengikuti momentum market. Jadwal diumumkan di Discord.',
    },
    live_trade_pro: {
      title: 'Live Trade ILA 2.0 & ILA 3.0 Sesi Aktif',
      description:
        'Sesi live trading ILA 2.0 & ILA 3.0 rutin hampir setiap hari pada sesi aktif mengikuti kondisi market. Jadwal diumumkan di Discord.',
    },
    bonus_vps: {
      title: 'Bonus 2 Slot VPS (Khusus Pro 10 Akun)',
      description:
        'Bonus eksklusif untuk paket Pro 10 Akun: gratis hingga 2 slot Managed VPS MT5 untuk 2 Akun Trading selama kuota slot tersedia (bersifat bonus tambahan).',
    },
  }
}

function readNum(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

function planLimits(plan: PublicPlan) {
  const f = plan.features ?? {}
  const isFree = plan.code === 'free'
  const isPro = isPlusTier(plan.code)
  const isPioneer = plan.code === 'pioneer'

  const defaultSymbols = isFree ? 1 : 30
  const defaultAI = isFree ? 0 : isPioneer ? 100 : isPro ? 35 : 15
  const defaultDailySignals = isFree ? 2 : 0
  const defaultAccounts = isFree ? 0 : tierMaxAccounts(plan.code)

  const maxSymbols = readNum(f.max_symbols, defaultSymbols)
  const aiQuota = readNum(f.ai_daily_quota, defaultAI)
  const dailySignals = readNum(f.max_daily_signals_per_cycle, defaultDailySignals)
  const accountLimit = readNum(f.account_limit, defaultAccounts)
  const autoExecute = f.auto_execute !== undefined ? f.auto_execute === 'true' : !isFree
  const localConnector = f.local_connector !== undefined ? f.local_connector === 'true' : !isFree
  const hasILA3 =
    f.max_symbols_ila3 !== undefined ? Number(f.max_symbols_ila3) !== 0 : isPro || isPioneer

  return {
    isFree,
    isPro,
    isPioneer,
    maxSymbols,
    aiQuota,
    dailySignals,
    accountLimit,
    autoExecute,
    localConnector,
    hasILA3,
  }
}

/** Deskripsi ringkas satu kalimat untuk subjudul tiap kartu paket. */
export function getPlanAudience(plan: PublicPlan, lang: PublicLang = 'id'): string {
  if (lang === 'en') {
    if (plan.code === 'free') return 'Monitor signals & join Discord ILA AI before connecting a trading account'
    if (plan.code === 'basic') return '30 pairs ILA 2.0, 1 trading account, and Private ILA AI'
    if (isPlusTier(plan.code)) return '30 pairs ILA 2.0 & 3.0, multi-account execution, and higher AI quota'
    if (plan.code === 'pioneer') return 'Invite-only access with full capacity'
    return plan.description || 'Monthly subscription plan'
  }
  if (plan.code === 'free') return 'Pantau sinyal & akses Discord ILA AI sebelum menghubungkan Akun Trading'
  if (plan.code === 'basic') return '30 pair ILA 2.0, 1 Akun Trading aktif, dan Private ILA AI'
  if (isPlusTier(plan.code)) return '30 pair ILA 2.0 & 3.0, multi Akun Trading, dan kuota Private AI lebih besar'
  if (plan.code === 'pioneer') return 'Akses khusus undangan dengan kapasitas penuh'
  return plan.description || 'Paket langganan bulanan'
}

/**
 * Menyusun 4 grup fitur sejajar: ILA Signal, ILA Auto Trade, ILA AI, dan Mentorship & Perks.
 */
function buildSymmetricGroups(
  plan: PublicPlan,
  lang: PublicLang,
  options?: PlanCardCopyOptions,
): PlanBenefitGroup[] {
  const en = lang === 'en'
  const tips = getFeatureTooltips(lang, options?.discordUrl)
  const lim = planLimits(plan)

  const pairCount = lim.maxSymbols < 0 ? 30 : lim.maxSymbols
  const pairsLabel = lim.hasILA3
    ? en
      ? `${pairCount} pairs on ILA 2.0 & 3.0 strategies`
      : `${pairCount} pair di strategi ILA 2.0 & 3.0`
    : en
      ? `${pairCount} ${pairCount === 1 ? 'pair' : 'pairs'} on ILA 2.0 strategy`
      : `${pairCount} pair di strategi ILA 2.0`

  const signalsLabel =
    lim.dailySignals > 0
      ? en
        ? `${lim.dailySignals} signals per session daily`
        : `${lim.dailySignals} sinyal per sesi setiap hari`
      : en
        ? 'Unlimited daily signals'
        : 'Tanpa batas sinyal harian'

  const ila3Label = en ? 'ILA 3.0 strategy' : 'Strategi ILA 3.0'

  const accountsLabel =
    lim.accountLimit <= 0
      ? en
        ? 'Active trading account'
        : 'Akun Trading aktif'
      : en
        ? `${lim.accountLimit} active trading ${lim.accountLimit === 1 ? 'account' : 'accounts'}`
        : `${lim.accountLimit} Akun Trading aktif`

  const aiItems: PlanBenefit[] = [
    {
      id: 'discord_ai',
      label: 'Discord ILA AI',
      included: true,
      tooltip: tips.discord_ai,
    },
    lim.isFree || lim.aiQuota <= 0
      ? {
          id: 'private_ai',
          label: 'Private ILA AI',
          included: false,
          tooltip: tips.private_ai_plus,
        }
      : {
          id: 'private_ai',
          label: en
            ? `Private ILA AI (${lim.aiQuota} questions/day)`
            : `Private ILA AI (${lim.aiQuota} pertanyaan/hari)`,
          included: true,
          tooltip: lim.isPro || lim.isPioneer ? tips.private_ai_pro : tips.private_ai_plus,
        },
  ]

  const liveTradeItem: PlanBenefit = lim.isFree
    ? {
        id: 'live_trade',
        label: 'Live Trade',
        included: false,
        tooltip: tips.live_trade_free,
      }
    : lim.isPro || lim.isPioneer
      ? {
          id: 'live_trade',
          label: 'Live Trade',
          included: true,
          tooltip: tips.live_trade_pro,
        }
      : {
          id: 'live_trade',
          label: 'Live Trade',
          included: true,
          tooltip: tips.live_trade_plus,
        }

  const mentorshipItems: PlanBenefit[] = [
    {
      id: 'live_education',
      label: 'Live Education',
      included: true,
      tooltip: tips.live_education,
    },
    liveTradeItem,
  ]

  if (lim.isPro) {
    const isPro10 = plan.code === 'plus_10'
    mentorshipItems.push({
      id: 'bonus_vps',
      label: isPro10
        ? en
          ? 'Bonus 2 VPS Slots (subject to availability)'
          : 'Bonus 2 Slot VPS (sesuai ketersediaan)'
        : en
          ? 'Bonus 2 VPS Slots'
          : 'Bonus 2 Slot VPS',
      included: isPro10,
      badge: isPro10 ? undefined : en ? 'Pro 10 Only' : 'Khusus 10 Akun',
      tooltip: tips.bonus_vps,
    })
  }

  return [
    {
      id: 'signals',
      title: 'ILA Signal',
      items: [
        { id: 'ila2_pairs', label: pairsLabel, included: true, tooltip: tips.ila2_pairs },
        { id: 'daily_signals', label: signalsLabel, included: true, tooltip: tips.daily_signals },
        {
          id: 'ila3_strategy',
          label: ila3Label,
          included: lim.hasILA3,
          tooltip: tips.ila3_strategy,
        },
      ],
    },
    {
      id: 'execution',
      title: 'ILA Auto Trade',
      items: [
        {
          id: 'trading_accounts',
          label: accountsLabel,
          included: lim.accountLimit > 0,
          tooltip: tips.trading_accounts,
        },
        {
          id: 'execution_mode',
          label: en ? 'Automated & manual execution' : 'Eksekusi otomatis & manual',
          included: lim.autoExecute,
          tooltip: tips.execution_mode,
        },
        {
          id: 'position_management',
          label: 'Auto Position Management',
          included: lim.autoExecute,
          tooltip: tips.position_management,
        },
        {
          id: 'local_connectors',
          label: en
            ? 'MT5 EA, Desktop & Android connectors'
            : 'Konektor MT5 EA, Desktop & Android',
          included: lim.localConnector,
          tooltip: tips.local_connectors,
        },
      ],
    },
    {
      id: 'ai',
      title: 'ILA AI',
      items: aiItems,
    },
    {
      id: 'mentorship',
      title: 'Mentorship & Perks',
      items: mentorshipItems,
    },
  ]
}

/**
 * Copywriting final per kartu paket agar tampilan Pricing publik, Billing,
 * dan Live Preview Admin 100% identik dan simetris.
 */
export function getPlanCardCopy(
  plan: PublicPlan,
  lang: PublicLang = 'id',
  options?: PlanCardCopyOptions,
): PlanCardCopy {
  const en = lang === 'en'
  const groups = buildSymmetricGroups(plan, lang, options)
  const benefits = groups.flatMap((g) => g.items)

  if (plan.code === 'free') {
    return {
      headline: 'Free',
      subtitle: getPlanAudience(plan, lang),
      ctaDefault: en ? 'Start Free' : 'Mulai Gratis',
      groups,
      benefits,
    }
  }

  if (plan.code === 'basic') {
    return {
      headline: 'Plus',
      subtitle: getPlanAudience(plan, lang),
      ctaDefault: en ? 'Upgrade to Plus' : 'Upgrade ke Plus',
      microCopy: en ? 'Cancel anytime' : 'Berhenti kapan saja',
      groups,
      benefits,
    }
  }

  if (isPlusTier(plan.code)) {
    return {
      headline: 'Pro',
      subtitle: getPlanAudience(plan, lang),
      ctaDefault: en ? 'Upgrade to Pro' : 'Upgrade ke Pro',
      microCopy: en ? 'Cancel anytime' : 'Berhenti kapan saja',
      groups,
      benefits,
    }
  }

  return {
    headline: plan.name,
    subtitle: getPlanAudience(plan, lang),
    ctaDefault: en ? `Choose ${plan.name}` : `Pilih ${plan.name}`,
    groups,
    benefits,
  }
}

export function formatPlanBenefits(
  plan: PublicPlan,
  lang: PublicLang = 'id',
  options?: PlanCardCopyOptions,
): PlanBenefit[] {
  return getPlanCardCopy(plan, lang, options).benefits
}

/**
 * Definisi tabel Compare plans dalam 4 grup yang sinkron dengan kartu paket.
 */
export function getComparisonGroups(
  lang: PublicLang,
  options?: { includeProOnlyRows?: boolean; discordUrl?: string },
): ComparisonGroup[] {
  const en = lang === 'en'
  const tips = getFeatureTooltips(lang, options?.discordUrl)
  const includeProOnlyRows = options?.includeProOnlyRows ?? true

  const mentorshipRows: ComparisonRow[] = [
    {
      id: 'live_education',
      label: 'Live Education',
      tooltip: tips.live_education,
      value: () => ({ kind: 'check' }),
    },
    {
      id: 'live_trade',
      label: 'Live Trade',
      tooltip: tips.live_trade_pro,
      value: (plan) => {
        const lim = planLimits(plan)
        if (lim.isFree) return { kind: 'cross' }
        if (lim.isPro || lim.isPioneer) {
          return { kind: 'text', text: 'ILA 2.0 & 3.0', emphasize: true }
        }
        return { kind: 'text', text: 'ILA 2.0', emphasize: true }
      },
    },
  ]

  if (includeProOnlyRows) {
    mentorshipRows.push({
      id: 'bonus_vps',
      label: en ? 'Bonus 2 VPS Slots' : 'Bonus 2 Slot VPS',
      tooltip: tips.bonus_vps,
      value: (plan) => {
        if (plan.code === 'plus_10') {
          return {
            kind: 'text',
            text: en ? '2 slots (bonus)' : '2 slot (bonus)',
            emphasize: true,
          }
        }
        if (isPlusTier(plan.code)) {
          return {
            kind: 'text',
            text: en ? 'Pro 10 Only' : 'Khusus 10 Akun',
          }
        }
        return { kind: 'cross' }
      },
    })
  }

  return [
    {
      id: 'signals',
      title: 'ILA Signal',
      rows: [
        {
          id: 'ila2_pairs',
          label: en ? 'Monitored pairs' : 'Jumlah pair dipantau',
          tooltip: tips.ila2_pairs,
          value: (plan) => {
            const { maxSymbols, hasILA3 } = planLimits(plan)
            const count = maxSymbols < 0 ? 30 : maxSymbols
            if (hasILA3) {
              return {
                kind: 'text',
                text: en ? `${count} pairs (ILA 2.0 & 3.0)` : `${count} pair (ILA 2.0 & 3.0)`,
                emphasize: true,
              }
            }
            return {
              kind: 'text',
              text: en
                ? `${count} ${count === 1 ? 'pair' : 'pairs'} (ILA 2.0)`
                : `${count} pair (ILA 2.0)`,
              emphasize: true,
            }
          },
        },
        {
          id: 'daily_signals',
          label: en ? 'Daily signal quota' : 'Kuota sinyal harian',
          tooltip: tips.daily_signals,
          value: (plan) => {
            const { dailySignals } = planLimits(plan)
            if (dailySignals > 0) {
              return {
                kind: 'text',
                text: en ? `${dailySignals} / session` : `${dailySignals} / sesi`,
              }
            }
            return { kind: 'text', text: en ? 'Unlimited' : 'Tanpa batas', emphasize: true }
          },
        },
        {
          id: 'market_sessions',
          label: en ? 'All market sessions coverage' : 'Pemantauan semua sesi pasar',
          tooltip: tips.market_sessions,
          value: () => ({ kind: 'check' }),
        },
        {
          id: 'ila3_strategy',
          label: en ? 'ILA 3.0 strategy' : 'Strategi ILA 3.0',
          tooltip: tips.ila3_strategy,
          value: (plan) => (planLimits(plan).hasILA3 ? { kind: 'check' } : { kind: 'cross' }),
        },
      ],
    },
    {
      id: 'execution',
      title: 'ILA Auto Trade',
      rows: [
        {
          id: 'trading_accounts',
          label: en ? 'Active trading accounts' : 'Akun Trading aktif',
          tooltip: tips.trading_accounts,
          value: (plan) => {
            const { accountLimit } = planLimits(plan)
            if (accountLimit <= 0) return { kind: 'cross' }
            return {
              kind: 'text',
              text: en
                ? `${accountLimit} ${accountLimit === 1 ? 'account' : 'accounts'}`
                : `${accountLimit} akun`,
              emphasize: true,
            }
          },
        },
        {
          id: 'execution_mode',
          label: en ? 'Automated & manual execution' : 'Eksekusi otomatis & manual',
          tooltip: tips.execution_mode,
          value: (plan) => (planLimits(plan).autoExecute ? { kind: 'check' } : { kind: 'cross' }),
        },
        {
          id: 'position_management',
          label: 'Auto Position Management',
          tooltip: tips.position_management,
          value: (plan) => (planLimits(plan).autoExecute ? { kind: 'check' } : { kind: 'cross' }),
        },
        {
          id: 'local_connectors',
          label: en
            ? 'Connectors (MT5 EA, Desktop, Android)'
            : 'Konektor (MT5 EA, Desktop, Android)',
          tooltip: tips.local_connectors,
          value: (plan) =>
            planLimits(plan).localConnector ? { kind: 'check' } : { kind: 'cross' },
        },
      ],
    },
    {
      id: 'ai',
      title: 'ILA AI',
      rows: [
        {
          id: 'discord_ai',
          label: 'Discord ILA AI',
          tooltip: tips.discord_ai,
          value: () => ({ kind: 'check' }),
        },
        {
          id: 'private_ai',
          label: 'Private ILA AI',
          tooltip: tips.private_ai_plus,
          value: (plan) => {
            const { isFree, aiQuota } = planLimits(plan)
            if (isFree || aiQuota <= 0) {
              return { kind: 'cross' }
            }
            return {
              kind: 'text',
              text: en ? `${aiQuota}/day` : `${aiQuota}/hari`,
              emphasize: true,
            }
          },
        },
      ],
    },
    {
      id: 'mentorship',
      title: 'Mentorship & Perks',
      rows: mentorshipRows,
    },
  ]
}
