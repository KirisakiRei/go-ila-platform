import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, CalendarClock, Crown, Receipt, Tag, X } from 'lucide-react'
import { PlanComparisonTable } from '@/components/pricing/PlanComparisonTable'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { request } from '@/lib/http'
import { publicPlanApi } from '@/lib/admin-api'
import { isPlusTier, tierLabel, tierMaxAccounts } from '@/lib/tier'
import { formatDateWIB, formatUSD } from '@/features/admin/lib/format'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  Modal,
  PageHeader,
  Skeleton,
} from '@/components/ui'
import { BillingMobileView } from '@/pages/components/BillingMobileView'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { useAccessMode } from '@/lib/use-invite-only'
import type { BillingSubscription, PublicPlan } from '@/types/admin'
import type { Tier } from '@/types/api'

const UPGRADE_REASON_COPY: Record<string, string> = {
  akun: 'Pilih paket untuk mulai menghubungkan atau menambah slot akun trading Anda.',
  sinyal: 'Pilih paket Plus atau Pro untuk membuka sinyal entry penuh tanpa batas 2 sinyal/cycle/hari.',
  ai: 'Pilih paket untuk membuka akses atau menambah kuota chat harian ILA AI.',
}

export default function BillingPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user } = useAuthContext()
  const { status: publicStatus } = useAccessMode()
  const discordUrl = publicStatus?.social_links?.discord
  const queryClient = useQueryClient()

  const requestedPlanParam = (searchParams.get('paket') ?? '').toLowerCase()
  const requestedFrom = (searchParams.get('dari') ?? '').toLowerCase()
  const highlightedPlan: 'basic' | 'plus' | undefined =
    requestedPlanParam === 'basic'
      ? 'basic'
      : requestedPlanParam === 'plus' || requestedPlanParam === 'plus_3' || requestedPlanParam === 'plus_5' || requestedPlanParam === 'plus_10'
        ? 'plus'
        : undefined
  const initialPlusCode: Tier | undefined =
    requestedPlanParam === 'plus' ||
    requestedPlanParam === 'plus_3' ||
    requestedPlanParam === 'plus_5' ||
    requestedPlanParam === 'plus_10'
      ? (requestedPlanParam as Tier)
      : undefined
  const upgradeContextNote = UPGRADE_REASON_COPY[requestedFrom] ?? null

  const [modalRedeem, setModalRedeem] = useState(false)
  const [creditCode, setCreditCode] = useState('')
  const [redeemNotice, setRedeemNotice] = useState<string | null>(null)
  const [downgradeTarget, setDowngradeTarget] = useState<PublicPlan | null>(null)
  const [billingNotice, setBillingNotice] = useState<string | null>(null)
  const [selectedPlusCode, setSelectedPlusCode] = useState<Tier>(() => {
    if (initialPlusCode) return initialPlusCode
    if (isPlusTier(user?.tier)) return user!.tier as Tier
    return 'plus'
  })

  const plans = useQuery({ queryKey: ['billing', 'my-plans'], queryFn: publicPlanApi.listMine })
  const subscription = useQuery({
    queryKey: ['billing', 'subscription'],
    queryFn: () => request<BillingSubscription | null>('/billing/subscription'),
  })

  const redeem = useMutation({
    mutationFn: () =>
      request<{ balance_usd_cents: number }>('/billing/credit/redeem', {
        method: 'POST',
        body: { code: creditCode.trim().toUpperCase() },
      }),
    onSuccess: (data) => {
      setRedeemNotice(`Kode berhasil ditukar. Saldo kredit Anda: ${formatUSD(data.balance_usd_cents)}.`)
      setCreditCode('')
      void queryClient.invalidateQueries({ queryKey: ['billing'] })
    },
    onError: (err) =>
      setRedeemNotice(err instanceof Error ? err.message : 'Kode kredit tidak valid atau sudah kedaluwarsa.'),
  })

  const scheduleDowngrade = useMutation({
    mutationFn: (planCode: string) =>
      request<BillingSubscription>('/billing/downgrade/schedule', {
        method: 'POST',
        body: { plan_code: planCode },
      }),
    onSuccess: (data) => {
      setDowngradeTarget(null)
      setBillingNotice(
        `Perubahan ke paket ${tierLabel(data.scheduled_plan_code)} berlaku di akhir periode.`,
      )
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] })
    },
    onError: (err) => {
      setBillingNotice(err instanceof Error ? err.message : 'Gagal menjadwalkan perubahan paket.')
      setDowngradeTarget(null)
    },
  })

  const cancelDowngrade = useMutation({
    mutationFn: () =>
      request<BillingSubscription>('/billing/downgrade/schedule', {
        method: 'DELETE',
      }),
    onSuccess: () => {
      setBillingNotice('Perubahan paket dibatalkan.')
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] })
    },
    onError: (err) =>
      setBillingNotice(err instanceof Error ? err.message : 'Gagal membatalkan perubahan paket.'),
  })

  const currentTier = user?.tier ?? 'free'
  const isPioneer = currentTier === 'pioneer'
  const isFreeTier = currentTier === 'free'
  const visiblePlans = (plans.data ?? []).filter((p) => p.code !== 'pioneer' && p.code !== 'ultimate')
  const hasActivePaidSub = Boolean(
    subscription.data &&
      subscription.data.status === 'active' &&
      subscription.data.plan_code !== 'free',
  )
  const [renderedAtMs] = useState(() => Date.now())
  const renewalDaysLeft = useMemo(() => {
    const utc = subscription.data?.period_end?.utc
    if (!utc) return null
    const endMs = new Date(utc).getTime()
    if (!Number.isFinite(endMs)) return null
    return Math.max(0, Math.ceil((endMs - renderedAtMs) / (24 * 60 * 60 * 1000)))
  }, [subscription.data?.period_end?.utc, renderedAtMs])
  const canRenewCurrent =
    !hasActivePaidSub ||
    subscription.data?.status === 'grace' ||
    (renewalDaysLeft !== null && renewalDaysLeft <= 7)

  const handleSelectPlan = (
    plan: PublicPlan,
    action: 'checkout' | 'renew' | 'upgrade' | 'downgrade',
  ) => {
    setBillingNotice(null)
    if (action === 'downgrade') {
      setDowngradeTarget(plan)
      return
    }
    const qs = new URLSearchParams({ paket: plan.code })
    if (isFreeTier && action === 'checkout' && plan.active_promo?.code) {
      qs.set('voucher', plan.active_promo.code)
    }
    navigate(`/langganan/bayar?${qs.toString()}`)
  }

  const featuredPromo = isFreeTier ? (visiblePlans.find((p) => p.active_promo)?.active_promo ?? null) : null

  return (
    <>
      {/* Tampilan Mobile (< lg) */}
      <BillingMobileView
        currentTier={currentTier}
        tierExpiresAt={user?.tier_expires_at ?? null}
        plans={visiblePlans}
        plansLoading={plans.isLoading}
        subscription={subscription.data ?? null}
        hasActivePaidSub={hasActivePaidSub}
        canRenewCurrent={canRenewCurrent}
        renewalDaysLeft={renewalDaysLeft}
        billingNotice={billingNotice}
        upgradeContextNote={upgradeContextNote}
        highlightedPlan={highlightedPlan}
        initialPlusCode={initialPlusCode}
        selectedPlusCode={selectedPlusCode}
        onPlusVariantChange={setSelectedPlusCode}
        featuredPromo={featuredPromo}
        discordUrl={discordUrl}
        onOpenRedeem={() => setModalRedeem(true)}
        onSelectPlan={handleSelectPlan}
        onCancelScheduledDowngrade={() => cancelDowngrade.mutate()}
        cancellingDowngrade={cancelDowngrade.isPending}
      />

      {/* Tampilan Desktop (>= lg) */}
      <div className="hidden flex-col gap-5 lg:flex">
        <PageHeader
          title="Langganan"
          description="Kelola paket aktif dan pilihan langganan"
          actions={
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" asChild className="gap-1.5 text-xs">
                <Link to="/langganan/riwayat">
                  <Receipt className="h-3.5 w-3.5" />
                  Riwayat Tagihan
                </Link>
              </Button>
              {!isPioneer && (
                <Button variant="outline" size="sm" onClick={() => setModalRedeem(true)} className="gap-1.5 text-xs">
                  <Tag className="h-3.5 w-3.5" />
                  Tukar Kredit
                </Button>
              )}
            </div>
          }
        />

        {billingNotice && <Alert>{billingNotice}</Alert>}
        {upgradeContextNote && !isPioneer && (
          <Alert className="border-foreground/20 bg-secondary/40 text-xs text-foreground">
            {upgradeContextNote}
          </Alert>
        )}

        {featuredPromo && !isPioneer && (
          <Card className="border-emerald-500/30 bg-emerald-500/[0.06]">
            <CardContent className="flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-500/15 text-[10.5px] text-emerald-700 dark:text-emerald-400"
                  >
                    {featuredPromo.badge || 'Promo Aktif'}
                  </Badge>
                  <span className="font-mono text-xs font-semibold text-foreground">
                    {featuredPromo.code}
                  </span>
                  {featuredPromo.max_redemptions > 0 && (
                    <span className="text-[11.5px] text-muted-foreground tabular-nums">
                      Sisa {featuredPromo.remaining_quota} dari {featuredPromo.max_redemptions} kuota
                    </span>
                  )}
                </div>
                <p className="text-[12.5px] text-muted-foreground">
                  {featuredPromo.description ||
                    'Pilih paket bertanda promo untuk langsung menerapkan kode voucher saat checkout.'}
                  {featuredPromo.require_discord_link
                    ? ` Berlaku bagi akun dengan Discord tertaut${featuredPromo.min_discord_age_days > 0 ? `, usia akun minimal ${featuredPromo.min_discord_age_days} hari` : ''}${featuredPromo.require_discord_member ? ', dan sudah bergabung di server komunitas' : ''}.`
                    : ''}
                </p>
              </div>
              <Button size="sm" variant="outline" asChild className="shrink-0 text-xs">
                <Link to="/pengaturan?tab=profil">Cek Tautan Discord</Link>
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Status Khusus Pioneer */}
        {isPioneer && (
          <Card className="border-border bg-card">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-4">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-foreground">
                  <Crown className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold tracking-tight text-foreground">
                      Paket Pioneer ({tierMaxAccounts('pioneer')} akun)
                    </h3>
                    <Badge
                      variant="outline"
                      className="border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                    >
                      Aktif
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">Akses permanen</p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Status Tier Undangan / Manual (tanpa record langganan berbayar) */}
        {!isPioneer && !isFreeTier && !subscription.data && (() => {
          const activeAccounts = tierMaxAccounts(currentTier)
          const endDate = user?.tier_expires_at ? formatDateWIB(user.tier_expires_at) : null
          return (
            <Card className="border-border bg-card">
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold tracking-tight text-foreground">
                      Paket {tierLabel(currentTier)}
                      {activeAccounts > 0 ? ` (${activeAccounts} akun)` : ''}
                    </h3>
                    <Badge
                      variant="outline"
                      className="border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                    >
                      Aktif
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {endDate
                      ? `Aktif hingga ${endDate}. Setelah berakhir, perpanjang dari pilihan paket di bawah.`
                      : 'Akses aktif tanpa batas waktu.'}
                  </p>
                </div>
                {endDate && (
                  <Button size="sm" asChild className="shrink-0 gap-1.5 text-xs font-semibold active:scale-[0.97]">
                    <Link to={`/langganan/bayar?paket=${encodeURIComponent(currentTier)}`}>
                      Perpanjang Paket
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                )}
              </CardContent>
            </Card>
          )
        })()}

        {/* Langganan Aktif */}
        {!isPioneer && subscription.data && (() => {
          const activeAccounts = tierMaxAccounts(subscription.data.plan_code)
          const endDate = formatDateWIB(subscription.data.period_end?.utc)
          const statusLabel =
            subscription.data.status === 'active'
              ? 'Aktif'
              : subscription.data.status === 'grace'
                ? 'Masa tenggang'
                : subscription.data.status === 'expired'
                  ? 'Berakhir'
                  : subscription.data.status
          return (
            <Card className="border-border bg-card">
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold tracking-tight text-foreground">
                      Paket {tierLabel(subscription.data.plan_code)}
                      {activeAccounts > 0 ? ` (${activeAccounts} akun)` : ''}
                    </h3>
                    <Badge
                      variant="outline"
                      className="border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                    >
                      {statusLabel}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Aktif hingga {endDate}
                  </p>
                </div>
                {subscription.data.scheduled_plan_code ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs">
                    <CalendarClock className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                    <span className="text-foreground">
                      Beralih ke <strong>{tierLabel(subscription.data.scheduled_plan_code)}</strong> pada {endDate}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2 text-[11px]"
                      disabled={cancelDowngrade.isPending}
                      onClick={() => cancelDowngrade.mutate()}
                    >
                      <X className="h-3 w-3" />
                      Batalkan
                    </Button>
                  </div>
                ) : canRenewCurrent && subscription.data.plan_code !== 'free' ? (
                  <Button size="sm" asChild className="shrink-0 gap-1.5 text-xs font-semibold active:scale-[0.97]">
                    <Link to={`/langganan/bayar?paket=${encodeURIComponent(subscription.data.plan_code)}`}>
                      {renewalDaysLeft !== null && renewalDaysLeft > 0
                        ? `Perpanjang (${renewalDaysLeft} hari lagi)`
                        : 'Perpanjang Sekarang'}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          )
        })()}

        {/* Katalog Paket 3 Kartu */}
        <div>
          {plans.isLoading ? (
            <div className="grid gap-5 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-[440px] w-full rounded-2xl" />
              ))}
            </div>
          ) : (
            <PricingCardGrid
              plans={visiblePlans}
              mode="billing"
              currentTier={currentTier}
              hasActivePaidSub={hasActivePaidSub}
              canRenewCurrent={canRenewCurrent}
              scheduledPlanCode={subscription.data?.scheduled_plan_code}
              highlightedPlan={highlightedPlan}
              initialPlusCode={initialPlusCode}
              selectedPlusCode={selectedPlusCode}
              onPlusVariantChange={setSelectedPlusCode}
              discordUrl={discordUrl}
              onSelectPlan={handleSelectPlan}
            />
          )}
        </div>

        {/* Tabel Perbandingan Paket */}
        {!plans.isLoading && visiblePlans.length > 0 && (
          <PlanComparisonTable
            allPlans={visiblePlans}
            selectedPlusCode={selectedPlusCode}
            onPlusVariantChange={setSelectedPlusCode}
            mode="billing"
            currentTier={currentTier}
            hasActivePaidSub={hasActivePaidSub}
            canRenewCurrent={canRenewCurrent}
            scheduledPlanCode={subscription.data?.scheduled_plan_code}
            discordUrl={discordUrl}
            onSelectPlan={handleSelectPlan}
          />
        )}
      </div>

      {/* Modal Konfirmasi Pindah Paket */}
      <Modal
        open={Boolean(downgradeTarget)}
        onClose={() => setDowngradeTarget(null)}
        title={downgradeTarget ? `Pindah ke ${tierLabel(downgradeTarget.code)}` : 'Pindah Paket'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setDowngradeTarget(null)}>
              Batal
            </Button>
            <Button
              size="sm"
              disabled={scheduleDowngrade.isPending || !downgradeTarget}
              onClick={() => downgradeTarget && scheduleDowngrade.mutate(downgradeTarget.code)}
            >
              {scheduleDowngrade.isPending ? 'Menyimpan...' : 'Konfirmasi'}
            </Button>
          </div>
        }
      >
        {downgradeTarget && (
          <div className="space-y-2.5 py-1 text-xs leading-relaxed text-muted-foreground">
            <p>
              Paket <strong className="text-foreground">{tierLabel(currentTier)}</strong> Anda tetap aktif hingga{' '}
              <strong className="text-foreground">
                {subscription.data?.period_end?.utc
                  ? formatDateWIB(subscription.data.period_end.utc)
                  : 'akhir periode'}
              </strong>
              . Setelah itu, langganan beralih ke{' '}
              <strong className="text-foreground">{tierLabel(downgradeTarget.code)}</strong> (
              {formatUSD(downgradeTarget.price_usd_cents)}/bulan).
            </p>
            <p>
              Sesuaikan jumlah akun trading aktif jika melebihi batas paket baru. Perubahan ini bisa dibatalkan sebelum
              tanggal tersebut.
            </p>
          </div>
        )}
      </Modal>

      {/* Modal Redeem Kode Kredit */}
      <Modal
        open={modalRedeem}
        onClose={() => {
          setModalRedeem(false)
          setRedeemNotice(null)
          setCreditCode('')
        }}
        title="Tukar Kode Kredit"
        description="Masukkan kode kredit untuk memotong tagihan berikutnya"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setModalRedeem(false)
                setRedeemNotice(null)
                setCreditCode('')
              }}
            >
              Tutup
            </Button>
            <Button
              size="sm"
              disabled={creditCode.trim() === '' || redeem.isPending}
              onClick={() => redeem.mutate()}
            >
              {redeem.isPending ? 'Menukar...' : 'Tukar Sekarang'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 py-2">
          {redeemNotice && <Alert>{redeemNotice}</Alert>}
          <div className="space-y-1.5">
            <Label htmlFor="modal-credit-code">Kode Kredit</Label>
            <Input
              id="modal-credit-code"
              value={creditCode}
              placeholder="Contoh: ILA-KREDIT-2026"
              onChange={(e) => setCreditCode(e.target.value.toUpperCase())}
              className="font-mono text-xs"
            />
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            Saldo kredit otomatis memotong total tagihan saat checkout paket.
          </p>
        </div>
      </Modal>
    </>
  )
}
