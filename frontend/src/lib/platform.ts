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
