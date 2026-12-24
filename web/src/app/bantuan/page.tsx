import type { Metadata } from 'next'
import { JsonLd } from '@/components/seo/JsonLd'
import { HelpCenterView } from '@/features/help/HelpCenterView'
import { SITE_URL } from '@/lib/app-links'

export const metadata: Metadata = {
  title: 'Pusat Bantuan — Panduan Broker, VPS Windows, Risiko & Kamus Istilah',
  description:
    'Panduan lengkap Imaginary Liquidity: cara menghubungkan MetaTrader 5, cTrader Open API (termasuk BYO Open API), Match-Trader, Binance, Bybit, OKX, penyiapan VPS Windows, dan kamus istilah trading.',
  alternates: { canonical: `${SITE_URL}/bantuan` },
}

const HELP_FAQ_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: [
    {
      '@type': 'Question',
      name: 'Bagaimana cara menghubungkan MetaTrader 5 (MT5) ke Imaginary Liquidity?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Unduh aplikasi ILA Desktop Windows untuk pemasangan 1 klik ke MetaTrader 5, atau pasang Expert Advisor (EA) ILAConnector secara manual di VPS Windows beserta pengaturan WebRequest.',
      },
    },
    {
      '@type': 'Question',
      name: 'Apakah cTrader di ILA mendukung Open API pribadi (BYO Open API)?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Ya. Anda dapat menghubungkan akun cTrader menggunakan aplikasi default ILA atau memasukkan Client ID dan Client Secret dari aplikasi Open API cTrader milik Anda sendiri untuk isolasi akun prop firm.',
      },
    },
    {
      '@type': 'Question',
      name: 'Apakah ILA boleh digunakan pada akun Prop Firm?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Sebelum menghubungkan akun prop firm, pastikan aturan prop firm Anda mengizinkan penggunaan Expert Advisor atau eksekusi via API pihak ketiga. Kepatuhan terhadap aturan prop firm menjadi tanggung jawab penuh pengguna.',
      },
    },
    {
      '@type': 'Question',
      name: 'Apakah saya harus selalu menyalakan komputer untuk menjalankan ILA?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Untuk cTrader, Match-Trader, Binance, Bybit, dan OKX Futures, koneksi berjalan di cloud tanpa perlu PC menyala. Khusus MetaTrader 5, terminal MT5 perlu tetap online di PC atau VPS Windows selama jam trading.',
      },
    },
  ],
}

export default function BantuanPage() {
  return (
    <>
      <JsonLd data={HELP_FAQ_SCHEMA} />
      <HelpCenterView surface="public" />
    </>
  )
}
