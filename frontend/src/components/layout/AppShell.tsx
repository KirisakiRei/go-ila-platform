import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Bug,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  HelpCircle,
  LayoutDashboard,
  Link2,
  MessageSquareText,
  Radio,
  Settings,
  Sparkles,
  Wallet,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Logo } from '@/components/brand/Logo'
import { UserBanners } from '@/components/layout/UserBanners'
import { accountFlowApi } from '@/lib/auth-api'
import { isNativeConnectorApp, openExternalSafe, publicSiteUrl } from '@/lib/platform'
import { LegalReconsentGate } from '@/features/auth/components/LegalReconsentGate'
import { TourProvider, useTour } from '@/features/tour'
import { UpdateNotesProvider } from '@/features/releases/UpdateNotesProvider'
import { AppUpdateHeaderButton } from '@/features/releases/AppUpdateModal'
import { MobileTopBar } from '@/components/layout/MobileTopBar'
import { MobileBottomNav } from '@/components/layout/MobileBottomNav'
import { MobileMoreDrawer } from '@/components/layout/MobileMoreDrawer'
import { ThemeIconButton } from '@/components/layout/ThemeToggle'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { UserProfileMenu } from '@/components/layout/UserProfileMenu'
import { isBillingHiddenForUser } from '@/lib/billing-visibility'
import { useApplyUserDashboardTheme } from '@/lib/theme'
import { useAccessMode } from '@/lib/use-invite-only'
import type { User } from '@/types/api'

/** Nama halaman untuk ditampilkan di bilah atas. */
const TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/': 'Dashboard',
  '/sinyal': 'Radar & Sinyal',
  '/posisi': 'Posisi & Eksekusi',
  '/jurnal': 'Jurnal',
  '/akun': 'Akun Trading',
  '/asisten': 'ILA AI',
  '/langganan': 'Langganan',
  '/langganan/bayar': 'Checkout Langganan',
  '/pengaturan': 'Pengaturan',
  '/pengaturan/notifikasi': 'Notifikasi',
  '/pengaturan/profil': 'Profil',
  '/pengaturan/keamanan': 'Keamanan',
  '/pengaturan/perangkat': 'Perangkat & Sesi',
  '/mulai': 'Onboarding',
  '/panduan': 'Pusat Bantuan',
  '/undangan': 'Link Undangan',
  '/laporkan-bug': 'Laporkan Bug',
  '/laporkan-bug/riwayat': 'Riwayat Laporan',
}

type NavItem = {
  to: string
  label: string
  short: string
  icon: typeof LayoutDashboard
  end?: boolean
  externalPath?: string
}

type NavGroup = {
  label: string
  items: NavItem[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Utama',
    items: [
      { to: '/dashboard', label: 'Dashboard', short: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/mulai', label: 'Onboarding', short: 'Onboarding', icon: Sparkles },
    ],
  },
  {
    label: 'Trading',
    items: [
      { to: '/sinyal', label: 'Radar & Sinyal', short: 'Radar', icon: Radio },
      { to: '/posisi', label: 'Posisi & Eksekusi', short: 'Posisi', icon: BarChart3 },
      { to: '/akun', label: 'Akun Trading', short: 'Akun', icon: Wallet },
    ],
  },
  {
    label: 'Analisis',
    items: [
      { to: '/jurnal', label: 'Jurnal', short: 'Jurnal', icon: BookOpen },
      { to: '/asisten', label: 'ILA AI', short: 'ILA AI', icon: MessageSquareText },
    ],
  },
  {
    label: 'Akun',
    items: [
      { to: '/langganan', label: 'Langganan', short: 'Billing', icon: CreditCard },
      { to: '/undangan', label: 'Link Undangan', short: 'Undangan', icon: Link2 },
      { to: '/pengaturan', label: 'Pengaturan', short: 'Pengaturan', icon: Settings },
      {
        to: '/panduan',
        externalPath: '/bantuan',
        label: 'Pusat Bantuan',
        short: 'Bantuan',
        icon: HelpCircle,
      },
      { to: '/laporkan-bug', label: 'Laporkan Bug', short: 'Lapor', icon: Bug },
    ],
  },
]

type AppShellProps = { user: User; children: ReactNode }

/**
 * Kerangka aplikasi pelanggan:
 * - Membungkus halaman dengan TourProvider agar panduan interaktif dapat dijalankan
 *   otomatis untuk pengguna baru atau diputar ulang kapan saja dari bilah atas.
 */
export function AppShell({ user, children }: AppShellProps) {
  return (
    <TourProvider userId={user.id} userTier={user.tier}>
      <AppShellInner user={user}>{children}</AppShellInner>
    </TourProvider>
  )
}

function AppShellInner({ user, children }: AppShellProps) {
  useApplyUserDashboardTheme()
  const queryClient = useQueryClient()
  const { startTour } = useTour()
  const { pathname } = useLocation()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const nativeApp = isNativeConnectorApp()
  const { status: publicStatus } = useAccessMode()
  const { data: onboarding } = useQuery({
    queryKey: ['me', 'onboarding'],
    queryFn: accountFlowApi.onboarding,
    staleTime: 60 * 1000,
  })
  const onboardingDone = Boolean(onboarding?.done)

  const title =
    TITLES[pathname] ??
    (pathname.startsWith('/akun/')
      ? 'Detail Akun Trading'
      : pathname.startsWith('/posisi/')
        ? 'Detail Posisi & Setup'
        : pathname.startsWith('/jurnal/')
          ? 'Detail Jurnal'
          : pathname.startsWith('/panduan/')
            ? 'Pusat Bantuan'
            : 'ILA Platform')

  // State sidebar collapse / expand (tersimpan di localStorage)
  const [isCollapsed, setIsCollapsed] = useState(() => {
    try {
      return localStorage.getItem('ila_user_sidebar_collapsed') === 'true'
    } catch {
      return false
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem('ila_user_sidebar_collapsed', String(isCollapsed))
    } catch {
      // Abaikan bila storage dicegah oleh izin peramban
    }
  }, [isCollapsed])

  const toggleSidebar = () => setIsCollapsed((prev) => !prev)

  // Saat aplikasi kembali ke foreground (Android APK, Windows Desktop tray, atau tab web)
  // atau jaringan pulih, segera segarkan status akun, posisi, sinyal, dan sistem.
  useEffect(() => {
    let lastRefreshAt = 0
    const refreshLiveQueries = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const now = Date.now()
      if (now - lastRefreshAt < 2000) return
      lastRefreshAt = now
      void queryClient.invalidateQueries({ queryKey: ['accounts'], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['system', 'status'], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['positions'], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['signals'], refetchType: 'active' })
      void queryClient.invalidateQueries({
        queryKey: ['me', 'notifications', 'dismissed'],
        refetchType: 'active',
      })
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshLiveQueries()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', refreshLiveQueries)
    window.addEventListener('online', refreshLiveQueries)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', refreshLiveQueries)
      window.removeEventListener('online', refreshLiveQueries)
    }
  }, [queryClient])

  // Saat Service Worker menerima Web Push di latar belakang (khusus browser web),
  // segarkan data sinyal dan posisi seketika tanpa menunggu jeda polling.
  useEffect(() => {
    if (isNativeConnectorApp()) return
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    const onMessage = (event: MessageEvent) => {
      if (event.data && typeof event.data === 'object' && event.data.type === 'ILA_PUSH_EVENT') {
        void queryClient.invalidateQueries({ queryKey: ['signals'] })
        void queryClient.invalidateQueries({ queryKey: ['positions'] })
        void queryClient.invalidateQueries({ queryKey: ['journal'] })
        void queryClient.invalidateQueries({ queryKey: ['me', 'notifications', 'dismissed'] })
      }
    }
    navigator.serviceWorker.addEventListener?.('message', onMessage)
    return () => {
      navigator.serviceWorker.removeEventListener?.('message', onMessage)
    }
  }, [queryClient])

  // Sembunyikan menu Langganan pada aplikasi native, pengguna Pioneer, atau saat flag
  // BILLING_HIDE_UNTIL_DAYS_LEFT aktif dan user masih di luar jendela perpanjangan.
  // Menu Link Undangan hanya muncul di web untuk akun yang diberi izin khusus oleh admin.
  const hideBilling = isBillingHiddenForUser(user, publicStatus, { nativeApp })
  const showWebInvites = !nativeApp && Boolean(user.can_generate_invites)
  const navGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (hideBilling && item.to === '/langganan') return false
      if (!showWebInvites && item.to === '/undangan') return false
      if (onboardingDone && item.to === '/mulai') return false
      return true
    }),
  })).filter((group) => group.items.length > 0)

  return (
    <UpdateNotesProvider key={user.id} userId={user.id} onboardingDone={onboardingDone}>
      <div className="flex min-h-screen w-full flex-col overflow-x-clip lg:flex-row">
      <LegalReconsentGate />
      {/* Top Bar khusus tampilan Mobile & Tablet (< lg) */}
      <MobileTopBar
        user={user}
        onOpenMenu={() => setMobileMenuOpen(true)}
        onStartTour={startTour}
      />

      {/* Sidebar tetap di kiri untuk layar Desktop (>= lg) — Fixed & tidak terikut scroll */}
      <aside
        className={cn(
          'hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:h-screen lg:flex-col lg:border-r lg:border-border lg:bg-card transition-[width] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]',
          isCollapsed ? 'lg:w-[68px]' : 'lg:w-64',
        )}
      >
        {/* Tombol panah bulat collapse / expand di tepi kanan sidebar */}
        <button
          type="button"
          onClick={toggleSidebar}
          title={isCollapsed ? 'Perluas bilah navigasi' : 'Ciutkan bilah navigasi'}
          aria-label={isCollapsed ? 'Perluas bilah navigasi' : 'Ciutkan bilah navigasi'}
          className="absolute -right-3 top-4 z-40 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary hover:text-foreground active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {isCollapsed ? (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        <div
          className={cn(
            'flex h-14 shrink-0 items-center border-b border-border px-3.5',
            isCollapsed ? 'justify-center px-2' : 'justify-start',
          )}
        >
          {isCollapsed ? (
            <NavLink
              to="/dashboard"
              aria-label="Ke Dashboard"
              className="flex h-9 w-9 items-center justify-center rounded-lg transition-transform duration-150 active:scale-[0.97]"
            >
              <Logo className="h-6 w-auto" />
            </NavLink>
          ) : (
            <NavLink to="/dashboard" className="flex items-center gap-2.5 overflow-hidden">
              <Logo className="h-7 w-auto shrink-0" />
              <div className="flex items-baseline gap-1">
                <span className="text-sm font-bold tracking-tight">ILA</span>
                <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Platform
                </span>
              </div>
            </NavLink>
          )}
        </div>

        <nav
          aria-label="Navigasi utama"
          className="flex flex-1 flex-col overflow-y-auto p-2.5 scrollbar-thin"
        >
          {navGroups.map((group, groupIndex) => (
            <div
              key={group.label}
              className={cn('flex flex-col', groupIndex > 0 && (isCollapsed ? 'mt-2' : 'mt-3'))}
            >
              {isCollapsed ? (
                groupIndex > 0 && <div className="my-1.5 border-t border-border/60 mx-1.5" />
              ) : (
                <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/70">
                  {group.label}
                </p>
              )}
              <div className="flex flex-col gap-1">
                {group.items.map(({ to, externalPath, label, icon: Icon, end }) =>
                  externalPath ? (
                    <a
                      key={to}
                      href={publicSiteUrl(externalPath)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={isCollapsed ? label : undefined}
                      onClick={(e) => {
                        if (nativeApp) {
                          e.preventDefault()
                          openExternalSafe(publicSiteUrl(externalPath))
                        }
                      }}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg text-[13px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground',
                        isCollapsed ? 'justify-center p-2.5' : 'px-2.5 py-2',
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className={cn('flex-1 truncate', isCollapsed && 'hidden')}>{label}</span>
                      {!isCollapsed && (
                        <ArrowUpRight
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
                          aria-hidden="true"
                        />
                      )}
                    </a>
                  ) : (
                    <NavLink
                      key={to}
                      to={to}
                      end={end}
                      title={isCollapsed ? label : undefined}
                      aria-current={pathname === to ? 'page' : undefined}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-2.5 rounded-lg text-[13px] transition-colors',
                          isCollapsed ? 'justify-center p-2.5' : 'px-2.5 py-2',
                          isActive
                            ? 'bg-secondary font-semibold text-foreground shadow-xs'
                            : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
                        )
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className={cn('truncate', isCollapsed && 'hidden')}>{label}</span>
                    </NavLink>
                  ),
                )}
              </div>
            </div>
          ))}
        </nav>
      </aside>

      {/* Konten Utama Desktop (Diberi padding kiri sesuai lebar sidebar fixed) */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]',
          isCollapsed ? 'lg:pl-[68px]' : 'lg:pl-64',
        )}
      >
        {/* Desktop Header Bar (>= lg) — Sticky di puncak konten */}
        <div className="sticky top-0 z-20 hidden h-14 items-center justify-between gap-3 border-b border-border bg-background/95 backdrop-blur-xs px-6 lg:flex">
          <h2 className="truncate text-[13px] font-semibold">{title}</h2>
          <div className="flex items-center gap-2">
            <AppUpdateHeaderButton />
            <NotificationBell />
            <ThemeIconButton className="border border-border/80 bg-card/60" />
            <UserProfileMenu user={user} onStartTour={startTour} />
          </div>
        </div>

        <main className="min-w-0 flex-1 px-3.5 py-3.5 pb-[calc(4.75rem+env(safe-area-inset-bottom))] sm:px-4 sm:py-4 lg:px-6 lg:py-6 lg:pb-6">
          <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-3.5 lg:gap-4">
            <UserBanners />
            <div className="flex min-w-0 flex-col gap-4 lg:gap-6">{children}</div>
          </div>
        </main>
      </div>

      {/* Navigasi Bawah Sticky khusus Mobile */}
      <MobileBottomNav inviteOnly={hideBilling} />

      {/* Drawer menu penuh ketika hamburger atau menu Lainnya dibuka */}
      <MobileMoreDrawer
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        user={user}
        inviteOnly={hideBilling}
        hideOnboarding={onboardingDone}
        onStartTour={startTour}
      />
      </div>
    </UpdateNotesProvider>
  )
}
