import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2 } from 'lucide-react'
import { accountFlowApi } from '@/lib/auth-api'

type DashboardOnboardingWidgetProps = {
  onOpenOnboarding: () => void
}

export function DashboardOnboardingWidget({ onOpenOnboarding }: DashboardOnboardingWidgetProps) {
  const { data, isLoading } = useQuery({
    queryKey: ['me', 'onboarding'],
    queryFn: accountFlowApi.onboarding,
    staleTime: 60 * 1000,
  })

  if (isLoading || !data || data.done) return null

  const stepDoneMap = data.step_done ?? {
    verifikasi_email: data.email_verified,
    hubungkan_broker: data.has_broker,
    pilih_strategi: Boolean(data.strategy_selected),
    hubungkan_telegram: data.telegram_linked,
    setel_risiko: Boolean(data.risk_configured),
  }

  const completed = Object.values(stepDoneMap).filter(Boolean).length
  const total = data.total_steps || 5
  const percentage = Math.round((completed / total) * 100)

  // Kalau sudah selesai semua, tidak perlu tampil lagi
  if (completed >= total) return null

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-foreground">
            Penyiapan Akun · {completed}/{total} selesai
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenOnboarding}
          className="-mr-1.5 inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary/60 active:scale-[0.97]"
        >
          <span>Lanjutkan</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <div
        role="progressbar"
        aria-label="Progres penyiapan akun"
        aria-valuenow={completed}
        aria-valuemin={0}
        aria-valuemax={total}
        className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
      >
        <div
          className="h-full w-full origin-left rounded-full bg-emerald-500 transition-transform duration-200 ease-[var(--ease-out)]"
          style={{ transform: `scaleX(${percentage / 100})` }}
        />
      </div>
    </div>
  )
}
