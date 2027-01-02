import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AccountForm } from '@/features/accounts/components/AccountForm'
import { accountApi, legalApi } from '@/lib/api'

function renderForm(onPlatformChange?: (name: string | null) => void) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AccountForm tier="plus" onPlatformChange={onPlatformChange} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mockConfig() {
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
  vi.spyOn(accountApi, 'cryptoConfig').mockResolvedValue({
    egress_ip: '13.237.200.218',
    default_leverage: 5,
    min_leverage: 1,
    max_leverage: 50,
    margin_modes: ['isolated', 'cross'],
    exchanges: [
      { broker_type: 'binance_futures', label: 'Binance Futures', enabled: true },
      { broker_type: 'bybit_futures', label: 'Bybit Futures', enabled: true },
      { broker_type: 'okx_futures', label: 'OKX Futures', enabled: true },
    ],
  })
}

describe('AccountForm — Logo Picker & Onboarding Broker', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    sessionStorage.clear()
  })

  it('menampilkan grid logo bersih tanpa embel-embel, mengubah judul saat dipilih, dan menampilkan Passphrase khusus OKX', async () => {
    mockConfig()
    const onPlatformChange = vi.fn()
    const user = userEvent.setup()
    renderForm(onPlatformChange)

    // Step 1: 2 grup kategori tanpa badge "Pasar Reguler" atau "Cloud 24/7".
    expect(screen.getByText(/Forex, Gold & Indices/i)).toBeInTheDocument()
    expect(screen.getByText(/Crypto Perpetual Futures/i)).toBeInTheDocument()
    expect(screen.queryByText(/Pasar Reguler/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Cloud/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/OAuth/i)).not.toBeInTheDocument()

    // Semua kartu broker dapat dipilih lewat accessible name-nya.
    expect(screen.getByRole('button', { name: 'cTrader' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Match-Trader' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Binance Futures' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Bybit Futures' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'OKX Futures' })).toBeEnabled()

    // 1. Klik Binance Futures -> callback judul modal + IP server tampil + tanpa notice penolakan otomatis.
    await user.click(screen.getByRole('button', { name: 'Binance Futures' }))
    expect(onPlatformChange).toHaveBeenLastCalledWith('Binance Futures')
    await waitFor(() => {
      expect(screen.getByText('13.237.200.218')).toBeInTheDocument()
    })
    expect(screen.queryByText(/Sistem otomatis menolak API Key/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/API Passphrase/i)).not.toBeInTheDocument()

    // 2. Kembali ke picker -> judul modal reset null -> pilih Bybit Futures.
    await user.click(screen.getByRole('button', { name: /Pilih platform lain/i }))
    expect(onPlatformChange).toHaveBeenLastCalledWith(null)

    await user.click(screen.getByRole('button', { name: 'Bybit Futures' }))
    expect(onPlatformChange).toHaveBeenLastCalledWith('Bybit Futures')
    expect(screen.getByRole('button', { name: /Hubungkan Bybit Futures/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/API Passphrase/i)).not.toBeInTheDocument()

    // 3. Kembali -> pilih OKX Futures -> field API Passphrase wajib tampil.
    await user.click(screen.getByRole('button', { name: /Pilih platform lain/i }))
    await user.click(screen.getByRole('button', { name: 'OKX Futures' }))
    expect(onPlatformChange).toHaveBeenLastCalledWith('OKX Futures')
    expect(screen.getByLabelText(/API Passphrase/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Hubungkan OKX Futures/i })).toBeInTheDocument()
  })

  it('memvalidasi input cTrader BYO Open API dan meneruskan client_id saat otorisasi', async () => {
    mockConfig()
    const authUrlSpy = vi.spyOn(accountApi, 'ctraderAuthUrl').mockResolvedValue({
      auth_url: 'https://id.ctrader.com/my/settings/openapi/grantingaccess/?client_id=byo_123',
      redirect_uri: 'https://app.ilatrading.com/akun',
    })
    const user = userEvent.setup()
    renderForm()

    await user.click(screen.getByRole('button', { name: 'cTrader' }))
    await user.click(screen.getByRole('checkbox', { name: /Open API milik sendiri/i }))

    expect(await screen.findByText('https://app.ilatrading.com/akun')).toBeInTheDocument()

    // Centang disclaimer risiko, tapi belum isi Client ID & Secret -> harus ditolak.
    await user.click(screen.getByRole('checkbox', { name: /Disclaimer Risiko Trading/i }))
    await user.click(screen.getByRole('button', { name: /Lanjutkan ke cTrader/i }))
    expect(
      screen.getByText(/Isi Client ID dan Client Secret Open API Anda sebelum melanjutkan/i),
    ).toBeInTheDocument()

    // Isi keduanya -> harus memanggil ctraderAuthUrl dengan clientId & menyimpan ke sessionStorage.
    await user.type(screen.getByLabelText('Client ID'), 'byo_123')
    await user.type(screen.getByLabelText('Client Secret'), 'sec_456')
    authUrlSpy.mockClear()
    await user.click(screen.getByRole('button', { name: /Lanjutkan ke cTrader/i }))

    await waitFor(() => {
      expect(authUrlSpy).toHaveBeenCalledWith('byo_123')
    })
    const saved = JSON.parse(sessionStorage.getItem('ctrader_pending_settings') || '{}')
    expect(saved.client_id).toBe('byo_123')
    expect(saved.client_secret).toBe('sec_456')
  })

  it('mengarahkan MT5 dari web ke ILA Desktop Windows terlebih dahulu dengan langkah manual terlipat', async () => {
    mockConfig()
    vi.spyOn(accountApi, 'vpsQuota').mockResolvedValue({
      allowed_slots: 0,
      used_slots: 0,
    })
    vi.spyOn(accountApi, 'createMT5').mockResolvedValue({
      account_id: 'acc-mt5-1',
      connector_token: 'tok-mt5-secret',
      magic_number: 777123,
    })
    vi.spyOn(accountApi, 'connectorHealth').mockResolvedValue({
      status: 'offline',
      latency_ms: 0,
      balance: 0,
      currency: 'USD',
      broker_server: '',
      broker_login_bound: '',
    } as Awaited<ReturnType<typeof accountApi.connectorHealth>>)

    const user = userEvent.setup()
    renderForm()

    await user.click(screen.getByRole('button', { name: 'MetaTrader 5' }))
    expect(screen.getByText(/PC atau VPS Windows yang tetap menyala/i)).toBeInTheDocument()

    await user.type(screen.getByLabelText('Nama Akun'), 'FTMO 100K')
    await user.click(screen.getByRole('checkbox', { name: /Disclaimer Risiko Trading/i }))
    await user.click(screen.getByRole('button', { name: /Buat Koneksi MT5/i }))

    expect(
      await screen.findByText(/Disarankan: Hubungkan 1 Klik lewat ILA Desktop Windows/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Unduh ILA Desktop Windows/i })).toHaveAttribute(
      'href',
      '/api/v1/connectors/downloads/desktop-win',
    )
    // Langkah manual tertutup default di web, tetapi dapat dibuka 1 klik.
    expect(screen.queryByText('tok-mt5-secret')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Atau atur manual di MT5/i }))
    expect(screen.getByText('tok-mt5-secret')).toBeInTheDocument()
  })
})
