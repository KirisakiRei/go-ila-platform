'use client'

import { type CSSProperties, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useReducedMotion } from 'framer-motion'
import {
  ArrowDown,
  ArrowRight,
  Clock,
  Layers,
  MessageSquareText,
  Radio,
  SlidersHorizontal,
  Target,
  Terminal,
  Users,
} from 'lucide-react'
import { pickLang, usePublicLang, type PublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { resolveAccessMode } from '@/lib/use-invite-only'
import {
  ConnectorFlowPanel,
  HeroExecutionPipeline,
  IlaAiAssistantShowcase,
  PositionProtectionDiagram,
  RadarMatrixShowcase,
  RiskAndJournalShowcase,
  TelegramExecutionCard,
} from './components/FeaturesShowcaseArtwork'
import { PublicFaqAccordion, type PublicFaqItem } from './components/PublicFaqAccordion'
import { PublicRiskDisclaimer } from './components/PublicRiskDisclaimer'
import { ActionLink } from './components/PublicSections'
import { useInView } from './components/use-in-view'
import { pageTitle } from './lib/page-title'

function getFeatureFaq(lang: PublicLang): PublicFaqItem[] {
  if (lang === 'en') {
    return [
      {
        question: 'Does the MT5 EA need my PC or laptop to stay on 24 hours?',
        answer:
          'Yes. For Auto Trade to place orders right when a signal confirms across Asia, London, or New York, MT5 and the EA need to stay running 24 hours. You can keep a PC or laptop on, or run it on a VPS so your personal device does not have to stay awake.',
      },
      {
        question: 'What happens if my PC or laptop is off when a signal appears?',
        answer:
          'That setup is logged as unexecuted. ILA will not force a late entry when your device reconnects, so you do not enter after price has already moved.',
      },
      {
        question: 'Does ILA hold my funds or broker login?',
        answer:
          'No. Your money stays at your broker under your own name. The Local Connector runs on your device and only passes order instructions that fit your risk rules.',
      },
      {
        question: 'Can I use ILA Signal without turning on Auto Trade?',
        answer:
          'Yes. You can follow signals manually on your own chart, or use 1-tap Telegram confirmation if you want to approve each setup one by one.',
      },
      {
        question: 'What is the difference between Discord ILA AI and Private ILA AI?',
        answer:
          'Discord ILA AI runs inside the ILA Discord server with a shared community quota. Private ILA AI lives directly in your dashboard with your own daily quota and no waiting line.',
      },
      {
        question: 'How are ILA 2.0 and ILA 3.0 different?',
        answer:
          'ILA 2.0 tracks daily market structure across your chosen pairs. ILA 3.0 adds stricter liquidity filtering across all supported pairs.',
      },
    ]
  }
  return [
    {
      question: 'Apakah MT5 EA harus standby 24 jam di PC atau laptop?',
      answer:
        'Ya. Supaya Auto Trade bisa langsung masuk saat sinyal muncul di sesi Asia, London, atau New York, MT5 beserta EA-nya perlu tetap menyala 24 jam. Kamu bisa jalankan di PC atau laptop yang standby, atau pasang di VPS kalau tidak mau perangkat pribadimu terus menyala.',
    },
    {
      question: 'Kalau PC atau laptop mati saat sinyal muncul, apa yang terjadi?',
      answer:
        'Sinyal itu dicatat sebagai tidak tereksekusi. ILA tidak akan memaksa entry saat perangkatmu menyala lagi, supaya kamu tidak masuk di harga yang sudah telat.',
    },
    {
      question: 'Apakah ILA menyimpan dana atau akses login broker?',
      answer:
        'Tidak. Dana tetap berada di broker atas namamu sendiri. Konektor berjalan di perangkatmu dan hanya meneruskan order sesuai aturan risiko yang kamu pasang.',
    },
    {
      question: 'Apakah ILA Signal bisa dipakai tanpa Auto Trade?',
      answer:
        'Bisa. Kamu bisa pantau sinyal untuk eksekusi manual sendiri, atau pakai mode konfirmasi 1-tap di Telegram kalau tetap ingin memilih sinyal satu per satu.',
    },
    {
      question: 'Apa bedanya Discord ILA AI dan Private ILA AI?',
      answer:
        'Discord ILA AI bisa dipakai di server Discord bareng komunitas dengan kuota bersama. Private ILA AI ada langsung di dashboard pribadimu tanpa antre, dengan kuota harian sendiri.',
    },
    {
      question: 'Apa bedanya strategi ILA 2.0 dan ILA 3.0?',
      answer:
        'ILA 2.0 memantau struktur pasar harian di pair yang kamu pilih. ILA 3.0 menambahkan penyaringan likuiditas lanjutan di semua pair yang didukung.',
    },
  ]
}

/**
 * FeaturesPage menampilkan 3 pilar utama Imaginary Liquidity (ILA Signal,
 * ILA Auto Trade, dan ILA AI) langsung dari kode dengan preview interaktif.
 */
export default function FeaturesPage() {
  const [lang] = usePublicLang()
  const prefersReducedMotion = useReducedMotion() ?? false

  const { data: status } = useQuery({
    queryKey: ['public', 'status'],
    queryFn: publicContentApi.status,
    staleTime: 30_000,
  })
  const accessMode = resolveAccessMode(status)
  const inviteOnly = accessMode === 'invite_only'
  const discordUrl = status?.social_links?.discord

  const [signalRef, signalInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [autoRef, autoInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [aiRef, aiInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [riskRef, riskInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [faqRef, faqInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })

  const signalVisible = signalInView || prefersReducedMotion
  const autoVisible = autoInView || prefersReducedMotion
  const aiVisible = aiInView || prefersReducedMotion
  const riskVisible = riskInView || prefersReducedMotion
  const faqVisible = faqInView || prefersReducedMotion

  const faqItems = getFeatureFaq(lang)

  useEffect(() => {
    document.title = `${pageTitle('fitur', lang)} | Imaginary Liquidity`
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

  const quickPillars = [
    {
      href: '#ila-signal',
      icon: Radio,
      title: 'ILA Signal',
      summary: pickLang(
        lang,
        'Ready-to-trade Entry, SL, and TP setups across 30 active pairs.',
        'Setup entry, SL, dan TP siap pakai di 30 pair aktif.',
      ),
    },
    {
      href: '#ila-auto-trade',
      icon: Terminal,
      title: 'ILA Auto Trade',
      summary: pickLang(
        lang,
        'Send orders to MT5 and protect profit with Break Even and Partial Close.',
        'Kirim order ke MT5 dan jaga profit otomatis lewat Break Even serta Partial Close.',
      ),
    },
    {
      href: '#ila-ai',
      icon: MessageSquareText,
      title: 'ILA AI',
      summary: pickLang(
        lang,
        'Ask about market direction, setup logic, and lot sizing before entering.',
        'Tanya arah market, alasan di balik setup, dan hitung lot sebelum masuk posisi.',
      ),
    },
  ]

  const closingCopy = inviteOnly
    ? {
        title: pickLang(lang, 'Ready to trade with a clearer plan?', 'Siap coba trading lebih rapi?'),
        subtitle: pickLang(
          lang,
          'Request invite access or read the MT5 setup guide first before getting started.',
          'Ajukan akses undangan atau baca panduan koneksi MT5 lebih dulu sebelum mulai.',
        ),
      }
    : accessMode === 'pre_register'
      ? {
          title: pickLang(lang, 'Ready to trade with a clearer plan?', 'Siap coba trading lebih rapi?'),
          subtitle: pickLang(
            lang,
            'Reserve early access before launch and claim the pre-register offer.',
            'Amankan akses awal sebelum peluncuran dan klaim penawaran khusus pre-register.',
          ),
        }
      : {
          title: pickLang(lang, 'Ready to trade with a clearer plan?', 'Siap coba trading lebih rapi?'),
          subtitle: pickLang(
            lang,
            'Start on Free to monitor signals and try Discord ILA AI, or compare Plus and Pro plans.',
            'Mulai dari paket Free untuk pantau sinyal dan coba Discord ILA AI, atau lihat perbandingan paket Plus dan Pro.',
          ),
        }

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
          href="/bantuan"
          variant="secondary"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'Help Center', 'Pusat Bantuan')}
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
          href="/harga"
          variant="secondary"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'View Pricing', 'Lihat Harga')}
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
          href="/harga"
          variant="secondary"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'View Pricing', 'Lihat Harga')}
        </ActionLink>
      </>
    )

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      {/* 1. HERO + QUICK MAP 3 PILAR */}
      <header className="relative overflow-hidden border-b border-zinc-200/80">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            background:
              'radial-gradient(64% 48% at 75% 15%, rgba(255,255,255,0.95) 0%, rgba(245,245,247,0) 70%)',
          }}
        />
        <div className="relative mx-auto w-full max-w-[1360px] px-4 pb-12 pt-14 sm:px-6 sm:pb-16 sm:pt-20 lg:px-10">
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-16">
            <div className="lg:col-span-6">
              <h1 className="max-w-lg text-[36px] font-semibold leading-[1.08] tracking-[-0.035em] text-[#09090b] sm:text-[46px] lg:text-[52px]">
                {pickLang(lang, 'Signals, Auto Trade, and AI.', 'Sinyal, Auto Trade, dan AI.')}
              </h1>
              <p className="mt-4 max-w-lg text-[16px] leading-relaxed text-[#52525b] sm:text-[17px]">
                {pickLang(
                  lang,
                  'Spot confirmed setups faster, send orders to MT5 automatically, and ask about the market anytime.',
                  'Bantu kamu baca peluang lebih cepat, pasang order ke MT5 otomatis, dan tanya soal market kapan saja.',
                )}
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">{renderPrimaryActions()}</div>
            </div>

            <div className="lg:col-span-6">
              <HeroExecutionPipeline lang={lang} reducedMotion={prefersReducedMotion} />
            </div>
          </div>

          {/* Pillar Quick Map: murni sorotan fitur tanpa label paket */}
          <nav
            aria-label={pickLang(lang, 'Core product pillars', 'Tiga fitur utama')}
            className="mt-10 grid gap-3 sm:mt-12 sm:grid-cols-3"
          >
            {quickPillars.map((pillar) => {
              const Icon = pillar.icon
              return (
                <a
                  key={pillar.href}
                  href={pillar.href}
                  className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white px-4 py-4 hover-lift press hover:border-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#09090b]">
                      <Icon className="h-4 w-4 text-[#09090b]" aria-hidden="true" />
                      {pillar.title}
                    </span>
                    <ArrowDown
                      className="h-3.5 w-3.5 text-[#52525b] transition-transform duration-150 group-hover:translate-y-0.5 group-hover:text-[#09090b]"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-[#52525b]">
                    {pillar.summary}
                  </p>
                </a>
              )
            })}
          </nav>
        </div>
      </header>

      {/* 2. PILAR 1: ILA SIGNAL (TERANG) */}
      <section
        id="ila-signal"
        ref={signalRef}
        className="mx-auto w-full max-w-[1360px] scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24 lg:px-10"
      >
        <div className="grid items-start gap-12 lg:grid-cols-12 lg:gap-16">
          <div className="max-w-lg lg:col-span-5" style={revealStyle(signalVisible, 0)}>
            <h2 className="text-[32px] font-semibold leading-[1.1] tracking-[-0.03em] text-[#09090b] sm:text-[40px]">
              ILA Signal
            </h2>
            <p className="mt-2.5 text-[18px] font-medium leading-snug tracking-[-0.015em] text-[#18181b]">
              {pickLang(
                lang,
                'Ready-to-use setups without watching charts all day.',
                'Setup matang, tanpa pantau chart seharian.',
              )}
            </p>
            <p className="mt-3 text-[15px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Once a candle closes and structure matches, ILA sends a complete setup with Entry, Stop Loss, Take Profit, and Risk-to-Reward.',
                'Begitu candle tutup dan struktur harga cocok, ILA kirim setup lengkap berisi harga entry, Stop Loss, Take Profit, dan rasio risikonya.',
              )}
            </p>
            <ul className="mt-7 flex flex-wrap gap-2.5">
              {[
                {
                  icon: Layers,
                  label: pickLang(lang, '30 active pairs', '30 pair aktif'),
                },
                {
                  icon: Clock,
                  label: pickLang(lang, 'Asia, London & NY', 'Sesi Asia, London & NY'),
                },
                {
                  icon: Target,
                  label: pickLang(lang, 'Entry, SL, TP & RR', 'Entry, SL, TP & RR'),
                },
                {
                  icon: SlidersHorizontal,
                  label: 'ILA 2.0 & ILA 3.0',
                },
              ].map((badge) => {
                const Icon = badge.icon
                return (
                  <li
                    key={badge.label}
                    className="inline-flex items-center gap-2 rounded-full border border-zinc-200/90 bg-white px-3.5 py-1.5 text-[13px] font-medium text-[#18181b]"
                  >
                    <Icon className="h-3.5 w-3.5 text-[#52525b]" aria-hidden="true" />
                    <span>{badge.label}</span>
                  </li>
                )
              })}
            </ul>
          </div>

          <div className="lg:col-span-7">
            <RadarMatrixShowcase
              lang={lang}
              active={signalInView}
              reducedMotion={prefersReducedMotion}
            />
          </div>
        </div>
      </section>

      {/* Transisi halus terang -> gelap */}
      <div
        aria-hidden="true"
        className="h-20 sm:h-28 lg:h-36"
        style={{
          background:
            'linear-gradient(180deg, #f5f5f7 0%, #e4e4e7 24%, #52525b 58%, #18181b 82%, #050507 100%)',
        }}
      />

      {/* 3. PILAR 2: ILA AUTO TRADE (BAND GELAP OBSIDIAN) */}
      <section
        id="ila-auto-trade"
        ref={autoRef}
        data-dark-band="true"
        className="scroll-mt-12 bg-[#050507] py-16 text-white sm:py-24"
      >
        <div className="mx-auto w-full max-w-[1360px] px-4 sm:px-6 lg:px-10">
          <div className="max-w-2xl" style={revealStyle(autoVisible, 0)}>
            <h2 className="text-[30px] font-semibold leading-[1.12] tracking-[-0.03em] text-white sm:text-[36px]">
              ILA Auto Trade
            </h2>
            <p className="mt-2 text-[18px] font-medium leading-snug tracking-[-0.015em] text-zinc-200">
              {pickLang(lang, 'Execute to MT5 on your terms.', 'Eksekusi ke MT5 sesuai caramu.')}
            </p>
            <p className="mt-3 text-[15px] leading-relaxed text-zinc-400">
              {pickLang(
                lang,
                'Approve setups in one tap on Telegram or let orders run automatically on MT5. Your funds stay in your own trading account.',
                'Mau konfirmasi dulu lewat Telegram atau biar jalan otomatis di akun MT5, kamu yang pilih. Dana tetap di akun trading atas namamu sendiri.',
              )}
            </p>
          </div>

          <div className="mt-10 grid gap-6 lg:grid-cols-2">
            <TelegramExecutionCard
              lang={lang}
              active={autoInView}
              reducedMotion={prefersReducedMotion}
            />
            <ConnectorFlowPanel
              lang={lang}
              active={autoInView}
              reducedMotion={prefersReducedMotion}
            />
          </div>

          <div className="mt-6">
            <PositionProtectionDiagram
              lang={lang}
              active={autoInView}
              reducedMotion={prefersReducedMotion}
            />
          </div>
        </div>
      </section>

      {/* Transisi halus gelap -> terang */}
      <div
        aria-hidden="true"
        className="h-20 sm:h-28 lg:h-36"
        style={{
          background:
            'linear-gradient(180deg, #050507 0%, #18181b 18%, #52525b 42%, #e4e4e7 76%, #f5f5f7 100%)',
        }}
      />

      {/* 4. PILAR 3: ILA AI (TERANG) */}
      <section
        id="ila-ai"
        ref={aiRef}
        className="mx-auto w-full max-w-[1360px] scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24 lg:px-10"
      >
        <div className="grid items-start gap-12 lg:grid-cols-12 lg:gap-16">
          <div className="max-w-lg lg:col-span-5" style={revealStyle(aiVisible, 0)}>
            <h2 className="text-[32px] font-semibold leading-[1.1] tracking-[-0.03em] text-[#09090b] sm:text-[40px]">
              ILA AI
            </h2>
            <p className="mt-2.5 text-[18px] font-medium leading-snug tracking-[-0.015em] text-[#18181b]">
              {pickLang(lang, 'Ask about the market anytime.', 'Tanya soal market kapan saja.')}
            </p>
            <p className="mt-3 text-[15px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Unsure why a setup appeared or how much lot to use before placing an order? Ask ILA AI directly.',
                'Bingung kenapa sebuah setup keluar atau ragu hitung lot sebelum masuk posisi? Tanyakan langsung ke ILA AI.',
              )}
            </p>
            <ul className="mt-7 flex flex-wrap gap-2.5">
              {[
                {
                  icon: Users,
                  label: pickLang(lang, 'Discord ILA AI', 'Discord ILA AI'),
                },
                {
                  icon: MessageSquareText,
                  label: pickLang(lang, 'Private dashboard chat', 'Private di dashboard'),
                },
                {
                  icon: Clock,
                  label: pickLang(lang, 'Rolling 24h cycle', 'Siklus 24 jam bergulir'),
                },
              ].map((badge) => {
                const Icon = badge.icon
                return (
                  <li
                    key={badge.label}
                    className="inline-flex items-center gap-2 rounded-full border border-zinc-200/90 bg-white px-3.5 py-1.5 text-[13px] font-medium text-[#18181b]"
                  >
                    <Icon className="h-3.5 w-3.5 text-[#52525b]" aria-hidden="true" />
                    <span>{badge.label}</span>
                  </li>
                )
              })}
            </ul>
          </div>

          <div className="lg:col-span-7">
            <IlaAiAssistantShowcase
              lang={lang}
              active={aiInView}
              reducedMotion={prefersReducedMotion}
              discordUrl={discordUrl}
            />
          </div>
        </div>
      </section>

      {/* 5. RISIKO & JURNAL (TERANG) */}
      <section
        id="risiko-jurnal"
        ref={riskRef}
        className="border-t border-zinc-200/80"
      >
        <div className="mx-auto w-full max-w-[1360px] px-4 py-16 sm:px-6 sm:py-24 lg:px-10">
          <div className="max-w-2xl" style={revealStyle(riskVisible, 0)}>
            <h2 className="text-[32px] font-semibold leading-[1.1] tracking-[-0.03em] text-[#09090b] sm:text-[40px]">
              {pickLang(lang, 'Risk & Journal', 'Risiko & Jurnal')}
            </h2>
            <p className="mt-2.5 text-[18px] font-medium leading-snug tracking-[-0.015em] text-[#18181b]">
              {pickLang(
                lang,
                'Daily limits stay locked, every order stays logged.',
                'Batas rugi terjaga, setiap order tercatat rapi.',
              )}
            </p>
            <p className="mt-3 text-[15px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Every trading account holds its own daily loss and order caps, while your journal records both actual broker fills and setups skipped while offline.',
                'Setiap akun trading punya batas rugi dan kuota order sendiri, sementara jurnal mencatat harga masuk aktual di broker maupun sinyal yang lewat saat kamu offline.',
              )}
            </p>
          </div>

          <div className="mt-12">
            <RiskAndJournalShowcase
              lang={lang}
              active={riskInView}
              reducedMotion={prefersReducedMotion}
            />
          </div>
        </div>
      </section>

      {/* 6. FAQ EDITORIAL (ACCORDION) */}
      <PublicFaqAccordion
        id="faq"
        sectionRef={faqRef}
        title={pickLang(lang, 'Frequently asked questions', 'Pertanyaan umum')}
        description={pickLang(
          lang,
          'Straight answers about MT5 standby, custody, ILA Signal, and ILA AI before you connect an account.',
          'Jawaban singkat seputar standby MT5 EA, keamanan dana, ILA Signal, dan ILA AI sebelum kamu mulai.',
        )}
        items={faqItems}
        lang={lang}
        leftStyle={revealStyle(faqVisible, 0)}
        rightStyle={revealStyle(faqVisible, 60)}
      />

      {/* Disclaimer Risiko */}
      <PublicRiskDisclaimer lang={lang} />

      {/* Closing CTA */}
      <section className="border-t border-zinc-200/80 bg-white">
        <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5 px-4 py-12 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-10">
          <div>
            <h2 className="text-[20px] font-semibold tracking-tight text-[#09090b] sm:text-[22px]">
              {closingCopy.title}
            </h2>
            <p className="mt-1 text-[13.5px] text-[#52525b]">{closingCopy.subtitle}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">{renderPrimaryActions()}</div>
        </div>
      </section>
    </div>
  )
}
