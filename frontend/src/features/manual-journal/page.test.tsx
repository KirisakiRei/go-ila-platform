import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ManualJournalPage from '@/pages/ManualJournalPage'
import ManualJournalDetailPage from '@/pages/ManualJournalDetailPage'
import { journalApi } from './api'
import { emptyTrade } from './model'
import { TradeForm } from './TradeForm'
import { CSVImport } from './CSVImport'
import { CalendarView } from './JournalViews'
import { AccountManager } from './AccountManager'
import { AccountBalance } from './AccountBalance'
import { JournalKpiStrip } from './JournalAnalytics'
import type { JournalAccount, JournalStats, JournalTrade } from './types'

const account: JournalAccount = {
  id: 'a1',
  name: 'Akun mandiri',
  broker: 'Manual',
  currency: 'USD',
  initial_capital: '1000',
  initial_date: '2026-11-01',
  current_realized_balance: '1012.3456',
  balance_complete: true,
  unknown_closed_pnl: 0,
  notes: '',
  archived: false,
  checklist: ['Risiko sesuai'],
}

const trade: JournalTrade = {
  ...emptyTrade('a1'),
  id: 't1',
  created_at: '2026-11-25T18:00:00Z',
  asset: 'XAUUSD',
  status: 'closed',
  closed_at: '2026-11-25T18:00:00Z',
  net_pnl: '12.3456',
}

const stats: JournalStats = {
  currency: 'USD',
  trades: 1,
  wins: 1,
  losses: 0,
  breakeven: 0,
  win_rate: '100',
  profit_factor: null,
  average_win: '12.3456',
  average_loss: '0',
  net_pnl: '12.3456',
  max_drawdown: '0',
  curve: [],
  calendar: { '2026-11-26': { trades: 1, wins: 1, net_pnl: '12.3456' } },
  breakdowns: { setup: { Breakout: { trades: 1, wins: 1, net_pnl: '12.3456' } } },
}

function wrap(component: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/jurnal']}>
        <Routes>
          <Route path="/jurnal" element={component} />
          <Route path="/jurnal/:id" element={<ManualJournalDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(journalApi, 'accounts').mockResolvedValue({ data: [account] })
  vi.spyOn(journalApi, 'entries').mockResolvedValue({ data: [trade] })
  vi.spyOn(journalApi, 'entry').mockResolvedValue(trade)
  vi.spyOn(journalApi, 'stats').mockResolvedValue(stats)
  vi.spyOn(journalApi, 'insights').mockResolvedValue([
    { code: 'low_sample', message: 'Sampel masih kecil.', count: 1 },
  ])
  vi.spyOn(journalApi, 'screenshots').mockResolvedValue([])
  vi.spyOn(journalApi, 'review').mockResolvedValue({
    account_id: 'a1',
    date: '2026-11-26',
    revision: 'r1',
    status: 'ready',
    text: 'Tetap jaga risiko.',
    source: 'rules',
    updated_at: '2026-11-26T00:00:00Z',
  })
  vi.spyOn(journalApi, 'reviewSettings').mockResolvedValue({
    account_id: 'a1',
    ai_enabled: false,
    effective_ai_enabled: false,
  })
})

describe('standalone journal UI', () => {
  it('renders Jurnal title, compact balance tooltip, and single settings modal', async () => {
    wrap(<ManualJournalPage />)
    expect(await screen.findByLabelText('Balance Akun mandiri')).toHaveTextContent(
      '1.012,3456',
    )
    expect(screen.getByRole('heading', { name: 'Jurnal' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Info balance Akun mandiri' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Modal awal \+ deposit/)

    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan jurnal' }))
    expect(screen.getByText('Pengaturan jurnal')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'AI' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'CSV' })).toBeInTheDocument()
  })

  it('blocks account form controls during a delayed save, then allows editing the next account', async () => {
    const other = { ...account, id: 'a2', name: 'Akun kedua' }
    let finish!: (value: JournalAccount) => void
    const save = vi.spyOn(journalApi, 'saveAccount').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    wrap(<AccountManager accounts={[account, other]} />)
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit$/ })[0]!)
    fireEvent.change(screen.getByLabelText('Nama jurnal'), { target: { value: 'Draft pertama' } })
    fireEvent.click(screen.getByRole('button', { name: 'Simpan perubahan' }))
    await waitFor(() => expect(save).toHaveBeenCalledOnce())

    expect(screen.getByRole('button', { name: 'Batal' })).toBeDisabled()
    expect(screen.getByLabelText('Nama jurnal')).toBeDisabled()

    await act(async () => {
      finish(account)
    })
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Edit$/ })[1]).toBeEnabled())
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit$/ })[1]!)
    expect(screen.getByLabelText('Nama jurnal')).toHaveValue(other.name)
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Draft pertama' }),
      account.id,
    )
  })

  it.each(['save', 'delete'] as const)(
    'blocks capital controls during delayed %s without browser confirm popups',
    async (operation) => {
      const movement = {
        id: 'c1',
        account_id: account.id,
        kind: 'deposit' as const,
        amount: '100',
        date: '2026-11-01',
        notes: 'Modal pertama',
      }
      const otherMovement = { ...movement, id: 'c2', amount: '200', notes: 'Modal kedua' }
      vi.spyOn(journalApi, 'capital').mockResolvedValue({ data: [movement, otherMovement] })
      let finish!: () => void
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      const save = vi.spyOn(journalApi, 'saveCapital').mockImplementation(async () => {
        await pending
        return movement
      })
      const remove = vi.spyOn(journalApi, 'deleteCapital').mockReturnValue(pending)

      wrap(<AccountManager accounts={[account, { ...account, id: 'a2', name: 'Akun kedua' }]} />)
      fireEvent.click(screen.getByRole('button', { name: 'Deposit & Withdrawal' }))
      const row = (await screen.findByText('Modal pertama')).closest('li')!
      fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
      fireEvent.change(screen.getByLabelText('Jumlah (USD)'), { target: { value: '150' } })

      if (operation === 'save') {
        fireEvent.click(screen.getByRole('button', { name: 'Simpan perubahan' }))
      } else {
        fireEvent.click(within(row).getByRole('button', { name: 'Hapus' }))
        fireEvent.click(within(row).getByRole('button', { name: 'Yakin?' }))
      }

      await waitFor(() => expect(operation === 'save' ? save : remove).toHaveBeenCalledOnce())
      expect(screen.getByLabelText('Jurnal')).toBeDisabled()
      expect(screen.getByLabelText('Jumlah (USD)')).toBeDisabled()

      await act(async () => {
        finish()
      })
      await waitFor(() => expect(screen.getByLabelText('Jurnal')).toBeEnabled())
      fireEvent.click(
        within(screen.getByText('Modal kedua').closest('li')!).getByRole('button', {
          name: 'Edit',
        }),
      )
      expect(screen.getByLabelText('Jumlah (USD)')).toHaveValue('200')
    },
  )

  it('locks account controls while archiving via inline confirmation', async () => {
    let finish!: () => void
    const archive = vi.spyOn(journalApi, 'archiveAccount').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    wrap(<AccountManager accounts={[account]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Arsipkan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yakin arsip?' }))
    await waitFor(() => expect(archive).toHaveBeenCalledOnce())
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Tambah jurnal' })).toBeDisabled()
    await act(async () => {
      finish()
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled())
  })

  it('deletes a journal permanently via inline confirmation', async () => {
    const del = vi.spyOn(journalApi, 'deleteAccount').mockResolvedValue(undefined)
    wrap(<AccountManager accounts={[account]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hapus' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hapus permanen?' }))
    await waitFor(() => expect(del).toHaveBeenCalledOnce())
    expect(del.mock.calls[0]?.[0]).toBe(account.id)
  })

  it('never renders null or incomplete balance as zero, but renders a known zero', () => {
    const view = wrap(
      <AccountBalance
        account={{
          ...account,
          current_realized_balance: null,
          balance_complete: false,
          unknown_closed_pnl: 2,
        }}
      />,
    )
    expect(screen.getByText('Belum lengkap')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Info balance Akun mandiri' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/2 trade closed belum punya P&L/)
    view.unmount()

    wrap(
      <AccountBalance
        account={{ ...account, current_realized_balance: '0.0000', balance_complete: true }}
      />,
    )
    expect(screen.queryByText('Belum lengkap')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Balance Akun mandiri')).toHaveTextContent('$0')
  })

  it('provides hover and focus tooltips for all 4 KPI items without inline disclosure arrows', () => {
    wrap(<JournalKpiStrip stats={stats} />)
    const triggers = screen.getAllByLabelText(/^Definisi /)
    expect(triggers).toHaveLength(4)
    expect(document.querySelectorAll('details')).toHaveLength(0)

    const winRate = screen.getByRole('button', { name: 'Definisi Win rate' })
    fireEvent.focus(winRate)
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Breakeven tidak dihitung/i)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('shows independent journal onboarding and does not request stats without journal', async () => {
    vi.mocked(journalApi.accounts).mockResolvedValue({ data: [] })
    wrap(<ManualJournalPage />)
    expect(await screen.findByRole('button', { name: 'Tambah jurnal' })).toBeInTheDocument()
    expect(journalApi.stats).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Tambah jurnal' }))
    expect(screen.getByLabelText('Nama jurnal')).toBeInTheDocument()
  })

  it('opens detail directly on 1-trade calendar day and opens modal list on multi-trade day', () => {
    const select = vi.fn()
    const single = wrap(
      <CalendarView
        trades={[trade]}
        accounts={[account]}
        month="2026-11"
        onMonth={() => {}}
        onSelect={select}
        calendar={stats.calendar}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /2026-11-26 WIB, 1 trade/ }))
    expect(select).toHaveBeenCalledWith(trade)
    single.unmount()

    const secondTrade = { ...trade, id: 't2', asset: 'BTCUSD' }
    select.mockClear()
    wrap(
      <CalendarView
        trades={[trade, secondTrade]}
        accounts={[account]}
        month="2026-11"
        onMonth={() => {}}
        onSelect={select}
        calendar={stats.calendar}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /2026-11-26 WIB, 2 trade/ }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Rekap 2026-11-26 · WIB')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /BTCUSD/ }))
    expect(select).toHaveBeenCalledWith(secondTrade)
  })

  it('switches workspace tabs and shares filters across table, analytics, and stats', async () => {
    wrap(<ManualJournalPage />)
    expect(await screen.findByText('Tetap jaga risiko.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Tabel$/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Buka XAUUSD$/ }))
    expect(await screen.findByText(/Kembali ke Jurnal/)).toBeInTheDocument()
    expect(screen.getByText('Screenshot chart')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: /Kembali ke Jurnal/i }))
    expect(await screen.findByRole('button', { name: /^Filter/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }))
    fireEvent.click(screen.getByLabelText('Status'))
    fireEvent.click(screen.getByRole('option', { name: 'Closed' }))
    await waitFor(() =>
      expect(journalApi.stats).toHaveBeenLastCalledWith(
        expect.objectContaining({ account_id: 'a1', status: 'closed' }),
        expect.any(AbortSignal),
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: /^Analitik$/ }))
    expect(await screen.findByText('Sampel masih kecil.')).toBeInTheDocument()
  })

  it('uses Buy/Sell toggle, Status segmented control, live RR preview, and chip inputs preserving commas', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    wrap(
      <TradeForm
        initial={{
          ...emptyTrade('a1'),
          status: 'closed',
          opened_at: '2026-11-25T10:00:00Z',
          closed_at: '2026-11-25T11:30:00Z',
          size_unit: 'lot',
        }}
        accounts={[account]}
        pending={false}
        onSave={save}
        onCancel={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Sell / Short' }))
    fireEvent.change(screen.getByLabelText('Pair / Aset'), { target: { value: 'xauusd' } })
    fireEvent.change(screen.getByLabelText('Entry'), { target: { value: '3500' } })
    fireEvent.change(screen.getByLabelText('Stop loss'), { target: { value: '3510' } })
    fireEvent.change(screen.getByLabelText('Take profit'), { target: { value: '3480' } })
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '0.1' } })
    fireEvent.change(screen.getByLabelText('Net P&L aktual (USD)'), { target: { value: '150' } })

    expect(screen.getByLabelText('Preview kalkulasi otomatis')).toHaveTextContent('1:2.00')
    expect(screen.getByLabelText('Preview kalkulasi otomatis')).toHaveTextContent('1j 30m')

    fireEvent.click(screen.getByRole('button', { name: /Evaluasi & Bukti/ }))
    fireEvent.click(screen.getByRole('button', { name: '+ Disiplin' }))
    const tagInput = screen.getByLabelText('Tag')
    fireEvent.change(tagInput, { target: { value: 'London, NY' } })
    fireEvent.keyDown(tagInput, { key: 'Enter' })

    fireEvent.click(screen.getByRole('button', { name: 'Simpan trade' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          asset: 'XAUUSD',
          side: 'short',
          emotions: ['Disiplin'],
          tags: ['London, NY'],
          net_pnl: '150',
        }),
        [],
      ),
    )
  })

  it('disables account change during edit and preserves comma labels in checklist', async () => {
    const original = { ...account, checklist: ['London, NY', 'Risk, then entry'] }
    const save = vi.spyOn(journalApi, 'saveAccount').mockResolvedValue(original)
    wrap(<AccountManager accounts={[original]} />)
    fireEvent.click(screen.getByRole('button', { name: /^Edit$/ }))
    fireEvent.change(screen.getByLabelText('Nama jurnal'), { target: { value: 'Renamed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Simpan perubahan' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Renamed', checklist: original.checklist }),
        account.id,
      ),
    )
  })

  it('previews CSV with account names and confirms with single-use token', async () => {
    const preview = vi.spyOn(journalApi, 'preview').mockResolvedValue({
      count: 1,
      token: 'tok-1',
      expires_at: new Date(Date.now() + 60000).toISOString(),
      rows: [{ ...emptyTrade('a1'), asset: 'XAUUSD', status: 'closed', net_pnl: '25' }],
    })
    const commit = vi.spyOn(journalApi, 'import').mockResolvedValue({ count: 1 })
    const done = vi.fn()
    wrap(<CSVImport accounts={[account]} onDone={done} />)

    const file = new File(['account_id,asset\na1,XAUUSD\n'], 'journal.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'text', { value: async () => 'account_id,asset\na1,XAUUSD\n' })
    fireEvent.change(screen.getByLabelText('Berkas CSV'), { target: { files: [file] } })

    await waitFor(() => expect(preview).toHaveBeenCalledOnce())
    expect(await screen.findByText('Akun mandiri')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Konfirmasi impor 1 trade' }))
    await waitFor(() => expect(commit).toHaveBeenCalledOnce())
    expect(commit.mock.calls[0]?.[0]).toEqual({
      csv: 'account_id,asset\na1,XAUUSD\n',
      token: 'tok-1',
    })
    expect(done).toHaveBeenCalledOnce()
  })

  it('keeps InfoTooltip open on pointerDown+focus+click sequence without closing immediately', async () => {
    wrap(<AccountBalance account={account} />)
    const trigger = screen.getByRole('button', { name: 'Info balance Akun mandiri' })
    fireEvent.pointerDown(trigger)
    fireEvent.focus(trigger)
    fireEvent.click(trigger)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })

  it('handles draft empty side, exit_price reset, leading + pnl, unsubmitted chips, and cross-tab validation switch', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    wrap(
      <TradeForm
        initial={{
          ...emptyTrade('a1'),
          status: 'draft',
          side: '',
          exit_price: '3550',
          size_unit: 'lot',
        }}
        accounts={[account]}
        pending={false}
        onSave={save}
        onCancel={() => {}}
      />,
    )

    expect(screen.getByRole('button', { name: 'Buy / Long' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Sell / Short' })).toHaveAttribute('aria-pressed', 'false')

    // Switch to Open: defaults empty side to long and clears exit_price
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('button', { name: 'Buy / Long' })).toHaveAttribute('aria-pressed', 'true')

    // Switch to Closed and verify exit_price was cleared + leading '+' stripped
    fireEvent.click(screen.getByRole('button', { name: 'Closed' }))
    expect(screen.getByLabelText('Exit aktual')).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Pair / Aset'), { target: { value: 'EURUSD' } })
    fireEvent.change(screen.getByLabelText('Entry'), { target: { value: '1.1000' } })
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '0.2' } })
    fireEvent.change(screen.getByLabelText('Net P&L aktual (USD)'), { target: { value: '+85.25' } })

    // Switch to Evaluasi & Bukti, type chip draft without pressing Enter, and type invalid TradingView URL
    fireEvent.click(screen.getByRole('button', { name: /Evaluasi & Bukti/ }))
    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'NY-open' } })
    fireEvent.change(screen.getByPlaceholderText('https://www.tradingview.com/x/...'), {
      target: { value: 'http://evil.example.com/chart' },
    })

    // Switch back to Inti Trade -> submit should validate and auto-switch back to review tab
    fireEvent.click(screen.getByRole('button', { name: 'Inti Trade' }))
    fireEvent.click(screen.getByRole('button', { name: 'Simpan trade' }))
    expect(await screen.findByText(/Link TradingView: Gunakan link HTTPS/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Tag')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('https://www.tradingview.com/x/...')).toHaveAttribute(
      'aria-invalid',
      'true',
    )

    // Remove invalid URL, drag-and-drop a chart image, and submit again
    fireEvent.click(screen.getByRole('button', { name: /Hapus http:\/\/evil\.example\.com\/chart/ }))
    fireEvent.change(screen.getByLabelText('Psikologi / Emosi'), { target: { value: 'Fokus' } })
    const dropzone = screen.getByLabelText('Pilih gambar').closest('label')!
    const droppedImg = new File(['png'], 'drop.png', { type: 'image/png' })
    fireEvent.drop(dropzone, { dataTransfer: { files: [droppedImg] } })
    expect(screen.getByAltText('drop.png')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Simpan trade' }))

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          asset: 'EURUSD',
          side: 'long',
          exit_price: null,
          net_pnl: '85.25',
          tags: ['NY-open'],
          emotions: ['Fokus'],
        }),
        [droppedImg],
      ),
    )
  })

  it('shows error alert if deleting a trade fails and locks TradeForm during delayed save', async () => {
    vi.spyOn(journalApi, 'deleteEntry').mockRejectedValueOnce(new Error('Gagal hapus server'))
    wrap(<ManualJournalPage />)
    expect(await screen.findByText('Tetap jaga risiko.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Tabel$/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Buka XAUUSD$/ }))
    expect(await screen.findByText(/Kembali ke Jurnal/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Hapus$/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ya, hapus' }))
    expect(await screen.findByText('Gagal hapus server')).toBeInTheDocument()

    let finishSave!: () => void
    vi.spyOn(journalApi, 'saveEntry').mockReturnValueOnce(
      new Promise((resolve) => {
        finishSave = () => resolve(trade)
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: /^Edit$/ }))
    const editDialog = await screen.findByRole('dialog')
    fireEvent.change(within(editDialog).getByLabelText('Pair'), { target: { value: 'XAUUSD' } })
    fireEvent.change(within(editDialog).getByLabelText('Amount Risk (USD)'), {
      target: { value: '50' },
    })
    fireEvent.change(within(editDialog).getByLabelText('Entry'), { target: { value: '2650' } })
    fireEvent.change(within(editDialog).getByLabelText('SL'), { target: { value: '2640' } })
    fireEvent.change(within(editDialog).getByLabelText('TP'), { target: { value: '2680' } })
    fireEvent.click(within(editDialog).getByRole('button', { name: 'tp' }))
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Simpan data' }))

    await waitFor(() => expect(journalApi.saveEntry).toHaveBeenCalledOnce())
    expect(within(editDialog).getByRole('button', { name: 'Memproses…' })).toBeDisabled()
    expect(within(editDialog).getByRole('button', { name: 'Batal' })).toBeDisabled()

    await act(async () => {
      finishSave()
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('resets capital edit state when deleting the currently edited item and flushes checklist draft on submit', async () => {
    const movement = {
      id: 'c1',
      account_id: account.id,
      kind: 'deposit' as const,
      amount: '100',
      date: '2026-11-01',
      notes: 'Modal pertama',
    }
    vi.spyOn(journalApi, 'capital').mockResolvedValue({ data: [movement] })
    vi.spyOn(journalApi, 'deleteCapital').mockResolvedValue(undefined)
    const saveAccount = vi.spyOn(journalApi, 'saveAccount').mockResolvedValue(account)

    wrap(<AccountManager accounts={[account]} />)
    // Flush checklist draft without pressing Enter
    fireEvent.click(screen.getByRole('button', { name: /^Edit$/ }))
    fireEvent.change(screen.getByLabelText('Template pre-trade checklist'), {
      target: { value: 'Tunggu close H1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Simpan perubahan' }))
    await waitFor(() =>
      expect(saveAccount).toHaveBeenCalledWith(
        expect.objectContaining({ checklist: ['Risiko sesuai', 'Tunggu close H1'] }),
        account.id,
      ),
    )

    // Delete currently edited capital movement -> exits edit mode
    fireEvent.click(screen.getByRole('button', { name: 'Deposit & Withdrawal' }))
    const row = (await screen.findByText('Modal pertama')).closest('li')!
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    expect(screen.getByText('Edit pergerakan modal')).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: 'Hapus' }))
    fireEvent.click(within(row).getByRole('button', { name: 'Yakin?' }))
    await waitFor(() => expect(screen.getByText('Catat deposit / withdrawal')).toBeInTheDocument())
  })

  it('highlights invalid capital_snapshot in red with human label and accepts comma decimal after fix', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    wrap(
      <TradeForm
        initial={{ ...emptyTrade('a1'), status: 'draft', size_unit: 'lot' }}
        accounts={[account]}
        pending={false}
        onSave={save}
        onCancel={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Evaluasi & Bukti/ }))
    const capInput = screen.getByLabelText(/Modal saat entry/)
    fireEvent.change(capInput, { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: 'Inti Trade' }))
    fireEvent.click(screen.getByRole('button', { name: 'Simpan trade' }))

    expect(await screen.findByText(/Modal saat entry:/)).toBeInTheDocument()
    expect(screen.queryByText(/capital_snapshot/)).not.toBeInTheDocument()
    const invalidCap = screen.getByLabelText(/Modal saat entry/)
    expect(invalidCap).toHaveAttribute('aria-invalid', 'true')
    expect(invalidCap.className).toContain('border-destructive')

    fireEvent.change(invalidCap, { target: { value: '1000,50' } })
    expect(invalidCap).not.toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Simpan trade' }))

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ capital_snapshot: '1000.50' }),
        [],
      ),
    )
  })

  it('blocks inverted Buy TP/SL with red outline and clears error when toggling to Sell', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    wrap(
      <TradeForm
        initial={{ ...emptyTrade('a1'), status: 'draft', side: 'long', size_unit: 'lot' }}
        accounts={[account]}
        pending={false}
        onSave={save}
        onCancel={() => {}}
      />,
    )

    fireEvent.change(screen.getByLabelText('Entry'), { target: { value: '3500' } })
    fireEvent.change(screen.getByLabelText('Stop loss'), { target: { value: '3510' } })
    fireEvent.change(screen.getByLabelText('Take profit'), { target: { value: '3480' } })
    fireEvent.click(screen.getByRole('button', { name: 'Simpan trade' }))

    expect(await screen.findByText(/Untuk Buy, Stop loss harus lebih rendah dari Entry/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Take profit')).toHaveAttribute('aria-invalid', 'true')
    expect(save).not.toHaveBeenCalled()

    // Switching to Sell makes SL=3510 > Entry=3500 > TP=3480 valid and clears red outlines
    fireEvent.click(screen.getByRole('button', { name: 'Sell / Short' }))
    expect(screen.getByLabelText('Take profit')).not.toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Simpan trade' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ side: 'short', entry_price: '3500', stop_loss: '3510', take_profit: '3480' }),
        [],
      ),
    )
  })

  it('uses read-first table & calendar day list, unified compact add/edit modal, separated Reason/Screenshots, and fullscreen lightbox', async () => {
    const tradeWithReasonAndShot: JournalTrade = {
      ...trade,
      outcome: 'tp',
      risk_amount: '50',
      entry_price: '2650',
      stop_loss: '2640',
      take_profit: '2680',
      reasons: [
        {
          id: 'r1',
          description: 'Sweep liquidity H1',
          url: 'https://www.tradingview.com/x/abc123/',
          screenshot_id: 'shot-1',
        },
      ],
    }
    vi.mocked(journalApi.entries).mockResolvedValue({ data: [tradeWithReasonAndShot] })
    vi.mocked(journalApi.entry).mockResolvedValue(tradeWithReasonAndShot)
    vi.mocked(journalApi.screenshots).mockResolvedValue([
      {
        id: 'shot-1',
        entry_id: 't1',
        file_name: 'chart-entry.png',
        mime_type: 'image/png',
        size_bytes: 1200,
      },
    ])

    const save = vi.spyOn(journalApi, 'saveEntry').mockImplementation(async (input, id) => ({
      ...emptyTrade(input.account_id),
      ...input,
      id: id ?? 't-new',
      created_at: '2026-11-27T05:00:00Z',
    }))
    const upload = vi.spyOn(journalApi, 'uploadScreenshot').mockResolvedValue({
      id: 'shot-2',
      entry_id: 't-new',
      file_name: 'setup.png',
      mime_type: 'image/png',
      size_bytes: 1200,
    })

    wrap(<ManualJournalPage />)
    expect(await screen.findByText('Tetap jaga risiko.')).toBeInTheDocument()

    // Header pakai label "Tambah data", bukan "Tambah baris"
    expect(screen.getByRole('button', { name: /Tambah data/i })).toBeInTheDocument()

    // Pindah ke Tabel: read-first tanpa input inline, klik Tambah data buka form ringkas
    fireEvent.click(screen.getByRole('button', { name: /^Tabel$/ }))
    const tableAddButtons = screen.getAllByRole('button', { name: /Tambah data/i })
    fireEvent.click(tableAddButtons[tableAddButtons.length - 1]!)

    const formDialog = await screen.findByRole('dialog')
    expect(within(formDialog).getByText('Tambah data trade')).toBeInTheDocument()

    fireEvent.change(within(formDialog).getByLabelText('Pair'), { target: { value: 'xauusd' } })
    fireEvent.change(within(formDialog).getByLabelText('Amount Risk (USD)'), {
      target: { value: '50' },
    })
    fireEvent.change(within(formDialog).getByLabelText('Entry'), { target: { value: '2650' } })
    fireEvent.change(within(formDialog).getByLabelText('SL'), { target: { value: '2640' } })
    fireEvent.change(within(formDialog).getByLabelText('TP'), { target: { value: '2680' } })
    fireEvent.click(within(formDialog).getByRole('button', { name: 'tp' }))
    expect(within(formDialog).getByText(/\+3\.00R/)).toBeInTheDocument()

    // Isi Reason (teks + URL) dan upload foto pada section Screenshot chart terpisah
    fireEvent.change(within(formDialog).getByLabelText('Reason #1'), {
      target: { value: 'BOS M15 konfirmasi' },
    })
    fireEvent.change(within(formDialog).getByLabelText('URL referensi reason 1'), {
      target: { value: 'https://www.tradingview.com/x/xyz/' },
    })
    const chartInput = within(formDialog).getByLabelText('Unggah gambar chart')
    fireEvent.change(chartInput, {
      target: { files: [new File(['png'], 'setup.png', { type: 'image/png' })] },
    })

    fireEvent.click(within(formDialog).getByRole('button', { name: 'Simpan data' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          asset: 'XAUUSD',
          side: 'long',
          outcome: 'tp',
          status: 'closed',
          net_pnl: '150',
          reasons: [
            expect.objectContaining({
              description: 'BOS M15 konfirmasi',
              url: 'https://www.tradingview.com/x/xyz/',
            }),
          ],
        }),
        undefined,
      ),
    )
    await waitFor(() => expect(upload).toHaveBeenCalledWith('t-new', expect.any(File)))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // Buka halaman Detail jurnal (/jurnal/:id): screenshot hero di atas, deskripsi & reason di bawah, tanpa dropzone upload, klik gambar buka Lightbox fullscreen
    fireEvent.click(screen.getByRole('button', { name: /^Buka XAUUSD$/ }))
    expect(await screen.findByText(/Kembali ke Jurnal/)).toBeInTheDocument()
    expect(await screen.findByText('Sweep liquidity H1')).toBeInTheDocument()
    expect(screen.queryByAltText(/Foto reason/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Tarik & lepas chart/i)).not.toBeInTheDocument()

    const shotBtn = await screen.findByRole('button', {
      name: /Lihat fullscreen chart-entry\.png/i,
    })
    fireEvent.click(shotBtn)
    expect(
      await screen.findByRole('dialog', { name: /Pratinjau chart-entry\.png/i }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tutup pratinjau' }))
    fireEvent.click(screen.getByRole('link', { name: /Kembali ke Jurnal/i }))
    expect(await screen.findByRole('button', { name: /^Kalender$/ })).toBeInTheDocument()

    // Mode Kalender: klik hari -> muncul list read-first + tombol Tambah data & Edit
    fireEvent.click(screen.getByRole('button', { name: /^Kalender$/ }))
    const emptyDayButton = screen
      .getAllByRole('button')
      .find((btn) => /WIB, 0 trade/.test(btn.getAttribute('aria-label') ?? ''))
    expect(emptyDayButton).toBeTruthy()
    fireEvent.click(emptyDayButton!)
    const dayDialog = await screen.findByRole('dialog')
    expect(dayDialog).toHaveTextContent(/Jurnal .* · WIB/)
    expect(within(dayDialog).getAllByRole('button', { name: /Tambah data/i }).length).toBeGreaterThan(
      0,
    )
  })

  it('orders detail journal Prev/Next buttons chronologically from older to newer date', async () => {
    const older: JournalTrade = {
      ...trade,
      id: 't-old',
      asset: 'EURUSD',
      closed_at: '2026-11-24T10:00:00Z',
      created_at: '2026-11-24T10:00:00Z',
    }
    const middle: JournalTrade = {
      ...trade,
      id: 't-mid',
      asset: 'XAUUSD',
      closed_at: '2026-11-26T10:00:00Z',
      created_at: '2026-11-26T10:00:00Z',
    }
    const newer: JournalTrade = {
      ...trade,
      id: 't-new',
      asset: 'GBPUSD',
      closed_at: '2026-11-28T10:00:00Z',
      created_at: '2026-11-28T10:00:00Z',
    }
    // API mengembalikan urutan terbaru dulu (descending)
    vi.mocked(journalApi.entries).mockResolvedValue({ data: [newer, middle, older] })
    vi.mocked(journalApi.entry).mockResolvedValue(middle)

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/jurnal/t-mid']}>
          <Routes>
            <Route path="/jurnal/:id" element={<ManualJournalDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const prevLink = await screen.findByRole('link', { name: /Sebelumnya/i })
    const nextLink = await screen.findByRole('link', { name: /Berikutnya/i })
    expect(prevLink).toHaveAttribute('href', '/jurnal/t-old')
    expect(nextLink).toHaveAttribute('href', '/jurnal/t-new')
  })
})
