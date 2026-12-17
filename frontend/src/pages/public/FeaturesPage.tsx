import { usePublicLang } from '@/lib/public-lang'
import { PublicContentPage } from './ContentPage'
import { pageTitle } from './lib/page-title'

export default function FeaturesPage() {
  const [lang] = usePublicLang()
  return <PublicContentPage slug="fitur" fallbackTitle={pageTitle('fitur', lang)} />
}
