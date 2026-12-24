'use client'

import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Clock } from 'lucide-react'
import { Link } from '@/lib/router-compat'
import { type PublicLang, usePublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { cn } from '@/lib/utils'
import { getHelpTopics } from './helpTopics'

const SESSION_ROWS: Record<PublicLang, { label: string; day: string; time: string }[]> = {
  id: [
    { label: 'Buka mingguan', day: 'Minggu', time: '17:00' },
    { label: 'Sesi London', day: 'Senin–Jumat', time: '03:00' },
    { label: 'Sesi New York', day: 'Senin–Jumat', time: '08:00' },
    { label: 'Tutup sesi New York', day: 'Senin–Jumat', time: '17:00' },
    { label: 'Tutup mingguan', day: 'Jumat', time: '17:00' },
  ],
  en: [
    { label: 'Weekly open', day: 'Sunday', time: '17:00' },
    { label: 'London session', day: 'Monday–Friday', time: '03:00' },
    { label: 'New York session', day: 'Monday–Friday', time: '08:00' },
    { label: 'New York session close', day: 'Monday–Friday', time: '17:00' },
    { label: 'Weekly close', day: 'Friday', time: '17:00' },
  ],
}

function translateMarketLabel(label: string, lang: PublicLang): string {
  if (lang === 'id') return label
  const normalized = label.trim().toLowerCase()
  if (normalized === 'buka' || normalized === 'pasar buka') return 'Open'
  if (normalized === 'tutup' || normalized === 'pasar tutup') return 'Closed'
  if (normalized.includes('tutup mingguan')) return 'Weekly close'
  if (normalized.includes('buka mingguan')) return 'Weekly open'
  if (normalized.includes('sesi london')) return 'London session'
  if (normalized.includes('sesi new york')) return 'New York session'
  return label
}

function shiftWIB(time: string, offsetMinutes: number): string {
  const [hours = NaN, minutes = NaN] = time.split(':').map(Number)
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return '—'

  const total = (hours * 60 + minutes + offsetMinutes + 24 * 60) % (24 * 60)
  const hh = String(Math.floor(total / 60)).padStart(2, '0')
  const mm = String(total % 60).padStart(2, '0')
  return `${hh}:${mm}`
}

function offsetWIBMenit(pair?: { wib: string; ny: string }): number {
  if (!pair) return 11 * 60
  const parse = (value: string) => {
    const match = value.match(/(\d{1,2}):(\d{2})/)
    if (!match) return null
    return Number(match[1]) * 60 + Number(match[2])
  }
  const wib = parse(pair.wib)
  const ny = parse(pair.ny)
  if (wib === null || ny === null) return 11 * 60

  const diff = wib - ny
  return diff < 0 ? diff + 24 * 60 : diff
}

/**
 * HelpTimezoneView menjawab pertanyaan paling sering tentang dua jam di dashboard.
 * Dipakai bersama oleh halaman publik `/bantuan/zona-waktu` dan dalam dashboard `/app/panduan/zona-waktu`.
 */
export function HelpTimezoneView({ surface }: { surface: 'public' | 'app' }) {
  const [publicLang] = usePublicLang()
  const lang: PublicLang = surface === 'app' ? 'id' : publicLang
  const isEn = lang === 'en'
  const basePath = surface === 'app' ? '/panduan' : '/bantuan'

  const { data } = useQuery({
    queryKey: ['public', 'status'],
    queryFn: publicContentApi.status,
  })

  const offset = offsetWIBMenit(data?.time_pair)
  const market = data?.market
  const rows = SESSION_ROWS[lang]

  const topics = getHelpTopics(lang)
  const currentIndex = topics.findIndex((item) => item.slug === 'zona-waktu')
  const prevTopic = currentIndex > 0 ? topics[currentIndex - 1] : null
  const nextTopic =
    currentIndex >= 0 && currentIndex < topics.length - 1 ? topics[currentIndex + 1] : null

  return (
    <div
      className={cn(
        surface === 'public' ? 'bg-secondary/40 text-foreground' : 'text-foreground',
      )}
    >
      <div
        className={cn(
          'mx-auto w-full',
          surface === 'public'
            ? 'max-w-4xl px-4 pt-8 pb-20 sm:px-6 sm:pt-12 sm:pb-24'
            : 'max-w-4xl pb-12',
        )}
      >
        <nav aria-label={isEn ? 'Breadcrumb' : 'Jejak navigasi'} className="text-[13px] text-muted-foreground">
          <ol className="flex flex-wrap items-center gap-1">
            {surface === 'public' && (
              <>
                <li>
                  <Link
                    to="/"
                    className="inline-flex min-h-[36px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
                  >
                    {isEn ? 'Home' : 'Beranda'}
                  </Link>
                </li>
                <li aria-hidden="true">/</li>
              </>
            )}
            <li>
              <Link
                to={basePath}
                className="inline-flex min-h-[36px] items-center rounded-md px-1.5 transition-colors hover:text-foreground"
              >
                {isEn ? 'Help Center' : 'Pusat Bantuan'}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li aria-current="page" className="px-1.5 font-medium text-foreground">
              {isEn ? 'Market Sessions & Timezones' : 'Sesi Pasar & Zona Waktu'}
            </li>
          </ol>
        </nav>

        <header className="mt-5">
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 font-medium text-foreground">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? '2 min read' : 'Bacaan 2 menit'}
            </span>
          </div>
          <h1 className="mt-3 text-balance text-[26px] font-semibold leading-tight tracking-[-0.02em] text-foreground sm:text-[32px]">
            {isEn ? 'Why are there two clocks?' : 'Kenapa ada dua jam di dashboard?'}
          </h1>
          <p className="mt-3 max-w-[68ch] text-[15px] leading-relaxed text-muted-foreground">
            {isEn
              ? 'We display two clocks because each answers a different question: one tracks the market, and the other tracks your daily limits.'
              : 'Platform menampilkan dua jam karena masing-masing menjawab kebutuhan yang berbeda. Satu menjadi acuan pasar, satu lagi menjadi acuan batas harian Anda.'}
          </p>
        </header>

        <blockquote className="mt-7 rounded-2xl border border-foreground/15 bg-foreground p-5 text-[15px] leading-relaxed text-background sm:p-6">
          <p className="max-w-[68ch] font-medium">
            {isEn
              ? '"Trading sessions follow New York time. Your daily cycle follows WIB. Both point to the exact same moment—only the calendar day differs."'
              : '"Jam trading mengikuti New York. Hitungan hari Anda mengikuti WIB. Keduanya menunjuk ke waktu yang sama, hanya nama harinya yang berbeda."'}
          </p>
        </blockquote>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-[12px] font-semibold text-muted-foreground">New York</p>
            <h2 className="mt-1 text-[16px] font-semibold text-foreground">
              {isEn ? 'Market clock' : 'Jam pasar'}
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
              {isEn
                ? 'Setup evaluation, Time Cycles, and market session windows follow New York time because institutional liquidity rotates around this benchmark.'
                : 'Penilaian setup, Time Cycle, dan jadwal sesi pasar mengikuti jam New York karena perputaran likuiditas utama bergerak pada acuan tersebut.'}
            </p>
            {data?.time_pair?.ny && (
              <p className="mt-3 inline-flex rounded-md bg-secondary px-2.5 py-1 text-[12.5px] font-medium text-foreground tabular">
                {isEn ? `Now ${data.time_pair.ny} NY` : `Saat ini ${data.time_pair.ny} NY`}
              </p>
            )}
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-[12px] font-semibold text-muted-foreground">
              {isEn ? 'Western Indonesian Time' : 'Waktu Indonesia Barat'}
            </p>
            <h2 className="mt-1 text-[16px] font-semibold text-foreground">
              {isEn ? 'Daily cycle in WIB' : 'Siklus harian WIB'}
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
              {isEn
                ? 'Daily trade quota resets and daily drawdown caps follow the WIB calendar date and reset cleanly at 00:00 WIB.'
                : 'Reset kuota transaksi harian dan batas kerugian harian akun mengikuti tanggal WIB dan kembali ke nol setiap pukul 00.00 WIB.'}
            </p>
            {data?.time_pair?.wib && (
              <p className="mt-3 inline-flex rounded-md bg-secondary px-2.5 py-1 text-[12.5px] font-medium text-foreground tabular">
                {isEn ? `Now ${data.time_pair.wib} WIB` : `Saat ini ${data.time_pair.wib} WIB`}
              </p>
            )}
          </div>
        </div>

        <section className="mt-9">
          <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-foreground">
            {isEn ? 'Session schedule' : 'Jadwal sesi pasar'}
          </h2>
          <p className="mt-1.5 max-w-[68ch] text-[14px] leading-relaxed text-muted-foreground">
            {isEn
              ? 'WIB hours below are calculated live from the current server offset when you open this page.'
              : 'Jam WIB di bawah ini dihitung otomatis dari selisih waktu server terbaru saat Anda membuka halaman ini.'}
          </p>
          <div className="mt-4 overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[460px] border-collapse text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-border bg-secondary/70">
                  <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-foreground">
                    {isEn ? 'Event' : 'Kejadian'}
                  </th>
                  <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-foreground">
                    {isEn ? 'Day' : 'Hari'}
                  </th>
                  <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-foreground">
                    New York
                  </th>
                  <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-foreground">
                    WIB
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {rows.map((row) => (
                  <tr key={row.label} className="transition-colors hover:bg-secondary/35">
                    <th scope="row" className="px-4 py-3 font-medium text-foreground">
                      {row.label}
                    </th>
                    <td className="px-4 py-3 text-muted-foreground">{row.day}</td>
                    <td className="px-4 py-3 text-muted-foreground tabular">{row.time}</td>
                    <td className="px-4 py-3 font-medium text-foreground tabular">
                      {shiftWIB(row.time, offset)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 max-w-[68ch] text-[13px] leading-relaxed text-muted-foreground">
            {isEn
              ? 'When New York enters or leaves Daylight Saving Time, WIB hours shift by one hour. This table updates automatically on every visit.'
              : 'Saat New York beralih ke Daylight Saving Time, jam WIB ikut bergeser satu jam. Tabel ini selalu menyesuaikan secara otomatis setiap kali halaman dibuka.'}
          </p>
        </section>

        <section className="mt-8 rounded-xl border border-border bg-card p-5 sm:p-6">
          <h2 className="text-[16px] font-semibold tracking-tight text-foreground">
            {isEn
              ? 'I traded at 23:00 and 01:00 WIB. Why are they counted as two separate days?'
              : 'Saya trading pukul 23.00 dan 01.00 WIB. Kenapa dihitung dua hari berbeda?'}
          </h2>
          <p className="mt-2 max-w-[68ch] text-[14.5px] leading-relaxed text-muted-foreground">
            {isEn
              ? '23:00 WIB and 01:00 WIB fall on two different WIB calendar dates, and your daily quota resets right at 00:00 WIB.'
              : 'Pukul 23.00 WIB dan 01.00 WIB sudah melewati tengah malam sehingga jatuh pada dua tanggal WIB yang berbeda. Karena batas harian mengikuti tanggal WIB, kuota Anda otomatis direset pada pukul 00.00 WIB.'}
          </p>
        </section>

        {market && (
          <section className="mt-4 rounded-xl border border-border bg-card p-5 sm:p-6">
            <h2 className="text-[16px] font-semibold tracking-tight text-foreground">
              {isEn ? 'Current market status' : 'Status pasar saat ini'}
            </h2>
            <p className="mt-2 max-w-[68ch] text-[14.5px] leading-relaxed text-muted-foreground">
              {isEn ? 'Market is currently ' : 'Pasar sedang '}
              <span className="font-semibold text-foreground">
                {translateMarketLabel(market.label, lang)}
              </span>
              .
              {market.next_label && (
                <>
                  {' '}
                  {isEn ? 'Next change: ' : 'Perubahan berikutnya '}
                  {translateMarketLabel(market.next_label, lang).toLowerCase()}
                  {isEn ? ' at ' : ' pada '}
                  <span className="font-medium text-foreground tabular">
                    {market.next_change_pair.wib} WIB
                  </span>
                  {' · '}
                  <span className="tabular">{market.next_change_pair.ny} NY</span>.
                </>
              )}
            </p>
          </section>
        )}

        {(prevTopic || nextTopic) && (
          <nav
            aria-label={isEn ? 'Adjacent guides' : 'Panduan sebelumnya dan berikutnya'}
            className="mt-10 grid gap-3 border-t border-border pt-6 sm:grid-cols-2"
          >
            {prevTopic ? (
              <Link
                to={`${basePath}/${prevTopic.slug}`}
                className="group flex flex-col justify-between rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/40"
              >
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                  <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" aria-hidden="true" />
                  {isEn ? 'Previous guide' : 'Panduan sebelumnya'}
                </span>
                <span className="mt-1.5 text-[14.5px] font-semibold text-foreground">
                  {prevTopic.title}
                </span>
              </Link>
            ) : (
              <div className="hidden sm:block" />
            )}

            {nextTopic && (
              <Link
                to={`${basePath}/${nextTopic.slug}`}
                className="group flex flex-col justify-between rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-foreground/40 sm:items-end sm:text-right"
              >
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                  {isEn ? 'Next guide' : 'Panduan berikutnya'}
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </span>
                <span className="mt-1.5 text-[14.5px] font-semibold text-foreground">
                  {nextTopic.title}
                </span>
              </Link>
            )}
          </nav>
        )}
      </div>
    </div>
  )
}
