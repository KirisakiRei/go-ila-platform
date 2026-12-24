import type { Metadata } from 'next'
import { HelpTimezoneView } from '@/features/help/HelpTimezoneView'
import { SITE_URL } from '@/lib/app-links'

export const metadata: Metadata = {
  title: 'Sesi Pasar & Zona Waktu (New York ET & WIB)',
  description:
    'Penjelasan perbedaan jam acuan pasar New York (ET) dan zona waktu WIB di dashboard Imaginary Liquidity beserta jadwal sesi aktif.',
  alternates: { canonical: `${SITE_URL}/bantuan/zona-waktu` },
}

export default function BantuanZonaWaktuPage() {
  return <HelpTimezoneView surface="public" />
}
