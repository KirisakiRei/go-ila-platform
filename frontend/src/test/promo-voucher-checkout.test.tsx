import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AdminCouponsPage from '@/pages/admin/AdminCouponsPage'
import CheckoutPage from '@/pages/CheckoutPage'
import BillingHistoryPage from '@/pages/BillingHistoryPage'
import InvoiceDetailPage from '@/pages/InvoiceDetailPage'
import { DiscordLinkCard } from '@/pages/components/DiscordLinkCard'
import { resolveInvoiceMethodLabel } from '@/pages/components/invoice-jpg'
import { adminCouponApi, publicPlanApi } from '@/lib/admin-api'
import { discordLinkApi } from '@/lib/api'
import * as httpMod from '@/lib/http'
import type { PriceQuote, PublicPlan } from '@/types/admin'

vi.mock('@/features/admin/hooks/use-permissions', () => ({
  usePermissions: () => ({
    can: () => true,
    canAny: () => true,
    permissions: ['billing.voucher'],
    role: 'superadmin',
    loading: false,
  }),
}))

function wrap(ui: ReactNode, initialEntry = '/') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

const SAMPLE_PLANS: PublicPlan[] = [
  {
    code: 'plus_3',
    name: 'Plus (3 Akun)',
    description: 'Eksekusi otomatis sampai 3 akun broker.',
    price_usd_cents: 4500,
    interval: 'monthly',
    features: { max_accounts: '3' },
    ila3_coming_soon: false,
    active: true,
    is_public: true,
  },
]

describe('Plan 37 Frontend Flows', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('AdminCouponsPage mengirim payload lengkap dari form 4 bagian', async () => {
    const user = userEvent.setup()
    vi.spyOn(adminCouponApi, 'list').mockResolvedValue({
      data: [],
      meta: { total: 0, total_items: 0, total_pages: 1, page: 1, per_page: 20 },
    })
    const createSpy = vi.spyOn(adminCouponApi, 'create').mockResolvedValue({
      id: 'c-1',
      code: 'JANUARIPLUS',
      description: 'Promo Januari',
      discount_type: 'percent',
      discount_value: 100,
      min_amount_usd_cents: 0,
      applies_to_plans: 'plus,plus_3',
      first_purchase_only: true,
      allow_free_checkout: true,
      require_verified_email: true,
      require_discord_link: true,
      require_discord_member: true,
      min_discord_age_days: 30,
      prevent_repeat_free_promo: true,
      show_on_pricing: true,
      promo_badge: 'Gratis Bulan Pertama',
      starts_at: { wib: '01 Jan 2026', ny: '01 Jan 2026', utc: '2026-01-01T00:00:00Z' },
      ends_at: { wib: '31 Jan 2026', ny: '31 Jan 2026', utc: '2026-01-31T23:59:00Z' },
      max_redemptions: 100,
      max_per_user: 1,
      is_active: true,
      redeemed: 0,
      status: 'active',
    })

    wrap(<AdminCouponsPage />)

    await user.click(await screen.findByRole('button', { name: 'Buat Voucher Baru' }))
    expect(await screen.findByText('Identitas & Jadwal')).toBeInTheDocument()
    expect(screen.getByText('Potongan & Target Paket')).toBeInTheDocument()
    expect(screen.getByText('Kuota & Pembatasan')).toBeInTheDocument()
    expect(screen.getByText('Syarat Verifikasi & Tampilan Harga')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Kode Voucher'), 'januariplus')

    // Pilih rentang Masa Berlaku Voucher lewat DateTimeRangePicker (tgl 1 s.d. tgl 15)
    await user.click(screen.getByLabelText('Masa Berlaku Voucher'))
    const dayButtons = screen.getAllByRole('button', { name: /^\d+ [A-Za-z]+ \d{4}$/ })
    await user.click(dayButtons[0]!)
    await user.click(dayButtons[14]!)
    await user.click(screen.getByRole('button', { name: 'Selesai' }))

    // Pilih rentang Masa Aktif Paket (activation_starts_at tgl 1 & activation_ends_at akhir bulan)
    await user.click(screen.getByLabelText('Masa Aktif Paket · Opsional'))
    const actDayButtons = screen.getAllByRole('button', { name: /^\d+ [A-Za-z]+ \d{4}$/ })
    await user.click(actDayButtons[0]!)
    await user.click(actDayButtons[actDayButtons.length - 1]!)
    await user.click(screen.getByRole('button', { name: 'Selesai' }))

    await user.click(screen.getByRole('checkbox', { name: /Izinkan checkout gratis/i }))
    await user.click(screen.getByRole('checkbox', { name: 'Plus 2 Akun' }))
    await user.click(screen.getByRole('checkbox', { name: 'Plus 3 Akun' }))
    await user.click(screen.getByRole('checkbox', { name: /Hanya untuk pembelian pertama/i }))
    await user.click(screen.getByRole('checkbox', { name: /Wajib tautkan akun Discord/i }))
    await user.click(screen.getByRole('checkbox', { name: /Wajib anggota server Discord/i }))
    await user.click(screen.getByRole('checkbox', { name: /Tampilkan di halaman Paket/i }))

    await user.click(screen.getByRole('button', { name: 'Simpan Voucher' }))

    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1))
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'JANUARIPLUS',
        discount_type: 'percent',
        discount_value: 100,
        applies_to_plans: 'plus,plus_3',
        allow_free_checkout: true,
        first_purchase_only: true,
        require_verified_email: true,
        require_discord_link: true,
        require_discord_member: true,
        min_discord_age_days: 30,
        prevent_repeat_free_promo: true,
        show_on_pricing: true,
        max_redemptions: 100,
        activation_starts_at: expect.any(String),
        activation_ends_at: expect.any(String),
      }),
    )
  })

  it('CheckoutPage menampilkan checklist Discord tidak layak dan menonaktifkan tombol checkout', async () => {
    vi.spyOn(publicPlanApi, 'listMine').mockResolvedValue(SAMPLE_PLANS)
    const quoteIneligible: PriceQuote = {
      plan_code: 'plus_3',
      plan_name: 'Plus (3 Akun)',
      billing_action: 'new',
      subtotal_usd_cents: 4500,
      discount_usd_cents: 0,
      credit_used_usd_cents: 0,
      total_usd_cents: 4500,
      can_checkout: true,
      coupon_code: 'JANUARIPLUS',
      allow_free_checkout: true,
      coupon_eligibility: {
        eligible: false,
        blocking_reason: 'Tautkan akun Discord Anda terlebih dahulu.',
        checks: [
          { key: 'email_verified', label: 'Email terverifikasi', passed: true },
          {
            key: 'discord_linked',
            label: 'Akun Discord tertaut',
            passed: false,
            detail: 'Belum ada akun Discord yang ditautkan.',
          },
        ],
        discord_linked: false,
        discord_age_days: 0,
        discord_member: false,
      },
    }

    vi.spyOn(httpMod, 'request').mockImplementation(async (path: string) => {
      if (path.startsWith('/billing/quote')) return quoteIneligible
      if (path.startsWith('/billing/payment-methods')) return []
      return null
    })

    wrap(
      <Routes>
        <Route path="/langganan/bayar" element={<CheckoutPage />} />
      </Routes>,
      '/langganan/bayar?paket=plus_3&voucher=JANUARIPLUS',
    )

    expect((await screen.findAllByText('Syarat Promo Voucher')).length).toBeGreaterThan(0)
    expect((await screen.findAllByRole('button', { name: /Tautkan Akun Discord/i })).length).toBeGreaterThan(0)
    const submitBtn = screen.getByRole('button', { name: 'Konfirmasi & Buat Tagihan' })
    expect(submitBtn).toBeDisabled()
  })

  it('CheckoutPage menyembunyikan metode pembayaran dan menampilkan tombol Aktifkan Paket Gratis saat total $0', async () => {
    vi.spyOn(publicPlanApi, 'listMine').mockResolvedValue(SAMPLE_PLANS)
    const quoteFree: PriceQuote = {
      plan_code: 'plus_3',
      plan_name: 'Plus (3 Akun)',
      billing_action: 'new',
      subtotal_usd_cents: 4500,
      discount_usd_cents: 4500,
      credit_used_usd_cents: 0,
      total_usd_cents: 0,
      can_checkout: true,
      coupon_code: 'JANUARIPLUS',
      allow_free_checkout: true,
      coupon_eligibility: {
        eligible: true,
        checks: [
          { key: 'email_verified', label: 'Email terverifikasi', passed: true },
          { key: 'discord_linked', label: 'Akun Discord tertaut (@ryan)', passed: true },
          { key: 'discord_age', label: 'Usia akun Discord minimal 30 hari', passed: true },
          { key: 'discord_member', label: 'Anggota server Discord komunitas', passed: true },
        ],
        discord_linked: true,
        discord_username: 'ryan',
        discord_age_days: 240,
        discord_member: true,
      },
    }

    vi.spyOn(httpMod, 'request').mockImplementation(async (path: string) => {
      if (path.startsWith('/billing/quote')) return quoteFree
      if (path.startsWith('/billing/payment-methods')) return []
      return null
    })

    wrap(
      <Routes>
        <Route path="/langganan/bayar" element={<CheckoutPage />} />
      </Routes>,
      '/langganan/bayar?paket=plus_3&voucher=JANUARIPLUS',
    )

    expect((await screen.findAllByText('Aktivasi Gratis')).length).toBeGreaterThan(0)
    expect(screen.queryByText('Pilih Metode Pembayaran')).not.toBeInTheDocument()
    const freeButtons = screen.getAllByRole('button', { name: 'Aktifkan Paket Gratis' })
    expect(freeButtons[0]).toBeEnabled()
  })

  it('CheckoutPage menampilkan badge merah saat kupon tidak valid tanpa pernah memicu badge hijau palsu', async () => {
    const user = userEvent.setup()
    vi.spyOn(publicPlanApi, 'listMine').mockResolvedValue(SAMPLE_PLANS)
    vi.spyOn(httpMod, 'request').mockImplementation(async (path: string) => {
      if (path.startsWith('/billing/quote') && path.includes('coupon_code=ASALAN99')) {
        throw new Error('Kode kupon tidak valid atau telah habis.')
      }
      if (path.startsWith('/billing/quote')) {
        return {
          plan_code: 'plus_3',
          plan_name: 'Plus (3 Akun)',
          billing_action: 'new',
          subtotal_usd_cents: 4500,
          discount_usd_cents: 0,
          credit_used_usd_cents: 0,
          total_usd_cents: 4500,
          can_checkout: true,
        } satisfies PriceQuote
      }
      if (path.startsWith('/billing/payment-methods')) return []
      return null
    })

    wrap(
      <Routes>
        <Route path="/langganan/bayar" element={<CheckoutPage />} />
      </Routes>,
      '/langganan/bayar?paket=plus_3',
    )

    const inputs = await screen.findAllByPlaceholderText('Masukkan kode promo')
    await user.type(inputs[0]!, 'asalan99')
    const applyBtns = screen.getAllByRole('button', { name: 'Terapkan' })
    await user.click(applyBtns[0]!)

    const alerts = await screen.findAllByRole('alert')
    expect(alerts.some((el) => /Kode kupon tidak valid atau telah habis/i.test(el.textContent ?? ''))).toBe(true)
    expect(screen.queryByText(/Voucher ASALAN99 diterapkan/i)).not.toBeInTheDocument()
  })

  it('Receipt $0 menampilkan Paket Berhasil Diaktifkan, metode Voucher Promo, dan tombol Unduh Receipt PDF', async () => {
    vi.spyOn(publicPlanApi, 'listMine').mockResolvedValue(SAMPLE_PLANS)
    vi.spyOn(httpMod, 'request').mockImplementation(async (path: string) => {
      if (path === '/billing/invoices/ILA-2026-0777') {
        return {
          number: 'ILA-2026-0777',
          plan_code: 'plus_3',
          billing_action: 'new',
          amount_usd_cents: 4500,
          discount_usd_cents: 4500,
          total_usd_cents: 0,
          total_idr: 0,
          fee_idr: 0,
          status: 'paid',
          coupon_code: 'JANUARIPLUS',
          paid_at: { utc: '2026-12-15T10:00:00Z', wib: '15 Des 2026 17:00' },
        }
      }
      return []
    })

    wrap(
      <Routes>
        <Route path="/langganan/bayar" element={<CheckoutPage />} />
      </Routes>,
      '/langganan/bayar?invoice=ILA-2026-0777',
    )

    expect((await screen.findAllByText('Paket Berhasil Diaktifkan')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Voucher Promo').length).toBeGreaterThan(0)
    expect(screen.getAllByText('$0 · Gratis').length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: /Receipt PDF/i }).length).toBeGreaterThan(0)
    expect(resolveInvoiceMethodLabel({ total_usd_cents: 0, coupon_code: 'JANUARIPLUS' })).toBe('Voucher Promo')
    expect(resolveInvoiceMethodLabel({ total_usd_cents: 0, credit_usd_cents: 500 })).toBe('Saldo Kredit')
  })

  it('BillingHistoryPage dan InvoiceDetailPage merender daftar tagihan dan detail invoice bergaya Stripe', async () => {
    vi.spyOn(httpMod, 'request').mockImplementation(async (path: string) => {
      if (path === '/billing/invoices') {
        return [
          {
            id: 'inv-1',
            number: 'ILA-2026-0888',
            plan_code: 'plus_3',
            billing_action: 'new',
            amount_usd_cents: 4500,
            discount_usd_cents: 4500,
            total_usd_cents: 0,
            total_idr: 0,
            fee_idr: 0,
            status: 'paid',
            coupon_code: 'JANUARIPLUS',
            created_at: { utc: '2026-12-15T09:00:00Z', wib: '15 Des 2026 16:00' },
            paid_at: { utc: '2026-12-15T09:01:00Z', wib: '15 Des 2026 16:01' },
          },
        ]
      }
      if (path === '/billing/invoices/ILA-2026-0888') {
        return {
          id: 'inv-1',
          number: 'ILA-2026-0888',
          plan_code: 'plus_3',
          billing_action: 'new',
          amount_usd_cents: 4500,
          discount_usd_cents: 4500,
          total_usd_cents: 0,
          total_idr: 0,
          fee_idr: 0,
          status: 'paid',
          coupon_code: 'JANUARIPLUS',
          created_at: { utc: '2026-12-15T09:00:00Z', wib: '15 Des 2026 16:00' },
          paid_at: { utc: '2026-12-15T09:01:00Z', wib: '15 Des 2026 16:01' },
        }
      }
      return null
    })

    const { unmount } = wrap(
      <Routes>
        <Route path="/langganan/riwayat" element={<BillingHistoryPage />} />
      </Routes>,
      '/langganan/riwayat',
    )

    expect((await screen.findAllByText('ILA-2026-0888')).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Paket Plus/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Plus \(3 Akun\)/i)).not.toBeInTheDocument()
    unmount()

    wrap(
      <Routes>
        <Route path="/langganan/invoice/:number" element={<InvoiceDetailPage />} />
      </Routes>,
      '/langganan/invoice/ILA-2026-0888',
    )

    expect(await screen.findByText('#ILA-2026-0888')).toBeInTheDocument()
    expect(screen.getByText('ILA PLATFORM')).toBeInTheDocument()
    expect(screen.getByText('Paket ILA Plus')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Unduh Invoice PDF/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Unduh Receipt PDF/i })).toBeInTheDocument()
  })

  it('DiscordLinkCard menampilkan status tertaut dan mendukung cek ulang keanggotaan', async () => {
    const user = userEvent.setup()
    vi.spyOn(discordLinkApi, 'status').mockResolvedValue({
      configured: true,
      linked: true,
      discord_user_id: '123456789012345678',
      discord_username: 'ryan_trader',
      account_age_days: 410,
      is_guild_member: true,
      server_invite_url: 'https://discord.gg/imaginary',
    })
    const checkSpy = vi.spyOn(discordLinkApi, 'checkMembership').mockResolvedValue({
      configured: true,
      linked: true,
      discord_user_id: '123456789012345678',
      discord_username: 'ryan_trader',
      account_age_days: 410,
      is_guild_member: true,
      server_invite_url: 'https://discord.gg/imaginary',
    })

    wrap(<DiscordLinkCard />)

    expect(await screen.findByText('@ryan_trader')).toBeInTheDocument()
    expect(screen.getByText('410 hari')).toBeInTheDocument()
    expect(screen.getByText('Anggota aktif')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Cek Keanggotaan/i }))
    await waitFor(() => expect(checkSpy).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/terverifikasi/i)).toBeInTheDocument()
  })
})
