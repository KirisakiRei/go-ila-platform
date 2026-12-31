import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { accountFlowApi } from '@/lib/auth-api'
import { strategySwitchApi, timeframeSwitchApi } from '@/lib/api'
import { TourProvider, getTourStorageKey, useTour } from '@/features/tour'
import { PengaturanPairModal } from '@/features/signals/components/PengaturanPairModal'

function TourTriggerButton() {
  const { startTour } = useTour()
  return (
    <button type="button" onClick={startTour}>
      Buka Tour
    </button>
  )
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

describe('TourProvider & TourOverlay', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('auto-mulai untuk user baru, bisa dinavigasi, dan menyimpan status skip ke localStorage', async () => {
    vi.spyOn(accountFlowApi, 'onboarding').mockResolvedValue({
      done: false,
      step: 1,
      total_steps: 5,
      steps: ['verifikasi_email', 'hubungkan_broker'],
      email_verified: false,
      has_broker: false,
      telegram_linked: false,
      next_action: 'verifikasi_email',
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <TourProvider userId="user-new-1">
            <div data-tour="signals-watchlist">Watchlist</div>
            <TourTriggerButton />
          </TourProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Tunggu auto-trigger 700ms
    await waitFor(
      () => {
        expect(screen.getByText('Selamat Datang di ILA Platform')).toBeInTheDocument()
      },
      { timeout: 2000 },
    )

    // Lanjut ke langkah 2 (Watchlist)
    fireEvent.click(screen.getByRole('button', { name: /Mulai Tour/i }))
    expect(await screen.findByText('Tambah Pair di Watchlist')).toBeInTheDocument()
    expect(screen.getByText('Langkah 1 · Watchlist')).toBeInTheDocument()

    // Kembali ke langkah 1 lalu lewati
    fireEvent.click(screen.getByRole('button', { name: /Kembali/i }))
    expect(await screen.findByText('Selamat Datang di ILA Platform')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Lewati$/i }))
    await waitFor(() => {
      expect(screen.queryByText('Selamat Datang di ILA Platform')).not.toBeInTheDocument()
    })
    expect(localStorage.getItem(getTourStorageKey('user-new-1'))).toBe('1')
  })

  it('tidak auto-mulai jika sudah selesai/skip, namun tetap bisa dibuka manual dari tombol ?', async () => {
    localStorage.setItem(getTourStorageKey('user-done-1'), '1')
    vi.spyOn(accountFlowApi, 'onboarding').mockResolvedValue({
      done: false,
      step: 1,
      total_steps: 5,
      steps: ['verifikasi_email'],
      email_verified: false,
      has_broker: false,
      telegram_linked: false,
      next_action: 'verifikasi_email',
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <TourProvider userId="user-done-1">
            <TourTriggerButton />
          </TourProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await act(async () => {
      await new Promise((r) => setTimeout(r, 850))
    })
    expect(screen.queryByText('Selamat Datang di ILA Platform')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Buka Tour' }))
    expect(await screen.findByText('Selamat Datang di ILA Platform')).toBeInTheDocument()
  })
})

describe('PengaturanPairModal mode satu akun', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('hanya menampilkan konfigurasi akun broker yang diminta ketika accountId diberikan', async () => {
    vi.spyOn(strategySwitchApi, 'matrix').mockResolvedValue({
      symbol: 'XAUUSD',
      accounts: [
        {
          account_id: 'acc-1',
          label: 'Akun Utama',
          broker_type: 'matchtrader',
          is_dry_run: false,
          is_active: true,
          strategies: { 'ila-2.0': true, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': false },
        },
        {
          account_id: 'acc-2',
          label: 'Akun Kedua',
          broker_type: 'ctrader',
          is_dry_run: false,
          is_active: true,
          strategies: { 'ila-2.0': true, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': false },
        },
      ],
    })
    vi.spyOn(timeframeSwitchApi, 'matrix').mockResolvedValue({
      symbol: 'XAUUSD',
      auto_allowed: true,
      tersedia: { 'ila-2.0': [{ htf: 'H1', ltf: 'M5', label: 'H1 · M5' }] },
      groups: [
        {
          strategy: 'ila-2.0',
          accounts: [
            {
              account_id: 'acc-1',
              label: 'Akun Utama',
              pair_allowed: true,
              pairs: [{ htf: 'H1', ltf: 'M5', watch: true, auto: false }],
            },
            {
              account_id: 'acc-2',
              label: 'Akun Kedua',
              pair_allowed: true,
              pairs: [{ htf: 'H1', ltf: 'M5', watch: true, auto: true }],
            },
          ],
        },
      ],
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <PengaturanPairModal
          open
          onClose={() => {}}
          symbol="XAUUSD"
          initialStrategy="ila-2.0"
          adaIla3={false}
          accountId="acc-1"
          accountLabel="Akun Utama"
        />
      </QueryClientProvider>,
    )

    expect(screen.getByText('Konfigurasi XAUUSD — Akun Utama')).toBeInTheDocument()
    expect(await screen.findByText('Akun Utama')).toBeInTheDocument()
    expect(screen.queryByText('Akun Kedua')).not.toBeInTheDocument()
  })

  it('menampilkan Mode Pantau tanpa kolom Eksekusi saat user belum punya akun broker', async () => {
    vi.spyOn(strategySwitchApi, 'matrix').mockResolvedValue({
      symbol: 'EURUSD',
      accounts: [
        {
          account_id: 'u:11111111222233334444555555555555',
          label: 'Pantau Radar',
          broker_type: 'watch',
          is_dry_run: false,
          is_active: true,
          strategies: { 'ila-2.0': true, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': false },
        },
      ],
    })
    vi.spyOn(timeframeSwitchApi, 'matrix').mockResolvedValue({
      symbol: 'EURUSD',
      auto_allowed: false,
      tersedia: { 'ila-2.0': [{ htf: 'H4', ltf: 'M15', label: 'H4 · M15' }] },
      groups: [
        {
          strategy: 'ila-2.0',
          accounts: [
            {
              account_id: 'u:11111111222233334444555555555555',
              label: 'Pantau Radar',
              pair_allowed: false,
              pairs: [{ htf: 'H4', ltf: 'M15', watch: false, auto: false }],
            },
          ],
        },
      ],
    })

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <PengaturanPairModal
          open
          onClose={() => {}}
          symbol="EURUSD"
          initialStrategy="ila-2.0"
          adaIla3={false}
        />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Pantau Radar')).toBeInTheDocument()
    expect(screen.getByText('Mode Pantau')).toBeInTheDocument()
    expect(screen.queryByText('Eksekusi')).not.toBeInTheDocument()
    expect(screen.getByText(/Mode pantau tanpa akun trading/i)).toBeInTheDocument()
  })
})
