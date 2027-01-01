import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { Mt5SetupWizard } from '@/features/accounts/components/Mt5SetupWizard'
import { accountApi, legalApi } from '@/lib/api'

function renderWizard(platform: 'mt5' | 'mt4' = 'mt5') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Mt5SetupWizard platform={platform} tier="plus" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mockBaseApis(allowedSlots: number, usedSlots = 0) {
  vi.spyOn(legalApi, 'me').mockResolvedValue({
    documents: [
      {
        slug: 'risk',
        title: 'Risk',
        current_version: 1,
        accepted_version: 1,
        accepted: true,
        require_reaccept: false,
      },
    ],
    pending: [],
    blocked: false,
  })
  vi.spyOn(accountApi, 'vpsQuota').mockResolvedValue({
    allowed_slots: allowedSlots,
    used_slots: usedSlots,
  })
  vi.spyOn(accountApi, 'vpsServers').mockResolvedValue([
    {
      id: 'srv-1',
      server_name: 'Exness-MT5Real12',
      broker_brand: 'Exness',
      is_prop_firm: false,
      is_active: true,
    },
  ])
  vi.spyOn(accountApi, 'createMT5').mockResolvedValue({
    account_id: 'acc-mt5-1',
    connector_token: 'tok-mt5-secret',
    magic_number: 202601,
  })
  vi.spyOn(accountApi, 'connectorHealth').mockResolvedValue({
    status: 'offline',
    execution_via: 'connector',
    is_prop_firm: false,
    has_token: true,
    balance: 0,
    equity: 0,
    currency: 'USD',
    latency_ms: 0,
    open_positions_count: 0,
    last_heartbeat_at: null,
    has_fcm: false,
    broker_server: '',
    broker_login_bound: '',
    managed_vps: null,
  })
}

describe('Mt5SetupWizard — Step 2 Hubungkan MT5', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menyembunyikan opsi VPS ILA sepenuhnya untuk pengguna publik (kuota 0)', async () => {
    mockBaseApis(0)
    const user = userEvent.setup()
    renderWizard()

    await user.type(screen.getByLabelText(/Nama Akun/i), 'Exness Demo')
    await user.click(screen.getByRole('checkbox', { name: /Disclaimer Risiko Trading/i }))
    await user.click(screen.getByRole('button', { name: /Buat Koneksi MT5/i }))

    await waitFor(() => {
      expect(screen.getByText(/Hubungkan 1 Klik lewat ILA Desktop Windows/i)).toBeInTheDocument()
    })
    expect(screen.queryByText(/VPS ILA/i)).not.toBeInTheDocument()
  })

  it('menampilkan pilihan VPS ILA (default terbuka) dan Desktop Windows untuk pengguna beta whitelist', async () => {
    mockBaseApis(2, 0)
    const user = userEvent.setup()
    renderWizard()

    await waitFor(() => {
      expect(screen.getByText(/otomatis 24 jam di VPS ILA/i)).toBeInTheDocument()
    })

    await user.type(screen.getByLabelText(/Nama Akun/i), 'Exness Live')
    await user.click(screen.getByRole('checkbox', { name: /Disclaimer Risiko Trading/i }))
    await user.click(screen.getByRole('button', { name: /Buat Koneksi MT5/i }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /VPS ILA \(24 Jam\)/i })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    })
    expect(screen.getByLabelText(/Server MT5 Broker/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Password Trading MT5/i)).toBeInTheDocument()

    // Berpindah ke metode Desktop / VPS Windows menampilkan panduan Desktop Windows.
    await user.click(screen.getByRole('button', { name: /Desktop \/ VPS Windows/i }))
    expect(
      screen.getByText(/Disarankan: Hubungkan 1 Klik lewat ILA Desktop Windows/i),
    ).toBeInTheDocument()
  })

  it('mengirim broker_type mt4 dan menyembunyikan VPS ILA saat platform="mt4"', async () => {
    mockBaseApis(2, 0)
    const user = userEvent.setup()
    renderWizard('mt4')

    await user.type(screen.getByLabelText(/Nama Akun/i), 'Exness MT4')
    await user.click(screen.getByRole('checkbox', { name: /Disclaimer Risiko Trading/i }))
    await user.click(screen.getByRole('button', { name: /Buat Koneksi MT4/i }))

    await waitFor(() => {
      expect(accountApi.createMT5).toHaveBeenCalledWith(
        expect.objectContaining({
          label: 'Exness MT4',
          broker_type: 'mt4',
        }),
      )
    })
    expect(screen.getByText(/Akun MT4 Anda sudah tersimpan/i)).toBeInTheDocument()
    expect(screen.queryByText(/VPS ILA/i)).not.toBeInTheDocument()
  })
})
