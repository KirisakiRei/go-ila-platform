import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import { AdminTabbedHub } from '@/features/admin/components/AdminTabbedHub'
import AdminInvoicesPage from '@/pages/admin/AdminInvoicesPage'
import AdminPlansPage from '@/pages/admin/AdminPlansPage'
import AdminCouponsPage from '@/pages/admin/AdminCouponsPage'
import {
  adminAuthApi,
  adminCouponApi,
  adminInvoiceApi,
  adminPlanApi,
} from '@/lib/admin-api'

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/admin/tagihan']}>
        <AdminAuthProvider>{ui}</AdminAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mockSuperadmin() {
  vi.spyOn(adminAuthApi, 'me').mockResolvedValue({
    user: { id: 'adm-1', name: 'Owner', email: 'owner@rekavia.com', role: 'admin' },
    role: { code: 'superadmin', name: 'Superadmin', is_superadmin: true },
    permissions: [
      'billing.view',
      'billing.manual',
      'billing.refund',
      'billing.plan',
      'billing.voucher',
    ],
  })
}

describe('Admin Billing & Tab UX overhaul', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('AdminTabbedHub merender tablist dengan overflow-y-hidden scrollbar-none dan tanpa -mb-px', async () => {
    mockSuperadmin()
    renderWithProviders(
      <AdminTabbedHub
        title="Promo & Kredit"
        description="Kelola kupon dan kode kredit."
        tabs={[
          { id: 'kupon', label: 'Kupon & Voucher', render: () => <div>Isi Kupon</div> },
          { id: 'kredit', label: 'Kode Kredit', render: () => <div>Isi Kredit</div> },
        ]}
      />,
    )

    const tablist = await screen.findByRole('tablist')
    expect(tablist.className).toContain('overflow-y-hidden')
    expect(tablist.className).toContain('scrollbar-none')
    expect(tablist.innerHTML).not.toContain('-mb-px')
  })

  it('AdminInvoicesPage menampilkan pemilik tagihan dan membuka detail di Drawer tanpa tombol Refund mencolok di tabel', async () => {
    mockSuperadmin()
    vi.spyOn(adminInvoiceApi, 'list').mockResolvedValue({
      data: [
        {
          id: 'inv-1',
          number: 'ILA-2026-0001',
          user_id: 'u-1',
          user_name: 'Budi Santoso',
          user_email: 'budi@example.com',
          plan_code: 'plus',
          billing_action: 'upgrade',
          replaced_plan_code: 'basic',
          rail: 'fiat',
          payable_currency: 'IDR',
          amount_usd_cents: 900,
          proration_usd_cents: 200,
          discount_usd_cents: 100,
          credit_usd_cents: 0,
          total_usd_cents: 600,
          fx_rate: 16000,
          amount_idr: 144000,
          discount_idr: 16000,
          fee_idr: 4000,
          total_idr: 100000,
          status: 'paid',
          coupon_code: 'HEMAT10',
          gateway: 'midtrans',
          gateway_ref: 'MT-9988',
          payment_method: 'bca_va',
          va_number: '1234567890',
          payment_id: 'pay-1',
          period_start: { utc: '2026-12-01T00:00:00Z', wib: '01 Des 2026 07:00', ny: '30 Nov 2026 19:00' },
          period_end: { utc: '2027-01-01T00:00:00Z', wib: '01 Jan 2027 07:00', ny: '31 Dec 2026 19:00' },
          created_at: { utc: '2026-12-01T00:00:00Z', wib: '01 Des 2026 07:00', ny: '30 Nov 2026 19:00' },
          paid_at: { utc: '2026-12-01T00:05:00Z', wib: '01 Des 2026 07:05', ny: '30 Nov 2026 19:05' },
          expires_at: { utc: '2026-12-01T01:00:00Z', wib: '01 Des 2026 08:00', ny: '30 Nov 2026 20:00' },
        },
      ],
      meta: { page: 1, total: 1, total_items: 1, total_pages: 1, current_page: 1, per_page: 20 },
    })

    renderWithProviders(<AdminInvoicesPage />)

    expect(await screen.findByText('Budi Santoso')).toBeInTheDocument()
    expect(screen.getByText('budi@example.com')).toBeInTheDocument()
    // Tidak ada tombol Refund langsung di tabel
    expect(screen.queryByRole('button', { name: 'Refund' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Detail' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('MT-9988')).toBeInTheDocument()
    expect(screen.getByText('1234567890')).toBeInTheDocument()
    expect(screen.getByText('Potongan prorata')).toBeInTheDocument()
    // Refund terlipat secara default
    const refundToggle = screen.getByRole('button', { name: /Pencatatan refund manual/i })
    expect(refundToggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('AdminPlansPage menyembunyikan Pengaman harga minimum di disclosure lipat dengan nilai aktif', async () => {
    mockSuperadmin()
    vi.spyOn(adminPlanApi, 'list').mockResolvedValue([
      {
        code: 'plus',
        name: 'Plus 2 Akun',
        description: 'Paket Plus',
        price_usd_cents: 900,
        compare_at_usd_cents: 1500,
        min_price_usd_cents: 250,
        interval: 'monthly',
        features: { account_limit: '2', max_symbols: '5' },
        ila3_coming_soon: true,
        active: true,
        is_public: true,
      },
    ])

    renderWithProviders(<AdminPlansPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Ubah harga' }))

    const guardToggle = await screen.findByRole('button', { name: /Pengaman harga minimum/i })
    expect(guardToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Aktif $2.50')).toBeInTheDocument()
    expect(screen.queryByLabelText('Batas bawah baru USD')).not.toBeInTheDocument()

    fireEvent.click(guardToggle)
    expect(guardToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Batas bawah baru USD')).toBeInTheDocument()
  })

  it('AdminCouponsPage membatasi chip Syarat jadi 2 + popover +N dan membuka form di Drawer', async () => {
    mockSuperadmin()
    vi.spyOn(adminCouponApi, 'list').mockResolvedValue({
      data: [
        {
          id: 'c-1',
          code: 'PROMOPLUS',
          description: 'Promo peluncuran',
          discount_type: 'percent',
          discount_value: 100,
          min_amount_usd_cents: 0,
          applies_to_plans: 'plus',
          first_purchase_only: true,
          allow_free_checkout: true,
          require_verified_email: true,
          require_discord_link: true,
          require_discord_member: true,
          min_discord_age_days: 30,
          prevent_repeat_free_promo: true,
          show_on_pricing: true,
          starts_at: { utc: '2026-12-15T05:48:00Z', wib: '12:48 · 15 Des', ny: '00:48 · 15 Dec' },
          ends_at: { utc: '2026-12-16T05:48:00Z', wib: '12:48 · 16 Des', ny: '00:48 · 16 Dec' },
          max_redemptions: 100,
          max_per_user: 1,
          is_active: true,
          redeemed: 12,
          status: 'active',
        },
      ],
      meta: { page: 1, total: 1, total_items: 1, total_pages: 1, current_page: 1, per_page: 20 },
    })

    renderWithProviders(<AdminCouponsPage />)

    expect(await screen.findByText('PROMOPLUS')).toBeInTheDocument()
    // 5 syarat diringkas jadi 2 chip + "+3"
    const moreBtn = screen.getByRole('button', { name: 'Lihat semua 5 syarat voucher' })
    expect(moreBtn).toHaveTextContent('+3')

    fireEvent.click(moreBtn)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Semua syarat klaim · 5')
    expect(screen.getByRole('tooltip')).toHaveTextContent('Member Discord')
    fireEvent.keyDown(document, { key: 'Escape' })

    // Buka form buat voucher di Drawer
    fireEvent.click(screen.getByRole('button', { name: 'Buat Voucher Baru' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.querySelector('.ui-drawer-panel')).not.toBeNull()

    // Subtitle checkbox dipindah ke InfoTooltip, tidak lagi mengotori baris form
    expect(
      screen.queryByText('Berlaku hanya bagi pengguna yang belum pernah memiliki tagihan lunas.'),
    ).not.toBeInTheDocument()
    const infoBtn = screen.getByRole('button', { name: 'Informasi Hanya untuk pembelian pertama' })
    fireEvent.click(infoBtn)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Berlaku hanya bagi pengguna yang belum pernah memiliki tagihan lunas.',
    )

    // DateTimeRangePicker untuk Masa Berlaku Voucher & Masa Aktif Paket tersedia
    const validityTrigger = screen.getByLabelText('Masa Berlaku Voucher')
    fireEvent.click(validityTrigger)
    expect(await screen.findByRole('dialog', { name: 'Pilih rentang tanggal dan jam' })).toBeInTheDocument()
  })
})
