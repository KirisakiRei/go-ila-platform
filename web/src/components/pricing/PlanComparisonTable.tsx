'use client'

import { Fragment, type KeyboardEvent } from 'react'
import { Check, X } from 'lucide-react'
import { FeatureInfoPopover } from './FeatureInfoPopover'
import { PLUS_VARIANT_OPTIONS } from './PricingCardGrid'
import { formatUSD } from '@/features/admin/lib/format'
import { appUrl } from '@/lib/app-links'
import { pickLang, type PublicLang } from '@/lib/public-lang'
import { isPlusTier } from '@/lib/tier'
import { cn } from '@/lib/utils'
import { getComparisonGroups, type ComparisonCell } from '@/views/public/lib/plan-benefits'
import type { PublicPlan } from '@/types/admin'
import type { Tier } from '@/types/api'

export type PlanComparisonTableProps = {
  /** Seluruh daftar paket publik agar selector Pro (2/3/5/10) bisa dipakai langsung di header. */
  allPlans: PublicPlan[]
  /** Varian Pro yang sedang aktif (sinkron dua arah dengan PricingCardGrid). */
  selectedPlusCode: Tier
  onPlusVariantChange: (code: Tier) => void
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

function renderCell(cell: ComparisonCell, lang: PublicLang) {
  if (cell.kind === 'check') {
    return (
      <>
        <Check className="mx-auto h-4 w-4 stroke-[2.5] text-emerald-600" aria-hidden="true" />
        <span className="sr-only">{pickLang(lang, 'Included', 'Termasuk')}</span>
      </>
    )
  }
  if (cell.kind === 'cross') {
    return (
      <>
        <X className="mx-auto h-4 w-4 stroke-[2] text-zinc-300" aria-hidden="true" />
        <span className="sr-only">{pickLang(lang, 'Not included', 'Tidak termasuk')}</span>
      </>
    )
  }
  return (
    <span
      className={cn(
        'inline-block max-w-[92px] break-words leading-snug tabular-nums text-[12px] md:max-w-none md:text-[13px]',
        cell.emphasize ? 'font-semibold text-[#09090b]' : 'font-medium text-[#52525b]',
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
  inviteOnly = false,
  hideProTier = false,
  discordUrl,
  lang = 'id',
  title,
  lead,
}: PlanComparisonTableProps) {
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
        href: '/#ajukan-akses',
        label: pickLang(lang, 'Request Access', 'Ajukan Akses'),
      }
    }
    if (plan.code === 'free') {
      return {
        href: appUrl('/register'),
        label: pickLang(lang, 'Start Free', 'Mulai Gratis'),
      }
    }
    if (plan.active_promo && plan.active_promo.promo_price_usd_cents === 0) {
      return {
        href: appUrl(
          `/register?paket=${encodeURIComponent(plan.code)}&voucher=${encodeURIComponent(plan.active_promo.code)}`,
        ),
        label: pickLang(lang, 'Claim 1st Month Free', 'Coba Gratis 1 Bulan'),
      }
    }
    return {
      href: appUrl(`/register?paket=${encodeURIComponent(plan.code)}`),
      label: isPlusTier(plan.code)
        ? pickLang(lang, 'Choose Pro', 'Pilih Pro')
        : pickLang(lang, 'Choose Plus', 'Pilih Plus'),
    }
  }

  return (
    <section className="border-t border-zinc-200/80 bg-white">
      <div className="mx-auto w-full max-w-[1360px] px-4 py-14 sm:px-6 sm:py-20 lg:px-10">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[#09090b] sm:text-[30px]">
              {title || pickLang(lang, 'Compare plans', 'Bandingkan paket')}
            </h2>
            <p className="mt-2 max-w-xl text-[13.5px] leading-relaxed text-[#52525b]">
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
              <span className="text-[12px] font-medium text-[#52525b]">
                {pickLang(lang, 'Pro accounts:', 'Akun Pro:')}
              </span>
              <div
                role="tablist"
                aria-label={pickLang(lang, 'Select Pro account tier in comparison', 'Pilih jumlah Akun Trading Pro di tabel perbandingan')}
                className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5"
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
                        'min-h-[28px] min-w-[28px] rounded-md px-2 text-[12px] font-semibold tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900',
                        active
                          ? 'bg-[#09090b] text-white'
                          : 'text-[#52525b] hover:text-[#09090b]',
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
        <div className="mt-6 overflow-x-auto pb-2 md:mt-8 lg:overflow-visible lg:pb-0">
          <table className="w-full min-w-[446px] table-fixed border-separate border-spacing-0 text-left md:min-w-[640px] md:table-auto">
            <thead className="lg:sticky lg:top-16 lg:z-20">
              <tr className="bg-white/95 backdrop-blur-sm">
                <th
                  scope="col"
                  className="sticky left-0 z-10 w-[134px] border-b border-zinc-200 bg-white/95 py-3.5 pr-2.5 pl-1 text-[11.5px] font-semibold tracking-[0.04em] text-[#52525b] uppercase shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)] md:static md:w-[40%] md:py-4 md:pr-4 md:pl-2 md:text-[12px] md:shadow-none lg:pl-4"
                >
                  {pickLang(lang, 'Features', 'Fitur')}
                </th>
                {columns.map(({ key, plan }) => {
                  const cta = ctaForPlan(plan)
                  const isHighlight = key === 'plus'
                  return (
                    <th
                      key={key}
                      scope="col"
                      className="w-[104px] border-b border-zinc-200 px-1.5 py-3.5 text-center align-bottom md:w-[20%] md:px-4 md:py-4"
                    >
                      <div className="flex flex-col items-center">
                        <span className="text-[14px] font-semibold text-[#09090b] md:text-[15px]">
                          {key === 'plus' ? 'Pro' : key === 'basic' ? 'Plus' : plan.name}
                        </span>
                        <span className="mt-0.5 text-[11px] font-normal tabular-nums text-[#71717a] md:text-[12px]">
                          {plan.price_usd_cents === 0
                            ? pickLang(lang, 'Free', 'Gratis')
                            : plan.active_promo && plan.active_promo.promo_price_usd_cents === 0
                              ? pickLang(lang, '$0 (1st mo)', '$0 (bln 1)')
                              : `${formatUSD(plan.price_usd_cents)}${pickLang(lang, '/mo', '/bln')}`}
                        </span>
                        <a
                          href={cta.href}
                          className={cn(
                            'mt-2 inline-flex w-full max-w-[94px] items-center justify-center rounded-lg px-2 py-1.5 text-center text-[11px] leading-tight font-semibold press transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2 md:mt-2.5 md:w-auto md:max-w-none md:whitespace-nowrap md:px-3.5 md:text-[12px]',
                            isHighlight
                              ? 'border border-[#09090b] bg-[#09090b] text-white hover:bg-zinc-800'
                              : 'border border-zinc-300 bg-white text-[#09090b] hover:bg-zinc-100',
                          )}
                        >
                          {cta.label}
                        </a>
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
                      <div className="rounded-xl bg-zinc-100/90 px-3 py-2 text-[12.5px] font-semibold text-[#09090b] md:px-4 md:py-2.5 md:text-[13px]">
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
                        className="group transition-colors hover:bg-zinc-50/90"
                      >
                        <th
                          scope="row"
                          className="sticky left-0 z-10 w-[134px] border-b border-zinc-100 bg-white py-3 pr-2.5 pl-1 text-[12.5px] font-normal text-[#18181b] shadow-[4px_0_8px_-4px_rgba(0,0,0,0.08)] group-hover:bg-zinc-50/90 md:static md:w-[40%] md:py-3.5 md:pr-4 md:pl-2 md:text-[13.5px] md:shadow-none lg:pl-4"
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
                            className="w-[104px] border-b border-zinc-100 px-1.5 py-3 text-center align-middle md:w-[20%] md:px-4 md:py-3.5"
                          >
                            {renderCell(row.value(plan), lang)}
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

        <p className="mt-5 text-[12px] text-[#71717a]">
          {pickLang(
            lang,
            'Start on Free to monitor signals without connecting a trading account, or upgrade anytime when you are ready.',
            'Mulai dari paket Free untuk memantau sinyal tanpa menghubungkan Akun Trading, lalu upgrade kapan pun kamu siap.',
          )}
        </p>
      </div>
    </section>
  )
}
