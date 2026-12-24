import type { Metadata } from 'next'
import { Inter, JetBrains_Mono } from 'next/font/google'
import type { ReactNode } from 'react'
import { PublicProviders } from '@/components/providers/PublicProviders'
import { JsonLd } from '@/components/seo/JsonLd'
import { SITE_URL } from '@/lib/app-links'
import './globals.css'

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
})

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-jetbrains-mono',
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Imaginary Liquidity (ILA) — Platform Sinyal & Eksekusi Trading Otomatis',
    template: '%s | Imaginary Liquidity (ILA)',
  },
  description:
    'Platform radar sinyal dan eksekusi trading otomatis berbasis ICT, MMXM, dan Quarterly Theory untuk Forex, XAUUSD, Indeks, dan Crypto Futures (MT5, cTrader, Match-Trader, Binance, Bybit, OKX).',
  applicationName: 'Imaginary Liquidity',
  authors: [{ name: 'Imaginary Liquidity', url: SITE_URL }],
  creator: 'Imaginary Liquidity',
  publisher: 'Imaginary Liquidity',
  keywords: [
    'Imaginary Liquidity',
    'ILA Trading',
    'auto trade MT5',
    'cTrader Open API',
    'sinyal ICT MMXM',
    'Quarterly Theory trading',
    'EA MetaTrader 5',
    'trading automation Indonesia',
  ],
  alternates: {
    canonical: SITE_URL,
  },
  openGraph: {
    type: 'website',
    locale: 'id_ID',
    alternateLocale: ['en_US'],
    url: SITE_URL,
    siteName: 'Imaginary Liquidity',
    title: 'Imaginary Liquidity (ILA) — Platform Sinyal & Eksekusi Trading Otomatis',
    description:
      'Radar sinyal terstruktur ICT, MMXM, dan Quarterly Theory dengan manajemen risiko otomatis dan eksekusi ke MT5, cTrader, Match-Trader, serta Crypto Futures.',
    images: [
      {
        url: '/brand/logo-dark-128.png',
        width: 128,
        height: 128,
        alt: 'Imaginary Liquidity Logo',
      },
    ],
  },
  twitter: {
    card: 'summary',
    title: 'Imaginary Liquidity (ILA) — Platform Sinyal & Eksekusi Trading Otomatis',
    description:
      'Radar sinyal ICT, MMXM, dan Quarterly Theory dengan eksekusi terukur untuk MT5, cTrader, Match-Trader, dan Crypto Futures.',
    images: ['/brand/logo-dark-128.png'],
  },
  icons: {
    icon: [
      { url: '/brand/logo-light-64.png', sizes: '64x64', type: 'image/png' },
      { url: '/brand/logo-light-128.png', sizes: '128x128', type: 'image/png' },
    ],
    apple: '/brand/logo-light-128.png',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-snippet': -1,
      'max-image-preview': 'large',
      'max-video-preview': -1,
    },
  },
}

const ORGANIZATION_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Imaginary Liquidity',
  alternateName: 'ILA',
  url: SITE_URL,
  logo: `${SITE_URL}/brand/logo-light-128.png`,
  contactPoint: {
    '@type': 'ContactPoint',
    email: 'support@ilatrading.com',
    contactType: 'customer support',
    availableLanguage: ['Indonesian', 'English'],
  },
}

const WEBSITE_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'Imaginary Liquidity',
  alternateName: 'ILA Trading',
  url: SITE_URL,
  inLanguage: ['id-ID', 'en-US'],
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans">
        <JsonLd data={ORGANIZATION_SCHEMA} />
        <JsonLd data={WEBSITE_SCHEMA} />
        <PublicProviders>{children}</PublicProviders>
      </body>
    </html>
  )
}
