import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '@/app/AppRoutes'
import { TierLockPanel } from '@/components/ui/tier-lock'
import { QuotaProgressBar, quotaUrgencyLevel } from '@/components/ui/quota-progress'
import { AdminAuthContext, type AdminAuthContextValue } from '@/features/admin/admin-auth-context'
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context'
import { preRegisterApi, publicContentApi } from '@/lib/system-api'
import { resolveAccessMode } from '@/lib/use-invite-only'
import PreLaunchLobbyPage from '@/pages/PreLaunchLobbyPage'
import { SignalsMobileView } from '@/pages/components/SignalsMobileView'
import type { PublicStatus } from '@/types/system'

function mockAuthValue(): AuthContextValue {
  return {
    user: {
      id: 'u-pre-1',
      name: 'Budi Trader',
      username: 'budi',
      email: 'budi@example.com',
      phone: '',
      role: 'user',
      tier: 'free',
      idle_warning: false,
      email_verified_at: '2026-12-24T10:00:00Z',
      created_at: '2026-12-24T10:00:00Z',
      updated_at: '2026-12-24T10:00:00Z',
    },
    isLoading: false,
    isAuthenticated: true,
    signIn: vi.fn(),
    signOut: vi.fn(),
    refreshUser: vi.fn().mockResolvedValue(null),
  }
}

describe('resolveAccessMode & Track A/B UI', () => {
  it('memetakan 3-state access_mode dan fallback invite_only legacy', () => {
    expect(resolveAccessMode(null)).toBe('invite_only')
    expect(
      resolveAccessMode({
        mode: 'normal',
        message: '',
        server_time: '',
        time_pair: { wib: '', ny: '', utc: '' },
        market: { open: true, label: '', next_change: '', next_label: '', next_change_pair: { wib: '', ny: '', utc: '' } },
        invite_only: false,
        access_mode: 'pre_register',
      } as PublicStatus),
    ).toBe('pre_register')
    expect(
      resolveAccessMode({
        mode: 'normal',
        message: '',
        server_time: '',
        time_pair: { wib: '', ny: '', utc: '' },
        market: { open: true, label: '', next_change: '', next_label: '', next_change_pair: { wib: '', ny: '', utc: '' } },
        invite_only: false,
      } as PublicStatus),
    ).toBe('open')
  })

  it('TierLockPanel mengarahkan CTA ke /langganan dengan query paket dan dari', () => {
    render(
      <MemoryRouter>
        <TierLockPanel
          title="Koneksi akun broker terkunci"
          description="Upgrade ke Basic atau Plus untuk menyambungkan MT5."
          targetPlan="basic"
          from="akun"
          ctaLabel="Upgrade ke Basic"
        />
      </MemoryRouter>,
    )

    const link = screen.getByRole('link', { name: /Upgrade ke Basic/i })
    expect(link.getAttribute('href')).toBe('/langganan?paket=basic&dari=akun')
  })

  it('PreLaunchLobbyPage menampilkan pilihan Plus 2 vs 3 akun dan mengirim plan_code yang dipilih saat klaim', async () => {
    const statusSpy = vi.spyOn(preRegisterApi, 'status').mockResolvedValue({
      access_mode: 'pre_register',
      server_time: { wib: '24 Des 2026 17:00 WIB', ny: '', utc: '2026-12-24T10:00:00Z' },
      launch_at: { wib: '01 Jan 2027 00:00 WIB', ny: '', utc: '2026-12-31T17:00:00Z' },
      coupon_configured: true,
      coupon_code: 'LAUNCH2027',
      max_redemptions: 100,
      remaining_quota: 42,
      email_verified: true,
      discord: {
        configured: true,
        linked: true,
        discord_username: 'budi#1234',
        account_age_days: 90,
        is_guild_member: true,
      },
      claimed: false,
      plans: [
        {
          code: 'plus',
          name: 'Plus (2 Akun)',
          max_accounts: 2,
          promo_price_usd_cents: 0,
          renewal_price_usd_cents: 3500,
          interval: 'month',
          eligible: true,
        },
        {
          code: 'plus_3',
          name: 'Plus (3 Akun)',
          max_accounts: 3,
          promo_price_usd_cents: 0,
          renewal_price_usd_cents: 4900,
          interval: 'month',
          eligible: true,
        },
      ],
    })
    const claimSpy = vi.spyOn(preRegisterApi, 'claim').mockResolvedValue({
      already_claimed: false,
      plan_code: 'plus_3',
      plan_name: 'Plus (3 Akun)',
      invoice_number: 'ILA-20261224-0001',
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <AuthContext.Provider value={mockAuthValue()}>
          <MemoryRouter initialEntries={['/lobby']}>
            <PreLaunchLobbyPage />
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>,
    )

    // Kedua opsi Plus 2 & 3 akun muncul sebagai toggle di header offer card
    const opt3 = await screen.findByRole('radio', { name: /3 Akun/i })
    expect(screen.getByLabelText(/Harga normal \$35/i)).toBeTruthy()
    expect(screen.getByText(/2 Akun Trading aktif sekaligus/i)).toBeTruthy()
    expect(screen.getByText(/Sisa 42 slot dari 100/i)).toBeTruthy()

    fireEvent.click(opt3)
    expect(screen.getByLabelText(/Harga normal \$49/i)).toBeTruthy()
    expect(screen.getByText(/3 Akun Trading aktif sekaligus/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Klaim Gratis 1 Bulan/i }))

    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('plus_3')
    })

    statusSpy.mockRestore()
    claimSpy.mockRestore()
  })

  it('PreLaunchLobbyPage menyembunyikan langkah pilih paket saat kupon hanya menargetkan 1 tier', async () => {
    const statusSpy = vi.spyOn(preRegisterApi, 'status').mockResolvedValue({
      access_mode: 'pre_register',
      server_time: { wib: '24 Des 2026 17:00 WIB', ny: '', utc: '2026-12-24T10:00:00Z' },
      launch_at: { wib: '01 Jan 2027 00:00 WIB', ny: '', utc: '2026-12-31T17:00:00Z' },
      coupon_configured: true,
      coupon_code: 'LAUNCH2027',
      max_redemptions: 100,
      remaining_quota: 80,
      email_verified: true,
      discord: {
        configured: true,
        linked: true,
        discord_username: 'budi#1234',
        account_age_days: 90,
        is_guild_member: true,
      },
      claimed: false,
      plans: [
        {
          code: 'plus',
          name: 'Plus (2 Akun)',
          max_accounts: 2,
          promo_price_usd_cents: 0,
          renewal_price_usd_cents: 3500,
          interval: 'month',
          eligible: true,
        },
      ],
    })
    const claimSpy = vi.spyOn(preRegisterApi, 'claim').mockResolvedValue({
      already_claimed: false,
      plan_code: 'plus',
      plan_name: 'Plus (2 Akun)',
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <AuthContext.Provider value={mockAuthValue()}>
          <MemoryRouter initialEntries={['/lobby']}>
            <PreLaunchLobbyPage />
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>,
    )

    const claimBtn = await screen.findByRole('button', { name: /Klaim Gratis 1 Bulan/i })
    expect(screen.queryByRole('radiogroup')).toBeNull()
    const guideLink = screen.getByRole('link', { name: /Baca Panduan Konektor/i })
    expect(guideLink.getAttribute('href')).toMatch(/\/bantuan\/akun-broker$/)
    expect(guideLink.getAttribute('target')).toBe('_blank')

    fireEvent.click(claimBtn)
    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('plus')
    })

    statusSpy.mockRestore()
    claimSpy.mockRestore()
  })

  it('AppRoutes tidak pernah me-mount dashboard saat pre_register ketika user langsung membuka /dashboard', async () => {
    let resolveStatus!: (value: PublicStatus) => void
    const pendingStatus = new Promise<PublicStatus>((resolve) => {
      resolveStatus = resolve
    })
    const publicStatusSpy = vi.spyOn(publicContentApi, 'status').mockReturnValue(pendingStatus)
    const lobbyStatusSpy = vi.spyOn(preRegisterApi, 'status').mockResolvedValue({
      access_mode: 'pre_register',
      server_time: { wib: '2026-12-24 10:00 WIB', ny: '2026-12-23 22:00 EST', utc: '2026-12-24T03:00:00Z' },
      launch_at: { wib: '2027-01-01 00:00 WIB', ny: '2026-12-31 12:00 EST', utc: '2026-12-31T17:00:00Z' },
      coupon_configured: true,
      coupon_code: 'LAUNCH2027',
      max_redemptions: 500,
      remaining_quota: 420,
      email_verified: true,
      discord: {
        configured: true,
        linked: false,
        account_age_days: 0,
        is_guild_member: false,
      },
      claimed: false,
      plans: [],
    })

    const mockAdminAuth: AdminAuthContextValue = {
      admin: null,
      isLoading: false,
      signIn: vi.fn(),
      signOut: vi.fn(),
      refreshPermissions: vi.fn(),
    }

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <AuthContext.Provider value={mockAuthValue()}>
          <AdminAuthContext.Provider value={mockAdminAuth}>
            <MemoryRouter initialEntries={['/dashboard']}>
              <AppRoutes />
            </MemoryRouter>
          </AdminAuthContext.Provider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    )

    // Selama status belum datang, tetap di loading gate — tidak ada sidebar/dashboard yang muncul.
    expect(screen.getByText(/Memuat sesi/i)).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()

    resolveStatus({
      mode: 'normal',
      message: '',
      server_time: '2026-12-24T03:00:00Z',
      time_pair: { wib: '10:00 WIB', ny: '22:00 EST', utc: '03:00 UTC' },
      market: {
        open: true,
        label: 'Pasar buka',
        next_change: '2026-12-24T22:00:00Z',
        next_label: 'Pasar tutup',
        next_change_pair: { wib: '05:00 WIB', ny: '17:00 EST', utc: '22:00 UTC' },
      },
      invite_only: false,
      access_mode: 'pre_register',
      social_links: { discord: '', x: '', telegram: '' },
    })

    // Setelah status masuk sebagai pre_register, langsung mendarat di Lobby tanpa flash dashboard.
    expect(await screen.findByText(/Pre-Register · Gratis 1 Bulan Paket Plus/i)).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()

    publicStatusSpy.mockRestore()
    lobbyStatusSpy.mockRestore()
  })

  it('AppRoutes tetap menahan pendaftar pre_register di Lobby saat ACCESS_MODE dikembalikan ke invite_only', async () => {
    const publicStatusSpy = vi.spyOn(publicContentApi, 'status').mockResolvedValue({
      mode: 'normal',
      message: '',
      server_time: '2026-12-25T03:00:00Z',
      time_pair: { wib: '10:00 WIB', ny: '22:00 EST', utc: '03:00 UTC' },
      market: {
        open: true,
        label: 'Pasar buka',
        next_change: '2026-12-25T22:00:00Z',
        next_label: 'Pasar tutup',
        next_change_pair: { wib: '05:00 WIB', ny: '17:00 EST', utc: '22:00 UTC' },
      },
      invite_only: true,
      access_mode: 'invite_only',
      social_links: { discord: '', x: '', telegram: '' },
    })
    const lobbyStatusSpy = vi.spyOn(preRegisterApi, 'status').mockResolvedValue({
      access_mode: 'invite_only',
      server_time: { wib: '2026-12-25 10:00 WIB', ny: '2026-12-24 22:00 EST', utc: '2026-12-25T03:00:00Z' },
      launch_at: { wib: '2027-01-01 00:00 WIB', ny: '2026-12-31 12:00 EST', utc: '2026-12-31T17:00:00Z' },
      coupon_configured: false,
      max_redemptions: 0,
      remaining_quota: 0,
      email_verified: true,
      discord: {
        configured: true,
        linked: true,
        account_age_days: 100,
        is_guild_member: true,
      },
      claimed: false,
      plans: [],
    })

    const mockAdminAuth: AdminAuthContextValue = {
      admin: null,
      isLoading: false,
      signIn: vi.fn(),
      signOut: vi.fn(),
      refreshPermissions: vi.fn(),
    }

    const baseAuth = mockAuthValue()
    const preRegAuth: AuthContextValue = {
      ...baseAuth,
      user: {
        ...baseAuth.user!,
        registration_source: 'pre_register',
      },
    }

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <AuthContext.Provider value={preRegAuth}>
          <AdminAuthContext.Provider value={mockAdminAuth}>
            <MemoryRouter initialEntries={['/dashboard']}>
              <AppRoutes />
            </MemoryRouter>
          </AdminAuthContext.Provider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    )

    expect(await screen.findByText(/Slot Pre-Register belum dibuka oleh admin/i)).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()

    publicStatusSpy.mockRestore()
    lobbyStatusSpy.mockRestore()
  })

  it('SignalsMobileView menampilkan tab ILA 3.0 terkunci dengan TierLockPanel ke paket Plus', () => {
    const onSelectStrategy = vi.fn()
    render(
      <MemoryRouter>
        <SignalsMobileView
          signals={[]}
          allPairs={['XAUUSD']}
          activePair="XAUUSD"
          onSelectPair={vi.fn()}
          onBackToPairs={vi.fn()}
          isLoading={false}
          isFetching={false}
          refetch={() => Promise.resolve()}
          adaIla3={false}
          ila3UnderDev={false}
          ila3TierLocked={true}
          activeStrategyFilter="ila-3.0"
          onSelectStrategy={onSelectStrategy}
          filteredSignals={[]}
          filteredPositions={[]}
        />
      </MemoryRouter>,
    )

    expect(screen.getByRole('tab', { name: /ILA 3\.0/i })).toBeTruthy()
    expect(screen.getByText(/Strategi ILA 3\.0 tersedia mulai paket Plus/i)).toBeTruthy()
    const cta = screen.getByRole('link', { name: /Upgrade ke Plus/i })
    expect(cta.getAttribute('href')).toBe('/langganan?paket=plus&dari=ila3')
    expect(screen.queryByText(/Chart Setup/i)).toBeNull()
  })

  it('QuotaProgressBar memetakan 4 tingkat urgensi warna dan label sisa slot dengan benar', () => {
    expect(quotaUrgencyLevel(80, 100)).toBe('high')
    expect(quotaUrgencyLevel(40, 100)).toBe('medium')
    expect(quotaUrgencyLevel(20, 100)).toBe('low')
    expect(quotaUrgencyLevel(1, 100)).toBe('critical')
    expect(quotaUrgencyLevel(0, 100)).toBe('critical')

    const { rerender, container } = render(<QuotaProgressBar remaining={1} max={100} />)
    expect(container.querySelector('[data-urgency="critical"]')).toBeTruthy()
    expect(screen.getByText('Sisa 1 slot dari 100')).toBeTruthy()
    expect(screen.getByText('99% terisi')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('99')

    rerender(<QuotaProgressBar remaining={0} max={100} />)
    expect(screen.getByText('Kuota penuh · 0 dari 100 slot')).toBeTruthy()
    expect(screen.getByText('100% terisi')).toBeTruthy()
  })
})
