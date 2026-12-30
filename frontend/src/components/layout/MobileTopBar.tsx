import { Link } from 'react-router-dom'
import { Menu } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { ThemeIconButton } from '@/components/layout/ThemeToggle'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { UserProfileMenu } from '@/components/layout/UserProfileMenu'
import { AppUpdateHeaderButton } from '@/features/releases/AppUpdateModal'
import type { User } from '@/types/api'

type MobileTopBarProps = {
  user: User
  onOpenMenu: () => void
  onStartTour?: () => void
}

export function MobileTopBar({ user, onOpenMenu, onStartTour }: MobileTopBarProps) {
  return (
    <header className="sticky top-0 z-40 flex h-14 w-full items-center justify-between border-b border-border bg-card/90 px-3.5 backdrop-blur-md lg:hidden">
      {/* Kiri: Hamburger Menu + Brand ILA */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label="Buka Menu"
          onClick={onOpenMenu}
          className="-ml-1 flex h-10 w-10 items-center justify-center rounded-lg text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary/60 active:scale-[0.97]"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        <Link to="/dashboard" className="flex min-h-[40px] items-center gap-1.5 pr-1">
          <Logo className="h-6 w-auto shrink-0" />
          <span className="text-[15px] font-bold tracking-tight text-foreground">ILA</span>
        </Link>
      </div>

      {/* Kanan: Update App (Native) + Notifikasi (Halaman Penuh) + Tema + Menu Profil Dropdown */}
      <div className="flex items-center gap-1.5">
        <AppUpdateHeaderButton compact />
        <NotificationBell presentation="page" className="h-9 w-9 border-border/70 bg-background/60" />
        <ThemeIconButton className="h-9 w-9 border border-border/70 bg-background/60" />
        <UserProfileMenu user={user} onStartTour={onStartTour} compact />
      </div>
    </header>
  )
}
