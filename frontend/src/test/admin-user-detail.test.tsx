import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import AdminUserDetailPage from '@/pages/admin/AdminUserDetailPage'
import { adminAuthApi, adminInvoiceApi, adminUserApi } from '@/lib/admin-api'
import { adminSystemApi } from '@/lib/system-api'

const NOW_PAIR = {
  utc: '2026-12-14T07:00:00Z',
  wib: '2026-12-14 14:00',
  ny: '2026-12-14 02:00',
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

function mockFixtures() {
  vi.spyOn(adminAuthApi, 'me').mockResolvedValue({
    user: { id: 'adm-1', name: 'Admin', email: 'admin@rekavia.com', role: 'admin' },
    role: { code: 'superadmin', name: 'Superadmin', is_superadmin: true },
    permissions: [
      'user.view',
      'user.edit',
      'user.tier',
      'user.suspend',
      'user.ban',
      'user.delete',
      'user.legal',
      'account.view',
      'account.balance',
      'account.edit',
      'account.freeze',
      'account.delete',
      'billing.view',
      'billing.voucher',
      'trade.view',
      'trade.export',
      'signal.trace',
      'audit.view',
    ],
  })

  vi.spyOn(adminUserApi, 'detail').mockResolvedValue({
    id: 'u-1',
    name: 'Budi Santoso',
    username: 'budisantoso',
    phone: '+628123456789',
    email: 'budi@example.com',
    tier: 'plus_5',
    status: 'active',
    role: 'user',
    telegram_linked: true,
    account_count: 1,
    created_at: NOW_PAIR,
    last_login_at: NOW_PAIR,
    trial_used: true,
    idle_warning: false,
    notify_enabled: true,
    two_factor_enabled: true,
    recovery_codes_left: 6,
    active_session_count: 2,
    invite_code_used: 'INV-EARLY',
    subscription: {
      plan_code: 'plus_5',
      status: 'active',
      period_start: NOW_PAIR,
      period_end: NOW_PAIR,
      cancel_at_period_end: false,
    },
    daily_summary: {
      day: '2026-12-14',
      win_count: 1,
      loss_count: 0,
      total_trades: 1,
    },
  })

  vi.spyOn(adminUserApi, 'accounts').mockResolvedValue([
    {
      id: 'acc-1',
      label: 'Exness Utama',
      broker_type: 'mt5',
      external_account_id: '20012345',
      mode: 'auto',
      risk_mode: 'percent',
      risk_percent: 0.5,
      lot_size: 0.05,
      max_daily_trades: 3,
      max_win_stop: 2,
      target_rr: 3.0,
      sl_rules: [{ trigger_r: 1.5, move_sl_to_r: 0 }],
      partial_rules: [{ trigger_r: 2.0, percent: 50 }],
      execution_via: 'connector',
      connector_type: 'mt5_ea',
      connector_online: true,
      connector_version: '1.24',
      broker_server: 'Exness-MT5Real',
      latency_ms: 38,
      is_active: true,
      is_frozen: false,
      is_dry_run: false,
    },
  ])

  vi.spyOn(adminUserApi, 'watchlist').mockResolvedValue({
    subscriptions: [{ symbol: 'XAUUSD', feed_source: 'FOREXCOM', is_active: true }],
    strategies: [{ broker_account_id: 'acc-1', symbol: 'XAUUSD', strategy: 'ila-2.0', is_enabled: true }],
    timeframes: [
      {
        broker_account_id: 'acc-1',
        symbol: 'XAUUSD',
        strategy: 'ila-2.0',
        htf: 'H4',
        ltf: 'M15',
        is_watch: true,
        is_auto: true,
        bias_filter: 'both',
        htf_type_filter: 'both',
      },
      {
        broker_account_id: 'acc-1',
        symbol: 'XAUUSD',
        strategy: 'ila-2.0',
        htf: 'D1',
        ltf: 'H1',
        is_watch: true,
        is_auto: false,
        bias_filter: 'bullish',
        htf_type_filter: 'erl',
      },
    ],
  })

  vi.spyOn(adminUserApi, 'notes').mockResolvedValue([])
  vi.spyOn(adminUserApi, 'legal').mockResolvedValue([])
  vi.spyOn(adminUserApi, 'credit').mockResolvedValue({
    user_id: 'u-1',
    balance_usd_cents: 1250,
    history: [],
  })
  vi.spyOn(adminInvoiceApi, 'list').mockResolvedValue({
    data: [],
    meta: { page: 1, per_page: 10, total: 0, total_pages: 1 },
  })
  vi.spyOn(adminSystemApi, 'supportNotes').mockResolvedValue([])
}

describe('AdminUserDetailPage — workspace 6 tab & modal konfigurasi', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menampilkan profil lengkap, drawer setting broker, matriks pantau/auto, dan menahan baca sensitif trading sampai dibuka', async () => {
    mockFixtures()
    const positionsSpy = vi.spyOn(adminUserApi, 'positions').mockResolvedValue([])
    const balancesSpy = vi.spyOn(adminUserApi, 'balances').mockResolvedValue([
      {
        account_id: 'acc-1',
        balance: 5000,
        equity: 5120,
        free_margin: 4800,
        currency: 'USD',
        observed_at: NOW_PAIR,
      },
    ])

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/pengguna/u-1']}>
          <AdminAuthProvider>
            <Routes>
              <Route path="/admin/pengguna/:id" element={<AdminUserDetailPage />} />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Budi Santoso')).toBeInTheDocument()
    expect(screen.getByText('2FA aktif')).toBeInTheDocument()
    expect(await screen.findByText('$12.50')).toBeInTheDocument()
    expect(positionsSpy).not.toHaveBeenCalled()
    expect(balancesSpy).not.toHaveBeenCalled()

    // Buka tab Broker & setting, buka Drawer detail setting, lalu muat saldo audited.
    fireEvent.click(screen.getByRole('tab', { name: /Broker & setting/i }))
    expect(await screen.findByText('Exness Utama')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Detail setting/i }))
    expect(await screen.findByText('+1.5R -> SL BE')).toBeInTheDocument()
    expect(screen.getByText('+2R -> Tutup 50%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /tutup/i }))

    fireEvent.click(screen.getByRole('button', { name: /Muat saldo/i }))
    await waitFor(() => expect(balancesSpy).toHaveBeenCalledWith('u-1'))
    expect(await screen.findByText('$5,000.00')).toBeInTheDocument()

    // Buka tab Pantau & auto.
    fireEvent.click(screen.getByRole('tab', { name: /Pantau & auto/i }))
    expect(await screen.findByText('XAUUSD')).toBeInTheDocument()
    expect(screen.getByText('H4/M15')).toBeInTheDocument()
    expect(screen.getByText('AUTO')).toBeInTheDocument()
    expect(screen.getByText('PANTAU')).toBeInTheDocument()

    // Buka tab Riwayat trading: belum memanggil positions sebelum tombol dibuka.
    fireEvent.click(screen.getByRole('tab', { name: /Riwayat trading/i }))
    expect(positionsSpy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Buka data trading/i }))
    await waitFor(() => expect(positionsSpy).toHaveBeenCalledWith('u-1'))
  })

  it('mengirim paket plus_5 beserta masa berlaku 30 hari dari modal Ubah paket', async () => {
    mockFixtures()
    const changeTierSpy = vi.spyOn(adminUserApi, 'changeTier').mockResolvedValue(undefined)

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/pengguna/u-1']}>
          <AdminAuthProvider>
            <Routes>
              <Route path="/admin/pengguna/:id" element={<AdminUserDetailPage />} />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Budi Santoso')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Ubah paket/i }))

    const select = await screen.findByLabelText('Paket baru')
    fireEvent.click(select)
    fireEvent.click(screen.getByRole('option', { name: /Plus.*10 Akun/i }))
    fireEvent.click(screen.getByRole('button', { name: '90 hari' }))
    fireEvent.change(screen.getByLabelText('Alasan perubahan'), {
      target: { value: 'Upgrade tahunan promo 90 hari' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Simpan paket' }))
    await waitFor(() => {
      expect(changeTierSpy).toHaveBeenCalledWith('u-1', {
        tier: 'plus_10',
        days: 90,
        reason: 'Upgrade tahunan promo 90 hari',
      })
    })
  })
})
