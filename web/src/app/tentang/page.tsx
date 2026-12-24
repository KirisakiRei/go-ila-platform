import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/app-links'
import AboutPage from '@/views/public/AboutPage'

export const metadata: Metadata = {
  title: 'Tentang Kami — Imaginary Liquidity',
  description:
    'Mengenal pendekatan disiplin, arsitektur keamanan konektor, dan filosofi riset pasar di balik platform Imaginary Liquidity (ILA).',
  alternates: { canonical: `${SITE_URL}/tentang` },
}

export default function TentangPage() {
  return <AboutPage />
}
