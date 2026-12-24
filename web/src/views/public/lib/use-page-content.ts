'use client'

import { useQuery } from '@tanstack/react-query'
import { usePublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'

/**
 * usePageContent membaca isi halaman publik dari server sesuai bahasa aktif.
 */
export function usePageContent(slug: string) {
  const [lang] = usePublicLang()
  return useQuery({
    queryKey: ['public', 'page', slug, lang],
    queryFn: () => publicContentApi.page(slug, lang),
    // Isi halaman jarang berubah; menyimpannya sebentar membuat pindah
    // halaman terasa langsung tanpa permintaan ulang.
    staleTime: 5 * 60 * 1000,
    retry: false,
  })
}
