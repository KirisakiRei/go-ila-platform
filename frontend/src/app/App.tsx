import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { AuthProvider } from '@/features/auth/AuthProvider'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import { AppUpdateModal } from '@/features/releases/AppUpdateModal'
import { AppRoutes } from './AppRoutes'
import { resolveAppBasename } from '@/lib/platform'

/**
 * QueryClient dibuat sekali di level modul agar cache tidak ter-reset
 * setiap render. Retry dibatasi karena kegagalan autentikasi tidak akan
 * membaik dengan pengulangan.
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
})

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {/* Panel pelanggan dilayani di akar `/` pada subdomain app.* dan di `/app`
          pada mode domain tunggal legacy / pengembangan lokal. */}
      <BrowserRouter basename={resolveAppBasename()}>
        {/* Dua sesi berdampingan: pelanggan dan admin memakai cookie berbeda,
            sehingga keduanya tidak saling membuka atau menutup pintu. */}
        <AuthProvider>
          <AdminAuthProvider>
            <ErrorBoundary>
              <AppUpdateModal />
              <AppRoutes />
            </ErrorBoundary>
          </AdminAuthProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
