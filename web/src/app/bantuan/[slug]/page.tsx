import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { JsonLd } from '@/components/seo/JsonLd'
import { HelpCenterView } from '@/features/help/HelpCenterView'
import { getHelpTopics } from '@/features/help/helpTopics'
import { SITE_URL } from '@/lib/app-links'

export const dynamicParams = false

export function generateStaticParams() {
  return getHelpTopics('id')
    .filter((topic) => topic.slug !== 'zona-waktu')
    .map((topic) => ({ slug: topic.slug }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const topic = getHelpTopics('id').find((item) => item.slug === slug)
  if (!topic) {
    return { title: 'Topik Bantuan Tidak Ditemukan' }
  }
  return {
    title: `${topic.title} — Pusat Bantuan`,
    description: topic.summary,
    alternates: { canonical: `${SITE_URL}/bantuan/${topic.slug}` },
    openGraph: {
      title: `${topic.title} | Pusat Bantuan Imaginary Liquidity`,
      description: topic.summary,
      url: `${SITE_URL}/bantuan/${topic.slug}`,
      type: 'article',
      images: [{ url: '/brand/og-image.png', width: 1200, height: 630, alt: 'Imaginary Liquidity' }],
    },
  }
}

const GLOSSARY_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'DefinedTermSet',
  name: 'Kamus Istilah Trading & Imaginary Liquidity (ILA)',
  url: `${SITE_URL}/bantuan/kamus-istilah`,
  hasDefinedTerm: [
    {
      '@type': 'DefinedTerm',
      name: 'CISD (Change in State of Delivery)',
      description: 'Konfirmasi perubahan kendali arah harga setelah candle ditutup melewati area referensi struktur pasar.',
    },
    {
      '@type': 'DefinedTerm',
      name: 'C2 Closure',
      description: 'Penutupan candle kedua pada rangkaian sweep likuiditas yang menandai validasi awal reversal.',
    },
    {
      '@type': 'DefinedTerm',
      name: 'ILAConnector',
      description: 'Expert Advisor resmi Imaginary Liquidity untuk menjembatani sinyal dan eksekusi order pada terminal MetaTrader 5.',
    },
    {
      '@type': 'DefinedTerm',
      name: 'BYO Open API (Bring Your Own Open API)',
      description: 'Opsi menghubungkan cTrader memakai Client ID dan Client Secret milik pengguna sendiri dari portal Spotware Open API.',
    },
  ],
}

const VPS_HOWTO_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'HowTo',
  name: 'Cara Menyiapkan VPS Windows untuk MetaTrader 5 di Imaginary Liquidity',
  description:
    'Panduan spesifikasi minimum VPS Windows dan langkah resmi membuat instance Windows Server di AWS Lightsail atau EC2 untuk menjalankan MT5 24 jam.',
  step: [
    {
      '@type': 'HowToStep',
      name: 'Pilih paket VPS Windows sesuai jumlah terminal MT5',
      text: 'Gunakan minimal 2 vCPU dan 2 GB RAM untuk 1–2 terminal MT5, atau 4 GB RAM untuk 3–5 terminal MT5.',
    },
    {
      '@type': 'HowToStep',
      name: 'Buat instance Windows Server dan pasang Billing Alert',
      text: 'Siapkan instance Windows Server di penyedia VPS seperti AWS Lightsail atau EC2, lalu aktifkan pengingat tagihan agar biaya terkendali.',
    },
    {
      '@type': 'HowToStep',
      name: 'Pasang MetaTrader 5 dan ILA Desktop atau EA ILAConnector',
      text: 'Masuk lewat Remote Desktop (RDP), pasang MetaTrader 5 broker Anda, lalu hubungkan lewat ILA Desktop Windows atau pasang file EA dan konfigurasi WebRequest.',
    },
  ],
}

export default async function BantuanTopicPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const topic = getHelpTopics('id').find((item) => item.slug === slug)
  if (!topic) notFound()

  return (
    <>
      {slug === 'kamus-istilah' && <JsonLd data={GLOSSARY_SCHEMA} />}
      {slug === 'vps-windows' && <JsonLd data={VPS_HOWTO_SCHEMA} />}
      <HelpCenterView surface="public" initialSlug={slug} />
    </>
  )
}
