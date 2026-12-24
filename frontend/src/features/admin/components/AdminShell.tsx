import type { ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  BarChart3,
  ChevronRight,
  Coins,
  FileClock,
  FileText,
  FlaskConical,
  Gauge,
  LayoutDashboard,
  LifeBuoy,
  Link2,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Radio,
  Receipt,
  Search,
  Settings2,
  Users,
  X,
} from 'lucide-react'
import { useAdminAuth } from '@/features/admin/admin-auth-context'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import {
  AdminCommandPalette,
  type CommandPaletteEntry,
} from '@/features/admin/components/AdminCommandPalette'
import { Logo } from '@/components/brand/Logo'
import { ThemeIconButton } from '@/components/layout/ThemeToggle'
import { useApplyUserDashboardTheme } from '@/lib/theme'
import { adminSystemApi } from '@/lib/system-api'
import { cn } from '@/lib/utils'

type NavItem = {
  to: string
  label: string
  icon: typeof LayoutDashboard
  end?: boolean
  /**
   * Daftar permission alternatif (OR): menu tampil jika staf memiliki minimal
   * satu izin di daftar ini. Kosong berarti selalu tampil (Ringkasan).
   */
  permissions?: string[]
}

type NavGroup = {
  category: string
  items: NavItem[]
}

/**
 * Menu panel admin tersusun dalam 5 grup domain kerja berbahasa Indonesia.
 * Permission di sini hanya menyembunyikan menu; server tetap menolak 403 bila
 * route dibuka langsung tanpa kewenangan.
 */
const NAV_GROUPS: NavGroup[] = [
  {
    category: 'Ringkasan',
    items: [{ to: '/admin', label: 'Ringkasan', icon: LayoutDashboard, end: true }],
  },
  {
    category: 'Pelanggan',
    items: [
      { to: '/admin/pengguna', label: 'Pengguna', icon: Users, permissions: ['user.view'] },
      { to: '/admin/undangan', label: 'Undangan', icon: Link2, permissions: ['user.view'] },
      {
        to: '/admin/dukungan',
        label: 'Dukungan & Bug',
        icon: LifeBuoy,
        permissions: ['user.view'],
      },
    ],
  },
  {
    category: 'Trading & Sinyal',
    items: [
      { to: '/admin/sinyal', label: 'Sinyal & Trace', icon: Radio, permissions: ['signal.view'] },
      {
        to: '/admin/pair',
        label: 'Katalog Pair',
        icon: Coins,
        permissions: ['subscription.edit'],
      },
      {
        to: '/admin/discord',
        label: 'Siaran Discord',
        icon: MessageSquare,
        permissions: ['system.settings'],
      },
      {
        to: '/admin/backtest',
        label: 'Backtest',
        icon: FlaskConical,
        permissions: ['signal.view'],
      },
    ],
  },
  {
    category: 'Bisnis & Konten',
    items: [
      {
        to: '/admin/tagihan',
        label: 'Tagihan & Paket',
        icon: Receipt,
        permissions: ['billing.view', 'billing.plan'],
      },
      {
        to: '/admin/promo',
        label: 'Promo & Voucher',
        icon: Percent,
        permissions: ['billing.voucher'],
      },
      {
        to: '/admin/laporan',
        label: 'Laporan Bisnis',
        icon: BarChart3,
        permissions: ['billing.view'],
      },
      {
        to: '/admin/konten',
        label: 'Konten & Legal',
        icon: FileText,
        permissions: ['cms.view'],
      },
    ],
  },
  {
    category: 'Sistem & Keamanan',
    items: [
      {
        to: '/admin/kesehatan',
        label: 'Kesehatan Sistem',
        icon: Gauge,
        permissions: ['system.view'],
      },
      {
        to: '/admin/kontrol-sistem',
        label: 'Kontrol & Flags',
        icon: Settings2,
        permissions: ['system.maintenance', 'system.settings', 'billing.view'],
      },
      {
        to: '/admin/audit',
        label: 'Audit & Tim',
        icon: FileClock,
        permissions: ['audit.view', 'role.view'],
      },
    ],
  },
]

const TAB_LABELS_BY_ROUTE: Record<string, Record<string, string>> = {
  '/admin/dukungan': { bug: 'Laporan Bug', dukungan: 'Jurnal Dukungan' },
  '/admin/tagihan': { tagihan: 'Tagihan', paket: 'Paket & Harga' },
  '/admin/promo': { kupon: 'Kupon & Voucher', kredit: 'Kode Kredit' },
  '/admin/konten': { halaman: 'Halaman Publik', blok: 'Blok & FAQ', legal: 'Dokumen Legal' },
  '/admin/kesehatan': {
    layanan: 'Kesehatan Layanan',
    server: 'Monitoring Server',
  },
  '/admin/kontrol-sistem': {
    mode: 'Mode Pemeliharaan',
    flags: 'System Flags & ILA 3.0',
    sandbox: 'Sandbox Pembayaran',
  },
  '/admin/audit': { audit: 'Jejak Audit', role: 'Role & Izin', staf: 'Staf Admin' },
}

const COMMAND_ENTRIES: CommandPaletteEntry[] = [
  { id: 'home', group: 'Ringkasan', label: 'Ringkasan & Antrean Triage', keywords: 'dashboard home overview', to: '/admin' },
  { id: 'users', group: 'Pelanggan', label: 'Daftar Pengguna', keywords: 'user customer tier', to: '/admin/pengguna', permissions: ['user.view'] },
  { id: 'invites', group: 'Pelanggan', label: 'Undangan & Permintaan Masuk', keywords: 'invite kode akses', to: '/admin/undangan', permissions: ['user.view'] },
  { id: 'bugs', group: 'Pelanggan', label: 'Dukungan & Bug — Laporan Bug', keywords: 'bug report tiket', to: '/admin/dukungan', permissions: ['user.view'] },
  { id: 'support', group: 'Pelanggan', label: 'Dukungan & Bug — Jurnal Dukungan', keywords: 'support catatan pelanggan', to: '/admin/dukungan?tab=dukungan', permissions: ['user.view'] },
  { id: 'signals', group: 'Trading & Sinyal', label: 'Sinyal & Trace', keywords: 'signal radar trace', to: '/admin/sinyal', permissions: ['signal.view'] },
  { id: 'pairs', group: 'Trading & Sinyal', label: 'Katalog Pair', keywords: 'pair symbol xauusd', to: '/admin/pair', permissions: ['subscription.edit'] },
  { id: 'discord', group: 'Trading & Sinyal', label: 'Siaran Discord', keywords: 'discord webhook rekap', to: '/admin/discord', permissions: ['system.settings'] },
  { id: 'backtest', group: 'Trading & Sinyal', label: 'Backtest ILA 2.0', keywords: 'backtest simulasi historis', to: '/admin/backtest', permissions: ['signal.view'] },
  { id: 'invoices', group: 'Bisnis & Konten', label: 'Tagihan & Paket — Tagihan', keywords: 'invoice pembayaran refund', to: '/admin/tagihan', permissions: ['billing.view'] },
  { id: 'plans', group: 'Bisnis & Konten', label: 'Tagihan & Paket — Paket & Harga', keywords: 'pricing plan diskon coret', to: '/admin/tagihan?tab=paket', permissions: ['billing.plan'] },
  { id: 'coupons', group: 'Bisnis & Konten', label: 'Promo & Voucher — Kupon', keywords: 'voucher promo diskon gratis', to: '/admin/promo', permissions: ['billing.voucher'] },
  { id: 'credits', group: 'Bisnis & Konten', label: 'Promo & Voucher — Kode Kredit', keywords: 'credit saldo kompensasi', to: '/admin/promo?tab=kredit', permissions: ['billing.voucher'] },
  { id: 'reports', group: 'Bisnis & Konten', label: 'Laporan Bisnis', keywords: 'revenue pendapatan analitik', to: '/admin/laporan', permissions: ['billing.view'] },
  { id: 'cms-pages', group: 'Bisnis & Konten', label: 'Konten & Legal — Halaman Publik', keywords: 'landing cms seo', to: '/admin/konten', permissions: ['cms.view'] },
  { id: 'cms-faq', group: 'Bisnis & Konten', label: 'Konten & Legal — Blok & FAQ', keywords: 'faq pengumuman sosial', to: '/admin/konten?tab=blok', permissions: ['cms.view'] },
  { id: 'cms-legal', group: 'Bisnis & Konten', label: 'Konten & Legal — Dokumen Legal', keywords: 'syarat privasi legal', to: '/admin/konten?tab=legal', permissions: ['cms.view'] },
  { id: 'health', group: 'Sistem & Keamanan', label: 'Kesehatan Sistem — Runner, Engine, Broker', keywords: 'health status engine runner broker', to: '/admin/kesehatan', permissions: ['system.view'] },
  { id: 'health-servers', group: 'Sistem & Keamanan', label: 'Monitoring Server — VPS 1 & VPS 2', keywords: 'server vps cpu ram disk resource grafik monitoring', to: '/admin/kesehatan?tab=server', permissions: ['system.view'] },
  { id: 'maintenance', group: 'Sistem & Keamanan', label: 'Kontrol & Flags — Mode Pemeliharaan', keywords: 'maintenance read only darurat', to: '/admin/kontrol-sistem', permissions: ['system.maintenance'] },
  { id: 'flags', group: 'Sistem & Keamanan', label: 'Kontrol & Flags — System Flags & ILA 3.0', keywords: 'ila3 under development flag toggle', to: '/admin/kontrol-sistem?tab=flags', permissions: ['system.settings'] },
  { id: 'sandbox', group: 'Sistem & Keamanan', label: 'Kontrol & Flags — Sandbox Pembayaran', keywords: 'duitku oxapay sandbox uji', to: '/admin/kontrol-sistem?tab=sandbox', permissions: ['billing.view'] },
  { id: 'audit', group: 'Sistem & Keamanan', label: 'Audit & Tim — Jejak Audit', keywords: 'audit log aktivitas', to: '/admin/audit', permissions: ['audit.view'] },
  { id: 'roles', group: 'Sistem & Keamanan', label: 'Audit & Tim — Role & Izin', keywords: 'rbac role permission', to: '/admin/audit?tab=role', permissions: ['role.view'] },
  { id: 'staff', group: 'Sistem & Keamanan', label: 'Audit & Tim — Staf Admin', keywords: 'staf admin akun pengelola', to: '/admin/audit?tab=staf', permissions: ['role.view'] },
]

function isItemActive(pathname: string, item: NavItem): boolean {
  if (item.end) return pathname === item.to
  return pathname === item.to || pathname.startsWith(`${item.to}/`)
}

function findActiveCrumb(
  groups: NavGroup[],
  pathname: string,
  search: string,
): { category: string; label: string; sublabel?: string } {
  const params = new URLSearchParams(search)
  const tabParam = params.get('tab')

  for (const group of groups) {
    for (const item of group.items) {
      if (isItemActive(pathname, item)) {
        let sublabel: string | undefined
        const tabMap = TAB_LABELS_BY_ROUTE[item.to]
        if (tabMap && tabParam && tabMap[tabParam]) {
          sublabel = tabMap[tabParam]
        } else if (pathname !== item.to && pathname.startsWith(`${item.to}/`)) {
          if (item.to === '/admin/pengguna') sublabel = 'Detail Pengguna'
          else if (item.to === '/admin/sinyal') {
            sublabel = pathname.startsWith('/admin/sinyal/pair/') ? 'Detail Pair' : 'Trace Sinyal'
          } else if (item.to === '/admin/backtest') {
            sublabel = pathname.includes('/riwayat') ? 'Riwayat Backtest' : 'Detail Run'
          }
        }
        return { category: group.category, label: item.label, sublabel }
      }
    }
  }
  return { category: 'Admin', label: 'Ringkasan' }
}

/**
 * AdminShell adalah kerangka panel admin. Terpisah dari AppShell pengguna
 * karena sesi admin memakai pintu sendiri dan tidak saling bergantian.
 */
export function AdminShell({ children, actorEmail }: { children: ReactNode; actorEmail?: string }) {
  useApplyUserDashboardTheme()
  const { admin, signOut } = useAdminAuth()
  const { can, canAny } = usePermissions()
  const location = useLocation()
  const email = admin?.email ?? actorEmail

  const [isCollapsed, setIsCollapsed] = useState(() => {
    try {
      return localStorage.getItem('ila_admin_sidebar_collapsed') === 'true'
    } catch {
      return false
    }
  })

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const mobileMenuBtnRef = useRef<HTMLButtonElement | null>(null)
  const drawerCloseBtnRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem('ila_admin_sidebar_collapsed', String(isCollapsed))
    } catch {
      // Ignore storage errors
    }
  }, [isCollapsed])

  // Global Ctrl+K / Cmd+K shortcut untuk navigasi cepat panel admin
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onGlobalKey)
    return () => window.removeEventListener('keydown', onGlobalKey)
  }, [])

  // Kelola Esc, body scroll lock, dan focus management drawer mobile
  useEffect(() => {
    if (!drawerOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusTimer = window.setTimeout(() => drawerCloseBtnRef.current?.focus(), 0)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false)
        mobileMenuBtnRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(focusTimer)
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [drawerOpen])

  const closeDrawer = () => {
    setDrawerOpen(false)
    window.setTimeout(() => mobileMenuBtnRef.current?.focus(), 0)
  }

  const toggleSidebar = () => setIsCollapsed((prev) => !prev)

  const canViewSystem = can('system.view')
  const systemOverview = useQuery({
    queryKey: ['admin', 'system', 'overview'],
    queryFn: () => adminSystemApi.overview(),
    enabled: canViewSystem,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  })
  const platformMode = systemOverview.data?.mode

  const navGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => canAny(item.permissions)),
      })).filter((group) => group.items.length > 0),
    [canAny],
  )

  const commandEntries = useMemo(
    () => COMMAND_ENTRIES.filter((entry) => canAny(entry.permissions)),
    [canAny],
  )

  const activeCrumb = findActiveCrumb(navGroups, location.pathname, location.search)

  const modePill =
    platformMode && platformMode.mode !== 'normal' ? (
      <Link
        to="/admin/kontrol-sistem"
        className={cn(
          'inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-opacity hover:opacity-85',
          platformMode.mode === 'maintenance'
            ? 'border-destructive/40 bg-destructive/10 text-destructive'
            : 'border-foreground/30 bg-secondary text-foreground',
        )}
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{platformMode.mode === 'maintenance' ? 'Mode Pemeliharaan' : 'Mode Hanya Baca'}</span>
      </Link>
    ) : null

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      {/* Sidebar Desktop Fixed */}
      <aside
        className={cn(
          'hidden shrink-0 border-r border-border bg-card transition-[width] duration-200 ease-in-out lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:h-screen lg:flex-col',
          isCollapsed ? 'lg:w-[68px]' : 'lg:w-64',
        )}
      >
        <div
          className={cn(
            'flex h-14 shrink-0 items-center border-b border-border px-3.5',
            isCollapsed ? 'justify-center px-2' : 'justify-between',
          )}
        >
          {isCollapsed ? (
            <button
              type="button"
              onClick={toggleSidebar}
              className="group relative flex h-9 w-9 items-center justify-center rounded-lg border border-border/80 bg-background text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground"
              title="Perluas bilah navigasi"
              aria-label="Perluas bilah navigasi"
            >
              <Logo className="h-6 w-auto transition-[transform,opacity] group-hover:scale-90 group-hover:opacity-20" />
              <PanelLeftOpen className="absolute h-4 w-4 text-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            </button>
          ) : (
            <>
              <div className="flex items-center gap-2.5 overflow-hidden">
                <Logo className="h-7 w-auto shrink-0" />
                <div className="flex items-baseline gap-1.5">
                  <span className="text-sm font-bold tracking-tight">ILA</span>
                  <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                    Admin
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleSidebar}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title="Ciutkan bilah navigasi"
                aria-label="Ciutkan bilah navigasi"
              >
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        <nav
          aria-label="Navigasi admin"
          className="flex flex-1 flex-col gap-3 overflow-y-auto p-2.5"
        >
          {navGroups.map((group, idx) => (
            <div key={group.category} className="space-y-0.5">
              {!isCollapsed && (
                <p className="px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {group.category}
                </p>
              )}
              {isCollapsed && idx > 0 && <div className="mx-1.5 my-1.5 border-t border-border/60" />}
              <div className="flex flex-col gap-0.5">
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    title={isCollapsed ? item.label : undefined}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 whitespace-nowrap rounded-lg text-[13px] transition-colors',
                        isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2',
                        isActive
                          ? 'bg-muted font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                      )
                    }
                  >
                    <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className={cn(isCollapsed && 'hidden')}>{item.label}</span>
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-border p-2.5">
          {isCollapsed ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={signOut}
                className="flex h-9 w-9 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title={`Keluar (${email || admin?.name || 'Administrator'})`}
                aria-label="Keluar dari panel admin"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-1">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-medium text-muted-foreground">Masuk sebagai</p>
                <p className="truncate text-xs font-medium text-foreground">
                  {email || admin?.name || 'Administrator'}
                </p>
              </div>
              <button
                type="button"
                onClick={signOut}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label="Keluar dari panel admin"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Keluar
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Header Mobile & Tablet (< lg) */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 backdrop-blur-sm lg:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <button
            ref={mobileMenuBtnRef}
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Buka menu navigasi admin"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-secondary active:scale-[0.97]"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <Logo className="h-6 w-auto shrink-0" />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-foreground">
                {activeCrumb.sublabel ?? activeCrumb.label}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">{activeCrumb.category}</p>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {modePill}
          <button
            type="button"
            onClick={() => setCommandOpen(true)}
            aria-label="Cari cepat menu admin"
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
          <ThemeIconButton className="h-11 w-11 border border-border bg-background" />
        </div>
      </header>

      {/* Slide-over Drawer Navigasi Mobile & Tablet */}
      {drawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu navigasi admin"
          className="fixed inset-0 z-50 flex lg:hidden"
        >
          <button
            type="button"
            aria-label="Tutup menu"
            onClick={closeDrawer}
            className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
          />
          <div className="relative z-10 flex h-full w-[min(300px,86vw)] flex-col border-r border-border bg-card shadow-2xl">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
              <div className="flex items-center gap-2">
                <Logo className="h-6 w-auto shrink-0" />
                <span className="text-sm font-bold tracking-tight">ILA</span>
                <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  Admin
                </span>
              </div>
              <button
                ref={drawerCloseBtnRef}
                type="button"
                onClick={closeDrawer}
                aria-label="Tutup menu navigasi"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <nav
              aria-label="Navigasi admin mobile"
              className="flex flex-1 flex-col gap-4 overflow-y-auto p-3"
            >
              {navGroups.map((group) => (
                <div key={group.category} className="space-y-1">
                  <p className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.category}
                  </p>
                  <div className="flex flex-col gap-0.5">
                    {group.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        onClick={closeDrawer}
                        className={({ isActive }) =>
                          cn(
                            'flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] transition-colors',
                            isActive
                              ? 'bg-muted font-semibold text-foreground'
                              : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                          )
                        }
                      >
                        <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </NavLink>
                    ))}
                  </div>
                </div>
              ))}
            </nav>
            <div className="shrink-0 border-t border-border p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-medium text-muted-foreground">Masuk sebagai</p>
                  <p className="truncate text-xs font-medium text-foreground">
                    {email || admin?.name || 'Administrator'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false)
                    signOut()
                  }}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label="Keluar dari panel admin"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Keluar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Konten Utama Admin */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-in-out',
          isCollapsed ? 'lg:pl-[68px]' : 'lg:pl-64',
        )}
      >
        {/* Slim Top Bar Desktop */}
        <div className="sticky top-0 z-20 hidden h-14 items-center justify-between gap-3 border-b border-border bg-card/90 px-6 backdrop-blur-sm lg:flex">
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">{activeCrumb.category}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
            <span
              className={cn(
                'truncate',
                activeCrumb.sublabel ? 'text-muted-foreground' : 'font-semibold text-foreground',
              )}
            >
              {activeCrumb.label}
            </span>
            {activeCrumb.sublabel && (
              <>
                <ChevronRight
                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60"
                  aria-hidden="true"
                />
                <span className="truncate font-semibold text-foreground">
                  {activeCrumb.sublabel}
                </span>
              </>
            )}
          </nav>
          <div className="flex shrink-0 items-center gap-2.5">
            {modePill}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-background px-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
              aria-label="Buka pencarian cepat (Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cari menu…</span>
              <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                Ctrl+K
              </kbd>
            </button>
            <ThemeIconButton className="border border-border bg-background" />
          </div>
        </div>
        <main className="min-w-0 flex-1">
          <div className="mx-auto flex max-w-6xl flex-col gap-5 p-4 sm:p-6">{children}</div>
        </main>
      </div>

      <AdminCommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        entries={commandEntries}
      />
    </div>
  )
}
