import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import PositionsPage from '@/pages/PositionsPage'
import { accountApi, tradingApi } from '@/lib/api'
import { queryKeys } from '@/lib/queries'
import { request } from '@/lib/http'

vi.mock('@/lib/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/http')>()),
  request: vi.fn(),
}))
import type { JournalResponse } from '@/types/api'

/**
 * Tes ini mengunci perilaku filter halaman jurnal.
 *
 * Yang ingin dijaga: tanggal bukan sekadar pilihan ekspor. Sebelumnya tanggal
 * hanya ada di bagian bawah dan tidak menyaring daftar, sehingga pengguna
 * mengira daftarnya sudah tersaring padahal hanya berkas CSV yang berubah.
 */

function jurnalKosong(): JournalResponse {
  return {
    positions: [],
    skipped: [],
    skipped_meta: { page: 1, per_page: 100, total: 0, total_pages: 0, has_more: false },
    stats: {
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
    },
    filters: {},
  }
}

function bungkus() {
  vi.spyOn(accountApi, 'list').mockResolvedValue([])
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PositionsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Filter jurnal eksekusi', () => {
  it('mengirim periode hari saat pengguna belum memilih tanggal', async () => {
    const journal = vi.spyOn(tradingApi, 'journal').mockResolvedValue(jurnalKosong())

    bungkus()

    await waitFor(() => expect(journal).toHaveBeenCalled())
    const kiriman = journal.mock.calls[0]?.[0]
    expect(kiriman?.days).toBe(30)
    expect(kiriman?.from).toBeUndefined()
    expect(kiriman?.to).toBeUndefined()
  })

  it('menyaring daftar memakai rentang tanggal lewat DateRangePicker di panel Filter', async () => {
    const journal = vi.spyOn(tradingApi, 'journal').mockResolvedValue(jurnalKosong())
    const pengguna = userEvent.setup()

    bungkus()
    await waitFor(() => expect(journal).toHaveBeenCalled())

    await pengguna.click(screen.getByRole('button', { name: /^Filter/i }))
    await pengguna.click(screen.getByLabelText('Rentang tanggal'))
    const dayBtns = screen.getByRole('dialog', { name: /Pilih rentang tanggal/i }).querySelectorAll('button[data-date]')
    expect(dayBtns.length).toBeGreaterThan(5)
    const firstDate = dayBtns[0]!.getAttribute('data-date')!
    const thirdDate = dayBtns[2]!.getAttribute('data-date')!
    await pengguna.click(dayBtns[0]!)
    await pengguna.click(dayBtns[2]!)

    // Permintaan berikutnya harus membawa rentang tanggal, bukan `days`.
    await waitFor(() => {
      const terakhir = journal.mock.calls[journal.mock.calls.length - 1]?.[0]
      expect(terakhir?.from).toBe(firstDate)
      expect(terakhir?.to).toBe(thirdDate)
      expect(terakhir?.days).toBeUndefined()
    })
  })

  it('menampilkan dropdown akun broker di luar dan menyembunyikan filter lanjutan hingga tombol Filter diklik', async () => {
    vi.spyOn(tradingApi, 'journal').mockResolvedValue(jurnalKosong())
    const pengguna = userEvent.setup()

    bungkus()

    expect(await screen.findByLabelText('Akun Trading')).toBeInTheDocument()
    expect(screen.queryByLabelText('Rentang tanggal')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Export CSV/i })).not.toBeInTheDocument()

    await pengguna.click(screen.getByRole('button', { name: /^Filter/i }))
    expect(screen.getByLabelText('Rentang tanggal')).toBeInTheDocument()
    const cycleSelect = screen.getByLabelText('Cycle')
    expect(cycleSelect).toBeDisabled()
    expect(cycleSelect).toHaveTextContent('Pilih metode')
  })

  it('filter Cycle aktif sesuai Metode dan mereset saat Metode berubah', async () => {
    const journal = vi.spyOn(tradingApi, 'journal').mockResolvedValue(jurnalKosong())
    const pengguna = userEvent.setup()

    bungkus()
    await waitFor(() => expect(journal).toHaveBeenCalled())

    await pengguna.click(screen.getByRole('button', { name: /^Filter/i }))
    expect(screen.getByLabelText('Cycle')).toBeDisabled()

    await pengguna.click(screen.getByLabelText('Metode'))
    await pengguna.click(screen.getByRole('option', { name: 'ILA 2.0' }))
    expect(screen.getByLabelText('Cycle')).not.toBeDisabled()

    await pengguna.click(screen.getByLabelText('Cycle'))
    await pengguna.click(screen.getByRole('option', { name: /Daily \(H4 → M15\)/ }))

    await waitFor(() => {
      const terakhir = journal.mock.calls[journal.mock.calls.length - 1]?.[0]
      expect(terakhir?.strategy).toBe('ila-2.0')
      expect(terakhir?.htf).toBe('H4')
      expect(terakhir?.ltf).toBe('M15')
    })

    // Ubah metode -> cycle harus reset
    await pengguna.click(screen.getByLabelText('Metode'))
    await pengguna.click(screen.getByRole('option', { name: 'ILA 3.0' }))
    await waitFor(() => {
      const terakhir = journal.mock.calls[journal.mock.calls.length - 1]?.[0]
      expect(terakhir?.strategy).toBe('ila-3.0')
      expect(terakhir?.htf).toBeUndefined()
      expect(terakhir?.ltf).toBeUndefined()
    })
  })

  it('reset filter mengembalikan periode dan mengosongkan rentang tanggal', async () => {
    const journal = vi.spyOn(tradingApi, 'journal').mockResolvedValue(jurnalKosong())
    const pengguna = userEvent.setup()

    bungkus()
    await waitFor(() => expect(journal).toHaveBeenCalled())

    await pengguna.click(screen.getByRole('button', { name: /^Filter/i }))
    await pengguna.click(screen.getByLabelText('Rentang tanggal'))
    const dayBtns = screen.getByRole('dialog', { name: /Pilih rentang tanggal/i }).querySelectorAll('button[data-date]')
    await pengguna.click(dayBtns[0]!)
    await pengguna.click(screen.getByRole('button', { name: 'Selesai' }))

    await pengguna.click(screen.getByRole('button', { name: /Reset filter/i }))

    await waitFor(() => {
      const terakhir = journal.mock.calls[journal.mock.calls.length - 1]?.[0]
      expect(terakhir?.days).toBe(30)
      expect(terakhir?.from).toBeUndefined()
      expect(terakhir?.to).toBeUndefined()
    })
    expect(screen.getByLabelText('Rentang tanggal')).toHaveTextContent('Pilih rentang tanggal')
  })

  it('mengirim nomor halaman saat pengguna membuka halaman berikutnya', async () => {
    const journal = vi.spyOn(tradingApi, 'journal').mockResolvedValue({
      ...jurnalKosong(),
      skipped_meta: { page: 1, per_page: 100, total: 250, total_pages: 3, has_more: true },
    })
    const pengguna = userEvent.setup()

    bungkus()
    await waitFor(() => expect(journal).toHaveBeenCalled())

    // Buka tab "Tidak Tereksekusi" tempat pagination berada.
    await pengguna.click(screen.getByRole('tab', { name: /Tidak Tereksekusi/i }))
    await pengguna.click(await screen.findByRole('button', { name: 'Halaman berikutnya' }))

    await waitFor(() => {
      const terakhir = journal.mock.calls[journal.mock.calls.length - 1]?.[0]
      expect(terakhir?.skippedPage).toBe(2)
    })
  })

  it('filter simulasi dikirim server-side, reset halaman, dan mempertahankan pilihan lain', async () => {
    const journal = vi.spyOn(tradingApi, 'journal').mockImplementation(async (params) => ({
      ...jurnalKosong(),
      filters: { eval_status: params.evalStatus },
      skipped_meta: {
        page: params.skippedPage ?? 1,
        per_page: params.skippedLimit ?? 20,
        total: params.evalStatus ? 7 : 250,
        total_pages: params.evalStatus ? 1 : 13,
        has_more: !params.evalStatus,
      },
    }))
    const pengguna = userEvent.setup()
    const pilihOpsi = async (el: HTMLElement, namaOpsi: string | RegExp) => {
      await pengguna.click(el)
      await pengguna.click(screen.getByRole('option', { name: namaOpsi }))
    }
    bungkus()
    await pengguna.click(screen.getByRole('button', { name: /^Filter/i }))
    await pilihOpsi(screen.getByLabelText('Metode'), 'ILA 3.0')
    await pengguna.click(screen.getByLabelText('Rentang tanggal'))
    const dayBtn = screen
      .getByRole('dialog', { name: /Pilih rentang tanggal/i })
      .querySelector('button[data-date]')!
    const pickedDate = dayBtn.getAttribute('data-date')!
    await pengguna.click(dayBtn)
    await pengguna.click(screen.getByRole('button', { name: 'Selesai' }))
    await pengguna.click(screen.getByRole('tab', { name: /Tidak Tereksekusi/i }))
    await pilihOpsi(screen.getByLabelText(/per halaman/i), '50')
    await pengguna.click(await screen.findByRole('button', { name: 'Halaman berikutnya' }))
    await waitFor(() => expect(journal.mock.lastCall?.[0].skippedPage).toBe(2))
    await pilihOpsi(screen.getByLabelText('Status'), 'Sedang berjalan')
    await waitFor(() =>
      expect(journal.mock.lastCall?.[0]).toMatchObject({
        evalStatus: 'RUNNING',
        skippedPage: 1,
        skippedLimit: 50,
        strategy: 'ila-3.0',
        from: pickedDate,
      }),
    )
    expect(screen.getByRole('tab', { name: /Tidak Tereksekusi/i })).toHaveTextContent('7')
    expect(
      screen.getByText('Sinyal entry yang tidak dieksekusi oleh akun. Tidak memengaruhi PnL akun.'),
    ).toBeInTheDocument()
    await pengguna.click(screen.getByRole('tab', { name: /Posisi Aktif/i }))
    await pengguna.click(screen.getByRole('tab', { name: /Tidak Tereksekusi/i }))
    expect(screen.getByLabelText('Status')).toHaveAttribute('data-value', 'RUNNING')
    for (const [status, label] of [
      ['TP', 'Take Profit'],
      ['SL', 'Stop Loss'],
      ['RUNNING', 'Sedang berjalan'],
      ['', 'Semua status'],
    ] as const) {
      await pilihOpsi(screen.getByLabelText('Status'), label)
      await waitFor(() => expect(journal.mock.lastCall?.[0].evalStatus).toBe(status))
    }
    await pilihOpsi(screen.getByLabelText('Status'), 'Take Profit')
    await pengguna.click(screen.getByRole('button', { name: /Reset filter/i }))
    expect(screen.getByLabelText('Status')).toHaveAttribute('data-value', '')
  })

  it('query key membedakan status dan API mengirim eval_status, blank tanpa filter', async () => {
    expect(queryKeys.journal({ evalStatus: 'TP' })).not.toEqual(
      queryKeys.journal({ evalStatus: 'SL' }),
    )
    await tradingApi.journal({ evalStatus: 'PENDING', skippedPage: 2 })
    expect(request).toHaveBeenLastCalledWith(
      '/journal',
      expect.objectContaining({
        query: expect.objectContaining({ eval_status: 'PENDING', skipped_page: 2 }),
      }),
    )
    await tradingApi.journal({ evalStatus: '' })
    expect(request).toHaveBeenLastCalledWith(
      '/journal',
      expect.objectContaining({
        query: expect.objectContaining({ eval_status: undefined }),
      }),
    )
  })

  it('kembali ke halaman pertama saat filter diganti', async () => {
    const journal = vi.spyOn(tradingApi, 'journal').mockResolvedValue({
      ...jurnalKosong(),
      skipped_meta: { page: 1, per_page: 100, total: 250, total_pages: 3, has_more: true },
    })
    const pengguna = userEvent.setup()

    bungkus()
    await waitFor(() => expect(journal).toHaveBeenCalled())

    await pengguna.click(screen.getByRole('tab', { name: /Tidak Tereksekusi/i }))
    await pengguna.click(await screen.findByRole('button', { name: '3' }))
    await waitFor(() => {
      const terakhir = journal.mock.calls[journal.mock.calls.length - 1]?.[0]
      expect(terakhir?.skippedPage).toBe(3)
    })

    // Mengganti metode harus mengembalikan ke halaman 1.
    await pengguna.click(screen.getByRole('button', { name: /^Filter/i }))
    await pengguna.click(screen.getByLabelText('Metode'))
    await pengguna.click(screen.getByRole('option', { name: 'ILA 3.0' }))
    await waitFor(() => {
      const terakhir = journal.mock.calls[journal.mock.calls.length - 1]?.[0]
      expect(terakhir?.skippedPage).toBe(1)
      expect(terakhir?.strategy).toBe('ila-3.0')
    })
  })

  it('menyaring posisi berdasarkan akun broker yang dipilih dari dropdown', async () => {
    const journal = vi.spyOn(tradingApi, 'journal').mockResolvedValue(jurnalKosong())
    const pengguna = userEvent.setup()

    vi.spyOn(accountApi, 'list').mockResolvedValue([
      {
        id: 'acc-a',
        broker_type: 'matchtrader',
        label: 'Akun A',
        external_account_id: '1001',
        mode: 'auto',
        risk_mode: 'percent',
        risk_percent: 1,
        lot_size: 0.01,
        is_active: true,
        is_frozen: false,
        is_dry_run: true,
        has_credential: true,
        last_verified_at: null,
        last_error: '',
        connected: true,
        balance: 10000,
        equity: 10000,
        free_margin: 10000,
        last_synced_at: null,
      },
      {
        id: 'acc-b',
        broker_type: 'ctrader',
        label: 'Akun B',
        external_account_id: '2002',
        mode: 'auto',
        risk_mode: 'percent',
        risk_percent: 1,
        lot_size: 0.01,
        is_active: true,
        is_frozen: false,
        is_dry_run: false,
        has_credential: true,
        last_verified_at: null,
        last_error: '',
        connected: true,
        balance: 5000,
        equity: 5000,
        free_margin: 5000,
        last_synced_at: null,
      },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PositionsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const select = screen.getAllByLabelText('Akun Trading')[0]!
    await waitFor(async () => {
      if (select.getAttribute('aria-expanded') !== 'true') {
        await pengguna.click(select)
      }
      expect(screen.getByRole('option', { name: /Akun A/ })).toBeInTheDocument()
    })
    await pengguna.click(screen.getByRole('option', { name: /Akun A/ }))

    await waitFor(() => {
      const terakhir = journal.mock.calls[journal.mock.calls.length - 1]?.[0]
      expect(terakhir?.accountId).toBe('acc-a')
    })
  })
})
