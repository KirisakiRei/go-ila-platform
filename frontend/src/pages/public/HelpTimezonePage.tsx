import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { usePublicLang, type PublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'

/**
 * SESSION_ROWS adalah jadwal sesi dalam jam New York.
 *
 * Jam WIB sengaja tidak ditulis mati: selisihnya bergeser saat New York
 * menerapkan daylight saving, sehingga jam WIB dihitung dari jawaban server
 * pada saat halaman dibuka (plans/25 §2.3).
 */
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

/** shiftWIB menggeser jam "HH:MM" New York ke WIB dengan selisih dari server. */
function shiftWIB(time: string, offsetMinutes: number): string {
  const [hours = NaN, minutes = NaN] = time.split(':').map(Number)
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return '—'

  const total = (hours * 60 + minutes + offsetMinutes + 24 * 60) % (24 * 60)
  const hh = String(Math.floor(total / 60)).padStart(2, '0')
  const mm = String(total % 60).padStart(2, '0')
  return `${hh}:${mm}`
}

/** offsetWIBMenit menghitung selisih WIB terhadap New York dari pasangan waktu server. */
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
 * HelpTimezonePage menjawab pertanyaan yang paling sering muncul: mengapa
 * panel menampilkan dua jam sekaligus.
 */
export default function HelpTimezonePage() {
  const [lang] = usePublicLang()
  const isEn = lang === 'en'
  const { data } = useQuery({ queryKey: ['public', 'status'], queryFn: publicContentApi.status })

  const offset = offsetWIBMenit(data?.time_pair)
  const market = data?.market
  const rows = SESSION_ROWS[lang]

  return (
    <div className="bg-[#f5f5f7] text-[#09090b]">
      <div className="mx-auto w-full max-w-4xl px-4 pt-10 pb-20 sm:px-6 sm:pt-14 sm:pb-24">
        <nav aria-label={isEn ? 'Breadcrumb' : 'Jejak navigasi'} className="text-[12px] text-[#71717a]">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li>
              <Link to="/" className="transition-colors hover:text-[#09090b]">
                {isEn ? 'Home' : 'Beranda'}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li>
              <Link to="/bantuan" className="transition-colors hover:text-[#09090b]">
                {isEn ? 'Help Center' : 'Pusat Bantuan'}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li className="text-[#3f3f46]">
              {isEn ? 'Market sessions & timezones' : 'Sesi pasar & zona waktu'}
            </li>
          </ol>
        </nav>

        <header className="mt-8">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#71717a]">
            {isEn ? 'Help Center' : 'Pusat Bantuan'}
          </p>
          <h1 className="mt-2 text-balance text-[28px] font-semibold leading-tight tracking-tight sm:text-[36px]">
            {isEn ? 'Why are there two clocks?' : 'Kenapa ada dua jam?'}
          </h1>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#52525b]">
            {isEn
              ? 'We display two clocks because they answer two different questions: one for the market, and one for your daily limits.'
              : 'Kami memakai dua jam karena keduanya menjawab pertanyaan yang berbeda. Satu untuk pasar, satu untuk Anda.'}
          </p>
        </header>

        {/* Kalimat inti: harus muncul apa adanya (plans/25 §2.2). */}
        <blockquote className="mt-8 rounded-2xl border border-[#09090b]/85 bg-[#09090b] p-6 text-[15px] leading-relaxed text-white sm:p-7">
          <p className="font-medium">
            {isEn
              ? '"Trading sessions follow New York time. Your daily cycle follows WIB. Both point to the exact same moment—only the calendar day differs."'
              : '"Jam trading mengikuti New York. Hitungan hari Anda mengikuti WIB. Keduanya menunjuk ke waktu yang sama, hanya nama harinya yang berbeda."'}
          </p>
        </blockquote>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-zinc-200 bg-white p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#71717a]">
              New York
            </p>
            <p className="mt-1.5 text-[15px] font-semibold">
              {isEn ? 'Market clock' : 'Jam pasar'}
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-[#52525b]">
              {isEn
                ? 'Setup evaluation, Time Cycles, and market session windows follow New York time because institutional liquidity rotates around this benchmark.'
                : 'Penilaian setup, Time Cycle, dan jadwal sesi pasar mengikuti jam New York karena likuiditas utama bergerak pada acuan tersebut.'}
            </p>
            {data?.time_pair?.ny && (
              <p className="mt-3 text-[12px] font-medium text-[#52525b] tabular">
                {isEn ? `Currently ${data.time_pair.ny} NY` : `Saat ini ${data.time_pair.ny} NY`}
              </p>
            )}
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#71717a]">
              {isEn ? 'Western Indonesian Time (WIB)' : 'Waktu Indonesia Barat'}
            </p>
            <p className="mt-1.5 text-[15px] font-semibold">
              {isEn ? 'Daily cycle (WIB)' : 'Siklus Harian (WIB)'}
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-[#52525b]">
              {isEn
                ? 'Daily trade quota resets and daily drawdown caps are calculated by the WIB calendar date (resetting at 00:00 WIB).'
                : 'Reset kuota transaksi harian dan batas kerugian harian akun dihitung berdasarkan tanggal WIB (reset pukul 00.00 WIB).'}
            </p>
            {data?.time_pair?.wib && (
              <p className="mt-3 text-[12px] font-medium text-[#52525b] tabular">
                {isEn ? `Currently ${data.time_pair.wib} WIB` : `Saat ini ${data.time_pair.wib} WIB`}
              </p>
            )}
          </div>
        </div>

        {/* Tabel jadwal sesi, dihitung dari selisih waktu server. */}
        <section className="mt-10">
          <h2 className="text-[15px] font-semibold tracking-tight">
            {isEn ? 'Session schedule' : 'Jadwal sesi'}
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[#52525b]">
            {isEn
              ? 'WIB times below are computed from the live offset reported by the server when you opened this page.'
              : 'Jam WIB di bawah dihitung dari selisih waktu yang dilaporkan server saat halaman ini dibuka.'}
          </p>
          <div className="mt-4 overflow-hidden rounded-xl border border-zinc-200 bg-white">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="bg-[#f4f4f5]">
                  <th
                    scope="col"
                    className="border-b border-zinc-200 px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#3f3f46]"
                  >
                    {isEn ? 'Event' : 'Kejadian'}
                  </th>
                  <th
                    scope="col"
                    className="border-b border-zinc-200 px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#3f3f46]"
                  >
                    {isEn ? 'Day' : 'Hari'}
                  </th>
                  <th
                    scope="col"
                    className="border-b border-zinc-200 px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#3f3f46]"
                  >
                    New York
                  </th>
                  <th
                    scope="col"
                    className="border-b border-zinc-200 px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#3f3f46]"
                  >
                    WIB
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label} className="even:bg-[#fafafa]">
                    <th scope="row" className="border-b border-zinc-100 px-4 py-3 font-medium">
                      {row.label}
                    </th>
                    <td className="border-b border-zinc-100 px-4 py-3 text-[#52525b]">{row.day}</td>
                    <td className="border-b border-zinc-100 px-4 py-3 text-[#52525b] tabular">
                      {row.time}
                    </td>
                    <td className="border-b border-zinc-100 px-4 py-3 text-[#52525b] tabular">
                      {shiftWIB(row.time, offset)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[12px] leading-relaxed text-[#71717a]">
            {isEn
              ? 'When New York enters or leaves daylight saving time, WIB hours shift by one hour. This table updates automatically on every visit.'
              : 'Saat New York beralih ke daylight saving, jam WIB ikut bergeser satu jam. Tabel ini menampilkan nilai terbaru setiap kali halaman dibuka.'}
          </p>
        </section>

        {/* Kasus yang paling membingungkan. */}
        <section className="mt-10 rounded-xl border border-zinc-200 bg-white p-5 sm:p-6">
          <h2 className="text-[15px] font-semibold tracking-tight">
            {isEn
              ? 'I traded at 23:00 and 01:00 WIB. Why are they counted as two separate days?'
              : 'Saya trading pukul 23.00 dan 01.00 WIB. Mengapa dihitung dua hari?'}
          </h2>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[#52525b]">
            {isEn
              ? '23:00 WIB and 01:00 WIB fall on two different WIB calendar dates, and your daily cycle follows the WIB date. Daily quotas reset at 00:00 WIB.'
              : '23.00 WIB dan 01.00 WIB memang dua tanggal berbeda, dan siklus harian mengikuti tanggal WIB. Kuota harian Anda direset pada 00.00 WIB.'}
          </p>
        </section>

        {market && (
          <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-5 sm:p-6">
            <h2 className="text-[15px] font-semibold tracking-tight">
              {isEn ? 'Current market status' : 'Status pasar saat ini'}
            </h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-[#52525b]">
              {isEn ? 'Market is currently ' : 'Pasar sedang '}
              <span className="font-medium text-[#09090b]">
                {translateMarketLabel(market.label, lang)}
              </span>
              .
              {market.next_label && (
                <>
                  {' '}
                  {isEn ? 'Next: ' : 'Berikutnya '}
                  {translateMarketLabel(market.next_label, lang).toLowerCase()}
                  {isEn ? ' at ' : ' pada '}
                  {market.next_change_pair.wib} WIB ({market.next_change_pair.ny} NY).
                </>
              )}
            </p>
          </section>
        )}

        <div className="mt-10 flex flex-wrap gap-3 border-t border-zinc-200 pt-6">
          <Link
            to="/bantuan"
            className="inline-flex items-center justify-center rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-[13px] font-medium text-[#09090b] transition-colors hover:bg-zinc-100"
          >
            {isEn ? 'All help topics' : 'Semua topik bantuan'}
          </Link>
          <a
            href="mailto:dukungan@rekavia.com"
            className="inline-flex items-center justify-center rounded-lg bg-[#09090b] px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-zinc-800"
          >
            {isEn ? 'Contact support' : 'Hubungi dukungan'}
          </a>
        </div>
      </div>
    </div>
  )
}
