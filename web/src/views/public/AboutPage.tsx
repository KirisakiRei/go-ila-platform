'use client'

import { usePublicLang } from '@/lib/public-lang'
import { PublicContentPage } from './ContentPage'
import { pageTitle } from './lib/page-title'

export default function AboutPage() {
  const [lang] = usePublicLang()
  return <PublicContentPage slug="tentang" fallbackTitle={pageTitle('tentang', lang)} />
}
