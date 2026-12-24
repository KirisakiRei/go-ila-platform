import { request } from './http'
import type { PublicSignalPreview } from '@/types/public-signal'
import type { AnnouncementItem, FaqItem, PageContent, PublicStatus } from '@/types/system'

export const publicContentApi = {
  faq: (lang?: 'en' | 'id') => request<FaqItem[]>(lang === 'en' ? '/faq?lang=en' : '/faq'),
  announcements: () => request<AnnouncementItem[]>('/announcements'),
  status: () => request<PublicStatus>('/status'),
  page: (slug: string, lang?: 'en' | 'id') =>
    request<PageContent>(lang === 'en' ? `/pages/${slug}?lang=en` : `/pages/${slug}`),
  signalPreview: (symbols?: string[]) =>
    request<PublicSignalPreview>(
      symbols && symbols.length > 0
        ? `/signals/preview?symbols=${encodeURIComponent(symbols.join(','))}`
        : '/signals/preview',
    ),
}
