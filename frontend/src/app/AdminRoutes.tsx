import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AdminShell } from '@/features/admin/components/AdminShell'
import { AdminIdleGuard } from '@/features/admin/components/AdminIdleGuard'
import { RequireAdminPermission } from '@/features/admin/components/RequireAdminPermission'
import { useAdminAuth } from '@/features/admin/admin-auth-context'
import { FullPageLoading } from './FullPageLoading'
import { NotFoundPage } from './NotFoundPage'
import { ScrollToTop } from './ScrollToTop'

const AdminLoginPage = lazy(() => import('@/pages/admin/AdminLoginPage'))
const AdminHomePage = lazy(() => import('@/pages/admin/AdminHomePage'))
const AdminPairsPage = lazy(() => import('@/pages/admin/AdminPairsPage'))
const AdminReportsPage = lazy(() => import('@/pages/admin/AdminReportsPage'))
const AdminSignalsPage = lazy(() => import('@/pages/admin/AdminSignalsPage'))
const AdminSignalPairDetailPage = lazy(() => import('@/pages/admin/AdminSignalPairDetailPage'))
const AdminSignalTracePage = lazy(() => import('@/pages/admin/AdminSignalTracePage'))
const AdminUserDetailPage = lazy(() => import('@/pages/admin/AdminUserDetailPage'))
const AdminUsersPage = lazy(() => import('@/pages/admin/AdminUsersPage'))
const AdminInvitesPage = lazy(() => import('@/pages/admin/AdminInvitesPage'))
const AdminHealthPage = lazy(() => import('@/pages/admin/AdminHealthPage'))
const AdminDiscordPage = lazy(() => import('@/pages/admin/AdminDiscordPage'))
const BacktestPage = lazy(() => import('@/pages/BacktestPage'))
const BacktestHistoryPage = lazy(() => import('@/pages/BacktestHistoryPage'))
const BacktestDetailPage = lazy(() => import('@/pages/BacktestDetailPage'))
const BacktestEntryPage = lazy(() => import('@/pages/BacktestEntryPage'))
const AdminSystemControlHub = lazy(() =>
  import('@/pages/admin/AdminHubPages').then((m) => ({ default: m.AdminSystemControlHub })),
)
const AdminBillingHub = lazy(() =>
  import('@/pages/admin/AdminHubPages').then((m) => ({ default: m.AdminBillingHub })),
)
const AdminPromoHub = lazy(() =>
  import('@/pages/admin/AdminHubPages').then((m) => ({ default: m.AdminPromoHub })),
)
const AdminContentHub = lazy(() =>
  import('@/pages/admin/AdminHubPages').then((m) => ({ default: m.AdminContentHub })),
)
const AdminSupportHub = lazy(() =>
  import('@/pages/admin/AdminHubPages').then((m) => ({ default: m.AdminSupportHub })),
)
const AdminAuditAccessHub = lazy(() =>
  import('@/pages/admin/AdminHubPages').then((m) => ({ default: m.AdminAuditAccessHub })),
)

function AdminPage({ children }: { children: ReactNode }) {
  const { admin, isLoading } = useAdminAuth()

  if (isLoading) return <FullPageLoading label="Memeriksa sesi admin…" />
  if (!admin) return <Navigate to="/admin/login" replace />

  return (
    <>
      <AdminIdleGuard />
      <AdminShell actorEmail={admin.email}>{children}</AdminShell>
    </>
  )
}

function RedirectIfAdmin({ children }: { children: ReactNode }) {
  const { admin, isLoading } = useAdminAuth()

  if (isLoading) return <FullPageLoading label="Memeriksa sesi admin…" />
  if (admin) return <Navigate to="/admin" replace />
  return <>{children}</>
}

function RedirectAdminLegacyTab({
  to,
  defaultTab,
  tabOverrides,
}: {
  to: string
  defaultTab?: string
  tabOverrides?: Record<string, string>
}) {
  const { search } = useLocation()
  const params = new URLSearchParams(search)
  const rawTab = params.get('tab') ?? params.get('subtab') ?? ''
  if (rawTab && tabOverrides?.[rawTab]) {
    return <Navigate to={tabOverrides[rawTab]} replace />
  }
  const nextTab = rawTab || defaultTab
  const target = nextTab ? `${to}?tab=${encodeURIComponent(nextTab)}` : to
  return <Navigate to={target} replace />
}

/**
 * Rute panel admin terisolasi untuk entri `admin.html` (`admin-app.ilatrading.com`).
 * Akar `/` diarahkan ke `/admin` dan `/login` ke `/admin/login` agar seluruh
 * tautan internal `/admin/*` tetap konsisten tanpa duplikasi rute.
 */
export function AdminRoutes() {
  return (
    <>
      <ScrollToTop />
      <Suspense fallback={<FullPageLoading label="Memuat panel admin…" />}>
        <Routes>
          <Route path="/" element={<Navigate to="/admin" replace />} />
          <Route path="/login" element={<Navigate to="/admin/login" replace />} />
          <Route
            path="/admin/login"
            element={
              <RedirectIfAdmin>
                <AdminLoginPage />
              </RedirectIfAdmin>
            }
          />
          <Route
            path="/admin"
            element={
              <AdminPage>
                <AdminHomePage />
              </AdminPage>
            }
          />
          <Route
            path="/admin/pengguna"
            element={
              <AdminPage>
                <AdminUsersPage />
              </AdminPage>
            }
          />
          <Route
            path="/admin/pengguna/:id"
            element={
              <AdminPage>
                <AdminUserDetailPage />
              </AdminPage>
            }
          />
          <Route
            path="/admin/undangan"
            element={
              <AdminPage>
                <AdminInvitesPage />
              </AdminPage>
            }
          />
          <Route path="/admin/paket" element={<Navigate to="/admin/tagihan?tab=paket" replace />} />
          <Route
            path="/admin/pair"
            element={
              <AdminPage>
                <AdminPairsPage />
              </AdminPage>
            }
          />
          <Route path="/admin/pairs" element={<Navigate to="/admin/pair" replace />} />
          <Route
            path="/admin/promo"
            element={
              <AdminPage>
                <AdminPromoHub />
              </AdminPage>
            }
          />
          <Route
            path="/admin/kupon"
            element={<RedirectAdminLegacyTab to="/admin/promo" defaultTab="kupon" />}
          />
          <Route
            path="/admin/tagihan"
            element={
              <AdminPage>
                <AdminBillingHub />
              </AdminPage>
            }
          />
          <Route
            path="/admin/dukungan"
            element={
              <AdminPage>
                <AdminSupportHub />
              </AdminPage>
            }
          />
          <Route
            path="/admin/laporan-bug"
            element={<RedirectAdminLegacyTab to="/admin/dukungan" defaultTab="bug" />}
          />
          <Route
            path="/admin/kode-kredit"
            element={<Navigate to="/admin/promo?tab=kredit" replace />}
          />
          <Route
            path="/admin/laporan"
            element={
              <AdminPage>
                <AdminReportsPage />
              </AdminPage>
            }
          />
          <Route
            path="/admin/audit"
            element={
              <AdminPage>
                <AdminAuditAccessHub />
              </AdminPage>
            }
          />
          <Route
            path="/admin/pengaturan-sistem"
            element={<Navigate to="/admin/kontrol-sistem?tab=flags" replace />}
          />
          <Route
            path="/admin/kesehatan"
            element={
              <AdminPage>
                <RequireAdminPermission permission="system.view">
                  <AdminHealthPage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route path="/admin/engine" element={<Navigate to="/admin/kesehatan" replace />} />
          <Route path="/admin/runner" element={<Navigate to="/admin/kesehatan" replace />} />
          <Route
            path="/admin/kesehatan-broker"
            element={<Navigate to="/admin/kesehatan" replace />}
          />
          <Route
            path="/admin/kontrol-sistem"
            element={
              <AdminPage>
                <AdminSystemControlHub />
              </AdminPage>
            }
          />
          <Route
            path="/admin/pemeliharaan"
            element={
              <RedirectAdminLegacyTab
                to="/admin/kontrol-sistem"
                defaultTab="mode"
                tabOverrides={{ discord: '/admin/discord' }}
              />
            }
          />
          <Route
            path="/admin/discord"
            element={
              <AdminPage>
                <RequireAdminPermission permission="system.settings">
                  <AdminDiscordPage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route
            path="/admin/konten"
            element={
              <AdminPage>
                <AdminContentHub />
              </AdminPage>
            }
          />
          <Route
            path="/admin/konten/legal"
            element={<Navigate to="/admin/konten?tab=legal" replace />}
          />
          <Route
            path="/admin/konten/halaman"
            element={<Navigate to="/admin/konten?tab=halaman" replace />}
          />
          <Route
            path="/admin/sinyal"
            element={
              <AdminPage>
                <RequireAdminPermission permission="signal.view">
                  <AdminSignalsPage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route
            path="/admin/sinyal/pair/:symbol"
            element={
              <AdminPage>
                <RequireAdminPermission permission="signal.view">
                  <AdminSignalPairDetailPage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route
            path="/admin/sinyal/:id"
            element={
              <AdminPage>
                <RequireAdminPermission permission="signal.trace">
                  <AdminSignalTracePage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route
            path="/admin/backtest"
            element={
              <AdminPage>
                <RequireAdminPermission permission="signal.view">
                  <BacktestPage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route
            path="/admin/backtest/riwayat"
            element={
              <AdminPage>
                <RequireAdminPermission permission="signal.view">
                  <BacktestHistoryPage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route
            path="/admin/backtest/:id"
            element={
              <AdminPage>
                <RequireAdminPermission permission="signal.view">
                  <BacktestDetailPage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route
            path="/admin/backtest/:id/:seq"
            element={
              <AdminPage>
                <RequireAdminPermission permission="signal.view">
                  <BacktestEntryPage />
                </RequireAdminPermission>
              </AdminPage>
            }
          />
          <Route
            path="/admin/rbac"
            element={
              <RedirectAdminLegacyTab
                to="/admin/audit"
                defaultTab="role"
                tabOverrides={{ user: '/admin/audit?tab=staf', role: '/admin/audit?tab=role' }}
              />
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </>
  )
}
