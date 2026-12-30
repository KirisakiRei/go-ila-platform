import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminAuthProvider } from '@/features/admin/AdminAuthProvider'
import AdminDiscordPage from '@/pages/admin/AdminDiscordPage'
import { adminAuthApi } from '@/lib/admin-api'
import { adminSystemApi } from '@/lib/system-api'
import type { DiscordSignalConfig } from '@/types/system'

const SAMPLE_CONFIG: DiscordSignalConfig = {
  enabled: true,
  has_webhook: true,
  webhook_url_masked: 'https://discord.com/api/webhooks/123/****wxyz',
  max_daily_signals: 5,
  sent_today: 2,
  sent_today_by_cycle: { 'H4/M15': 2 },
  today_wib: '2026-12-25',
  symbols: ['XAUUSD'],
  strategies: ['ila-2.0'],
  cycles: ['H4/M15'],
  cycle_limits: { 'H4/M15': 2 },
  feed_sources: ['FOREXCOM'],
  outcome_alert_enabled: false,
  recap_enabled: true,
  recap_hour_wib: 6,
  ai_window_hours: 5,
  ai_window_limit: 200,
  ai_user_window_limit: 30,
  ai_user_cooldown_sec: 15,
  ai_quota_status: {
    bot_active: true,
    window_active: true,
    window_hours: 5,
    window_limit: 200,
    window_used: 29,
    window_remaining: 171,
    user_window_limit: 30,
    user_cooldown_sec: 15,
    active_users: 7,
    window_started_at: '2026-12-25T05:13:00Z',
    window_ends_at: '2026-12-25T10:13:00Z',
    window_ends_wib: '17:13 WIB',
    remaining_seconds: 9000,
  },
  role_sync_enabled: true,
  tier_role_ids: {
    early_access: '1585989428290256977',
    basic: '1585961424872542308',
    plus: '1585961421177364511',
    pioneer: '1544667738411372565',
  },
  last_recap_date: '2026-12-24',
  available_symbols: ['XAUUSD', 'EURUSD'],
  available_feeds: ['FOREXCOM'],
  available_cycles: [{ key: 'H4/M15', label: 'Daily Cycle (H4 / M15)' }],
  recent_broadcasts: [],
}

function renderDiscordPage() {
  vi.spyOn(adminAuthApi, 'me').mockResolvedValue({
    user: { id: 'adm-1', name: 'Admin Uji', email: 'admin@ila.id', role: 'admin' },
    role: { code: 'ops', name: 'Ops', is_superadmin: false },
    permissions: ['system.settings'],
  })
  vi.spyOn(adminSystemApi, 'discordConfig').mockResolvedValue(SAMPLE_CONFIG)
  const broadcastsSpy = vi.spyOn(adminSystemApi, 'discordBroadcasts').mockResolvedValue({
    data: [
      {
        id: 'b1',
        signal_id: 'sig-1',
        symbol: 'XAUUSD',
        feed_source: 'FOREXCOM',
        strategy_version: 'ila-2.0',
        htf: 'H4',
        ltf: 'M15',
        direction: 'BUY',
        entry_price: 2650,
        stop_loss: 2640,
        take_profit: 2670,
        risk_reward: 2,
        sent_date: '2026-12-25',
        sent_at: '2026-12-25T07:00:00Z',
        eval_status: 'TP',
        eval_r_lower: 2,
      },
    ],
    meta: { page: 1, current_page: 1, per_page: 10, total: 15, total_items: 15, total_pages: 2 },
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/admin/discord']}>
        <AdminAuthProvider>
          <Routes>
            <Route path="/admin/discord" element={<AdminDiscordPage />} />
          </Routes>
        </AdminAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { broadcastsSpy }
}

describe('AdminDiscordPage — 3 Zona & Paginasi Riwayat', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menampilkan status live ILA AI di zona atas, tab pengaturan, sticky save bar kondisional, dan paginasi riwayat', async () => {
    const { broadcastsSpy } = renderDiscordPage()

    // Zona 1: Live Status Strip (Sinyal + ILA AI quota)
    expect(await screen.findByText('Siaran Sinyal Hari Ini')).toBeInTheDocument()
    expect(screen.getByText('Kuota Sesi ILA AI')).toBeInTheDocument()
    expect(screen.getByText('29 / 200')).toBeInTheDocument()
    expect(screen.getByText(/7 user/)).toBeInTheDocument()

    // Sticky bar tidak tampil saat form bersih
    expect(screen.queryByRole('button', { name: /Simpan Pengaturan/i })).not.toBeInTheDocument()

    // Zona 2: Pindah ke tab Kuota ILA AI dan ubah nilai -> sticky bar muncul
    fireEvent.click(screen.getByRole('tab', { name: 'Kuota ILA AI' }))
    const limitInput = screen.getByLabelText(/Kuota Channel per Sesi/i)
    fireEvent.change(limitInput, { target: { value: '250' } })
    expect(screen.getByRole('button', { name: /Simpan Pengaturan/i })).toBeInTheDocument()

    // Batalkan perubahan -> sticky bar kembali hilang
    fireEvent.click(screen.getByRole('button', { name: /Batalkan/i }))
    expect(screen.queryByRole('button', { name: /Simpan Pengaturan/i })).not.toBeInTheDocument()

    // Zona 3: Riwayat kiriman terpaginasi + filter pair
    expect(await screen.findByText('TP +2.0R')).toBeInTheDocument()
    expect(broadcastsSpy).toHaveBeenCalledWith({
      page: 1,
      per_page: 10,
      symbol: '',
      status: '',
    })

    fireEvent.click(screen.getByLabelText('Filter pair riwayat siaran'))
    fireEvent.click(screen.getByRole('option', { name: 'XAUUSD' }))
    await waitFor(() => {
      expect(broadcastsSpy).toHaveBeenCalledWith({
        page: 1,
        per_page: 10,
        symbol: 'XAUUSD',
        status: '',
      })
    })
  })

  it('mengelola tab Role Tier dan menjalankan sinkronisasi massal via konfirmasi modal', async () => {
    const syncSpy = vi.spyOn(adminSystemApi, 'syncDiscordRoles').mockResolvedValue({
      total_linked: 12,
      synced: 10,
      updated: 4,
      skipped_not_member: 2,
      failed: 0,
    })

    renderDiscordPage()
    expect(await screen.findByText('Siaran Sinyal Hari Ini')).toBeInTheDocument()

    // Pindah ke tab Role Tier dan pastikan nilai Role ID tampil
    fireEvent.click(screen.getByRole('tab', { name: 'Role Tier' }))
    const earlyInput = screen.getByLabelText('Role ID Early Access') as HTMLInputElement
    expect(earlyInput.value).toBe('1585989428290256977')
    const plusInput = screen.getByLabelText('Role ID Tier Plus') as HTMLInputElement
    expect(plusInput.value).toBe('1585961421177364511')

    // Klik Sinkronkan Semua Member -> konfirmasi di modal -> laporan muncul
    fireEvent.click(screen.getByRole('button', { name: /Sinkronkan Semua Member/i }))
    expect(screen.getByText('Sinkronkan Role Semua Member Tertaut?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mulai Sinkronisasi' }))

    await waitFor(() => {
      expect(syncSpy).toHaveBeenCalledTimes(1)
    })
    expect(
      await screen.findByText(/12 akun tertaut · 10 disinkronkan · 4 diperbarui · 2 belum di server/),
    ).toBeInTheDocument()
  })
})
