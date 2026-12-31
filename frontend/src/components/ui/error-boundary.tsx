import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from './button'

type ErrorBoundaryProps = {
  children: ReactNode
  fallbackTitle?: string
}

type ErrorBoundaryState = {
  hasError: boolean
}

const CHUNK_RELOAD_KEY = 'ila_chunk_reload_at'

function isStaleChunkError(error: Error): boolean {
  const msg = `${error.name || ''} ${error.message || ''}`
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
    msg,
  )
}

/**
 * ErrorBoundary menahan kesalahan render pada satu cabang komponen supaya
 * aplikasi tidak berubah menjadi layar putih kosong di hadapan pengguna.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Kesalahan tampilan tertangkap ErrorBoundary:', error, info.componentStack)
    // Setelah deploy baru, browser yang masih memegang indeks lama bisa gagal
    // mengunduh chunk lazy-loaded (404). Muat ulang otomatis 1 kali dengan cooldown 30 detik.
    if (isStaleChunkError(error)) {
      try {
        const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0')
        if (!Number.isFinite(last) || Date.now() - last > 30_000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
          window.location.reload()
        }
      } catch {
        // Abaikan bila sessionStorage diblokir.
      }
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 p-6 text-center">
          <h2 className="text-base font-semibold text-foreground">
            {this.props.fallbackTitle ?? 'Tampilan mengalami gangguan'}
          </h2>
          <p className="max-w-md text-xs text-muted-foreground">
            Bagian halaman ini gagal dimuat. Muat ulang halaman untuk melanjutkan tanpa kehilangan sesi Anda.
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              this.setState({ hasError: false })
              window.location.reload()
            }}
          >
            Muat Ulang Halaman
          </Button>
        </div>
      )
    }

    return this.props.children
  }
}
