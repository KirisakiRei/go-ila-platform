import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { PairCatalogResponse, Subscription } from '@/types/api'

const createMutateAsync = vi.hoisted(() => vi.fn())
const deleteMutateAsync = vi.hoisted(() => vi.fn())

const catalogData: PairCatalogResponse = {
  symbols: ['BTCUSDT', 'NAS100', 'NZDUSD', 'USTEC'],
  categories: [
    {
      key: 'forex',
      label: 'Forex',
      groups: [
        {
          key: 'usd',
          label: 'USD Quote',
          pairs: [
            {
              symbol: 'NZDUSD',
              name: 'New Zealand Dollar vs US Dollar',
              aliases: 'NZD/USD',
              feed_source: 'FOREXCOM',
            },
            {
              symbol: 'NZDUSD',
              name: 'New Zealand Dollar vs US Dollar',
              aliases: 'NZD/USD',
              feed_source: 'OANDA',
            },
            {
              symbol: 'NZDUSD',
              name: 'New Zealand Dollar vs US Dollar',
              aliases: 'NZD/USD',
              feed_source: 'ICMARKETS',
            },
          ],
        },
      ],
    },
    {
      key: 'indices',
      label: 'Indices',
      groups: [
        {
          key: 'us',
          label: 'US',
          pairs: [
            {
              symbol: 'USTEC',
              name: 'US Tech 100',
              aliases: 'NASDAQ,NDX',
              feed_source: 'ICMARKETS',
            },
            {
              symbol: 'NAS100',
              name: 'Nasdaq 100',
              aliases: 'NASDAQ,NDX',
              feed_source: 'PEPPERSTONE',
            },
          ],
        },
      ],
    },
    {
      key: 'crypto',
      label: 'Crypto',
      groups: [
        {
          key: 'major',
          label: 'Major',
          pairs: [
            {
              symbol: 'BTCUSDT',
              name: 'Bitcoin Perpetual (USDT)',
              aliases: 'BTC/USDT,BITCOIN',
              feed_source: 'BINANCE_FUTURES',
            },
          ],
        },
      ],
    },
  ],
}

const activeSubs: Subscription[] = [
  { id: 'sub-1', symbol: 'NZDUSD', feed_source: 'FOREXCOM', broker_account_id: null, is_active: true },
]

vi.mock('@/lib/queries', () => ({
  usePairCatalog: () => ({ data: catalogData, isLoading: false }),
  useSubscriptions: () => ({ data: activeSubs, isLoading: false }),
  useCreateSubscription: () => ({ mutateAsync: createMutateAsync, isPending: false }),
  useDeleteSubscription: () => ({ mutateAsync: deleteMutateAsync, isPending: false }),
  useStrategies: () => ({ data: [], isLoading: false }),
}))

import { WatchlistManagerModal } from '@/features/signals/components/WatchlistManagerModal'

describe('WatchlistManagerModal multi-server search', () => {
  beforeEach(() => {
    createMutateAsync.mockReset().mockResolvedValue({})
    deleteMutateAsync.mockReset().mockResolvedValue(undefined)
  })

  it('groups multi-server symbol with dropdown and submits selected feed_source', () => {
    render(<WatchlistManagerModal open onClose={() => {}} />)

    // Active watchlist item displays remove button with symbol & server name
    expect(
      screen.getByRole('button', { name: 'Hapus NZDUSD FOREX.COM dari watchlist' }),
    ).toBeTruthy()
    // Mobile segmented tabs present with Katalog active by default
    expect(screen.getByRole('tab', { name: /Katalog/i })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: /Watchlist/i })).toHaveAttribute('aria-selected', 'false')
    // NZDUSD grouped with +2 server indicator
    expect(screen.getByText('+2 server')).toBeTruthy()

    // Expand NZDUSD server dropdown
    fireEvent.click(screen.getByRole('button', { name: /Buka daftar server untuk NZDUSD/i }))

    // Add OANDA variant
    const addOanda = screen.getByRole('button', { name: 'Tambah NZDUSD OANDA' })
    fireEvent.click(addOanda)

    expect(createMutateAsync).toHaveBeenCalledWith({
      symbol: 'NZDUSD',
      feed_source: 'OANDA',
    })
  })

  it('auto-expands single symbol search and matches shared alias & server names', () => {
    render(<WatchlistManagerModal open onClose={() => {}} />)

    const input = screen.getByPlaceholderText(/Cari simbol, alias, atau server/i)

    // Searching "nzdusd" matches 1 multi-server group and auto-expands servers
    fireEvent.change(input, { target: { value: 'nzdusd' } })
    expect(screen.getByRole('button', { name: 'Tambah NZDUSD IC MARKETS' })).toBeTruthy()
    expect(document.body.querySelector('img[src="/brokers/forexcom.svg"]')).not.toBeNull()
    expect(document.body.querySelector('img[src="/brokers/oanda.svg"]')).not.toBeNull()
    expect(document.body.querySelector('img[src="/brokers/icmarkets.svg"]')).not.toBeNull()

    // Searching "nasdaq" surfaces both USTEC and NAS100 with their server labels
    fireEvent.change(input, { target: { value: 'nasdaq' } })
    expect(screen.getByText('USTEC')).toBeTruthy()
    expect(screen.getByText('NAS100')).toBeTruthy()
    expect(screen.getByText('PEPPERSTONE')).toBeTruthy()

    // Searching "binance futures" finds BTCUSDT perpetual
    fireEvent.change(input, { target: { value: 'binance futures' } })
    expect(screen.getByText('BTCUSDT')).toBeTruthy()
    expect(screen.getByText('BINANCE FUTURES')).toBeTruthy()

    // Clear search button resets query
    fireEvent.click(screen.getByRole('button', { name: 'Hapus pencarian' }))
    expect((input as HTMLInputElement).value).toBe('')

    // Switching to mobile Watchlist tab updates selected state
    fireEvent.click(screen.getByRole('tab', { name: /Watchlist/i }))
    expect(screen.getByRole('tab', { name: /Watchlist/i })).toHaveAttribute('aria-selected', 'true')
  })
})
