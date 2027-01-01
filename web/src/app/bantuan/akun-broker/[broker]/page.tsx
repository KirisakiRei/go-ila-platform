import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { JsonLd } from '@/components/seo/JsonLd'
import { findBrokerGuide, getBrokerGuides } from '@/features/help/brokerGuides'
import { HelpCenterView } from '@/features/help/HelpCenterView'
import { SITE_URL } from '@/lib/app-links'

export const dynamicParams = false

export function generateStaticParams() {
  return getBrokerGuides('id').map((guide) => ({ broker: guide.slug }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ broker: string }>
}): Promise<Metadata> {
  const { broker } = await params
  const guide = findBrokerGuide('id', broker)
  if (!guide) {
    return { title: 'Panduan Broker Tidak Ditemukan' }
  }
  return {
    title: `Cara Menghubungkan ${guide.name} — Panduan Akun Broker`,
    description: guide.summary,
    alternates: { canonical: `${SITE_URL}/bantuan/akun-broker/${guide.slug}` },
    openGraph: {
      title: `Panduan Koneksi ${guide.name} | Imaginary Liquidity`,
      description: guide.summary,
      url: `${SITE_URL}/bantuan/akun-broker/${guide.slug}`,
      type: 'article',
      images: [{ url: '/brand/og-image.png', width: 1200, height: 630, alt: 'Imaginary Liquidity' }],
    },
  }
}

export default async function BantuanBrokerPage({
  params,
}: {
  params: Promise<{ broker: string }>
}) {
  const { broker } = await params
  const guide = findBrokerGuide('id', broker)
  if (!guide) notFound()

  const howToSchema = {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: `Cara Menghubungkan ${guide.name} ke Imaginary Liquidity`,
    description: guide.summary,
    step: guide.prerequisites.map((item, idx) => ({
      '@type': 'HowToStep',
      position: idx + 1,
      name: `Persiapan ${idx + 1}`,
      text: item,
    })),
  }

  return (
    <>
      <JsonLd data={howToSchema} />
      <HelpCenterView surface="public" initialSlug="akun-broker" initialSubSlug={guide.slug} />
    </>
  )
}
