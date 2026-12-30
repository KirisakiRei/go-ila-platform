import { Fragment, type KeyboardEvent } from 'react'
import { Check, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { FeatureInfoPopover } from './FeatureInfoPopover'
import { PLUS_VARIANT_OPTIONS } from './PricingCardGrid'
import { formatUSD } from '@/features/admin/lib/format'
import { pickLang, type PublicLang } from '@/lib/public-lang'
import { isPlusTier, tierRank } from '@/lib/tier'
import { cn } from '@/lib/utils'
import { getComparisonGroups, type ComparisonCell } from '@/pages/public/lib/plan-benefits'
import type { PublicPlan } from '@/types/admin'
import type { Tier } from '@/types/api'

export type PlanComparisonTableProps = {
  /** Seluruh daftar paket publik agar selector Pro (2/3/5/10) bisa dipakai langsung di header. */
  allPlans: PublicPlan[]
  /** Varian Pro yang sedang aktif (sinkron dua arah dengan PricingCardGrid). */
  selectedPlusCode: Tier
  onPlusVariantChange: (code: Tier) => void
  /** Mode tampilan: `public` untuk halaman harga publik (terang), `billing` untuk dashboard (ikut tema). */
  mode?: 'public' | 'billing'
  /** Tier aktif user saat ini (dipakai pada mode `billing`). */
  currentTier?: string
  /** Apakah langganan berbayar user saat ini masih aktif sampai period_end. */
  hasActivePaidSub?: boolean
  /** Apakah jendela perpanjangan sudah terbuka untuk paket aktif. */
  canRenewCurrent?: boolean
  /** Paket yang sedang dijadwalkan untuk periode berikutnya (bila ada). */
  scheduledPlanCode?: string
  /** Callback saat user menekan CTA paket pada mode `billing`. */
  onSelectPlan?: (plan: PublicPlan, action: 'checkout' | 'renew' | 'upgrade' | 'downgrade') => void
  /** Mode undangan aktif: CTA diarahkan ke formulir pengajuan akses. */
  inviteOnly?: boolean
  /** Sembunyikan kolom Pro sementara (saat BILLING_HIDE_UNTIL_DAYS_LEFT > 0). */
  hideProTier?: boolean
  /** Tautan invite server Discord untuk popover Discord ILA AI. */
  discordUrl?: string
  lang?: PublicLang
  title?: string
  lead?: string
}

function renderCell(cell: ComparisonCell, lang: PublicLang, isBilling: boolean) {
  if (cell.kind === 'check') {
    return (
      <>
        <Check
          className={cn(
            'mx-auto h-4 w-4 stroke-[2.5]',
            isBilling ? 'text-emerald-600 dark:text-emerald-400' : 'text-emerald-600',
          )}
          aria-hidden="true"
        />
        <span className="sr-only">{pickLang(lang, 'Included', 'Termasuk')}</span>
      </>
    )
  }
  if (cell.kind === 'cross') {
    return (
      <>
        <X
          className={cn(
            'mx-auto h-4 w-4 stroke-[2]',
            isBilling ? 'text-muted-foreground/40' : 'text-zinc-300',
          )}
          aria-hidden="true"
        />
        <span className="sr-only">{pickLang(lang, 'Not included', 'Tidak termasuk')}</span>
      </>
    )
  }
  return (
    <span
      className={cn(
        'inline-block max-w-[92px] break-words leading-snug tabular-nums text-[12px] md:max-w-none md:text-[13px]',
        isBilling
          ? cell.emphasize
            ? 'font-semibold text-foreground'
            : 'font-medium text-muted-foreground'
          : cell.emphasize
            ? 'font-semibold text-[#09090b]'
            : 'font-medium text-[#52525b]',
      )}
    >
      {cell.text}
    </span>
  )
}

/**
 * PlanComparisonTable menampilkan perbandingan 3 kolom (Free, Basic, Plus terpilih)
 * dengan header sticky, pemisah kategori, nilai tegas / centang / silang, serta
 * popover penjelasan fitur yang sinkron dengan PricingCardGrid.
 */
export function PlanComparisonTable({
  allPlans,
  selectedPlusCode,
  onPlusVariantChange,
  mode = 'public',
  currentTier = 'free',
  hasActivePaidSub = false,
  canRenewCurrent = true,
  scheduledPlanCode,
  onSelectPlan,
  inviteOnly = false,
  hideProTier = false,
  discordUrl,
  lang = 'id',
  title,
  lead,
}: PlanComparisonTableProps) {
  const isBilling = mode === 'billing'
  const isPioneer = isBilling && currentTier === 'pioneer'
  const curRank = tierRank(currentTier)
  const planByCode = new Map(allPlans.map((p) => [p.code, p]))
  const availablePlusOptions = PLUS_VARIANT_OPTIONS.filter((opt) => planByCode.has(opt.code))
  const freePlan = planByCode.get('free')
  const basicPlan = planByCode.get('basic')
  const plusPlan = planByCode.get(selectedPlusCode) ?? planByCode.get('plus')

  const columns: { key: 'free' | 'basic' | 'plus'; plan: PublicPlan }[] = []
  if (freePlan) columns.push({ key: 'free', plan: freePlan })
  if (basicPlan) columns.push({ key: 'basic', plan: basicPlan })
  if (!hideProTier && plusPlan) columns.push({ key: 'plus', plan: plusPlan })

  if (columns.length === 0) return null

  const groups = getComparisonGroups(lang, {
    includeProOnlyRows: !hideProTier,
    discordUrl,
  })

  const handlePlusTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const nextIdx = (index + delta + availablePlusOptions.length) % availablePlusOptions.length
    const nextOpt = availablePlusOptions[nextIdx]
    if (nextOpt) onPlusVariantChange(nextOpt.code)
  }

  const ctaForPlan = (plan: PublicPlan) => {
    if (inviteOnly) {
      return {
        to: '/#ajukan-akses',
        label: pickLang(lang, 'Request Access', 'Ajukan Akses'),
      }
    }
    if (plan.code === 'free') {
      return {
        to: '/app/register',
        label: pickLang(lang, 'Start Free', 'Mulai Gratis'),
      }
    }
    if (plan.active_promo && plan.active_promo.promo_price_usd_cents === 0) {
      return {
        to: `/app/register?paket=${encodeURIComponent(plan.code)}&voucher=${encodeURIComponent(plan.active_promo.code)}`,
        label: pickLang(lang, 'Claim 1st Month Free', 'Coba Gratis 1 Bulan'),
      }
    }
    return {
      to: `/app/register?paket=${encodeURIComponent(plan.code)}`,
      label: isPlusTier(plan.code)
        ? pickLang(lang, 'Choose Pro', 'Pilih Pro')
        : pickLang(lang, 'Choose Plus', 'Pilih Plus'),
    }
  }

  const billingCtaForPlan = (
    key: 'free' | 'basic' | 'plus',
    plan: PublicPlan,
  ): {
    label: string
    disabled: boolean
    action: 'checkout' | 'renew' | 'upgrade' | 'downgrade'
  } => {
    const targetRank = tierRank(plan.code)
    const isCurrentExact = currentTier === plan.code
    const isScheduled = Boolean(scheduledPlanCode) && scheduledPlanCode === plan.code
    const activePromo = currentTier !== 'free' ? undefined : plan.active_promo

    if (isPioneer) {
      return { label: 'Tercakup di Pioneer', disabled: true, action: 'checkout' }
    }
    if (plan.code === 'free') {
      return {
        label: isCurrentExact ? 'Paket aktif' : 'Paket dasar',
        disabled: true,
        action: 'checkout',
      }
    }
    if (isCurrentExact) {
      if (hasActivePaidSub && !canRenewCurrent) {
        return { label: 'Paket aktif', disabled: true, action: 'renew' }
      }
      return {
        label: hasActivePaidSub ? 'Perpanjang' : `Aktifkan ${key === 'plus' ? 'Pro' : 'Plus'}`,
        disabled: false,
        action: hasActivePaidSub ? 'renew' : 'checkout',
      }
    }
    if (isScheduled) {
      return { label: 'Terjadwal', disabled: true, action: 'downgrade' }
    }
    if (hasActivePaidSub && targetRank < curRank) {
      return {
        label: key === 'plus' ? 'Pindah ke Pro' : 'Pindah ke Plus',
        disabled: false,
        action: 'downgrade',
      }
    }
    if (hasActivePaidSub && targetRank > curRank) {
      return {
        label: key === 'plus' ? 'Upgrade ke Pro' : 'Upgrade ke Plus',
        disabled: false,
        action: 'upgrade',
      }
    }
    if (activePromo && activePromo.promo_price_usd_cents === 0) {
      return {
        label: pickLang(lang, 'Claim Free Month', 'Klaim Bulan Gratis'),
        disabled: false,
        action: 'checkout',
      }
    }
    return {
      label:
        key === 'plus'
          ? pickLang(lang, 'Choose Pro', 'Pilih Pro')
          : pickLang(lang, 'Choose Plus', 'Pilih Plus'),
      disabled: false,
      action: 'checkout',
    }
  }

  return (
    <section
      className={cn(
        isBilling
          ? 'rounded-2xl border border-border bg-card'
          : 'border-t border-zinc-200/80 bg-white',
      )}
    >
      <div
        className={cn(
          isBilling
            ? 'p-4 sm:p-6'
            : 'mx-auto w-full max-w-[1360px] px-4 py-14 sm:px-6 sm:py-20 lg:px-10',
        )}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2
              className={cn(
                isBilling
                  ? 'text-base font-semibold tracking-tight text-foreground sm:text-lg'
                  : 'text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[#09090b] sm:text-[30px]',
              )}
            >
              {title || pickLang(lang, 'Compare plans', 'Bandingkan paket')}
            </h2>
            <p
              className={cn(
                isBilling
                  ? 'mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground sm:text-[13px]'
                  : 'mt-2 max-w-xl text-[13.5px] leading-relaxed text-[#52525b]',
              )}
            >
              {lead ||
                pickLang(
                  lang,
                  'Compare core limits, execution features, and daily AI quotas side by side. Hover or tap any feature to see how it works.',
                  'Bandingkan batas pair, fitur eksekusi, dan kuota AI secara langsung. Arahkan kursor atau ketuk fitur mana pun untuk membaca cara kerjanya.',
                )}
            </p>
          </div>

          {!hideProTier && availablePlusOptions.length > 1 ? (
            <div className="flex items-center gap-2 self-start sm:self-end">
              <span
                className={cn(
                  'text-[12px] font-medium',
                  isBilling ? 'text-muted-foreground' : 'text-[#52525b]',
                )}
              >
                {pickLang(lang, 'Pro accounts:', 'Akun Pro:')}
              </span>
              <div
                role="tablist"
                aria-label={pickLang(lang, 'Select Pro account tier in comparison', 'Pilih jumlah Akun Trading Pro di tabel perbandingan')}
                className={cn(
                  'inline-flex items-center rounded-lg border p-0.5',
                  isBilling
                    ? 'border-border bg-secondary/70'
                    : 'border-zinc-200 bg-zinc-100/80',
                )}
              >
                {availablePlusOptions.map((opt, idx) => {
                  const active = opt.code === plusPlan?.code
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={
                        lang === 'en' ? `Pro ${opt.accounts} accounts` : `Pro ${opt.accounts} akun`
                      }
                      onClick={() => onPlusVariantChange(opt.code)}
                      onKeyDown={(e) => handlePlusTabKeyDown(e, idx)}
                      className={cn(
                        'min-h-[28px] min-w-[28px] rounded-md px-2 text-[12px] font-semibold tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2',
                        isBilling
                          ? cn(
                              'focus-visible:ring-ring',
                              active
                                ? 'bg-foreground text-background'
                                : 'text-muted-foreground hover:text-foreground',
                            )
                          : cn(
                              'focus-visible:ring-zinc-900',
                              active
                                ? 'bg-[#09090b] text-white'
                                : 'text-[#52525b] hover:text-[#09090b]',
                            ),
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

        {/* Di mobile, kolom fitur pinned (134px) dan tiap tier 104px agar 2 tier langsung terlihat berdampingan dan bisa digeser ke tier berikutnya. */}
        <div
          className={cn(
            isBilling ? 'mt-5' : 'mt-6 md:mt-8',
            'overflow-x-auto pb-2 lg:overflow-visible lg:pb-0',
          )}
        >
          <table className="w-full min-w-[446px] table-fixed border-separate border-spacing-0 text-left md:min-w-[640px] md:table-auto">
            <thead className={cn(!isBilling && 'lg:sticky lg:top-16 lg:z-20')}>
              <tr className={cn(isBilling ? 'bg-card' : 'bg-white/95 backdrop-blur-sm')}>
                <th
                  scope="col"
                  className={cn(
                    'sticky left-0 z-10 w-[134px] border-b py-3.5 pr-2.5 pl-1 align-middle text-[11.5px] font-semibold tracking-[0.04em] uppercase md:static md:w-[40%] md:py-4 md:pr-4 md:pl-2 md:text-[12px] md:shadow-none lg:pl-4',
                    isBilling
                      ? 'border-border bg-card text-muted-foreground shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)] dark:shadow-[4px_0_10px_-4px_rgba(0,0,0,0.4)]'
                      : 'border-zinc-200 bg-white/95 text-[#52525b] shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)]',
                  )}
                >
                  {pickLang(lang, 'Features', 'Fitur')}
                </th>
                {columns.map(({ key, plan }) => {
                  const isHighlight = key === 'plus'
                  const publicCta = ctaForPlan(plan)
                  const billingCta = isBilling ? billingCtaForPlan(key, plan) : null
                  return (
                    <th
                      key={key}
                      scope="col"
                      className={cn(
                        'w-[104px] border-b px-1.5 py-3.5 text-center align-bottom md:w-[20%] md:px-4 md:py-4',
                        isBilling ? 'border-border' : 'border-zinc-200',
                      )}
                    >
                      <div className="flex flex-col items-center">
                        <span
                          className={cn(
                            'text-[14px] font-semibold md:text-[15px]',
                            isBilling ? 'text-foreground' : 'text-[#09090b]',
                          )}
                        >
                          {key === 'plus' ? 'Pro' : key === 'basic' ? 'Plus' : plan.name}
                        </span>
                        <span
                          className={cn(
                            'mt-0.5 text-[11px] font-normal tabular-nums md:text-[12px]',
                            isBilling ? 'text-muted-foreground' : 'text-[#71717a]',
                          )}
                        >
                          {plan.price_usd_cents === 0
                            ? pickLang(lang, 'Free', 'Gratis')
                            : plan.active_promo &&
                                plan.active_promo.promo_price_usd_cents === 0 &&
                                (!isBilling || currentTier === 'free')
                              ? pickLang(lang, '$0 (1st mo)', '$0 (bln 1)')
                              : `${formatUSD(plan.price_usd_cents)}${pickLang(lang, '/mo', '/bln')}`}
                        </span>
                        {isBilling && billingCta ? (
                          <button
                            type="button"
                            disabled={billingCta.disabled}
                            onClick={() => {
                              if (!billingCta.disabled) {
                                onSelectPlan?.(plan, billingCta.action)
                              }
                            }}
                            className={cn(
                              'mt-2 inline-flex w-full max-w-[94px] items-center justify-center rounded-lg px-2 py-1.5 text-center text-[11px] leading-tight font-semibold press transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:mt-2.5 md:w-auto md:max-w-none md:whitespace-nowrap md:px-3.5 md:text-[12px]',
                              billingCta.disabled
                                ? 'cursor-not-allowed border border-border/80 bg-secondary/50 text-muted-foreground'
                                : isHighlight
                                  ? 'border border-foreground bg-foreground text-background hover:opacity-90'
                                  : 'border border-border bg-background text-foreground hover:bg-secondary',
                            )}
                          >
                            {billingCta.label}
                          </button>
                        ) : (
                          <Link
                            to={publicCta.to}
                            className={cn(
                              'mt-2 inline-flex w-full max-w-[94px] items-center justify-center rounded-lg px-2 py-1.5 text-center text-[11px] leading-tight font-semibold press transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2 md:mt-2.5 md:w-auto md:max-w-none md:whitespace-nowrap md:px-3.5 md:text-[12px]',
                              isHighlight
                                ? 'border border-[#09090b] bg-[#09090b] text-white hover:bg-zinc-800'
                                : 'border border-zinc-300 bg-white text-[#09090b] hover:bg-zinc-100',
                            )}
                          >
                            {publicCta.label}
                          </Link>
                        )}
                      </div>
                    </th>
                  )
                })}
              </tr>
            </thead>

            <tbody>
              {groups.map((group, groupIdx) => (
                <Fragment key={group.id}>
                  <tr>
                    <th
                      colSpan={columns.length + 1}
                      scope="colgroup"
                      className={cn(
                        'px-0 text-left',
                        groupIdx === 0 ? 'pt-4 pb-2 md:pt-5' : 'pt-7 pb-2 md:pt-8',
                      )}
                    >
                      <div
                        className={cn(
                          'rounded-xl px-3 py-2 text-[12.5px] font-semibold md:px-4 md:py-2.5 md:text-[13px]',
                          isBilling
                            ? 'bg-secondary/70 text-foreground'
                            : 'bg-zinc-100/90 text-[#09090b]',
                        )}
                      >
                        <span className="sticky left-3 inline-block md:static">{group.title}</span>
                      </div>
                    </th>
                  </tr>

                  {group.rows.map((row) => {
                    const learnMoreHref =
                      row.tooltip.helpSubpath === undefined
                        ? undefined
                        : `/bantuan${row.tooltip.helpSubpath}`

                    return (
                      <tr
                        key={row.id}
                        className={cn(
                          'group transition-colors',
                          isBilling ? 'hover:bg-secondary/35' : 'hover:bg-zinc-50/90',
                        )}
                      >
                        <th
                          scope="row"
                          className={cn(
                            'sticky left-0 z-10 w-[134px] border-b py-3 pr-2.5 pl-1 text-[12.5px] font-normal md:static md:w-[40%] md:py-3.5 md:pr-4 md:pl-2 md:text-[13.5px] md:shadow-none lg:pl-4',
                            isBilling
                              ? 'border-border/60 bg-card text-foreground shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)] md:group-hover:bg-secondary/35 dark:shadow-[4px_0_10px_-4px_rgba(0,0,0,0.4)]'
                              : 'border-zinc-100 bg-white text-[#18181b] shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)] group-hover:bg-zinc-50/90',
                          )}
                        >
                          <FeatureInfoPopover
                            label={row.label}
                            title={row.tooltip.title}
                            description={row.tooltip.description}
                            learnMoreHref={learnMoreHref}
                            learnMoreLabel={pickLang(lang, 'Learn more', 'Pelajari lebih lanjut')}
                            included
                            isDark={false}
                            triggerClassName="whitespace-normal break-words text-left text-[12.5px] font-medium leading-snug md:text-[13.5px]"
                          />
                        </th>
                        {columns.map(({ key, plan }) => (
                          <td
                            key={key}
                            className={cn(
                              'w-[104px] border-b px-1.5 py-3 text-center align-middle md:w-[20%] md:px-4 md:py-3.5',
                              isBilling ? 'border-border/60' : 'border-zinc-100',
                            )}
                          >
                            {renderCell(row.value(plan), lang, isBilling)}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>

        {!isBilling && (
          <p className="mt-5 text-[12px] text-[#71717a]">
            {pickLang(
              lang,
              'Start on Free to monitor signals without connecting a trading account, or upgrade anytime when you are ready.',
              'Mulai dari paket Free untuk memantau sinyal tanpa menghubungkan Akun Trading, lalu upgrade kapan pun kamu siap.',
            )}
          </p>
        )}
      </div>
    </section>
  )
}
