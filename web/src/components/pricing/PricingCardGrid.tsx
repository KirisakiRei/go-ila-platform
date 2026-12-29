'use client'

import { useMemo, useState, type KeyboardEvent } from 'react'
import { ArrowRight, CalendarClock, Check, X } from 'lucide-react'
import { FeatureInfoPopover } from './FeatureInfoPopover'
import { formatIDR, formatUSD } from '@/features/admin/lib/format'
import { appUrl } from '@/lib/app-links'
import { isPlusTier, tierRank } from '@/lib/tier'
import { pickLang, type PublicLang } from '@/lib/public-lang'
import { cn } from '@/lib/utils'
import { getPlanCardCopy } from '@/views/public/lib/plan-benefits'
import type { PublicPlan } from '@/types/admin'
import type { Tier } from '@/types/api'

export type PlusVariantOption = {
  code: Tier
  accounts: number
}

export const PLUS_VARIANT_OPTIONS: readonly PlusVariantOption[] = [
  { code: 'plus', accounts: 2 },
  { code: 'plus_3', accounts: 3 },
  { code: 'plus_5', accounts: 5 },
  { code: 'plus_10', accounts: 10 },
]

/** Menghitung persentase diskon dari harga coret (dibulatkan ke bilangan bulat terdekat). */
export function computeDiscountPercent(priceUSDCents: number, compareAtUSDCents?: number): number {
  if (!compareAtUSDCents || compareAtUSDCents <= priceUSDCents || compareAtUSDCents <= 0) return 0
  return Math.round(((compareAtUSDCents - priceUSDCents) / compareAtUSDCents) * 100)
}

export type PricingCardGridProps = {
  plans: PublicPlan[]
  /**
   * - `public`: halaman `/pricing` (palette terang zinc/putih, link ke registrasi)
   * - `billing`: halaman `/langganan` (mendukung aksi upgrade/renew/schedule downgrade)
   * - `preview`: pratinjau langsung di `AdminPlansPage` (interaktif tapi tidak navigasi)
   */
  mode: 'public' | 'billing' | 'preview'
  /** Tier aktif user saat ini (dipakai pada mode `billing`). */
  currentTier?: string
  /** Apakah langganan berbayar user saat ini masih aktif sampai period_end. */
  hasActivePaidSub?: boolean
  /** Apakah jendela perpanjangan (H-7 sebelum berakhir) sudah terbuka untuk paket aktif. */
  canRenewCurrent?: boolean
  /** Paket yang sedang dijadwalkan untuk periode berikutnya (bila ada). */
  scheduledPlanCode?: string
  /** Callback saat user menekan CTA paket (mode `billing` atau custom `public`). */
  onSelectPlan?: (plan: PublicPlan, action: 'checkout' | 'renew' | 'upgrade' | 'downgrade') => void
  /** Callback saat user memilih varian Plus (opsional, untuk sinkronisasi tabel perbandingan). */
  onPlusVariantChange?: (code: Tier) => void
  /** Varian Plus terpilih awal (opsional). */
  initialPlusCode?: Tier
  /** Varian Plus terkontrol dari luar (mis. sinkronisasi dengan tabel Compare plans). */
  selectedPlusCode?: Tier
  /** Sorot satu kartu paket tertentu (mis. datang dari /langganan?paket=basic|plus). */
  highlightedPlan?: 'basic' | 'plus'
  /** Mode undangan aktif di situs publik: CTA publik diarahkan ke formulir pengajuan akses. */
  inviteOnly?: boolean
  /** Permukaan latar tempat grid dirender (`dark` untuk section obsidian landing page). */
  surface?: 'light' | 'dark'
  /** Bahasa tampilan kartu (default 'id' agar halaman Billing/Admin internal tetap konsisten). */
  lang?: PublicLang
  /** Sembunyikan kartu Pro (dipakai saat BILLING_HIDE_UNTIL_DAYS_LEFT > 0 di publik). */
  hideProTier?: boolean
  /** Badge audiens tambahan di sebelah pill promo (mis. "Khusus Pre-Register"). */
  promoAudienceBadge?: string
  /** Sembunyikan harga bulan berikutnya di subtext promo gratis (tampilkan "tanpa perpanjangan otomatis"). */
  hideRenewalSubtext?: boolean
  /** Tautan invite server Discord untuk tombol CTA di popover Discord ILA AI. */
  discordUrl?: string
}

export function PricingCardGrid({
  plans,
  mode,
  currentTier = 'free',
  hasActivePaidSub = false,
  canRenewCurrent = true,
  scheduledPlanCode,
  onSelectPlan,
  onPlusVariantChange,
  initialPlusCode,
  selectedPlusCode: controlledPlusCode,
  highlightedPlan,
  inviteOnly = false,
  surface = 'light',
  lang = 'id',
  hideProTier = false,
  promoAudienceBadge,
  hideRenewalSubtext = false,
  discordUrl,
}: PricingCardGridProps) {
  const planByCode = useMemo(() => {
    const map = new Map<string, PublicPlan>()
    for (const p of plans) {
      map.set(p.code, p)
    }
    return map
  }, [plans])

  const availablePlusOptions = useMemo(() => {
    const found = PLUS_VARIANT_OPTIONS.filter((opt) => planByCode.has(opt.code))
    return found.length > 0 ? found : PLUS_VARIANT_OPTIONS.slice(0, 1)
  }, [planByCode])

  const defaultPlusCode: Tier = useMemo(() => {
    if (initialPlusCode && planByCode.has(initialPlusCode)) return initialPlusCode
    if (mode === 'billing' && isPlusTier(currentTier) && planByCode.has(currentTier)) {
      return currentTier as Tier
    }
    return availablePlusOptions[0]?.code ?? 'plus'
  }, [initialPlusCode, mode, currentTier, planByCode, availablePlusOptions])

  const [uncontrolledPlusCode, setUncontrolledPlusCode] = useState<Tier>(defaultPlusCode)
  const activeSelectedPlusCode = controlledPlusCode ?? uncontrolledPlusCode

  const effectivePlusCode = planByCode.has(activeSelectedPlusCode)
    ? activeSelectedPlusCode
    : (availablePlusOptions[0]?.code ?? 'plus')

  const freePlan = planByCode.get('free')
  const basicPlan = planByCode.get('basic')
  const activePlusPlan = planByCode.get(effectivePlusCode) ?? planByCode.get('plus')

  const cards = useMemo(() => {
    const list: { key: 'free' | 'basic' | 'plus'; plan: PublicPlan; highlight: boolean }[] = []
    if (freePlan) list.push({ key: 'free', plan: freePlan, highlight: false })
    if (basicPlan) list.push({ key: 'basic', plan: basicPlan, highlight: hideProTier })
    if (!hideProTier && activePlusPlan) {
      list.push({ key: 'plus', plan: activePlusPlan, highlight: true })
    }
    return list
  }, [freePlan, basicPlan, activePlusPlan, hideProTier])

  const handleSelectPlusVariant = (code: Tier) => {
    setUncontrolledPlusCode(code)
    onPlusVariantChange?.(code)
  }

  const handlePlusTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const nextIdx = (index + delta + availablePlusOptions.length) % availablePlusOptions.length
    const nextOpt = availablePlusOptions[nextIdx]
    if (nextOpt) handleSelectPlusVariant(nextOpt.code)
  }

  const isPublicTone = mode === 'public'
  const isDarkSurface = isPublicTone && surface === 'dark'
  const isPioneer = mode === 'billing' && currentTier === 'pioneer'
  const curRank = tierRank(currentTier)

  return (
    <div
      className={cn(
        'grid grid-cols-1 items-stretch gap-5 lg:gap-6',
        cards.length === 2 ? 'mx-auto max-w-4xl md:grid-cols-2' : 'lg:grid-cols-3',
      )}
    >
      {cards.map(({ key, plan, highlight }) => {
        const copy = getPlanCardCopy(plan, lang, { discordUrl })
        // Promo voucher hanya ditampilkan pada mode publik atau user billing dengan paket Free.
        const activePromo = mode === 'billing' && currentTier !== 'free' ? undefined : plan.active_promo
        const hasPromoPrice =
          Boolean(activePromo) && (activePromo?.promo_price_usd_cents ?? plan.price_usd_cents) < plan.price_usd_cents
        const effectivePriceCents = hasPromoPrice
          ? (activePromo?.promo_price_usd_cents ?? plan.price_usd_cents)
          : plan.price_usd_cents
        const discountPct =
          plan.discount_percent && plan.discount_percent > 0
            ? plan.discount_percent
            : computeDiscountPercent(plan.price_usd_cents, plan.compare_at_usd_cents)
        const showCompareAt =
          hasPromoPrice ||
          (Boolean(plan.compare_at_usd_cents) &&
            (plan.compare_at_usd_cents ?? 0) > plan.price_usd_cents &&
            discountPct > 0)

        const targetRank = tierRank(plan.code)
        const isCurrentExact = mode === 'billing' && currentTier === plan.code
        const isScheduled = mode === 'billing' && Boolean(scheduledPlanCode) && scheduledPlanCode === plan.code

        let ctaLabel = copy.ctaDefault
        let ctaDisabled = false
        let ctaAction: 'checkout' | 'renew' | 'upgrade' | 'downgrade' = 'checkout'

        if (mode === 'billing') {
          if (isPioneer) {
            ctaLabel = 'Tercakup di Pioneer'
            ctaDisabled = true
          } else if (plan.code === 'free') {
            ctaLabel = isCurrentExact ? 'Paket Anda saat ini' : 'Paket dasar'
            ctaDisabled = true
          } else if (isCurrentExact) {
            if (hasActivePaidSub && !canRenewCurrent) {
              ctaLabel = 'Paket aktif saat ini'
              ctaDisabled = true
            } else {
              ctaLabel = hasActivePaidSub
                ? 'Perpanjang paket'
                : `Aktifkan ${key === 'plus' ? 'Pro' : 'Plus'}`
              ctaAction = hasActivePaidSub ? 'renew' : 'checkout'
            }
          } else if (isScheduled) {
            ctaLabel = 'Beralih di akhir periode'
            ctaDisabled = true
          } else if (hasActivePaidSub && targetRank < curRank) {
            ctaLabel = key === 'plus' ? 'Pindah ke Pro' : 'Pindah ke Plus'
            ctaAction = 'downgrade'
          } else if (hasActivePaidSub && targetRank > curRank) {
            ctaLabel = key === 'plus' ? 'Upgrade ke Pro' : 'Upgrade ke Plus'
            ctaAction = 'upgrade'
          } else {
            ctaLabel =
              hasPromoPrice && effectivePriceCents === 0
                ? pickLang(lang, 'Claim 1st Month Free', 'Klaim Gratis Bulan Pertama')
                : key === 'plus'
                  ? pickLang(lang, 'Choose Pro', 'Pilih Pro')
                  : pickLang(lang, 'Choose Plus', 'Pilih Plus')
            ctaAction = 'checkout'
          }
        } else if (hasPromoPrice && effectivePriceCents === 0) {
          ctaLabel = pickLang(lang, 'Claim 1st Month Free', 'Klaim Gratis Bulan Pertama')
        }

        const isDarkCard = isDarkSurface || (isPublicTone && highlight)
        const isRequestedHighlight = Boolean(highlightedPlan && key === highlightedPlan)
        const articleClass = isDarkSurface
          ? highlight
            ? 'relative flex flex-col rounded-2xl border border-emerald-400/35 bg-gradient-to-b from-[#121918] via-[#0d1111] to-[#0a0b0e] p-6 text-white transition-[border-color] duration-150 motion-reduce:transition-none sm:p-7'
            : 'relative flex flex-col rounded-2xl border border-white/[0.1] bg-[#0c0c0f] p-6 text-white transition-[border-color] duration-150 hover:border-white/[0.18] motion-reduce:transition-none sm:p-7'
          : isPublicTone
            ? highlight
              ? 'relative flex flex-col rounded-2xl border border-[#09090b] bg-[#09090b] p-6 text-white sm:p-7'
              : 'relative flex flex-col rounded-2xl border border-zinc-200/90 bg-white p-6 text-[#09090b] transition-[border-color] duration-150 hover:border-zinc-300 motion-reduce:transition-none sm:p-7'
            : highlight || isRequestedHighlight
              ? 'relative flex flex-col rounded-2xl border-2 border-foreground bg-card p-6 text-foreground sm:p-7'
              : 'relative flex flex-col rounded-2xl border border-border bg-card p-6 text-foreground sm:p-7'

        const mutedTextClass = isDarkCard
          ? 'text-zinc-400'
          : isPublicTone
            ? 'text-[#52525b]'
            : 'text-muted-foreground'

        const dividerClass = isDarkCard
          ? highlight
            ? 'border-emerald-400/15'
            : 'border-white/[0.09]'
          : isPublicTone
            ? 'border-zinc-200/90'
            : 'border-border'

        const ctaClass = cn(
          'group inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-[13.5px] font-semibold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:transform-none',
          ctaDisabled
            ? isDarkCard
              ? 'cursor-not-allowed bg-white/[0.08] text-zinc-400 active:scale-100'
              : 'cursor-not-allowed border border-border bg-secondary/60 text-muted-foreground active:scale-100'
            : isDarkSurface
              ? highlight
                ? 'bg-white text-[#09090b] hover:bg-zinc-200'
                : 'border border-white/[0.14] bg-white/[0.06] text-white hover:border-white/[0.24] hover:bg-white/[0.11]'
              : isPublicTone && highlight
                ? 'bg-white text-[#09090b] hover:bg-zinc-200'
                : highlight
                  ? 'bg-foreground text-background hover:opacity-90'
                  : isPublicTone
                    ? 'border border-zinc-300 bg-white text-[#09090b] hover:border-zinc-400 hover:bg-zinc-50'
                    : 'border border-border bg-background text-foreground hover:bg-secondary',
        )

        const promoPillClass = isDarkCard
          ? 'inline-flex items-center rounded-md border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-300'
          : 'inline-flex items-center rounded-md border border-emerald-500/25 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400'

        const tierTitle = key === 'plus' ? 'Pro' : copy.headline

        return (
          <article key={key} className={articleClass} data-plan-card={plan.code}>
            {/* Baris Header: Nama Tier sebagai heading utama + Segmented Selector untuk Plus */}
            <div className="flex min-h-[38px] items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <h2
                  className={cn(
                    'text-[26px] font-semibold leading-none tracking-[-0.025em]',
                    isDarkCard ? 'text-white' : 'text-foreground',
                  )}
                >
                  {tierTitle}
                </h2>
                {isCurrentExact && (
                  <span
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold',
                      isDarkCard
                        ? 'bg-white/15 text-white'
                        : 'bg-secondary text-foreground',
                    )}
                  >
                    Aktif
                  </span>
                )}
              </div>

              {key === 'plus' && availablePlusOptions.length > 1 ? (
                <div className="flex items-center gap-1.5">
                  <span className={cn('text-[11px] font-medium', mutedTextClass)}>
                    {pickLang(lang, 'Accounts', 'Akun')}
                  </span>
                  <div
                    role="tablist"
                    aria-label={pickLang(lang, 'Select Pro account limit', 'Pilih jumlah Akun Trading paket Pro')}
                    className={cn(
                      'inline-flex items-center rounded-lg p-0.5',
                      isDarkCard
                        ? 'border border-white/15 bg-white/[0.08]'
                        : 'border border-border bg-secondary/70',
                    )}
                  >
                    {availablePlusOptions.map((opt, idx) => {
                      const active = opt.code === effectivePlusCode
                      return (
                        <button
                          key={opt.code}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          aria-label={
                            lang === 'en' ? `Pro ${opt.accounts} accounts` : `Pro ${opt.accounts} akun`
                          }
                          onClick={() => handleSelectPlusVariant(opt.code)}
                          onKeyDown={(e) => handlePlusTabKeyDown(e, idx)}
                          className={cn(
                            'min-h-[30px] min-w-[30px] rounded-md px-2 text-[12px] font-semibold tabular-nums transition-[background-color,color,transform] duration-150 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none sm:min-h-[28px]',
                            active
                              ? isDarkCard
                                ? 'bg-white text-[#09090b]'
                                : 'bg-foreground text-background'
                              : isDarkCard
                                ? 'text-zinc-300 hover:text-white'
                                : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {opt.accounts}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Subjudul ringkas (tinggi konsisten agar blok harga sejajar di desktop) */}
            <p className={cn('mt-2.5 min-h-[42px] text-[13.5px] leading-relaxed', mutedTextClass)}>
              {copy.subtitle}
            </p>

            {/* Blok Harga: harga coret + badge hemat + angka utama menonjol */}
            <div className={cn('mt-5 border-b pb-5', dividerClass)}>
              <div className="flex min-h-[24px] flex-wrap items-center gap-2">
                {hasPromoPrice && activePromo ? (
                  <>
                    <span
                      className={cn(
                        'text-[15px] font-medium line-through decoration-2 tabular-nums',
                        mutedTextClass,
                      )}
                    >
                      {formatUSD(plan.price_usd_cents)}
                    </span>
                    <span className={promoPillClass}>
                      {activePromo.badge ||
                        (effectivePriceCents === 0
                          ? pickLang(lang, '1st Month Free', 'Gratis Bulan ke-1')
                          : pickLang(lang, 'Active Promo', 'Promo Aktif'))}
                    </span>
                    {promoAudienceBadge ? (
                      <span
                        className={cn(
                          'inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold',
                          isDarkCard
                            ? 'border border-white/15 bg-white/[0.08] text-zinc-200'
                            : 'border border-zinc-300 bg-zinc-100 text-zinc-800 dark:border-border dark:bg-secondary dark:text-foreground',
                        )}
                      >
                        {promoAudienceBadge}
                      </span>
                    ) : null}
                  </>
                ) : showCompareAt && plan.compare_at_usd_cents ? (
                  <>
                    <span
                      className={cn(
                        'text-[15px] font-medium line-through decoration-2 tabular-nums',
                        mutedTextClass,
                      )}
                    >
                      {formatUSD(plan.compare_at_usd_cents)}
                    </span>
                    <span className={promoPillClass}>
                      {pickLang(lang, `Save ${discountPct}%`, `Hemat ${discountPct}%`)}
                    </span>
                  </>
                ) : (
                  <span className="sr-only">{pickLang(lang, 'Standard price', 'Harga standar')}</span>
                )}
              </div>

              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-[44px] font-bold leading-none tracking-[-0.03em] tabular-nums sm:text-[48px]">
                  {effectivePriceCents === 0 ? '$0' : formatUSD(effectivePriceCents)}
                </span>
                <span className={cn('text-[13.5px] font-medium', mutedTextClass)}>
                  {plan.price_usd_cents === 0
                    ? pickLang(lang, '/ forever', '/ selamanya')
                    : hasPromoPrice
                      ? pickLang(lang, '/ first month', '/ bulan pertama')
                      : pickLang(lang, '/ month', '/ bulan')}
                </span>
              </div>

              <p className={cn('mt-2 min-h-[18px] text-[12px] tabular-nums', mutedTextClass)}>
                {plan.price_usd_cents === 0
                  ? pickLang(lang, 'No credit card required', 'Tanpa kartu kredit')
                  : hasPromoPrice && activePromo
                    ? hideRenewalSubtext && effectivePriceCents === 0
                      ? pickLang(
                          lang,
                          'First month free · no auto-renewal',
                          'Gratis bulan pertama · tanpa perpanjangan otomatis',
                        )
                      : lang === 'en'
                        ? `Then ${formatUSD(plan.price_usd_cents)}/mo${
                            activePromo.max_redemptions > 0
                              ? ` · ${activePromo.remaining_quota} slots left`
                              : ''
                          }`
                        : `Bulan berikutnya ${formatUSD(plan.price_usd_cents)}/bln${
                            activePromo.max_redemptions > 0
                              ? ` · Sisa ${activePromo.remaining_quota} slot`
                              : ''
                          }`
                    : plan.estimated_idr
                      ? pickLang(
                          lang,
                          `≈ ${formatIDR(plan.estimated_idr)} / month`,
                          `≈ ${formatIDR(plan.estimated_idr)} / bulan`,
                        )
                      : pickLang(lang, 'Billed monthly', 'Ditagih bulanan')}
              </p>
            </div>

            {/* CTA Full-Width + Micro-copy */}
            <div className="mt-5">
              {mode === 'public' ? (
                <a
                  href={
                    inviteOnly
                      ? '/#ajukan-akses'
                      : plan.price_usd_cents === 0
                        ? appUrl('/register')
                        : hasPromoPrice && activePromo
                          ? appUrl(`/register?paket=${encodeURIComponent(plan.code)}&voucher=${encodeURIComponent(activePromo.code)}`)
                          : appUrl(`/register?paket=${encodeURIComponent(plan.code)}`)
                  }
                  className={ctaClass}
                >
                  <span>
                    {inviteOnly ? pickLang(lang, 'Request Access', 'Ajukan Akses') : ctaLabel}
                  </span>
                  <ArrowRight
                    className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:transform-none"
                    aria-hidden="true"
                  />
                </a>
              ) : mode === 'preview' ? (
                <button
                  type="button"
                  disabled
                  className={cn(ctaClass, 'cursor-default opacity-90 active:scale-100')}
                >
                  <span>{ctaLabel}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={ctaDisabled}
                  onClick={() => onSelectPlan?.(plan, ctaAction)}
                  className={ctaClass}
                >
                  {ctaAction === 'downgrade' && !ctaDisabled ? (
                    <CalendarClock className="h-4 w-4" aria-hidden="true" />
                  ) : null}
                  <span>{ctaLabel}</span>
                  {!ctaDisabled && ctaAction !== 'downgrade' ? (
                    <ArrowRight
                      className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:transform-none"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              )}

              <p className={cn('mt-2 min-h-[16px] text-center text-[11px]', mutedTextClass)}>
                {mode === 'billing' && ctaAction === 'upgrade'
                  ? 'Sisa periode paket lama otomatis menjadi potongan sisa paket'
                  : mode === 'billing' && ctaAction === 'downgrade'
                    ? 'Berlaku setelah periode aktif berakhir'
                    : hasPromoPrice && activePromo?.require_discord_link
                      ? pickLang(
                          lang,
                          'Promo terms: verified email & linked Discord account',
                          'Syarat promo: email terverifikasi dan akun Discord tertaut',
                        )
                      : (copy.microCopy ?? '')}
              </p>
            </div>

            {/* Daftar Benefit Simetris per Grup + Popover Penjelasan Fitur */}
            <div className="mt-6 flex-1 space-y-5">
              {copy.groups.map((group, groupIdx) => (
                <div
                  key={group.id}
                  className={cn(groupIdx > 0 && 'border-t pt-4', groupIdx > 0 && dividerClass)}
                >
                  <p
                    className={cn(
                      'mb-2.5 text-[11.5px] font-semibold tracking-[0.02em]',
                      isDarkCard ? 'text-zinc-300' : isPublicTone ? 'text-[#3f3f46]' : 'text-foreground/80',
                    )}
                  >
                    {group.title}
                  </p>
                  <ul className="space-y-2.5">
                    {group.items.map((benefit) => {
                      const helpBase = mode === 'billing' ? '/panduan' : '/bantuan'
                      const isExternal = Boolean(benefit.tooltip.externalUrl)
                      const learnMoreHref = isExternal
                        ? benefit.tooltip.externalUrl
                        : mode === 'preview' || benefit.tooltip.helpSubpath === undefined
                          ? undefined
                          : `${helpBase}${benefit.tooltip.helpSubpath}`
                      const learnMoreLabel = isExternal
                        ? (benefit.tooltip.externalLabel ?? pickLang(lang, 'Join Discord →', 'Gabung Discord →'))
                        : pickLang(lang, 'Learn more', 'Pelajari lebih lanjut')

                      return (
                        <li
                          key={benefit.id}
                          className="flex items-start gap-2.5 text-[13px] leading-snug"
                        >
                          {benefit.included ? (
                            <Check
                              className={cn(
                                'mt-0.5 h-4 w-4 shrink-0 stroke-[2.4]',
                                highlight
                                  ? isDarkCard
                                    ? 'text-emerald-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                  : isDarkCard
                                    ? 'text-emerald-400/90'
                                    : isPublicTone
                                      ? 'text-[#09090b]'
                                      : 'text-foreground',
                              )}
                              aria-hidden="true"
                            />
                          ) : (
                            <X
                              className={cn(
                                'mt-0.5 h-4 w-4 shrink-0 stroke-[2]',
                                isDarkCard ? 'text-zinc-600' : 'text-muted-foreground/40',
                              )}
                              aria-hidden="true"
                            />
                          )}
                          <span className="sr-only">
                            {benefit.included
                              ? pickLang(lang, 'Included: ', 'Termasuk: ')
                              : pickLang(lang, 'Not included: ', 'Tidak termasuk: ')}
                          </span>
                          <span className="flex flex-wrap items-center gap-1.5">
                            <FeatureInfoPopover
                              label={benefit.label}
                              title={benefit.tooltip.title}
                              description={benefit.tooltip.description}
                              learnMoreHref={learnMoreHref}
                              learnMoreLabel={learnMoreLabel}
                              learnMoreExternal={isExternal}
                              learnMoreVariant={isExternal ? 'button' : 'link'}
                              included={benefit.included}
                              isDark={isDarkCard}
                            />
                            {benefit.badge ? (
                              <span
                                className={cn(
                                  'inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-tight',
                                  isDarkCard
                                    ? 'border border-white/12 bg-white/[0.06] text-zinc-400'
                                    : 'border border-zinc-200 bg-zinc-100 text-zinc-600 dark:border-border dark:bg-secondary dark:text-muted-foreground',
                                )}
                              >
                                {benefit.badge}
                              </span>
                            ) : null}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </article>
        )
      })}
    </div>
  )
}
