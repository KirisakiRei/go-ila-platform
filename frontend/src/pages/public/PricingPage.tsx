import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { PlanComparisonTable } from '@/components/pricing/PlanComparisonTable'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { Skeleton } from '@/components/ui/skeleton'
import { publicPlanApi } from '@/lib/admin-api'
import { pickLang, usePublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { resolveAccessMode } from '@/lib/use-invite-only'
import type { Tier } from '@/types/api'
import { PageEmpty } from './components/PageRenderer'
import { PublicFaqAccordion } from './components/PublicFaqAccordion'
import { PublicRiskDisclaimer } from './components/PublicRiskDisclaimer'
import { PublicHero } from './components/PublicSections'
import { pageTitle } from './lib/page-title'
import { usePageContent } from './lib/use-page-content'

/**
 * PricingPage menampilkan katalog paket dari basis data.
 *
 * Harga tidak ditulis di kode: perubahan dari panel admin langsung terlihat di
 * sini, sehingga tidak ada dua sumber harga yang bisa berbeda (plans/11 J4).
 * Judul, pengantar, FAQ, dan disclaimer berasal dari halaman "harga" yang
 * dikelola admin, sehingga kalimat pembuka dapat disunting tanpa deploy.
 */
export default function PricingPage() {
  const [lang] = usePublicLang()
  const plansQuery = useQuery({
    queryKey: ['public', 'plans'],
    queryFn: publicPlanApi.list,
  })
  const statusQuery = useQuery({
    queryKey: ['public', 'status'],
    queryFn: publicContentApi.status,
    staleTime: 30_000,
  })
  const accessMode = statusQuery.data ? resolveAccessMode(statusQuery.data) : 'open'
  const inviteOnly = accessMode === 'invite_only'
  const hideProTier = (statusQuery.data?.billing_hide_until_days_left ?? 0) > 0
  const discordUrl = statusQuery.data?.social_links?.discord
  const activePublicPromo =
    accessMode === 'pre_register'
      ? statusQuery.data?.pre_register_promo
      : accessMode === 'open'
        ? statusQuery.data?.launch_promo
        : null
  const promoAudienceBadge =
    accessMode === 'pre_register'
      ? pickLang(lang, 'Pre-Register Only', 'Khusus Pre-Register')
      : accessMode === 'open' && statusQuery.data?.launch_promo
        ? pickLang(lang, 'Launch Promo', 'Promo Peluncuran')
        : undefined
  const page = usePageContent('harga')

  const [selectedPlusCode, setSelectedPlusCode] = useState<Tier>('plus')

  const rawPlans = (plansQuery.data ?? []).filter((p) => p.code !== 'pioneer' && p.code !== 'ultimate')
  // Gate 1: saat billing hide aktif, tampilkan hanya Free & Plus dengan harga $5 dicoret -> $0.
  const plans = rawPlans.map((p) => {
    if (hideProTier && p.code === 'basic' && !p.active_promo && activePublicPromo) {
      return {
        ...p,
        active_promo: {
          code: activePublicPromo.code,
          badge: activePublicPromo.badge || pickLang(lang, '1st Month Free', 'Gratis Bulan ke-1'),
          description: activePublicPromo.description,
          discount_type: 'percent' as const,
          discount_value: 100,
          promo_price_usd_cents: 0,
          allow_free_checkout: true,
          max_redemptions: activePublicPromo.max_redemptions,
          remaining_quota: activePublicPromo.remaining_quota,
          ends_at: activePublicPromo.activation_ends_at ?? { utc: '', wib: '', ny: '' },
          require_discord_link: true,
          require_discord_member: true,
          min_discord_age_days: 0,
        },
      }
    }
    return p
  })
  const sections = page.data?.sections ?? []
  const faqSection = sections.find((section) => section.kind === 'faq')
  const comparisonSection = sections.find((section) => section.kind === 'table')

  if (page.isLoading) {
    return (
      <div className="bg-[#f5f5f7]">
        <div className="border-b border-zinc-200/80 bg-white">
          <div className="mx-auto w-full max-w-[1360px] px-4 py-16 sm:px-6 sm:py-24 lg:px-10">
            <div className="mx-auto max-w-2xl space-y-4 text-center">
              <Skeleton className="mx-auto h-4 w-24 bg-zinc-200" />
              <Skeleton className="mx-auto h-10 w-3/4 bg-zinc-200" />
              <Skeleton className="mx-auto h-5 w-full bg-zinc-200" />
              <Skeleton className="mx-auto h-5 w-4/5 bg-zinc-200" />
              <div className="flex justify-center gap-3 pt-4">
                <Skeleton className="h-10 w-44 rounded-lg bg-zinc-200" />
                <Skeleton className="h-10 w-48 rounded-lg bg-zinc-200" />
              </div>
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-[1360px] px-4 py-12 sm:px-6 lg:px-10">
          <div className="grid gap-4 lg:grid-cols-3">
            {[1, 2, 3].map((index) => (
              <div
                key={index}
                className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-6 space-y-6"
              >
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Skeleton className="h-5 w-24 bg-zinc-200" />
                    <Skeleton className="h-4 w-3/4 bg-zinc-200" />
                  </div>
                  <Skeleton className="h-9 w-40 bg-zinc-200" />
                  <div className="space-y-2 pt-4 border-t border-zinc-100">
                    <Skeleton className="h-4 w-full bg-zinc-200" />
                    <Skeleton className="h-4 w-5/6 bg-zinc-200" />
                    <Skeleton className="h-4 w-4/5 bg-zinc-200" />
                    <Skeleton className="h-4 w-2/3 bg-zinc-200" />
                  </div>
                </div>
                <Skeleton className="h-10 w-full rounded-lg bg-zinc-200" />
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (!page.data) return <PageEmpty title={pageTitle('harga', lang)} />

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      <PublicHero
        align="center"
        maxWidthClass="max-w-[1360px]"
        eyebrow={page.data.eyebrow}
        title={page.data.title}
        description={page.data.lead}
        actions={
          <>
            {inviteOnly ? (
              <Link
                to="/#ajukan-akses"
                className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-5 py-2.5 text-[13px] font-semibold text-white press transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
              >
                {pickLang(lang, 'Request Access', 'Ajukan Akses')}
              </Link>
            ) : (
              <a
                href="/app/register"
                className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-5 py-2.5 text-[13px] font-semibold text-white press transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
              >
                {pickLang(lang, 'Start Free', 'Mulai Gratis')}
              </a>
            )}
            <Link
              to="/legal/refund"
              className="inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-5 py-2.5 text-[13px] font-medium text-[#09090b] press transition-colors hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
            >
              {pickLang(lang, 'Refund Policy', 'Kebijakan Pengembalian Dana')}
            </Link>
          </>
        }
      />

      {/* Kartu paket: satu-satunya sumber harga adalah katalog aktif di server. */}
      <div className="mx-auto w-full max-w-[1360px] px-4 pb-14 sm:px-6 lg:px-10">
        {plansQuery.isLoading ? (
          <div className="grid gap-4 lg:grid-cols-3">
            {[1, 2, 3].map((index) => (
              <div
                key={index}
                className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-6 space-y-6"
              >
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Skeleton className="h-5 w-24 bg-zinc-200" />
                    <Skeleton className="h-4 w-3/4 bg-zinc-200" />
                  </div>
                  <Skeleton className="h-9 w-40 bg-zinc-200" />
                  <div className="space-y-2 pt-4 border-t border-zinc-100">
                    <Skeleton className="h-4 w-full bg-zinc-200" />
                    <Skeleton className="h-4 w-5/6 bg-zinc-200" />
                    <Skeleton className="h-4 w-4/5 bg-zinc-200" />
                    <Skeleton className="h-4 w-2/3 bg-zinc-200" />
                  </div>
                </div>
                <Skeleton className="h-10 w-full rounded-lg bg-zinc-200" />
              </div>
            ))}
          </div>
        ) : plans.length === 0 ? (
          <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-[13px] text-[#52525b]">
            {pickLang(
              lang,
              'Plan catalog is currently unavailable. Please check back shortly.',
              'Katalog paket belum tersedia saat ini. Silakan periksa kembali sebentar lagi.',
            )}
          </p>
        ) : (
          <PricingCardGrid
            plans={plans}
            mode="public"
            inviteOnly={inviteOnly}
            lang={lang}
            selectedPlusCode={selectedPlusCode}
            onPlusVariantChange={setSelectedPlusCode}
            hideProTier={hideProTier}
            promoAudienceBadge={promoAudienceBadge}
            hideRenewalSubtext={hideProTier}
            discordUrl={discordUrl}
          />
        )}
      </div>

      {/* Tabel perbandingan: Free, Plus, dan (bila tidak disembunyikan) Pro. */}
      {plans.length > 0 && (
        <PlanComparisonTable
          allPlans={plans}
          selectedPlusCode={selectedPlusCode}
          onPlusVariantChange={setSelectedPlusCode}
          inviteOnly={inviteOnly}
          hideProTier={hideProTier}
          discordUrl={discordUrl}
          lang={lang}
          title={comparisonSection?.title}
          lead={comparisonSection?.lead}
        />
      )}

      {/* FAQ pembayaran dari CMS (memakai accordion bersama dengan /fitur). */}
      {faqSection && (
        <PublicFaqAccordion
          id="faq"
          idPrefix="pricing-faq"
          title={faqSection.title}
          description={faqSection.lead}
          items={faqSection.items.map((item) => ({
            question: item.label,
            answer: item.value,
          }))}
          lang={lang}
        />
      )}

      {/* Disclaimer risiko standar (seragam lintas halaman publik). */}
      <PublicRiskDisclaimer lang={lang} />
    </div>
  )
}
