import { useRef, useState } from 'react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import PublicShowcasePage from '@/pages/public/PublicShowcasePage'
import { useDialogAccessibility } from '@/features/showcase/useDialogAccessibility'
import type {
  PublicShowcaseOverview,
  PublicShowcasePositionItem,
  PublicShowcaseTradeChart,
} from '@/types/showcase'

const mockOverview: PublicShowcaseOverview = {
  slug: 'demo-1k',
  title: 'Simulasi Live Demo MT5 $1,000',
  subtitle: 'Eksekusi otomatis penuh oleh mesin ILA di akun demo MT5 terverifikasi.',
  broker_display_name: 'Exness',
  account_tier_label: 'Demo · MT5',
  currency: 'USD',
  started_at: '2026-04-15T00:00:00Z',
  is_live_connected: true,
  last_synced_at: '2026-04-20T12:00:00Z',
  stats: {
    initial_balance: 1000,
    balance: 1125.5,
    equity: 1132.0,
    floating_pnl: 6.5,
    net_pnl: 125.5,
    net_pnl_pct: 12.55,
    total_r: 6.28,
    total_trades: 3,
    win_count: 2,
    loss_count: 1,
    breakeven_count: 0,
    win_rate: 66.7,
    profit_factor: 4.14,
    max_drawdown_pct: 1.92,
    open_count: 1,
  },
  equity_curve: [
    { time: '2026-04-15T00:00:00Z', balance: 1000, pnl: 0, r: 0 },
    { time: '2026-04-17T08:00:00Z', balance: 1125.5, pnl: 125.5, r: 6.28, symbol: 'XAUUSD' },
  ],
  open_positions: [
    {
      id: 'pos-open-1',
      symbol: 'XAUUSD',
      strategy_version: 'ila_2_0',
      htf: 'H4',
      ltf: 'M15',
      direction: 'BUY',
      ticket_number: '880011',
      lot_size: 0.05,
      initial_lot_size: 0.05,
      open_price: 3250.25,
      signal_entry_price: 3250.0,
      stop_loss: 3240.0,
      initial_stop_loss: 3240.0,
      take_profit: 3280.0,
      exit_price: 0,
      profit_loss: 0,
      currency: 'USD',
      outcome_r: 0,
      risk_percent: 1,
      status: 'OPEN',
      opened_at: '2026-04-20T10:00:00Z',
    },
  ],
  symbols: ['XAUUSD', 'EURUSD'],
  investor_access: {
    server: 'Exness-MT5Trial8',
    login: '24567890',
    investor_password: 'InvestorOnly#2026',
  },
  generated_at: '2026-04-20T12:00:00Z',
}

const mockClosedTrade: PublicShowcasePositionItem = {
  id: 'pos-closed-1',
  symbol: 'EURUSD',
  strategy_version: 'ila_2_0',
  htf: 'H4',
  ltf: 'M15',
  direction: 'SELL',
  ticket_number: '879900',
  lot_size: 0.1,
  initial_lot_size: 0.1,
  open_price: 1.105,
  signal_entry_price: 1.105,
  stop_loss: 1.108,
  initial_stop_loss: 1.108,
  take_profit: 1.096,
  exit_price: 1.096,
  profit_loss: 90.0,
  currency: 'USD',
  outcome_r: 3.0,
  risk_percent: 1,
  status: 'CLOSED_TP',
  opened_at: '2026-04-18T08:00:00Z',
  closed_at: '2026-04-18T14:00:00Z',
}

const mockTradeChart: PublicShowcaseTradeChart = {
  position: mockOpenPosition(),
  feed_source: 'FOREXCOM',
  htf: 'H4',
  ltf: 'M15',
  htf_candles: [{ time: 1745143200, open: 3245, high: 3260, low: 3240, close: 3255 }],
  ltf_candles: [{ time: 1745143200, open: 3249, high: 3256, low: 3248, close: 3254 }],
  is_live_candles: true,
  signal_summary: 'HTF sweep terkonfirmasi diikuti CISD pada M15.',
}

function mockOpenPosition(): PublicShowcasePositionItem {
  const first = mockOverview.open_positions[0]
  if (!first) throw new Error('missing mock open position')
  return first
}

vi.mock('@/lib/showcase-api', () => ({
  publicShowcaseApi: {
    overview: vi.fn(async () => mockOverview),
    trades: vi.fn(async () => ({
      data: [mockClosedTrade],
      meta: { current_page: 1, per_page: 20, total_items: 1, total_pages: 1 },
    })),
    tradeChart: vi.fn(async () => mockTradeChart),
  },
}))

vi.mock('@/features/charts/PriceChart', () => ({
  PriceChart: ({ timeframe, fullscreenTitle }: { timeframe?: string; fullscreenTitle?: string }) => (
    <div data-testid="mock-price-chart">
      {fullscreenTitle} ({timeframe})
    </div>
  ),
}))

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/live/demo-1k']}>
        <Routes>
          <Route path="/live/:slug" element={<PublicShowcasePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PublicShowcasePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('menampilkan performa akun, meta noindex, modal Investor MT5, dan drawer chart posisi', async () => {
    renderPage()

    expect(await screen.findByText('Simulasi Live Demo MT5 $1,000')).toBeInTheDocument()
    expect(screen.getByText('+$125.50')).toBeInTheDocument()
    expect(screen.getByText('+12.55%')).toBeInTheDocument()
    expect(screen.getByText('LIVE · Terhubung ke MT5')).toBeInTheDocument()

    const robotsMeta = document.querySelector('meta[name="robots"]')
    expect(robotsMeta?.getAttribute('content')).toBe('noindex, nofollow')

    // Buka modal "Lihat Langsung di MT5" dan uji Escape mengembalikan fokus
    const mt5Button = screen.getByRole('button', { name: /Lihat Langsung di MT5/i })
    mt5Button.focus()
    fireEvent.click(mt5Button)
    expect(await screen.findByText('Pantau Langsung di MetaTrader 5')).toBeInTheDocument()
    expect(screen.getAllByText('Exness-MT5Trial8').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('24567890')).toBeInTheDocument()
    expect(screen.getByText('InvestorOnly#2026')).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByText('Pantau Langsung di MetaTrader 5')).not.toBeInTheDocument()
    })
    expect(mt5Button).toHaveFocus()

    // Tekan Enter pada baris riwayat tertutup -> buka drawer detail dengan PriceChart
    const historyRow = await screen.findByRole('button', {
      name: /Lihat detail chart EURUSD SELL/i,
    })
    fireEvent.keyDown(historyRow, { key: 'Enter' })
    expect(await screen.findByTestId('mock-price-chart')).toBeInTheDocument()
    expect(await screen.findByText(/HTF sweep terkonfirmasi/i)).toBeInTheDocument()

    // Escape menutup drawer
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('mock-price-chart')).not.toBeInTheDocument()
    })
  })

  it('useDialogAccessibility tidak mencuri fokus input saat form re-render dengan inline onClose', async () => {
    function FormDialogHarness() {
      const [open, setOpen] = useState(true)
      const [val, setVal] = useState('')
      const panelRef = useRef<HTMLDivElement | null>(null)
      useDialogAccessibility(open, panelRef, () => setOpen(false))
      if (!open) return null
      return (
        <div ref={panelRef} tabIndex={-1} role="dialog">
          <button type="button" onClick={() => setOpen(false)}>
            Tutup
          </button>
          <input
            aria-label="Nama Broker"
            value={val}
            onChange={(e) => setVal(e.target.value)}
          />
        </div>
      )
    }

    render(<FormDialogHarness />)
    await new Promise((r) => window.requestAnimationFrame(() => r(undefined)))
    const input = screen.getByLabelText('Nama Broker')
    input.focus()
    expect(input).toHaveFocus()

    fireEvent.change(input, { target: { value: 'MetaQuotes' } })
    await new Promise((r) => window.requestAnimationFrame(() => r(undefined)))
    expect(input).toHaveFocus()
  })
})
