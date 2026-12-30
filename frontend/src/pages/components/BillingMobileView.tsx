import { Link } from 'react-router-dom'
import { ArrowRight, CalendarClock, Crown, Receipt, Tag, X } from 'lucide-react'
import { PlanComparisonTable } from '@/components/pricing/PlanComparisonTable'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { Alert, Badge, Button, Skeleton } from '@/components/ui'
import { formatDateWIB } from '@/features/admin/lib/format'
import { tierLabel, tierMaxAccounts } from '@/lib/tier'
import { cn } from '@/lib/utils'
import type { Tier } from '@/types/api'
import type { BillingSubscription, PublicPlan, PublicPlanPromo } from '@/types/admin'

type BillingMobileViewProps = {
  currentTier: string
  tierExpiresAt?: string | null
  plans: PublicPlan[]
  plansLoading: boolean
  subscription?: BillingSubscription | null
  hasActivePaidSub?: boolean
  canRenewCurrent?: boolean
  renewalDaysLeft?: number | null
  billingNotice?: string | null
  upgradeContextNote?: string | null
  highlightedPlan?: 'basic' | 'plus'
  initialPlusCode?: Tier
  selectedPlusCode: Tier
  onPlusVariantChange: (code: Tier) => void
  featuredPromo?: PublicPlanPromo | null
  discordUrl?: string
  onOpenRedeem: () => void
  onSelectPlan?: (plan: PublicPlan, action: 'checkout' | 'renew' | 'upgrade' | 'downgrade') => void
  onCancelScheduledDowngrade?: () => void
  cancellingDowngrade?: boolean
}

export function BillingMobileView({
  currentTier,
  tierExpiresAt = null,
  plans,
  plansLoading,
  subscription,
  hasActivePaidSub = false,
  canRenewCurrent = true,
  renewalDaysLeft = null,
  billingNotice = null,
  upgradeContextNote = null,
  highlightedPlan,
  initialPlusCode,
  selectedPlusCode,
  onPlusVariantChange,
  featuredPromo = null,
  discordUrl,
  onOpenRedeem,
  onSelectPlan,
  onCancelScheduledDowngrade,
  cancellingDowngrade = false,
}: BillingMobileViewProps) {
  const tierName = tierLabel(currentTier)
  const isPioneer = currentTier === 'pioneer'
  const isPaidWithoutSub = !isPioneer && !subscription && currentTier !== 'free'
  const visiblePlans = plans.filter((p) => p.code !== 'pioneer' && p.code !== 'ultimate')
  const activePlanCode = isPioneer ? 'pioneer' : subscription?.plan_code ?? currentTier
  const activeAccounts = tierMaxAccounts(activePlanCode)
  const activeEndDate = formatDateWIB(subscription?.period_end?.utc ?? tierExpiresAt ?? undefined)
  const statusLabel = isPioneer || isPaidWithoutSub
    ? 'Aktif'
    : subscription
      ? subscription.status === 'active'
        ? 'Aktif'
        : subscription.status === 'grace'
          ? 'Masa tenggang'
          : subscription.status === 'expired'
            ? 'Berakhir'
            : subscription.status
      : 'Gratis'

  return (
    <div className="flex flex-col gap-4 pb-2 lg:hidden">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-foreground">Langganan</h1>
        <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
          Kelola paket aktif dan pilihan langganan
        </p>
      </div>

      {billingNotice && <Alert>{billingNotice}</Alert>}
      {upgradeContextNote && !isPioneer && (
        <Alert className="border-foreground/20 bg-secondary/40 text-xs text-foreground">
          {upgradeContextNote}
        </Alert>
      )}

      {featuredPromo && !isPioneer && (
        <div className="space-y-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-emerald-500/40 bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-400"
            >
              {featuredPromo.badge || 'Promo Aktif'}
            </Badge>
            <span className="font-mono text-xs font-semibold text-foreground">{featuredPromo.code}</span>
            {featuredPromo.max_redemptions > 0 && (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                Sisa {featuredPromo.remaining_quota}/{featuredPromo.max_redemptions}
              </span>
            )}
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {featuredPromo.description ||
              'Pilih paket bertanda promo untuk langsung menerapkan kode voucher saat checkout.'}
          </p>
          {featuredPromo.require_discord_link && (
            <Button size="sm" variant="outline" asChild className="h-9 w-full text-xs font-semibold">
              <Link to="/pengaturan?tab=profil">Cek Tautan Discord</Link>
            </Button>
          )}
        </div>
      )}

      {/* Ringkasan paket aktif + tombol riwayat & kredit */}
      <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {isPioneer && <Crown className="h-4 w-4 shrink-0 text-foreground" />}
            <span className="truncate text-[16px] font-semibold tracking-tight text-foreground">
              {isPioneer
                ? `Paket Pioneer (${activeAccounts} akun)`
                : subscription
                  ? `Paket ${tierLabel(subscription.plan_code)}${activeAccounts > 0 ? ` (${activeAccounts} akun)` : ''}`
                  : isPaidWithoutSub
                    ? `Paket ${tierName}${activeAccounts > 0 ? ` (${activeAccounts} akun)` : ''}`
                    : `Paket ${tierName}`}
            </span>
          </div>
          <span
            className={cn(
              'shrink-0 rounded-lg border px-2 py-0.5 text-[10px] font-medium',
              isPioneer || subscription || isPaidWithoutSub
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                : 'border-border bg-secondary text-muted-foreground',
            )}
          >
            {statusLabel}
          </span>
        </div>

        <p className="mt-1 text-xs text-muted-foreground">
          {isPioneer
            ? 'Akses permanen'
            : subscription
              ? `Aktif hingga ${activeEndDate}`
              : isPaidWithoutSub
                ? tierExpiresAt
                  ? `Aktif hingga ${activeEndDate}`
                  : 'Akses aktif tanpa batas waktu'
                : 'Paket gratis aktif'}
        </p>

        {!isPioneer &&
          subscription &&
          !subscription.scheduled_plan_code &&
          canRenewCurrent &&
          subscription.plan_code !== 'free' && (
            <Button size="sm" asChild className="mt-3 h-10 w-full gap-1.5 text-xs font-semibold active:scale-[0.97]">
              <Link to={`/langganan/bayar?paket=${encodeURIComponent(subscription.plan_code)}`}>
                {renewalDaysLeft !== null && renewalDaysLeft > 0
                  ? `Perpanjang Sekarang (${renewalDaysLeft} hari lagi)`
                  : 'Perpanjang Sekarang'}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}

        {subscription?.scheduled_plan_code && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px]">
            <div className="flex items-center gap-1.5 text-foreground">
              <CalendarClock className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
              <span>
                Beralih ke <strong>{tierLabel(subscription.scheduled_plan_code)}</strong> pada {activeEndDate}
              </span>
            </div>
            {onCancelScheduledDowngrade && (
              <button
                type="button"
                disabled={cancellingDowngrade}
                onClick={onCancelScheduledDowngrade}
                className="inline-flex items-center gap-0.5 rounded-md border border-border bg-background px-2 py-1 text-[10.5px] font-semibold text-foreground"
              >
                <X className="h-3 w-3" />
                Batal
              </button>
            )}
          </div>
        )}

        <div
          className={cn(
            'mt-3 grid gap-2 border-t border-border/70 pt-3',
            isPioneer ? 'grid-cols-1' : 'grid-cols-2',
          )}
        >
          <Button size="sm" variant="outline" asChild className="h-10 w-full gap-1.5 text-xs font-semibold">
            <Link to="/langganan/riwayat">
              <Receipt className="h-3.5 w-3.5" />
              Riwayat Tagihan
            </Link>
          </Button>
          {!isPioneer ? (
            <Button size="sm" variant="outline" className="h-10 w-full gap-1.5 text-xs font-semibold" onClick={onOpenRedeem}>
              <Tag className="h-3.5 w-3.5" />
              Tukar Kredit
            </Button>
          ) : null}
        </div>
      </div>

      {/* Kartu Pilihan Paket */}
      <div className="space-y-3">
        {plansLoading ? (
          [1, 2, 3].map((i) => <Skeleton key={i} className="h-64 w-full rounded-2xl" />)
        ) : (
          <PricingCardGrid
            plans={visiblePlans}
            mode="billing"
            currentTier={currentTier}
            hasActivePaidSub={hasActivePaidSub}
            canRenewCurrent={canRenewCurrent}
            scheduledPlanCode={subscription?.scheduled_plan_code}
            highlightedPlan={highlightedPlan}
            initialPlusCode={initialPlusCode}
            selectedPlusCode={selectedPlusCode}
            onPlusVariantChange={onPlusVariantChange}
            discordUrl={discordUrl}
            onSelectPlan={onSelectPlan}
          />
        )}
      </div>

      {/* Tabel Perbandingan Paket */}
      {!plansLoading && visiblePlans.length > 0 && (
        <PlanComparisonTable
          allPlans={visiblePlans}
          selectedPlusCode={selectedPlusCode}
          onPlusVariantChange={onPlusVariantChange}
          mode="billing"
          currentTier={currentTier}
          hasActivePaidSub={hasActivePaidSub}
          canRenewCurrent={canRenewCurrent}
          scheduledPlanCode={subscription?.scheduled_plan_code}
          discordUrl={discordUrl}
          onSelectPlan={onSelectPlan}
        />
      )}
    </div>
  )
}
