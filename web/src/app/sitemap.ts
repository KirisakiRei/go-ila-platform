import type { MetadataRoute } from 'next'
import { getBrokerGuides } from '@/features/help/brokerGuides'
import { getHelpTopics } from '@/features/help/helpTopics'
import { SITE_URL } from '@/lib/app-links'
import { LEGAL_ORDER } from '@/views/public/legal/documents'

export const dynamic = 'force-static'

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date()

  const corePages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, lastModified: now, changeFrequency: 'weekly', priority: 1.0 },
    { url: `${SITE_URL}/fitur`, lastModified: now, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${SITE_URL}/harga`, lastModified: now, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${SITE_URL}/bantuan`, lastModified: now, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${SITE_URL}/bantuan/zona-waktu`, lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/tentang`, lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/legal`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
  ]

  const helpTopicPages: MetadataRoute.Sitemap = getHelpTopics('id')
    .filter((topic) => topic.slug !== 'zona-waktu')
    .map((topic) => ({
      url: `${SITE_URL}/bantuan/${topic.slug}`,
      lastModified: now,
      changeFrequency: 'weekly',
      priority: topic.slug === 'akun-broker' || topic.slug === 'kamus-istilah' || topic.slug === 'vps-windows' ? 0.85 : 0.75,
    }))

  const brokerPages: MetadataRoute.Sitemap = getBrokerGuides('id').map((guide) => ({
    url: `${SITE_URL}/bantuan/akun-broker/${guide.slug}`,
    lastModified: now,
    changeFrequency: 'weekly',
    priority: 0.85,
  }))

  const legalPages: MetadataRoute.Sitemap = LEGAL_ORDER.map((slug) => ({
    url: `${SITE_URL}/legal/${slug}`,
    lastModified: now,
    changeFrequency: 'monthly',
    priority: 0.5,
  }))

  return [...corePages, ...helpTopicPages, ...brokerPages, ...legalPages]
}
