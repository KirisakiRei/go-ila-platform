import type { PublicPlan } from '@/types/admin'

export type PlanBenefit = {
  label: string
  included: boolean
}

const TIER_AUDIENCE: Record<string, string> = {
  free: 'Coba sinyal ILA 2.0 real-time tanpa jeda pada 1 pair utama.',
  basic: 'Untuk trader mandiri dengan 1 akun broker, eksekusi manual, dan ILA AI.',
  plus: 'Untuk otomasi eksekusi harian, backtest historis, dan 2 akun broker.',
  ultimate: 'Untuk trader aktif multi-akun dengan MT5 EA, Desktop, dan Android Connector.',
  pioneer: 'Akses khusus undangan (inner circle) dengan kapasitas dan fitur penuh.',
}

/**
 * Mengubah flag teknis paket dari database menjadi daftar manfaat yang mudah
 * dipahami calon pengguna tanpa menampilkan nama variabel sistem mentah.
 */
export function getPlanAudience(plan: PublicPlan): string {
  return TIER_AUDIENCE[plan.code] ?? (plan.description || 'Paket langganan bulanan.')
}

export function formatPlanBenefits(plan: PublicPlan): PlanBenefit[] {
  const f = plan.features ?? {}
  const benefits: PlanBenefit[] = []

  const maxSymbols = f.max_symbols
  const maxCycles = f.max_cycles
  if (maxSymbols) {
    const cycleSuffix =
      maxCycles && Number(maxCycles) > 0 && Number(maxCycles) < 4
        ? ` (${maxCycles} cycle)`
        : ' (semua cycle)'
    benefits.push({
      label:
        maxSymbols === '1'
          ? `Pantau 1 pair${cycleSuffix}`
          : `Pantau hingga ${maxSymbols} pair${cycleSuffix}`,
      included: true,
    })
  }

  const maxIla3 = f.max_symbols_ila3
  if (maxIla3 !== undefined) {
    const ila3Count = Number(maxIla3)
    const symCount = Number(maxSymbols ?? 0)
    if (ila3Count <= 0) {
      benefits.push({ label: 'Strategi ILA 2.0 real-time tanpa jeda', included: true })
    } else if (symCount > 0 && ila3Count < symCount) {
      benefits.push({
        label: `ILA 2.0 penuh + ILA 3.0 (${ila3Count} pair)`,
        included: true,
      })
    } else {
      benefits.push({ label: 'Strategi ILA 2.0 & ILA 3.0 penuh', included: true })
    }
  } else if (f.signal_delay_minutes === '0') {
    benefits.push({ label: 'Sinyal real-time tanpa jeda', included: true })
  }

  const accountLimit = f.account_limit
  const maxDaily = f.max_daily_trades
  const autoExec = f.auto_execute
  if (accountLimit !== undefined) {
    const accCount = Number(accountLimit)
    if (accCount <= 0) {
      benefits.push({ label: 'Pantau sinyal saja (tanpa akun broker)', included: true })
    } else {
      const accText = accCount === 1 ? '1 akun broker' : `Hingga ${accCount} akun broker`
      const modeText = autoExec === 'true' ? 'eksekusi otomatis' : 'eksekusi manual'
      const dailyText =
        maxDaily && Number(maxDaily) > 0 ? ` · maks. ${maxDaily} trade/hari` : ''
      benefits.push({
        label: `${accText} (${modeText}${dailyText})`,
        included: true,
      })
    }
  }

  if (f.local_connector === 'true') {
    benefits.push({
      label: 'Local Connector: MT5 EA, Windows Desktop & Android APK',
      included: true,
    })
  }

  if (f.backtest_enabled === 'true') {
    const btQuota = Number(f.backtest_daily_quota ?? 0)
    benefits.push({
      label:
        btQuota > 0
          ? `Backtest historis (${btQuota}× per hari)`
          : 'Backtest historis aktif',
      included: true,
    })
  }

  const aiQuota = Number(f.ai_daily_quota ?? 0)
  if (aiQuota > 0) {
    benefits.push({
      label: `Asisten ILA AI (${aiQuota} chat/hari)`,
      included: true,
    })
  } else if (f.reason_ai === 'true') {
    benefits.push({ label: 'Ringkasan konteks setiap setup', included: true })
  }

  return benefits.slice(0, 6)
}
