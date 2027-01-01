import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AccountCard } from '@/features/accounts/components/AccountCard'
import { ConnectorHealthBadge } from '@/features/accounts/components/ConnectorHealthBadge'
import type { BrokerAccount } from '@/types/api'

vi.mock('@/features/auth/hooks/use-auth', () => ({
  useAuthContext: () => ({
    user: { id: 'u1', name: 'Ryan', email: 'ryn-admin@admin.invalid', tier: 'ultimate', role: 'admin' },
  }),
}))

function makeAccount(overrides: Partial<BrokerAccount> = {}): BrokerAccount {
  return {
    id: 'acc-1',
    broker_type: 'matchtrader',
    label: 'ryn-mt',
    external_account_id: '',
    mode: 'auto',
    risk_mode: 'percent',
    risk_percent: 0.5,
    lot_size: 0.01,
    is_active: true,
    is_frozen: false,
    is_dry_run: false,
    has_credential: true,
    last_verified_at: '2026-12-06T19:11:00Z',
    execution_via: 'cloud',
    is_prop_firm: false,
    connected: true,
    balance: 10322.05,
    equity: 10416.01,
    free_margin: 9800,
    last_synced_at: '2026-12-06T19:11:00Z',
    last_error: '',
    ...overrides,
  }
}

function renderCard(account: BrokerAccount) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AccountCard account={account} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('ConnectorHealthBadge — warna & label Cloud vs Fallback Cloud', () => {
  it('menampilkan badge Cloud berwarna biru untuk akun crypto tanpa teks 24/7', () => {
    render(<ConnectorHealthBadge account={makeAccount({ broker_type: 'binance_futures' })} />)
    const badge = screen.getByText('Cloud').parentElement
    expect(badge).toBeInTheDocument()
    expect(badge?.className).toContain('sky')
    expect(screen.queryByText(/24\/7/i)).not.toBeInTheDocument()
  })

  it('menampilkan badge Cloud berwarna biru untuk forex mode server normal', () => {
    render(
      <ConnectorHealthBadge
        account={makeAccount({
          broker_type: 'matchtrader',
          execution_via: 'cloud',
          connector_health: {
            status: 'unconfigured',
            execution_via: 'cloud',
            is_prop_firm: false,
            has_token: false,
            latency_ms: 0,
            balance: 0,
            equity: 0,
            open_positions_count: 0,
            has_fcm: false,
          },
        })}
      />,
    )
    const badge = screen.getByText('Cloud').parentElement
    expect(badge).toBeInTheDocument()
    expect(badge?.className).toContain('sky')
  })

  it('menampilkan badge Fallback Cloud berwarna kuning saat konektor lokal offline dan fallback aktif', () => {
    render(
      <ConnectorHealthBadge
        account={makeAccount({
          broker_type: 'matchtrader',
          execution_via: 'connector_fallback_cloud',
          connector_type: 'android',
          connector_health: {
            status: 'offline',
            execution_via: 'connector_fallback_cloud',
            is_prop_firm: false,
            has_token: true,
            client_type: 'android',
            latency_ms: 0,
            balance: 0,
            equity: 0,
            open_positions_count: 0,
            has_fcm: false,
          },
        })}
      />,
    )
    const badge = screen.getByText('Fallback Cloud').parentElement
    expect(badge).toBeInTheDocument()
    expect(badge?.className).toContain('amber')
  })
})

describe('AccountCard — logo broker & metadata tanpa pesan nomor belum terbaca palsu', () => {
  it('tidak menampilkan "nomor belum terbaca" untuk Match-Trader dan merender logo resminya', () => {
    const { container } = renderCard(makeAccount({ broker_type: 'matchtrader', external_account_id: '' }))
    expect(screen.queryByText(/nomor belum terbaca/i)).not.toBeInTheDocument()
    expect(screen.getByText(/Match-Trader · Sesi aktif/i)).toBeInTheDocument()
    expect(container.querySelector('img[src="/brokers/matchtrader.png"]')).not.toBeNull()
  })

  it('menampilkan logo Binance, spesifikasi leverage, dan badge Cloud biru untuk crypto', () => {
    const { container } = renderCard(
      makeAccount({
        broker_type: 'binance_futures',
        label: 'Binance Ryn',
        default_leverage: 5,
        margin_mode: 'isolated',
      }),
    )
    expect(screen.getByText(/Binance Futures · 5x Isolated · Sesi aktif/i)).toBeInTheDocument()
    expect(screen.getByText('Cloud')).toBeInTheDocument()
    expect(container.querySelector('img[src="/brokers/binance.svg"]')).not.toBeNull()
  })

  it('tetap menampilkan nomor login untuk MT5 saat sudah terbaca dan logo MetaTrader 5', () => {
    const { container } = renderCard(
      makeAccount({
        broker_type: 'mt5',
        label: 'tes',
        external_account_id: '680526',
        execution_via: 'connector',
      }),
    )
    expect(screen.getByText(/MetaTrader 5 · 680526 · Sesi aktif/i)).toBeInTheDocument()
    expect(container.querySelector('img[src="/brokers/mt5.png"]')).not.toBeNull()
  })

  it('menampilkan label MetaTrader 4 dan logo MT4 untuk akun mt4', () => {
    const { container } = renderCard(
      makeAccount({
        broker_type: 'mt4',
        label: 'Exness MT4',
        external_account_id: '400123',
        execution_via: 'connector',
      }),
    )
    expect(screen.getByText(/MetaTrader 4 · 400123 · Sesi aktif/i)).toBeInTheDocument()
    expect(container.querySelector('img[src="/brokers/mt4.png"]')).not.toBeNull()
  })
})
