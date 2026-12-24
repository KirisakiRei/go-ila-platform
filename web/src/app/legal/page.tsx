import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/app-links'
import LegalCenterPage from '@/views/public/legal/LegalCenterPage'

export const metadata: Metadata = {
  title: 'Legal Center — Ketentuan Layanan, Privasi & Disclaimer Risiko',
  description:
    'Portal dokumen legal resmi Imaginary Liquidity: Syarat & Ketentuan, Kebijakan Privasi, Disclaimer Risiko Trading & Prop Firm, Kebijakan Pengembalian Dana, dan Penggunaan Wajar.',
  alternates: { canonical: `${SITE_URL}/legal` },
}

export default function LegalIndexPage() {
  return <LegalCenterPage />
}
