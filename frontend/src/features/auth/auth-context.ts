import { createContext, useContext } from 'react'
import type { User } from '@/types/api'

export type AuthContextValue = {
  user: User | null
  isAuthenticated: boolean
  isLoading: boolean
  /** Sesi sudah ada di cookie HttpOnly; klien hanya menyimpan data akun. */
  signIn: (user: User) => void
  signOut: () => void
  /** Memuat ulang profil & tier terbaru dari server tanpa reload halaman. */
  refreshUser: () => Promise<User | null>
}

/** Konteks sesi dipisah dari provider agar hot-reload tetap stabil. */
export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuthContext(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuthContext harus dipakai di dalam AuthProvider')
  }
  return context
}

export function useOptionalAuthContext(): AuthContextValue | null {
  return useContext(AuthContext)
}
