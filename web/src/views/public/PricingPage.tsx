'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@/lib/router-compat'
import { appUrl } from '@/lib/app-links'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { Skeleton } from '@/components/ui/skeleton'
import { formatUSD } from '@/features/admin/lib/format'
import { publicPlanApi } from '@/lib/admin-api'
import { pickLang, usePublicLang, type PublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { resolveAccessMode } from '@/lib/use-invite-only'
import { isPlusTier, tierMaxAccounts } from '@/lib/tier'
import type { PublicPlan } from '@/types/admin'
import type { Tier } from '@/types/api'
import type { PageSection } from '@/types/system'
import { PageEmpty } from './components/PageRenderer'
import { PublicHero } from './components/PublicSections'
import { pageTitle } from './lib/page-title'
import { usePageContent } from './lib/use-page-content'

/** Baris perbandingan disusun dari fitur paket, bukan dari teks bebas. */
type ComparisonRow = {
  label: string
  value: (plan: PublicPlan) => string
}

function getComparisonRows(lang: PublicLang): ComparisonRow[] {
  const en = lang === 'en'
  return [
    {
      label: en ? 'Active broker accounts' : 'Akun broker aktif',
      value: (plan) => {
        const limit = Number(plan.features?.account_limit ?? tierMaxAccounts(plan.code))
        if (limit <= 0) return en ? 'No broker account' : 'Tanpa akun broker'
        return en ? `${limit} ${limit === 1 ? 'account' : 'accounts'}` : `${limit} akun`
      },
    },
    {
      label: en ? 'ILA 2.0 pairs' : 'Pair ILA 2.0',
      value: (plan) => {
        const symbols = Number(plan.features?.max_symbols ?? 0)
        if (symbols < 0) return en ? 'All pairs (unlimited)' : 'Semua pair (tanpa batas)'
        if (symbols === 1) return '1 pair'
        return symbols > 0 ? (en ? `Up to ${symbols} pairs` : `Hingga ${symbols} pair`) : '—'
      },
    },
    {
      label: en ? 'Entry signal quota' : 'Kuota sinyal entry',
      value: (plan) => {
        const cap = Number(plan.features?.max_daily_signals_per_cycle ?? -1)
        if (cap > 0) return en ? `${cap} signals / cycle / day` : `${cap} sinyal / cycle / hari`
        return en ? 'Unlimited across all cycles' : 'Penuh di semua cycle'
      },
    },
    {
      label: en ? 'Execution & trade limit' : 'Eksekusi & batas transaksi',
      value: (plan) => {
        if (plan.code === 'free') return en ? 'Monitor only' : 'Mode pantau saja'
        const maxDaily = Number(plan.features?.max_daily_trades ?? -1)
        const mode =
          plan.features?.auto_execute === 'true'
            ? en
              ? 'Auto & Manual'
              : 'Otomatis & Manual'
            : 'Manual'
        return maxDaily < 0
          ? en
            ? `${mode} · unlimited daily`
            : `${mode} · tanpa batas harian`
          : en
            ? `${mode} · max ${maxDaily}/day`
            : `${mode} · maks. ${maxDaily}/hari`
      },
    },
    {
      label: en
        ? 'Local connectors (MT5 EA, Windows Desktop & Android)'
        : 'Konektor lokal (MT5 EA, Desktop Windows & Android)',
      value: (plan) =>
        plan.features?.local_connector === 'true'
          ? en
            ? 'Included'
            : 'Termasuk'
          : en
            ? 'Not included'
            : 'Tidak termasuk',
    },
    {
      label: en ? 'ILA 3.0 strategy' : 'Strategi ILA 3.0',
      value: (plan) => {
        if (!isPlusTier(plan.code) && plan.code !== 'pioneer') {
          return en ? 'Not included' : 'Tidak termasuk'
        }
        return plan.ila3_coming_soon
          ? en
            ? 'Early access on launch'
            : 'Akses awal saat rilis'
          : en
            ? 'All pairs (unlimited)'
            : 'Semua pair (tanpa batas)'
      },
    },
    {
      label: en ? 'ILA AI Assistant' : 'Asisten ILA AI',
      value: (plan) => {
        const q = Number(plan.features?.ai_daily_quota ?? 0)
        return q > 0
          ? en
            ? `${q} prompts / day`
            : `${q} pertanyaan / hari`
          : en
            ? 'Not included'
            : 'Tidak termasuk'
      },
    },
  ]
}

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
  const comparisonRows = useMemo(() => getComparisonRows(lang), [lang])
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
  const inviteOnly = accessMode !== 'open'
  const page = usePageContent('harga')

  const [selectedPlusCode, setSelectedPlusCode] = useState<Tier>('plus')

  const plans = (plansQuery.data ?? []).filter((p) => p.code !== 'pioneer' && p.code !== 'ultimate')
  const comparisonPlans = useMemo(() => {
    const byCode = new Map(plans.map((p) => [p.code, p]))
    const list: PublicPlan[] = []
    const free = byCode.get('free')
    const basic = byCode.get('basic')
    const plus = byCode.get(selectedPlusCode) ?? byCode.get('plus')
    if (free) list.push(free)
    if (basic) list.push(basic)
    if (plus) list.push(plus)
    return list
  }, [plans, selectedPlusCode])
  const sections = page.data?.sections ?? []
  const faqSection = sections.find((section) => section.kind === 'faq')
  const noteSection = sections.find((section) => section.kind === 'callout')
  const comparisonSection = sections.find((section) => section.kind === 'table')

  if (page.isLoading) {
    return (
      <div className="bg-[#f5f5f7]">
        <div className="border-b border-zinc-200/80 bg-white">
          <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <div className="max-w-2xl space-y-4">
              <Skeleton className="h-4 w-24 bg-zinc-200" />
              <Skeleton className="h-10 w-3/4 bg-zinc-200" />
              <Skeleton className="h-5 w-full bg-zinc-200" />
              <Skeleton className="h-5 w-4/5 bg-zinc-200" />
              <div className="flex gap-3 pt-4">
                <Skeleton className="h-10 w-44 rounded-lg bg-zinc-200" />
                <Skeleton className="h-10 w-48 rounded-lg bg-zinc-200" />
              </div>
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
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
        eyebrow={page.data.eyebrow}
        title={page.data.title}
        description={page.data.lead}
        actions={
          <>
            {inviteOnly ? (
              <Link
                to="/#ajukan-akses"
                className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-5 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-zinc-800"
              >
                {pickLang(lang, 'Request Access', 'Ajukan Akses')}
              </Link>
            ) : (
              <a
                href={appUrl('/register')}
                className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-5 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-zinc-800"
              >
                {pickLang(lang, 'Start Free', 'Mulai Gratis')}
              </a>
            )}
            <Link
              to="/legal/refund"
              className="inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-5 py-2.5 text-[13px] font-medium text-[#09090b] transition-colors hover:bg-zinc-100"
            >
              {pickLang(lang, 'Refund Policy', 'Kebijakan Pengembalian Dana')}
            </Link>
          </>
        }
      />

      {/* Kartu paket: satu-satunya sumber harga adalah katalog aktif di server. */}
      <div className="mx-auto w-full max-w-6xl px-4 pb-14 sm:px-6">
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
            initialPlusCode={selectedPlusCode}
            onPlusVariantChange={setSelectedPlusCode}
          />
        )}
      </div>

      {/* Tabel perbandingan: nilainya dihitung dari katalog aktif (3 kolom: Free, Basic, Plus terpilih). */}
      {comparisonPlans.length > 0 && (
        <section className="border-t border-zinc-200/80 bg-white">
          <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <h2 className="text-[24px] font-semibold leading-tight tracking-tight sm:text-[28px]">
                {comparisonSection?.title ?? pickLang(lang, 'Compare plans', 'Perbandingan paket')}
              </h2>
              <p className="max-w-sm text-[13px] leading-relaxed text-[#52525b]">
                {comparisonSection?.lead ||
                  pickLang(
                    lang,
                    'Pick the broker account limit, pair coverage, and automation tier that fits your trading style.',
                    'Pilih kapasitas akun broker, cakupan pair, dan kuota fitur yang paling sesuai dengan gaya trading Anda.',
                  )}
              </p>
            </div>

            <div className="mt-8 overflow-x-auto rounded-2xl border border-zinc-200">
              <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
                <thead>
                  <tr className="bg-[#f4f4f5]">
                    <th
                      scope="col"
                      className="border-b border-zinc-200 px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#3f3f46]"
                    >
                      {pickLang(lang, 'Capability', 'Kapabilitas')}
                    </th>
                    {comparisonPlans.map((plan) => (
                      <th
                        key={plan.code}
                        scope="col"
                        className="border-b border-zinc-200 px-5 py-3.5 text-[13px] font-semibold text-[#09090b]"
                      >
                        {plan.name}
                        <span className="tabular mt-0.5 block text-[11px] font-normal text-[#71717a]">
                          {plan.price_usd_cents === 0
                            ? pickLang(lang, 'Free', 'Gratis')
                            : `${formatUSD(plan.price_usd_cents)} ${pickLang(lang, '/ month', '/ bulan')}`}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparisonRows.map((row) => (
                    <tr key={row.label} className="even:bg-[#fafafa]">
                      <th
                        scope="row"
                        className="border-b border-zinc-100 px-5 py-3.5 text-[13px] font-medium text-[#3f3f46]"
                      >
                        {row.label}
                      </th>
                      {comparisonPlans.map((plan) => (
                        <td
                          key={plan.code}
                          className="border-b border-zinc-100 px-5 py-3.5 text-[13px] text-[#52525b]"
                        >
                          {row.value(plan)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[12px] text-[#71717a]">
              {pickLang(
                lang,
                'Start on Free to monitor signals, or apply a promo voucher when available.',
                'Mulai dari paket Gratis untuk memantau sinyal, atau klaim promo voucher saat tersedia.',
              )}
            </p>
          </div>
        </section>
      )}

      {/* FAQ pembayaran dari CMS. */}
      {faqSection && <PricingFaq section={faqSection} lang={lang} />}

      {/* Disclaimer risiko: wajib tampil di halaman harga. */}
      <section className="border-t border-zinc-200/80 bg-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
          <div className="rounded-2xl border border-zinc-300 bg-[#fafafa] p-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#09090b]">
              {noteSection?.title || pickLang(lang, 'Risk disclaimer', 'Disclaimer risiko')}
            </p>
            <p className="mt-2 max-w-3xl whitespace-pre-line text-[13px] leading-relaxed text-[#52525b]">
              {noteSection?.body ||
                pickLang(
                  lang,
                  'A subscription provides access to analysis tools, execution connectors, and trading journals. Trading results depend entirely on market conditions and the risk management you apply.',
                  'Langganan memberikan akses ke perangkat analisis, konektor eksekusi, dan jurnal trading. Hasil trading sepenuhnya bergantung pada kondisi pasar serta manajemen risiko yang Anda terapkan.',
                )}{' '}
              <Link
                to="/legal/risk"
                className="font-medium text-[#09090b] underline underline-offset-2"
              >
                {pickLang(lang, 'Read Trading Risk Disclaimer', 'Baca Disclaimer Risiko Trading')}
              </Link>
              .
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}

/** PricingFaq merender tanya-jawab pembayaran dari isi halaman. */
function PricingFaq({ section, lang }: { section: PageSection; lang: PublicLang }) {
  return (
    <section className="border-t border-zinc-200/80">
      <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h2 className="text-[24px] font-semibold leading-tight tracking-tight sm:text-[28px]">
              {section.title}
            </h2>
            {section.lead && (
              <p className="mt-3 text-[13px] leading-relaxed text-[#52525b]">{section.lead}</p>
            )}
            <Link
              to="/bantuan"
              className="mt-5 inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-[13px] font-medium text-[#09090b] transition-colors hover:bg-zinc-100"
            >
              {pickLang(lang, 'Open Help Center', 'Buka Pusat Bantuan')}
            </Link>
          </div>

          <div className="lg:col-span-8">
            <dl className="divide-y divide-zinc-200 border-t border-zinc-200">
              {section.items.map((item) => (
                <div key={item.label} className="py-5">
                  <dt className="text-[14px] font-semibold text-[#09090b]">{item.label}</dt>
                  <dd className="mt-1.5 text-[13px] leading-relaxed text-[#52525b]">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  )
}
