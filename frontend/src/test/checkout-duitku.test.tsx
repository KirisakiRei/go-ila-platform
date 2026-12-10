import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import QRCode from 'qrcode'
import CheckoutPage from '@/pages/CheckoutPage'
import * as http from '@/lib/http'
import { publicPlanApi } from '@/lib/admin-api'

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
}

const SAMPLE_PLANS = [
  {
    code: 'basic',
    name: 'ILA Basic',
    price_usd_cents: 300,
    fx_rate: 18400,
    estimated_idr: 55000,
    max_accounts: 1,
    max_pairs: 2,
    allowed_methods: ['manual'],
    auto_execution: false,
    signal_delay_minutes: 0,
    backtest_daily_limit: 5,
    assistant_daily_limit: 20,
    ila3_coming_soon: false,
  },
]

const SAMPLE_METHODS = [
  { code: 'SP', name: 'QRIS (ShopeePay)', category: 'qris', rail: 'fiat', currency: 'IDR', description: 'Scan QRIS', fee_idr: 0, fee_by_customer: false },
  { code: 'BC', name: 'BCA Virtual Account', category: 'va', rail: 'fiat', currency: 'IDR', description: 'BCA VA', fee_idr: 4000, fee_by_customer: true },
  { code: 'BR', name: 'BRI Virtual Account (BRIVA)', category: 'va', rail: 'fiat', currency: 'IDR', description: 'BRIVA', fee_idr: 3000, fee_by_customer: true },
  { code: 'BV', name: 'BSI Virtual Account', category: 'va', rail: 'fiat', currency: 'IDR', description: 'BSI VA', fee_idr: 3000, fee_by_customer: true },
  { code: 'M2', name: 'Mandiri Virtual Account', category: 'va', rail: 'fiat', currency: 'IDR', description: 'Mandiri VA', fee_idr: 4000, fee_by_customer: true },
  { code: 'USDT_BEP20', name: 'USDT (BEP20)', category: 'crypto', rail: 'crypto', currency: 'USD', description: 'Bayar dengan USDT BEP20 via OxaPay', fee_idr: 0, fee_by_customer: true },
]

describe('CheckoutPage Duitku White-Label', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menampilkan 7 metode Duitku dengan label gratis untuk QRIS SP dan biaya pembeli untuk VA/E-Wallet, lalu mengirim payment_method', async () => {
    vi.spyOn(publicPlanApi, 'list').mockResolvedValue(SAMPLE_PLANS as never)
    const requestSpy = vi.spyOn(http, 'request').mockImplementation(async (path, opts) => {
      if (path.startsWith('/billing/payment-methods')) {
        return SAMPLE_METHODS as never
      }
      if (path === '/billing/checkout' && opts?.method === 'POST') {
        return {
          invoice_number: 'ILA-2026-0042',
          rail: 'fiat',
          payable_currency: 'IDR',
          total_usd_cents: 300,
          fx_rate: 18400,
          total_idr: 55000,
          fee_idr: 4000,
          payment_method: 'BC',
          va_number: '881234567890',
          status: 'pending',
          expires_at: { utc: '2026-12-07T10:00:00Z', wib: '07 Des 2026 17:00' },
        } as never
      }
      if (path === '/billing/invoices/ILA-2026-0042') {
        return {
          number: 'ILA-2026-0042',
          plan_code: 'basic',
          rail: 'fiat',
          payable_currency: 'IDR',
          total_usd_cents: 300,
          fx_rate: 18400,
          total_idr: 55000,
          fee_idr: 4000,
          payment_method: 'BC',
          va_number: '881234567890',
          status: 'pending',
          expires_at: { utc: '2026-12-07T10:00:00Z', wib: '07 Des 2026 17:00' },
        } as never
      }
      return null as never
    })

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/langganan/bayar?paket=basic']}>
          <Routes>
            <Route path="/langganan/bayar" element={<CheckoutPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Pastikan metode utama dan label biaya muncul.
    expect((await screen.findAllByText('QRIS (ShopeePay)')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Gratis biaya layanan').length).toBeGreaterThan(0)
    expect(screen.getAllByText('BCA Virtual Account').length).toBeGreaterThan(0)
    expect(screen.getAllByText('BSI Virtual Account').length).toBeGreaterThan(0)
    expect(screen.queryByText('DANA')).toBeNull()

    // Pilih BCA Virtual Account (desktop button).
    const bcaButtons = screen.getAllByRole('button', { name: /BCA Virtual Account/i })
    fireEvent.click(bcaButtons[bcaButtons.length - 1]!)

    // Submit checkout.
    const submitBtn = screen.getByRole('button', { name: /Konfirmasi & Buat Tagihan/i })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(screen.getAllByText('881234567890').length).toBeGreaterThan(0)
    })

    // Pastikan payload checkout mengirim payment_method: 'BC'.
    const checkoutCall = requestSpy.mock.calls.find(([path]) => path === '/billing/checkout')
    expect(checkoutCall?.[1]?.body).toMatchObject({
      plan_code: 'basic',
      payment_method: 'BC',
    })
  })

  it('merender gambar QRIS dan tombol unduh saat membuka tagihan pending QRIS lewat ?invoice=', async () => {
    vi.spyOn(publicPlanApi, 'list').mockResolvedValue(SAMPLE_PLANS as never)
    vi.spyOn(QRCode, 'toDataURL').mockResolvedValue('data:image/png;base64,iVBORw0KGgo=' as never)
    vi.spyOn(http, 'request').mockImplementation(async (path) => {
      if (path.startsWith('/billing/payment-methods')) return SAMPLE_METHODS as never
      if (path === '/billing/invoices/ILA-2026-0099') {
        return {
          number: 'ILA-2026-0099',
          plan_code: 'basic',
          rail: 'fiat',
          payable_currency: 'IDR',
          total_usd_cents: 300,
          fx_rate: 18400,
          total_idr: 55000,
          fee_idr: 0,
          payment_method: 'SP',
          qr_string: '00020101021226680016ID.CO.SHOPEE.WWW',
          status: 'pending',
          expires_at: { utc: '2026-12-07T10:00:00Z', wib: '07 Des 2026 17:00' },
        } as never
      }
      return null as never
    })

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/langganan/bayar?invoice=ILA-2026-0099']}>
          <Routes>
            <Route path="/langganan/bayar" element={<CheckoutPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const qrImgs = await screen.findAllByAltText(/Kode QRIS untuk tagihan ILA-2026-0099/i)
    expect(qrImgs.length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: /Unduh QRIS/i }).length).toBeGreaterThan(0)
  })

  it('menampilkan opsi Crypto USDT BEP20 dan tombol OxaPay Hosted Invoice saat checkout crypto', async () => {
    vi.spyOn(publicPlanApi, 'list').mockResolvedValue(SAMPLE_PLANS as never)
    const requestSpy = vi.spyOn(http, 'request').mockImplementation(async (path, opts) => {
      if (path.startsWith('/billing/payment-methods')) return SAMPLE_METHODS as never
      if (path === '/billing/checkout' && opts?.method === 'POST') {
        return {
          invoice_number: 'ILA-2026-0105',
          rail: 'crypto',
          payable_currency: 'USD',
          total_usd_cents: 300,
          total_idr: 0,
          fee_idr: 0,
          payment_method: 'USDT_BEP20',
          payment_url: 'https://pay.oxapay.com/12345678',
          status: 'pending',
          expires_at: { utc: '2026-12-07T10:00:00Z', wib: '07 Des 2026 17:00' },
        } as never
      }
      if (path === '/billing/invoices/ILA-2026-0105') {
        return {
          number: 'ILA-2026-0105',
          plan_code: 'basic',
          rail: 'crypto',
          payable_currency: 'USD',
          total_usd_cents: 300,
          total_idr: 0,
          fee_idr: 0,
          payment_method: 'USDT_BEP20',
          payment_url: 'https://pay.oxapay.com/12345678',
          status: 'pending',
          expires_at: { utc: '2026-12-07T10:00:00Z', wib: '07 Des 2026 17:00' },
        } as never
      }
      return null as never
    })

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/langganan/bayar?paket=basic']}>
          <Routes>
            <Route path="/langganan/bayar" element={<CheckoutPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const cryptoButtons = await screen.findAllByRole('button', { name: /USDT \(BEP20\)/i })
    fireEvent.click(cryptoButtons[cryptoButtons.length - 1]!)

    fireEvent.click(screen.getByRole('button', { name: /Konfirmasi & Buat Tagihan/i }))

    await waitFor(() => {
      const links = screen.getAllByRole('link', { name: /Bayar dengan Crypto \(OxaPay\)/i })
      expect(links.length).toBeGreaterThan(0)
      expect(links[0]).toHaveAttribute('href', 'https://pay.oxapay.com/12345678')
    })

    const checkoutCall = requestSpy.mock.calls.find(([path]) => path === '/billing/checkout')
    expect(checkoutCall?.[1]?.body).toMatchObject({
      plan_code: 'basic',
      payment_method: 'USDT_BEP20',
    })
  })
})
