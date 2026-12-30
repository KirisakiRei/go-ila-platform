import { ArrowRight, Lock } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { useSafeBillingHidden } from '@/lib/billing-visibility'
import { isNativeConnectorApp } from '@/lib/platform'
import { cn } from '@/lib/utils'

export type UpgradeTargetPlan = 'basic' | 'plus' | 'plus_3'

export function buildUpgradeHref(target: UpgradeTargetPlan, from?: string): string {
  const qs = new URLSearchParams({ paket: target })
  if (from) qs.set('dari', from)
  return `/langganan?${qs.toString()}`
}

/**
 * TierLockPanel dipakai di badan halaman ketika suatu kemampuan utama
 * (mis. Akun Trading atau ILA AI) terkunci pada tier pengguna saat ini.
 */
export function TierLockPanel({
  title,
  description,
  ctaLabel,
  targetPlan,
  from,
  hideBilling: hideBillingOverride,
  className,
}: {
  title: string
  description: string
  ctaLabel: string
  targetPlan: UpgradeTargetPlan
  from?: string
  hideBilling?: boolean
  className?: string
}) {
  const nativeApp = isNativeConnectorApp()
  const hiddenByPolicy = useSafeBillingHidden()
  const hideCta = hideBillingOverride ?? hiddenByPolicy

  return (
    <div
      className={cn(
        'flex flex-col items-start justify-between gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:p-6',
        className,
      )}
    >
      <div className="flex items-start gap-3.5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary/60 text-foreground">
          <Lock className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="space-y-1">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">{title}</h2>
          <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
      </div>

      {nativeApp ? (
        <span className="shrink-0 rounded-lg border border-border bg-secondary/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">
          Kelola paket di ilatrading.com
        </span>
      ) : hideCta ? null : (
        <Button asChild size="sm" className="press shrink-0 gap-1.5 text-xs font-semibold">
          <Link to={buildUpgradeHref(targetPlan, from)}>
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{ctaLabel}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      )}
    </div>
  )
}

/**
 * TierLockSlotCard tampil di bawah daftar item (mis. slot Akun Trading penuh)
 * untuk menunjukkan batas paket aktif dan jalur tambah kapasitas tanpa spam header.
 */
export function TierLockSlotCard({
  title,
  description,
  ctaLabel,
  targetPlan,
  from,
  hideBilling: hideBillingOverride,
  className,
}: {
  title: string
  description: string
  ctaLabel: string
  targetPlan: UpgradeTargetPlan
  from?: string
  hideBilling?: boolean
  className?: string
}) {
  const nativeApp = isNativeConnectorApp()
  const hiddenByPolicy = useSafeBillingHidden()
  const hideCta = hideBillingOverride ?? hiddenByPolicy

  return (
    <div
      className={cn(
        'flex flex-col items-start justify-between gap-3 rounded-xl border border-dashed border-border bg-secondary/20 px-4 py-3.5 sm:flex-row sm:items-center',
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-xs font-semibold text-foreground">{title}</p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">{description}</p>
        </div>
      </div>

      {nativeApp ? (
        <span className="shrink-0 text-[11.5px] font-medium text-muted-foreground">
          Kelola paket di ilatrading.com
        </span>
      ) : hideCta ? null : (
        <Button
          asChild
          variant="outline"
          size="sm"
          className="press shrink-0 gap-1.5 text-xs font-semibold"
        >
          <Link to={buildUpgradeHref(targetPlan, from)}>
            <span>{ctaLabel}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      )}
    </div>
  )
}

/**
 * TierLockInlineBar dipakai menggantikan composer / aksi yang terkunci
 * (mis. kuota chat ILA AI harian habis atau akun Free).
 */
export function TierLockInlineBar({
  message,
  ctaLabel,
  targetPlan,
  from,
  hideBilling: hideBillingOverride,
  className,
}: {
  message: string
  ctaLabel?: string
  targetPlan?: UpgradeTargetPlan
  from?: string
  hideBilling?: boolean
  className?: string
}) {
  const hiddenByPolicy = useSafeBillingHidden()
  const hideCta = hideBillingOverride ?? hiddenByPolicy

  return (
    <div
      className={cn(
        'flex flex-col items-start justify-between gap-2.5 rounded-2xl border border-border bg-secondary/35 px-4 py-3 sm:flex-row sm:items-center',
        className,
      )}
    >
      <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
        <Lock className="h-3.5 w-3.5 shrink-0 text-foreground" aria-hidden="true" />
        <span>{message}</span>
      </div>

      {ctaLabel && targetPlan && !hideCta && (
        <Button asChild size="sm" className="press h-8 shrink-0 gap-1.5 text-xs font-semibold">
          <Link to={buildUpgradeHref(targetPlan, from)}>
            <span>{ctaLabel}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      )}
    </div>
  )
}
