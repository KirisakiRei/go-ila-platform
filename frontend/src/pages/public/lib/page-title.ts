import type { PublicLang } from '@/lib/public-lang'

/**
 * Nama halaman publik untuk keadaan kosong.
 */
const TITLES_ID: Record<string, string> = {
  fitur: 'Fitur',
  harga: 'Harga',
  tentang: 'Tentang',
  bantuan: 'Pusat Bantuan',
  legal: 'Dokumen Legal',
}

const TITLES_EN: Record<string, string> = {
  fitur: 'Features',
  harga: 'Pricing',
  tentang: 'About',
  bantuan: 'Help Center',
  legal: 'Legal Center',
}

/** pageTitle mengembalikan nama halaman sesuai bahasa aktif. */
export function pageTitle(slug: string, lang: PublicLang = 'en'): string {
  const table = lang === 'en' ? TITLES_EN : TITLES_ID
  return table[slug] ?? (lang === 'en' ? 'Page' : 'Halaman')
}
