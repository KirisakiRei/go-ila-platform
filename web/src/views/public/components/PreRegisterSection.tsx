'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Calendar, Check, ShieldAlert } from 'lucide-react'
import { Link } from '@/lib/router-compat'
import { appUrl } from '@/lib/app-links'
import { pickLang, usePublicLang } from '@/lib/public-lang'
import type { PreRegisterPromoSummary, SocialLinks } from '@/types/system'

type PreRegisterSectionProps = {
  launchAt?: { wib: string; ny: string; utc: string } | null
  promo?: PreRegisterPromoSummary | null
  socialLinks?: SocialLinks | null
}

type CountdownParts = {
  days: number
  hours: number
  minutes: number
  seconds: number
  reached: boolean
}

function computeCountdown(targetIso?: string, nowMs = Date.now()): CountdownParts | null {
  if (!targetIso) return null
  const targetMs = Date.parse(targetIso)
  if (!Number.isFinite(targetMs)) return null
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000))
  if (diffSec <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, reached: true }
  }
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const minutes = Math.floor((diffSec % 3600) / 60)
  const seconds = diffSec % 60
  return { days, hours, minutes, seconds, reached: false }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatLaunchWIBWithYear(
  launchAt?: { wib: string; ny: string; utc: string } | null,
  lang: 'en' | 'id' = 'id',
): string | null {
  if (!launchAt) return null
  if (launchAt.utc) {
    const d = new Date(launchAt.utc)
    if (!Number.isNaN(d.getTime())) {
      const dateStr = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      }).format(d)
      const timeStr = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Jakarta',
      }).format(d)
      return `${dateStr} · ${timeStr} WIB`
    }
  }
  return launchAt.wib || null
}

export function PreRegisterSection({
  launchAt,
  promo,
  socialLinks,
}: PreRegisterSectionProps) {
  const [lang] = usePublicLang()
  const targetIso = launchAt?.utc
  const [nowMs, setNowMs] = useState<number | null>(null)

  useEffect(() => {
    if (!targetIso) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNowMs(current)
      const next = computeCountdown(targetIso, current)
      if (next?.reached) {
        window.clearInterval(timer)
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [targetIso])

  const countdown = useMemo(
    () => (nowMs === null ? null : computeCountdown(targetIso, nowMs)),
    [targetIso, nowMs],
  )

  const allowedCount = promo?.allowed_plans?.length ?? 1
  const singlePlusLabel =
    allowedCount === 1 && promo?.allowed_plans?.[0] === 'plus'
      ? pickLang(lang, 'Plus (2 broker accounts)', 'Plus (2 akun broker)')
      : pickLang(lang, 'Plus plan', 'paket Plus')

  const steps =
    lang === 'en'
      ? [
          {
            title: 'Create your account',
            body: 'Register with a verified email. No payment card or broker login needed.',
          },
          {
            title: 'Verify Discord',
            body: 'Link your Discord account and join our community server in the Pre-Register page.',
          },
          {
            title: `Claim ${singlePlusLabel} for $0`,
            body: 'Your first month runs free from Jan 1 to Feb 1. Launch announcements are posted in Discord.',
          },
        ]
      : [
          {
            title: 'Buat akun',
            body: 'Daftar dengan email terverifikasi. Tanpa kartu pembayaran atau kredensial broker.',
          },
          {
            title: 'Verifikasi Discord',
            body: 'Tautkan Discord dan gabung server komunitas di halaman Pre-Register.',
          },
          {
            title: `Klaim ${singlePlusLabel} seharga $0`,
            body: 'Gratis 1 bulan mulai 1 Jan hingga 1 Feb. Kabar pembukaan akses diumumkan di Discord.',
          },
        ]

  const hasSocial = Boolean(
    socialLinks && (socialLinks.discord || socialLinks.x || socialLinks.telegram),
  )

  return (
    <section
      id="pre-register"
      className="relative z-10 mx-auto w-full max-w-6xl scroll-mt-24 px-4 pb-16 pt-16 sm:px-6 sm:pb-24 sm:pt-24"
    >
      <div className="border-t border-white/10 pt-14 sm:pt-16">
        <div className="grid gap-12 lg:grid-cols-12 lg:items-start lg:gap-10">
          {/* Kolom kiri: heading, countdown, CTA utama */}
          <div className="space-y-6 lg:col-span-7">
            <h2 className="text-balance text-3xl font-semibold leading-[1.08] tracking-tight text-white sm:text-4xl lg:text-[2.75rem]">
              {pickLang(
                lang,
                'Opening January 1. Lock your first month free.',
                'Dibuka 1 Januari. Kunci bulan pertama gratis.',
              )}
            </h2>
            <p className="max-w-xl text-[14.5px] leading-relaxed text-zinc-300">
              {pickLang(
                lang,
                `Pre-register today, verify Discord, and claim ${singlePlusLabel} at $0 for your first month.`,
                `Pre-Register hari ini, verifikasi Discord, dan klaim ${singlePlusLabel} gratis $0 untuk bulan pertama.`,
              )}
            </p>

            {countdown && !countdown.reached && (
              <div
                aria-label={pickLang(lang, 'Countdown to launch', 'Hitung mundur peluncuran')}
                className="grid max-w-md grid-cols-4 gap-3 pt-1"
              >
                {[
                  { value: String(countdown.days), label: pickLang(lang, 'Days', 'Hari') },
                  { value: pad2(countdown.hours), label: pickLang(lang, 'Hours', 'Jam') },
                  { value: pad2(countdown.minutes), label: pickLang(lang, 'Min', 'Menit') },
                  { value: pad2(countdown.seconds), label: pickLang(lang, 'Sec', 'Detik') },
                ].map((unit) => (
                  <div
                    key={unit.label}
                    className="rounded-xl border border-white/12 bg-white/[0.03] px-3 py-3 text-center"
                  >
                    <p className="font-mono text-2xl font-semibold tabular-nums leading-none text-white sm:text-3xl">
                      {unit.value}
                    </p>
                    <p className="mt-1.5 text-[11px] text-zinc-400">{unit.label}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300">
              {formatLaunchWIBWithYear(launchAt, lang) && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-3 py-1 tabular-nums">
                  <Calendar className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                  {pickLang(lang, 'Launch:', 'Peluncuran:')}{' '}
                  {formatLaunchWIBWithYear(launchAt, lang)}
                </span>
              )}
              {promo && promo.max_redemptions > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 font-medium tabular-nums text-emerald-300">
                  {pickLang(
                    lang,
                    `${promo.remaining_quota} of ${promo.max_redemptions} free slots left`,
                    `Sisa ${promo.remaining_quota} dari ${promo.max_redemptions} slot gratis`,
                  )}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <a
                href={appUrl('/register?from=preregister')}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-white px-5 py-2.5 text-[13px] font-semibold text-[#09090b] shadow-lg shadow-black/30 press hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#050507]"
              >
                {pickLang(lang, 'Pre-Register Now', 'Pre-Register Sekarang')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
              <a
                href={appUrl('/login')}
                className="inline-flex items-center justify-center rounded-lg border border-white/20 bg-white/[0.03] px-4 py-2.5 text-[13px] font-medium text-white press hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#050507]"
              >
                {pickLang(lang, 'Already registered? Sign In', 'Sudah daftar? Masuk')}
              </a>
            </div>
          </div>

          {/* Kolom kanan: alur 3 langkah editorial bersih tanpa nested card */}
          <div className="space-y-5 border-t border-white/10 pt-8 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            <ol className="space-y-6">
              {steps.map((step, index) => (
                <li key={step.title} className="flex items-start gap-3.5">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/20 font-mono text-[11px] font-semibold tabular-nums text-white">
                    {index + 1}
                  </span>
                  <div className="space-y-1">
                    <h3 className="text-[14.5px] font-semibold text-white">{step.title}</h3>
                    <p className="text-[13px] leading-relaxed text-zinc-400">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="flex items-start gap-2.5 border-t border-white/10 pt-5 text-[12px] leading-relaxed text-zinc-400">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>
                {pickLang(
                  lang,
                  'No auto-charge at the end of the free month. You decide whether to continue on Feb 1.',
                  'Tanpa potongan otomatis saat bulan gratis berakhir. Anda yang memutuskan lanjut pada 1 Februari.',
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Baris bawah: komunitas + disclaimer risiko */}
        <div className="mt-14 flex flex-col justify-between gap-5 border-t border-white/10 pt-7 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5 text-[12px] leading-relaxed text-zinc-400">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
            <p className="max-w-xl">
              {pickLang(
                lang,
                'Trading involves risk of capital loss. Imaginary Liquidity provides automated signal and execution tooling, not investment advice.',
                'Trading mengandung risiko kehilangan modal. Imaginary Liquidity menyediakan alat bantu sinyal dan eksekusi otomatis, bukan saran investasi.',
              )}{' '}
              <Link
                to="/legal/risk"
                className="text-zinc-200 underline underline-offset-4 hover:text-white"
              >
                {pickLang(lang, 'Read risk disclosure', 'Baca pengungkapan risiko')}
              </Link>
              .
            </p>
          </div>

          {hasSocial && (
            <div className="flex flex-wrap items-center gap-4 text-[12.5px] font-medium text-zinc-300">
              {socialLinks?.discord && (
                <a
                  href={socialLinks.discord}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-white"
                >
                  Discord
                </a>
              )}
              {socialLinks?.telegram && (
                <a
                  href={socialLinks.telegram}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-white"
                >
                  Telegram
                </a>
              )}
              {socialLinks?.x && (
                <a
                  href={socialLinks.x}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-white"
                >
                  X
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
