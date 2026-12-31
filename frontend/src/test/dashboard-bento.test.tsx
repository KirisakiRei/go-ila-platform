import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import {
  buildEquityCurve,
  buildRadarHighlights,
  buildSmoothCurvePath,
  findActionableSignals,
  formatCompactAxisValue,
  labelTahapAwam,
  labelTahapDashboard,
} from '@/features/dashboard/lib/dashboard-metrics'
import { PerformanceCurveCard } from '@/features/dashboard/components/PerformanceCurveCard'
import { RadarPriorityCard } from '@/features/dashboard/components/RadarPriorityCard'
import { DashboardMobileView } from '@/pages/components/DashboardMobileView'
import * as queries from '@/lib/queries'
import { accountFlowApi } from '@/lib/auth-api'
import { publicContentApi } from '@/lib/system-api'
import { AuthContext } from '@/features/auth/auth-context'
import type { BrokerAccount, Position, Signal, Subscription, User } from '@/types/api'

function makePosition(over: Partial<Position> = {}): Position {
  return {
    id: 'pos-1',
    symbol: 'XAUUSD',
    strategy_version: 'ila-2.0',
    direction: 'SELL',
    ticket_number: '1001',
    lot_size: 0.1,
    open_price: 2650,
    stop_loss: 2660,
    take_profit: 2630,
    exit_price: 2630,
    profit_loss: 200,
    outcome_r: 2,
    risk_percent: 1,
    status: 'CLOSED_TP',
    is_dry_run: false,
    opened_at: '2026-11-18T10:00:00Z',
    opened_at_pair: { utc: '', wib: '', ny: '' },
    closed_at: '2026-11-19T12:00:00Z',
    closed_at_pair: { utc: '', wib: '', ny: '' },
    pnl_known: true,
    ...over,
  }
}

function makeSignal(over: Partial<Signal> = {}): Signal {
  return {
    signal_id: 'sig-1',
    symbol: 'XAUUSD',
    strategy_version: 'ila-2.0',
    engine_version: '2.0.0',
    htf: 'H4',
    ltf: 'M15',
    direction: 'SELL',
    status: 'WAIT_LTF_CISD',
    entry_price: 0,
    stop_loss: 0,
    take_profit: 0,
    risk_reward: 2,
    summary: '',
    next_action: '',
    published_at: '2026-11-21T10:00:00Z',
    updated_at: '2026-11-21T11:00:00Z',
    expires_at: '2026-11-21T16:00:00Z',
    ...over,
  } as Signal
}

describe('dashboard-metrics', () => {
  it('menghitung kurva kumulatif R, P/L, win rate, dan max drawdown sesuai periode', () => {
    const now = new Date('2026-11-21T12:00:00Z')
    const positions = [
      makePosition({ id: 'old', closed_at: '2026-10-01T12:00:00Z', profit_loss: 500, outcome_r: 2 }),
      makePosition({ id: 'p1', closed_at: '2026-11-16T10:00:00Z', profit_loss: 200, outcome_r: 2 }),
      makePosition({
        id: 'p2',
        closed_at: '2026-11-18T10:00:00Z',
        profit_loss: -100,
        outcome_r: -1,
        status: 'CLOSED_SL',
      }),
      makePosition({ id: 'open', status: 'OPEN', closed_at: null, pnl_known: false }),
    ]

    const d7 = buildEquityCurve(positions, '7d', now)
    expect(d7.count).toBe(2)
    expect(d7.totalR).toBe(1)
    expect(d7.totalPnL).toBe(100)
    expect(d7.winRate).toBe(50)
    expect(d7.maxDrawdownR).toBe(1)

    const all = buildEquityCurve(positions, 'all', now)
    expect(all.count).toBe(3)
    expect(all.totalR).toBe(3)
  })

  it('mengurutkan Radar Terkini dari terbaru, maks 3 item, dan mengganti yang lama', () => {
    expect(labelTahapDashboard('ila-2.0', 'WAIT_HTF_CANDLE_CLOSE').label).toBe('HTF C2 Closure')
    expect(labelTahapDashboard('ila-2.0', 'WAIT_LTF_CISD').label).toBe('LTF CISD (C3)')
    expect(labelTahapDashboard('ila-2.0', 'READY_TO_ENTRY').label).toBe('Siap Entry')

    const signals = [
      makeSignal({
        signal_id: 's-old',
        symbol: 'XAUUSD',
        strategy_version: 'ila-2.0',
        status: 'WAIT_HTF_SWEEP',
        htf: 'D1',
        ltf: 'H1',
        updated_at: '2026-11-21T08:00:00Z',
      }),
      makeSignal({
        signal_id: 's-1',
        symbol: 'XAUUSD',
        strategy_version: 'ila-2.0',
        status: 'WAIT_LTF_CISD',
        htf: 'H4',
        ltf: 'M15',
        updated_at: '2026-11-21T10:00:00Z',
      }),
      makeSignal({
        signal_id: 's-2',
        symbol: 'XAUUSD',
        strategy_version: 'ila-3.0',
        status: 'WAIT_LTF_CISD',
        htf: 'W',
        ltf: 'H4',
        updated_at: '2026-11-21T11:00:00Z',
      }),
      makeSignal({
        signal_id: 's-3',
        symbol: 'XAUUSD',
        strategy_version: 'ila-2.0',
        status: 'READY_TO_ENTRY',
        htf: 'H1',
        ltf: 'M5',
        direction: 'BUY',
        updated_at: '2026-11-21T12:00:00Z',
      }),
    ]

    const highlights = buildRadarHighlights(signals, ['XAUUSD'])
    expect(highlights).toHaveLength(3)
    expect(highlights.map((h) => h.signal?.signal_id)).toEqual(['s-3', 's-2', 's-1'])
    expect(highlights[0]?.stageLabel).toBe('Siap Entry')
    expect(highlights[0]?.cycleName).toBe('90M Cycle')
    expect(highlights[1]?.strategy).toBe('ila-3.0')
    expect(highlights[2]?.stageLabel).toBe('LTF CISD (C3)')
    expect(highlights[2]?.cycleName).toBe('Daily Cycle')

    const nowBeforeExpiry = Date.parse('2026-11-21T13:00:00Z')
    expect(findActionableSignals(signals, nowBeforeExpiry).map((s) => s.signal_id)).toEqual(['s-3'])

    const nowAfterExpiry = Date.parse('2026-11-21T16:00:00Z')
    expect(findActionableSignals(signals, nowAfterExpiry)).toEqual([])
  })

  it('findActionableSignals menyaring sinyal READY_TO_ENTRY dan OPPORTUNITY yang kedaluwarsa atau tanpa expires_at valid', () => {
    const now = Date.parse('2026-12-31T10:00:00Z')
    const signals: Signal[] = [
      makeSignal({
        signal_id: 'expired-ready',
        status: 'READY_TO_ENTRY',
        expires_at: '2026-12-30T15:59:04Z',
      }),
      makeSignal({
        signal_id: 'expired-opp',
        status: 'OPPORTUNITY',
        expires_at: '2026-12-31T10:00:00Z',
      }),
      makeSignal({
        signal_id: 'invalid-exp',
        status: 'READY_TO_ENTRY',
        expires_at: '',
      }),
      makeSignal({
        signal_id: 'unwatched-ready',
        symbol: 'USTEC',
        strategy_version: 'ila-3.0',
        status: 'READY_TO_ENTRY',
        is_watched: false,
        expires_at: '2026-12-31T10:15:00Z',
      }),
      makeSignal({
        signal_id: 'valid-ready',
        status: 'READY_TO_ENTRY',
        is_watched: true,
        expires_at: '2026-12-31T10:15:00Z',
      }),
    ]

    expect(findActionableSignals(signals, now).map((s) => s.signal_id)).toEqual(['valid-ready'])
  })

  it('buildRadarHighlights mengecualikan sinyal dari strategi/cycle yang tidak dipantau (is_watched=false)', () => {
    const signals: Signal[] = [
      makeSignal({
        signal_id: 'ustec-ila3-off',
        symbol: 'USTEC',
        strategy_version: 'ila-3.0',
        status: 'WAIT_ILA3_CISD',
        htf: 'H4',
        ltf: 'M15',
        is_watched: false,
        updated_at: '2026-12-31T12:00:00Z',
      }),
      makeSignal({
        signal_id: 'ustec-ila2-on',
        symbol: 'USTEC',
        strategy_version: 'ila-2.0',
        status: 'WAIT_LTF_CISD',
        htf: 'H1',
        ltf: 'M5',
        is_watched: true,
        updated_at: '2026-12-31T11:00:00Z',
      }),
    ]

    const highlights = buildRadarHighlights(signals, ['USTEC'])
    expect(highlights.map((h) => h.signal?.signal_id)).toEqual(['ustec-ila2-on'])
  })

  it('buildSmoothCurvePath menghasilkan kurva cubic Bezier halus untuk >= 3 titik', () => {
    const path = buildSmoothCurvePath([
      { x: 0, y: 100 },
      { x: 50, y: 40 },
      { x: 100, y: 130 },
    ])
    expect(path.startsWith('M 0.0 100.0 C ')).toBe(true)
    expect(path).toContain('100.0 130.0')
  })
})

describe('Komponen Dashboard Bento', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('PerformanceCurveCard merender kurva SVG dan berpindah toggle R <-> P/L', () => {
    vi.spyOn(queries, 'usePositions').mockReturnValue({
      data: [
        makePosition({ id: 'p1', closed_at: new Date().toISOString(), profit_loss: 200, outcome_r: 2 }),
      ],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.usePositions>)

    render(
      <MemoryRouter>
        <PerformanceCurveCard />
      </MemoryRouter>,
    )

    expect(screen.getByRole('img', { name: /Kurva performa kumulatif 1 trade/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'P/L' }))
    expect(screen.getByText(/1 trade/i)).toBeInTheDocument()
  })

  it('RadarPriorityCard menampilkan Time Cycle & tahap New ILA 2.0', () => {
    vi.spyOn(queries, 'useSubscriptions').mockReturnValue({
      data: [{ id: 'sub-1', symbol: 'XAUUSD', is_active: true } as Subscription],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useSubscriptions>)

    vi.spyOn(queries, 'useSignals').mockReturnValue({
      data: [makeSignal({ symbol: 'XAUUSD', status: 'WAIT_LTF_CISD', htf: 'H4', ltf: 'M15', direction: 'SELL' })],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useSignals>)

    render(
      <MemoryRouter>
        <RadarPriorityCard />
      </MemoryRouter>,
    )

    expect(screen.getByText('Radar Terkini')).toBeInTheDocument()
    expect(screen.getByText('XAUUSD')).toBeInTheDocument()
    expect(screen.getByText('ILA 2.0')).toBeInTheDocument()
    expect(screen.getByText('LTF CISD (C3)')).toBeInTheDocument()
    expect(screen.getByText(/Daily Cycle/i)).toBeInTheDocument()
    expect(screen.getByText('-CISD')).toBeInTheDocument()
  })

  it('formatCompactAxisValue meringkas nilai besar IDR/USD dan labelTahapAwam ramah pemula', () => {
    expect(formatCompactAxisValue(-15_000_000, 'IDR')).toBe('-15jt')
    expect(formatCompactAxisValue(500_000, 'IDR')).toBe('500rb')
    expect(formatCompactAxisValue(1_250, 'USD')).toBe('1.3k')
    expect(formatCompactAxisValue(420, 'USD')).toBe('420')

    expect(labelTahapAwam(true, 3)).toBe('Siap Entry')
    expect(labelTahapAwam(false, 2)).toBe('Hampir Siap')
    expect(labelTahapAwam(false, 1)).toBe('Menunggu Konfirmasi')
    expect(labelTahapAwam(false, 0)).toBe('Memantau')
  })

  it('RadarPriorityCard mode mobileCompact memakai label awam & maks 3 item', () => {
    vi.spyOn(queries, 'useSubscriptions').mockReturnValue({
      data: [
        { id: 's1', symbol: 'XAUUSD', is_active: true },
        { id: 's2', symbol: 'BTCUSD', is_active: true },
        { id: 's3', symbol: 'EURUSD', is_active: true },
        { id: 's4', symbol: 'GBPUSD', is_active: true },
      ] as Subscription[],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useSubscriptions>)

    vi.spyOn(queries, 'useSignals').mockReturnValue({
      data: [makeSignal({ symbol: 'XAUUSD', status: 'WAIT_LTF_CISD', htf: 'H4', ltf: 'M15', direction: 'SELL' })],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useSignals>)

    render(
      <MemoryRouter>
        <RadarPriorityCard mobileCompact />
      </MemoryRouter>,
    )

    expect(screen.getByText('Radar Terkini')).toBeInTheDocument()
    expect(screen.getByText('Hampir Siap')).toBeInTheDocument()
    expect(screen.getByText('SELL')).toBeInTheDocument()
    expect(screen.getAllByText('ILA 2.0').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('-CISD')).not.toBeInTheDocument()
    expect(screen.queryByText('GBPUSD')).not.toBeInTheDocument()
  })

  it('DashboardMobileView menampilkan nama akun broker pada Posisi Terkini', () => {
    const account = {
      id: 'acc-1',
      label: 'ILA SHOWCASE',
      broker_type: 'mt5',
      mode: 'auto',
      is_active: true,
      is_frozen: false,
      balance: 1000,
      equity: 1000,
      currency: 'USD',
      max_daily_trades: 3,
    } as BrokerAccount

    vi.spyOn(queries, 'usePositions').mockReturnValue({
      data: [
        makePosition({
          id: 'pos-broker-1',
          broker_account_id: 'acc-1',
          symbol: 'XAUUSD',
          direction: 'BUY',
          status: 'CLOSED_SL',
          profit_loss: -5.2,
          outcome_r: -1,
          currency: 'USD',
        }),
      ],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.usePositions>)
    vi.spyOn(queries, 'useSystemStatus').mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useSystemStatus>)
    vi.spyOn(queries, 'useSubscriptions').mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useSubscriptions>)
    vi.spyOn(queries, 'useSignals').mockReturnValue({
      data: [],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useSignals>)
    vi.spyOn(accountFlowApi, 'onboarding').mockResolvedValue({
      done: true,
      email_verified: true,
      has_broker: true,
      strategy_selected: true,
      telegram_linked: true,
      risk_configured: true,
      total_steps: 5,
    } as Awaited<ReturnType<typeof accountFlowApi.onboarding>>)

    vi.spyOn(publicContentApi, 'status').mockResolvedValue({
      market: { state: 'OPEN', label: 'Pasar Buka' },
    } as unknown as Awaited<ReturnType<typeof publicContentApi.status>>)

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <AuthContext.Provider
        value={{
          user: { id: 'u1', tier: 'plus', role: 'user' } as User,
          isAuthenticated: true,
          isLoading: false,
          signIn: vi.fn(),
          signOut: vi.fn(),
          refreshUser: vi.fn().mockResolvedValue(null),
        }}
      >
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <DashboardMobileView
              welcomeName="Ryan"
              accounts={[account]}
              selectedAccount={account}
              onSelectAccount={vi.fn()}
              onOpenOnboarding={vi.fn()}
              showUltimateRiskWarning={false}
              selectedUsedTrades={0}
              selectedMaxTrades={3}
            />
          </MemoryRouter>
        </QueryClientProvider>
      </AuthContext.Provider>,
    )

    // Muncul di selector akun + di item Posisi Terkini
    expect(screen.getAllByText('ILA SHOWCASE').length).toBeGreaterThanOrEqual(2)
    // 4 Kartu KPI kembali tampil di mobile view dan banner kosong sinyal sudah dihapus
    expect(screen.getByText('P/L Hari Ini')).toBeInTheDocument()
    expect(screen.getByText('0,00R')).toBeInTheDocument()
    expect(screen.queryByText('Belum ada sinyal siap entry')).not.toBeInTheDocument()
  })
})
