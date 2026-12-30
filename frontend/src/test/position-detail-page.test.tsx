import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import PositionDetailPage from '@/pages/PositionDetailPage'
import { accountApi, tradingApi } from '@/lib/api'

vi.mock('@/features/charts/PositionExecutionChart', () => ({
  PositionExecutionChart: ({ position }: { position: { symbol: string } }) => (
    <div data-testid="mock-position-chart">Chart Posisi {position.symbol}</div>
  ),
}))

vi.mock('@/features/charts/TradingRadarChart', () => ({
  TradingRadarChart: ({ symbol, snapshotSignal }: { symbol: string; snapshotSignal?: { signal_id: string } }) => (
    <div data-testid="mock-radar-chart">
      Chart Snapshot {symbol} ({snapshotSignal?.signal_id})
    </div>
  ),
}))

function renderDetail(path: string, mode: 'position' | 'skipped') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/posisi/order/:id" element={<PositionDetailPage mode={mode} />} />
          <Route path="/posisi/terlewat/:signalId" element={<PositionDetailPage mode={mode} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PositionDetailPage (editorial + accordion alur entry)', () => {
  it('merender card posisi, chart, dan accordion alur entry ILA 2.0 yang default ketutup', async () => {
    vi.spyOn(accountApi, 'list').mockResolvedValue([
      {
        id: 'acc-1',
        broker_type: 'mt5',
        label: 'Exness Live',
        external_account_id: '123456',
      } as never,
    ])
    vi.spyOn(tradingApi, 'journalPositionDetail').mockResolvedValue({
      position: {
        id: 'pos-1',
        source_signal_id: 'sig-2',
        broker_account_id: 'acc-1',
        symbol: 'XAUUSD',
        strategy_version: 'ila-2.0',
        htf: 'H4',
        ltf: 'M15',
        direction: 'SELL',
        ticket_number: '88001',
        lot_size: 0.1,
        open_price: 3604.54,
        stop_loss: 3609.9,
        take_profit: 3593.82,
        exit_price: 3593.82,
        profit_loss: 107.2,
        currency: 'USD',
        outcome_r: 2.0,
        risk_percent: 1,
        status: 'CLOSED_TP',
        pnl_known: true,
        opened_at: '2026-12-23T11:15:00Z',
        closed_at: '2026-12-23T14:30:00Z',
      } as never,
      signal: {
        signal_id: 'sig-2',
        symbol: 'XAUUSD',
        strategy_version: 'ila-2.0',
        engine_version: '2.2.0',
        htf: 'H4',
        ltf: 'M15',
        direction: 'SELL',
        entry_price: 3604.54,
        stop_loss: 3609.9,
        take_profit: 3593.82,
        risk_reward: 2,
        status: 'READY_TO_ENTRY',
        published_at: '2026-12-23T11:15:00Z',
        updated_at: '2026-12-23T11:15:00Z',
        expires_at: '2026-12-23T12:15:00Z',
        htf_sweep: {
          detected: true,
          sweep_in_progress: false,
          direction: 'SELL',
          stop_loss: 3612,
          target_dol: 3590,
          details: 'SIBI H4: C2 closure aktif pada SIBI di candle 2026-12-23 08:00 (acuan 3611.25)',
        },
        cisd: {
          detected: true,
          direction: 'SELL',
          cisd_level: 3605.1,
          extreme_sl: 3609.9,
          entry_price: 3604.54,
          details: '-CISD terkonfirmasi (CISD Model 1): close 3604.54 menembus level CISD (open) 3605.10',
        },
      } as never,
      setup_ila2: {
        signal_id: 'sig-2',
        symbol: 'XAUUSD',
        htf: 'H4',
        ltf: 'M15',
        cycle_name: 'Daily Cycle',
        direction: 'SELL',
        htf_key_level_type: 'IRL',
        htf_key_level_subtype: 'SIBI',
        htf_key_level_price: 3611.25,
        htf_c2_time: '2026-12-23T13:00:00Z',
        cisd_model: 'MODEL_1',
        cisd_direction: '-CISD',
        cisd_level: 3605.1,
        cisd_extreme_sl: 3609.9,
        ltf_erl_status: 'VALID_SWEPT',
        entry_price: 3604.54,
        stop_loss: 3609.9,
        take_profit: 3593.82,
        risk_reward: 2,
        entry_at: '2026-12-23T11:15:00Z',
      },
    })

    const user = userEvent.setup()
    renderDetail('/posisi/order/pos-1', 'position')

    expect(await screen.findByRole('heading', { name: 'XAUUSD' })).toBeInTheDocument()
    expect(screen.getByText(/Exness Live/)).toBeInTheDocument()
    expect(screen.getByTestId('mock-position-chart')).toBeInTheDocument()

    // Accordion default ketutup dan tanpa subtitle HTF ERL/IRL
    const toggle = screen.getByRole('button', { name: /^Detail Alur Entry$/i })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/^Data Setup$/i)).not.toBeInTheDocument()

    // Klik buka -> muncul Data Setup ringkas ILA 2.0 (Key Level, C2 HTF NY, CISD, ILA 2.0)
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/^Data Setup$/i)).toBeInTheDocument()
    expect(screen.getByText('IRL')).toBeInTheDocument()
    expect(screen.getByText('08:00 NY')).toBeInTheDocument()
    expect(screen.getByText('Model 1')).toBeInTheDocument()
    expect(screen.getByText('2.0')).toBeInTheDocument()
  })

  it('merender detail tidak tereksekusi dengan TradingRadarChart snapshot dan setup ILA 3.0 terpisah', async () => {
    vi.spyOn(accountApi, 'list').mockResolvedValue([])
    vi.spyOn(tradingApi, 'journalSkippedDetail').mockResolvedValue({
      skipped: {
        signal_id: 'sig-3',
        symbol: 'EURUSD',
        strategy_version: 'ila-3.0',
        direction: 'BUY',
        htf: 'H1',
        ltf: 'M5',
        entry_price: 1.085,
        stop_loss: 1.083,
        take_profit: 1.089,
        risk_reward: 2,
        status: 'SKIPPED',
        reason: 'Auto-eksekusi nonaktif',
        occurred_at: '2026-12-24T09:00:00Z',
        occurred_at_pair: { wib: '24 Des 16:00', ny: '04:00 NY' },
        eval_status: 'TP',
        eval_r_lower: 2,
      } as never,
      signal: {
        signal_id: 'sig-3',
        symbol: 'EURUSD',
        strategy_version: 'ila-3.0',
        engine_version: '3.2.1',
        htf: 'H1',
        ltf: 'M5',
        direction: 'BUY',
        entry_price: 1.085,
        stop_loss: 1.083,
        take_profit: 1.089,
        risk_reward: 2,
        status: 'READY_TO_ENTRY',
        quarter_info: 'Q2 Manipulation',
        ssmt_result: 'SSMT Q1-Q2 valid',
        published_at: '2026-12-24T09:00:00Z',
        updated_at: '2026-12-24T09:00:00Z',
        expires_at: '2026-12-24T10:00:00Z',
      } as never,
      setup_ila3: {
        signal_id: 'sig-3',
        symbol: 'EURUSD',
        htf: 'H1',
        ltf: 'M5',
        cycle_name: '90M Cycle',
        direction: 'BUY',
        setup_type: 'ENTRY_1_REVERSAL',
        htf_key_level_type: 'ERL',
        htf_key_level_subtype: 'SWING_LOW',
        quarter_info: 'Q2 Manipulation',
        ssmt_result: 'SSMT Q1-Q2 valid',
        ssmt_confirmed: true,
        cisd_model: 'MODEL_2',
        cisd_direction: '+CISD',
        entry_price: 1.085,
        stop_loss: 1.083,
        take_profit: 1.089,
        risk_reward: 2,
        entry_at: '2026-12-24T09:00:00Z',
      },
    })

    const user = userEvent.setup()
    renderDetail('/posisi/terlewat/sig-3', 'skipped')

    expect(await screen.findByRole('heading', { name: 'EURUSD' })).toBeInTheDocument()
    expect(screen.getByText(/Auto-eksekusi nonaktif/i)).toBeInTheDocument()
    expect(screen.getByTestId('mock-radar-chart')).toHaveTextContent('Chart Snapshot EURUSD (sig-3)')

    const toggle = screen.getByRole('button', { name: /^Detail Alur Entry$/i })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(screen.getByText(/^Data Setup$/i)).toBeInTheDocument()
    expect(screen.getByText('ERL')).toBeInTheDocument()
    expect(screen.getAllByText('Reversal').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Model 2')).toBeInTheDocument()
    expect(screen.getByText('3.0')).toBeInTheDocument()
  })
})
