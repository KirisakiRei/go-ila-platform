import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  LogOut,
  RefreshCw,
} from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { DiscordWordmark } from '@/components/brand/SocialBrandLogos'
import { Alert, Badge, Button, Skeleton } from '@/components/ui'
import { QuotaProgressBar } from '@/components/ui/quota-progress'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { discordLinkApi } from '@/lib/api'
import { preRegisterApi } from '@/lib/system-api'
import { publicSiteUrl } from '@/lib/platform'
import { tierLabel } from '@/lib/tier'
import { useAccessMode } from '@/lib/use-invite-only'
import { cn } from '@/lib/utils'

type CountdownParts = {
  days: number
  hours: number
  minutes: number
  seconds: number
  reached: boolean
}

function computeCountdown(targetIso?: string, nowMs = Date.now()): CountdownParts | null {
  if (!targetIso) return null
  const targetMs = Date.parse(targetIso)
  if (!Number.isFinite(targetMs)) return null
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000))
  if (diffSec <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, reached: true }
  }
  return {
    days: Math.floor(diffSec / 86400),
    hours: Math.floor((diffSec % 86400) / 3600),
    minutes: Math.floor((diffSec % 3600) / 60),
    seconds: diffSec % 60,
    reached: false,
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatUSD(cents: number): string {
  const dollars = cents / 100
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`
}

function formatLaunchWIBWithYear(
  launchAt?: { wib: string; ny: string; utc: string } | null,
): string | null {
  if (!launchAt) return null
  if (launchAt.utc) {
    const d = new Date(launchAt.utc)
    if (!Number.isNaN(d.getTime())) {
      const dateStr = new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      }).format(d)
      const timeStr = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Jakarta',
      }).format(d)
      return `${dateStr} · ${timeStr} WIB`
    }
  }
  return launchAt.wib || null
}

export default function PreLaunchLobbyPage() {
  const { user, signOut, refreshUser } = useAuthContext()
  const { status: publicStatus } = useAccessMode()
  const queryClient = useQueryClient()
  const hideRenewalPrice = (publicStatus?.billing_hide_until_days_left ?? 0) > 0

  const statusQuery = useQuery({
    queryKey: ['pre-register', 'status'],
    queryFn: () => preRegisterApi.status(false),
    staleTime: 20_000,
  })

  const data = statusQuery.data
  const targetIso = data?.launch_at?.utc
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!targetIso) return
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNowMs(current)
      const next = computeCountdown(targetIso, current)
      if (next?.reached) {
        window.clearInterval(timer)
        void queryClient.invalidateQueries({ queryKey: ['public', 'status'] })
        void queryClient.invalidateQueries({ queryKey: ['pre-register', 'status'] })
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [targetIso, queryClient])

  const countdown = useMemo(() => computeCountdown(targetIso, nowMs), [targetIso, nowMs])

  const plans = useMemo(() => data?.plans ?? [], [data?.plans])
  const hasMultiplePlans = plans.length > 1
  const [selectedPlanCode, setSelectedPlanCode] = useState<string>('')
  const effectivePlanCode = selectedPlanCode || plans[0]?.code || ''

  const activePlan = useMemo(
    () => plans.find((p) => p.code === effectivePlanCode) ?? plans[0] ?? null,
    [plans, effectivePlanCode],
  )

  const [discordBusy, setDiscordBusy] = useState(false)
  const [discordRefreshBusy, setDiscordRefreshBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const handleConnectDiscord = async () => {
    setActionError(null)
    setDiscordBusy(true)
    try {
      const res = await discordLinkApi.connect('/lobby')
      window.location.assign(res.url)
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal memulai penautan Discord. Coba lagi.',
      )
      setDiscordBusy(false)
    }
  }

  const handleRefreshDiscord = async () => {
    setActionError(null)
    setDiscordRefreshBusy(true)
    try {
      const fresh = await preRegisterApi.status(true)
      queryClient.setQueryData(['pre-register', 'status'], fresh)
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal memeriksa ulang status Discord.',
      )
    } finally {
      setDiscordRefreshBusy(false)
    }
  }

  const claimMutation = useMutation({
    mutationFn: (planCode: string) => preRegisterApi.claim(planCode),
    onMutate: () => setActionError(null),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['pre-register', 'status'] })
      await queryClient.invalidateQueries({ queryKey: ['public', 'status'] })
      await refreshUser()
    },
    onError: (err) => {
      setActionError(
        err instanceof Error ? err.message : 'Gagal mengklaim slot Pre-Register.',
      )
    },
  })

  const emailDone = Boolean(data?.email_verified)
  const discordLinked = Boolean(data?.discord?.linked)
  const discordMember = Boolean(data?.discord?.is_guild_member)
  const discordStepDone = discordLinked && discordMember
  const isClaimed = Boolean(data?.claimed)
  const isOpen =
    data?.access_mode === 'open' ||
    (data?.access_mode === 'pre_register' && Boolean(countdown?.reached))
  const launchLabel = formatLaunchWIBWithYear(data?.launch_at)
  const quotaExhausted = Boolean(data && data.max_redemptions > 0 && data.remaining_quota <= 0)

  const singlePlanTitle =
    plans.length === 1 && plans[0]
      ? `Pre-Register · Plus (${plans[0].max_accounts} Akun) Gratis 1 Bulan`
      : 'Pre-Register · Gratis 1 Bulan Paket Plus'

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Header minimal fokus Pre-Register (tanpa bocor ke menu dashboard) */}
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Logo theme="light" className="h-6 w-auto dark:hidden" />
            <Logo theme="dark" className="hidden h-6 w-auto dark:block" />
            <span className="truncate text-sm font-semibold tracking-tight">Pre-Register</span>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => signOut()}
            className="h-8 gap-1.5 px-2.5 text-xs active:scale-[0.97]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Keluar</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        {statusQuery.isLoading ? (
          <div className="space-y-6">
            <Skeleton className="h-9 w-2/3" />
            <Skeleton className="h-24 w-full rounded-2xl" />
            <Skeleton className="h-56 w-full rounded-2xl" />
          </div>
        ) : statusQuery.isError ? (
          <Alert variant="destructive">
            Gagal memuat halaman Pre-Register. Muat ulang halaman untuk mencoba lagi.
          </Alert>
        ) : (
          <div className="space-y-7">
            {/* Banner saat tanggal peluncuran sudah tiba */}
            {isOpen && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.08] p-5">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-foreground">Akses penuh sudah dibuka</p>
                  <p className="text-xs text-muted-foreground">
                    Dashboard, radar sinyal, dan koneksi akun trading kini sudah aktif.
                  </p>
                </div>
                <Button size="sm" asChild className="gap-1.5 active:scale-[0.97]">
                  <Link to="/dashboard">
                    Masuk ke Dashboard
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            )}

            {/* Hero ringkas + Countdown */}
            <section className="space-y-5">
              <div className="max-w-xl space-y-1.5">
                <h1 className="text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
                  {isClaimed
                    ? 'Slot Pre-Register Anda sudah terkunci.'
                    : quotaExhausted
                      ? 'Kuota Pre-Register telah penuh.'
                      : singlePlanTitle}
                </h1>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {isClaimed
                    ? `Notifikasi pembukaan akses akan kami kirim ke ${user?.email ?? 'email Anda'}.`
                    : quotaExhausted
                      ? 'Slot gratis 1 bulan sudah habis. Akun Anda tetap siap masuk dashboard saat peluncuran.'
                      : 'Selesaikan verifikasi Discord untuk mengunci akses gratis bulan pertama mulai 1 Januari.'}
                </p>
              </div>

              {!isClaimed && data && data.max_redemptions > 0 && (
                <QuotaProgressBar
                  remaining={data.remaining_quota}
                  max={data.max_redemptions}
                />
              )}

              {countdown && !countdown.reached && (
                <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">Akses dibuka pada</p>
                    {launchLabel && (
                      <p className="flex items-center gap-1.5 text-sm font-semibold tabular-nums text-foreground">
                        <Calendar className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        {launchLabel}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-2 sm:gap-2.5">
                    {[
                      { value: String(countdown.days), label: 'Hari' },
                      { value: pad2(countdown.hours), label: 'Jam' },
                      { value: pad2(countdown.minutes), label: 'Menit' },
                      { value: pad2(countdown.seconds), label: 'Detik' },
                    ].map((unit) => (
                      <div
                        key={unit.label}
                        className="min-w-[58px] rounded-xl border border-border/80 bg-secondary/40 px-2.5 py-2 text-center"
                      >
                        <p className="font-mono text-xl font-semibold leading-none tabular-nums text-foreground">
                          {unit.value}
                        </p>
                        <p className="mt-1 text-[10.5px] text-muted-foreground">{unit.label}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {actionError && (
              <Alert variant="destructive" className="text-xs">
                {actionError}
              </Alert>
            )}

            {/* Status Terkunci setelah klaim */}
            {isClaimed ? (
              <section
                className="rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.06] p-6 transition-all duration-200 motion-reduce:transition-none"
                style={{ transitionTimingFunction: 'var(--ease-out)' }}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3.5">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="space-y-1">
                      <h2 className="text-base font-semibold tracking-tight text-foreground">
                        {data?.claimed_plan_code === 'plus'
                          ? 'Paket Plus (2 Akun)'
                          : data?.claimed_plan_name ||
                            (data?.claimed_plan_code
                              ? `Paket ${tierLabel(data.claimed_plan_code)}`
                              : 'Paket Plus')}{' '}
                        · Gratis 1 Bulan
                      </h2>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {data?.claimed_period_start?.wib && data?.claimed_period_end?.wib
                          ? `Aktif otomatis ${data.claimed_period_start.wib} – ${data.claimed_period_end.wib}. Tanpa perpanjangan otomatis.`
                          : 'Aktif otomatis mulai 1 Januari selama 1 bulan penuh ($0). Tanpa perpanjangan otomatis.'}
                      </p>
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className="shrink-0 self-start border-emerald-500/40 bg-emerald-500/15 text-xs font-semibold text-emerald-700 dark:text-emerald-400"
                  >
                    Terkunci · $0
                  </Badge>
                </div>
              </section>
            ) : (
              <div className="space-y-5">
                {/* Checklist verifikasi 2 langkah */}
                <section className="divide-y divide-border/80 rounded-2xl border border-border bg-card">
                  {/* Langkah 1: Akun & Email */}
                  <div className="flex flex-col justify-between gap-3 p-5 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-3.5">
                      <StepBadge index={1} done={emailDone} />
                      <div className="space-y-0.5">
                        <h2 className="text-sm font-semibold text-foreground">
                          Akun &amp; email terverifikasi
                        </h2>
                        <p className="text-xs text-muted-foreground">
                          {user?.email ?? 'Akun Anda'} {emailDone ? 'sudah terverifikasi.' : 'belum terverifikasi.'}
                        </p>
                      </div>
                    </div>
                    {emailDone && (
                      <Badge
                        variant="outline"
                        className="shrink-0 self-start border-emerald-500/35 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-400 sm:self-center"
                      >
                        Selesai
                      </Badge>
                    )}
                  </div>

                  {/* Langkah 2: Discord */}
                  <div className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
                    <div className="flex items-start gap-3.5">
                      <StepBadge index={2} done={discordStepDone} />
                      <div className="space-y-0.5">
                        <h2 className="text-sm font-semibold text-foreground">
                          Hubungkan Discord &amp; gabung server
                        </h2>
                        <p className="text-xs text-muted-foreground">
                          {discordStepDone
                            ? `Terverifikasi sebagai ${data?.discord?.discord_username || 'anggota Discord'}.`
                            : discordLinked
                              ? `Tertaut ke ${data?.discord?.discord_username || 'Discord'} — silakan gabung server komunitas lalu cek status.`
                              : 'Diperlukan untuk mengaktifkan klaim slot Pre-Register.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {discordStepDone ? (
                        <Badge
                          variant="outline"
                          className="border-emerald-500/35 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-400"
                        >
                          Terverifikasi
                        </Badge>
                      ) : !discordLinked ? (
                        <Button
                          size="sm"
                          aria-label="Hubungkan Discord"
                          onClick={() => void handleConnectDiscord()}
                          disabled={discordBusy || data?.discord?.configured === false}
                          className="gap-1.5 text-xs active:scale-[0.97]"
                        >
                          {discordBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>Hubungkan</span>
                          <DiscordWordmark className="h-[12.5px] w-auto shrink-0" />
                        </Button>
                      ) : (
                        <>
                          {data?.discord?.server_invite_url && (
                            <Button size="sm" variant="outline" asChild className="gap-1.5 text-xs">
                              <a
                                href={data.discord.server_invite_url}
                                target="_blank"
                                rel="noreferrer"
                                aria-label="Gabung Server Discord"
                              >
                                <span>Gabung</span>
                                <DiscordWordmark className="h-[12.5px] w-auto shrink-0" />
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                            </Button>
                          )}
                          <Button
                            size="sm"
                            onClick={() => void handleRefreshDiscord()}
                            disabled={discordRefreshBusy}
                            className="gap-1.5 text-xs active:scale-[0.97]"
                          >
                            <RefreshCw
                              className={cn('h-3.5 w-3.5', discordRefreshBusy && 'animate-spin')}
                              aria-hidden="true"
                            />
                            Cek Status
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </section>

                {/* Kartu Penawaran Paket Plus Pre-Register */}
                {!data?.coupon_configured ? (
                  <section className="rounded-2xl border border-border bg-card p-5">
                    <p className="text-xs text-muted-foreground">
                      Slot Pre-Register belum dibuka oleh admin.
                    </p>
                  </section>
                ) : !activePlan ? (
                  <section className="rounded-2xl border border-border bg-card p-5">
                    <p className="text-xs text-muted-foreground">
                      Paket Pre-Register belum tersedia saat ini.
                    </p>
                  </section>
                ) : (
                  <section
                    aria-label="Penawaran Paket Pre-Register"
                    className="overflow-hidden rounded-2xl border border-foreground/20 bg-card shadow-sm"
                  >
                    {/* Header paket & harga coret -> $0 */}
                    <div className="border-b border-border/80 bg-secondary/25 p-5 sm:p-6">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                              Paket Plus · {activePlan.max_accounts} Akun Trading
                            </h2>
                            <Badge
                              variant="outline"
                              className="border-emerald-500/40 bg-emerald-500/10 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400"
                            >
                              Gratis Bulan ke-1
                            </Badge>
                            <Badge
                              variant="muted"
                              className="text-[11px] font-semibold"
                            >
                              Khusus Pre-Register
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            30 pair ILA 2.0 &amp; 3.0, multi Akun Trading, eksekusi otomatis, dan kuota Private ILA AI penuh.
                          </p>
                        </div>

                        {hasMultiplePlans && (
                          <div
                            role="radiogroup"
                            aria-label="Pilih kapasitas paket"
                            className="inline-flex items-center rounded-lg border border-border bg-background p-0.5"
                          >
                            {plans.map((plan) => {
                              const selected = activePlan.code === plan.code
                              return (
                                <button
                                  key={plan.code}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  onClick={() => setSelectedPlanCode(plan.code)}
                                  className={cn(
                                    'rounded-md px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    selected
                                      ? 'bg-foreground text-background'
                                      : 'text-muted-foreground hover:text-foreground',
                                  )}
                                >
                                  {plan.max_accounts} Akun
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      <div className="mt-5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                        {!hideRenewalPrice && activePlan.renewal_price_usd_cents > 0 && (
                          <span
                            aria-label={`Harga normal ${formatUSD(activePlan.renewal_price_usd_cents)}`}
                            className="text-xl font-medium text-muted-foreground/80 line-through decoration-muted-foreground/70 decoration-2 tabular-nums"
                          >
                            {formatUSD(activePlan.renewal_price_usd_cents)}
                          </span>
                        )}
                        <span className="text-4xl font-bold leading-none tracking-[-0.03em] tabular-nums text-foreground">
                          $0
                        </span>
                        <span className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                          / bulan pertama
                        </span>
                      </div>

                      <p className="mt-2 text-xs tabular-nums text-muted-foreground">
                        {hideRenewalPrice
                          ? `Aktif otomatis mulai ${launchLabel ? launchLabel.split(' · ')[0] : '01 Jan 2027'} · gratis bulan pertama, tanpa perpanjangan otomatis.`
                          : `Aktif otomatis mulai ${launchLabel ? launchLabel.split(' · ')[0] : '01 Jan 2027'} · lanjut ${formatUSD(activePlan.renewal_price_usd_cents)}/bln opsional, tanpa perpanjangan otomatis.`}
                      </p>
                    </div>

                    {/* Daftar benefit + syarat + tombol klaim di dalam card */}
                    <div className="space-y-5 p-5 sm:p-6">
                      <ul className="grid gap-2.5 sm:grid-cols-2">
                        {[
                          `${activePlan.max_accounts} Akun Trading aktif sekaligus`,
                          '30 pair di strategi ILA 2.0 & 3.0',
                          'Sinyal entry penuh di semua cycle tanpa kuota harian',
                          'Auto Position Management & eksekusi otomatis (MT5 EA, Desktop & Android)',
                          'Private ILA AI hingga 35 pertanyaan per hari',
                          'Live Education & Live Trade ILA 2.0 & 3.0',
                        ].map((benefit) => (
                          <li
                            key={benefit}
                            className="flex items-start gap-2.5 text-[13px] leading-snug text-foreground"
                          >
                            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                              <Check className="h-2.5 w-2.5 stroke-[3]" aria-hidden="true" />
                            </span>
                            <span>{benefit}</span>
                          </li>
                        ))}
                      </ul>

                      {activePlan.eligibility && !activePlan.eligibility.eligible && (
                        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs text-foreground">
                          <AlertCircle
                            className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                            aria-hidden="true"
                          />
                          <div className="space-y-0.5">
                            <p className="font-medium">
                              {activePlan.eligibility.blocking_reason ||
                                'Selesaikan verifikasi Discord di atas untuk mengklaim slot.'}
                            </p>
                            {activePlan.eligibility.checks.some((c) => !c.passed) && (
                              <p className="text-muted-foreground">
                                {activePlan.eligibility.checks
                                  .filter((c) => !c.passed)
                                  .map((c) => c.detail || c.label)
                                  .join(' · ')}
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      <Button
                        size="lg"
                        onClick={() => claimMutation.mutate(activePlan.code)}
                        disabled={
                          !activePlan.eligible ||
                          claimMutation.isPending ||
                          quotaExhausted
                        }
                        className="h-11 w-full gap-2 text-sm font-semibold active:scale-[0.985]"
                      >
                        {claimMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : null}
                        {quotaExhausted ? 'Kuota Slot Habis' : 'Klaim Gratis 1 Bulan'}
                        {!claimMutation.isPending && (
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        )}
                      </Button>
                    </div>
                  </section>
                )}
              </div>
            )}

            {/* Info Discord + panduan konektor di situs publik */}
            <section className="flex flex-col justify-between gap-3 border-t border-border/80 pt-5 sm:flex-row sm:items-center">
              <p className="text-xs text-muted-foreground">
                Kabar pembukaan akses akan diumumkan di server Discord komunitas. Sambil menunggu, Anda dapat membaca panduan koneksi MT5.
              </p>
              <Button
                size="sm"
                variant="outline"
                asChild
                className="shrink-0 gap-1.5 self-start text-xs active:scale-[0.97] sm:self-center"
              >
                <a href={publicSiteUrl('/bantuan/akun-broker')} target="_blank" rel="noopener noreferrer">
                  Baca Panduan Konektor
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </Button>
            </section>
          </div>
        )}
      </main>
    </div>
  )
}

function StepBadge({ index, done }: { index: number; done: boolean }) {
  return (
    <span
      className={cn(
        'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums transition-colors',
        done
          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
          : 'border-border bg-secondary text-foreground',
      )}
    >
      {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index}
    </span>
  )
}
