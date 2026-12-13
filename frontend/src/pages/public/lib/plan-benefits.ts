import type { PublicPlan } from '@/types/admin'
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
export function getPlanAudience(plan: PublicPlan): string {
  if (plan.code === 'free') return 'Lihat cara radar ILA membaca peluang pasar.'
  if (plan.code === 'basic') return 'Eksekusi sinyal langsung di akun broker Anda.'
  if (isPlusTier(plan.code)) return 'Semua pair terbuka, multi-akun, dan kuota AI lebih lega.'
  if (plan.code === 'pioneer') return 'Akses khusus undangan dengan seluruh kapasitas penuh.'
  return plan.description || 'Paket langganan bulanan.'
}

/**
 * Copywriting final per kartu paket (Plan 35 §Fase 6) agar tampilan Pricing publik,
 * Billing, dan Live Preview Admin 100% identik.
 */
export function getPlanCardCopy(plan: PublicPlan): PlanCardCopy {
  const f = plan.features ?? {}

  if (plan.code === 'free') {
    const dailyCap = Number(f.max_daily_signals_per_cycle ?? 2) || 2
    const symCount = Number(f.max_symbols ?? 1) || 1
    return {
      headline: 'Coba ILA',
      subtitle: 'Lihat cara radar ILA membaca peluang pasar.',
      ctaDefault: 'Mulai Gratis',
      benefits: [
        { label: `Pantau ${symCount} pair pilihan secara real-time`, included: true },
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
    return {
      headline: 'Trading otomatis',
      subtitle: 'Eksekusi sinyal langsung di akun broker Anda.',
      listHeader: 'Semua di Free, ditambah:',
      ctaDefault: 'Upgrade ke Basic',
      microCopy: 'Tanpa kontrak · Berhenti kapan saja',
      benefits: [
        { label: `${accCount} akun broker aktif`, included: true },
        {
          label: symCount < 0 ? 'Seluruh pair ILA 2.0 terbuka tanpa batas' : `Pantau hingga ${symCount} pair di ILA 2.0`,
          included: true,
        },
        { label: 'Sinyal entry penuh di semua cycle tanpa kuota harian', included: true },
        { label: 'Eksekusi otomatis dan manual tanpa batas transaksi harian', included: true },
        { label: 'Koneksi lokal MT5 EA, Desktop Windows, dan Android', included: true },
        { label: `Asisten ILA AI hingga ${aiQuota} pertanyaan per hari`, included: true },
      ],
    }
  }

  if (isPlusTier(plan.code)) {
    const accCount = Number(f.account_limit ?? tierMaxAccounts(plan.code)) || tierMaxAccounts(plan.code)
    const aiQuota = Number(f.ai_daily_quota ?? 80) || 80
    return {
      headline: 'Skala penuh',
      subtitle: 'Semua pair terbuka, multi-akun, dan kuota AI lebih lega.',
      listHeader: 'Semua di Basic, ditambah:',
      ctaDefault: 'Upgrade ke Plus',
      microCopy: 'Tanpa kontrak · Berhenti kapan saja',
      benefits: [
        { label: `${accCount} akun broker aktif sekaligus`, included: true },
        { label: 'Seluruh pair ILA 2.0 terbuka tanpa batas', included: true },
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
    subtitle: getPlanAudience(plan),
    ctaDefault: `Pilih ${plan.name}`,
    benefits: formatPlanBenefits(plan),
  }
}

export function formatPlanBenefits(plan: PublicPlan): PlanBenefit[] {
  if (plan.code === 'free' || plan.code === 'basic' || isPlusTier(plan.code)) {
    return getPlanCardCopy(plan).benefits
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
        ? 'Seluruh pair ILA 2.0 terbuka tanpa batas'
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
    benefits.push({ label: 'Koneksi lokal MT5 EA, Desktop Windows, dan Android', included: true })
  }
  const aiQuota = Number(f.ai_daily_quota ?? 0)
  if (aiQuota > 0) {
    benefits.push({ label: `Asisten ILA AI hingga ${aiQuota} pertanyaan per hari`, included: true })
  }
  return benefits.slice(0, 6)
}
