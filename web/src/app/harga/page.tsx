import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/app-links'
import PricingPage from '@/views/public/PricingPage'

export const metadata: Metadata = {
  title: 'Paket & Harga — Free, Basic & Plus',
  description:
    'Bandingkan paket Imaginary Liquidity dari mode pantau gratis hingga eksekusi otomatis multi-akun broker (2 hingga 10 akun) dengan akses konektor lokal MT5, cTrader, dan Crypto Futures.',
  alternates: { canonical: `${SITE_URL}/harga` },
}

export default function HargaPage() {
  return <PricingPage />
}
