import type { AccessMode, PublicStatus } from '@/types/system'

/**
 * resolveAccessMode memetakan status publik menjadi mode akses 3-state.
 * Fail-closed: bila status belum tersedia, perlakukan sebagai invite_only.
 */
export function resolveAccessMode(status?: PublicStatus | null): AccessMode {
  if (!status) return 'invite_only'
  if (
    status.access_mode === 'invite_only' ||
    status.access_mode === 'pre_register' ||
    status.access_mode === 'open'
  ) {
    return status.access_mode
  }
  return status.invite_only === false ? 'open' : 'invite_only'
}
