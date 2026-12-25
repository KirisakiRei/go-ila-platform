import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context'
import UserInvitesPage from '@/pages/UserInvitesPage'
import { userInviteApi } from '@/lib/invite-api'
import * as platform from '@/lib/platform'

function renderUserInvites(opts: { canGenerateInvites: boolean; nativeApp?: boolean }) {
  vi.spyOn(platform, 'isNativeConnectorApp').mockReturnValue(Boolean(opts.nativeApp))
  vi.spyOn(platform, 'appSiteUrl').mockImplementation(
    (path) => `https://app.ilatrading.com${path.startsWith('/') ? path : `/${path}`}`,
  )

  const authValue: AuthContextValue = {
    user: {
      id: 'u-andrian',
      name: 'Andrian',
      username: 'andrian',
      email: 'andrian@ilatrading.com',
      phone: '',
      role: 'user',
      tier: 'pioneer',
      registration_source: 'invite',
      can_generate_invites: opts.canGenerateInvites,
      idle_warning: false,
      email_verified_at: '2026-12-24T10:00:00Z',
      created_at: '2026-12-24T10:00:00Z',
      updated_at: '2026-12-24T10:00:00Z',
    },
    isLoading: false,
    isAuthenticated: true,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refreshUser: vi.fn().mockResolvedValue(null),
  }

  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={authValue}>
        <MemoryRouter initialEntries={['/undangan']}>
          <Routes>
            <Route path="/undangan" element={<UserInvitesPage />} />
            <Route path="/dashboard" element={<div>Halaman Dashboard</div>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

describe('UserInvitesPage — Generator tautan undangan pengguna khusus web', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('mengarahkan ke dashboard dan tidak memuat API bila user tidak punya flag', () => {
    const listSpy = vi.spyOn(userInviteApi, 'list')
    renderUserInvites({ canGenerateInvites: false })
    expect(screen.getByText('Halaman Dashboard')).toBeTruthy()
    expect(listSpy).not.toHaveBeenCalled()
  })

  it('mengarahkan ke dashboard pada aplikasi konektor native walau flag aktif', () => {
    const listSpy = vi.spyOn(userInviteApi, 'list')
    renderUserInvites({ canGenerateInvites: true, nativeApp: true })
    expect(screen.getByText('Halaman Dashboard')).toBeTruthy()
    expect(listSpy).not.toHaveBeenCalled()
  })

  it('menampilkan daftar undangan, daftar pemakai, dan membuat tautan baru di web', async () => {
    vi.spyOn(userInviteApi, 'list').mockResolvedValue({
      data: [
        {
          id: 'inv-1',
          prefix: 'ABCD',
          email: '',
          tier: 'plus',
          tier_duration_days: 30,
          max_uses: 5,
          used_count: 1,
          sisa_kuota: 4,
          expires_at: '2027-01-10T00:00:00Z',
          status: 'aktif',
          note: 'Batch relasi',
          redemptions: [
            {
              user_id: 'u-relasi-1',
              email: 'relasi@contoh.id',
              used_at: '2026-12-25T08:00:00Z',
            },
          ],
          created_at: '2026-12-25T07:00:00Z',
        },
      ],
      meta: {
        page: 1,
        current_page: 1,
        per_page: 20,
        total: 1,
        total_items: 1,
        total_pages: 1,
      },
    })
    const createSpy = vi.spyOn(userInviteApi, 'create').mockResolvedValue({
      id: 'inv-2',
      prefix: 'WXYZ',
      email: '',
      tier: 'plus',
      tier_duration_days: 30,
      max_uses: 1,
      used_count: 0,
      sisa_kuota: 1,
      expires_at: '2027-01-01T00:00:00Z',
      status: 'aktif',
      note: '',
      created_at: '2026-12-25T09:00:00Z',
      code: 'WXYZ1234567890',
      url: '/daftar?invite=WXYZ1234567890',
    })

    renderUserInvites({ canGenerateInvites: true })

    await waitFor(() => {
      expect(screen.getByText(/ABCD…/)).toBeTruthy()
    })

    // Buka modal riwayat pemakai.
    fireEvent.click(screen.getByRole('button', { name: /Lihat pemakai/i }))
    expect(screen.getByText('relasi@contoh.id')).toBeTruthy()

    // Buat undangan baru.
    fireEvent.click(screen.getByRole('button', { name: /Buat Undangan/i }))
    fireEvent.click(screen.getByRole('button', { name: /Buat Tautan/i }))

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(screen.getByDisplayValue('https://app.ilatrading.com/daftar?invite=WXYZ1234567890')).toBeTruthy()
    })
  })
})
