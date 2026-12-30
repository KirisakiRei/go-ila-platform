import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/app-links'
import AboutPage from '@/views/public/AboutPage'

export const metadata: Metadata = {
  title: 'Tentang Kami — Imaginary Liquidity',
  description:
    'Kenali Imaginary Liquidity (ILA): platform perangkat lunak trading dari Indonesia yang menyatukan ILA Signal, ILA Auto Trade, dan ILA AI dengan kendali dana 100% di brokermu.',
  alternates: { canonical: `${SITE_URL}/tentang` },
}

export default function TentangPage() {
  return <AboutPage />
}
