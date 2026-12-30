import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { DiscordWordmark } from '@/components/brand/SocialBrandLogos'
import { Alert, Badge, Button } from '@/components/ui'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { discordLinkApi } from '@/lib/api'
import { hasActiveLaunchPromo } from '@/lib/billing-visibility'
import { preRegisterApi } from '@/lib/system-api'
import { useAccessMode } from '@/lib/use-invite-only'

/**
 * Kartu klaim promo peluncuran Januari (fase Open) untuk user Free:
 * mengaktifkan paket Plus (1 Akun Trading · 30 Pair ILA 2.0) gratis sampai akhir
 * periode promo setelah verifikasi email & bergabung ke server Discord ILA.
 */
export function LaunchPromoClaimCard() {
  const { user, refreshUser } = useAuthContext()
  const { accessMode, status: publicStatus } = useAccessMode()
  const queryClient = useQueryClient()

  const shouldShow =
    Boolean(user) &&
    user?.tier === 'free' &&
    accessMode === 'open' &&
    hasActiveLaunchPromo(publicStatus)

  const promoQuery = useQuery({
    queryKey: ['launch-promo', 'status'],
    queryFn: () => preRegisterApi.status(false),
    enabled: shouldShow,
    staleTime: 20_000,
  })

  const [discordBusy, setDiscordBusy] = useState(false)
  const [refreshBusy, setRefreshBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [claimSuccess, setClaimSuccess] = useState<string | null>(null)

  const claimMutation = useMutation({
    mutationFn: (planCode: string) => preRegisterApi.claim(planCode),
    onSuccess: async (res) => {
      setActionError(null)
      setClaimSuccess(
        res.period_end?.wib
          ? `Paket ${res.plan_name} aktif gratis sampai ${res.period_end.wib}.`
          : `Paket ${res.plan_name} berhasil diaktifkan gratis.`,
      )
      await Promise.all([
        refreshUser(),
        queryClient.invalidateQueries({ queryKey: ['launch-promo', 'status'] }),
        queryClient.invalidateQueries({ queryKey: ['public', 'status'] }),
        queryClient.invalidateQueries({ queryKey: ['onboarding'] }),
      ])
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Gagal mengaktifkan promo gratis.'
      setActionError(msg)
    },
  })

  if (!shouldShow) return null

  const data = promoQuery.data
  if (promoQuery.isSuccess && (!data?.coupon_configured || data.claimed)) {
    return null
  }

  const activePlan = data?.plans[0] ?? null
  const discord = data?.discord
  const emailVerified = data?.email_verified ?? Boolean(user?.email_verified_at)
  const discordLinked = Boolean(discord?.linked)
  const discordMember = Boolean(discord?.is_guild_member)
  const inviteUrl = discord?.server_invite_url || publicStatus?.social_links?.discord || ''
  const endDateLabel =
    data?.activation_ends_at?.wib?.split(' · ')[0] ||
    publicStatus?.launch_promo?.activation_ends_at?.wib?.split(' · ')[0] ||
    '31 Jan'

  const handleConnectDiscord = async () => {
    setActionError(null)
    setDiscordBusy(true)
    try {
      const { url } = await discordLinkApi.connect('/dashboard')
      window.location.href = url
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Gagal memulai tautan Discord.')
      setDiscordBusy(false)
    }
  }

  const handleRefreshDiscord = async () => {
    setActionError(null)
    setRefreshBusy(true)
    try {
      const fresh = await preRegisterApi.status(true)
      queryClient.setQueryData(['launch-promo', 'status'], fresh)
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Gagal memeriksa status Discord.')
    } finally {
      setRefreshBusy(false)
    }
  }

  const canClaim = Boolean(activePlan?.eligible && emailVerified && discordLinked && discordMember)

  return (
    <section
      aria-label="Klaim Promo Peluncuran Gratis"
      className="overflow-hidden rounded-2xl border border-emerald-500/35 bg-card shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/80 bg-emerald-500/[0.06] px-4 py-3.5 sm:px-5 sm:py-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold tracking-tight text-foreground sm:text-base">
              <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              Aktifkan Paket Plus Gratis s/d {endDateLabel}
            </span>
            <Badge
              variant="outline"
              className="border-emerald-500/40 bg-emerald-500/10 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400"
            >
              $0 · Promo Peluncuran
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            1 Akun Trading aktif · 30 pair strategi ILA 2.0 · Auto Position Management · Private ILA AI (15/hari). Tanpa kartu kredit &amp; tanpa perpanjangan otomatis.
          </p>
        </div>
      </div>

      <div className="space-y-3.5 px-4 py-4 sm:px-5">
        {claimSuccess && (
          <Alert variant="success" title="Promo aktif">
            {claimSuccess}
          </Alert>
        )}
        {actionError && (
          <Alert variant="destructive" title="Belum dapat mengaktifkan">
            {actionError}
          </Alert>
        )}

        <div className="grid gap-2.5 sm:grid-cols-3">
          {/* Langkah 1: Email */}
          <div className="flex items-start gap-2.5 rounded-xl border border-border/80 bg-secondary/25 p-3">
            {emailVerified ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            )}
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-foreground">1. Verifikasi Email</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {emailVerified ? 'Email sudah terverifikasi.' : 'Cek inbox email Anda untuk verifikasi.'}
              </p>
            </div>
          </div>

          {/* Langkah 2: Discord */}
          <div className="flex items-start gap-2.5 rounded-xl border border-border/80 bg-secondary/25 p-3">
            {discordLinked && discordMember ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-semibold text-foreground">2. Hubungkan &amp; Join Discord</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {discordLinked && discordMember
                  ? `Terverifikasi (${discord?.discord_username || 'Discord'}).`
                  : discordLinked
                    ? 'Sudah tertaut, silakan gabung ke server Discord ILA lalu cek ulang.'
                    : 'Wajib menautkan akun & bergabung ke server Discord ILA.'}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {!discordLinked ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={discordBusy}
                    onClick={handleConnectDiscord}
                    className="h-7 gap-1.5 px-2.5 text-[11px]"
                  >
                    {discordBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <DiscordWordmark className="h-3 w-auto" />
                    )}
                    Hubungkan Discord
                  </Button>
                ) : !discordMember ? (
                  <>
                    {inviteUrl && (
                      <Button asChild size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-[11px]">
                        <a href={inviteUrl} target="_blank" rel="noopener noreferrer">
                          Gabung Discord
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={refreshBusy}
                      onClick={handleRefreshDiscord}
                      className="h-7 gap-1 px-2 text-[11px]"
                    >
                      <RefreshCw className={`h-3 w-3 ${refreshBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                      Cek Status
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          {/* Langkah 3: Aktivasi */}
          <div className="flex flex-col justify-between gap-2 rounded-xl border border-border/80 bg-secondary/25 p-3">
            <div className="text-xs">
              <p className="font-semibold text-foreground">3. Aktifkan Paket Plus</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Langsung aktif $0 sampai {endDateLabel}.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={!canClaim || claimMutation.isPending || !activePlan}
              onClick={() => activePlan && claimMutation.mutate(activePlan.code)}
              className="h-8 w-full gap-1.5 text-xs"
            >
              {claimMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Mengaktifkan…
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Aktifkan Gratis s/d {endDateLabel}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </>
              )}
            </Button>
          </div>
        </div>

        {activePlan?.eligibility && !activePlan.eligibility.eligible && activePlan.eligibility.blocking_reason && (
          <p className="text-[11.5px] text-amber-700 dark:text-amber-400">
            {activePlan.eligibility.blocking_reason}
          </p>
        )}
      </div>
    </section>
  )
}
