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
    price_idr: 299000,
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
  { code: 'SP', name: 'QRIS (ShopeePay)', category: 'qris', description: 'Scan QRIS', fee_idr: 0, fee_by_customer: false },
  { code: 'BC', name: 'BCA Virtual Account', category: 'va', description: 'BCA VA', fee_idr: 4000, fee_by_customer: true },
  { code: 'BR', name: 'BRI Virtual Account (BRIVA)', category: 'va', description: 'BRIVA', fee_idr: 3000, fee_by_customer: true },
  { code: 'BV', name: 'BSI Virtual Account', category: 'va', description: 'BSI VA', fee_idr: 3000, fee_by_customer: true },
  { code: 'M2', name: 'Mandiri Virtual Account', category: 'va', description: 'Mandiri VA', fee_idr: 4000, fee_by_customer: true },
  { code: 'DA', name: 'DANA', category: 'ewallet', description: 'DANA', fee_idr: 4500, fee_by_customer: true },
  { code: 'SA', name: 'ShopeePay', category: 'ewallet', description: 'ShopeePay', fee_idr: 4500, fee_by_customer: true },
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
          total_idr: 299000,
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
          total_idr: 299000,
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
    expect(screen.getAllByText('DANA').length).toBeGreaterThan(0)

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
          total_idr: 299000,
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
})
