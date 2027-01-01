import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { SITE_URL } from '@/lib/app-links'
import LegalCenterPage from '@/views/public/legal/LegalCenterPage'
import {
  getLegalDocuments,
  isLegalSlug,
  LEGAL_ORDER,
  type LegalSlug,
} from '@/views/public/legal/documents'

export const dynamicParams = false

export function generateStaticParams() {
  return LEGAL_ORDER.map((slug) => ({ slug }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  if (!isLegalSlug(slug)) {
    return { title: 'Dokumen Legal Tidak Ditemukan' }
  }
  const doc = getLegalDocuments('id')[slug]
  return {
    title: `${doc.title} — Legal Center`,
    description: doc.summary,
    alternates: { canonical: `${SITE_URL}/legal/${slug}` },
    openGraph: {
      title: `${doc.title} | Imaginary Liquidity`,
      description: doc.summary,
      url: `${SITE_URL}/legal/${slug}`,
      type: 'article',
      images: [{ url: '/brand/og-image.png', width: 1200, height: 630, alt: 'Imaginary Liquidity' }],
    },
  }
}

export default async function LegalSlugPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  if (!isLegalSlug(slug)) notFound()
  return <LegalCenterPage initialSlug={slug as LegalSlug} />
}
