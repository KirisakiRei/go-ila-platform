import { describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import { JournalSummary } from '@/features/journal/components/JournalSummary'
import { formatDateTime, formatNumber, formatPrice } from '@/lib/format'
import { JournalSkippedList } from '@/features/journal/components/JournalSkippedList'
import type { JournalSkipped, JournalStats } from '@/types/api'

vi.mock('@/features/charts/SkippedEvidenceChart', () => ({
  SkippedEvidenceChart: () => <div data-testid="skipped-chart">Chart sinyal</div>,
}))

function statsDasar(overrides: Partial<JournalStats> = {}): JournalStats {
  return {
    total_positions: 0,
    open_positions: 0,
    closed_tp: 0,
    closed_sl: 0,
    closed_manual: 0,
    untracked: 0,
    wins: 0,
    losses: 0,
    win_rate: 0,
    total_r: 0,
    average_r: 0,
    total_profit: 0,
    dry_run_positions: 0,
    ...overrides,
  }
}

describe('JournalSummary', () => {
  it('menampilkan tanda pisah saat belum ada posisi yang ditutup', () => {
    render(<JournalSummary stats={statsDasar({ open_positions: 2, total_positions: 2 })} />)
    expect(screen.getByText('Winrate')).toBeInTheDocument()
    expect(screen.getByText('Belum ada posisi yang ditutup')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('menghitung winrate hanya dari penutupan yang punya hasil', () => {
    render(
      <JournalSummary
        stats={statsDasar({
          total_positions: 4,
          closed_tp: 1,
          closed_sl: 1,
          closed_manual: 1,
          wins: 1,
          losses: 1,
          win_rate: 50,
          total_r: 1.5,
          average_r: 0.75,
          total_profit: 50,
        })}
      />,
    )
    expect(screen.getByText(`${formatNumber(50, 1)}%`)).toBeInTheDocument()
    expect(screen.getByText('1 menang dari 2 ditutup')).toBeInTheDocument()
  })
})

describe('JournalSkippedList', () => {
  const terlewat: JournalSkipped = {
    signal_id: 'sig-uji-1',
    symbol: 'XAUUSD',
    strategy_version: 'ila-2.0',
    direction: 'BUY',
    htf: 'H4',
    ltf: 'M15',
    entry_price: 4051.315,
    stop_loss: 4013.705,
    take_profit: 4145.34,
    risk_reward: 2.5,
    status: 'REJECTED',
    reason: 'Harga sudah bergerak terlalu jauh dari level entry.',
    occurred_at: '2026-11-12T11:46:03Z',
    occurred_at_pair: {
      utc: '2026-11-12 11:46 UTC',
      wib: '2026-11-12 18:46 WIB',
      ny: '2026-11-12 06:46 NY',
    },
  }

  it('menampilkan alasan penolakan tanpa kata simulasi dan mengabaikan baris tanpa entry', () => {
    render(
      <JournalSkippedList
        items={[
          terlewat,
          { ...terlewat, signal_id: 'sig-wait', status: 'WAIT_LTF_CISD', entry_price: 0 },
        ]}
      />,
    )
    expect(screen.getByText('XAUUSD')).toBeInTheDocument()
    expect(screen.getByText('H4 → M15')).toBeInTheDocument()
    expect(screen.getByText('Tidak tereksekusi')).toBeInTheDocument()
    expect(screen.getByText('Harga sudah bergerak terlalu jauh dari level entry.')).toBeInTheDocument()
    expect(screen.queryByText(/simulasi/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Belum ada level entry/i)).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('memberi keterangan bawaan saat peluang menunggu keputusan', () => {
    render(
      <JournalSkippedList
        items={[{ ...terlewat, signal_id: 'sig-uji-2', status: 'OPPORTUNITY', reason: '' }]}
      />,
    )
    expect(screen.getByText('Menunggu keputusan')).toBeInTheDocument()
    expect(screen.getByText(/Eksekusi otomatis tidak aktif/i)).toBeInTheDocument()
  })

  it.each([
    ['RUNNING', 'Sedang Berjalan'],
    ['TP', 'Take Profit (+2.00R)'],
    ['SL', 'Stop Loss (-1R)'],
  ] as const)('menampilkan 3 kategori status bersih %s -> %s tanpa prefix simulasi', (eval_status, label) => {
    render(
      <JournalSkippedList
        items={[{ ...terlewat, eval_status, eval_r_lower: 2 }]}
      />,
    )
    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByText(/simulasi/i)).not.toBeInTheDocument()
  })

  it('menampilkan waktu selesai, harga exit, dan durasi untuk setup selesai', () => {
    const entry = '2026-11-12T12:00:00Z'
    const exit = '2026-11-12T14:30:00Z'
    render(
      <JournalSkippedList
        items={[
          {
            ...terlewat,
            eval_status: 'TP',
            eval_r_lower: 2,
            eval_entry_at: entry,
            eval_at: exit,
            eval_exit_price: 4145.34,
          },
        ]}
      />,
    )
    expect(
      screen.getByText(`Selesai: ${formatDateTime(exit)} · ${formatPrice(4145.34, 2)}`),
    ).toBeInTheDocument()
    expect(screen.getByText('Durasi: 2 jam 30 menit')).toBeInTheDocument()
  })

  it('membuka chart dengan keyboard dan hanya satu detail sekaligus', async () => {
    const user = userEvent.setup()
    render(<JournalSkippedList items={[terlewat, { ...terlewat, signal_id: 'sig-2' }]} />)
    expect(screen.queryByTestId('skipped-chart')).not.toBeInTheDocument()
    const buttons = screen.getAllByRole('button', { name: 'Lihat chart' })
    await user.tab()
    expect(buttons[0]).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(buttons[0]).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById(buttons[0]!.getAttribute('aria-controls')!)).toContainElement(
      screen.getByTestId('skipped-chart'),
    )
    await user.click(buttons[1]!)
    expect(screen.getAllByTestId('skipped-chart')).toHaveLength(1)
    expect(buttons[0]).toHaveAttribute('aria-expanded', 'false')
    await user.click(buttons[1]!)
    expect(screen.queryByTestId('skipped-chart')).not.toBeInTheDocument()
  })

  it('menampilkan keadaan kosong yang rapi', () => {
    render(<JournalSkippedList items={[]} />)
    expect(screen.getByText('Tidak ada sinyal terlewat')).toBeInTheDocument()
  })
})
