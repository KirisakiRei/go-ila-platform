import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import { AdminTabbedHub } from '@/features/admin/components/AdminTabbedHub'
import { AdminTabs } from '@/features/admin/components/AdminTabs'
import { ConfirmReasonModal } from '@/features/admin/components/ConfirmReasonModal'
import { AdminAuditAccessHub } from '@/pages/admin/AdminHubPages'
import AdminHomePage from '@/pages/admin/AdminHomePage'
import {
  adminAuditApi,
  adminAuthApi,
  adminReportApi,
  adminRoleApi,
  adminUserApi,
} from '@/lib/admin-api'
import { bugApi } from '@/lib/bug-api'
import { inviteRequestApi } from '@/lib/invite-api'
import { adminSystemApi } from '@/lib/system-api'

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

function mockAdminSession(permissions: string[], isSuperadmin = false) {
  vi.spyOn(adminAuthApi, 'me').mockResolvedValue({
    user: { id: 'adm-1', name: 'Staf Uji', email: 'staf@rekavia.com', role: 'admin' },
    role: { code: isSuperadmin ? 'superadmin' : 'staff', name: 'Staf Uji', is_superadmin: isSuperadmin },
    permissions,
  })
}

const EMPTY_META = {
  page: 1,
  current_page: 1,
  per_page: 20,
  total: 0,
  total_items: 0,
  total_pages: 1,
}

describe('AdminAuditAccessHub — regresi F1 (tanpa tab snap-back)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('tetap berada pada tab Role & Izin serta Staf Admin saat diklik tanpa snap-back ke Jejak Audit', async () => {
    mockAdminSession(['audit.view', 'role.view'], true)
    vi.spyOn(adminAuditApi, 'list').mockResolvedValue({
      data: [],
      meta: EMPTY_META,
    })
    vi.spyOn(adminAuditApi, 'catalog').mockResolvedValue([])
    vi.spyOn(adminRoleApi, 'list').mockResolvedValue([
      {
        id: 'r-1',
        code: 'superadmin',
        name: 'Superadmin',
        description: 'Akses penuh',
        is_system: true,
        editable: false,
        permissions: ['audit.view', 'role.view'],
        user_count: 1,
        created_at: '2026-12-01T00:00:00Z',
      },
    ])
    vi.spyOn(adminRoleApi, 'permissions').mockResolvedValue([
      {
        group: 'audit',
        permissions: [
          { key: 'audit.view', group: 'audit', label: 'Lihat Audit', risk: 'rendah', grantable: true },
        ],
      },
    ])
    vi.spyOn(adminUserApi, 'list').mockResolvedValue({
      data: [
        {
          id: 'u-1',
          name: 'Admin Utama',
          email: 'admin@rekavia.com',
          tier: 'plus',
          status: 'active',
          role: 'admin',
          role_code: 'superadmin',
          telegram_linked: false,
          account_count: 0,
          is_protected: true,
          created_at: { utc: '2026-12-01T00:00:00Z', wib: '01 Des 2026 07:00 WIB', ny: '30 Nov 2026 19:00 NY' },
        },
      ],
      meta: { ...EMPTY_META, total: 1, total_items: 1 },
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/audit']}>
          <AdminAuthProvider>
            <Routes>
              <Route path="/admin/audit" element={<AdminAuditAccessHub />} />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const roleTab = await screen.findByRole('tab', { name: 'Role & Izin' })
    const stafTab = screen.getByRole('tab', { name: 'Staf Admin' })
    const auditTab = screen.getByRole('tab', { name: 'Jejak Audit' })

    expect(auditTab).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(roleTab)
    await waitFor(() => {
      expect(roleTab).toHaveAttribute('aria-selected', 'true')
    })
    expect(await screen.findByText('Superadmin')).toBeInTheDocument()
    expect(auditTab).toHaveAttribute('aria-selected', 'false')

    fireEvent.click(stafTab)
    await waitFor(() => {
      expect(stafTab).toHaveAttribute('aria-selected', 'true')
    })
    expect(await screen.findByText('Admin Utama')).toBeInTheDocument()
    expect(roleTab).toHaveAttribute('aria-selected', 'false')
  })
})

describe('WAI-ARIA Tabs & navigasi keyboard (F12)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('AdminTabbedHub mendukung ArrowRight, ArrowLeft, dan menghubungkan aria-controls ke tabpanel', async () => {
    mockAdminSession(['billing.view', 'billing.plan', 'billing.voucher'])
    const qc = makeQueryClient()

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/promo']}>
          <AdminAuthProvider>
            <Routes>
              <Route
                path="/admin/promo"
                element={
                  <AdminTabbedHub
                    title="Promo & Trial"
                    description="Kelola promo dan trial."
                    tabs={[
                      { id: 'kupon', label: 'Kupon', permission: 'billing.view', render: () => <div>Panel Kupon</div> },
                      { id: 'kredit', label: 'Kode Kredit', permission: 'billing.plan', render: () => <div>Panel Kredit</div> },
                      { id: 'trial', label: 'Uji Coba', permission: 'billing.voucher', render: () => <div>Panel Trial</div> },
                    ]}
                  />
                }
              />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Panel Kupon')).toBeInTheDocument()

    const kuponTab = screen.getByRole('tab', { name: 'Kupon' })
    const kreditTab = screen.getByRole('tab', { name: 'Kode Kredit' })
    const trialTab = screen.getByRole('tab', { name: 'Uji Coba' })
    const panel = screen.getByRole('tabpanel')

    expect(kuponTab.getAttribute('aria-controls')).toBe(panel.id)
    expect(panel.getAttribute('aria-labelledby')).toBe(kuponTab.id)

    fireEvent.keyDown(kuponTab, { key: 'ArrowRight' })
    expect(await screen.findByText('Panel Kredit')).toBeInTheDocument()
    expect(kreditTab).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(kreditTab, { key: 'ArrowRight' })
    expect(await screen.findByText('Panel Trial')).toBeInTheDocument()
    expect(trialTab).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(trialTab, { key: 'ArrowLeft' })
    expect(await screen.findByText('Panel Kredit')).toBeInTheDocument()
    expect(kreditTab).toHaveAttribute('aria-selected', 'true')
  })

  it('AdminTabs memicu perpindahan tab melalui tombol panah keyboard', () => {
    const onChange = vi.fn()
    render(
      <AdminTabs
        ariaLabel="Tab Uji"
        activeTab="satu"
        onChange={onChange}
        tabs={[
          { id: 'satu', label: 'Satu' },
          { id: 'dua', label: 'Dua' },
          { id: 'tiga', label: 'Tiga' },
        ]}
      >
        <div>Isi Tab</div>
      </AdminTabs>,
    )

    const tabSatu = screen.getByRole('tab', { name: 'Satu' })
    fireEvent.keyDown(tabSatu, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith('dua')

    fireEvent.keyDown(tabSatu, { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenCalledWith('tiga')
  })
})

describe('ConfirmReasonModal — guardrail alasan & konfirmasi ketik manual (F7, F8)', () => {
  it('menonaktifkan submit sampai panjang alasan minimum terpenuhi lalu memanggil onConfirm', () => {
    const onConfirm = vi.fn()
    const onClose = vi.fn()

    render(
      <ConfirmReasonModal
        open
        onClose={onClose}
        onConfirm={onConfirm}
        title="Hapus FAQ"
        mode="reason"
        minReasonLength={5}
        confirmLabel="Hapus"
      />,
    )

    const submit = screen.getByRole('button', { name: 'Hapus' })
    const textarea = screen.getByRole('textbox')
    expect(submit).toBeDisabled()

    fireEvent.change(textarea, { target: { value: 'abc' } })
    expect(submit).toBeDisabled()

    fireEvent.change(textarea, { target: { value: 'Konten sudah kedaluwarsa' } })
    expect(submit).not.toBeDisabled()

    fireEvent.click(submit)
    expect(onConfirm).toHaveBeenCalledWith('Konten sudah kedaluwarsa')
  })

  it('mewajibkan pengetikan token persis sama pada mode typed tanpa tombol auto-fill', () => {
    const onConfirm = vi.fn()
    render(
      <ConfirmReasonModal
        open
        onClose={vi.fn()}
        onConfirm={onConfirm}
        title="Hapus Permanen"
        mode="typed"
        confirmToken="user@example.com"
        requireReasonWithTyped
        minReasonLength={5}
        confirmLabel="Hapus Permanen"
      />,
    )

    expect(screen.queryByRole('button', { name: /salin email/i })).not.toBeInTheDocument()

    const submit = screen.getByRole('button', { name: 'Hapus Permanen' })
    const tokenInput = screen.getByPlaceholderText('user@example.com')
    const reasonTextarea = screen.getByPlaceholderText('Jelaskan alasan tindakan ini...')

    expect(submit).toBeDisabled()

    fireEvent.change(tokenInput, { target: { value: 'salah@example.com' } })
    fireEvent.change(reasonTextarea, { target: { value: 'Permintaan resmi pengguna' } })
    expect(submit).toBeDisabled()

    fireEvent.change(tokenInput, { target: { value: 'user@example.com' } })
    expect(submit).not.toBeDisabled()

    fireEvent.click(submit)
    expect(onConfirm).toHaveBeenCalledWith('Permintaan resmi pengguna')
  })
})

describe('AdminHomePage — RBAC gating tanpa false-positive error banner 403 (F16)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('tidak memanggil endpoint billing dan tidak menampilkan banner error gagal memuat untuk staf tanpa billing.view', async () => {
    mockAdminSession(['user.view', 'system.view'])

    const revenueSpy = vi.spyOn(adminReportApi, 'revenue').mockRejectedValue(new Error('403 Forbidden'))
    const customersSpy = vi.spyOn(adminReportApi, 'customers').mockRejectedValue(new Error('403 Forbidden'))

    vi.spyOn(adminUserApi, 'list').mockResolvedValue({
      data: [],
      meta: EMPTY_META,
    })
    vi.spyOn(adminSystemApi, 'overview').mockResolvedValue({
      mode: { mode: 'normal', label: 'Normal', reason: '', changed_at: '2026-12-06T00:00:00Z' },
      settings: [],
      engines: [{ strategy: 'ila2', connected: true, stale: false }],
      runner: { connected: true, stale: false },
      broker_health: { total: 2, connected: 2, error_count: 0, frozen: 0 },
      announcements: 0,
      server_time: '2026-12-06T00:00:00Z',
      server_time_pair: { wib: '07:00 WIB', ny: '19:00 NY' },
    })
    vi.spyOn(inviteRequestApi, 'list').mockResolvedValue({
      items: [],
      pending_count: 2,
    })
    vi.spyOn(bugApi, 'adminList').mockResolvedValue({
      data: [],
      meta: { ...EMPTY_META, per_page: 1, total: 1, total_items: 1 },
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin']}>
          <AdminAuthProvider>
            <AdminHomePage />
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Antrean Triage Harian')).toBeInTheDocument()
    expect(revenueSpy).not.toHaveBeenCalled()
    expect(customersSpy).not.toHaveBeenCalled()
    expect(screen.queryByText(/Sebagian data ringkasan gagal dimuat/i)).not.toBeInTheDocument()
  })
})
