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

describe('AccountForm — 2-Step Grid Card Picker & Binance Futures', () => {
  it('menampilkan Grid Card 2 kategori lalu membuka detail Binance Futures dengan IP server', async () => {
    vi.spyOn(legalApi, 'me').mockResolvedValue({
      documents: [{ slug: 'risk', title: 'Risk', current_version: 1, accepted_version: 1, accepted: true, require_reaccept: false }],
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
        { broker_type: 'bybit_futures', label: 'Bybit Futures', enabled: false },
        { broker_type: 'okx_futures', label: 'OKX Futures', enabled: false },
      ],
    })

    const user = userEvent.setup()
    renderForm()

    // Step 1: 2 grup kategori tampil, Bybit/OKX nonaktif.
    expect(screen.getByText(/Forex, Gold & Indices/i)).toBeInTheDocument()
    expect(screen.getByText(/Crypto Perpetual Futures/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bybit Futures/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /OKX Futures/i })).toBeDisabled()

    // Klik kartu Binance Futures -> masuk Step 2.
    await user.click(screen.getByRole('button', { name: /Binance Futures/i }))

    await waitFor(() => {
      expect(screen.getByText('13.237.200.218')).toBeInTheDocument()
    })
    expect(screen.getByLabelText(/API Key/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/API Secret/i)).toBeInTheDocument()
    expect(screen.getByText(/Sistem otomatis menolak API Key/i)).toBeInTheDocument()

    // Klik "Pilih platform lain" kembali ke Step 1 dengan bersih.
    await user.click(screen.getByRole('button', { name: /Pilih platform lain/i }))
    expect(screen.getByRole('button', { name: /Match-Trader/i })).toBeInTheDocument()
  })
})
