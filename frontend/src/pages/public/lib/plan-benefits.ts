import type { PublicPlan } from '@/types/admin'
import type { PublicLang } from '@/lib/public-lang'
import { isPlusTier, tierMaxAccounts } from '@/lib/tier'

export type PlanBenefit = {
  label: string
  included: boolean
}

export type PlanCardCopy = {
  headline: string
  subtitle: string
  listHeader?: string
  ctaDefault: string
  microCopy?: string
  benefits: PlanBenefit[]
}

/**
 * Deskripsi ringkas satu kalimat gaya ChatGPT × Claude (Bahasa Indonesia).
 */
export function getPlanAudience(plan: PublicPlan, lang: PublicLang = 'id'): string {
  if (lang === 'en') {
    if (plan.code === 'free') return 'Explore the ILA radar before subscribing'
    if (plan.code === 'basic') return 'Execute signals directly on your broker account'
    if (isPlusTier(plan.code)) return 'All pairs, multi-account scaling, and higher AI quota'
    if (plan.code === 'pioneer') return 'Invite-only access with full capacity'
    return plan.description || 'Monthly subscription plan'
  }
  if (plan.code === 'free') return 'Coba radar ILA sebelum berlangganan'
  if (plan.code === 'basic') return 'Eksekusi sinyal langsung di akun broker Anda'
  if (isPlusTier(plan.code)) return 'Semua pair, multi-akun, dan kuota AI lebih besar'
  if (plan.code === 'pioneer') return 'Akses khusus undangan dengan kapasitas penuh'
  return plan.description || 'Paket langganan bulanan'
}

/**
 * Copywriting final per kartu paket (Plan 35 §Fase 6) agar tampilan Pricing publik,
 * Billing, dan Live Preview Admin 100% identik.
 */
export function getPlanCardCopy(plan: PublicPlan, lang: PublicLang = 'id'): PlanCardCopy {
  const f = plan.features ?? {}
  const en = lang === 'en'

  if (plan.code === 'free') {
    const dailyCap = Number(f.max_daily_signals_per_cycle ?? 2) || 2
    const symCount = Number(f.max_symbols ?? 1) || 1
    if (en) {
      return {
        headline: 'Try ILA',
        subtitle: 'Explore the ILA radar before subscribing',
        ctaDefault: 'Start Free',
        benefits: [
          { label: `Monitor ${symCount} selected ${symCount === 1 ? 'pair' : 'pairs'}`, included: true },
          { label: 'Active setup radar across all time cycles', included: true },
          { label: `${dailyCap} entry signals per cycle daily`, included: true },
          { label: 'No broker account connection required', included: true },
        ],
      }
    }
    return {
      headline: 'Coba ILA',
      subtitle: 'Coba radar ILA sebelum berlangganan',
      ctaDefault: 'Mulai Gratis',
      benefits: [
        { label: `Pantau ${symCount} pair pilihan`, included: true },
        { label: 'Radar setup aktif di semua time cycle', included: true },
        { label: `${dailyCap} sinyal entry per cycle setiap hari`, included: true },
        { label: 'Tanpa perlu menghubungkan akun broker', included: true },
      ],
    }
  }

  if (plan.code === 'basic') {
    const symCount = Number(f.max_symbols ?? 15) || 15
    const aiQuota = Number(f.ai_daily_quota ?? 25) || 25
    const accCount = Number(f.account_limit ?? 1) || 1
    if (en) {
      return {
        headline: 'Automated trading',
        subtitle: 'Execute signals directly on your broker account',
        listHeader: 'Everything in Free, plus:',
        ctaDefault: 'Upgrade to Basic',
        microCopy: 'Cancel anytime',
        benefits: [
          { label: `${accCount} active broker ${accCount === 1 ? 'account' : 'accounts'}`, included: true },
          {
            label: symCount < 0 ? 'All ILA 2.0 pairs' : `Monitor up to ${symCount} pairs on ILA 2.0`,
            included: true,
          },
          { label: 'Unlimited entry signals across all cycles', included: true },
          { label: 'Automated & manual execution', included: true },
          { label: 'Local connectors (MT5 EA, Windows Desktop & Android)', included: true },
          { label: `ILA AI Assistant up to ${aiQuota} prompts/day`, included: true },
        ],
      }
    }
    return {
      headline: 'Trading otomatis',
      subtitle: 'Eksekusi sinyal langsung di akun broker Anda',
      listHeader: 'Semua di Free, ditambah:',
      ctaDefault: 'Upgrade ke Basic',
      microCopy: 'Berhenti kapan saja',
      benefits: [
        { label: `${accCount} akun broker aktif`, included: true },
        {
          label: symCount < 0 ? 'Semua pair ILA 2.0' : `Pantau hingga ${symCount} pair di ILA 2.0`,
          included: true,
        },
        { label: 'Sinyal entry penuh di semua cycle tanpa kuota harian', included: true },
        { label: 'Eksekusi otomatis & manual', included: true },
        { label: 'Konektor lokal (MT5 EA, Desktop Windows & Android)', included: true },
        { label: `Asisten ILA AI hingga ${aiQuota} pertanyaan per hari`, included: true },
      ],
    }
  }

  if (isPlusTier(plan.code)) {
    const accCount = Number(f.account_limit ?? tierMaxAccounts(plan.code)) || tierMaxAccounts(plan.code)
    const aiQuota = Number(f.ai_daily_quota ?? 80) || 80
    if (en) {
      return {
        headline: 'Multi-account & all pairs',
        subtitle: 'All pairs, multi-account scaling, and higher AI quota',
        listHeader: 'Everything in Basic, plus:',
        ctaDefault: 'Upgrade to Plus',
        microCopy: 'Cancel anytime',
        benefits: [
          { label: `${accCount} active broker accounts simultaneously`, included: true },
          { label: 'All ILA 2.0 pairs', included: true },
          {
            label: plan.ila3_coming_soon
              ? 'Early access to ILA 3.0 upon launch'
              : 'ILA 3.0 strategy across all pairs',
            included: true,
          },
          { label: `ILA AI Assistant up to ${aiQuota} prompts/day`, included: true },
        ],
      }
    }
    return {
      headline: 'Multi-akun & semua pair',
      subtitle: 'Semua pair, multi-akun, dan kuota AI lebih besar',
      listHeader: 'Semua di Basic, ditambah:',
      ctaDefault: 'Upgrade ke Plus',
      microCopy: 'Berhenti kapan saja',
      benefits: [
        { label: `${accCount} akun broker aktif sekaligus`, included: true },
        { label: 'Semua pair ILA 2.0', included: true },
        {
          label: plan.ila3_coming_soon
            ? 'Akses awal ILA 3.0 saat rilis'
            : 'Akses strategi ILA 3.0 di semua pair',
          included: true,
        },
        { label: `Asisten ILA AI hingga ${aiQuota} pertanyaan per hari`, included: true },
      ],
    }
  }

  return {
    headline: plan.name,
    subtitle: getPlanAudience(plan, lang),
    ctaDefault: en ? `Choose ${plan.name}` : `Pilih ${plan.name}`,
    benefits: formatPlanBenefits(plan, lang),
  }
}

export function formatPlanBenefits(plan: PublicPlan, lang: PublicLang = 'id'): PlanBenefit[] {
  if (plan.code === 'free' || plan.code === 'basic' || isPlusTier(plan.code)) {
    return getPlanCardCopy(plan, lang).benefits
  }

  const f = plan.features ?? {}
  const benefits: PlanBenefit[] = []
  const accCount = Number(f.account_limit ?? tierMaxAccounts(plan.code))
  if (accCount > 0) {
    benefits.push({ label: `${accCount} akun broker aktif sekaligus`, included: true })
  }
  const maxSymbols = Number(f.max_symbols ?? -1)
  benefits.push({
    label:
      maxSymbols < 0
        ? 'Semua pair ILA 2.0'
        : `Pantau hingga ${maxSymbols} pair di ILA 2.0`,
    included: true,
  })
  const maxIla3 = Number(f.max_symbols_ila3 ?? 0)
  if (maxIla3 !== 0) {
    benefits.push({
      label: plan.ila3_coming_soon
        ? 'Akses awal ILA 3.0 saat rilis'
        : 'Akses strategi ILA 3.0 di semua pair',
      included: true,
    })
  }
  if (f.local_connector === 'true') {
    benefits.push({ label: 'Konektor lokal (MT5 EA, Desktop Windows & Android)', included: true })
  }
  const aiQuota = Number(f.ai_daily_quota ?? 0)
  if (aiQuota > 0) {
    benefits.push({ label: `Asisten ILA AI hingga ${aiQuota} pertanyaan per hari`, included: true })
  }
  return benefits.slice(0, 6)
}
