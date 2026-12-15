import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { authApi } from '@/lib/auth-api'
import { onUnauthorized, readCsrfToken, selamaPemulihan } from '@/lib/http'
import type { User } from '@/types/api'
import { AuthContext, type AuthContextValue } from './auth-context'

type SessionStatus = 'restoring' | 'authenticated' | 'anonymous'

/** Alasan keluar disimpan agar halaman masuk bisa menjelaskannya. */
export const LOGOUT_REASON_KEY = 'ila_logout_reason'

/**
 * AuthProvider memulihkan sesi dari cookie HttpOnly, menyediakan aksi
 * masuk/keluar, dan memutus tampilan seketika saat backend menolak sesi.
 * Tidak ada token yang disimpan di sisi klien.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState<SessionStatus>('restoring')
  const queryClient = useQueryClient()

  // Mencegah peringatan berulang saat keluar dipicu dua kali.
  const signingOut = useRef(false)
  const refreshInFlight = useRef<Promise<User | null> | null>(null)

  const refreshUser = useCallback(async (): Promise<User | null> => {
    if (refreshInFlight.current) {
      return refreshInFlight.current
    }
    const run = (async () => {
      try {
        const freshUser = await authApi.me()
        setUser(freshUser)
        setStatus('authenticated')
        // Segarkan seluruh cache yang bergantung pada hak tier agar fitur
        // langsung terbuka tanpa perlu reload/hard refresh halaman.
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ['billing'] }),
          queryClient.invalidateQueries({ queryKey: ['me', 'banner'] }),
          queryClient.invalidateQueries({ queryKey: ['accounts'] }),
          queryClient.invalidateQueries({ queryKey: ['system-status'] }),
          queryClient.invalidateQueries({ queryKey: ['signals'] }),
          queryClient.invalidateQueries({ queryKey: ['assistant'] }),
          queryClient.invalidateQueries({ queryKey: ['backtest'] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        ])
        return freshUser
      } catch {
        return null
      } finally {
        refreshInFlight.current = null
      }
    })()
    refreshInFlight.current = run
    return run
  }, [queryClient])

  const finishSignOut = useCallback(
    (reason?: 'idle' | 'expired') => {
      if (signingOut.current) return
      signingOut.current = true

      if (reason) {
        // Disimpan di sessionStorage, bukan localStorage: cukup untuk satu tab
        // dan hilang saat browser ditutup.
        sessionStorage.setItem(LOGOUT_REASON_KEY, reason)
      }

      setUser(null)
      setStatus('anonymous')
      queryClient.clear()

      // Izinkan masuk lagi tanpa memuat ulang halaman.
      window.setTimeout(() => {
        signingOut.current = false
      }, 0)
    },
    [queryClient],
  )

  const signOut = useCallback(
    (reason?: 'idle') => {
      void authApi.logout().catch(() => undefined)
      finishSignOut(reason)
    },
    [finishSignOut],
  )

  const signIn = useCallback((nextUser: User) => {
    sessionStorage.removeItem(LOGOUT_REASON_KEY)
    setUser(nextUser)
    setStatus('authenticated')
  }, [])

  // Pemulihan sesi hanya sekali saat aplikasi dimuat.
  useEffect(() => {
    let cancelled = false

    async function restore() {
      try {
        // 401 di sini berarti belum masuk, bukan sesi berakhir. Tanpa penanda
        // ini pengunjung baru melihat "Sesi Anda berakhir" saat pertama membuka
        // halaman masuk.
        const currentUser = await selamaPemulihan(() => authApi.me())
        if (cancelled) return

        // Cookie CSRF bisa hilang (sesi browser dibersihkan sebagian),
        // sedangkan permintaan tulis pertama akan ditolak tanpa itu.
        if (!readCsrfToken()) {
          await authApi.csrf().catch(() => undefined)
        }

        setUser(currentUser)
        setStatus('authenticated')
      } catch {
        if (!cancelled) setStatus('anonymous')
      }
    }

    void restore()
    return () => {
      cancelled = true
    }
  }, [])

  // Sesi yang ditolak backend langsung dibuang agar UI tidak bertahan
  // pada keadaan yang sudah tidak sah. Handler dilepas saat komponen bongkar
  // supaya tidak tertinggal menunjuk state yang sudah usang.
  useEffect(() => {
    onUnauthorized(() => finishSignOut('expired'))
    return () => onUnauthorized(null)
  }, [finishSignOut])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: status === 'authenticated',
      isLoading: status === 'restoring',
      signIn,
      signOut: () => signOut(),
      refreshUser,
    }),
    [user, status, signIn, signOut, refreshUser],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
