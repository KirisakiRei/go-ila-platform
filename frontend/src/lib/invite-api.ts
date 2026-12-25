import { useQuery } from '@tanstack/react-query'

import { request, requestList } from './http'
import type { Tier } from '@/types/api'

/** Balasan pemeriksaan tautan undangan. Tidak memuat alamat surel tujuan. */
export type InvitePublic = {
  valid: boolean
  tier: Tier
  tier_duration_days?: number
  expires_at: string
  sisa_kuota: number
  email_terkunci: boolean
}

/** Satu catatan akun yang mendaftar memakai tautan undangan. */
export type InviteRedemptionItem = {
  user_id: string
  email: string
  used_at: string
}

/** Satu baris daftar undangan di panel admin maupun halaman pengguna khusus. Tidak memuat kode mentah. */
export type InviteItem = {
  id: string
  prefix: string
  email: string
  tier: Tier
  tier_duration_days?: number
  max_uses: number
  used_count: number
  sisa_kuota: number
  expires_at: string
  status: 'aktif' | 'habis' | 'kedaluwarsa' | 'dicabut'
  note: string
  created_by?: string
  created_by_name?: string
  created_by_email?: string
  redemptions?: InviteRedemptionItem[]
  created_at: string
}

export type CreateInvitePayload = {
  tier?: string
  tier_duration_days?: number
  max_uses: number
  expires_at?: string
  email?: string
  note?: string
}

/**
 * Balasan pembuatan undangan. Code dan URL hanya muncul SEKALI di sini dan
 * tidak bisa diambil lagi: backend hanya menyimpan hash-nya.
 */
export type CreatedInvite = InviteItem & { code: string; url: string }

/** Payload publik form pengajuan akses selama mode invite-only. */
export type SubmitInviteRequestPayload = {
  name: string
  email: string
  contact?: string
  note?: string
  website?: string
  turnstile_token?: string
}

/** Satu baris permohonan akses di panel admin. */
export type InviteRequestItem = {
  id: string
  name: string
  email: string
  contact: string
  note: string
  status: 'pending' | 'approved' | 'rejected'
  invite_id?: string
  reviewed_by?: string
  reviewed_at?: string
  review_note?: string
  created_at: string
}

export type InviteRequestList = {
  items: InviteRequestItem[]
  pending_count: number
}

export type ApprovedInviteRequestResult = {
  request: InviteRequestItem
  invite: CreatedInvite
  email_queued: boolean
}

export const inviteApi = {
  /** Pemeriksaan publik untuk halaman daftar; tidak memakai kuota. */
  periksa: (code: string) => request<InvitePublic>(`/invites/${encodeURIComponent(code)}`),
  list: (query?: { status?: string; page?: number; per_page?: number }) =>
    requestList<InviteItem>('/admin/invites', { query }),
  create: (payload: CreateInvitePayload) =>
    request<CreatedInvite>('/admin/invites', { method: 'POST', body: payload }),
  revoke: (id: string, reason: string) =>
    request<void>(`/admin/invites/${id}/revoke`, { method: 'POST', body: { reason } }),
}

/** Endpoint generator tautan undangan milik pengguna yang diberi akses khusus oleh admin. */
export const userInviteApi = {
  list: (query?: { status?: string; page?: number; per_page?: number }) =>
    requestList<InviteItem>('/me/invites', { query }),
  create: (payload: CreateInvitePayload) =>
    request<CreatedInvite>('/me/invites', { method: 'POST', body: payload }),
  revoke: (id: string, reason: string) =>
    request<void>(`/me/invites/${id}/revoke`, { method: 'POST', body: { reason } }),
}

export const inviteRequestApi = {
  /** Pengajuan publik dari beranda tanpa kredensial. */
  submit: (payload: SubmitInviteRequestPayload) =>
    request<void>('/invite-requests', { method: 'POST', body: payload }),
  /** Daftar permohonan akses untuk ditinjau admin. */
  list: (params?: { status?: string; page?: number; per_page?: number }) =>
    request<InviteRequestList>('/admin/invite-requests', {
      query: {
        ...(params?.status ? { status: params.status } : {}),
        ...(params?.page ? { page: params.page } : {}),
        ...(params?.per_page ? { per_page: params.per_page } : {}),
      },
    }),
  approve: (
    id: string,
    payload?: { tier?: string; tier_duration_days?: number; expires_days?: number; note?: string },
  ) =>
    request<ApprovedInviteRequestResult>(`/admin/invite-requests/${id}/approve`, {
      method: 'POST',
      body: payload ?? {},
    }),
  reject: (id: string, reason?: string) =>
    request<void>(`/admin/invite-requests/${id}/reject`, {
      method: 'POST',
      body: { reason: reason ?? '' },
    }),
}

/**
 * useInviteCheck memeriksa satu kode undangan.
 *
 * `retry: false` disengaja: kode tidak sah adalah jawaban biasa, bukan gangguan
 * jaringan, sehingga tidak perlu diulang. Hasilnya hanya untuk tampilan;
 * keputusan sebenarnya tetap diambil backend saat formulir dikirim.
 */
export function useInviteCheck(code: string | null) {
  return useQuery({
    queryKey: ['invite', code],
    queryFn: () => inviteApi.periksa(code ?? ''),
    enabled: Boolean(code),
    retry: false,
    staleTime: 30_000,
  })
}
