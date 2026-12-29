import { useContext } from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import { AuthContext } from '@/features/auth/auth-context'
import { isNativeConnectorApp } from '@/lib/platform'
import { useAccessMode } from '@/lib/use-invite-only'
import type { User } from '@/types/api'
import type { PublicStatus } from '@/types/system'

export function hasActiveLaunchPromo(status?: PublicStatus | null): boolean {
  if (!status || status.access_mode !== 'open' || !status.launch_promo) return false
  const { max_redemptions, remaining_quota } = status.launch_promo
  return max_redemptions === 0 || remaining_quota > 0
}

/**
 * Menentukan apakah menu & tombol Langganan disembunyikan untuk user saat ini.
 *
 * Aturan:
 * 1. Aplikasi native (Desktop/Android WebView) & user Pioneer selalu menyembunyikan Billing.
 * 2. Saat `BILLING_HIDE_UNTIL_DAYS_LEFT > 0`:
 *    - User berbayar aktif (`basic`, `plus*`, `ultimate`): disembunyikan selama sisa hari > hideDays;
 *      otomatis muncul kembali saat masuk H-N (<= hideDays) atau sudah kedaluwarsa.
 *    - User `free`: disembunyikan selama promo fase Open wajib Discord masih aktif
 *      (user diarahkan ke kartu klaim gratis di Dashboard).
 * 3. Saat `BILLING_HIDE_UNTIL_DAYS_LEFT === 0` (Februari dst): tampil normal selamanya.
 */
export function isBillingHiddenForUser(
  user?: Pick<User, 'tier' | 'tier_expires_at'> | null,
  status?: PublicStatus | null,
  options?: { nativeApp?: boolean; now?: Date },
): boolean {
  if (options?.nativeApp) return true
  if (user?.tier === 'pioneer') return true

  const hideDays = status?.billing_hide_until_days_left ?? 0
  if (hideDays <= 0 || !user) return false

  if (user.tier && user.tier !== 'free') {
    if (!user.tier_expires_at) return true
    const expMs = Date.parse(user.tier_expires_at)
    if (Number.isNaN(expMs)) return false
    const nowMs =
      options?.now?.getTime() ??
      (status?.server_time && !Number.isNaN(Date.parse(status.server_time))
        ? Date.parse(status.server_time)
        : Date.now())
    const daysLeft = Math.ceil((expMs - nowMs) / 86_400_000)
    return daysLeft > hideDays
  }

  return hasActiveLaunchPromo(status)
}

/** Hook siap pakai untuk mengecek apakah UI Langganan disembunyikan bagi user aktif. */
export function useIsBillingHidden(user?: Pick<User, 'tier' | 'tier_expires_at'> | null): boolean {
  const { status } = useAccessMode()
  return isBillingHiddenForUser(user, status, { nativeApp: isNativeConnectorApp() })
}

/**
 * Varian aman yang tidak throw bila dipakai dalam komponen presentasi yang
 * dirender terisolasi di unit test tanpa AuthProvider / QueryClientProvider.
 */
export function useSafeBillingHidden(): boolean {
  const auth = useContext(AuthContext)
  const queryClient = useContext(QueryClientContext)
  const status = queryClient?.getQueryData<PublicStatus>(['public', 'status']) ?? null
  return isBillingHiddenForUser(auth?.user ?? null, status, { nativeApp: isNativeConnectorApp() })
}
