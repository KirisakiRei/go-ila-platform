import type { PublicPlan } from '@/types/admin'
import type { PublicLang } from '@/lib/public-lang'
import { isPlusTier, tierMaxAccounts } from '@/lib/tier'

export type FeatureTooltipCopy = {
  title: string
  description: string
  /** Subpath relatif di bawah /bantuan atau /panduan (mis. '' atau '/zona-waktu'). */
  helpSubpath?: string
}

export type PlanBenefit = {
  id: string
  label: string
  included: boolean
  tooltip: FeatureTooltipCopy
}

export type PlanBenefitGroup = {
  id: 'signals' | 'execution' | 'ai'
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
  id: 'signals' | 'execution' | 'alerts_ai'
  title: string
  rows: ComparisonRow[]
}

type FeatureTooltips = Record<
  | 'ila2_pairs'
  | 'daily_signals'
  | 'market_sessions'
  | 'ila3_strategy'
  | 'broker_accounts'
  | 'execution_mode'
  | 'position_protection'
  | 'local_connectors'
  | 'alerts_telegram_web'
  | 'ai_assistant',
  FeatureTooltipCopy
>

/**
 * Penjelasan cara kerja setiap fitur mengikuti disiplin ASD-STE100 (ID & EN):
 * kalimat aktif, syarat di depan, istilah konsisten, tanpa kalimat marketing.
 */
function getFeatureTooltips(lang: PublicLang): FeatureTooltips {
  if (lang === 'en') {
    return {
      ila2_pairs: {
        title: 'Monitor your selected pairs',
        description:
          'Select the Forex, gold, or crypto pairs that the ILA 2.0 engine monitors. If you reach your pair limit, remove one pair from your watchlist before you add a new pair.',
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
        title: 'Next-generation strategy model',
        description:
          'The ILA 3.0 strategy reads liquidity structure and market confirmation with stricter filtering. Early access members receive the strategy as soon as it launches.',
      },
      broker_accounts: {
        title: 'Connect your trading accounts',
        description:
          'Link one or more broker accounts to receive order execution from the dashboard. You can configure a separate risk profile for each broker account.',
        helpSubpath: '',
      },
      execution_mode: {
        title: 'Automated or one-click execution',
        description:
          'When a signal confirms, the system sends the order to your broker account or waits for your click. The system calculates lot size from your risk limit.',
      },
      position_protection: {
        title: 'Automated position protection',
        description:
          'When price reaches your risk-to-reward target, the system moves Stop Loss to your actual broker entry price. Trailing Stop then adjusts Stop Loss in steps as price moves in profit.',
      },
      local_connectors: {
        title: 'Execute from your local device',
        description:
          'Connect MetaTrader 5 through the EA, the Windows Desktop app, or the Android app. If your device is offline when a signal arrives, the system skips the late order.',
        helpSubpath: '',
      },
      alerts_telegram_web: {
        title: 'Real-time signal alerts',
        description:
          'Receive instant alerts in Telegram and your browser when a signal confirms or an order status changes. You can manage alert types in Settings.',
      },
      ai_assistant: {
        title: 'Context-aware dashboard assistant',
        description:
          'Ask ILA AI Assistant about active signals, trade history, or broker account settings inside the dashboard. The daily prompt quota resets at 00:00 WIB.',
      },
    }
  }

  return {
    ila2_pairs: {
      title: 'Pantau pair sesuai pilihan Anda',
      description:
        'Pilih pair Forex, emas, atau kripto untuk dipantau mesin analisis ILA 2.0. Jika batas pair tercapai, nonaktifkan satu pair di Daftar Pantau sebelum menambah pair baru.',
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
        'Strategi ILA 3.0 membaca struktur likuiditas dan konfirmasi pasar dengan penyaringan lanjutan. Pemilik akses awal langsung menerima strategi ini saat rilis.',
    },
    broker_accounts: {
      title: 'Hubungkan akun trading Anda',
      description:
        'Tautkan satu atau beberapa Akun Broker untuk menerima eksekusi order dari dashboard. Anda dapat mengatur profil risiko terpisah untuk setiap Akun Broker.',
      helpSubpath: '',
    },
    execution_mode: {
      title: 'Kirim order otomatis atau satu klik',
      description:
        'Saat sinyal terkonfirmasi, sistem dapat mengirim order langsung ke Akun Broker atau menunggu persetujuan Anda. Ukuran lot dihitung otomatis sesuai batas risiko Anda.',
    },
    position_protection: {
      title: 'Proteksi posisi otomatis',
      description:
        'Saat harga mencapai target rasio risiko-imbalan, sistem menggeser Stop Loss ke harga entry aktual di broker Anda. Trailing Stop lalu mengawal profit bertahap mengikuti pergerakan harga.',
    },
    local_connectors: {
      title: 'Eksekusi langsung dari perangkat Anda',
      description:
        'Hubungkan MetaTrader 5 lewat EA, aplikasi Desktop Windows, atau Android. Jika perangkat sedang offline saat sinyal muncul, sistem tidak memaksa order terlambat.',
      helpSubpath: '',
    },
    alerts_telegram_web: {
      title: 'Peringatan sinyal real-time',
      description:
        'Terima pemberitahuan langsung di Telegram dan browser saat sinyal baru terkonfirmasi atau status order berubah. Anda dapat mengatur jenis notifikasi di menu Pengaturan.',
    },
    ai_assistant: {
      title: 'Tanya jawab langsung di dashboard',
      description:
        'Tanyakan kondisi sinyal aktif, riwayat transaksi, atau pengaturan Akun Broker langsung kepada Asisten ILA AI. Kuota pertanyaan direset otomatis setiap pukul 00:00 WIB.',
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
  const isPlus = isPlusTier(plan.code)
  const isPioneer = plan.code === 'pioneer'

  const defaultSymbols = isFree ? 1 : isPlus || isPioneer ? -1 : 5
  const defaultAI = isFree ? 0 : isPioneer ? 100 : isPlus ? 50 : 15
  const defaultDailySignals = isFree ? 2 : 0
  const defaultAccounts = isFree ? 0 : tierMaxAccounts(plan.code)

  const maxSymbols = readNum(f.max_symbols, defaultSymbols)
  const aiQuota = readNum(f.ai_daily_quota, defaultAI)
  const dailySignals = readNum(f.max_daily_signals_per_cycle, defaultDailySignals)
  const accountLimit = readNum(f.account_limit, defaultAccounts)
  const autoExecute = f.auto_execute !== undefined ? f.auto_execute === 'true' : !isFree
  const localConnector = f.local_connector !== undefined ? f.local_connector === 'true' : !isFree
  const hasILA3 =
    f.max_symbols_ila3 !== undefined ? Number(f.max_symbols_ila3) !== 0 : isPlus || isPioneer

  return {
    isFree,
    isPlus,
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
    if (plan.code === 'free') return 'Monitor signals before connecting a broker account'
    if (plan.code === 'basic') return 'Automated signal execution on your broker account'
    if (isPlusTier(plan.code)) return 'All pairs, multi-account execution, and higher AI quota'
    if (plan.code === 'pioneer') return 'Invite-only access with full capacity'
    return plan.description || 'Monthly subscription plan'
  }
  if (plan.code === 'free') return 'Pantau sinyal ILA sebelum menghubungkan akun broker'
  if (plan.code === 'basic') return 'Eksekusi otomatis sinyal langsung ke akun broker'
  if (isPlusTier(plan.code)) return 'Semua pair, multi-akun broker, dan kuota AI lebih besar'
  if (plan.code === 'pioneer') return 'Akses khusus undangan dengan kapasitas penuh'
  return plan.description || 'Paket langganan bulanan'
}

/**
 * Menyusun 8 baris fitur simetris dalam 3 grup agar seluruh kartu sejajar
 * dengan perbedaan jelas pada angka serta status centang/silang.
 */
function buildSymmetricGroups(plan: PublicPlan, lang: PublicLang): PlanBenefitGroup[] {
  const en = lang === 'en'
  const tips = getFeatureTooltips(lang)
  const lim = planLimits(plan)

  const pairsLabel =
    lim.maxSymbols < 0
      ? en
        ? 'All pairs on ILA 2.0 strategy'
        : 'Semua pair di strategi ILA 2.0'
      : en
        ? `${lim.maxSymbols} ${lim.maxSymbols === 1 ? 'pair' : 'pairs'} on ILA 2.0 strategy`
        : `${lim.maxSymbols} pair di strategi ILA 2.0`

  const signalsLabel =
    lim.dailySignals > 0
      ? en
        ? `${lim.dailySignals} signals per session daily`
        : `${lim.dailySignals} sinyal per sesi setiap hari`
      : en
        ? 'Unlimited daily signals'
        : 'Tanpa batas sinyal harian'

  const ila3Label = lim.hasILA3
    ? plan.ila3_coming_soon
      ? en
        ? 'ILA 3.0 strategy (early access)'
        : 'Strategi ILA 3.0 (akses awal)'
      : en
        ? 'ILA 3.0 strategy (all pairs)'
        : 'Strategi ILA 3.0 (semua pair)'
    : en
      ? 'ILA 3.0 strategy'
      : 'Strategi ILA 3.0'

  const accountsLabel =
    lim.accountLimit <= 0
      ? en
        ? 'Active broker account'
        : 'Akun broker aktif'
      : en
        ? `${lim.accountLimit} active broker ${lim.accountLimit === 1 ? 'account' : 'accounts'}`
        : `${lim.accountLimit} akun broker aktif`

  const aiLabel =
    lim.aiQuota > 0
      ? en
        ? `ILA AI Assistant (${lim.aiQuota} prompts/day)`
        : `Asisten ILA AI (${lim.aiQuota} pertanyaan/hari)`
      : en
        ? 'ILA AI Assistant'
        : 'Asisten ILA AI'

  return [
    {
      id: 'signals',
      title: en ? 'Signals & Strategy' : 'Sinyal & Strategi',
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
      title: en ? 'Execution & Broker Accounts' : 'Eksekusi & Akun Broker',
      items: [
        {
          id: 'broker_accounts',
          label: accountsLabel,
          included: lim.accountLimit > 0,
          tooltip: tips.broker_accounts,
        },
        {
          id: 'execution_mode',
          label: en ? 'Automated & manual execution' : 'Eksekusi otomatis & manual',
          included: lim.autoExecute,
          tooltip: tips.execution_mode,
        },
        {
          id: 'position_protection',
          label: 'Auto Break Even & Trailing Stop',
          included: lim.autoExecute,
          tooltip: tips.position_protection,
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
      title: en ? 'AI Assistant' : 'Asisten AI',
      items: [
        {
          id: 'ai_assistant',
          label: aiLabel,
          included: lim.aiQuota > 0,
          tooltip: tips.ai_assistant,
        },
      ],
    },
  ]
}

/**
 * Copywriting final per kartu paket agar tampilan Pricing publik, Billing,
 * dan Live Preview Admin 100% identik dan simetris.
 */
export function getPlanCardCopy(plan: PublicPlan, lang: PublicLang = 'id'): PlanCardCopy {
  const en = lang === 'en'
  const groups = buildSymmetricGroups(plan, lang)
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
      headline: 'Basic',
      subtitle: getPlanAudience(plan, lang),
      ctaDefault: en ? 'Upgrade to Basic' : 'Upgrade ke Basic',
      microCopy: en ? 'Cancel anytime' : 'Berhenti kapan saja',
      groups,
      benefits,
    }
  }

  if (isPlusTier(plan.code)) {
    return {
      headline: 'Plus',
      subtitle: getPlanAudience(plan, lang),
      ctaDefault: en ? 'Upgrade to Plus' : 'Upgrade ke Plus',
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

export function formatPlanBenefits(plan: PublicPlan, lang: PublicLang = 'id'): PlanBenefit[] {
  return getPlanCardCopy(plan, lang).benefits
}

/**
 * Definisi tabel Compare plans yang ramping (3 grup, 10 baris fitur inti)
 * dengan tooltip cara kerja fitur yang sama seperti kartu paket.
 */
export function getComparisonGroups(lang: PublicLang): ComparisonGroup[] {
  const en = lang === 'en'
  const tips = getFeatureTooltips(lang)

  return [
    {
      id: 'signals',
      title: en ? 'Signals & Strategy' : 'Sinyal & Strategi',
      rows: [
        {
          id: 'ila2_pairs',
          label: en ? 'ILA 2.0 pairs' : 'Jumlah pair ILA 2.0',
          tooltip: tips.ila2_pairs,
          value: (plan) => {
            const { maxSymbols } = planLimits(plan)
            if (maxSymbols < 0) {
              return { kind: 'text', text: en ? 'All pairs' : 'Semua pair', emphasize: true }
            }
            return {
              kind: 'text',
              text: en
                ? `${maxSymbols} ${maxSymbols === 1 ? 'pair' : 'pairs'}`
                : `${maxSymbols} pair`,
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
          value: (plan) => {
            const { hasILA3 } = planLimits(plan)
            if (!hasILA3) return { kind: 'cross' }
            return {
              kind: 'text',
              text: plan.ila3_coming_soon
                ? en
                  ? 'Early access'
                  : 'Akses awal'
                : en
                  ? 'All pairs'
                  : 'Semua pair',
              emphasize: true,
            }
          },
        },
      ],
    },
    {
      id: 'execution',
      title: en ? 'Execution & Broker Accounts' : 'Eksekusi & Akun Broker',
      rows: [
        {
          id: 'broker_accounts',
          label: en ? 'Active broker accounts' : 'Akun broker aktif',
          tooltip: tips.broker_accounts,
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
          id: 'position_protection',
          label: 'Auto Break Even & Trailing Stop',
          tooltip: tips.position_protection,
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
      id: 'alerts_ai',
      title: en ? 'Alerts & AI Assistant' : 'Notifikasi & Asisten AI',
      rows: [
        {
          id: 'alerts_telegram_web',
          label: en ? 'Telegram & Web signal alerts' : 'Notifikasi sinyal Telegram & Web',
          tooltip: tips.alerts_telegram_web,
          value: () => ({ kind: 'check' }),
        },
        {
          id: 'ai_assistant',
          label: en ? 'ILA AI Assistant quota' : 'Kuota Asisten ILA AI',
          tooltip: tips.ai_assistant,
          value: (plan) => {
            const { aiQuota } = planLimits(plan)
            if (aiQuota <= 0) return { kind: 'cross' }
            return {
              kind: 'text',
              text: en ? `${aiQuota} / day` : `${aiQuota} / hari`,
              emphasize: true,
            }
          },
        },
      ],
    },
  ]
}
