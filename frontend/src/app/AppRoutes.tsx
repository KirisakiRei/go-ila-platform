import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { AdminShell } from '@/features/admin/components/AdminShell'
import { AdminIdleGuard } from '@/features/admin/components/AdminIdleGuard'
import { RequireAdminPermission } from '@/features/admin/components/RequireAdminPermission'
import { useAdminAuth } from '@/features/admin/admin-auth-context'
import { resolveSafeNextPath, useAuthContext } from '@/features/auth/hooks/use-auth'
import { isAppSubdomainHost } from '@/lib/platform'
import { useAccessMode } from '@/lib/use-invite-only'
import ApprovePage from '@/pages/ApprovePage'
import DashboardPage from '@/pages/DashboardPage'
import ForgotPasswordPage from '@/pages/ForgotPasswordPage'
import LoginPage from '@/pages/LoginPage'
import PositionsPage from '@/pages/PositionsPage'
import RegisterPage from '@/pages/RegisterPage'
import ResetPasswordPage from '@/pages/ResetPasswordPage'
import SettingsPage from '@/pages/SettingsPage'
import SignalsPage from '@/pages/SignalsPage'
import AccountsPage from '@/pages/AccountsPage'
import AccountDetailPage from '@/pages/AccountDetailPage'
import BillingPage from '@/pages/BillingPage'
import BillingHistoryPage from '@/pages/BillingHistoryPage'
import InvoiceDetailPage from '@/pages/InvoiceDetailPage'
import CheckoutPage from '@/pages/CheckoutPage'
import OnboardingPage from '@/pages/OnboardingPage'
import SecuritySettingsPage from '@/pages/SecuritySettingsPage'
import LaporkanBugPage from '@/pages/LaporkanBugPage'
import RiwayatLaporanBugPage from '@/pages/RiwayatLaporanBugPage'
import DetailLaporanBugPage from '@/pages/DetailLaporanBugPage'
import ProfilPage from '@/pages/ProfilPage'
import PerangkatPage from '@/pages/PerangkatPage'
import NotifikasiPage from '@/pages/NotifikasiPage'
import { FullPageLoading } from './FullPageLoading'
import { NotFoundPage } from './NotFoundPage'
import { ScrollToTop } from './ScrollToTop'

// Halaman berat & seluruh panel admin dimuat malas (code-splitting) agar
// pengunjung halaman masuk/dashboard pelanggan tidak mengunduh bundel admin.
const ManualJournalPage = lazy(() => import('@/pages/ManualJournalPage'))
const ManualJournalDetailPage = lazy(() => import('@/pages/ManualJournalDetailPage'))
const AssistantPage = lazy(() => import('@/pages/AssistantPage'))
const BacktestPage = lazy(() => import('@/pages/BacktestPage'))
const BacktestHistoryPage = lazy(() => import('@/pages/BacktestHistoryPage'))
const BacktestDetailPage = lazy(() => import('@/pages/BacktestDetailPage'))
const BacktestEntryPage = lazy(() => import('@/pages/BacktestEntryPage'))
const LegalCenterPage = lazy(() => import('@/pages/public/legal/LegalCenterPage'))
const PublicShowcasePage = lazy(() => import('@/pages/public/PublicShowcasePage'))
const HelpPage = lazy(() => import('@/pages/HelpPage'))
const UserInvitesPage = lazy(() => import('@/pages/UserInvitesPage'))
const DiscordCallbackPage = lazy(() => import('@/pages/DiscordCallbackPage'))
const PreLaunchLobbyPage = lazy(() => import('@/pages/PreLaunchLobbyPage'))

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

function RequireAuth({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuthContext()
  const location = useLocation()
  if (!isAuthenticated) {
    const intended = `${location.pathname}${location.search}`
    const shouldPreserve = intended && intended !== '/' && intended !== '/dashboard'
    const target = shouldPreserve ? `/login?next=${encodeURIComponent(intended)}` : '/login'
    return <Navigate to={target} replace />
  }
  return <>{children}</>
}

function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuthContext()
  const location = useLocation()
  if (isAuthenticated) {
    const next = new URLSearchParams(location.search).get('next')
    return <Navigate to={resolveSafeNextPath(next)} replace />
  }
  return <>{children}</>
}



/**
 * AdminPage membungkus halaman panel admin dan menuntut sesi admin.
 *
 * Panel admin memakai cookie sesi sendiri di server. Karena itu yang diperiksa
 * di sini bukan sesi pelanggan: masuk sebagai pelanggan tidak membuka panel,
 * dan admin yang belum masuk diarahkan ke pintu admin, bukan pintu pelanggan.
 */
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

/** RedirectIfAdmin masuk: admin yang sudah bersesi tidak perlu melihat pintunya. */
function RedirectIfAdmin({ children }: { children: ReactNode }) {
  const { admin, isLoading } = useAdminAuth()

  if (isLoading) return <FullPageLoading label="Memeriksa sesi admin…" />
  if (admin) return <Navigate to="/admin" replace />
  return <>{children}</>
}

/** RequireAdminRole menjaga rute khusus admin/superadmin di dalam app pelanggan (mis. Backtest). */
function RequireAdminRole({ children }: { children: ReactNode }) {
  const { user } = useAuthContext()
  if (user?.role !== 'admin' && user?.role !== 'superadmin') {
    return <Navigate to="/dashboard" replace />
  }
  return <>{children}</>
}

/** Halaman dalam kerangka aplikasi; user dijamin tersedia oleh RequireAuth. */
/** Pengguna Pioneer tidak menampilkan halaman Langganan/Billing. */
function HalamanNonPioneer({ children }: { children: ReactNode }) {
  const { user } = useAuthContext()
  if (user?.tier === 'pioneer') {
    return <Navigate to="/dashboard" replace />
  }
  return <>{children}</>
}

function canBypassPreRegister(
  user:
    | { role?: string; tier?: string; registration_source?: string; can_generate_invites?: boolean }
    | null
    | undefined,
): boolean {
  if (!user) return false
  return (
    user.role === 'admin' ||
    user.role === 'superadmin' ||
    user.tier === 'pioneer' ||
    user.registration_source === 'invite' ||
    user.can_generate_invites === true
  )
}

function ShellPage({ children }: { children: ReactNode }) {
  const { user } = useAuthContext()
  const { accessMode, isLoading: isAccessModeLoading } = useAccessMode()
  if (!user) return null
  const bypassLobby = canBypassPreRegister(user)
  if (!bypassLobby && isAccessModeLoading) {
    return <FullPageLoading label="Memuat sesi…" />
  }
  if (accessMode === 'pre_register' && !bypassLobby) {
    return <Navigate to="/lobby" replace />
  }
  return <AppShell user={user}>{children}</AppShell>
}

export /**
 * RedirectLegacyTab menjaga bookmark/tautan lama yang membawa query `?tab=`
 * agar mendarat di tab tujuan yang benar tanpa kehilangan konteks.
 */
function RedirectLegacyTab({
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

export function AppRoutes() {
  const { isLoading, user } = useAuthContext()
  const { accessMode, isLoading: isAccessModeLoading } = useAccessMode()
  const location = useLocation()

  const isAdminPath = location.pathname.startsWith('/admin')
  if (isAppSubdomainHost() && isAdminPath) {
    return <NotFoundPage />
  }
  const isPublicLegalPath =
    location.pathname === '/legal' ||
    location.pathname.startsWith('/legal/') ||
    location.pathname.startsWith('/live/')
  const needsPreRegisterGate = Boolean(user) && !canBypassPreRegister(user) && !isAdminPath && !isPublicLegalPath

  if (isLoading || (needsPreRegisterGate && isAccessModeLoading)) {
    return <FullPageLoading label="Memuat sesi…" />
  }

  // Selama mode pre_register, atau saat mode invite_only untuk pendaftar
  // pre_register, pengguna non-admin/non-pioneer tidak pernah me-mount
  // AppShell maupun halaman dashboard (0 flash, 0 request dashboard).
  const lockedToPreRegisterLobby =
    needsPreRegisterGate &&
    (accessMode === 'pre_register' ||
      (accessMode === 'invite_only' && user?.registration_source === 'pre_register'))

  if (lockedToPreRegisterLobby) {
    return (
      <>
        <ScrollToTop />
        <Suspense fallback={<FullPageLoading label="Memuat halaman…" />}>
          <Routes>
            <Route path="/lobby" element={<PreLaunchLobbyPage />} />
            <Route path="/discord/callback" element={<DiscordCallbackPage />} />
            <Route path="/legal" element={<LegalCenterPage />} />
            <Route path="/legal/:slug" element={<LegalCenterPage />} />
            <Route path="/live/:slug" element={<PublicShowcasePage />} />
            <Route path="*" element={<Navigate to="/lobby" replace />} />
          </Routes>
        </Suspense>
      </>
    )
  }

  return (
    <>
      {/* Panel pelanggan juga perlu kembali ke atas saat berpindah halaman. */}
      <ScrollToTop />
      <Suspense fallback={<FullPageLoading label="Memuat halaman…" />}>
      <Routes>
        <Route path="/live/:slug" element={<PublicShowcasePage />} />
        <Route
          path="/login"
          element={
            <RedirectIfAuthenticated>
              <LoginPage />
            </RedirectIfAuthenticated>
          }
        />
        <Route
          path="/register"
          element={
            <RedirectIfAuthenticated>
              <RegisterPage />
            </RedirectIfAuthenticated>
          }
        />
        {/* Alias di dalam panel supaya /app/daftar?invite=KODE juga bekerja.
            Alamat resmi yang dibagikan tetap /daftar?invite=KODE di akar situs. */}
        <Route
          path="/daftar"
          element={
            <RedirectIfAuthenticated>
              <RegisterPage />
            </RedirectIfAuthenticated>
          }
        />
        <Route
          path="/lupa-sandi"
          element={
            <RedirectIfAuthenticated>
              <ForgotPasswordPage />
            </RedirectIfAuthenticated>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <RedirectIfAuthenticated>
              <ForgotPasswordPage />
            </RedirectIfAuthenticated>
          }
        />
        <Route
          path="/reset-password"
          element={
            <RedirectIfAuthenticated>
              <ResetPasswordPage />
            </RedirectIfAuthenticated>
          }
        />

        <Route
          path="/"
          element={<Navigate to="/dashboard" replace />}
        />
        <Route
          path="/lobby"
          element={
            <RequireAuth>
              <PreLaunchLobbyPage />
            </RequireAuth>
          }
        />
        <Route
          path="/dashboard"
          element={
            <RequireAuth>
              <ShellPage>
                <DashboardPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/mulai"
          element={
            <RequireAuth>
              <ShellPage>
                <OnboardingPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/sinyal"
          element={
            <RequireAuth>
              <ShellPage>
                <SignalsPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/jurnal"
          element={
            <RequireAuth>
              <ShellPage>
                <ManualJournalPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/jurnal/:id"
          element={
            <RequireAuth>
              <ShellPage>
                <ManualJournalDetailPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/posisi"
          element={
            <RequireAuth>
              <ShellPage>
                <PositionsPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/akun"
          element={
            <RequireAuth>
              <ShellPage>
                <AccountsPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/akun/:id"
          element={
            <RequireAuth>
              <ShellPage>
                <AccountDetailPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/undangan"
          element={
            <RequireAuth>
              <ShellPage>
                <UserInvitesPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/strategi"
          element={
            <RequireAuth>
              <Navigate to="/sinyal?watchlist=1" replace />
            </RequireAuth>
          }
        />
        <Route
          path="/asisten"
          element={
            <RequireAuth>
              <ShellPage>
                <Suspense fallback={<FullPageLoading label="Memuat ILA AI..." contained />}>
                  <AssistantPage />
                </Suspense>
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/backtest"
          element={
            <RequireAuth>
              <RequireAdminRole>
                <ShellPage>
                  <BacktestPage />
                </ShellPage>
              </RequireAdminRole>
            </RequireAuth>
          }
        />
        {/* Riwayat didahulukan sebelum pola :id supaya "riwayat" tidak
            terbaca sebagai ID run. Dua rute terakhir bertingkat: satu run,
            lalu satu entry di dalamnya. */}
        <Route
          path="/backtest/riwayat"
          element={
            <RequireAuth>
              <RequireAdminRole>
                <ShellPage>
                  <BacktestHistoryPage />
                </ShellPage>
              </RequireAdminRole>
            </RequireAuth>
          }
        />
        <Route
          path="/backtest/:id"
          element={
            <RequireAuth>
              <RequireAdminRole>
                <ShellPage>
                  <BacktestDetailPage />
                </ShellPage>
              </RequireAdminRole>
            </RequireAuth>
          }
        />
        <Route
          path="/backtest/:id/:seq"
          element={
            <RequireAuth>
              <RequireAdminRole>
                <ShellPage>
                  <BacktestEntryPage />
                </ShellPage>
              </RequireAdminRole>
            </RequireAuth>
          }
        />

        <Route
          path="/pengaturan"
          element={
            <RequireAuth>
              <ShellPage>
                <SettingsPage />
              </ShellPage>
            </RequireAuth>
          }
        />

        <Route
          path="/pengaturan/notifikasi"
          element={
            <RequireAuth>
              <ShellPage>
                <NotifikasiPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/pengaturan/keamanan"
          element={
            <RequireAuth>
              <ShellPage>
                <SecuritySettingsPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/pengaturan/profil"
          element={
            <RequireAuth>
              <ShellPage>
                <ProfilPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/pengaturan/perangkat"
          element={
            <RequireAuth>
              <ShellPage>
                <PerangkatPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/panduan"
          element={
            <RequireAuth>
              <ShellPage>
                <HelpPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/panduan/:topik"
          element={
            <RequireAuth>
              <ShellPage>
                <HelpPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/panduan/:topik/:subtopik"
          element={
            <RequireAuth>
              <ShellPage>
                <HelpPage />
              </ShellPage>
            </RequireAuth>
          }
        />

        <Route
          path="/laporkan-bug"
          element={
            <RequireAuth>
              <ShellPage>
                <LaporkanBugPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/laporkan-bug/riwayat"
          element={
            <RequireAuth>
              <ShellPage>
                <RiwayatLaporanBugPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/laporkan-bug/riwayat/:id"
          element={
            <RequireAuth>
              <ShellPage>
                <DetailLaporanBugPage />
              </ShellPage>
            </RequireAuth>
          }
        />
        <Route
          path="/langganan"
          element={
            <RequireAuth>
              <HalamanNonPioneer>
                <ShellPage>
                  <BillingPage />
                </ShellPage>
              </HalamanNonPioneer>
            </RequireAuth>
          }
        />
        <Route
          path="/langganan/riwayat"
          element={
            <RequireAuth>
              <HalamanNonPioneer>
                <ShellPage>
                  <BillingHistoryPage />
                </ShellPage>
              </HalamanNonPioneer>
            </RequireAuth>
          }
        />
        <Route
          path="/langganan/invoice/:number"
          element={
            <RequireAuth>
              <HalamanNonPioneer>
                <ShellPage>
                  <InvoiceDetailPage />
                </ShellPage>
              </HalamanNonPioneer>
            </RequireAuth>
          }
        />
        <Route
          path="/langganan/bayar"
          element={
            <RequireAuth>
              <HalamanNonPioneer>
                <ShellPage>
                  <CheckoutPage />
                </ShellPage>
              </HalamanNonPioneer>
            </RequireAuth>
          }
        />
        <Route
          path="/discord/callback"
          element={
            <RequireAuth>
              <ShellPage>
                <DiscordCallbackPage />
              </ShellPage>
            </RequireAuth>
          }
        />

        {/* Deep-link dari bot Telegram wajib login; tanpa sesi diarahkan ke login. */}
        <Route
          path="/approve/:token"
          element={
            <RequireAuth>
              <ShellPage>
                <ApprovePage />
              </ShellPage>
            </RequireAuth>
          }
        />

        {/* Pintu admin: tanpa sesi admin. Tidak ada pendaftaran di sini. */}
        <Route
          path="/admin/login"
          element={
            <RedirectIfAdmin>
              <AdminLoginPage />
            </RedirectIfAdmin>
          }
        />

        {/* Panel admin. Server tetap penentu akhir: tanpa permission, 403. */}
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
          element={<RedirectLegacyTab to="/admin/promo" defaultTab="kupon" />}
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
          element={<RedirectLegacyTab to="/admin/dukungan" defaultTab="bug" />}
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
            <RedirectLegacyTab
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
        {/* Panel sinyal: daftar dan telusur perjalanan sinyal. */}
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
        {/* Backtest di dalam panel admin tanpa perlu keluar ke dashboard pelanggan. */}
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
            <RedirectLegacyTab
              to="/admin/audit"
              defaultTab="role"
              tabOverrides={{ user: '/admin/audit?tab=staf', role: '/admin/audit?tab=role' }}
            />
          }
        />

        {/* Dokumen legal boleh dibaca tanpa masuk. */}
        <Route path="/legal" element={<LegalCenterPage />} />
        <Route path="/legal/:slug" element={<LegalCenterPage />} />

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </Suspense>
    </>
  )
}
