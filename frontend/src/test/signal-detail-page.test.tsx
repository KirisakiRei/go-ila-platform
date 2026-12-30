import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import SignalDetailPage from '@/pages/SignalDetailPage'

const useSignalDetailMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/queries', () => ({
  useSignalDetail: useSignalDetailMock,
}))

vi.mock('@/features/charts/TradingRadarChart', () => ({
  TradingRadarChart: ({
    symbol,
    snapshotSignal,
  }: {
    symbol: string
    snapshotSignal?: { signal_id: string }
  }) => (
    <div data-testid="mock-radar-chart">
      Chart Snapshot {symbol} ({snapshotSignal?.signal_id})
    </div>
  ),
}))

describe('SignalDetailPage', () => {
  beforeEach(() => {
    useSignalDetailMock.mockReset()
  })

  it('merender ringkasan sinyal ILA 2.0, chart snapshot, tautan posisi, dan accordion alur entry default ketutup', () => {
    useSignalDetailMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        position_id: 'pos-123',
        signal: {
          signal_id: 'sig-xau-1',
          symbol: 'XAUUSD',
          strategy_version: 'ila-2.0',
          engine_version: '2.1.1',
          htf: 'H1',
          ltf: 'M5',
          feed_source: 'FOREXCOM',
          direction: 'SELL',
          entry_price: 3585.56,
          stop_loss: 3591.66,
          take_profit: 3573.37,
          risk_reward: 2.0,
          status: 'EXPIRED',
          summary: 'Setup SELL XAUUSD 90M Cycle.',
          next_action: '',
          reject_reason: '',
          published_at: '2026-12-29T14:35:05Z',
          expires_at: '2026-12-29T14:50:05Z',
          can_confirm: false,
          delayed: false,
          eval_status: 'TP',
          eval_r_lower: 2.0,
          eval_price: 3573.37,
          eval_at: '2026-12-29T15:17:06Z',
          is_executed: true,
          position_id: 'pos-123',
          position_status: 'CLOSED_TP',
          profit_loss: 11.84,
          outcome_r: 1.84,
          pnl_known: true,
          position_currency: 'USD',
        },
        setup_ila2: {
          signal_id: 'sig-xau-1',
          symbol: 'XAUUSD',
          htf: 'H1',
          ltf: 'M5',
          direction: 'SELL',
          htf_key_level_type: 'IRL',
          htf_key_level_subtype: 'SIBI',
          htf_c2_time: '2026-12-29T14:00:00Z',
          cisd_model: 'MODEL_2',
          cisd_direction: '-CISD',
        },
      },
    })

    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/sinyal/sig-xau-1',
            state: { from: '/sinyal?pair=XAUUSD&feed=FOREXCOM&slot=H1-M5' },
          },
        ]}
      >
        <Routes>
          <Route path="/sinyal/:signalId" element={<SignalDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'XAUUSD' })).toBeInTheDocument()
    expect(screen.getByText('SELL')).toBeInTheDocument()
    expect(screen.getByText('ILA 2.0')).toBeInTheDocument()
    expect(screen.getByTestId('mock-radar-chart')).toHaveTextContent(
      'Chart Snapshot XAUUSD (sig-xau-1)',
    )

    const backLink = screen.getByRole('link', { name: /Kembali ke Sinyal/i })
    expect(backLink).toHaveAttribute('href', '/sinyal?pair=XAUUSD&feed=FOREXCOM&slot=H1-M5')

    const posLink = screen.getByRole('link', { name: /Lihat detail posisi/i })
    expect(posLink).toHaveAttribute('href', '/posisi/order/pos-123')

    const accBtn = screen.getByRole('button', { name: /Detail Alur Entry/i })
    expect(accBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Data Setup')).not.toBeInTheDocument()

    fireEvent.click(accBtn)
    expect(accBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Data Setup')).toBeInTheDocument()
    expect(screen.getByText('IRL')).toBeInTheDocument()
    expect(screen.getByText('Model 2')).toBeInTheDocument()
  })

  it('menampilkan kartu terkunci tanpa chart atau angka untuk sinyal Free yang dikunci server', () => {
    useSignalDetailMock.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        signal: {
          signal_id: 'sig-locked',
          symbol: 'XAUUSD',
          strategy_version: 'ila-2.0',
          engine_version: '2.1.1',
          htf: 'H4',
          ltf: 'M15',
          direction: '',
          entry_price: 0,
          stop_loss: 0,
          take_profit: 0,
          risk_reward: 0,
          status: 'EXPIRED',
          summary: '',
          next_action: '',
          reject_reason: '',
          published_at: '2026-12-30T10:00:00Z',
          expires_at: '2026-12-30T10:15:00Z',
          can_confirm: false,
          delayed: false,
          locked: true,
          lock_reason: 'Kuota 2 sinyal Free di cycle ini hari ini sudah terpakai (reset 00:00 WIB).',
        },
      },
    })

    render(
      <MemoryRouter initialEntries={['/sinyal/sig-locked']}>
        <Routes>
          <Route path="/sinyal/:signalId" element={<SignalDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText(/Kuota 2 sinyal Free/)).toBeInTheDocument()
    expect(screen.queryByTestId('mock-radar-chart')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Upgrade ke Basic/i })).toBeInTheDocument()
  })
})
