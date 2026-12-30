'use client'

import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { Link, useLocation } from '@/lib/router-compat'
import { appUrl } from '@/lib/app-links'
import Timeline from '@/components/ui/timeline'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { publicPlanApi } from '@/lib/admin-api'
import { pickLang, usePublicLang, type PublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { resolveAccessMode } from '@/lib/use-invite-only'
import { HeroPhoneSimulation } from './components/HeroPhoneSimulation'
import { HeroTradingGeometry } from './components/LandingArtwork'
import { InviteRequestSection } from './components/InviteRequestSection'
import { PreRegisterSection } from './components/PreRegisterSection'
import { SignalOverviewGrid } from './components/SignalOverviewGrid'
import { useInView } from './components/use-in-view'

function getServiceOverview(lang: PublicLang) {
  if (lang === 'en') {
    return [
      {
        index: '01',
        name: 'ILA Signal',
        summary: 'Automated market signals',
        body: 'Skip watching charts all day. When a setup on Forex, Gold, Indices, or Crypto is ready, entry, SL, and TP go straight to your dashboard and Telegram.',
        href: '/fitur#ila-signal',
        cta: 'Explore ILA Signal',
      },
      {
        index: '02',
        name: 'ILA Auto Trade',
        summary: 'Direct execution to MT5',
        body: 'Orders go straight to your MT5 trading account with no manual clicks. Lot size and daily loss limits follow your own risk rules.',
        href: '/fitur#ila-auto-trade',
        cta: 'Explore ILA Auto Trade',
      },
      {
        index: '03',
        name: 'ILA AI',
        summary: 'Chart & risk assistant',
        body: 'Unsure before an entry? Ask ILA AI to check liquidity zones, market structure, or safe lot size in seconds.',
        href: '/fitur#ila-ai',
        cta: 'Explore ILA AI',
      },
    ]
  }
  return [
    {
      index: '01',
      name: 'ILA Signal',
      summary: 'Sinyal pasar otomatis',
      body: 'Tidak perlu mantengin chart seharian. Begitu setup Forex, Gold, Indices, atau Crypto siap, sinyal lengkap dengan entry, SL, dan TP langsung masuk ke dashboard dan Telegram.',
      href: '/fitur#ila-signal',
      cta: 'Pelajari ILA Signal',
    },
    {
      index: '02',
      name: 'ILA Auto Trade',
      summary: 'Eksekusi otomatis ke MT5',
      body: 'Order langsung masuk ke Akun Trading MT5 kamu tanpa perlu klik manual. Lot dan batas rugi harian dihitung otomatis sesuai aturan risiko kamu.',
      href: '/fitur#ila-auto-trade',
      cta: 'Pelajari ILA Auto Trade',
    },
    {
      index: '03',
      name: 'ILA AI',
      summary: 'Asisten analisis chart & risiko',
      body: 'Ragu sebelum entry? Tanya ILA AI untuk cek area liquidity, arah market structure, atau hitung lot aman dalam hitungan detik.',
      href: '/fitur#ila-ai',
      cta: 'Pelajari ILA AI',
    },
  ]
}

function getCorePillars(lang: PublicLang) {
  if (lang === 'en') {
    return [
      {
        index: '01',
        name: 'ICT',
        subtitle: 'Inner Circle Trader',
        body: 'A price action framework focused on liquidity sweeps, price imbalances, and market structure shifts across active sessions. It highlights where institutional orders gather before a decisive move.',
      },
      {
        index: '02',
        name: 'MMXM',
        subtitle: 'Market Maker Model',
        body: 'A structural map of price delivery across accumulation, manipulation, and distribution phases. Reading each phase keeps execution aligned with the main directional leg.',
      },
      {
        index: '03',
        name: 'Quarterly Theory',
        subtitle: 'Time Cycle',
        body: 'A time-based framework that divides trading sessions and periods into four repeating quarters. It maps when price tends to consolidate, sweep liquidity, and expand into the primary move.',
      },
    ]
  }
  return [
    {
      index: '01',
      name: 'ICT',
      subtitle: 'Inner Circle Trader',
      body: 'Kerangka baca harga yang fokus pada pergerakan liquidity, imbalance, dan perubahan market structure di sesi aktif. Metode ini membantu melihat area tempat order besar terkumpul sebelum harga bergerak kuat.',
    },
    {
      index: '02',
      name: 'MMXM',
      subtitle: 'Market Maker Model',
      body: 'Peta siklus pergerakan harga dari fase accumulation, manipulation, sampai distribution. Dengan membaca tiap fasenya, posisi diselaraskan mengikuti dorongan arah utama pasar.',
    },
    {
      index: '03',
      name: 'Quarterly Theory',
      subtitle: 'Time Cycle',
      body: 'Pendekatan berbasis waktu yang membagi sesi dan periode perdagangan ke dalam empat kuartal berulang. Kerangka ini memetakan kapan pasar cenderung konsolidasi, memicu jebakan harga, lalu membentuk pergerakan utama.',
    },
  ]
}

/**
 * LandingPage adalah beranda situs publik Imaginary Liquidity (ilatrading.com).
 *
 * Susunan beranda:
 *  1. Hero Utama (`#hero-band`) + Simulasi Ponsel Desktop
 *  2. Overview 3 Layanan Inti (`#cara-kerja`)
 *  3. Daftar Paket & Harga (`#paket-harga`, saat mode akses open)
 *  4. Storyline Riset & Evolusi ILA (`#evolusi-ila`)
 *  5. Core di Balik ILA (`#dark-cta-band`: ICT, MMXM, Quarterly Theory)
 *  6. Pantauan Arah Pasar (`#arah-pasar`)
 *  7. Closing CTA Pendaftaran
 */
export default function LandingPage() {
  const [lang] = usePublicLang()
  const { hash } = useLocation()
  const serviceOverview = getServiceOverview(lang)
  const corePillars = getCorePillars(lang)
  const prefersReducedMotion = useReducedMotion() ?? false
  const heroRef = useRef<HTMLElement>(null)
  const { scrollYProgress: heroScroll } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  })
  const chartParallaxY = useTransform(heroScroll, [0, 1], [0, 56])
  const chartParallaxScale = useTransform(heroScroll, [0, 1], [1, 1.04])

  const [servicesRef, servicesTerlihat] = useInView<HTMLElement>({ margin: '0px 0px -60px 0px' })
  const [coreRef, coreTerlihat] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const servicesAktif = servicesTerlihat || prefersReducedMotion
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
        : pickLang(lang, 'Start Free', 'Mulai Gratis')

  useEffect(() => {
    if (
      hash === '#cara-kerja' ||
      hash === '#paket-harga' ||
      hash === '#ajukan-akses' ||
      hash === '#evolusi-ila' ||
      hash === '#arah-pasar'
    ) {
      const target = document.getElementById(hash.slice(1))
      if (target) target.scrollIntoView()
    }
  }, [hash])

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      {/* 1. HERO UTAMA (Obsidian penuh agar teks dan simulasi ponsel selalu ber-kontras bersih) */}
      <div className="relative overflow-hidden bg-[#050507] text-white">
        <section ref={heroRef} id="hero-band" className="relative">
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={
              prefersReducedMotion
                ? undefined
                : { y: chartParallaxY, scale: chartParallaxScale }
            }
          >
            <HeroTradingGeometry className="h-full w-full opacity-75" active />
          </motion.div>

          <div className="relative mx-auto w-full max-w-[1360px] px-4 pb-16 pt-28 sm:px-6 sm:pb-24 sm:pt-28 lg:pb-12 lg:pt-24">
            <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-10">
              <div className="lg:col-span-7">
                <p className="text-[13px] font-medium tracking-tight text-zinc-400">
                  Imaginary Liquidity
                </p>
                <h1 className="mt-4 max-w-3xl text-balance text-4xl font-semibold leading-[1.06] tracking-tight text-white sm:text-5xl lg:text-[3.75rem]">
                  {pickLang(
                    lang,
                    'Signals, auto trade, and AI for trading.',
                    'Platform sinyal, auto trade, dan AI untuk trading.',
                  )}
                </h1>
                <p className="mt-6 max-w-xl text-[15.5px] leading-relaxed text-zinc-300 sm:text-[16px]">
                  {pickLang(
                    lang,
                    'Get clear daily signals, automate orders to MT5, and ask AI about any chart. All in one platform.',
                    'Dapat sinyal harian yang jelas, eksekusi order otomatis ke MT5, dan tanya AI soal chart kapan saja. Semua di satu platform.',
                  )}
                </p>
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <a
                    href={primaryCtaHref}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-white px-5 py-2.5 text-[13.5px] font-semibold text-[#09090b] shadow-lg shadow-black/30 press hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#050507]"
                  >
                    {primaryCtaLabel}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                  <Link
                    to="/fitur"
                    className="inline-flex items-center justify-center rounded-lg border border-white/25 bg-black/35 px-4 py-2.5 text-[13.5px] font-medium text-white press hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#050507]"
                  >
                    {pickLang(lang, 'Explore Features', 'Lihat Fitur')}
                  </Link>
                </div>
              </div>

              {/* Simulasi ponsel khusus desktop: ILA Signal -> Auto Trade -> ILA AI */}
              <div className="hidden lg:col-span-5 lg:-mt-2 lg:block">
                <HeroPhoneSimulation lang={lang} reducedMotion={prefersReducedMotion} />
              </div>
            </div>
          </div>
        </section>

        {/* Transisi keluar Hero 1: obsidian (#050507) -> terang (#f5f5f7) */}
        <div
          aria-hidden="true"
          className="pointer-events-none h-24 w-full sm:h-32 lg:h-36"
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

      {/* 2. OVERVIEW 3 LAYANAN INTI (Editorial Hairline Strip tanpa card berat) */}
      <section
        ref={servicesRef}
        id="cara-kerja"
        className="mx-auto w-full max-w-[1360px] scroll-mt-20 px-4 pb-16 pt-10 sm:px-6 sm:pb-24 sm:pt-14"
      >
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl space-y-3">
            <h2 className="text-balance text-3xl font-semibold leading-[1.1] tracking-tight text-[#09090b] sm:text-4xl lg:text-[2.5rem]">
              {pickLang(
                lang,
                'Everything you need to trade, in one platform.',
                'Semua yang kamu butuh untuk trading, di satu platform.',
              )}
            </h2>
            <p className="max-w-xl text-[14.5px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Find setups, send orders to your broker, and double-check charts without switching apps.',
                'Dari cari peluang, kirim order ke broker, sampai cek ulang chart, tidak perlu pindah-pindah aplikasi.',
              )}
            </p>
          </div>
          <Link
            to="/fitur"
            className="group inline-flex shrink-0 items-center gap-1.5 self-start text-[13.5px] font-medium text-[#09090b] underline decoration-zinc-300 underline-offset-4 transition-colors hover:decoration-[#09090b] md:self-end"
          >
            <span>{pickLang(lang, 'Explore all features', 'Lihat semua fitur')}</span>
            <ArrowRight
              className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:transform-none"
              aria-hidden="true"
            />
          </Link>
        </div>

        <div className="mt-12 grid gap-10 md:grid-cols-3 lg:gap-12">
          {serviceOverview.map((item, i) => (
            <div
              key={item.name}
              className="flex flex-col justify-between border-t border-zinc-300/90 pt-6"
              style={{
                opacity: servicesAktif ? 1 : 0,
                transform: servicesAktif ? 'translateY(0)' : 'translateY(10px)',
                transition: prefersReducedMotion
                  ? 'none'
                  : `opacity 320ms var(--ease-out) ${i * 70}ms, transform 320ms var(--ease-out) ${i * 70}ms`,
              }}
            >
              <div>
                <div className="flex items-baseline gap-2.5 text-[12px] text-[#71717a]">
                  <span className="font-mono tabular-nums text-[#71717a]">{item.index}</span>
                  <span>{item.summary}</span>
                </div>
                <h3 className="mt-2.5 text-[21px] font-semibold tracking-tight text-[#09090b]">
                  {item.name}
                </h3>
                <p className="mt-3 text-[14px] leading-relaxed text-[#52525b]">{item.body}</p>
              </div>
              <div className="mt-6">
                <Link
                  to={item.href}
                  className="group inline-flex items-center gap-1 text-[13px] font-medium text-[#09090b] hover:text-[#3f3f46]"
                >
                  <span>{item.cta}</span>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:transform-none"
                    aria-hidden="true"
                  />
                </Link>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 3. DAFTAR PAKET & HARGA (dinaikkan ke posisi 3 saat akses publik terbuka) */}
      {accessMode === 'open' && (
        <section
          id="paket-harga"
          className="mx-auto w-full max-w-[1360px] scroll-mt-24 px-4 pb-20 pt-4 sm:px-6 sm:pb-24"
        >
          <div className="border-t border-zinc-200/90 pt-14 sm:pt-16">
            <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
              <div className="max-w-2xl space-y-3">
                <h2 className="text-balance text-3xl font-semibold leading-[1.08] tracking-tight text-[#09090b] sm:text-4xl lg:text-[2.5rem]">
                  {pickLang(
                    lang,
                    'Start free. Upgrade when you need auto trade.',
                    'Mulai gratis. Upgrade saat butuh auto trade.',
                  )}
                </h2>
                <p className="text-[14.5px] leading-relaxed text-[#52525b]">
                  {pickLang(
                    lang,
                    'Follow daily signals for free on the Free plan. Move to Plus or Pro anytime to automate up to 10 trading accounts.',
                    'Coba sinyal harian gratis di paket Free. Pindah ke Plus atau Pro kapan pun kamu siap jalankan eksekusi otomatis hingga 10 Akun Trading.',
                  )}
                </p>
              </div>
              <Link
                to="/harga"
                className="group inline-flex h-10 shrink-0 items-center justify-center gap-2 self-start rounded-xl border border-zinc-300 bg-white px-4 text-[13px] font-semibold text-[#09090b] transition-[background-color,border-color,transform] duration-150 hover:border-zinc-400 hover:bg-zinc-50 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b]/40 motion-reduce:transition-none motion-reduce:transform-none md:self-end"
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
                  surface="light"
                  lang={lang}
                  hideProTier={hideProTier}
                  promoAudienceBadge={promoAudienceBadge}
                  hideRenewalSubtext={hideProTier}
                  discordUrl={discordUrl}
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-6">
                  <p className="text-sm text-[#52525b]">
                    {pickLang(
                      lang,
                      'Create an account to view available subscription plans.',
                      'Buat akun untuk melihat seluruh pilihan paket langganan.',
                    )}
                  </p>
                  <a
                    href={appUrl('/register')}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#09090b] px-4 py-2.5 text-xs font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-[#27272a] active:scale-[0.97]"
                  >
                    {pickLang(lang, 'Start Free', 'Mulai Gratis')}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 4. STORYLINE RISET & EVOLUSI METODE ILA */}
      <Timeline />

      {/* 5. ZONA OBSIDIAN: CORE DI BALIK ILA (+ form akses khusus bila mode belum open) */}
      <div className="relative bg-[#050507] text-white">
        {/* Transisi masuk: terang (#f5f5f7) -> obsidian (#050507) */}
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

        {/* Pembungkus zona gelap agar navbar otomatis beralih gelap saat melewatinya */}
        <div id="dark-cta-band">
          <section ref={coreRef} className="relative z-10 pb-16 pt-2 sm:pb-24 sm:pt-6">
            <div className="mx-auto w-full max-w-[1360px] px-4 sm:px-6">
              <div
                className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"
                style={{
                  opacity: coreAktif ? 1 : 0,
                  transform: coreAktif ? 'translateY(0)' : 'translateY(12px)',
                  transition: prefersReducedMotion
                    ? 'none'
                    : 'opacity 320ms var(--ease-out), transform 320ms var(--ease-out)',
                }}
              >
                <h2 className="text-balance text-3xl font-semibold leading-[1.1] tracking-tight text-white sm:text-4xl">
                  {pickLang(lang, 'The core behind ILA.', 'Core di balik ILA.')}
                </h2>
                <Link
                  to="/fitur"
                  className="inline-flex shrink-0 items-center justify-center self-start rounded-lg bg-white px-4 py-2.5 text-[13px] font-semibold text-[#09090b] press hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#050507] sm:self-end"
                >
                  {pickLang(lang, 'Explore Features', 'Pelajari Fitur')}
                </Link>
              </div>

              <div className="mt-12 grid gap-8 md:grid-cols-3 lg:gap-12">
                {corePillars.map((pillar, i) => (
                  <div key={pillar.name} className="relative pt-6">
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

          {accessMode === 'invite_only' && (
            <InviteRequestSection
              socialLinks={status?.social_links}
              turnstileSiteKey={status?.turnstile_site_key}
            />
          )}
          {accessMode === 'pre_register' && (
            <PreRegisterSection
              launchAt={status?.launch_at}
              promo={status?.pre_register_promo}
              socialLinks={status?.social_links}
            />
          )}
        </div>

        {/* Transisi keluar: obsidian (#050507) -> terang (#f5f5f7) */}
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

      {/* 6. PANTAUAN ARAH PASAR (ILA 2.0 Daily Cycle) */}
      <section id="arah-pasar" className="bg-[#f5f5f7] pb-20 pt-8 sm:pb-24 sm:pt-12">
        <div className="mx-auto w-full max-w-[1360px] px-4 sm:px-6">
          <div className="max-w-2xl space-y-2.5">
            <h2 className="text-balance text-3xl font-semibold leading-[1.12] tracking-tight text-[#09090b] sm:text-4xl">
              {pickLang(lang, "Today's market direction", 'Arah pasar hari ini')}
            </h2>
            <p className="text-[14.5px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Latest directional bias on XAUUSD, EURUSD, and NAS100 from ILA 2.0 Daily Cycle.',
                'Bias terbaru untuk XAUUSD, EURUSD, dan NAS100 dari ILA 2.0 Daily Cycle.',
              )}
            </p>
          </div>

          <div className="mt-8">
            <SignalOverviewGrid />
          </div>
        </div>
      </section>

      {/* 7. CLOSING CTA */}
      <section className="border-t border-zinc-200/80 bg-white">
        <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-6 px-4 py-16 sm:px-6 sm:py-20 md:flex-row md:items-center md:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <h2 className="text-balance text-2xl font-semibold leading-[1.15] tracking-tight text-[#09090b] sm:text-3xl">
              {pickLang(lang, 'Try ILA for free today.', 'Coba ILA gratis sekarang.')}
            </h2>
            <p className="text-[14.5px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Sign up in a minute to follow daily signals. Connect your MT5 trading account whenever you are ready.',
                'Daftar dalam 1 menit untuk pantau sinyal harian. Hubungkan Akun Trading MT5 kamu nanti saat sudah siap.',
              )}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <a
              href={primaryCtaHref}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#09090b] px-5 py-2.5 text-[13.5px] font-semibold text-white press hover:bg-[#27272a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
            >
              {primaryCtaLabel}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            {accessMode === 'open' ? (
              <Link
                to="/harga"
                className="inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-[13.5px] font-medium text-[#09090b] press hover:bg-zinc-50"
              >
                {pickLang(lang, 'View Pricing', 'Lihat Harga')}
              </Link>
            ) : (
              <Link
                to="/fitur"
                className="inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-[13.5px] font-medium text-[#09090b] press hover:bg-zinc-50"
              >
                {pickLang(lang, 'Explore Features', 'Pelajari Fitur')}
              </Link>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
