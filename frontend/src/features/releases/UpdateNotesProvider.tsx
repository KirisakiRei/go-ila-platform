import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useTour } from '@/features/tour'
import { LATEST_RELEASE, hasUnreadRelease, markReleaseSeen } from './releases'
import { UpdateNotesModal } from './UpdateNotesModal'
import { UpdateNotesContext, type UpdateNotesContextValue } from './updateNotesContext'

type UpdateNotesProviderProps = {
  userId?: string
  onboardingDone: boolean
  children: ReactNode
}

/**
 * UpdateNotesProvider mengelola status baca catatan rilis terbaru dan
 * membuka modal secara otomatis tepat satu kali di Dashboard saat rilis baru
 * bertanda `autoOpen: true` diterbitkan.
 */
export function UpdateNotesProvider({
  userId,
  onboardingDone,
  children,
}: UpdateNotesProviderProps) {
  const { pathname } = useLocation()
  const { isOpen: tourOpen } = useTour()
  const [open, setOpen] = useState(false)
  const [unread, setUnread] = useState(() => hasUnreadRelease(userId))
  const autoCheckedRef = useRef<string | null>(null)

  const latestVersion = LATEST_RELEASE?.version ?? ''

  const markCurrentSeen = useCallback(() => {
    if (!latestVersion) return
    markReleaseSeen(latestVersion, userId)
    setUnread(false)
  }, [latestVersion, userId])

  const openNotes = useCallback(() => {
    markCurrentSeen()
    setOpen(true)
  }, [markCurrentSeen])

  const closeNotes = useCallback(() => {
    markCurrentSeen()
    setOpen(false)
  }, [markCurrentSeen])

  useEffect(() => {
    if (!LATEST_RELEASE?.autoOpen || !latestVersion) return
    if (!onboardingDone || tourOpen) return
    if (pathname !== '/dashboard' && pathname !== '/') return

    const checkKey = `${userId ?? 'anon'}:${latestVersion}`
    if (autoCheckedRef.current === checkKey) return
    if (!hasUnreadRelease(userId)) {
      autoCheckedRef.current = checkKey
      return
    }

    const timer = window.setTimeout(() => {
      if (autoCheckedRef.current === checkKey) return
      // Jangan menumpuk modal jika dialog lain (mis. persetujuan legal atau onboarding) sedang aktif.
      const activeDialog = document.querySelector('[role="dialog"][aria-modal="true"]')
      if (activeDialog) return
      autoCheckedRef.current = checkKey
      markReleaseSeen(latestVersion, userId)
      setUnread(false)
      setOpen(true)
    }, 450)

    return () => window.clearTimeout(timer)
  }, [latestVersion, onboardingDone, pathname, tourOpen, userId])

  const value = useMemo<UpdateNotesContextValue>(
    () => ({
      open,
      hasUnread: unread,
      latestVersion,
      openNotes,
      closeNotes,
    }),
    [closeNotes, latestVersion, open, openNotes, unread],
  )

  return (
    <UpdateNotesContext.Provider value={value}>
      {children}
      <UpdateNotesModal open={open} onClose={closeNotes} />
    </UpdateNotesContext.Provider>
  )
}
