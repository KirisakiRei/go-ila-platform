import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import { AdminShell } from '@/features/admin/components/AdminShell'
import { AdminTabbedHub } from '@/features/admin/components/AdminTabbedHub'
import { Button, PageHeader } from '@/components/ui'
import { adminAuthApi } from '@/lib/admin-api'
import { adminSystemApi } from '@/lib/system-api'

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

function mockAdminSession(permissions: string[], isSuperadmin = false) {
  vi.spyOn(adminAuthApi, 'me').mockResolvedValue({
    user: { id: 'adm-1', name: 'Staf', email: 'staf@rekavia.com', role: 'admin' },
    role: { code: isSuperadmin ? 'superadmin' : 'staff', name: 'Staf', is_superadmin: isSuperadmin },
    permissions,
  })
}

describe('AdminTabbedHub', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menyaring tab sesuai permission RBAC dan merender PageHeader anak secara ringkas tanpa H1 ganda', async () => {
    mockAdminSession(['billing.view'])
    const qc = makeQueryClient()

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/tagihan']}>
          <AdminAuthProvider>
            <Routes>
              <Route
                path="/admin/tagihan"
                element={
                  <AdminTabbedHub
                    title="Tagihan & Paket"
                    description="Kelola tagihan dan paket."
                    tabs={[
                      {
                        id: 'tagihan',
                        label: 'Tagihan',
                        permission: 'billing.view',
                        render: () => (
                          <>
                            <PageHeader
                              title="Judul Anak Duplikat"
                              description="Deskripsi khusus tagihan"
                              actions={<Button size="sm">+ Tambah</Button>}
                            />
                            <div>Konten Tagihan</div>
                          </>
                        ),
                      },
                      {
                        id: 'paket',
                        label: 'Paket & Harga',
                        permission: 'billing.plan',
                        render: () => <div>Konten Paket</div>,
                      },
                    ]}
                  />
                }
              />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Konten Tagihan')).toBeInTheDocument()
    // Tab "Paket & Harga" tidak muncul karena staf tidak punya billing.plan
    expect(screen.queryByRole('tab', { name: 'Paket & Harga' })).not.toBeInTheDocument()
    // Judul H1 anak disembunyikan, tapi deskripsi & tombol aksi tetap tampil
    expect(screen.queryByText('Judul Anak Duplikat')).not.toBeInTheDocument()
    expect(screen.getByText('Deskripsi khusus tagihan')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Tambah' })).toBeInTheDocument()
  })

  it('berpindah tab ketika user memiliki izin kedua tab', async () => {
    mockAdminSession(['billing.view', 'billing.plan'])
    const qc = makeQueryClient()

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/tagihan']}>
          <AdminAuthProvider>
            <Routes>
              <Route
                path="/admin/tagihan"
                element={
                  <AdminTabbedHub
                    title="Tagihan & Paket"
                    description="Kelola tagihan dan paket."
                    tabs={[
                      {
                        id: 'tagihan',
                        label: 'Tagihan',
                        permission: 'billing.view',
                        render: () => <div>Konten Tagihan</div>,
                      },
                      {
                        id: 'paket',
                        label: 'Paket & Harga',
                        permission: 'billing.plan',
                        render: () => <div>Konten Paket</div>,
                      },
                    ]}
                  />
                }
              />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Konten Tagihan')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Paket & Harga' }))
    expect(await screen.findByText('Konten Paket')).toBeInTheDocument()
  })
})

describe('AdminShell mobile drawer & live mode pill', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('membuka drawer navigasi mobile dan menampilkan pill saat mode maintenance', async () => {
    mockAdminSession(['system.view', 'user.view'], true)
    vi.spyOn(adminSystemApi, 'overview').mockResolvedValue({
      mode: {
        mode: 'maintenance',
        label: 'Pemeliharaan',
        reason: 'Upgrade',
        changed_at: '2026-12-06T00:00:00Z',
      },
      settings: [],
      engines: [],
      runner: { connected: true, stale: false },
      broker_health: { total: 1, connected: 1, error_count: 0, frozen: 0 },
      announcements: 0,
      server_time: '2026-12-06T00:00:00Z',
      server_time_pair: { wib: '07:00 WIB', ny: '19:00 NY' },
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin']}>
          <AdminAuthProvider>
            <AdminShell>
              <div>Konten Utama</div>
            </AdminShell>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect((await screen.findAllByText('Mode Pemeliharaan')).length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: /buka menu navigasi admin/i }))
    expect(screen.getByRole('dialog', { name: /menu navigasi admin/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /tutup menu navigasi/i }))
    expect(screen.queryByRole('dialog', { name: /menu navigasi admin/i })).not.toBeInTheDocument()
  })
})
