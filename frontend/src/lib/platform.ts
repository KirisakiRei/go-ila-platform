import { getDesktopBridge } from '@/lib/desktop-bridge'

export type AppPlatform = 'desktop' | 'android' | 'web'

export function getAppPlatform(): AppPlatform {
  if (typeof window === 'undefined') return 'web'
  if (getDesktopBridge()) return 'desktop'
  if (window.ILANative ?? window.RekaviaNative) return 'android'
  return 'web'
}

export function isNativeConnectorApp(): boolean {
  return getAppPlatform() !== 'web'
}

/**
 * Menandakan frontend sedang dijalankan dari subdomain panel pelanggan
 * khusus (mis. app.ilatrading.com) yang melayani rute langsung di akar `/`.
 */
export function isAppSubdomainHost(hostname?: string): boolean {
  const host = (
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')
  ).toLowerCase()
  return host.startsWith('app.')
}

/**
 * Menandakan frontend sedang dijalankan dari subdomain panel admin khusus
 * (mis. admin-app.ilatrading.com).
 */
export function isAdminSubdomainHost(hostname?: string): boolean {
  const host = (
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')
  ).toLowerCase()
  return host.startsWith('admin-app.') || host.startsWith('admin.')
}

/**
 * Basename React Router untuk panel pelanggan:
 * - `/` saat berjalan di subdomain `app.*`
 * - `/app` saat berjalan di domain tunggal legacy atau dev lokal (`localhost:3000/app`).
 */
export function resolveAppBasename(hostname?: string): string {
  return isAppSubdomainHost(hostname) ? '/' : '/app'
}

/**
 * Mengembalikan asal (origin) situs publik untuk tautan Bantuan & Legal:
 * - Di `app.ilatrading.com` / `admin-app.ilatrading.com` -> `https://ilatrading.com`
 * - Dapat ditimpa lewat `VITE_PUBLIC_SITE_URL`
 * - Di lokal (`localhost:3000`) jatuh ke origin saat ini.
 */
export function getPublicSiteOrigin(): string {
  const envOrigin = (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined)?.trim()
  if (envOrigin) return envOrigin.replace(/\/+$/, '')
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase()
    if (host.startsWith('app.') || host.startsWith('admin-app.') || host.startsWith('admin.')) {
      const rootDomain = host.replace(/^(app|admin-app|admin)\./, '')
      return `${window.location.protocol}//${rootDomain}`
    }
    return window.location.origin
  }
  return 'https://ilatrading.com'
}

/** Menyusun URL penuh ke halaman situs publik (mis. `/bantuan`, `/legal/risk`). */
export function publicSiteUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  return `${getPublicSiteOrigin()}${cleanPath}`
}

/**
 * Mengembalikan asal (origin) panel pelanggan untuk tautan aplikasi seperti `/daftar?invite=...`:
 * - Dapat ditimpa lewat `VITE_APP_URL`
 * - Di `app.ilatrading.com` -> origin saat ini (`https://app.ilatrading.com`)
 * - Di `admin-app.ilatrading.com` / `admin.ilatrading.com` -> `https://app.ilatrading.com`
 * - Di apex non-lokal (`ilatrading.com`) -> `https://app.ilatrading.com`
 * - Di lokal (`localhost`, `127.0.0.1`) -> origin saat ini.
 */
export function getAppSiteOrigin(): string {
  const envOrigin = (import.meta.env.VITE_APP_URL as string | undefined)?.trim()
  if (envOrigin) return envOrigin.replace(/\/+$/, '')
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase()
    if (host.startsWith('app.')) {
      return window.location.origin
    }
    if (host.startsWith('admin-app.') || host.startsWith('admin.')) {
      const rootDomain = host.replace(/^(admin-app|admin)\./, '')
      return `${window.location.protocol}//app.${rootDomain}`
    }
    if (host === 'localhost' || host === '127.0.0.1') {
      return window.location.origin
    }
    return `${window.location.protocol}//app.${host.replace(/^www\./, '')}`
  }
  return 'https://app.ilatrading.com'
}

/** Menyusun URL penuh ke halaman panel pelanggan (mis. `/daftar?invite=KODE`). */
export function appSiteUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  return `${getAppSiteOrigin()}${cleanPath}`
}

/**
 * Menentukan URL redirect lintas-domain antara rekavia.com (domain lama) dan
 * ilatrading.com (domain baru):
 * - Browser biasa di rekavia.com/app/* langsung dialihkan ke ilatrading.com.
 * - WebView2 Desktop App lama (v1.4.11) yang sempat nyangkut di ilatrading.com
 *   akibat cache HTTP 301 dikembalikan sekali ke rekavia.com dengan query baru
 *   (bypass cache 301) agar window.RekaviaDesktop aktif dan auto-updater 1-klik
 *   bisa memasang v1.4.12.
 */
export function resolveLegacyBridgeRedirect(opts: {
  hostname: string
  pathname: string
  search: string
  hash: string
  hasNativeBridge: boolean
  isWebView2: boolean
  alreadyBounced: boolean
}): string | null {
  const host = opts.hostname.toLowerCase()
  if (host === 'rekavia.com' && !opts.hasNativeBridge) {
    return `https://ilatrading.com${opts.pathname}${opts.search}${opts.hash}`
  }
  if (
    host === 'ilatrading.com' &&
    !opts.hasNativeBridge &&
    opts.isWebView2 &&
    !opts.alreadyBounced
  ) {
    const path = opts.pathname.startsWith('/app') ? opts.pathname : '/app/'
    const target = new URL(`https://rekavia.com${path}${opts.search}${opts.hash}`)
    target.searchParams.set('legacy_bridge', '1')
    return target.toString()
  }
  return null
}

/**
 * Membuka tautan eksternal/lintas-bundle secara aman:
 * - Windows Desktop: browser default sistem lewat RekaviaDesktop.openExternal
 * - Android APK: Chrome Custom Tabs lewat RekaviaNative.openExternalUrl
 * - Web browser: tab baru dengan noopener,noreferrer
 */
export function openExternalSafe(pathOrUrl: string): void {
  if (typeof window === 'undefined') return
  const resolved = pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')
    ? pathOrUrl
    : new URL(pathOrUrl, window.location.origin).toString()

  const desktop = getDesktopBridge()
  if (desktop) {
    void desktop.openExternal(resolved)
    return
  }
  const android = (window.ILANative ?? window.RekaviaNative) as
    | (NonNullable<Window['RekaviaNative']> & { openExternalUrl?: (url: string) => boolean })
    | undefined
  if (android && typeof android.openExternalUrl === 'function') {
    android.openExternalUrl(resolved)
    return
  }
  window.open(resolved, '_blank', 'noopener,noreferrer')
}
