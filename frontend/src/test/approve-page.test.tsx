import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import ApprovePage from '@/pages/ApprovePage'
import { accountApi, approvalApi } from '@/lib/api'

describe('ApprovePage (Web Push / Telegram deep-link)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('bertransisi dari loading ke rincian sinyal tanpa melanggar aturan hook React', async () => {
    vi.spyOn(accountApi, 'list').mockResolvedValue([])
    vi.spyOn(approvalApi, 'get').mockResolvedValue({
      signal_id: 'sig-1',
      symbol: 'XAUUSD',
      strategy_version: 'ila-2.0',
      direction: 'SELL',
      entry_price: 3524.62,
      stop_loss: 3530.58,
      take_profit: 3512.71,
      risk_reward: 2.0,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      can_confirm: true,
      broker_account_id: '',
      eligible_account_ids: [],
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/approve/token-abc']}>
          <ErrorBoundary>
            <Routes>
              <Route path="/approve/:token" element={<ApprovePage />} />
            </Routes>
          </ErrorBoundary>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Konfirmasi Entry')).toBeInTheDocument()
    })
    expect(screen.getByText('XAUUSD')).toBeInTheDocument()
    expect(screen.queryByText('Tampilan mengalami gangguan')).not.toBeInTheDocument()
  })
})
