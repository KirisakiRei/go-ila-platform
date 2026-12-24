import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowUpRight, BookOpen, ChevronDown, HelpCircle, Info, LogOut, User as UserIcon } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { LiveTierBadge } from '@/components/layout/LiveTierBadge'
import { useSignOut } from '@/features/auth/hooks/use-auth'
import { useUpdateNotes } from '@/features/releases/updateNotesContext'
import { openExternalSafe, publicSiteUrl } from '@/lib/platform'
import { cn } from '@/lib/utils'
import type { User } from '@/types/api'

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]

type UserProfileMenuProps = {
  user: User
  onStartTour?: () => void
  compact?: boolean
}

function getInitials(user: User): string {
  const source = user.name?.trim() || user.username?.trim() || user.email?.trim() || 'U'
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
}

export function UserProfileMenu({ user, onStartTour, compact = false }: UserProfileMenuProps) {
  const signOut = useSignOut()
  const navigate = useNavigate()
  const reduceMotion = useReducedMotion()
  const { hasUnread, latestVersion, openNotes } = useUpdateNotes()
  const [open, setOpen] = useState(false)
  const [logoutModalOpen, setLogoutModalOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const displayName = user.name?.trim() || (user.username ? `@${user.username}` : user.email)
  const secondaryLabel = user.username ? `@${user.username}` : user.email

  return (
    <>
      <div ref={containerRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label="Menu profil akun"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-card/60 p-0.5 pr-2 text-foreground transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            compact ? 'h-8' : 'h-8',
            open && 'bg-secondary border-foreground/25',
          )}
        >
          <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-foreground text-[11px] font-bold tracking-tight text-background">
            {getInitials(user)}
            {hasUnread && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-card"
              />
            )}
          </span>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 text-muted-foreground transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]',
              open && 'rotate-180 text-foreground',
            )}
            aria-hidden="true"
          />
        </button>

        <AnimatePresence>
          {open && (
            <motion.div
              role="menu"
              aria-label="Opsi profil akun"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -2 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              style={{ transformOrigin: 'top right' }}
              className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-xl border border-border bg-card shadow-xl"
            >
              {/* Identitas & Tier */}
              <div className="border-b border-border px-3.5 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold text-foreground">
                      {displayName}
                    </p>
                    {secondaryLabel && secondaryLabel !== displayName && (
                      <p className="truncate text-[11px] text-muted-foreground">
                        {secondaryLabel}
                      </p>
                    )}
                  </div>
                  <LiveTierBadge tier={user.tier} className="shrink-0" />
                </div>

                {latestVersion && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false)
                      openNotes()
                    }}
                    className="mt-2.5 flex w-full items-center justify-between rounded-lg border border-border/70 bg-secondary/40 px-2.5 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.98]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Versi Platform
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-foreground">
                      v{latestVersion}
                      {hasUnread && (
                        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      )}
                    </span>
                  </button>
                )}
              </div>

              {/* Aksi cepat */}
              <div className="p-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false)
                    navigate('/pengaturan/profil')
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-secondary/70 active:scale-[0.99]"
                >
                  <UserIcon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  Profil
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false)
                    openExternalSafe(publicSiteUrl('/bantuan'))
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-secondary/70 active:scale-[0.99]"
                >
                  <BookOpen className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="flex-1">Pusat Bantuan</span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground/70" aria-hidden="true" />
                </button>

                {onStartTour && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false)
                      onStartTour()
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-secondary/70 active:scale-[0.99]"
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    Putar Ulang Tour
                  </button>
                )}
              </div>

              {/* Logout */}
              <div className="border-t border-border p-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false)
                    setLogoutModalOpen(true)
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-500/10 active:scale-[0.99] dark:text-rose-400"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Keluar
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <Modal
        open={logoutModalOpen}
        onClose={() => setLogoutModalOpen(false)}
        size="sm"
        title="Keluar dari akun?"
        description="Apakah Anda yakin ingin keluar dari sesi saat ini? Anda perlu masuk kembali untuk mengakses dashboard."
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setLogoutModalOpen(false)}>
              Batal
            </Button>
            <Button
              size="sm"
              className="bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500"
              onClick={() => {
                setLogoutModalOpen(false)
                signOut()
              }}
            >
              Ya, Keluar
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted-foreground">
          Akun aktif: <strong className="font-semibold text-foreground">{displayName}</strong>
        </p>
      </Modal>
    </>
  )
}
