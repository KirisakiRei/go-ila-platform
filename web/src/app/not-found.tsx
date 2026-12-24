import type { Metadata } from 'next'
import NotFoundPage from '@/views/public/NotFoundPage'

export const metadata: Metadata = {
  title: 'Halaman Tidak Ditemukan',
  robots: { index: false, follow: false },
}

export default function NotFound() {
  return <NotFoundPage />
}
