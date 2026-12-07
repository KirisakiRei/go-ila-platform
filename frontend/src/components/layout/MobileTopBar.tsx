import { Link } from 'react-router-dom'
import { Bell, HelpCircle, Menu, Sparkles, User as UserIcon } from 'lucide-react'
import { ThemeIconButton } from '@/components/layout/ThemeToggle'
import { useUpdateNotes } from '@/features/releases/updateNotesContext'
import { tierLabel } from '@/lib/tier'
import type { User } from '@/types/api'

type MobileTopBarProps = {
  user: User
  onOpenMenu: () => void
  onStartTour?: () => void
}

export function MobileTopBar({ user, onOpenMenu, onStartTour }: MobileTopBarProps) {
  const tierName = tierLabel(user.tier)
  const { hasUnread, latestVersion, openNotes } = useUpdateNotes()

  return (
    <header className="sticky top-0 z-40 flex h-14 w-full items-center justify-between border-b border-border bg-card/90 px-4 backdrop-blur-md lg:hidden">
      {/* Kiri: Hamburger Menu + Logo ILA + Tier Badge */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          aria-label="Buka Menu"
          onClick={onOpenMenu}
          className="relative flex h-9 w-9 items-center justify-center rounded-lg text-foreground hover:bg-secondary/60 transition-colors active:scale-95"
        >
          <Menu className="h-5 w-5" />
          {hasUnread && (
            <span
              aria-hidden="true"
              className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-card sm:hidden"
            />
          )}
        </button>

        <Link to="/dashboard" className="flex items-center gap-1.5">
          <span className="text-base font-bold tracking-tight text-foreground">ILA</span>
          <span className="rounded bg-foreground px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-background">
            {tierName}
          </span>
        </Link>
      </div>

      {/* Kanan: Update Notes (Tablet) + Panduan (?) + Tema + Notifikasi + Avatar Profil */}
      <div className="flex items-center gap-1">
        {latestVersion && (
          <button
            type="button"
            onClick={openNotes}
            aria-label={`Buka Update Notes versi ${latestVersion}`}
            title="Update Notes"
            className="mr-0.5 hidden h-8 items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/50 px-2.5 font-mono text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>v{latestVersion}</span>
            {hasUnread && (
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            )}
          </button>
        )}
        {onStartTour && (
          <button
            type="button"
            onClick={onStartTour}
            aria-label="Mulai Panduan & Tour"
            title="Panduan & Tour Interaktif"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <HelpCircle className="h-[1.125rem] w-[1.125rem]" />
          </button>
        )}

        <ThemeIconButton className="h-9 w-9" />

        <Link
          to="/sinyal"
          aria-label="Sinyal & Radar"
          className="relative flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary/60 hover:text-foreground transition-colors"
        >
          <Bell className="h-5 w-5" />
          <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-card" />
        </Link>

        <Link
          to="/pengaturan"
          aria-label="Pengaturan Profil"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-foreground text-background font-semibold text-xs transition-transform active:scale-95"
        >
          <UserIcon className="h-4 w-4" />
        </Link>
      </div>
    </header>
  )
}
