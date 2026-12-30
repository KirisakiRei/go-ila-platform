import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Position } from '@/types/api'

const marketCandles = vi.hoisted(() => vi.fn())
const signalCandleSnapshot = vi.hoisted(() =>
  vi.fn((): { data: unknown; isLoading: boolean; isFetching: boolean } => ({
    data: undefined,
    isLoading: false,
    isFetching: false,
  })),
)
vi.mock('@/lib/queries', () => ({
  useMarketCandles: marketCandles,
  useSignalCandleSnapshot: signalCandleSnapshot,
}))
vi.mock('@/features/charts/PriceChart', () => ({
  PriceChart: (props: {
    priceLines: { price: number; color: string; style?: string; title: string }[]
    markers?: { shape: string; color: string; text?: string; position: string }[]
    zones?: { from: number; to: number; color: string; timeFrom?: number; timeTo?: number }[]
    segments: { fromPrice: number; toPrice: number; color: string }[]
    footer: React.ReactNode
    emptyMessage: string
  }) => (
    <div data-testid="chart">
      <span>{props.priceLines.map((line) => line.price).join('|')}</span>
      <span>
        {props.priceLines
          .map((line) => `${line.title}:${line.style ?? 'solid'}:${line.color}`)
          .join('|')}
      </span>
      <span>
        {(props.markers ?? [])
          .map((marker) => `${marker.shape}:${marker.color}:${marker.position}:${marker.text ?? ''}`)
          .join('|')}
      </span>
      <span data-testid="zones">
        {(props.zones ?? []).map((z) => `${z.from}..${z.to}`).join('|')}
      </span>
      <span>
        {props.segments
          .map((segment) => `${segment.fromPrice}→${segment.toPrice}:${segment.color}`)
          .join('|')}
      </span>
      {props.footer}
      <span>{props.emptyMessage}</span>
    </div>
  ),
}))
import { PositionExecutionChart } from '@/features/charts/PositionExecutionChart'

const position = {
  id: 'p1',
  symbol: 'XAUUSD',
  source_signal_id: 's1',
  htf: 'H4',
  ltf: 'M5',
  feed_source: 'ICMARKETS',
  direction: 'BUY',
  lot_size: 0.1,
  open_price: 4001,
  stop_loss: 3991,
  take_profit: 4031,
  exit_price: 4030,
  opened_at: '2026-11-25T10:00:00Z',
  closed_at: '2026-11-25T11:00:00Z',
  status: 'CLOSED_TP',
  pnl_known: true,
  profit_loss: 29,
  outcome_r: 2.9,
} as Position

beforeEach(() => {
  signalCandleSnapshot.mockReset()
  signalCandleSnapshot.mockReturnValue({ data: undefined, isLoading: false, isFetching: false })
  marketCandles.mockReset()
  marketCandles.mockReturnValue({
    data: {
      feed: 'ICMARKETS',
      candles: [
        {
          time: Date.parse(position.opened_at) / 1000,
          open: 4000,
          high: 4040,
          low: 3980,
          close: 4020,
        },
      ],
    },
    isLoading: false,
    isError: false,
  })
})

describe('Position execution HTF/LTF', () => {
  it('renders single chart with HTF/LTF toggle on desktop (default LTF, no split screen) and static closed requests', () => {
    render(<PositionExecutionChart position={position} />)
    expect(screen.getAllByTestId('chart')).toHaveLength(1)
    expect(screen.getByText('4001|3991|4031')).toBeInTheDocument()
    expect(screen.getByText(/4001→4030:/)).toBeInTheDocument()
    expect(marketCandles).toHaveBeenCalledWith('XAUUSD', 'M5', 500, true, { staticSnapshot: true })

    const htf = screen.getByRole('tab', { name: /HTF H4/ })
    fireEvent.click(htf)
    expect(htf).toHaveAttribute('aria-selected', 'true')
    expect(marketCandles).toHaveBeenLastCalledWith('XAUUSD', 'H4', 500, true, {
      staticSnapshot: true,
    })
  })

  it('loads one mobile panel and supports keyboard tab switching', () => {
    render(<PositionExecutionChart position={position} mobile enabled={false} />)
    expect(screen.getAllByTestId('chart')).toHaveLength(1)
    const htf = screen.getByRole('tab', { name: /HTF/ })
    const ltf = screen.getByRole('tab', { name: /LTF/ })
    expect(ltf).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(ltf, { key: 'ArrowLeft' })
    expect(htf).toHaveAttribute('aria-selected', 'true')
    expect(htf).toHaveFocus()
    expect(marketCandles).toHaveBeenLastCalledWith('XAUUSD', 'H4', 500, false, {
      staticSnapshot: true,
    })
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', htf.id)
  })

  it('falls back to the existing auto timeframe when source metadata is absent without technical notice', () => {
    render(
      <PositionExecutionChart
        position={{
          ...position,
          htf: undefined,
          ltf: undefined,
          opened_at: new Date().toISOString(),
        }}
      />,
    )
    expect(screen.getAllByTestId('chart')).toHaveLength(1)
    expect(screen.queryByText(/memakai timeframe otomatis/)).not.toBeInTheDocument()
    expect(marketCandles).toHaveBeenLastCalledWith('XAUUSD', 'M15', 500, true, {
      staticSnapshot: true,
    })
  })

  it('labels missing historical candles and feed mismatch without inventing data', () => {
    marketCandles.mockReturnValue({
      data: {
        feed: 'FOREXCOM',
        candles: [{ time: Date.now() / 1000, open: 4100, high: 4110, low: 4090, close: 4105 }],
      },
    })
    render(<PositionExecutionChart position={position} mobile />)
    expect(screen.getByText(/Histori candle saat entry tidak tersedia/)).toBeInTheDocument()
    expect(screen.getByText(/Feed source ICMARKETS tidak tersedia/)).toBeInTheDocument()
  })

  it.each([
    ['DAILY', 'D1', '2026-11-25', '2026-11-26'],
    ['WEEKLY', 'W1', '2026-11-23', '2026-11-30'],
    ['MN1', 'MN', '2026-11-01', '2026-12-01'],
    ['Q', 'Q', '2026-10-01', '2027-01-01'],
  ])('requests canonical %s and uses the true last candle end', (alias, tf, start, end) => {
    marketCandles.mockReturnValue({
      data: {
        candles: [
          { time: Date.parse(start) / 1000, open: 4000, high: 4040, low: 3980, close: 4020 },
        ],
      },
    })
    const { rerender } = render(<PositionExecutionChart position={position} timeframe={alias} />)
    expect(marketCandles).toHaveBeenLastCalledWith('XAUUSD', tf, 500, true, {
      staticSnapshot: true,
    })
    expect(screen.queryByText(/Histori candle saat entry tidak tersedia/)).not.toBeInTheDocument()
    rerender(
      <PositionExecutionChart
        position={{ ...position, opened_at: `${end}T00:00:00Z` }}
        timeframe={alias}
      />,
    )
    expect(screen.getByText(/Histori candle saat entry tidak tersedia/)).toBeInTheDocument()
  })
  it('keeps loading, error and empty states explicit', () => {
    marketCandles.mockReturnValue({ isLoading: true })
    const { rerender } = render(<PositionExecutionChart position={position} mobile />)
    expect(screen.queryByTestId('chart')).not.toBeInTheDocument()
    marketCandles.mockReturnValue({ isError: true })
    rerender(<PositionExecutionChart position={position} mobile />)
    expect(screen.getByText(/Chart posisi belum bisa dimuat/)).toBeInTheDocument()
    marketCandles.mockReturnValue({ data: { candles: [] } })
    rerender(<PositionExecutionChart position={position} mobile />)
    expect(screen.getByText(/Candle untuk rentang posisi ini tidak tersedia/)).toBeInTheDocument()
  })

  it('draws yellow dashed line, partial circle marker, and two-stage execution path when partial close occurred', () => {
    render(
      <PositionExecutionChart
        position={{
          ...position,
          stop_loss: 4001,
          breakeven_moved_at: '2026-11-25T10:15:00Z',
          partial_closed_at: '2026-11-25T10:20:00Z',
          partial_closed_lot: 0.05,
          partial_close_price: 4011,
        }}
      />,
    )
    expect(screen.getByText('4001|4001|4011|4031')).toBeInTheDocument()
    expect(screen.getByText(/Partial 4011[,.]00:dashed:#f59e0b/)).toBeInTheDocument()
    expect(screen.getByText(/circle:#f59e0b:aboveBar:Partial 0[,.]05 @ 4\.?011[,.]00/)).toBeInTheDocument()
    expect(screen.getByText(/4001→4011:#f59e0b\|4011→4030:(?!#f59e0b)/)).toBeInTheDocument()
  })

  it('draws entry-to-partial yellow segment and marker for an open position with partial close', () => {
    render(
      <PositionExecutionChart
        position={{
          ...position,
          status: 'OPEN',
          exit_price: 0,
          closed_at: null,
          pnl_known: false,
          profit_loss: 0,
          outcome_r: 0,
          partial_closed_at: '2026-11-25T10:20:00Z',
          partial_closed_lot: 0.05,
          partial_close_price: 4011,
        }}
      />,
    )
    expect(screen.getByText(/circle:#f59e0b:aboveBar:Partial 0[,.]05 @ 4\.?011[,.]00/)).toBeInTheDocument()
    expect(screen.getByText('4001→4011:#f59e0b')).toBeInTheDocument()
  })

  it('splits partial and exit marker profits while keeping total profit in footer', () => {
    render(
      <PositionExecutionChart
        position={{
          ...position,
          stop_loss: 4001,
          profit_loss: 150.06,
          outcome_r: 0.98,
          breakeven_moved_at: '2026-11-25T10:15:00Z',
          partial_closed_at: '2026-11-25T10:20:00Z',
          partial_closed_lot: 0.05,
          partial_close_price: 4011,
          partial_closed_profit: 33.4,
        }}
      />,
    )
    expect(screen.getByText(/circle:#f59e0b:aboveBar:US\$33[,.]40 \(\+0\.22R\)/)).toBeInTheDocument()
    expect(screen.getByText(/circle:[^:]+:aboveBar:US\$116[,.]66 \(\+0\.76R\)/)).toBeInTheDocument()
    expect(screen.getByText(/US\$150[,.]06 \(\+0\.98R\)/)).toBeInTheDocument()
  })

  it('draws Long/Short position boxes only on LTF, labels moved SL in profit, and falls back to market when archive ends before exit', () => {
    const openSec = Date.parse('2026-11-25T10:00:00Z') / 1000
    const closeSec = Date.parse('2026-11-25T11:30:00Z') / 1000
    signalCandleSnapshot.mockReturnValue({
      data: {
        available: true,
        feed_source: 'FOREXCOM',
        htf: 'H4',
        ltf: 'M5',
        htf_candles: [{ time: openSec, open: 4000, high: 4010, low: 3990, close: 4005 }],
        // Arsip LTF berhenti sebelum closeSec -> harus fallback ke market candles
        ltf_candles: [{ time: openSec + 300, open: 4000, high: 4010, low: 3995, close: 4005 }],
      },
      isLoading: false,
      isFetching: false,
    })
    marketCandles.mockReturnValue({
      data: {
        feed: 'FOREXCOM',
        candles: [
          { time: openSec - 300, open: 3998, high: 4005, low: 3990, close: 4001 },
          { time: closeSec, open: 4020, high: 4035, low: 4018, close: 4030 },
        ],
      },
      isLoading: false,
      isError: false,
    })

    render(
      <PositionExecutionChart
        position={{
          ...position,
          direction: 'SELL',
          open_price: 3679.12,
          stop_loss: 3671.92,
          initial_stop_loss: 3686.32,
          take_profit: 3657.88,
          exit_price: 3657.88,
          breakeven_moved_at: '2026-11-25T10:20:00Z',
          opened_at: '2026-11-25T10:00:00Z',
          closed_at: '2026-11-25T11:30:00Z',
        }}
      />,
    )

    // LTF aktif lebih dulu: kotak posisi TP & SL Awal tampil + fallback market candles aktif
    expect(screen.getByTestId('zones')).toHaveTextContent('3679.12..3657.88|3679.12..3686.32')
    expect(screen.getByText(/SL Geser 3\.?671[,.]92:dashed:#0ea5e9/)).toBeInTheDocument()
    expect(screen.getByText(/SL Awal 3\.?686[,.]32:dotted:/)).toBeInTheDocument()
    expect(screen.getByText(/Feed FOREXCOM/)).toBeInTheDocument()
    expect(marketCandles).toHaveBeenCalledWith('XAUUSD', 'M5', 500, true, { staticSnapshot: true })

    // Pindah ke HTF: kotak posisi tidak ditampilkan
    fireEvent.click(screen.getByRole('tab', { name: /HTF H4/ }))
    expect(screen.getByTestId('zones')).toHaveTextContent('')
  })

  it('renders headerLeft inline with a single NY/WIB switcher in dual and fallback modes', () => {
    const { rerender } = render(
      <PositionExecutionChart position={position} headerLeft={<span>Jejak eksekusi</span>} />,
    )
    expect(screen.getByText('Jejak eksekusi')).toBeInTheDocument()
    expect(screen.getAllByRole('group', { name: 'Zona waktu chart' })).toHaveLength(1)

    rerender(
      <PositionExecutionChart
        position={{ ...position, htf: undefined, ltf: undefined }}
        headerLeft={<span>Jejak eksekusi</span>}
      />,
    )
    expect(screen.getByText('Jejak eksekusi')).toBeInTheDocument()
    expect(screen.getAllByRole('group', { name: 'Zona waktu chart' })).toHaveLength(1)
  })

  it('shows Sinyal vs Fill reference line and footer when signal_entry_price differs from open_price', () => {
    render(
      <PositionExecutionChart
        position={{
          ...position,
          direction: 'SELL',
          open_price: 3679.12,
          signal_entry_price: 3682.45,
          stop_loss: 3686.32,
          take_profit: 3668.0,
        }}
      />,
    )

    expect(screen.getByText(/Sinyal 3\.?682[,.]45:dotted:#94a3b8/)).toBeInTheDocument()
    expect(screen.getByText(/Fill:dashed:/)).toBeInTheDocument()
    expect(screen.getByText(/Sinyal 3\.?682[,.]45 · Fill 3\.?679[,.]12/)).toBeInTheDocument()
  })
})
