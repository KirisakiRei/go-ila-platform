'use client'

import { Link } from '@/lib/router-compat'
import { pickLang, type PublicLang } from '@/lib/public-lang'
import { cn } from '@/lib/utils'

/**
 * PublicRiskDisclaimer adalah pernyataan risiko standar lintas halaman publik
 * (/fitur, /harga, dll.) agar kalimat risiko konsisten dan tidak berulang beda-beda.
 */
export function PublicRiskDisclaimer({
  lang,
  maxWidthClass = 'max-w-[1360px]',
}: {
  lang: PublicLang
  maxWidthClass?: string
}) {
  return (
    <section className="border-t border-zinc-200/80 bg-white">
      <div className={cn('mx-auto w-full px-4 py-10 sm:px-6 lg:px-10', maxWidthClass)}>
        <div className="rounded-2xl border border-zinc-200 bg-[#fafafa] px-6 py-5 sm:px-8 sm:py-6">
          <h2 className="text-[13.5px] font-semibold text-[#09090b]">
            {pickLang(lang, 'Risk Disclaimer', 'Disclaimer Risiko')}
          </h2>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[#52525b]">
            {pickLang(
              lang,
              'Imaginary Liquidity is trading analysis and execution software, not a fund manager or financial advisor. Leveraged trading in Forex, commodities, indices, and crypto carries a high risk of loss that may exceed your initial deposit. Review our ',
              'Imaginary Liquidity adalah perangkat lunak analisis dan otomasi eksekusi trading, bukan pengelola dana maupun penasihat keuangan. Perdagangan Forex, komoditas, indeks, dan kripto dengan leverage memiliki risiko kerugian tinggi yang dapat melebihi modal awal. Baca rincian lengkapnya di halaman ',
            )}
            <Link
              to="/legal/risk"
              className="rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
            >
              {pickLang(lang, 'Trading Risk Disclaimer', 'Disclaimer Risiko Trading')}
            </Link>
            {pickLang(
              lang,
              ' before connecting a live trading account.',
              ' sebelum menghubungkan akun trading live.',
            )}
          </p>
        </div>
      </div>
    </section>
  )
}
