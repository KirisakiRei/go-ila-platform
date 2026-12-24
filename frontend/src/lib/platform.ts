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
