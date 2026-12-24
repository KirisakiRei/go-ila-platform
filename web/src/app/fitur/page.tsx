import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/app-links'
import FeaturesPage from '@/views/public/FeaturesPage'

export const metadata: Metadata = {
  title: 'Fitur Platform — Radar Sinyal, Manajemen Risiko & Konektor Broker',
  description:
    'Pelajari cara kerja radar ILA 2.0 & ILA 3.0, kalkulasi lot dinamis, proteksi Auto BE & Trailing SL, serta konektor MT5, cTrader Open API, Match-Trader, dan Crypto Futures.',
  alternates: { canonical: `${SITE_URL}/fitur` },
}

export default function FiturPage() {
  return <FeaturesPage />
}
