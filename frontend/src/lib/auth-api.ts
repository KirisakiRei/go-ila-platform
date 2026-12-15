import { request } from './http'
import type {
  LoginPayload,
  LoginResult,
  OnboardingState,
  RegisterOTPRequestPayload,
  RegisterOTPResult,
  RegisterOTPVerifyResult,
  RegisterPayload,
  SubscriptionBanner,
  User,
} from '@/types/api'

/**
 * Semua panggilan autentikasi terkumpul di satu modul.
 * Token sesi tidak pernah menyentuh JavaScript; backend menaruhnya di
 * cookie HttpOnly sehingga hanya respons yang membawa data akun.
 */
export const authApi = {
  login(payload: LoginPayload) {
    return request<LoginResult>('/auth/login', { method: 'POST', body: payload })
  },

  /** Menuntaskan masuk setelah kode 2FA diverifikasi. */
  verifyTwoFactor(challengeId: string, code: string, rememberMe?: boolean) {
    return request<LoginResult>('/auth/verify-2fa', {
      method: 'POST',
      body: { challenge_id: challengeId, code, remember_me: Boolean(rememberMe) },
    })
  },

  requestRegisterOTP(payload: RegisterOTPRequestPayload) {
    return request<RegisterOTPResult>('/auth/register/otp/request', { method: 'POST', body: payload })
  },

  verifyRegisterOTP(email: string, code: string) {
    return request<RegisterOTPVerifyResult>('/auth/register/otp/verify', {
      method: 'POST',
      body: { email, code },
    })
  },

  register(payload: RegisterPayload) {
    return request<LoginResult>('/auth/register', { method: 'POST', body: payload })
  },

  me() {
    return request<User>('/me')
  },

  updateProfile(username: string) {
    return request<User>('/me/profile', { method: 'PATCH', body: { username } })
  },

  logout() {
    return request<{ logged_out: boolean }>('/auth/logout', { method: 'POST' })
  },

  /** Memastikan cookie CSRF tersedia setelah halaman dimuat ulang. */
  csrf() {
    return request<{ csrf_token: string }>('/auth/csrf')
  },

  /** Server selalu membalas sukses agar alamat email tidak bisa dipetakan. */
  forgotPassword(email: string) {
    return request<void>('/auth/forgot-password', { method: 'POST', body: { email } })
  },

  /** Reset menukar token sekali pakai; seluruh perangkat ikut keluar. */
  resetPassword(token: string, newPassword: string) {
    return request<void>('/auth/reset-password', {
      method: 'POST',
      body: { token, new_password: newPassword },
    })
  },

  verifyEmail(token: string) {
    return request<void>('/auth/verify-email', { method: 'POST', body: { token } })
  },

  resendVerification() {
    return request<void>('/me/verify-email/resend', { method: 'POST', body: {} })
  },
}

/** Sinkronisasi status baca/tutup notifikasi eksekusi posisi lintas perangkat. */
export const notificationApi = {
  listDismissed: () => request<{ dismissed_keys: string[] }>('/me/notifications/dismissed'),
  dismiss: (eventKeys: string[]) =>
    request<{ dismissed_keys: string[] }>('/me/notifications/dismiss', {
      method: 'POST',
      body: { event_keys: eventKeys },
    }),
}

/** Alur akun: onboarding dan banner langganan. */
export const accountFlowApi = {
  onboarding: () => request<OnboardingState>('/me/onboarding'),
  saveOnboarding: (step: number, done = false) =>
    request<OnboardingState>('/me/onboarding', { method: 'PUT', body: { step, done } }),
  banner: () => request<SubscriptionBanner>('/me/subscription-banner'),
  legal: () => request<LegalStatus>('/me/legal'),
  acceptLegal: (slug: string, version: number) =>
    request<LegalStatus>(`/me/legal/${slug}/accept`, { method: 'POST', body: { version } }),
}

/** LegalStatus adalah keadaan persetujuan dokumen untuk satu akun. */
export type LegalStatus = {
  documents: { slug: string; title: string; version: number; accepted: boolean }[]
  pending: { slug: string; title: string; current_version: number; required: boolean }[]
  blocked: boolean
}
