import { useQuery } from '@tanstack/react-query'

import { publicContentApi } from '@/lib/system-api'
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

/**
 * useAccessMode membaca mode akses aktif (`invite_only` | `pre_register` | `open`)
 * dari `GET /api/v1/status` beserta data status lengkapnya.
 */
export function useAccessMode() {
  const query = useQuery({
    queryKey: ['public', 'status'],
    queryFn: publicContentApi.status,
    staleTime: 30_000,
  })
  return {
    accessMode: resolveAccessMode(query.data),
    status: query.data ?? null,
    isLoading: query.isLoading,
  }
}

/**
 * useInviteOnly menandai platform sedang tertutup untuk pendaftar mandiri.
 * Saat `access_mode === 'pre_register'` atau `'open'`, pendaftaran mandiri terbuka.
 */
export function useInviteOnly(): boolean {
  const { accessMode } = useAccessMode()
  return accessMode === 'invite_only'
}
