import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AccountForm } from '@/features/accounts/components/AccountForm'
import { accountApi, legalApi } from '@/lib/api'

function renderForm() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <AccountForm tier="plus" />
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

describe('AccountForm — 2-Step Grid Card Picker & Crypto Futures (Binance, Bybit, OKX)', () => {
  it('menampilkan Grid Card 2 kategori, mengaktifkan Binance/Bybit/OKX, dan menampilkan Passphrase khusus OKX', async () => {
    mockConfig()
    const user = userEvent.setup()
    renderForm()

    // Step 1: 2 grup kategori tampil, ketiga bursa crypto aktif.
    expect(screen.getByText(/Forex, Gold & Indices/i)).toBeInTheDocument()
    expect(screen.getByText(/Crypto Perpetual Futures/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Binance Futures/i })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Bybit Futures/i })).toBeEnabled()
    expect(screen.getByRole('button', { name: /OKX Futures/i })).toBeEnabled()

    // 1. Klik Binance Futures -> IP server tampil, tanpa field Passphrase.
    await user.click(screen.getByRole('button', { name: /Binance Futures/i }))
    await waitFor(() => {
      expect(screen.getByText('13.237.200.218')).toBeInTheDocument()
    })
    expect(screen.getByLabelText(/API Key/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/API Secret/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/API Passphrase/i)).not.toBeInTheDocument()

    // 2. Kembali ke Step 1 -> pilih Bybit Futures.
    await user.click(screen.getByRole('button', { name: /Pilih platform lain/i }))
    await user.click(screen.getByRole('button', { name: /Bybit Futures/i }))
    expect(screen.getByRole('button', { name: /Hubungkan Bybit Futures/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/API Passphrase/i)).not.toBeInTheDocument()

    // 3. Kembali ke Step 1 -> pilih OKX Futures -> field API Passphrase wajib tampil.
    await user.click(screen.getByRole('button', { name: /Pilih platform lain/i }))
    await user.click(screen.getByRole('button', { name: /OKX Futures/i }))
    expect(screen.getByLabelText(/API Passphrase/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Hubungkan OKX Futures/i })).toBeInTheDocument()
  })
})
