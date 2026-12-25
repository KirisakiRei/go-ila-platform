import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import AdminReportsPage from '@/pages/admin/AdminReportsPage'
import { adminAuthApi, adminReportApi } from '@/lib/admin-api'

const TIME_PAIR = { utc: '2026-12-25T00:00:00Z', wib: '2026-12-25 07:00 WIB', ny: '2026-12-24 19:00 EST' }

function renderReports(permissions: string[] = ['billing.view', 'billing.export']) {
  vi.spyOn(adminAuthApi, 'me').mockResolvedValue({
    user: { id: 'adm-1', name: 'Admin Uji', email: 'admin@ila.id', role: 'admin' },
    role: { code: 'finance', name: 'Finance', is_superadmin: false },
    permissions,
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/admin/reports']}>
        <AdminAuthProvider>
          <Routes>
            <Route path="/admin/reports" element={<AdminReportsPage />} />
            <Route path="/admin/pengguna" element={<div>Halaman Pengguna</div>} />
          </Routes>
        </AdminAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('AdminReportsPage — Laporan Bisnis', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menampilkan komposisi tier, sumber pre-register, kesehatan langganan, arus kas, tanpa memanggil operations dan tanpa tanda kurung', async () => {
    const opsSpy = vi.spyOn(adminReportApi, 'operations')
    vi.spyOn(adminReportApi, 'revenue').mockResolvedValue({
      from: TIME_PAIR,
      to: TIME_PAIR,
      gross_usd_cents: 4500,
      refund_usd_cents: 500,
      net_usd_cents: 4000,
      gross_idr: 480000,
      refund_idr: 80000,
      net_idr: 400000,
      paid_invoice_count: 3,
      free_promo_count: 2,
      daily: [
        { date: '2026-12-24', paid_usd_cents: 1500, refund_usd_cents: 0, net_usd_cents: 1500, count: 1 },
        { date: '2026-12-25', paid_usd_cents: 3000, refund_usd_cents: 500, net_usd_cents: 2500, count: 2 },
      ],
      by_plan: [
        { plan_code: 'plus', count: 2, paid_usd_cents: 3000, total_idr: 480000 },
        { plan_code: 'plus_3', count: 1, paid_usd_cents: 1500, total_idr: 0 },
      ],
      by_action: [
        { action: 'new', count: 2, paid_usd_cents: 3000 },
        { action: 'renew', count: 1, paid_usd_cents: 1500 },
        { action: 'free_promo', count: 2, paid_usd_cents: 0 },
      ],
      by_rail: [
        { rail: 'fiat', count: 2, paid_usd_cents: 3000, total_idr: 480000 },
        { rail: 'crypto', count: 1, paid_usd_cents: 1500, total_idr: 0 },
      ],
    })
    vi.spyOn(adminReportApi, 'customers').mockResolvedValue({
      from: TIME_PAIR,
      to: TIME_PAIR,
      total_users: 42,
      new_users: 12,
      paid_users: 3,
      canceled: 2,
      trial_started: 0,
      tier_breakdown: [
        { tier: 'free', total: 20, billing_active: 0, invite_or_manual: 0 },
        { tier: 'basic', total: 5, billing_active: 4, invite_or_manual: 1 },
        { tier: 'plus', total: 10, billing_active: 8, invite_or_manual: 2 },
        { tier: 'plus_3', total: 4, billing_active: 3, invite_or_manual: 1 },
        { tier: 'pioneer', total: 3, billing_active: 0, invite_or_manual: 3 },
      ],
      sources: {
        pre_register: 18,
        pre_register_claimed: 11,
        invite: 9,
        public: 15,
      },
      subscriptions: {
        active: 15,
        scheduled: 11,
        grace: 2,
        scheduled_downgrade: 1,
        not_renewed: 4,
        not_renewed_in_period: 2,
        churn_rate_percent: 19.0,
      },
    })
    vi.spyOn(adminReportApi, 'coupons').mockResolvedValue({
      from: TIME_PAIR,
      to: TIME_PAIR,
      items: [{ code: 'LAUNCH2027', uses: 11, free_uses: 11, discount_usd_cents: 16500 }],
    })

    const { container } = renderReports()

    await waitFor(() => {
      expect(screen.getByText('Distribusi Paket Pengguna')).toBeInTheDocument()
    })

    expect(opsSpy).not.toHaveBeenCalled()
    expect(screen.getByText('Pendapatan Bersih')).toBeInTheDocument()
    expect(screen.getByText('$40')).toBeInTheDocument()
    expect(screen.getByText('Pre-Register')).toBeInTheDocument()
    expect(screen.getByText('11 sudah klaim slot')).toBeInTheDocument()
    expect(screen.getAllByText('Plus 2 Akun').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Plus 3 Akun').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Masa Tenggang')).toBeInTheDocument()
    expect(screen.getByText('Fiat IDR')).toBeInTheDocument()
    expect(screen.getByText('Kripto USD')).toBeInTheDocument()
    expect(screen.getByText('LAUNCH2027')).toBeInTheDocument()

    // Pastikan copy halaman bersih tanpa tanda kurung.
    expect(container.textContent).not.toMatch(/[()]/)

    // Klik dropdown Unduh CSV membuka 3 opsi ekspor.
    fireEvent.click(screen.getByRole('button', { name: /Unduh CSV/i }))
    expect(screen.getByRole('menuitem', { name: 'Arus Kas Harian' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Ringkasan Pengguna' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Pemakaian Kupon' })).toBeInTheDocument()
  })

  it('menyembunyikan tombol Unduh CSV saat staf tidak punya izin billing.export', async () => {
    vi.spyOn(adminReportApi, 'revenue').mockResolvedValue({
      from: TIME_PAIR,
      to: TIME_PAIR,
      gross_usd_cents: 0,
      refund_usd_cents: 0,
      net_usd_cents: 0,
      daily: [],
      by_plan: [],
      by_action: [],
      by_rail: [],
    })
    vi.spyOn(adminReportApi, 'customers').mockResolvedValue({
      from: TIME_PAIR,
      to: TIME_PAIR,
      total_users: 0,
      new_users: 0,
      paid_users: 0,
      canceled: 0,
      trial_started: 0,
      tier_breakdown: [],
      sources: { pre_register: 0, pre_register_claimed: 0, invite: 0, public: 0 },
      subscriptions: {
        active: 0,
        scheduled: 0,
        grace: 0,
        scheduled_downgrade: 0,
        not_renewed: 0,
        not_renewed_in_period: 0,
        churn_rate_percent: 0,
      },
    })
    vi.spyOn(adminReportApi, 'coupons').mockResolvedValue({
      from: TIME_PAIR,
      to: TIME_PAIR,
      items: [],
    })

    renderReports(['billing.view'])

    await waitFor(() => {
      expect(screen.getByText('Belum ada transaksi lunas')).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: /Unduh CSV/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tampilkan 90 Hari' })).toBeInTheDocument()
  })
})
