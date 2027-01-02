import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ManualJournalPage from '@/pages/ManualJournalPage'
import ManualJournalDetailPage from '@/pages/ManualJournalDetailPage'
import { journalApi } from './api'
import { emptyTrade } from './model'
import { CSVImport } from './CSVImport'
import { CalendarView } from './JournalViews'
import { AccountsPanel, CapitalPanel } from './AccountManager'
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
    text: 'Performa positif dari 1 trade tercatat.',
    source: 'ai',
    updated_at: '2026-11-26T00:00:00Z',
  })
})

describe('standalone journal UI', () => {
  it('renders Jurnal title, compact balance tooltip, and settings drawer without AI tab', async () => {
    wrap(<ManualJournalPage />)
    expect(await screen.findByLabelText('Balance Akun mandiri')).toHaveTextContent('1.012,3456')
    expect(screen.getByRole('heading', { name: 'Jurnal' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Info balance Akun mandiri' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Modal awal \+ deposit/)

    fireEvent.click(screen.getByRole('button', { name: 'Pengaturan jurnal' }))
    expect(screen.getByText('Pengaturan jurnal')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^AI$/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Modal' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'CSV' })).toBeInTheDocument()
  })

  it('opens focused 1-page Buat jurnal baru drawer directly without tabs on onboarding and from switcher', async () => {
    vi.mocked(journalApi.accounts).mockResolvedValue({ data: [] })
    const created: JournalAccount = { ...account, id: 'a-new', name: 'Scalping Gold' }
    const saveAccount = vi.spyOn(journalApi, 'saveAccount').mockResolvedValue(created)

    wrap(<ManualJournalPage />)
    expect(await screen.findByRole('button', { name: 'Buat jurnal' })).toBeInTheDocument()
    expect(journalApi.stats).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Buat jurnal' }))
    const dialog = await screen.findByRole('dialog', { name: 'Buat jurnal baru' })
    expect(within(dialog).queryByRole('button', { name: 'CSV' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Modal' })).not.toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText('Nama jurnal'), {
      target: { value: 'Scalping Gold' },
    })
    fireEvent.change(within(dialog).getByLabelText('Modal awal'), { target: { value: '500' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Buat jurnal' }))

    await waitFor(() =>
      expect(saveAccount).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Scalping Gold', initial_capital: '500', currency: 'USD' }),
        undefined,
      ),
    )
  })

  it('blocks account form controls during a delayed save and preserves existing checklist on edit', async () => {
    const other = { ...account, id: 'a2', name: 'Akun kedua' }
    let finish!: (value: JournalAccount) => void
    const save = vi.spyOn(journalApi, 'saveAccount').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    wrap(<AccountsPanel accounts={[account, other]} />)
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
      expect.objectContaining({ name: 'Draft pertama', checklist: account.checklist }),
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

      wrap(<CapitalPanel accounts={[account, { ...account, id: 'a2', name: 'Akun kedua' }]} />)
      const row = (await screen.findByText('Modal pertama')).closest('li')!
      fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
      fireEvent.change(screen.getByLabelText('Nominal (USD)'), { target: { value: '150' } })

      if (operation === 'save') {
        fireEvent.click(screen.getByRole('button', { name: 'Simpan perubahan' }))
      } else {
        fireEvent.click(within(row).getByRole('button', { name: 'Hapus' }))
        fireEvent.click(within(row).getByRole('button', { name: 'Yakin?' }))
      }

      await waitFor(() => expect(operation === 'save' ? save : remove).toHaveBeenCalledOnce())
      expect(screen.getByLabelText('Jurnal')).toBeDisabled()
      expect(screen.getByLabelText('Nominal (USD)')).toBeDisabled()

      await act(async () => {
        finish()
      })
      await waitFor(() => expect(screen.getByLabelText('Jurnal')).toBeEnabled())
      fireEvent.click(
        within(screen.getByText('Modal kedua').closest('li')!).getByRole('button', {
          name: 'Edit',
        }),
      )
      expect(screen.getByLabelText('Nominal (USD)')).toHaveValue('200')
    },
  )

  it('locks account controls while archiving and deletes a journal via inline confirmation', async () => {
    let finish!: () => void
    const archive = vi.spyOn(journalApi, 'archiveAccount').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const view = wrap(<AccountsPanel accounts={[account]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Arsipkan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yakin arsip?' }))
    await waitFor(() => expect(archive).toHaveBeenCalledOnce())
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Jurnal baru' })).toBeDisabled()
    await act(async () => {
      finish()
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled())
    view.unmount()

    const del = vi.spyOn(journalApi, 'deleteAccount').mockResolvedValue(undefined)
    wrap(<AccountsPanel accounts={[account]} />)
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

  it('switches workspace tabs and shares streamlined filters across table, analytics, and stats', async () => {
    wrap(<ManualJournalPage />)
    expect(await screen.findByText('Performa positif dari 1 trade tercatat.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Tabel$/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Buka XAUUSD$/ }))
    expect(await screen.findByText(/Kembali ke Jurnal/)).toBeInTheDocument()
    expect(screen.getByText('Screenshot chart')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: /Kembali ke Jurnal/i }))
    expect(await screen.findByRole('button', { name: /^Filter/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }))
    fireEvent.click(screen.getByLabelText('Status'))
    fireEvent.click(screen.getByRole('option', { name: 'Selesai' }))
    await waitFor(() =>
      expect(journalApi.stats).toHaveBeenLastCalledWith(
        expect.objectContaining({ account_id: 'a1', status: 'closed' }),
        expect.any(AbortSignal),
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: /^Analitik$/ }))
    expect(await screen.findByText('Sampel masih kecil.')).toBeInTheDocument()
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

  it('uses single Reason field (no Tambah reason), multi-screenshot live preview + pre-save lightbox, and direct add on empty calendar day', async () => {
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
    expect(await screen.findByText('Performa positif dari 1 trade tercatat.')).toBeInTheDocument()

    // Header pakai label "Catat trade", dan di tab Tabel tidak dobel tombol di action bar
    fireEvent.click(screen.getByRole('button', { name: /^Tabel$/ }))
    const addButtons = screen.getAllByRole('button', { name: /Catat trade/i })
    expect(addButtons).toHaveLength(1)
    fireEvent.click(addButtons[0]!)

    const formDialog = await screen.findByRole('dialog', { name: 'Catat trade baru' })
    expect(within(formDialog).queryByRole('button', { name: /Tambah reason/i })).not.toBeInTheDocument()

    fireEvent.change(within(formDialog).getByLabelText('Pair'), { target: { value: 'xauusd' } })
    fireEvent.change(within(formDialog).getByLabelText('Risiko (USD)'), {
      target: { value: '50' },
    })
    fireEvent.change(within(formDialog).getByLabelText('Entry'), { target: { value: '2650' } })
    fireEvent.change(within(formDialog).getByLabelText('SL'), { target: { value: '2640' } })
    fireEvent.change(within(formDialog).getByLabelText('TP'), { target: { value: '2680' } })
    fireEvent.click(within(formDialog).getByRole('button', { name: 'tp' }))
    expect(within(formDialog).getByText(/\+3\.00R/)).toBeInTheDocument()

    // Isi 1 Reason + 1 URL referensi + upload multiple screenshots & uji lightbox sebelum simpan
    fireEvent.change(within(formDialog).getByLabelText('Alasan entry (opsional)'), {
      target: { value: 'BOS M15 konfirmasi' },
    })
    fireEvent.change(within(formDialog).getByLabelText('Link chart TradingView (opsional)'), {
      target: { value: 'https://www.tradingview.com/x/xyz/' },
    })
    const chartInput = within(formDialog).getByLabelText('Unggah gambar chart')
    fireEvent.change(chartInput, {
      target: {
        files: [
          new File(['png1'], 'setup-h1.png', { type: 'image/png' }),
          new File(['png2'], 'entry-m15.png', { type: 'image/png' }),
        ],
      },
    })

    // Live preview & lightbox sebelum simpan
    expect(within(formDialog).getByText(/2 file/)).toBeInTheDocument()
    fireEvent.click(within(formDialog).getByRole('button', { name: /Lihat pratinjau setup-h1\.png/i }))
    expect(await screen.findByRole('dialog', { name: /Pratinjau setup-h1\.png/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tutup pratinjau' }))

    fireEvent.click(within(formDialog).getByRole('button', { name: 'Simpan trade' }))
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
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // Klik tanggal kosong di Kalender langsung membuka Drawer Catat trade baru
    fireEvent.click(screen.getByRole('button', { name: /^Kalender$/ }))
    const emptyDayButton = screen
      .getAllByRole('button')
      .find((btn) => /WIB, 0 trade/.test(btn.getAttribute('aria-label') ?? ''))
    expect(emptyDayButton).toBeTruthy()
    fireEvent.click(emptyDayButton!)
    expect(await screen.findByRole('dialog', { name: 'Catat trade baru' })).toBeInTheDocument()
  })

  it('prevents duplicate trade creation when retrying after a failed screenshot upload', async () => {
    const save = vi.spyOn(journalApi, 'saveEntry').mockImplementation(async (input, id) => ({
      ...emptyTrade(input.account_id),
      ...input,
      id: id ?? 't-once',
      created_at: '2026-11-27T05:00:00Z',
    }))
    const upload = vi
      .spyOn(journalApi, 'uploadScreenshot')
      .mockRejectedValueOnce(new Error('Koneksi terputus'))
      .mockResolvedValueOnce({
        id: 'shot-ok',
        entry_id: 't-once',
        file_name: 'chart.png',
        mime_type: 'image/png',
        size_bytes: 1000,
      })

    wrap(<ManualJournalPage />)
    expect(await screen.findByText('Performa positif dari 1 trade tercatat.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Catat trade/i }))

    const dialog = await screen.findByRole('dialog', { name: 'Catat trade baru' })
    fireEvent.change(within(dialog).getByLabelText('Pair'), { target: { value: 'EURUSD' } })
    fireEvent.change(within(dialog).getByLabelText('Unggah gambar chart'), {
      target: { files: [new File(['png'], 'chart.png', { type: 'image/png' })] },
    })

    // Simpan pertama: entry dibuat (id: undefined -> t-once), upload gagal
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan trade' }))
    expect(await within(dialog).findByText(/Koneksi terputus/)).toBeInTheDocument()
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ asset: 'EURUSD' }), undefined)

    // Simpan kedua (retry): harus update id 't-once' bukan create baru!
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan perubahan' }))
    await waitFor(() =>
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ asset: 'EURUSD' }), 't-once'),
    )
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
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

  it('renders full-page mobile subpages (no Drawer dialog) for Catat trade, Buat jurnal, Pengaturan, and Detail edit at 375px', async () => {
    const prevWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 375 })
    try {
      wrap(<ManualJournalPage />)
      expect(await screen.findByText('Performa positif dari 1 trade tercatat.')).toBeInTheDocument()

      // Workspace tabs di mobile memakai MobileSegmentedTabs (role="tab")
      expect(screen.getByRole('tab', { name: 'Kalender' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Tabel' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Analitik' })).toBeInTheDocument()

      // 1. Catat trade membuka subpage penuh, bukan Drawer dialog
      fireEvent.click(screen.getByRole('button', { name: /Catat trade/i }))
      expect(screen.getByRole('heading', { name: 'Catat trade baru' })).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Kembali ke Jurnal' }))
      expect(await screen.findByRole('heading', { name: 'Jurnal' })).toBeInTheDocument()

      // 2. Pengaturan jurnal membuka subpage penuh + transisi langsung ke Buat jurnal tanpa nested drawer
      fireEvent.click(screen.getByRole('button', { name: 'Pengaturan jurnal' }))
      expect(screen.getByRole('heading', { name: 'Pengaturan jurnal' })).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Jurnal' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Modal' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'CSV' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /Jurnal baru/i }))
      expect(screen.getByRole('heading', { name: 'Buat jurnal baru' })).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Kembali ke Jurnal' }))

      // 3. Edit dari halaman Detail Trade membuka subpage penuh di mobile
      fireEvent.click(screen.getByRole('tab', { name: 'Tabel' }))
      fireEvent.click(screen.getByRole('button', { name: /^XAUUSD/i }))
      expect(await screen.findByText(/Kembali ke Jurnal/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
      expect(screen.getByRole('heading', { name: 'Edit catatan trade' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Kembali ke Detail Trade' })).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: prevWidth,
      })
    }
  })

  it('shows populated calendar day trades inline below calendar on mobile without Modal dialog', async () => {
    const prevWidth = window.innerWidth
    const prevScroll = HTMLElement.prototype.scrollIntoView
    const scrollSpy = vi.fn()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 375 })
    HTMLElement.prototype.scrollIntoView = scrollSpy
    try {
      wrap(
        <CalendarView
          trades={[trade]}
          month="2026-11"
          accounts={[account]}
          currency="USD"
          accountId="a1"
          calendar={stats.calendar}
          onMonth={vi.fn()}
          onSelect={vi.fn()}
          onAddDay={vi.fn()}
          onEditTrade={vi.fn()}
          onQuickSave={vi.fn(async () => trade)}
          onDeleteRow={vi.fn(async () => {})}
        />,
      )

      const dayBtn = screen.getByRole('button', { name: /2026-11-26 WIB, 1 trade/i })
      fireEvent.click(dayBtn)

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      const inlineSection = screen.getByRole('region', { name: 'Trade tanggal 2026-11-26' })
      expect(within(inlineSection).getAllByText('XAUUSD').length).toBeGreaterThan(0)
      await waitFor(() =>
        expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' }),
      )

      fireEvent.click(within(inlineSection).getByRole('button', { name: 'Tutup daftar tanggal' }))
      expect(screen.queryByRole('region', { name: 'Trade tanggal 2026-11-26' })).not.toBeInTheDocument()
    } finally {
      HTMLElement.prototype.scrollIntoView = prevScroll
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: prevWidth,
      })
    }
  })
})
