import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import { AdminRoutes } from './AdminRoutes'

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

/**
 * AdminApp adalah akar mandiri untuk subdomain `admin-app.ilatrading.com`.
 * Hanya memuat AdminAuthProvider & AdminRoutes — tidak pernah memuat sesi
 * maupun bundel pelanggan.
 */
export function AdminApp() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AdminAuthProvider>
          <ErrorBoundary>
            <AdminRoutes />
          </ErrorBoundary>
        </AdminAuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
