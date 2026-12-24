import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { installInspectGuard } from './lib/inspect-guard'
import { installMobileZoomLock } from './lib/viewport-lock'
import './styles/globals.css'

// Pengunjung browser biasa yang masih membuka bookmark rekavia.com/app/* langsung
// dialihkan ke ilatrading.com; Desktop App & Android APK lama tetap diizinkan
// berjalan di rekavia.com agar bridge native & auto-updater 1-klik tetap aktif.
if (
  typeof window !== 'undefined' &&
  window.location.hostname.toLowerCase() === 'rekavia.com' &&
  !window.ILADesktop &&
  !window.RekaviaDesktop &&
  !window.ILANative &&
  !window.RekaviaNative
) {
  window.location.replace(
    `https://ilatrading.com${window.location.pathname}${window.location.search}${window.location.hash}`,
  )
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
