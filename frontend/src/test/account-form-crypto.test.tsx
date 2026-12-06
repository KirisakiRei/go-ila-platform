import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AccountForm } from '@/features/accounts/components/AccountForm'
import { accountApi, legalApi } from '@/lib/api'

function renderForm(onPlatformChange?: (name: string | null) => void) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <AccountForm tier="plus" onPlatformChange={onPlatformChange} />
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
})
