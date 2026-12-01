import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PublicApp } from '@/app/PublicApp'
import { installInspectGuard } from '@/lib/inspect-guard'
import { installMobileZoomLock } from '@/lib/viewport-lock'
import '@/styles/globals.css'

installInspectGuard()
installMobileZoomLock()

const container = document.getElementById('root')

if (!container) {
  throw new Error('Elemen #root tidak ditemukan. Periksa index.html.')
}

createRoot(container).render(
  <StrictMode>
    <PublicApp />
  </StrictMode>,
)
