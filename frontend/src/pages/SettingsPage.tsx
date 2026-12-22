import { Link, useSearchParams } from 'react-router-dom'
import { Bell, BookOpen, HelpCircle, Info, Monitor, ShieldCheck, User as UserIcon } from 'lucide-react'
import { Button, PageHeader } from '@/components/ui'
import { ThemeSegmentedControl } from '@/components/layout/ThemeToggle'
import { useUpdateNotes } from '@/features/releases/updateNotesContext'
import { useTour } from '@/features/tour'
import { getAppPlatform } from '@/lib/platform'
import { useIsTabletOrMobile } from '@/lib/use-mobile-viewport'
import { cn } from '@/lib/utils'
import { NotifikasiContent } from '@/pages/NotifikasiPage'
import { ProfilContent } from '@/pages/ProfilPage'
import { SecurityContent, SessionsCard } from '@/pages/SecuritySettingsPage'
import { SettingsMobileView } from '@/pages/components/SettingsMobileView'

type SettingsTab = 'notifikasi' | 'profil' | 'keamanan' | 'perangkat'

function parseSettingsTab(raw: string | null): SettingsTab {
  if (raw === 'notifikasi' || raw === 'profil' || raw === 'keamanan' || raw === 'perangkat') {
    return raw
  }
  return 'notifikasi'
}

export default function SettingsPage() {
  const isTabletOrMobile = useIsTabletOrMobile()
  const [searchParams, setSearchParams] = useSearchParams()
  const { startTour } = useTour()
  const { hasUnread, latestVersion, openNotes } = useUpdateNotes()
  const platform = getAppPlatform()
  const activeTab = parseSettingsTab(searchParams.get('tab'))

  const setActiveTab = (tab: SettingsTab) => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'notifikasi') next.delete('tab')
    else next.set('tab', tab)
    setSearchParams(next, { replace: true })
  }

  const tabs: { id: SettingsTab; label: string; desc: string; icon: typeof Bell }[] = [
    {
      id: 'notifikasi',
      label: 'Tampilan & Notifikasi',
      desc:
        platform === 'desktop'
          ? 'Tema, notifikasi Desktop & Telegram'
          : platform === 'android'
            ? 'Tema, notifikasi Android & Telegram'
            : 'Tema, Telegram & Web Push',
      icon: Bell,
    },
    {
      id: 'profil',
      label: 'Profil',
      desc: 'Data diri, paket, dan tautan Discord',
      icon: UserIcon,
    },
    {
      id: 'keamanan',
      label: 'Keamanan',
      desc: 'Email, kata sandi, & 2FA',
      icon: ShieldCheck,
    },
    {
      id: 'perangkat',
      label: 'Perangkat & Sesi',
      desc: 'Sesi aktif & cabut perangkat',
      icon: Monitor,
    },
  ]

  return (
    <>
      {/* Tampilan Mobile & Tablet (< lg) */}
      <SettingsMobileView />

      {/* Tampilan Desktop (>= lg) — 2 Kolom Bertab Tanpa Bolak-Balik Sub-Halaman */}
      {!isTabletOrMobile && (
        <div className="hidden flex-col gap-6 lg:flex">
          <div data-tour="settings-hub">
            <PageHeader
              title="Pengaturan"
              description="Profil, notifikasi, tampilan, dan keamanan akun"
              actions={
                <div className="flex items-center gap-2">
                  {latestVersion && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={openNotes}
                      className="gap-1.5 text-xs"
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Update Notes</span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        v{latestVersion}
                      </span>
                      {hasUnread && (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                        />
                      )}
                    </Button>
                  )}
                  <Link
                    to="/panduan"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                  >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    Pusat Bantuan
                  </Link>
                  <Button variant="outline" size="sm" onClick={startTour} className="gap-1.5 text-xs">
                    <HelpCircle className="h-3.5 w-3.5" />
                    Putar Ulang Tour
                  </Button>
                </div>
              }
            />
          </div>

          <div className="grid items-start gap-6 lg:grid-cols-[230px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)]">
            <nav
              aria-label="Navigasi pengaturan"
              className="flex flex-col gap-1 rounded-2xl border border-border bg-card p-2"
            >
              {tabs.map((item) => {
                const Icon = item.icon
                const active = activeTab === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTab(item.id)}
                    className={cn(
                      'flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      active
                        ? 'bg-secondary text-foreground shadow-xs'
                        : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
                    )}
                  >
                    <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-semibold">
                        {item.label}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {item.desc}
                      </span>
                    </span>
                  </button>
                )
              })}
            </nav>

            <div className="min-w-0 space-y-5">
              {activeTab === 'notifikasi' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3.5">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-foreground">Tema Dashboard</p>
                      <p className="text-[12px] text-muted-foreground">
                        Sesuaikan tampilan terang/gelap dashboard dan chart.
                      </p>
                    </div>
                    <ThemeSegmentedControl className="w-[240px] shrink-0" />
                  </div>
                  <NotifikasiContent />
                </>
              )}

              {activeTab === 'profil' && (
                <ProfilContent onOpenSecurity={() => setActiveTab('keamanan')} />
              )}

              {activeTab === 'keamanan' && <SecurityContent />}

              {activeTab === 'perangkat' && <SessionsCard />}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
