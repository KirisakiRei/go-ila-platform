'use client'

import { type CSSProperties, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useReducedMotion } from 'framer-motion'
import { ArrowRight, ArrowUpRight, Check, Minus } from 'lucide-react'
import { Link } from '@/lib/router-compat'
import { pickLang, usePublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { resolveAccessMode } from '@/lib/use-invite-only'
import { PublicRiskDisclaimer } from './components/PublicRiskDisclaimer'
import { ActionLink } from './components/PublicSections'
import { useInView } from './components/use-in-view'
import { pageTitle } from './lib/page-title'

/**
 * AboutPage menampilkan profil perusahaan Imaginary Liquidity (ILA) bergaya
 * editorial: pengenalan produk, alasan dibangun, ekosistem utama, batas tegas
 * peran platform, identitas resmi, dan disclaimer risiko standar.
 */
export default function AboutPage() {
  const [lang] = usePublicLang()
  const prefersReducedMotion = useReducedMotion() ?? false

  const { data: status } = useQuery({
    queryKey: ['public', 'status'],
    queryFn: publicContentApi.status,
    staleTime: 30_000,
  })
  const accessMode = resolveAccessMode(status)
  const inviteOnly = accessMode === 'invite_only'
  const discordUrl = status?.social_links?.discord?.trim() || undefined

  const [storyRef, storyInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [ecosystemRef, ecosystemInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [principlesRef, principlesInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [identityRef, identityInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })

  const storyVisible = storyInView || prefersReducedMotion
  const ecosystemVisible = ecosystemInView || prefersReducedMotion
  const principlesVisible = principlesInView || prefersReducedMotion
  const identityVisible = identityInView || prefersReducedMotion

  useEffect(() => {
    document.title = `${pageTitle('tentang', lang)} | Imaginary Liquidity`
  }, [lang])

  const revealStyle = (visible: boolean, delayMs = 0): CSSProperties => {
    if (prefersReducedMotion) {
      return {
        opacity: visible ? 1 : 0,
        transform: 'translateY(0)',
        transition: 'opacity 180ms ease',
      }
    }
    return {
      opacity: visible ? 1 : 0,
      transform: visible ? 'translateY(0)' : 'translateY(8px)',
      transition: `opacity var(--motion-enter) var(--ease-out) ${delayMs}ms, transform var(--motion-enter) var(--ease-out) ${delayMs}ms`,
    }
  }

  const facts = [
    {
      label: pickLang(lang, 'Based in', 'Berbasis di'),
      value: 'Indonesia',
    },
    {
      label: pickLang(lang, 'Fund custody', 'Kendali dana'),
      value: pickLang(lang, '100% at your broker', '100% di brokermu'),
    },
    {
      label: pickLang(lang, 'Core platform', 'Tiga pilar produk'),
      value: 'ILA Signal, Auto Trade & AI',
    },
    {
      label: pickLang(lang, 'Active channels', 'Saluran aktif'),
      value: 'Dashboard, Telegram & Discord',
    },
  ]

  const ecosystemItems = [
    {
      name: 'ILA Signal',
      description: pickLang(
        lang,
        'Monitors up to 30 pairs across Asia, London, and New York using ILA 2.0 and ILA 3.0 strategies. Every setup publishes after candle close with Entry, Stop Loss, Take Profit, and Risk-to-Reward levels.',
        'Memantau hingga 30 pair lintas sesi Asia, London, dan New York dengan strategi ILA 2.0 dan ILA 3.0. Setiap sinyal muncul setelah konfirmasi candle close, lengkap dengan Entry, Stop Loss, Take Profit, dan rasio RR.',
      ),
    },
    {
      name: 'ILA Auto Trade',
      description: pickLang(
        lang,
        'Connects your dashboard to MT5 trading accounts through MT5 EA, Windows Desktop, or Android. Run full Auto or 1-tap Telegram confirmation, backed by Auto Position Management.',
        'Menghubungkan dashboard ke Akun Trading MT5 lewat MT5 EA, Desktop Windows, atau Android. Kamu bebas pilih mode Auto penuh atau konfirmasi 1 klik di Telegram, lengkap dengan Auto Position Management.',
      ),
    },
    {
      name: 'ILA AI',
      description: pickLang(
        lang,
        'An on-demand market assistant available privately inside your dashboard and inside our Discord community. Ask about session context, setup validity, or lot sizing whenever you need a second look.',
        'Asisten analisis pasar yang tersedia di Private ILA AI (dashboard) maupun Discord ILA AI. Kamu bisa tanyakan konteks sesi, validitas setup, atau hitung ukuran lot kapan saja.',
      ),
    },
    {
      name: pickLang(lang, 'Community & Education', 'Komunitas & Edukasi'),
      description: pickLang(
        lang,
        'Monthly Live Education and regular Live Trade sessions with the ILA team on Discord, built so you understand how the structure works instead of following alerts blindly.',
        'Sesi Live Education bulanan dan Live Trade rutin bersama tim ILA di Discord, supaya kamu paham cara kerja struktur pasarnya dan bukan sekadar ikut sinyal mentah.',
      ),
    },
  ]

  const whatWeDo = [
    pickLang(
      lang,
      'Build transparent analysis, execution, and journaling software for structured traders.',
      'Membangun perangkat lunak analisis sinyal, eksekusi, dan jurnal trading yang transparan.',
    ),
    pickLang(
      lang,
      'Route orders through local connectors on your own device or VPS so control stays in your hands.',
      'Menjalankan eksekusi lewat konektor lokal di perangkat atau VPS kamu, sehingga kendali penuh tetap di tanganmu.',
    ),
    pickLang(
      lang,
      'Use account and connection credentials strictly to run the services you turn on.',
      'Menggunakan data akun dan kredensial koneksi semata-mata untuk menjalankan layanan yang kamu aktifkan.',
    ),
    pickLang(
      lang,
      'Log every filled trade and missed signal honestly so you can review performance with real data.',
      'Mencatat setiap transaksi masuk maupun sinyal yang terlewat apa adanya untuk bahan evaluasi yang objektif.',
    ),
  ]

  const whatWeNeverDo = [
    pickLang(
      lang,
      'Never hold, pool, or manage your funds, and never request withdrawal access at your broker.',
      'Tidak pernah menampung, mengelola, atau meminta akses tarik dana. Dana kamu tetap 100% di broker atas namamu sendiri.',
    ),
    pickLang(
      lang,
      'Never promise guaranteed profits, fixed returns, or risk-free trading results.',
      'Tidak pernah menjanjikan keuntungan pasti, profit tetap, atau hasil trading bebas risiko.',
    ),
    pickLang(
      lang,
      'Never force a late order when your device is offline or price has already moved away.',
      'Tidak pernah memaksa order masuk saat perangkatmu offline atau harga sudah jauh terlewat.',
    ),
    pickLang(
      lang,
      'Never sell or share your personal data and account records with third parties.',
      'Tidak pernah menjual atau membagikan data pribadi maupun riwayat akunmu ke pihak ketiga.',
    ),
  ]

  const legalLinks = [
    {
      to: '/legal/tos',
      label: pickLang(lang, 'Terms of Service', 'Syarat & Ketentuan'),
    },
    {
      to: '/legal/privacy',
      label: pickLang(lang, 'Privacy Policy', 'Kebijakan Privasi'),
    },
    {
      to: '/legal/risk',
      label: pickLang(lang, 'Trading Risk Disclaimer', 'Disclaimer Risiko Trading'),
    },
    {
      to: '/legal/refund',
      label: pickLang(lang, 'Refund Policy', 'Kebijakan Pengembalian Dana'),
    },
  ]

  const renderPrimaryActions = () =>
    inviteOnly ? (
      <>
        <ActionLink
          href="/#ajukan-akses"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'Request Access', 'Ajukan Akses')}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </ActionLink>
        <ActionLink
          href="/fitur"
          variant="secondary"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'Explore Features', 'Jelajahi Fitur')}
        </ActionLink>
      </>
    ) : accessMode === 'pre_register' ? (
      <>
        <ActionLink
          href="/app/register?from=preregister"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'Pre-Register Now', 'Pre-Register Sekarang')}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </ActionLink>
        <ActionLink
          href="/fitur"
          variant="secondary"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'Explore Features', 'Jelajahi Fitur')}
        </ActionLink>
      </>
    ) : (
      <>
        <ActionLink
          href="/app/register"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'Start Free', 'Mulai Gratis')}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </ActionLink>
        <ActionLink
          href="/fitur"
          variant="secondary"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'Explore Features', 'Jelajahi Fitur')}
        </ActionLink>
      </>
    )

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      {/* 1. HERO EDITORIAL — APA ITU IMAGINARY LIQUIDITY */}
      <header className="relative overflow-hidden border-b border-zinc-200/80">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            background:
              'radial-gradient(60% 50% at 78% 10%, rgba(255,255,255,0.95) 0%, rgba(245,245,247,0) 72%)',
          }}
        />
        <div className="relative mx-auto w-full max-w-[1360px] px-4 pb-14 pt-14 sm:px-6 sm:pb-20 sm:pt-20 lg:px-10 lg:pt-24">
          <div className="max-w-3xl">
            <h1 className="text-[36px] font-semibold leading-[1.06] tracking-[-0.035em] text-[#09090b] sm:text-[48px] lg:text-[58px]">
              {pickLang(
                lang,
                'What is Imaginary Liquidity?',
                'Apa itu Imaginary Liquidity?',
              )}
            </h1>
            <p className="mt-5 max-w-2xl text-[16.5px] leading-relaxed text-[#52525b] sm:text-[18px]">
              {pickLang(
                lang,
                'Imaginary Liquidity (ILA) is trading software built in Indonesia that brings signal analysis, automated MT5 execution, and ILA AI together. It helps you run your trading plan cleanly without watching charts all day.',
                'Imaginary Liquidity (ILA) adalah platform perangkat lunak trading dari Indonesia yang menyatukan analisis sinyal, eksekusi otomatis ke MT5, dan ILA AI. Semuanya dibuat agar kamu bisa menjalankan rencana trading lebih rapi tanpa harus memantau layar seharian.',
              )}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">{renderPrimaryActions()}</div>
          </div>

          {/* Fact strip editorial tanpa kotak card */}
          <dl className="mt-12 grid grid-cols-2 gap-x-8 gap-y-6 border-t border-zinc-300/80 pt-8 sm:mt-16 lg:grid-cols-4">
            {facts.map((fact) => (
              <div key={fact.label}>
                <dt className="text-[12.5px] text-[#71717a]">{fact.label}</dt>
                <dd className="mt-1.5 text-[15px] font-semibold tracking-tight text-[#09090b]">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      {/* 2. KENAPA ILA DIBANGUN (EDITORIAL SPLIT 4/8) */}
      <section ref={storyRef} className="bg-white">
        <div className="mx-auto w-full max-w-[1360px] px-4 py-16 sm:px-6 sm:py-24 lg:px-10">
          <div className="grid items-start gap-8 lg:grid-cols-12 lg:gap-16">
            <div className="lg:col-span-4" style={revealStyle(storyVisible, 0)}>
              <h2 className="text-[28px] font-semibold leading-[1.12] tracking-[-0.03em] text-[#09090b] sm:text-[34px]">
                {pickLang(lang, 'Why we built ILA', 'Kenapa kami membangun ILA')}
              </h2>
            </div>

            <div
              className="max-w-2xl space-y-5 text-[15.5px] leading-[1.75] text-[#3f3f46] sm:text-[16.5px] lg:col-span-8"
              style={revealStyle(storyVisible, 60)}
            >
              <p>
                {pickLang(
                  lang,
                  'Most traders already know how to follow a structured plan. The friction rarely sits in the strategy itself; it happens in the split second when price moves fast. Hesitating on a valid setup, missing an active session, or moving a Stop Loss out of emotion quickly breaks an otherwise solid process.',
                  'Banyak trader sebenarnya sudah punya aturan main yang rapi. Masalahnya jarang ada di teori, tapi di momen saat harga bergerak cepat. Kadang terlalu ragu buat klik, kadang telat masuk setelah sesi lewat, atau malah menggeser Stop Loss karena emosi.',
                )}
              </p>
              <p>
                {pickLang(
                  lang,
                  'Imaginary Liquidity was built to close that gap. Instead of asking you to stare at dozens of charts from Asia through New York, we hand the repetitive work to software: reading confirmed structure, sizing lots from your risk limits, and guarding open positions with Auto Position Management.',
                  'Imaginary Liquidity dibangun untuk memotong celah itu. Daripada memaksa kamu memantau puluhan chart dari sesi Asia sampai New York, kami memindahkan pekerjaan berulang ke perangkat lunak: membaca konfirmasi struktur, menghitung lot sesuai batas risikomu, dan mengawal posisi lewat Auto Position Management.',
                )}
              </p>
              <p>
                {pickLang(
                  lang,
                  'We believe good trading software should feel calm and honest. Every rule stays visible, and every trade is recorded as it actually happened, including setups skipped when your device was offline.',
                  'Kami percaya alat trading yang baik harus terasa tenang dan jujur. Setiap aturan bisa kamu lihat, dan setiap eksekusi tercatat apa adanya di jurnal, termasuk setup yang terlewat saat perangkatmu sedang offline.',
                )}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. EKOSISTEM ILA (DAFTAR EDITORIAL BER-HAIRLINE, TANPA CARD) */}
      <section ref={ecosystemRef} className="border-t border-zinc-200/80 bg-[#f5f5f7]">
        <div className="mx-auto w-full max-w-[1360px] px-4 py-16 sm:px-6 sm:py-24 lg:px-10">
          <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-16">
            <div className="lg:col-span-4" style={revealStyle(ecosystemVisible, 0)}>
              <h2 className="text-[28px] font-semibold leading-[1.12] tracking-[-0.03em] text-[#09090b] sm:text-[34px]">
                {pickLang(
                  lang,
                  'One ecosystem, not just another indicator',
                  'Satu ekosistem, bukan sekadar indikator',
                )}
              </h2>
              <p className="mt-3 text-[14.5px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'Four connected layers that carry you from chart scanning to daily review.',
                  'Empat bagian yang saling terhubung dari analisis pasar sampai evaluasi harianmu.',
                )}
              </p>
              <Link
                to="/fitur"
                className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-zinc-300 bg-white px-4 py-2 text-[13px] font-medium text-[#09090b] press hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
              >
                {pickLang(lang, 'See full feature breakdown', 'Lihat detail semua fitur')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div
              className="divide-y divide-zinc-300/80 border-y border-zinc-300/80 lg:col-span-8"
              style={revealStyle(ecosystemVisible, 60)}
            >
              {ecosystemItems.map((item) => (
                <div
                  key={item.name}
                  className="grid gap-2 py-6 sm:grid-cols-12 sm:gap-8 sm:py-7"
                >
                  <h3 className="text-[16px] font-semibold tracking-tight text-[#09090b] sm:col-span-4">
                    {item.name}
                  </h3>
                  <p className="text-[14.5px] leading-relaxed text-[#52525b] sm:col-span-8">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 4. PITA GELAP OBSIDIAN — PRINSIP & BATAS TEGAS */}
      <section ref={principlesRef} className="bg-[#09090b] text-white">
        <div className="mx-auto w-full max-w-[1360px] px-4 py-20 sm:px-6 sm:py-28 lg:px-10">
          <div className="max-w-2xl" style={revealStyle(principlesVisible, 0)}>
            <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-white sm:text-[38px]">
              {pickLang(
                lang,
                'What we stand for, and what we never do.',
                'Prinsip kami, dan batas yang tidak kami lewati.',
              )}
            </h2>
            <p className="mt-4 text-[15.5px] leading-relaxed text-zinc-400">
              {pickLang(
                lang,
                'In trading, trust starts with clear boundaries. Here is where our role begins and ends.',
                'Di industri trading, kepercayaan dimulai dari kejelasan peran. Ini komitmen kerja kami sejak hari pertama.',
              )}
            </p>
          </div>

          <div
            className="mt-12 grid gap-12 lg:mt-16 lg:grid-cols-2 lg:gap-16"
            style={revealStyle(principlesVisible, 70)}
          >
            <div className="border-t border-white/[0.14] pt-7">
              <h3 className="text-[16px] font-semibold tracking-tight text-white">
                {pickLang(lang, 'What we do', 'Yang kami kerjakan')}
              </h3>
              <ul className="mt-6 space-y-4">
                {whatWeDo.map((point) => (
                  <li key={point} className="flex items-start gap-3.5 text-[14.5px] leading-relaxed text-zinc-300">
                    <Check
                      className="mt-1 h-4 w-4 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-white/[0.14] pt-7">
              <h3 className="text-[16px] font-semibold tracking-tight text-white">
                {pickLang(lang, 'What we never do', 'Yang tidak pernah kami lakukan')}
              </h3>
              <ul className="mt-6 space-y-4">
                {whatWeNeverDo.map((point) => (
                  <li key={point} className="flex items-start gap-3.5 text-[14.5px] leading-relaxed text-zinc-400">
                    <Minus
                      className="mt-1 h-4 w-4 shrink-0 text-zinc-500"
                      aria-hidden="true"
                    />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-6 border-t border-white/[0.08] pt-5 text-[13px] leading-relaxed text-zinc-400">
                {pickLang(
                  lang,
                  'If any external party promises fixed returns or asks for funds on behalf of Imaginary Liquidity, they do not represent us.',
                  'Kalau ada pihak luar yang menjanjikan profit tetap atau meminta titipan dana atas nama Imaginary Liquidity, pernyataan tersebut tidak mewakili kami.',
                )}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 5. IDENTITAS RESMI & KONTAK (EDITORIAL TABLE TANPA CARD) */}
      <section ref={identityRef} className="bg-white">
        <div className="mx-auto w-full max-w-[1360px] px-4 py-16 sm:px-6 sm:py-24 lg:px-10">
          <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-16">
            <div className="lg:col-span-4" style={revealStyle(identityVisible, 0)}>
              <h2 className="text-[28px] font-semibold leading-[1.12] tracking-[-0.03em] text-[#09090b] sm:text-[34px]">
                {pickLang(lang, 'Company & contact', 'Identitas & kontak')}
              </h2>
              <p className="mt-3 text-[14.5px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'Questions about the platform, billing, or technical setup? Reach us through our official channels.',
                  'Ada pertanyaan soal platform, langganan, atau bantuan teknis? Hubungi kami lewat jalur resmi di bawah.',
                )}
              </p>
            </div>

            <dl
              className="divide-y divide-zinc-200 border-y border-zinc-200 lg:col-span-8"
              style={revealStyle(identityVisible, 60)}
            >
              <div className="grid gap-1.5 py-5 sm:grid-cols-12 sm:gap-8">
                <dt className="text-[13.5px] text-[#71717a] sm:col-span-4">
                  {pickLang(lang, 'Operator', 'Penyelenggara')}
                </dt>
                <dd className="text-[14.5px] font-medium text-[#09090b] sm:col-span-8">
                  Imaginary Liquidity, Indonesia
                </dd>
              </div>

              <div className="grid gap-1.5 py-5 sm:grid-cols-12 sm:gap-8">
                <dt className="text-[13.5px] text-[#71717a] sm:col-span-4">
                  {pickLang(lang, 'Official website', 'Situs resmi')}
                </dt>
                <dd className="text-[14.5px] font-medium text-[#09090b] sm:col-span-8">
                  ilatrading.com
                </dd>
              </div>

              <div className="grid gap-1.5 py-5 sm:grid-cols-12 sm:gap-8">
                <dt className="text-[13.5px] text-[#71717a] sm:col-span-4">
                  {pickLang(lang, 'Support email', 'Email dukungan')}
                </dt>
                <dd className="text-[14.5px] sm:col-span-8">
                  <a
                    href="mailto:support@ilatrading.com"
                    className="rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
                  >
                    support@ilatrading.com
                  </a>
                  <p className="mt-1 text-[13px] text-[#71717a]">
                    {pickLang(
                      lang,
                      'Monday to Friday, 09:00–17:00 WIB',
                      'Senin–Jumat, 09:00–17:00 WIB',
                    )}
                  </p>
                </dd>
              </div>

              <div className="grid gap-1.5 py-5 sm:grid-cols-12 sm:gap-8">
                <dt className="text-[13.5px] text-[#71717a] sm:col-span-4">
                  {pickLang(lang, 'Community', 'Komunitas')}
                </dt>
                <dd className="text-[14.5px] sm:col-span-8">
                  {discordUrl ? (
                    <a
                      href={discordUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
                    >
                      {pickLang(lang, 'Official Imaginary Liquidity Discord', 'Discord Resmi Imaginary Liquidity')}
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <Link
                      to="/bantuan"
                      className="rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
                    >
                      {pickLang(lang, 'Open Help Center', 'Buka Pusat Bantuan')}
                    </Link>
                  )}
                </dd>
              </div>

              <div className="grid gap-2 py-5 sm:grid-cols-12 sm:gap-8">
                <dt className="text-[13.5px] text-[#71717a] sm:col-span-4">
                  {pickLang(lang, 'Legal documents', 'Dokumen hukum')}
                </dt>
                <dd className="flex flex-wrap gap-x-5 gap-y-2 text-[14px] sm:col-span-8">
                  {legalLinks.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
                    >
                      {item.label}
                    </Link>
                  ))}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {/* 6. DISCLAIMER RISIKO STANDAR (SHARED) */}
      <PublicRiskDisclaimer lang={lang} />

      {/* 7. CLOSING CTA */}
      <section className="border-t border-zinc-200/80 bg-white">
        <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5 px-4 py-12 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-10">
          <div>
            <h2 className="text-[20px] font-semibold tracking-tight text-[#09090b] sm:text-[22px]">
              {pickLang(lang, 'Ready to see how it works?', 'Siap lihat cara kerjanya langsung?')}
            </h2>
            <p className="mt-1 text-[13.5px] text-[#52525b]">
              {pickLang(
                lang,
                'Start with the Free plan to follow the signal radar, or explore the full feature list first.',
                'Coba paket Free untuk pantau radar sinyal, atau lihat dulu rincian fiturnya.',
              )}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">{renderPrimaryActions()}</div>
        </div>
      </section>
    </div>
  )
}
