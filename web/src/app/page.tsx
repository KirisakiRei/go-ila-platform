import type { Metadata } from 'next'
import { JsonLd } from '@/components/seo/JsonLd'
import { SITE_URL } from '@/lib/app-links'
import LandingPage from '@/views/public/LandingPage'

export const metadata: Metadata = {
  title: 'Imaginary Liquidity (ILA) — Platform Sinyal & Eksekusi Trading Otomatis',
  description:
    'Radar pasar berbasis ICT, MMXM, dan Quarterly Theory dengan kalkulasi risiko otomatis, Auto Break Even, Trailing SL, dan konektor ke MT5, cTrader, Match-Trader, serta Crypto Futures.',
  alternates: { canonical: `${SITE_URL}/` },
}

const SOFTWARE_APP_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Imaginary Liquidity (ILA)',
  applicationCategory: 'FinanceApplication',
  operatingSystem: 'Web, Windows, Android',
  url: SITE_URL,
  description:
    'Perangkat lunak analitik likuiditas pasar dan otomasi eksekusi trading berbasis ICT, MMXM, dan Quarterly Theory dengan proteksi risiko per transaksi.',
  offers: {
    '@type': 'AggregateOffer',
    priceCurrency: 'USD',
    lowPrice: '0',
    offerCount: '3',
  },
}

export default function HomePage() {
  return (
    <>
      <JsonLd data={SOFTWARE_APP_SCHEMA} />
      <LandingPage />
    </>
  )
}
