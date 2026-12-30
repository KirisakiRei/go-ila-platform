import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveSessionClock } from '@/features/dashboard/components/LiveSessionClock'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { Dropdown } from '@/components/ui'
import type { Position } from '@/types/api'

const mockPositions = vi.hoisted(() => vi.fn())
const mockListDismissed = vi.hoisted(() => vi.fn())
const mockDismiss = vi.hoisted(() => vi.fn())

vi.mock('@/lib/queries', () => ({
  usePositions: mockPositions,
}))

vi.mock('@/lib/auth-api', () => ({
  notificationApi: {
    listDismissed: mockListDismissed,
    dismiss: mockDismiss,
  },
}))

const nowIso = new Date().toISOString()

const samplePositions: Position[] = [
  {
    id: 'pos-tp-1',
    symbol: 'XAUUSD',
    strategy_version: 'ila-2.0',
    htf: 'M15',
    ltf: 'M1',
    direction: 'SELL',
    ticket_number: '101',
    lot_size: 0.06,
    open_price: 3679.12,
    stop_loss: 3671.92,
    take_profit: 3657.88,
    exit_price: 3657.88,
    profit_loss: 127.44,
    currency: 'USD',
    outcome_r: 2.95,
    risk_percent: 1,
    status: 'CLOSED_TP',
    is_dry_run: false,
    opened_at: nowIso,
    opened_at_pair: { utc: nowIso, wib: nowIso, ny: nowIso },
    closed_at: nowIso,
    closed_at_pair: { utc: nowIso, wib: nowIso, ny: nowIso },
    pnl_known: true,
  },
  {
    id: 'pos-manual-ignored',
    symbol: 'EURUSD',
    strategy_version: 'ila-2.0',
    direction: 'BUY',
    ticket_number: '102',
    lot_size: 0.1,
    open_price: 1.05,
    stop_loss: 1.04,
    take_profit: 1.07,
    exit_price: 1.055,
    profit_loss: 50,
    currency: 'USD',
    outcome_r: 0.5,
    risk_percent: 1,
    status: 'CLOSED_MANUAL',
    is_dry_run: false,
    opened_at: nowIso,
    opened_at_pair: { utc: nowIso, wib: nowIso, ny: nowIso },
    closed_at: nowIso,
    closed_at_pair: { utc: nowIso, wib: nowIso, ny: nowIso },
    pnl_known: true,
  },
]

describe('LiveSessionClock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('auto-switches between WIB and NY every 75s and supports manual click toggle', () => {
    render(<LiveSessionClock />)
    const btn = screen.getByRole('button')
    expect(btn).toHaveAttribute('aria-label', expect.stringContaining('Jam WIB'))

    // Manual click switches immediately to NY.
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-label', expect.stringContaining('Jam NY'))

    // After 75s switches back to WIB automatically.
    act(() => {
      vi.advanceTimersByTime(75_000)
    })
    expect(btn).toHaveAttribute('aria-label', expect.stringContaining('Jam WIB'))
  })
})

describe('NotificationBell', () => {
  beforeEach(() => {
    mockPositions.mockReturnValue({ data: samplePositions })
    mockListDismissed.mockResolvedValue({ dismissed_keys: [] })
    mockDismiss.mockImplementation(async (keys: string[]) => ({ dismissed_keys: keys }))
  })

  it('shows TP/SL/OPEN notifications, hides CLOSED_MANUAL, and syncs dismiss + deep-link on click', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route path="/dashboard" element={<NotificationBell />} />
            <Route path="/posisi" element={<div data-testid="posisi-page">Posisi</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const trigger = await screen.findByRole('button', { name: /Notifikasi \(1 belum dibaca\)/ })
    fireEvent.click(trigger)

    expect(await screen.findByText('XAUUSD')).toBeInTheDocument()
    expect(screen.getByText('(Micro)')).toBeInTheDocument()
    expect(screen.getByText('Take Profit tercapai')).toBeInTheDocument()
    expect(screen.queryByText('EURUSD')).not.toBeInTheDocument()

    // Clicking the notification dismisses it to backend and navigates to /posisi?position=pos-tp-1.
    fireEvent.click(screen.getByText('Take Profit tercapai'))

    await waitFor(() => {
      expect(mockDismiss).toHaveBeenCalledWith(['pos-tp-1:CLOSED_TP'])
      expect(screen.getByTestId('posisi-page')).toBeInTheDocument()
    })
  })

  it('opens mobile sheet presentation in a portal modal, locks body scroll, and closes cleanly', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <NotificationBell presentation="sheet" />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const trigger = await screen.findByRole('button', { name: /Notifikasi \(1 belum dibaca\)/ })
    fireEvent.click(trigger)

    const dialog = await screen.findByRole('dialog', { name: /Daftar notifikasi posisi/i })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(document.body.style.overflow).toBe('hidden')
    expect(screen.getByText('Take Profit tercapai')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Tutup notifikasi$/i }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Daftar notifikasi posisi/i })).not.toBeInTheDocument()
      expect(document.body.style.overflow).toBe('')
    })
  })

  it('navigates directly to /notifikasi when presentation="page"', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route path="/dashboard" element={<NotificationBell presentation="page" />} />
            <Route path="/notifikasi" element={<div data-testid="notifikasi-page">Halaman Notifikasi</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const trigger = await screen.findByRole('button', { name: /Notifikasi \(1 belum dibaca\)/ })
    fireEvent.click(trigger)

    await waitFor(() => {
      expect(screen.getByTestId('notifikasi-page')).toBeInTheDocument()
    })
  })
})

describe('Dropdown', () => {
  it('opens listbox in portal, supports keyboard navigation, and emits selected value', async () => {
    const onChange = vi.fn()
    render(
      <Dropdown
        ariaLabel="Pilih akun"
        value="a"
        onChange={onChange}
        options={[
          { value: 'a', label: 'Exness MT5 Pro', badge: 'Auto', statusDot: 'online' },
          { value: 'b', label: 'Binance Futures', badge: 'Manual', statusDot: 'offline' },
        ]}
      />,
    )

    const trigger = screen.getByRole('combobox', { name: 'Pilih akun' })
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(await screen.findByRole('listbox', { name: 'Pilih akun' })).toBeInTheDocument()

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    fireEvent.keyDown(trigger, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledWith('b')
  })
})
