import type { ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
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
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Radio,
  Receipt,
  Settings2,
  Users,
  X,
} from 'lucide-react'
import { useAdminAuth } from '@/features/admin/admin-auth-context'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import { Logo } from '@/components/brand/Logo'
import { ThemeIconButton } from '@/components/layout/ThemeToggle'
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
 * Menu panel admin terkonsolidasi menjadi 13 tujuan dalam 4 grup kerja
 * berbahasa Indonesia. Halaman serumpun disatukan lewat tab agar staf tidak
 * perlu bolak-balik halaman mini.
 *
 * Permission di sini hanya menyembunyikan menu; server tetap menolak dengan
 * 403 bila route dibuka langsung.
 */
const NAV_GROUPS: NavGroup[] = [
  {
    category: 'Utama',
    items: [
      { to: '/admin', label: 'Ringkasan', icon: LayoutDashboard, end: true },
      { to: '/admin/pengguna', label: 'Pengguna', icon: Users, permissions: ['user.view'] },
      { to: '/admin/undangan', label: 'Undangan', icon: Link2, permissions: ['user.view'] },
      {
        to: '/admin/laporan-bug',
        label: 'Dukungan & Bug',
        icon: LifeBuoy,
        permissions: ['user.view'],
      },
    ],
  },
  {
    category: 'Operasional',
    items: [
      { to: '/admin/sinyal', label: 'Sinyal & Radar', icon: Radio, permissions: ['signal.view'] },
      {
        to: '/admin/pairs',
        label: 'Katalog Pair',
        icon: Coins,
        permissions: ['subscription.edit'],
      },
      {
        to: '/backtest',
        label: 'Backtest (Admin)',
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
        to: '/admin/kupon',
        label: 'Promo & Trial',
        icon: Percent,
        permissions: ['billing.voucher', 'user.tier'],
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
    category: 'Sistem & Audit',
    items: [
      {
        to: '/admin/kesehatan',
        label: 'Kesehatan Sistem',
        icon: Gauge,
        permissions: ['system.view'],
      },
      {
        to: '/admin/pemeliharaan',
        label: 'Kontrol Sistem',
        icon: Settings2,
        permissions: ['system.maintenance', 'system.settings'],
      },
      {
        to: '/admin/laporan',
        label: 'Laporan Bisnis',
        icon: BarChart3,
        permissions: ['billing.view'],
      },
      {
        to: '/admin/audit',
        label: 'Audit & Akses',
        icon: FileClock,
        permissions: ['audit.view', 'role.view'],
      },
    ],
  },
]

function isItemActive(pathname: string, item: NavItem): boolean {
  if (item.end) return pathname === item.to
  return pathname === item.to || pathname.startsWith(`${item.to}/`)
}

function findActiveCrumb(groups: NavGroup[], pathname: string) {
  for (const group of groups) {
    for (const item of group.items) {
      if (isItemActive(pathname, item)) {
        return { category: group.category, label: item.label }
      }
    }
  }
  return { category: 'Admin', label: 'Panel Kontrol' }
}

/**
 * AdminShell adalah kerangka panel admin. Terpisah dari AppShell pengguna
 * karena sesi admin memakai pintu sendiri dan tidak saling bergantian.
 */
export function AdminShell({ children, actorEmail }: { children: ReactNode; actorEmail?: string }) {
  const { admin, signOut } = useAdminAuth()
  const { can, canAny } = usePermissions()
  const location = useLocation()
  const email = admin?.email ?? actorEmail

  // Sidebar mini/full collapse state (desktop)
  const [isCollapsed, setIsCollapsed] = useState(() => {
    try {
      return localStorage.getItem('ila_admin_sidebar_collapsed') === 'true'
    } catch {
      return false
    }
  })

  // Group accordion collapse state (key = group category)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('ila_admin_groups_collapsed')
      return saved ? JSON.parse(saved) : {}
    } catch {
      return {}
    }
  })

  // Mobile/tablet slide-over navigation drawer
  const [drawerOpen, setDrawerOpen] = useState(false)

  useEffect(() => {
    try {
      localStorage.setItem('ila_admin_sidebar_collapsed', String(isCollapsed))
    } catch {
      // Ignore storage errors
    }
  }, [isCollapsed])

  useEffect(() => {
    try {
      localStorage.setItem('ila_admin_groups_collapsed', JSON.stringify(collapsedGroups))
    } catch {
      // Ignore storage errors
    }
  }, [collapsedGroups])

  // Tutup drawer mobile dengan tombol Esc
  useEffect(() => {
    if (!drawerOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen])

  const toggleSidebar = () => setIsCollapsed((prev) => !prev)

  const toggleGroup = (category: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [category]: !prev[category],
    }))
  }

  // Pantau mode sistem live agar staf langsung melihat pill peringatan jika
  // platform sedang berada di mode Hanya Baca atau Pemeliharaan.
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

  // Menu tanpa permission tetap tampil (Ringkasan); kelompok yang seluruh
  // menunya tersaring ikut dibuang agar sidebar tidak berisi judul kosong.
  const navGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => canAny(item.permissions)),
      })).filter((group) => group.items.length > 0),
    [canAny],
  )

  // Deteksi grup & menu aktif untuk breadcrumb di slim top bar desktop
  const activeCrumb = findActiveCrumb(navGroups, location.pathname)

  const modePill =
    platformMode && platformMode.mode !== 'normal' ? (
      <Link
        to="/admin/pemeliharaan"
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85',
          platformMode.mode === 'maintenance'
            ? 'border-destructive/40 bg-destructive/10 text-destructive'
            : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
        )}
      >
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{platformMode.mode === 'maintenance' ? 'Mode Pemeliharaan' : 'Mode Hanya Baca'}</span>
      </Link>
    ) : null

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      {/* Sidebar Desktop Fixed (tersembunyi di < lg; digantikan Mobile Top Bar + Drawer) */}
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
                <div className="flex items-baseline gap-1">
                  <span className="text-sm font-bold tracking-tight">ILA</span>
                  <span className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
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
          className="flex flex-1 flex-col gap-1 overflow-y-auto p-2"
        >
          {navGroups.map((group) => {
            const isGroupCollapsed = !isCollapsed && Boolean(collapsedGroups[group.category])
            const hasActiveItem = group.items.some((item) => isItemActive(location.pathname, item))

            return (
              <div key={group.category} className="mb-1.5 last:mb-0">
                {!isCollapsed && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.category)}
                    className="group flex w-full items-center justify-between px-3 pb-1 pt-2 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
                    aria-expanded={!isGroupCollapsed}
                  >
                    <span className="flex items-center gap-1.5">
                      {group.category}
                      {hasActiveItem && isGroupCollapsed && (
                        <span className="h-1.5 w-1.5 rounded-full bg-foreground" />
                      )}
                    </span>
                    {isGroupCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 opacity-60 transition-opacity group-hover:opacity-100" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 opacity-60 transition-opacity group-hover:opacity-100" />
                    )}
                  </button>
                )}

                {isCollapsed && (
                  <div className="mx-1.5 my-1.5 border-t border-border/60 first:hidden" />
                )}

                <div className={cn('flex flex-col gap-0.5', isGroupCollapsed && 'hidden')}>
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
            )
          })}
        </nav>

        {/* Footer info admin & tombol keluar */}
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
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Masuk sebagai
                </p>
                <p className="truncate text-[11px] font-medium text-foreground">
                  {email || admin?.name || 'Administrator'}
                </p>
              </div>
              <button
                type="button"
                onClick={signOut}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label="Keluar dari panel admin"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Keluar
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Header Mobile & Tablet (< lg) — Sticky dengan tombol Menu Drawer */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 backdrop-blur-sm lg:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Buka menu navigasi admin"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-secondary active:scale-[0.97]"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <Logo className="h-6 w-auto shrink-0" />
            <div className="min-w-0">
              <div className="flex items-baseline gap-1">
                <span className="text-xs font-bold tracking-tight">ILA</span>
                <span className="text-[9.5px] uppercase tracking-[0.18em] text-muted-foreground">
                  Admin
                </span>
              </div>
              <p className="truncate text-[11px] font-medium text-muted-foreground">
                {activeCrumb.label}
              </p>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {modePill}
          <ThemeIconButton className="h-9 w-9 border border-border bg-background" />
        </div>
      </header>

      {/* Slide-over Drawer Navigasi untuk Mobile & Tablet */}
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
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
          />
          <div className="relative z-10 flex h-full w-[min(300px,84vw)] flex-col border-r border-border bg-card shadow-2xl">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
              <div className="flex items-center gap-2">
                <Logo className="h-6 w-auto shrink-0" />
                <span className="text-sm font-bold tracking-tight">ILA</span>
                <span className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                  Admin
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup menu navigasi"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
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
                  <p className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {group.category}
                  </p>
                  <div className="flex flex-col gap-0.5">
                    {group.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        onClick={() => setDrawerOpen(false)}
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
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Masuk sebagai
                  </p>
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
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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

      {/* Konten Utama Admin (Offset padding sesuai lebar sidebar fixed desktop) */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-in-out',
          isCollapsed ? 'lg:pl-[68px]' : 'lg:pl-64',
        )}
      >
        {/* Slim Top Bar Desktop */}
        <div className="sticky top-0 z-20 hidden h-14 items-center justify-between gap-3 border-b border-border bg-card/90 px-6 backdrop-blur-sm lg:flex">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="text-muted-foreground">{activeCrumb.category}</span>
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" aria-hidden="true" />
            <span className="truncate font-semibold text-foreground">{activeCrumb.label}</span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {modePill}
            <ThemeIconButton className="border border-border bg-background" />
          </div>
        </div>

        <main className="min-w-0 flex-1">
          <div className="mx-auto flex max-w-6xl flex-col gap-5 p-4 sm:p-6">{children}</div>
        </main>
      </div>
    </div>
  )
}
