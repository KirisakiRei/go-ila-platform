import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/app-links'
import FeaturesPage from '@/views/public/FeaturesPage'

export const metadata: Metadata = {
  title: 'Fitur ILA — ILA Signal, ILA Auto Trade & ILA AI',
  description:
    'Pelajari cara kerja ILA Signal (ILA 2.0 & ILA 3.0), eksekusi MT5 lewat ILA Auto Trade dengan Break Even dan Partial Close, serta asisten trading ILA AI.',
  alternates: { canonical: `${SITE_URL}/fitur` },
}

export default function FiturPage() {
  return <FeaturesPage />
}
