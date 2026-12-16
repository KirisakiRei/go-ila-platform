import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { JournalSkippedList } from '@/features/journal/components/JournalSkippedList'
import type { JournalSkipped } from '@/types/api'

vi.mock('@/features/charts/SkippedEvidenceChart', () => ({
  SkippedEvidenceChart: ({ item }: { item: JournalSkipped }) => (
    <div data-testid="skipped-chart-panel">Chart {item.symbol}</div>
  ),
}))

const item: JournalSkipped = {
  signal_id: 'persisted',
  symbol: 'XAUUSD',
  strategy_version: 'ila-2.0',
  direction: 'BUY',
  htf: 'H4',
  ltf: 'M15',
  entry_price: 4050,
  stop_loss: 4000,
  take_profit: 4150,
  risk_reward: 2,
  status: 'REJECTED',
  occurred_at: '2026-11-12T12:00:00Z',
  occurred_at_pair: { utc: '', wib: '', ny: '' },
  eval_status: 'TP',
  eval_r_lower: 2,
  eval_entry_at: '2026-11-12T12:00:00Z',
  eval_at: '2026-11-12T14:00:00Z',
  eval_exit_price: 4150,
}

describe('JournalSkippedList chart panel', () => {
  it('renders clean wording without simulation jargon and toggles chart panel', async () => {
    const user = userEvent.setup()
    render(<JournalSkippedList items={[item]} />)

    expect(screen.getByText('Take Profit (+2.00R)')).toBeInTheDocument()
    expect(screen.queryByText(/simulasi|teoritis|Bukti candle/i)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Lihat chart' }))
    expect(screen.getByTestId('skipped-chart-panel')).toHaveTextContent('Chart XAUUSD')
    expect(screen.getByRole('button', { name: 'Tutup chart' })).toBeInTheDocument()
  })
})
