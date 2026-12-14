import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import AdminSignalsPage from '@/pages/admin/AdminSignalsPage'
import AdminSignalPairDetailPage from '@/pages/admin/AdminSignalPairDetailPage'
import AdminSignalTracePage from '@/pages/admin/AdminSignalTracePage'
import AdminPairsPage from '@/pages/admin/AdminPairsPage'
import { adminAuthApi, adminPairApi, adminSignalApi } from '@/lib/admin-api'
import type {
  AdminPairCatalog,
  AdminSignalItem,
  AdminSignalPairOverview,
  AdminSignalTrace,
} from '@/types/admin'

const NOW_PAIR = {
  utc: '2026-12-14T07:00:00Z',
  wib: '2026-12-14 14:00',
  ny: '2026-12-14 02:00',
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

function mockAdminSession() {
  vi.spyOn(adminAuthApi, 'me').mockResolvedValue({
    user: { id: 'adm-1', name: 'Admin', email: 'admin@rekavia.com', role: 'admin' },
    role: { code: 'superadmin', name: 'Superadmin', is_superadmin: true },
    permissions: ['signal.view', 'signal.trace', 'pair.view', 'pair.manage', 'user.view'],
  })
}

const SAMPLE_SIGNAL: AdminSignalItem = {
  signal_id: 'sig-1',
  symbol: 'XAUUSD',
  feed_source: 'FOREXCOM',
  htf: 'H4',
  ltf: 'M15',
  strategy_version: 'ila-2.0',
  engine_version: 'v2',
  direction: 'BUY',
  entry_price: 2650.5,
  stop_loss: 2642.0,
  take_profit: 2676.0,
  risk_reward: 3.0,
  status: 'WAIT_LTF_CISD',
  summary: '⚡ SETUP BUY: Sweep H4 low • Konfirmasi CISD M15',
  next_action: 'Pantau penutupan candle M15',
  published_at: NOW_PAIR,
  updated_at: NOW_PAIR,
  expires_at: NOW_PAIR,
  recipients: 4,
  executed: 2,
}

const SAMPLE_PAIR_OVERVIEWS: AdminSignalPairOverview[] = [
  {
    symbol: 'XAUUSD',
    feed_source: 'FOREXCOM',
    display_name: 'Gold / US Dollar',
    total_subscribers: 5,
    total_auto_accounts: 3,
    executed_recent: 4,
    cycles: [
      {
        strategy: 'ila-2.0',
        htf: 'H4',
        ltf: 'M15',
        subscriber_count: 5,
        auto_account_count: 3,
        latest_signal: SAMPLE_SIGNAL,
      },
      {
        strategy: 'ila-3.0',
        htf: 'H1',
        ltf: 'M1',
        subscriber_count: 2,
        auto_account_count: 1,
      },
    ],
  },
]

const SAMPLE_TRACE: AdminSignalTrace = {
  signal: SAMPLE_SIGNAL,
  recipients: [
    {
      user_id: 'u-1',
      user_name: 'Budi Santoso',
      user_email: 'budi@example.com',
      broker_account_id: 'acc-uuid-999',
      broker_account_label: 'Exness Utama',
      broker_type: 'mt5',
      status: 'CONSUMED',
      decided_at: NOW_PAIR,
      created_at: NOW_PAIR,
    },
    {
      user_id: 'u-2',
      user_name: 'Siti Aminah',
      user_email: 'siti@example.com',
      status: 'REJECTED',
      reject_reason: 'daily_limit_reached',
      decided_at: NOW_PAIR,
      created_at: NOW_PAIR,
    },
  ],
  events: [
    {
      user_id: 'u-1',
      user_name: 'Budi Santoso',
      user_email: 'budi@example.com',
      from_status: 'WAIT_LTF_CISD',
      to_status: 'CONSUMED',
      reason: 'auto_execute_filled',
      created_at: NOW_PAIR,
    },
  ],
  executions: [
    {
      user_id: 'u-1',
      user_name: 'Budi Santoso',
      user_email: 'budi@example.com',
      broker_account_id: 'acc-uuid-999',
      broker_account_label: 'Exness Utama',
      broker_type: 'mt5',
      status: 'CLAIMED',
      created_at: NOW_PAIR,
    },
  ],
  positions: [
    {
      id: 'pos-1',
      user_id: 'u-1',
      user_name: 'Budi Santoso',
      user_email: 'budi@example.com',
      broker_account_id: 'acc-uuid-999',
      broker_account_label: 'Exness Utama',
      broker_type: 'mt5',
      symbol: 'XAUUSD',
      direction: 'BUY',
      strategy_version: 'ila-2.0',
      status: 'OPEN',
      lot_size: 0.1,
      open_price: 2650.5,
      exit_price: 0,
      profit_loss: 125.5,
      outcome_r: 1.25,
      currency: 'USD',
      is_dry_run: false,
      opened_at: NOW_PAIR,
    },
  ],
}

const SAMPLE_CATALOG: AdminPairCatalog = {
  categories: [
    {
      id: 'cat-fx',
      key: 'forex',
      label: 'Forex',
      sort_order: 1,
      is_enabled: true,
      groups: [
        {
          id: 'grp-major',
          key: 'major',
          label: 'Major Pairs',
          sort_order: 1,
          is_enabled: true,
        },
      ],
      pairs: [
        {
          id: 'pair-eur',
          symbol: 'EURUSD',
          display_name: 'Euro / US Dollar',
          category_id: 'cat-fx',
          category_key: 'forex',
          group_id: 'grp-major',
          group_key: 'major',
          sort_order: 1,
          is_enabled: true,
          feed_source: 'FOREXCOM',
          subscribers: 8,
        },
        {
          id: 'pair-xau',
          symbol: 'XAUUSD',
          display_name: 'Gold / US Dollar',
          category_id: 'cat-fx',
          category_key: 'forex',
          sort_order: 2,
          is_enabled: true,
          feed_source: 'OANDA',
          subscribers: 12,
        },
      ],
    },
  ],
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AdminSignalsPage', () => {
  it('menampilkan Pantauan Pair default, toggle panel filter, dan pagination Log Sinyal berjalan benar', async () => {
    mockAdminSession()
    vi.spyOn(adminSignalApi, 'pairs').mockResolvedValue(SAMPLE_PAIR_OVERVIEWS)
    const listSpy = vi.spyOn(adminSignalApi, 'list').mockImplementation(async (query) => {
      const page = Number(query.page ?? 1)
      return {
        data: [
          {
            ...SAMPLE_SIGNAL,
            signal_id: `sig-page-${page}`,
          },
        ],
        meta: {
          page,
          per_page: Number(query.per_page ?? 20),
          total: 40,
          total_pages: 2,
        },
      }
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/sinyal']}>
          <AdminAuthProvider>
            <Routes>
              <Route path="/admin/sinyal" element={<AdminSignalsPage />} />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Default tampilan Pantauan Pair menampilkan simbol, badge subscriber, dan cycle
    await waitFor(() => {
      expect(screen.getByText('XAUUSD')).toBeTruthy()
    })
    expect(screen.getByTitle('Total user yang memantau pair ini').textContent).toContain('5')
    expect(screen.getByText(/H4 · M15/i)).toBeTruthy()

    // Panel filter tersembunyi secara default, muncul saat klik tombol Filter
    expect(
      screen.queryByText(/Tampilkan juga pair katalog yang belum punya subscriber/i),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Filter/i }))
    expect(
      screen.getByText(/Tampilkan juga pair katalog yang belum punya subscriber/i),
    ).toBeTruthy()

    // Pindah ke mode Log Sinyal -> memanggil API dengan per_page=20
    fireEvent.click(screen.getByRole('button', { name: /Log Sinyal/i }))
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalled()
    })
    expect(listSpy.mock.calls[0]?.[0]).toMatchObject({ page: 1, per_page: 20 })

    // Klik halaman 2 pada pagination
    const nextBtn = await screen.findByRole('button', { name: /Halaman berikutnya|Berikutnya/i })
    fireEvent.click(nextBtn)
    await waitFor(() => {
      const calledPage2 = listSpy.mock.calls.some((call) => Number(call[0]?.page) === 2)
      expect(calledPage2).toBe(true)
    })
  })
})

describe('AdminSignalPairDetailPage', () => {
  it('merender tab ILA 2.0/3.0, badge subscriber, dan menyembunyikan cycle tanpa subscriber sampai dicentang', async () => {
    mockAdminSession()
    vi.spyOn(adminSignalApi, 'pairs').mockResolvedValue(SAMPLE_PAIR_OVERVIEWS)
    vi.spyOn(adminSignalApi, 'list').mockResolvedValue({
      data: [SAMPLE_SIGNAL],
      meta: { page: 1, per_page: 20, total: 1, total_pages: 1 },
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/sinyal/pair/XAUUSD?feed=FOREXCOM']}>
          <AdminAuthProvider>
            <Routes>
              <Route path="/admin/sinyal/pair/:symbol" element={<AdminSignalPairDetailPage />} />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /ILA 2\.0/i })).toBeTruthy()
    })
    expect(screen.getByRole('tab', { name: /ILA 3\.0/i })).toBeTruthy()

    // Cycle aktif (H4 · M15) tampil, sementara cycle 0-subscriber (misal D1 · H1) belum tampil
    expect(screen.getAllByText(/H4 · M15/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/D1 · H1/i)).toBeNull()

    // Centang "Tampilkan cycle tanpa subscriber" -> cycle kosong muncul
    fireEvent.click(screen.getByLabelText(/Tampilkan cycle tanpa subscriber/i))
    await waitFor(() => {
      expect(screen.getAllByText(/D1 · H1/i).length).toBeGreaterThan(0)
    })
  })
})

describe('AdminSignalTracePage', () => {
  it('menampilkan status humanis, tautan user, label akun broker tanpa UUID mentah, dan tab terstruktur', async () => {
    mockAdminSession()
    vi.spyOn(adminSignalApi, 'trace').mockResolvedValue(SAMPLE_TRACE)

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/sinyal/sig-1']}>
          <AdminAuthProvider>
            <Routes>
              <Route path="/admin/sinyal/:id" element={<AdminSignalTracePage />} />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Status sinyal terhumanisasi (bukan WAIT_LTF_CISD mentah)
    await waitFor(() => {
      expect(screen.getAllByText('Menunggu CISD').length).toBeGreaterThan(0)
    })
    expect(screen.queryByText('WAIT_LTF_CISD')).toBeNull()

    // Tab Distribusi: nama user menjadi link ke /admin/pengguna/u-1, akun pakai label broker bukan UUID
    fireEvent.click(screen.getByRole('tab', { name: /Distribusi/i }))
    await waitFor(() => {
      expect(screen.getByText('Budi Santoso')).toBeTruthy()
    })
    const userLink = screen.getByRole('link', { name: /Budi Santoso/i })
    expect(userLink.getAttribute('href')).toBe('/admin/pengguna/u-1')
    expect(screen.getByText('Dieksekusi')).toBeTruthy()
    expect(screen.getByText(/Exness Utama/)).toBeTruthy()
    expect(screen.queryByText('acc-uuid-999')).toBeNull()
    expect(screen.queryByText('CONSUMED')).toBeNull()
    expect(screen.queryByText('daily_limit_reached')).toBeNull()

    // Tab Eksekusi & Posisi: status CLAIMED terhumanisasi jadi "Sedang diproses"
    fireEvent.click(screen.getByRole('tab', { name: /Eksekusi & Posisi/i }))
    await waitFor(() => {
      expect(screen.getByText('Sedang diproses')).toBeTruthy()
    })
    expect(screen.queryByText('CLAIMED')).toBeNull()
  })
})

describe('AdminPairsPage TreeView', () => {
  it('merender TreeView 3 level dengan bucket Tanpa sub-kategori, pencarian auto-expand, dan tombol + Pair prefill', async () => {
    mockAdminSession()
    vi.spyOn(adminPairApi, 'catalog').mockResolvedValue(SAMPLE_CATALOG)

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/admin/pair']}>
          <AdminAuthProvider>
            <Routes>
              <Route path="/admin/pair" element={<AdminPairsPage />} />
            </Routes>
          </AdminAuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Forex')).toBeTruthy()
    })
    expect(screen.getByText('Major Pairs')).toBeTruthy()
    expect(screen.getByText('Tanpa sub-kategori')).toBeTruthy()
    expect(screen.getByText('EURUSD')).toBeTruthy()
    expect(screen.getByText('XAUUSD')).toBeTruthy()

    // Pencarian menyaring pair dan menyembunyikan yang tidak cocok
    const searchInput = screen.getByLabelText('Cari katalog pair')
    fireEvent.change(searchInput, { target: { value: 'EURUSD' } })
    expect(screen.getByText('EURUSD')).toBeTruthy()
    expect(screen.queryByText('XAUUSD')).toBeNull()

    // Bersihkan pencarian
    fireEvent.change(searchInput, { target: { value: '' } })
    expect(screen.getByText('XAUUSD')).toBeTruthy()

    // Klik tombol "+ Pair" pada sub-kategori "Major Pairs" -> modal terbuka dengan kategori & sub-kategori terisi
    const addPairButtons = screen.getAllByRole('button', { name: /^Pair$/i })
    // Tombol kedua ada di baris sub-kategori Major Pairs (pertama di baris kategori Forex)
    fireEvent.click(addPairButtons[1]!)

    await waitFor(() => {
      expect(screen.getByText('Tambah Pair Baru')).toBeTruthy()
    })
    const catSelect = screen.getByLabelText(/^Kategori$/i) as HTMLSelectElement
    const grpSelect = screen.getByLabelText(/^Sub-kategori$/i) as HTMLSelectElement
    expect(catSelect.value).toBe('cat-fx')
    expect(grpSelect.value).toBe('grp-major')
  })
})
