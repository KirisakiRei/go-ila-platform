export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://ilatrading.com').replace(
  /\/+$/,
  '',
)

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'https://api.ilatrading.com').replace(
  /\/+$/,
  '',
)

export const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://app.ilatrading.com').replace(
  /\/+$/,
  '',
)

/**
 * Mengubah path dashboard (`/app/login`, `/login`, `/app/register?paket=basic`)
 * menjadi URL penuh ke subdomain aplikasi pelanggan (`https://app.ilatrading.com/...`).
 */
export function appUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  const stripped =
    normalized === '/app'
      ? '/'
      : normalized.startsWith('/app/')
        ? normalized.slice(4)
        : normalized
  return `${APP_URL}${stripped}`
}

export function siteUrl(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`
  return `${SITE_URL}${clean}`
}
