import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import AdminInvitesPage from '@/pages/admin/AdminInvitesPage'
import { adminAuthApi } from '@/lib/admin-api'
import { inviteApi, inviteRequestApi } from '@/lib/invite-api'
import * as platform from '@/lib/platform'

function renderInvites() {
  vi.spyOn(adminAuthApi, 'me').mockResolvedValue({
    user: { id: 'adm-1', name: 'Admin Uji', email: 'admin@ila.id', role: 'admin' },
    role: { code: 'ops', name: 'Ops', is_superadmin: false },
    permissions: ['user.view', 'user.edit'],
  })
  vi.spyOn(inviteRequestApi, 'list').mockResolvedValue({
    items: [],
    pending_count: 0,
  })
  vi.spyOn(inviteApi, 'list').mockResolvedValue({
    data: [],
    meta: { page: 1, current_page: 1, per_page: 20, total: 0, total_items: 0, total_pages: 1 },
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/admin/undangan']}>
        <AdminAuthProvider>
          <Routes>
            <Route path="/admin/undangan" element={<AdminInvitesPage />} />
          </Routes>
        </AdminAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('AdminInvitesPage — Modal Salin tautan sekarang', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('memakai origin app.ilatrading.com bukan admin-app dan menampilkan status rapi tanpa tanda kurung', async () => {
    vi.spyOn(platform, 'appSiteUrl').mockImplementation(
      (path) => `https://app.ilatrading.com${path.startsWith('/') ? path : `/${path}`}`,
    )
    vi.spyOn(inviteApi, 'create').mockResolvedValue({
      id: 'inv-1',
      prefix: 'ABC1',
      code: 'ABC123',
      url: '/daftar?invite=ABC123',
      email: 'trader@example.com',
      tier: 'plus',
      tier_duration_days: 30,
      max_uses: 1,
      used_count: 0,
      sisa_kuota: 1,
      status: 'aktif',
      note: '',
      created_at: '2026-12-25T07:00:00Z',
      expires_at: '2026-12-31T00:00:00Z',
    })

    renderInvites()

    const createBtn = await screen.findByRole('button', { name: /Buat Undangan/i })
    fireEvent.click(createBtn)

    const submitBtn = await screen.findByRole('button', { name: /Buat Tautan/i })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(screen.getByText('Salin tautan sekarang')).toBeInTheDocument()
    })

    const urlInput = screen.getByLabelText('Tautan undangan') as HTMLInputElement
    expect(urlInput.value).toBe('https://app.ilatrading.com/daftar?invite=ABC123')
    expect(urlInput.value).not.toContain('admin-app.')

    expect(
      screen.getByText('Template pesan untuk Telegram, Discord, atau email'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Kuota 1 akun · Paket Plus · 2 akun · Aktif 30 hari/i),
    ).toBeInTheDocument()
  })
})
