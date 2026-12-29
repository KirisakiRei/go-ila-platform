'use client'

import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import { Link, useLocation } from '@/lib/router-compat'
import { appUrl } from '@/lib/app-links'
import Timeline from '@/components/ui/timeline'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { publicPlanApi } from '@/lib/admin-api'
import { pickLang, usePublicLang, type PublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { resolveAccessMode } from '@/lib/use-invite-only'
import { HeroTradingGeometry, MetricsCurveSvg } from './components/LandingArtwork'
import { InviteRequestSection } from './components/InviteRequestSection'
import { PreRegisterSection } from './components/PreRegisterSection'
import { SignalOverviewGrid } from './components/SignalOverviewGrid'
import { useInView } from './components/use-in-view'

function getCurveMetrics(lang: PublicLang) {
  return [
    {
      step: '01',
      value: 'Radar',
      label: 'Forex, Gold, Indices & Crypto',
      posClass: 'left-[6%] top-[61.5%]',
    },
    {
      step: '02',
      value: 'Risk Filter',
      label: pickLang(lang, 'Per-Trade Risk & Daily Limit', 'Risk per Trade & Daily Limit'),
      posClass: 'left-[30%] top-[55.8%]',
    },
    {
      step: '03',
      value: pickLang(lang, 'Execution', 'Eksekusi'),
      label: pickLang(lang, '1-Tap Telegram & Auto MT5', 'Manual Telegram & Auto MT5'),
      posClass: 'left-[54%] top-[43.2%]',
    },
    {
      step: '04',
      value: pickLang(lang, 'Protection', 'Proteksi'),
      label: pickLang(lang, 'Auto Position Management & Journal', 'Auto Position Management & Jurnal'),
      posClass: 'left-[78%] top-[23.5%]',
    },
  ]
}

/**
 * Jeda kemunculan label tahap, dihitung dari saat kurva mulai menggambar.
 * Tiap label menyala segera setelah node-nya tersentuh garis.
 */
const LABEL_DELAY = [220, 400, 600, 800]

function getCorePillars(lang: PublicLang) {
  if (lang === 'en') {
    return [
      {
        index: '01',
        name: 'ICT',
        subtitle: 'Inner Circle Trader',
        body: 'Reads ERL and IRL liquidity sweeps across active sessions. CISD confirmation counts only after candle close.',
      },
      {
        index: '02',
        name: 'MMXM',
        subtitle: 'Market Maker Model',
        body: 'Maps accumulation, manipulation, and distribution phases so entries align with the main directional leg.',
      },
      {
        index: '03',
        name: 'Quarterly Theory',
        subtitle: 'Time Cycle',
        body: 'Aligns time cycles from HTF bias down to LTF entry, focused strictly on active session windows.',
      },
    ]
  }
  return [
    {
      index: '01',
      name: 'ICT',
      subtitle: 'Inner Circle Trader',
      body: 'Membaca liquidity sweep di level ERL dan IRL. Konfirmasi CISD baru dihitung setelah candle close.',
    },
    {
      index: '02',
      name: 'MMXM',
      subtitle: 'Market Maker Model',
      body: 'Memetakan fase accumulation, manipulation, dan distribution supaya entry searah pergerakan utama.',
    },
    {
      index: '03',
      name: 'Quarterly Theory',
      subtitle: 'Time Cycle',
      body: 'Menyelaraskan time cycle dari HTF bias ke LTF entry, fokus di jendela sesi aktif.',
    },
  ]
}

/**
 * LandingPage adalah beranda situs publik Imaginary Liquidity (ilatrading.com).
 *
 * Susunan beranda:
 *  1. Hero Utama (`#hero-band`)
 *  2. Overview & Kurva 4 Tahap (`#cara-kerja`)
 *  3. Storyline Evolusi Metode ILA (`#evolusi-ila`)
 *  4. Pantauan Pasar Terkini
 *  5. Core di Balik ILA (ICT, MMXM, Quarterly Theory)
 *  6. Form Pengajuan Akses Undangan (`#ajukan-akses`) + Disclaimer Risiko
 */
export default function LandingPage() {
  const [lang] = usePublicLang()
  const { hash } = useLocation()
  const curveMetrics = getCurveMetrics(lang)
  const corePillars = getCorePillars(lang)
  const prefersReducedMotion = useReducedMotion() ?? false
  const heroRef = useRef<HTMLElement>(null)
  const { scrollYProgress: heroScroll } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  })
  // Parallax dua lapis di Hero 1: ilustrasi candle bergeser lebih lambat ke bawah,
  // judul melayang halus ke atas agar terasa kedalaman dimensi saat digulir.
  const chartParallaxY = useTransform(heroScroll, [0, 1], [0, 68])
  const chartParallaxScale = useTransform(heroScroll, [0, 1], [1, 1.04])
  const titleParallaxY = useTransform(heroScroll, [0, 1], [0, -38])
  const titleParallaxOpacity = useTransform(heroScroll, [0, 0.85], [1, 0.55])

  const [kurvaRef, kurvaTerlihat] = useInView<HTMLDivElement>()
  const [metrikRef, metrikTerlihat] = useInView<HTMLDivElement>()
  const [coreRef, coreTerlihat] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const kurvaAktif = kurvaTerlihat || prefersReducedMotion
  const metrikAktif = metrikTerlihat || prefersReducedMotion
  const coreAktif = coreTerlihat || prefersReducedMotion
  const { data: status } = useQuery({
    queryKey: ['public', 'status'],
    queryFn: publicContentApi.status,
    staleTime: 30_000,
  })
  const accessMode = resolveAccessMode(status)
  const publicPlansQuery = useQuery({
    queryKey: ['billing', 'plans'],
    queryFn: publicPlanApi.list,
    enabled: accessMode === 'open',
    staleTime: 60_000,
  })
  const hideProTier = (status?.billing_hide_until_days_left ?? 0) > 0
  const discordUrl = status?.social_links?.discord
  const activeLandingPromo =
    accessMode === 'pre_register'
      ? status?.pre_register_promo
      : accessMode === 'open'
        ? status?.launch_promo
        : null
  const promoAudienceBadge =
    accessMode === 'pre_register'
      ? pickLang(lang, 'Pre-Register Only', 'Khusus Pre-Register')
      : accessMode === 'open' && status?.launch_promo
        ? pickLang(lang, 'Launch Promo', 'Promo Peluncuran')
        : undefined
  const publicPlans = (publicPlansQuery.data ?? [])
    .filter((p) => p.code !== 'pioneer' && p.code !== 'ultimate')
    .map((p) => {
      if (hideProTier && p.code === 'basic' && !p.active_promo && activeLandingPromo) {
        return {
          ...p,
          active_promo: {
            code: activeLandingPromo.code,
            badge: activeLandingPromo.badge || pickLang(lang, '1st Month Free', 'Gratis Bulan ke-1'),
            description: activeLandingPromo.description,
            discount_type: 'percent' as const,
            discount_value: 100,
            promo_price_usd_cents: 0,
            allow_free_checkout: true,
            max_redemptions: activeLandingPromo.max_redemptions,
            remaining_quota: activeLandingPromo.remaining_quota,
            ends_at: activeLandingPromo.activation_ends_at ?? { utc: '', wib: '', ny: '' },
            require_discord_link: true,
            require_discord_member: true,
            min_discord_age_days: 0,
          },
        }
      }
      return p
    })

  const primaryCtaHref =
    accessMode === 'invite_only'
      ? '#ajukan-akses'
      : accessMode === 'pre_register'
        ? appUrl('/register?from=preregister')
        : appUrl('/register')
  const primaryCtaLabel =
    accessMode === 'invite_only'
      ? pickLang(lang, 'Request Access', 'Ajukan Akses')
      : accessMode === 'pre_register'
        ? pickLang(lang, 'Pre-Register Now', 'Pre-Register Sekarang')
        : pickLang(lang, 'Get Started', 'Mulai Sekarang')

  useEffect(() => {
    if (hash === '#cara-kerja' || hash === '#ajukan-akses' || hash === '#evolusi-ila') {
      const target = document.getElementById(hash.slice(1))
      if (target) target.scrollIntoView()
    }
  }, [hash])

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      {/* 1 & 2. HERO + OVERVIEW + KURVA: transisi diagonal "/" (kiri-atas gelap -> kanan-bawah lebih cepat terang) */}
      <div
        className="relative overflow-hidden"
        style={{
          background: [
            'radial-gradient(62% 40% at 22% 72%, rgba(245, 245, 247, 0.92) 0%, rgba(245, 245, 247, 0) 100%)',
            'linear-gradient(166deg, #050507 0%, #050507 28%, #18181b 39%, #3f3f46 47%, #71717a 53%, #d4d4d8 61%, #f5f5f7 70%, #f5f5f7 100%)',
          ].join(', '),
        }}
      >
        {/* 1. BAGIAN HERO */}
        <section ref={heroRef} id="hero-band" className="relative text-white">
          {/* Background geometris tema trading yang clean & rapi dengan parallax latar */}
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={
              prefersReducedMotion
                ? undefined
                : { y: chartParallaxY, scale: chartParallaxScale }
            }
          >
            <HeroTradingGeometry className="h-full w-full" active />
          </motion.div>

          <div className="relative mx-auto w-full max-w-6xl px-4 pb-16 pt-28 sm:px-6 sm:pb-24 sm:pt-36">
            {/* Judul utama hero dengan parallax latar depan */}
            <div className="relative mt-6 flex min-h-[190px] flex-col justify-center py-4 sm:mt-10 sm:min-h-[240px]">
              <motion.div
                className="relative z-10 w-full max-w-4xl text-left"
                style={
                  prefersReducedMotion
                    ? undefined
                    : { y: titleParallaxY, opacity: titleParallaxOpacity }
                }
              >
                <h1 className="text-4xl font-semibold leading-[1.06] tracking-tight sm:text-6xl lg:text-[4.5rem]">
                  <span className="text-white">Imaginary Liquidity</span>{' '}
                  <br />
                  <span className="text-white/60">Algorithm</span>
                </h1>
              </motion.div>
            </div>

            {/* Sub-bar horison tipis dengan tombol putih bersih */}
            <div className="relative z-10 mt-12 flex flex-col justify-between gap-6 border-t border-white/15 pt-8 md:mt-16 md:flex-row md:items-end">
              <div className="max-w-xl">
                <p className="text-[15px] leading-relaxed text-zinc-200">
                  {pickLang(
                    lang,
                    'Automated signal radar and direct execution straight to your trading account.',
                    'Radar sinyal dan eksekusi otomatis langsung ke akun trading Anda.',
                  )}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-3">
                <a
                  href={primaryCtaHref}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-white px-5 py-2.5 text-[13px] font-semibold text-[#09090b] shadow-lg shadow-black/30 press hover:bg-zinc-200"
                >
                  {primaryCtaLabel}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <Link
                  to="/fitur"
                  className="inline-flex items-center justify-center rounded-lg border border-white/25 bg-black/35 px-4 py-2.5 text-[13px] font-medium text-white press hover:bg-white/10"
                >
                  {pickLang(lang, 'How It Works', 'Pelajari Cara Kerja')}
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* 2. OVERVIEW + KURVA NAIK TANPA CARD */}
        <section
          id="cara-kerja"
          className="relative z-10 mx-auto w-full max-w-6xl scroll-mt-20 px-4 pb-20 pt-12 sm:px-6 sm:pb-24 sm:pt-16"
        >
          <div className="max-w-2xl space-y-5">
            <h2 className="text-balance text-3xl font-semibold leading-[1.12] tracking-tight text-[#09090b] sm:text-4xl lg:text-[2.75rem]">
              {pickLang(
                lang,
                'Set your risk once. Let the system execute.',
                'Atur risiko sekali. Biar sistem eksekusi.',
              )}
            </h2>
            <p className="max-w-lg text-[14px] leading-relaxed text-[#3f3f46]">
              {pickLang(
                lang,
                'From setup detection to position protection, everything runs strictly to your account rules.',
                'Dari deteksi setup sampai proteksi posisi, semua jalan otomatis sesuai rule akun Anda.',
              )}
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <a
                href={primaryCtaHref}
                className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-5 py-2.5 text-[13px] font-medium text-white press hover:bg-[#27272a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
              >
                {primaryCtaLabel}
              </a>
              <Link
                to="/fitur"
                className="rounded-sm text-[13px] font-medium text-[#18181b] underline underline-offset-4 hover:text-[#52525b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
              >
                {pickLang(lang, 'Explore all features', 'Lihat semua fitur')}
              </Link>
            </div>
          </div>

          {/* Kurva naik melengkung mulus + garis vertikal "|" sejajar tanpa card (desktop).
              Garis dan label baru muncul setelah seksi ini masuk layar, supaya
              pengunjung menyaksikan kurvanya tergambar, bukan menemukannya sudah jadi. */}
          <div ref={kurvaRef} className="relative -mt-6 hidden md:block">
            <MetricsCurveSvg
              className="h-auto w-full"
              active={kurvaTerlihat}
              reducedMotion={prefersReducedMotion}
            />
            {curveMetrics.map((item, i) => (
              <div
                key={item.posClass}
                className={`absolute ${item.posClass} w-[21%] pl-4`}
                style={{
                  opacity: kurvaAktif ? 1 : 0,
                  transform: kurvaAktif ? 'translateY(0)' : 'translateY(8px)',
                  transition: prefersReducedMotion
                    ? 'none'
                    : `opacity var(--motion-enter) var(--ease-out) ${LABEL_DELAY[i]}ms, transform var(--motion-enter) var(--ease-out) ${LABEL_DELAY[i]}ms`,
                }}
              >
                <p className="font-mono text-[11px] font-medium text-[#71717a] tabular-nums">
                  {item.step}
                </p>
                <p className="mt-1 text-2xl font-semibold leading-none tracking-tight text-[#09090b] lg:text-[2rem]">
                  {item.value}
                </p>
                <p className="mt-2 text-[12px] leading-snug text-[#52525b] lg:text-[13px]">
                  {item.label}
                </p>
              </div>
            ))}
          </div>

          {/* Layout metrik bersih tanpa card untuk layar kecil.
              Di layar kecil tidak ada kurva, jadi yang bergiliran hanya angkanya. */}
          <div ref={metrikRef} className="mt-10 grid grid-cols-2 gap-x-6 gap-y-8 md:hidden">
            {curveMetrics.map((item, i) => (
              <div
                key={item.posClass}
                className="border-l border-zinc-300 pl-3.5"
                style={{
                  opacity: metrikAktif ? 1 : 0,
                  transform: metrikAktif ? 'translateY(0)' : 'translateY(8px)',
                  transition: prefersReducedMotion
                    ? 'none'
                    : `opacity var(--motion-enter) var(--ease-out) ${i * 55}ms, transform var(--motion-enter) var(--ease-out) ${i * 55}ms`,
                }}
              >
                <p className="font-mono text-[11px] font-medium text-[#71717a] tabular-nums">
                  {item.step}
                </p>
                <p className="mt-1 text-2xl font-semibold leading-none tracking-tight text-[#09090b]">
                  {item.value}
                </p>
                <p className="mt-2 text-[12px] leading-snug text-[#52525b]">{item.label}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* 3. STORYLINE EVOLUSI METODE ILA (ILA 1.0 -> ILA 2.0 -> ILA 2.1 -> ILA 3.0) */}
      <Timeline />

      {/* 4. PANTAUAN PASAR TERKINI: tiga instrumen utama dengan arah terakhir. */}
      <section className="bg-[#f5f5f7] pb-4 pt-20 sm:pb-6 sm:pt-28">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl space-y-3">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#52525b]">
              {pickLang(lang, 'Market Watch', 'Pantauan Pasar')}
            </p>
            <h2 className="text-balance text-3xl font-semibold leading-[1.12] tracking-tight sm:text-4xl">
              <span className="text-[#09090b]">
                {pickLang(lang, 'Live market bias,', 'Arah pasar terkini,')}
              </span>{' '}
              <span className="text-[#52525b]">
                {pickLang(lang, 'every session.', 'real-time tiap sesi.')}
              </span>
            </h2>
            <p className="text-[14px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Real-time directional updates across major instruments throughout active sessions.',
                'Update arah tren instrumen utama secara real-time sepanjang sesi pasar.',
              )}
            </p>
          </div>

          <div className="mt-8">
            <SignalOverviewGrid />
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-200 pt-6">
            <p className="text-[13px] text-[#71717a]">
              {pickLang(
                lang,
                'Exact trade levels arrive in your dashboard the moment a setup confirms.',
                'Parameter eksekusi lengkap masuk ke dashboard begitu setup terkonfirmasi.',
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href="#ajukan-akses"
                className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-4 py-2 text-[13px] font-medium text-white press hover:bg-[#27272a]"
              >
                {pickLang(lang, 'Request Access', 'Ajukan Akses')}
              </a>
              <Link
                to="/fitur"
                className="text-[13px] font-medium text-[#18181b] underline underline-offset-4 hover:text-[#52525b]"
              >
                {pickLang(lang, 'Explore Features', 'Pelajari Fitur')}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 5 & 6. ZONA OBSIDIAN BERGRADASI: terang -> gelap (Hero 5 & 6) -> memudar kembali ke footer terang.
          Pita gradasi atas & bawah memakai tinggi lega + vertical edge-feathering agar tidak pernah
          meninggalkan garis potong diagonal di lebar layar berapa pun, sekaligus menjaga teks Hero 5 & 6
          tetap di atas #050507 ber-kontras penuh. */}
      <div className="relative bg-[#050507] text-white">
        {/* Transisi masuk: terang (#f5f5f7) -> obsidian (#050507) mulus senada Hero 1 -> 2 */}
        <div
          aria-hidden="true"
          className="pointer-events-none h-24 w-full sm:h-32 lg:h-40"
          style={{
            background: [
              'linear-gradient(to bottom, #f5f5f7 0%, rgba(245, 245, 247, 0.92) 8%, rgba(245, 245, 247, 0.45) 20%, rgba(245, 245, 247, 0) 38%)',
              'linear-gradient(to top, #050507 0%, rgba(5, 5, 7, 0.92) 8%, rgba(5, 5, 7, 0.45) 20%, rgba(5, 5, 7, 0) 38%)',
              'radial-gradient(65% 58% at 18% 26%, rgba(245, 245, 247, 0.85) 0%, rgba(245, 245, 247, 0) 100%)',
              'radial-gradient(65% 58% at 82% 76%, rgba(5, 5, 7, 0.85) 0%, rgba(5, 5, 7, 0) 100%)',
              'linear-gradient(173deg, #f5f5f7 0%, #f5f5f7 16%, #e4e4e7 28%, #a1a1aa 43%, #52525b 58%, #27272a 71%, #111114 82%, #050507 91%, #050507 100%)',
            ].join(', '),
          }}
        />

        {/* Pembungkus zona gelap Hero 5 & 6 agar navbar otomatis beralih gelap saat melewatinya */}
        <div id="dark-cta-band">
          {/* 5. CORE DI BALIK ILA (ICT, MMXM, Quarterly Theory) */}
          <section ref={coreRef} className="relative z-10 pb-10 pt-2 sm:pb-16 sm:pt-6">
            <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
              <div
                className="grid gap-6 lg:grid-cols-12 lg:items-end"
                style={{
                  opacity: coreAktif ? 1 : 0,
                  transform: coreAktif ? 'translateY(0)' : 'translateY(12px)',
                  transition: prefersReducedMotion
                    ? 'none'
                    : 'opacity 320ms var(--ease-out), transform 320ms var(--ease-out)',
                }}
              >
                <div className="lg:col-span-5">
                  <h2 className="text-balance text-3xl font-semibold leading-[1.1] tracking-tight text-white sm:text-4xl">
                    {pickLang(lang, 'The core behind ILA.', 'Core di balik ILA.')}
                  </h2>
                </div>
                <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end lg:col-span-7">
                  <p className="max-w-md text-[14.5px] leading-relaxed text-zinc-300">
                    {pickLang(
                      lang,
                      'ILA reads price direction and timing through ICT, MMXM, and Quarterly Theory.',
                      'ILA membaca arah harga dan momen entry lewat ICT, MMXM, dan Quarterly Theory.',
                    )}
                  </p>
                  <Link
                    to="/fitur"
                    className="inline-flex shrink-0 items-center justify-center rounded-lg bg-white px-4 py-2.5 text-[13px] font-semibold text-[#09090b] press hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#050507]"
                  >
                    {pickLang(lang, 'Explore Features', 'Pelajari Fitur')}
                  </Link>
                </div>
              </div>

              <div className="mt-12 grid gap-8 md:grid-cols-3 lg:gap-10">
                {corePillars.map((pillar, i) => (
                  <div key={pillar.name} className="relative pt-6">
                    {/* Garis hairline menyapu dari kiri ke kanan saat seksi masuk layar */}
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-px origin-left bg-white/20"
                      style={{
                        transform: coreAktif ? 'scaleX(1)' : 'scaleX(0)',
                        transition: prefersReducedMotion
                          ? 'none'
                          : `transform 480ms var(--ease-out) ${60 + i * 70}ms`,
                      }}
                    />
                    <div
                      style={{
                        opacity: coreAktif ? 1 : 0,
                        transform: coreAktif ? 'translateY(0)' : 'translateY(12px)',
                        transition: prefersReducedMotion
                          ? 'none'
                          : `opacity 320ms var(--ease-out) ${90 + i * 70}ms, transform 320ms var(--ease-out) ${90 + i * 70}ms`,
                      }}
                    >
                      <div className="flex items-baseline gap-2.5 text-[12px] text-zinc-400">
                        <span className="font-mono tabular-nums text-zinc-500">{pillar.index}</span>
                        <span>{pillar.subtitle}</span>
                      </div>
                      <h3 className="mt-2.5 text-[19px] font-semibold tracking-tight text-white">
                        {pillar.name}
                      </h3>
                      <p className="mt-3 text-[14px] leading-relaxed text-zinc-300">
                        {pillar.body}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

        {/* 6. CTA AKHIR: otomatis menyesuaikan mode akses (invite_only | pre_register | open) */}
        {accessMode === 'invite_only' ? (
          <InviteRequestSection
            socialLinks={status?.social_links}
            turnstileSiteKey={status?.turnstile_site_key}
          />
        ) : accessMode === 'pre_register' ? (
          <PreRegisterSection
            launchAt={status?.launch_at}
            promo={status?.pre_register_promo}
            socialLinks={status?.social_links}
          />
        ) : (
          <section
            id="paket-harga"
            className="relative z-10 mx-auto w-full max-w-6xl scroll-mt-24 px-4 pb-16 pt-16 sm:px-6 sm:pb-24 sm:pt-24"
          >
            <div className="border-t border-white/10 pt-14 sm:pt-16">
              <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
                <div className="max-w-2xl space-y-3">
                  <h2 className="text-balance text-3xl font-semibold leading-[1.08] tracking-tight text-white sm:text-4xl lg:text-[2.75rem]">
                    {pickLang(
                      lang,
                      'Pick a plan that fits your accounts.',
                      'Pilih paket sesuai jumlah akun Anda.',
                    )}
                  </h2>
                  <p className="text-[14.5px] leading-relaxed text-zinc-300">
                    {pickLang(
                      lang,
                      'Start on Free to monitor signals, or choose Plus and Pro for direct execution on your trading accounts.',
                      'Mulai dari Free untuk memantau sinyal, atau pilih Plus dan Pro untuk eksekusi langsung ke Akun Trading Anda.',
                    )}
                  </p>
                </div>
                <Link
                  to="/harga"
                  className="group inline-flex h-10 shrink-0 items-center justify-center gap-2 self-start rounded-xl border border-white/20 bg-white/[0.07] px-4 text-[13px] font-semibold text-white transition-[background-color,border-color,transform] duration-150 hover:border-white/35 hover:bg-white/[0.13] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 motion-reduce:transition-none motion-reduce:transform-none md:self-end"
                >
                  <span>{pickLang(lang, 'Compare all plans', 'Bandingkan semua paket')}</span>
                  <ArrowRight
                    className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:transform-none"
                    aria-hidden="true"
                  />
                </Link>
              </div>
              <div className="mt-10">
                {publicPlans.length > 0 ? (
                  <PricingCardGrid
                    plans={publicPlans}
                    mode="public"
                    surface="dark"
                    lang={lang}
                    hideProTier={hideProTier}
                    promoAudienceBadge={promoAudienceBadge}
                    hideRenewalSubtext={hideProTier}
                    discordUrl={discordUrl}
                  />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.1] bg-[#0c0c0f] p-6">
                    <p className="text-sm text-zinc-300">
                      {pickLang(
                        lang,
                        'Create an account to view available subscription plans.',
                        'Buat akun untuk melihat seluruh pilihan paket langganan.',
                      )}
                    </p>
                    <a
                      href={appUrl('/register')}
                      className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-semibold text-[#09090b] transition-[background-color,transform] duration-150 hover:bg-zinc-200 active:scale-[0.97]"
                    >
                      {pickLang(lang, 'Get Started', 'Mulai Sekarang')}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}
        </div>

        {/* Transisi keluar: obsidian (#050507) -> terang (#f5f5f7) menyatu mulus ke footer */}
        <div
          aria-hidden="true"
          className="pointer-events-none h-24 w-full sm:h-32 lg:h-40"
          style={{
            background: [
              'linear-gradient(to bottom, #050507 0%, rgba(5, 5, 7, 0.92) 8%, rgba(5, 5, 7, 0.45) 20%, rgba(5, 5, 7, 0) 38%)',
              'linear-gradient(to top, #f5f5f7 0%, rgba(245, 245, 247, 0.92) 8%, rgba(245, 245, 247, 0.45) 20%, rgba(245, 245, 247, 0) 38%)',
              'radial-gradient(65% 58% at 18% 24%, rgba(5, 5, 7, 0.85) 0%, rgba(5, 5, 7, 0) 100%)',
              'radial-gradient(65% 58% at 82% 74%, rgba(245, 245, 247, 0.85) 0%, rgba(245, 245, 247, 0) 100%)',
              'linear-gradient(173deg, #050507 0%, #050507 14%, #111114 25%, #27272a 37%, #52525b 50%, #a1a1aa 64%, #e4e4e7 78%, #f5f5f7 89%, #f5f5f7 100%)',
            ].join(', '),
          }}
        />
      </div>
    </div>
  )
}
