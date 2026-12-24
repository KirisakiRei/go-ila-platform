'use client'

import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useReducedMotion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import { Link } from '@/lib/router-compat'
import { pickLang, usePublicLang, type PublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { resolveAccessMode } from '@/lib/use-invite-only'
import {
  ConnectorFlowPanel,
  HeroExecutionPipeline,
  PositionProtectionDiagram,
  RadarMatrixShowcase,
  RiskAndJournalShowcase,
  TelegramExecutionCard,
} from './components/FeaturesShowcaseArtwork'
import { ActionLink } from './components/PublicSections'
import { useInView } from './components/use-in-view'
import { pageTitle } from './lib/page-title'

type FaqItem = {
  question: string
  answer: string
}

function getFeatureFaq(lang: PublicLang): FaqItem[] {
  if (lang === 'en') {
    return [
      {
        question: 'Does Imaginary Liquidity hold or manage my funds?',
        answer:
          'No. Your capital stays inside your own broker account under your name. ILA only delivers signal analysis and sends order instructions according to rules you enable.',
      },
      {
        question: 'Can I connect my existing MetaTrader 5 account?',
        answer:
          'Yes. Link any compatible MT5 account through our Local Connector (MT5 EA, Windows Desktop app, or Android) without moving brokers.',
      },
      {
        question: 'Can each broker account use different risk limits?',
        answer:
          'Yes. You set risk per trade, daily trade caps, daily loss limits, pair selection, Manual or Auto mode, Auto Break Even, and Trailing SL separately per account.',
      },
      {
        question: 'What happens if my device is offline when a setup confirms?',
        answer:
          'ILA never forces a late order or chases price. The setup stays recorded under the Unexecuted tab in your journal with full price history for review.',
      },
    ]
  }
  return [
    {
      question: 'Apakah Imaginary Liquidity memegang atau mengelola dana saya?',
      answer:
        'Tidak. Dana tetap berada di akun broker atas nama Anda. ILA hanya mengirim analisis setup dan instruksi order sesuai aturan yang Anda aktifkan.',
    },
    {
      question: 'Apakah saya bisa memakai akun MetaTrader 5 yang sudah ada?',
      answer:
        'Bisa. Hubungkan akun MT5 yang sudah Anda miliki lewat Konektor Lokal kami (MT5 EA, Desktop Windows, atau Android) tanpa perlu pindah broker.',
    },
    {
      question: 'Apakah risiko dan mode tiap akun bisa diatur berbeda?',
      answer:
        'Bisa. Risiko per transaksi, kuota harian, batas rugi harian, pilihan pair, mode Manual atau Auto, serta Auto Break Even dan Trailing SL diatur terpisah di setiap akun.',
    },
    {
      question: 'Apa yang terjadi jika perangkat sedang offline saat setup muncul?',
      answer:
        'Order tidak dibuka secara paksa dan harga tidak dikejar terlambat. Setup yang tidak tereksekusi tetap tercatat di tab Tidak Tereksekusi pada Jurnal lengkap dengan riwayat harganya.',
    },
  ]
}

/**
 * FeaturesPage menampilkan kapabilitas inti Imaginary Liquidity secara langsung
 * dari kode (tanpa CMS) dengan komponen visual interaktif dan animasi scroll halus.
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

  const [radarRef, radarInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [execRef, execInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [riskRef, riskInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })
  const [faqRef, faqInView] = useInView<HTMLElement>({ margin: '0px 0px -80px 0px' })

  const radarVisible = radarInView || prefersReducedMotion
  const execVisible = execInView || prefersReducedMotion
  const riskVisible = riskInView || prefersReducedMotion
  const faqVisible = faqInView || prefersReducedMotion

  const faqItems = getFeatureFaq(lang)

  useEffect(() => {
    document.title = `${pageTitle('fitur', lang)} | Imaginary Liquidity`
  }, [lang])

  const revealStyle = (visible: boolean, delayMs = 0) => ({
    opacity: visible ? 1 : 0,
    transform: visible ? 'translateY(0)' : 'translateY(12px)',
    transition: prefersReducedMotion
      ? 'none'
      : `opacity 320ms var(--ease-out) ${delayMs}ms, transform 320ms var(--ease-out) ${delayMs}ms`,
  })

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
          href="/bantuan"
          variant="secondary"
          className="press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
        >
          {pickLang(lang, 'Help Center', 'Pusat Bantuan')}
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
      {/* 1. HERO SPLIT: judul ringkas di kiri + pipeline 1 siklus trade di kanan */}
      <header className="relative overflow-hidden border-b border-zinc-200/80">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            background:
              'radial-gradient(65% 55% at 85% 0%, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0) 100%)',
          }}
        />
        <div className="relative mx-auto w-full max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pb-20 sm:pt-16">
          <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-6">
              <h1 className="text-balance text-[2.25rem] font-semibold leading-[1.08] tracking-tight text-[#09090b] sm:text-[2.85rem] lg:text-[3.1rem]">
                {pickLang(
                  lang,
                  'From radar to protected order.',
                  'Dari radar sampai order terproteksi.',
                )}
              </h1>
              <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'ILA monitors market structure, checks your account risk rules, executes straight to MT5, and protects open positions automatically.',
                  'ILA memantau struktur pasar, memeriksa batas risiko tiap akun, mengeksekusi langsung ke MT5, lalu mengawal posisi otomatis.',
                )}
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">{renderPrimaryActions()}</div>
            </div>

            <div className="lg:col-span-6">
              <HeroExecutionPipeline lang={lang} reducedMotion={prefersReducedMotion} />
            </div>
          </div>
        </div>
      </header>

      {/* 2. MULTI-TIMEFRAME RADAR: split 50/50 + matriks cycle interaktif */}
      <section ref={radarRef} id="radar" className="pb-4 pt-16 sm:pb-6 sm:pt-24">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-5" style={revealStyle(radarVisible)}>
              <h2 className="text-balance text-3xl font-semibold leading-[1.12] tracking-tight text-[#09090b] sm:text-[2.15rem]">
                {pickLang(lang, 'Multi-timeframe radar.', 'Radar lintas timeframe.')}
              </h2>
              <p className="mt-4 text-[14.5px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'Track opportunities across Forex, Gold, Indices, and Crypto without flipping through dozens of charts. Pick the cycle that fits your trading pace.',
                  'Pantau peluang di Forex, Emas, Indeks, dan Kripto tanpa bolak-balik puluhan chart. Pilih cycle yang sesuai gaya trading Anda.',
                )}
              </p>
              <dl className="mt-6 space-y-3 border-t border-zinc-200 pt-5 text-[13.5px]">
                <div className="flex justify-between gap-4">
                  <dt className="text-[#71717a]">
                    {pickLang(lang, 'Confirmation rule', 'Aturan konfirmasi')}
                  </dt>
                  <dd className="font-medium text-[#09090b]">
                    {pickLang(lang, 'After candle close', 'Setelah candle close')}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#71717a]">
                    {pickLang(lang, 'Published levels', 'Parameter sinyal')}
                  </dt>
                  <dd className="font-medium text-[#09090b]">Entry, SL, TP &amp; RR</dd>
                </div>
              </dl>
            </div>

            <div className="lg:col-span-7">
              <RadarMatrixShowcase
                lang={lang}
                active={radarInView}
                reducedMotion={prefersReducedMotion}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 3. DARK OBSIDIAN BAND: transisi gradasi lebar & halus putih -> abu -> obsidian -> abu -> putih */}
      <div className="relative bg-[#050507] text-white">
        {/* Transisi masuk: putih (#f5f5f7) -> abu -> obsidian (#050507) selebar sapuan Hero 1 -> 2 */}
        <div
          aria-hidden="true"
          className="pointer-events-none h-44 w-full sm:h-56 lg:h-64"
          style={{
            background: [
              'linear-gradient(to bottom, #f5f5f7 0%, rgba(245, 245, 247, 0.9) 10%, rgba(245, 245, 247, 0) 34%)',
              'linear-gradient(to top, #050507 0%, rgba(5, 5, 7, 0.92) 10%, rgba(5, 5, 7, 0) 34%)',
              'radial-gradient(62% 48% at 20% 24%, rgba(245, 245, 247, 0.88) 0%, rgba(245, 245, 247, 0) 100%)',
              'radial-gradient(62% 48% at 80% 78%, rgba(5, 5, 7, 0.88) 0%, rgba(5, 5, 7, 0) 100%)',
              'linear-gradient(166deg, #f5f5f7 0%, #f5f5f7 14%, #e4e4e7 24%, #d4d4d8 35%, #a1a1aa 46%, #71717a 56%, #3f3f46 68%, #18181b 80%, #050507 90%, #050507 100%)',
            ].join(', '),
          }}
        />

        <section ref={execRef} id="eksekusi" className="relative z-10 pb-6 pt-2 sm:pb-10 sm:pt-4">
          <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl" style={revealStyle(execVisible)}>
              <h2 className="text-balance text-3xl font-semibold leading-[1.12] tracking-tight text-white sm:text-[2.25rem]">
                {pickLang(lang, 'Execute at your pace.', 'Eksekusi sesuai ritme Anda.')}
              </h2>
              <p className="mt-3.5 text-[14.5px] leading-relaxed text-zinc-300">
                {pickLang(
                  lang,
                  'Run manual 1-tap approval through Telegram on one account and full MT5 automation on another. Every open trade stays protected automatically.',
                  'Jalankan persetujuan manual sekali ketuk di Telegram pada satu akun, dan otomasi penuh MT5 di akun lain. Setiap posisi yang terbuka langsung dikawal otomatis.',
                )}
              </p>
            </div>

            <div className="mt-10 grid gap-5 lg:grid-cols-2">
              <TelegramExecutionCard
                lang={lang}
                active={execInView}
                reducedMotion={prefersReducedMotion}
              />
              <ConnectorFlowPanel
                lang={lang}
                active={execInView}
                reducedMotion={prefersReducedMotion}
              />
            </div>

            <div className="mt-5">
              <PositionProtectionDiagram
                lang={lang}
                active={execInView}
                reducedMotion={prefersReducedMotion}
              />
            </div>
          </div>
        </section>

        {/* Transisi keluar: obsidian (#050507) -> abu -> putih (#f5f5f7) selebar sapuan Hero 1 -> 2 */}
        <div
          aria-hidden="true"
          className="pointer-events-none h-44 w-full sm:h-56 lg:h-64"
          style={{
            background: [
              'linear-gradient(to bottom, #050507 0%, rgba(5, 5, 7, 0.92) 10%, rgba(5, 5, 7, 0) 34%)',
              'linear-gradient(to top, #f5f5f7 0%, rgba(245, 245, 247, 0.9) 10%, rgba(245, 245, 247, 0) 34%)',
              'radial-gradient(62% 48% at 22% 76%, rgba(245, 245, 247, 0.88) 0%, rgba(245, 245, 247, 0) 100%)',
              'radial-gradient(62% 48% at 78% 22%, rgba(5, 5, 7, 0.88) 0%, rgba(5, 5, 7, 0) 100%)',
              'linear-gradient(166deg, #050507 0%, #050507 14%, #18181b 26%, #3f3f46 38%, #71717a 50%, #a1a1aa 60%, #d4d4d8 70%, #e4e4e7 80%, #f5f5f7 90%, #f5f5f7 100%)',
            ].join(', '),
          }}
        />
      </div>

      {/* 4. RISK GUARDRAILS & JURNAL SIGNAL VS FILL */}
      <section ref={riskRef} id="risiko-jurnal" className="pb-16 pt-4 sm:pb-24 sm:pt-6">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl" style={revealStyle(riskVisible)}>
            <h2 className="text-balance text-3xl font-semibold leading-[1.12] tracking-tight text-[#09090b] sm:text-[2.15rem]">
              {pickLang(
                lang,
                'Strict risk bounds. Full trade proof.',
                'Batas risiko terjaga. Semua tercatat.',
              )}
            </h2>
            <p className="mt-3.5 text-[14.5px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Automation stays strictly inside the risk limits you set per account, and every executed or skipped setup is logged for transparent review.',
                'Otomasi berjalan di dalam batas risiko yang Anda pasang di tiap akun, dan setiap setup—baik tereksekusi maupun terlewat—tercatat rapi untuk evaluasi.',
              )}
            </p>
          </div>

          <div className="mt-10">
            <RiskAndJournalShowcase
              lang={lang}
              active={riskInView}
              reducedMotion={prefersReducedMotion}
            />
          </div>
        </div>
      </section>

      {/* 5. FAQ + DISCLAIMER RISIKO TENANG + CLOSING CTA */}
      <section ref={faqRef} id="faq" className="border-t border-zinc-200/80 py-16 sm:py-20">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <div className="grid gap-10 lg:grid-cols-12" style={revealStyle(faqVisible)}>
            <div className="lg:col-span-4">
              <h2 className="text-[24px] font-semibold leading-tight tracking-tight text-[#09090b] sm:text-[28px]">
                {pickLang(lang, 'Common questions', 'Pertanyaan umum')}
              </h2>
              <p className="mt-3 text-[13.5px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'Need setup guides for MT5 EA, Telegram alerts, or risk rules? Browse the full Help Center.',
                  'Butuh panduan pasang MT5 EA, notifikasi Telegram, atau pengaturan risiko? Cek Pusat Bantuan lengkap.',
                )}
              </p>
              <Link
                to="/bantuan"
                className="mt-5 inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-[13px] font-medium text-[#09090b] transition-colors press hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
              >
                {pickLang(lang, 'Open Help Center', 'Buka Pusat Bantuan')}
              </Link>
            </div>

            <div className="lg:col-span-8">
              <dl className="divide-y divide-zinc-200 border-t border-zinc-200">
                {faqItems.map((item) => (
                  <div key={item.question} className="py-5">
                    <dt className="text-[14.5px] font-semibold text-[#09090b]">{item.question}</dt>
                    <dd className="mt-1.5 text-[13.5px] leading-relaxed text-[#52525b]">
                      {item.answer}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      </section>

      {/* Disclaimer risiko tenang + link langsung ke halaman Disclaimer Risiko */}
      <section className="border-t border-zinc-200/80 bg-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
          <div className="rounded-2xl border border-zinc-200 bg-[#fafafa] p-6">
            <p className="text-[13px] font-semibold text-[#09090b]">
              {pickLang(lang, 'Risk disclosure', 'Transparansi risiko')}
            </p>
            <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-[#52525b]">
              {pickLang(
                lang,
                'Imaginary Liquidity is trading analysis and execution software, not a fund manager or financial advisor. Leveraged trading in Forex, commodities, indices, and crypto carries a high risk of loss that may exceed your initial deposit. Review our ',
                'Imaginary Liquidity adalah perangkat lunak analisis dan otomasi eksekusi trading, bukan pengelola dana maupun penasihat keuangan. Perdagangan Forex, komoditas, indeks, dan kripto dengan leverage memiliki risiko kerugian tinggi yang dapat melebihi modal awal. Baca rincian lengkapnya di halaman ',
              )}
              <Link
                to="/legal/risk"
                className="rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b]"
              >
                {pickLang(lang, 'Trading Risk Disclaimer', 'Disclaimer Risiko Trading')}
              </Link>
              {pickLang(
                lang,
                ' before connecting a live broker account.',
                ' sebelum menghubungkan akun broker live.',
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="border-t border-zinc-200/80 bg-white">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-12 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <h2 className="text-[20px] font-semibold tracking-tight text-[#09090b] sm:text-[22px]">
              {pickLang(
                lang,
                'Ready to run your trading plan with discipline?',
                'Siap menjalankan rencana trading dengan lebih rapi?',
              )}
            </h2>
            <p className="mt-1 text-[13.5px] text-[#52525b]">
              {pickLang(
                lang,
                'Request access or review our setup guides before connecting MT5.',
                'Ajukan akses undangan atau pelajari panduan koneksi MT5 terlebih dahulu.',
              )}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">{renderPrimaryActions()}</div>
        </div>
      </section>
    </div>
  )
}
