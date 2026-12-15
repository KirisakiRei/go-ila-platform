import { useContext } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { authApi } from '@/lib/auth-api'
import type { LoginPayload, RegisterOTPRequestPayload, RegisterPayload } from '@/types/api'
import { AuthContext, useAuthContext } from '../auth-context'

/**
 * Hanya izinkan path internal satu garis miring (mis. /approve/TOKEN) supaya
 * parameter ?next= tidak pernah bisa dipakai untuk open-redirect ke situs luar.
 */
export function resolveSafeNextPath(raw: string | null): string {
  if (!raw) return '/'
  const trimmed = raw.trim()
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.startsWith('/login') ||
    trimmed.startsWith('/masuk')
  ) {
    return '/'
  }
  return trimmed
}

/** Mutation untuk masuk; sesi disimpan backend, UI hanya menerima data akun. */
export function useSignIn() {
  const { signIn } = useAuthContext()
  const navigate = useNavigate()
  const [params] = useSearchParams()

  return useMutation({
    mutationFn: (payload: LoginPayload) => authApi.login(payload),
    // Sesi hanya diterbitkan bila langkah login benar-benar tuntas. Tanpa
    // pemeriksaan ini, akun ber-2FA akan masuk tanpa memasukkan kode.
    onSuccess: (result) => {
      if (result.step === 'two_factor_required') return
      signIn(result.user)
      navigate(resolveSafeNextPath(params.get('next')), { replace: true })
    },
  })
}

/** Menuntaskan masuk dengan kode 2FA setelah challenge diterbitkan. */
export function useVerifyTwoFactor() {
  const { signIn } = useAuthContext()
  const navigate = useNavigate()
  const [params] = useSearchParams()

  return useMutation({
    mutationFn: ({
      challengeId,
      code,
      rememberMe,
    }: {
      challengeId: string
      code: string
      rememberMe?: boolean
    }) => authApi.verifyTwoFactor(challengeId, code, rememberMe),
    onSuccess: (result) => {
      signIn(result.user)
      navigate(resolveSafeNextPath(params.get('next')), { replace: true })
    },
  })
}

/** Meminta kode OTP 6 digit ke email calon pengguna. */
export function useRequestRegisterOTP() {
  return useMutation({
    mutationFn: (payload: RegisterOTPRequestPayload) => authApi.requestRegisterOTP(payload),
  })
}

/** Memverifikasi 6 digit OTP untuk mendapatkan signup_token sekali pakai. */
export function useVerifyRegisterOTP() {
  return useMutation({
    mutationFn: ({ email, code }: { email: string; code: string }) =>
      authApi.verifyRegisterOTP(email, code),
  })
}

/** Mutation untuk mendaftar; sesi langsung aktif bila backend menerbitkan cookie. */
export function useSignUp() {
  const auth = useContext(AuthContext)
  return useMutation({
    mutationFn: (payload: RegisterPayload) => authApi.register(payload),
    onSuccess: (result) => {
      if (result?.user) {
        auth?.signIn(result.user)
      }
    },
  })
}

/** Aksi keluar untuk dipakai komponen mana pun di dalam provider. */
export function useSignOut() {
  return useAuthContext().signOut
}

export { useAuthContext }
