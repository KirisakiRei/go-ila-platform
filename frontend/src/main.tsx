import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { installInspectGuard } from './lib/inspect-guard'
import { resolveLegacyBridgeRedirect } from './lib/platform'
import { installMobileZoomLock } from './lib/viewport-lock'
import './styles/globals.css'

if (typeof window !== 'undefined') {
  const hasNativeBridge = Boolean(
    window.ILADesktop || window.RekaviaDesktop || window.ILANative || window.RekaviaNative,
  )
  const nav = navigator as Navigator & {
    userAgentData?: { brands?: Array<{ brand: string }> }
  }
  const isWebView2 = Boolean(
    nav.userAgentData?.brands?.some((b) => /WebView2/i.test(b.brand)),
  )
  let alreadyBounced = false
  try {
    alreadyBounced = window.sessionStorage.getItem('ila:legacy_wv2_bounce') === '1'
  } catch {
    // Abaikan bila storage diblokir
  }
  const redirectTo = resolveLegacyBridgeRedirect({
    hostname: window.location.hostname,
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
    hasNativeBridge,
    isWebView2,
    alreadyBounced,
  })
  if (redirectTo) {
    if (window.location.hostname.toLowerCase() === 'ilatrading.com') {
      try {
        window.sessionStorage.setItem('ila:legacy_wv2_bounce', '1')
      } catch {
        // Abaikan bila storage diblokir
      }
    }
    window.location.replace(redirectTo)
  }
}

installInspectGuard()
installMobileZoomLock()

const container = document.getElementById('root')

if (!container) {
  throw new Error('Elemen #root tidak ditemukan. Periksa index.html.')
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
