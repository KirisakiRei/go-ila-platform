import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { buildIla2Timeline, formatSignalDetailItems } from '@/features/signals/lib/ila2-progress'
import { buildCycleFilterMap } from '@/features/signals/lib/cycle-filter'
import { mapSignalsToSlots, pilihSlotAwal } from '@/features/signals/lib/signal-slots'
import { CycleSelectorStrip } from '@/features/signals/components/CycleSelectorStrip'
import { PengaturanPairModal } from '@/features/signals/components/PengaturanPairModal'
import { SignalDetail } from '@/features/signals/components/SignalDetail'
import { TimeframeRadarMatrix } from '@/features/signals/components/TimeframeRadarMatrix'
import { Ila2FlowGuide } from '@/features/strategies/components/Ila2FlowGuide'
import { strategySwitchApi, timeframeSwitchApi } from '@/lib/api'
import type { Signal } from '@/types/api'

function makeIla2Signal(over: Partial<Signal> = {}): Signal {
  return {
    signal_id: 'sig-xau-h4-m15',
    symbol: 'XAUUSD',
    strategy_version: 'ila-2.0',
    engine_version: '2.0.0',
    htf: 'H4',
    ltf: 'M15',
    direction: 'SELL',
    entry_price: 0,
    stop_loss: 0,
    take_profit: 0,
    risk_reward: 0,
    status: 'WAIT_HTF_SWEEP',
    summary: '',
    next_action: '',
    reject_reason: '',
    published_at: '2026-11-18T12:00:00Z',
    updated_at: '2026-11-18T12:00:00Z',
    expires_at: '2026-11-18T16:00:00Z',
    can_confirm: false,
    delayed: false,
    ...over,
  }
}

describe('buildIla2Timeline', () => {
  it('menangani WAIT_HTF_SWEEP dan WAIT_HTF_CANDLE_CLOSE', () => {
    const waitC2 = buildIla2Timeline(makeIla2Signal({ status: 'WAIT_HTF_SWEEP' }))
    expect(waitC2.completedSteps).toBe(0)
    expect(waitC2.htf.state).toBe('active')
    expect(waitC2.ltf.state).toBe('pending')
    expect(waitC2.entry.confirmed).toBe(false)
    expect(waitC2.entry.headline).toBe('Belum ada')

    const running = buildIla2Timeline(
      makeIla2Signal({
        status: 'WAIT_HTF_CANDLE_CLOSE',
        htf_sweep: {
          detected: false,
          sweep_in_progress: true,
          direction: 'SELL',
          stop_loss: 0,
          target_dol: 0,
          details: 'SIBI H4: Candle berjalan menyentuh acuan 2650.00 pada SIBI, status C2 belum final',
        },
      }),
    )
    expect(running.htf.state).toBe('active')
    expect(running.htf.headline).toMatch(/belum close/i)
    expect(running.htf.details[0]).toMatch(/IRL \(SIBI/i)
  })

  it('membedakan status LTF pending (wick, FTM + iFVG, FTM + SWL)', () => {
    const baseHtf = {
      detected: true,
      sweep_in_progress: false,
      direction: 'SELL',
      stop_loss: 0,
      target_dol: 0,
      sweep_time: '2026-11-18T13:00:00Z',
      details: 'Swing High H4: C2 closure aktif pada Swing High di candle 18 Nov 08:00 NY (acuan 2655.40)',
    }

    const waitWick = buildIla2Timeline(
      makeIla2Signal({
        status: 'WAIT_LTF_CISD',
        htf_sweep: baseHtf,
        cisd: {
          detected: false,
          direction: 'SELL',
          cisd_level: 2651.2,
          extreme_sl: 2658.0,
          entry_price: 0,
          details:
            '-CISD belum terkonfirmasi: level CISD 2651.20 (open candle bullish pertama 18 Nov 09:15 NY), SL 2658.00. swing high 2656.00 valid tapi belum terkena wick',
        },
      }),
    )
    expect(waitWick.completedSteps).toBe(1)
    expect(waitWick.htf.state).toBe('done')
    expect(waitWick.htf.headline).toMatch(/C2 valid — close candle/i)
    expect(waitWick.ltf.erlStatus).toMatch(/menunggu wick/i)
    expect(waitWick.ltf.cisdStatus).toMatch(/Model 1/i)

    const waitIfvg = buildIla2Timeline(
      makeIla2Signal({
        status: 'WAIT_LTF_CISD',
        htf_sweep: baseHtf,
        cisd: {
          detected: false,
          direction: 'SELL',
          cisd_level: 2651.2,
          extreme_sl: 2658.0,
          entry_price: 0,
          details:
            '-CISD belum terkonfirmasi: level CISD 2651.20 (...), SL 2658.00. swing high FTM, BISI terbaru di rangkaian belum iFVG',
        },
      }),
    )
    expect(waitIfvg.ltf.erlStatus).toMatch(/FTM terbentuk — menunggu iFVG/i)
    expect(waitIfvg.ltf.cisdStatus).toMatch(/Model 2/i)

    const waitSwl = buildIla2Timeline(
      makeIla2Signal({
        status: 'WAIT_LTF_CISD',
        htf_sweep: baseHtf,
        cisd: {
          detected: false,
          direction: 'SELL',
          cisd_level: 2651.2,
          extreme_sl: 2658.0,
          entry_price: 0,
          details:
            '-CISD belum terkonfirmasi: level CISD 2651.20 (...), SL 2658.00. swing high FTM tanpa iFVG, menunggu SWL FTM',
        },
      }),
    )
    expect(waitSwl.ltf.erlStatus).toMatch(/menunggu SWL\/SWH FTM/i)
    expect(waitSwl.ltf.cisdStatus).toMatch(/Model 3/i)
  })

  it('menangani READY_TO_ENTRY (Model 1/2/3) dan INVALIDATED', () => {
    const ready = buildIla2Timeline(
      makeIla2Signal({
        status: 'READY_TO_ENTRY',
        direction: 'SELL',
        entry_price: 2648.5,
        stop_loss: 2658.5,
        take_profit: 2628.5,
        risk_reward: 2,
        htf_sweep: {
          detected: true,
          sweep_in_progress: false,
          direction: 'SELL',
          stop_loss: 0,
          target_dol: 0,
          sweep_time: '2026-11-18T13:00:00Z',
          details: 'SIBI H4: C2 closure aktif pada SIBI di candle 18 Nov 08:00 NY (acuan 2654.00)',
        },
        cisd: {
          detected: true,
          direction: 'SELL',
          cisd_level: 2650.0,
          extreme_sl: 2658.5,
          entry_price: 2648.5,
          break_time: '2026-11-18T14:30:00Z',
          details:
            '-CISD terkonfirmasi (KONDISI_2): close 2648.50 menembus level CISD 2650.00 pada 18 Nov 09:30 NY; key level swing high 2655.00; SL 2658.50',
        },
      }),
    )
    expect(ready.completedSteps).toBe(3)
    expect(ready.ltf.erlStatus).toMatch(/FTM terbentuk.*iFVG/i)
    expect(ready.ltf.cisdStatus).toMatch(/-CISD Model 2/i)
    expect(ready.entry.confirmed).toBe(true)
    expect(ready.entry.headline).toBe('Entry terkonfirmasi')

    const readyModelLabel = buildIla2Timeline(
      makeIla2Signal({
        status: 'READY_TO_ENTRY',
        direction: 'SELL',
        entry_price: 2648.5,
        stop_loss: 2658.5,
        take_profit: 2628.5,
        cisd: {
          detected: true,
          direction: 'SELL',
          cisd_level: 2650.0,
          extreme_sl: 2658.5,
          entry_price: 2648.5,
          details:
            '-CISD terkonfirmasi (CISD model 1): close 2648.50 menembus level CISD (open) 2650.00 pada 18 Nov 09:30 NY; key level swing high 2655.00; SL 2658.50',
        },
      }),
    )
    expect(readyModelLabel.ltf.cisdStatus).toMatch(/-CISD Model 1/i)

    const inv = buildIla2Timeline(makeIla2Signal({ status: 'INVALIDATED' }))
    expect(inv.htf.state).toBe('invalid')
    expect(inv.ltf.state).toBe('invalid')
    expect(inv.entry.state).toBe('invalid')
    expect(inv.entry.confirmed).toBe(false)

    const invTouch = buildIla2Timeline(
      makeIla2Signal({
        status: 'INVALIDATED',
        summary: '🛑 High C2 (2658.00) tersentuh selama C3 H4 berjalan, setup batal.',
      }),
    )
    expect(invTouch.ltf.erlStatus).toMatch(/High\/Low C2 tersentuh/i)
  })

  it('menghasilkan sub-step HTF/LTF dan membersihkan log mirror +CISD', () => {
    const res = buildIla2Timeline(
      makeIla2Signal({
        status: 'WAIT_LTF_CISD',
        direction: 'BUY',
        htf_sweep: {
          detected: true,
          sweep_in_progress: false,
          direction: 'BUY',
          stop_loss: 0,
          target_dol: 0,
          sweep_time: '2026-12-11T15:00:00Z',
          details: 'BISI H4: C2 closure aktif pada BISI di candle 11 Dec 10:00 NY (acuan 3683.50)',
        },
        cisd: {
          detected: false,
          direction: 'BUY',
          cisd_level: 3721.53,
          extreme_sl: 3717.31,
          entry_price: 0,
          details:
            '+CISD belum terkonfirmasi: level CISD 3721.53 (open candle bearish pertama 11 Dec 15:00 NY), SL 3717.31. menunggu close body menembus level CISD; puncak sapuan -3717.31000 belum menyentuh swing high -3716.01000',
        },
      }),
    )
    expect(res.htf.substeps).toHaveLength(2)
    expect(res.htf.substeps[0]?.state).toBe('done')
    expect(res.htf.substeps[1]?.state).toBe('done')
    expect(res.ltf.substeps).toHaveLength(2)
    expect(res.ltf.substeps[0]?.state).toBe('active')
    expect(res.ltf.substeps[0]?.detail).toContain('Swing Low 3716.01')
    expect(res.ltf.substeps[0]?.detail).toContain('3717.31')
    expect(res.ltf.substeps[0]?.detail).not.toContain('-3717')
    expect(res.nextStepSummary).toContain('Swing Low 3716.01')
    expect(res.nextStepSummary).toContain('+CISD')
    expect(res.ltf.substeps[1]?.state).toBe('pending')
  })

  it('Break Body CISD tidak boleh ceklis done sebelum syarat ERL LTF terpenuhi', () => {
    const res = buildIla2Timeline(
      makeIla2Signal({
        status: 'WAIT_LTF_CISD',
        direction: 'SELL',
        cisd: {
          detected: false,
          direction: 'SELL',
          cisd_level: 3602.76,
          extreme_sl: 3608.43,
          entry_price: 0,
          details:
            '-CISD belum terkonfirmasi: level CISD 3602.76, SL 3608.43. puncak sapuan 3608.43 belum menyentuh swing high 3611.91',
        },
      }),
    )
    expect(res.ltf.substeps[0]?.state).toBe('active')
    expect(res.ltf.substeps[1]?.state).toBe('pending')
    expect(res.ltf.substeps[1]?.detail).not.toMatch(/sudah menembus/i)
  })
})

describe('SignalDetail & TimeframeRadarMatrix — New ILA 2.0 Time Cycle', () => {
  it('merender vertical stepper HTF -> LTF -> Entry dengan parameter posisi saat terkonfirmasi', () => {
    const sig = makeIla2Signal({
      status: 'READY_TO_ENTRY',
      direction: 'SELL',
      entry_price: 2648.5,
      stop_loss: 2658.5,
      take_profit: 2628.5,
      risk_reward: 2,
      htf_sweep: {
        detected: true,
        sweep_in_progress: false,
        direction: 'SELL',
        stop_loss: 0,
        target_dol: 0,
        sweep_time: '2026-11-18T13:00:00Z',
        details: 'SIBI H4: C2 closure aktif pada SIBI di candle 18 Nov 08:00 NY (acuan 2654.00)',
      },
      cisd: {
        detected: true,
        direction: 'SELL',
        cisd_level: 2650.0,
        extreme_sl: 2658.5,
        entry_price: 2648.5,
        details:
          '-CISD terkonfirmasi (KONDISI_1): close 2648.50 menembus level CISD 2650.00 pada 18 Nov 09:30 NY; key level swing high 2655.00; SL 2658.50',
      },
    })

    render(<SignalDetail signal={sig} />)

    expect(screen.getByText('Daily Cycle')).toBeInTheDocument()
    expect(screen.getByText('HTF (H4)')).toBeInTheDocument()
    expect(screen.getByText('LTF (M15)')).toBeInTheDocument()
    expect(screen.getByText(/Swept ERL LTF valid terkena wick/i)).toBeInTheDocument()
    expect(screen.getByText(/-CISD Model 1/i)).toBeInTheDocument()
    expect(screen.getByText('Entry terkonfirmasi')).toBeInTheDocument()
    expect(screen.getByText('2648,50')).toBeInTheDocument()
    expect(screen.getByText('2658,50')).toBeInTheDocument()
    expect(screen.getByText('2628,50')).toBeInTheDocument()
  })

  it('menampilkan 5 tab Time Cycle baku pada TimeframeRadarMatrix ILA 2.0', () => {
    render(<TimeframeRadarMatrix signals={[]} strategy="ila-2.0" symbol="XAUUSD" />)

    expect(screen.getByRole('button', { name: /Monthly Cycle/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Weekly Cycle/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Daily Cycle/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /90M Cycle/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Micro Cycle/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Semua Cycle|Fokus/i })).not.toBeInTheDocument()
  })

  it('CycleSelectorStrip menampilkan overview tiap cycle, menandai OFF, dan memilih slot dipantau', () => {
    const dailySig = makeIla2Signal({
      htf: 'H4',
      ltf: 'M15',
      status: 'WAIT_LTF_CISD',
      htf_sweep: {
        detected: true,
        sweep_in_progress: false,
        direction: 'SELL',
        stop_loss: 0,
        target_dol: 0,
        details: 'SIBI H4: C2 closure aktif pada SIBI di candle 18 Nov 08:00 NY (acuan 2654.00)',
      },
      cisd: {
        detected: false,
        direction: 'SELL',
        cisd_level: 2650.0,
        extreme_sl: 2658.0,
        entry_price: 0,
        details:
          '-CISD belum terkonfirmasi: level CISD 2650.00 (...), SL 2658.00. swing high 2655.00 valid tapi belum terkena wick',
      },
    })
    const aktif = new Set(['H4|M15', 'H1|M5'])
    const slots = mapSignalsToSlots([dailySig], 'ila-2.0')
    expect(pilihSlotAwal(slots, aktif)).toBe('H4-M15')

    const onSelect = vi.fn()
    render(
      <CycleSelectorStrip
        signals={[dailySig]}
        strategy="ila-2.0"
        timeframeAktif={aktif}
        activeSlotKey="H4-M15"
        onSelectSlot={onSelect}
      />,
    )

    const monthlyBtn = screen.getByRole('button', { name: /Monthly Cycle/i })
    expect(monthlyBtn).toHaveTextContent('OFF')
    expect(monthlyBtn).toHaveTextContent('Tidak dipantau')

    const dailyBtn = screen.getByRole('button', { name: /Daily Cycle/i })
    expect(dailyBtn).toHaveAttribute('aria-pressed', 'true')
    expect(dailyBtn).toHaveTextContent('WAIT CISD')

    fireEvent.click(screen.getByRole('button', { name: /90M Cycle/i }))
    expect(onSelect).toHaveBeenCalledWith('H1-M5')
  })
})

describe('PengaturanPairModal', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menampilkan tab ILA 2.0/3.0, toggle aktif metode, dan toggle pantau/eksekusi per time cycle', async () => {
    vi.spyOn(strategySwitchApi, 'matrix').mockResolvedValue({
      symbol: 'XAUUSD',
      accounts: [
        {
          account_id: 'acc-1',
          label: 'Akun Utama',
          broker_type: 'matchtrader',
          is_active: true,
          is_dry_run: false,
          strategies: { 'ila-2.0': true, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': true },
        },
      ],
    })
    vi.spyOn(timeframeSwitchApi, 'matrix').mockResolvedValue({
      symbol: 'XAUUSD',
      tersedia: {
        'ila-2.0': [
          { htf: 'H4', ltf: 'M15', label: 'H4 · M15' },
          { htf: 'H1', ltf: 'M5', label: 'H1 · M5' },
        ],
      },
      auto_allowed: true,
      groups: [
        {
          strategy: 'ila-2.0',
          accounts: [
            {
              account_id: 'acc-1',
              label: 'Akun Utama',
              pairs: [
                { htf: 'H4', ltf: 'M15', watch: true, auto: true },
                { htf: 'H1', ltf: 'M5', watch: false, auto: false },
              ],
            },
          ],
        },
      ],
    })
    const setTfSpy = vi.spyOn(timeframeSwitchApi, 'set').mockResolvedValue({
      symbol: 'XAUUSD',
      tersedia: {},
      auto_allowed: true,
      groups: [],
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={qc}>
        <PengaturanPairModal
          open
          onClose={() => {}}
          symbol="XAUUSD"
          initialStrategy="ila-2.0"
          adaIla3
        />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Daily Cycle')).toBeInTheDocument()
    expect(screen.getByText('90M Cycle')).toBeInTheDocument()

    // Mematikan Pantau pada Daily Cycle juga wajib mematikan Eksekusi.
    const pantauDaily = screen.getByRole('switch', { name: /Pantau Daily Cycle untuk Akun Utama/i })
    fireEvent.click(pantauDaily)
    await waitFor(() => {
      expect(setTfSpy).toHaveBeenCalledWith('acc-1', 'XAUUSD', 'ila-2.0', [
        { htf: 'H4', ltf: 'M15', watch: false, auto: false },
        { htf: 'H1', ltf: 'M5', watch: false, auto: false },
      ])
    })

    // Pindah ke tab ILA 3.0 -> karena nonaktif, muncul ajakan mengaktifkan metode.
    fireEvent.click(screen.getByRole('tab', { name: 'ILA 3.0' }))
    expect(screen.getByText(/ILA 3\.0 Nonaktif/i)).toBeInTheDocument()
  })

  it('mematikan dan mengunci toggle Eksekusi bila pair tidak dicentang di Filter Pair akun namun Pantau tetap aktif', async () => {
    vi.spyOn(strategySwitchApi, 'matrix').mockResolvedValue({
      symbol: 'EURUSD',
      accounts: [
        {
          account_id: 'acc-1',
          label: 'Akun Utama',
          broker_type: 'matchtrader',
          is_active: true,
          is_dry_run: false,
          strategies: { 'ila-2.0': true, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': false },
        },
      ],
    })
    vi.spyOn(timeframeSwitchApi, 'matrix').mockResolvedValue({
      symbol: 'EURUSD',
      tersedia: { 'ila-2.0': [{ htf: 'H4', ltf: 'M15', label: 'H4 · M15' }] },
      auto_allowed: true,
      groups: [
        {
          strategy: 'ila-2.0',
          accounts: [
            {
              account_id: 'acc-1',
              label: 'Akun Utama',
              pair_allowed: false,
              pairs: [{ htf: 'H4', ltf: 'M15', watch: true, auto: false }],
            },
          ],
        },
      ],
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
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

    const watchToggle = await screen.findByRole('switch', { name: /Pantau.*Akun Utama/i })
    const execToggle = screen.getByRole('switch', { name: /Eksekusi.*Akun Utama/i })
    expect(watchToggle).toBeEnabled()
    expect(watchToggle).toHaveAttribute('aria-checked', 'true')
    expect(execToggle).toBeDisabled()
    expect(execToggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText(/belum dicentang di Pengaturan Pair akun ini/i)).toBeInTheDocument()
  })

  it('membuka sub-panel Advanced di Drawer dan menyimpan filter Bullish + IRL', async () => {
    vi.spyOn(strategySwitchApi, 'matrix').mockResolvedValue({
      symbol: 'XAUUSD',
      accounts: [
        {
          account_id: 'acc-1',
          label: 'MT5 Utama',
          broker_type: 'mt5',
          is_active: true,
          is_dry_run: false,
          strategies: { 'ila-2.0': true, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': false },
        },
      ],
    })
    vi.spyOn(timeframeSwitchApi, 'matrix').mockResolvedValue({
      symbol: 'XAUUSD',
      tersedia: { 'ila-2.0': [{ htf: 'H4', ltf: 'M15', label: 'H4 · M15' }] },
      auto_allowed: true,
      groups: [
        {
          strategy: 'ila-2.0',
          accounts: [
            {
              account_id: 'acc-1',
              label: 'MT5 Utama',
              pair_allowed: true,
              pairs: [
                {
                  htf: 'H4',
                  ltf: 'M15',
                  watch: true,
                  auto: true,
                  bias_filter: 'both',
                  htf_type_filter: 'both',
                },
              ],
            },
          ],
        },
      ],
    })
    const setSpy = vi.spyOn(timeframeSwitchApi, 'set').mockResolvedValue({
      symbol: 'XAUUSD',
      tersedia: { 'ila-2.0': [{ htf: 'H4', ltf: 'M15', label: 'H4 · M15' }] },
      auto_allowed: true,
      groups: [
        {
          strategy: 'ila-2.0',
          accounts: [
            {
              account_id: 'acc-1',
              label: 'MT5 Utama',
              pair_allowed: true,
              pairs: [
                {
                  htf: 'H4',
                  ltf: 'M15',
                  watch: true,
                  auto: true,
                  bias_filter: 'bullish',
                  htf_type_filter: 'irl',
                },
              ],
            },
          ],
        },
      ],
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <PengaturanPairModal
          open
          onClose={() => {}}
          symbol="XAUUSD"
          initialStrategy="ila-2.0"
          adaIla3={false}
        />
      </QueryClientProvider>,
    )

    const advBtn = await screen.findByRole('button', { name: /Pengaturan lanjutan.*MT5 Utama/i })
    fireEvent.click(advBtn)

    fireEvent.click(screen.getByRole('radio', { name: /^Bullish/i }))
    fireEvent.click(screen.getByRole('radio', { name: /^IRL/i }))
    fireEvent.click(screen.getByRole('button', { name: /Simpan Pengaturan/i }))

    await waitFor(() => {
      expect(setSpy).toHaveBeenCalledWith(
        'acc-1',
        'XAUUSD',
        'ila-2.0',
        expect.arrayContaining([
          expect.objectContaining({
            htf: 'H4',
            ltf: 'M15',
            bias_filter: 'bullish',
            htf_type_filter: 'irl',
          }),
        ]),
      )
    })
  })

  it('menampilkan accordion multi-broker tertutup dengan ringkasan Eksekusi/Pantau dan mengurutkan akun Eksekusi di atas', async () => {
    vi.spyOn(strategySwitchApi, 'matrix').mockResolvedValue({
      symbol: 'BTCUSDT',
      accounts: [
        {
          account_id: 'acc-demo',
          label: 'demo-prop',
          broker_type: 'matchtrader',
          is_active: true,
          is_dry_run: false,
          strategies: { 'ila-2.0': true, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': true },
        },
        {
          account_id: 'acc-off',
          label: 'demo-mt5',
          broker_type: 'mt5',
          is_active: true,
          is_dry_run: false,
          strategies: { 'ila-2.0': false, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': true },
        },
        {
          account_id: 'acc-cent',
          label: 'cent-10dolar-exness',
          broker_type: 'mt5',
          is_active: true,
          is_dry_run: false,
          strategies: { 'ila-2.0': true, 'ila-3.0': false },
          allowed: { 'ila-2.0': true, 'ila-3.0': true },
        },
      ],
    })
    vi.spyOn(timeframeSwitchApi, 'matrix').mockResolvedValue({
      symbol: 'BTCUSDT',
      tersedia: {
        'ila-2.0': [{ htf: 'H1', ltf: 'M5', label: 'H1 · M5' }],
      },
      auto_allowed: true,
      groups: [
        {
          strategy: 'ila-2.0',
          accounts: [
            {
              account_id: 'acc-demo',
              label: 'demo-prop',
              pair_allowed: false,
              pairs: [{ htf: 'H1', ltf: 'M5', watch: true, auto: false }],
            },
            {
              account_id: 'acc-off',
              label: 'demo-mt5',
              pair_allowed: true,
              pairs: [{ htf: 'H1', ltf: 'M5', watch: false, auto: false }],
            },
            {
              account_id: 'acc-cent',
              label: 'cent-10dolar-exness',
              pair_allowed: true,
              pairs: [{ htf: 'H1', ltf: 'M5', watch: true, auto: true }],
            },
          ],
        },
      ],
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={qc}>
        <PengaturanPairModal
          open
          onClose={() => {}}
          symbol="BTCUSDT"
          initialStrategy="ila-2.0"
          adaIla3={false}
        />
      </QueryClientProvider>,
    )

    // Ringkasan multi-broker di atas wajib tampil.
    expect(await screen.findByText('3 Akun Trading')).toBeInTheDocument()
    expect(screen.getByText('1 Eksekusi Aktif')).toBeInTheDocument()

    // Semua accordion tertutup secara default sehingga daftar cycle belum terbuka.
    expect(screen.queryByText('90M Cycle')).not.toBeInTheDocument()

    // Urutan accordion: akun dengan Eksekusi aktif (cent-10dolar-exness) wajib di paling atas.
    const accordionButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.hasAttribute('aria-expanded'))
    expect(accordionButtons).toHaveLength(3)
    expect(accordionButtons[0]).toHaveTextContent('cent-10dolar-exness')
    expect(accordionButtons[0]).toHaveTextContent('1 Eksekusi')
    expect(accordionButtons[1]).toHaveTextContent('demo-prop')
    expect(accordionButtons[1]).toHaveTextContent('1 Pantau')
    expect(accordionButtons[2]).toHaveTextContent('demo-mt5')
    expect(accordionButtons[2]).toHaveTextContent('Off')

    // Klik header cent-10dolar-exness -> terbuka dan menampilkan 90M Cycle + toggle Eksekusi.
    const firstAccordion = accordionButtons[0]
    expect(firstAccordion).toBeDefined()
    fireEvent.click(firstAccordion!)
    expect(firstAccordion).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('90M Cycle')).toBeInTheDocument()
    expect(
      screen.getByRole('switch', { name: /Eksekusi 90M Cycle untuk cent-10dolar-exness/i }),
    ).toBeInTheDocument()
  })

  it('menampilkan indikator Bullish & IRL Only beserta tombol gear di TimeframeRadarMatrix', () => {
    const onOpenCycle = vi.fn()
    const filters = buildCycleFilterMap(
      {
        symbol: 'XAUUSD',
        tersedia: { 'ila-2.0': [{ htf: 'H4', ltf: 'M15', label: 'H4 · M15' }] },
        auto_allowed: true,
        groups: [
          {
            strategy: 'ila-2.0',
            accounts: [
              {
                account_id: 'acc-1',
                label: 'MT5 Utama',
                pair_allowed: true,
                pairs: [
                  {
                    htf: 'H4',
                    ltf: 'M15',
                    watch: true,
                    auto: true,
                    bias_filter: 'bullish',
                    htf_type_filter: 'irl',
                  },
                ],
              },
            ],
          },
        ],
      },
      'ila-2.0',
    )

    render(
      <TimeframeRadarMatrix
        signals={[]}
        strategy="ila-2.0"
        symbol="XAUUSD"
        timeframeAktif={new Set(['H4|M15'])}
        cycleFilters={filters}
        activeSlotKey="H4|M15"
        hideSlotTabs
        onOpenCycleSettings={onOpenCycle}
      />,
    )

    expect(screen.getByText('Bullish Only')).toBeInTheDocument()
    expect(screen.getByText('IRL Only')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Atur filter cycle ini/i }))
    expect(onOpenCycle).toHaveBeenCalledWith({ htf: 'H4', ltf: 'M15' })
  })
})

describe('Ila2FlowGuide', () => {
  it('berpindah antar 4 tahap ilustrasi SVG (Time Cycle -> HTF -> LTF -> Entry)', () => {
    render(<Ila2FlowGuide />)

    // Step 1: Time Cycle
    expect(screen.getByRole('img', { name: /Ilustrasi Time Cycle/i })).toBeInTheDocument()
    expect(screen.getByText('Daily Cycle')).toBeInTheDocument()

    // Step 2: HTF IRL & ERL
    fireEvent.click(screen.getByRole('button', { name: /Lanjut/i }))
    expect(screen.getByRole('img', { name: /Ilustrasi HTF C2 Closure pada IRL SIBI/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /ERL \(Swing High \/ Low\)/i }))
    expect(screen.getByRole('img', { name: /Ilustrasi HTF C2 Closure pada ERL Swing High/i })).toBeInTheDocument()

    // Step 3: LTF CISD Model 1, 2, 3
    fireEvent.click(screen.getByRole('button', { name: /Lanjut/i }))
    expect(screen.getByRole('img', { name: /Model 1/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Model 2/i }))
    expect(screen.getByRole('img', { name: /Model 2/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Model 3/i }))
    expect(screen.getByRole('img', { name: /Model 3/i })).toBeInTheDocument()

    // Step 4: Entry, SL, TP 1:2
    fireEvent.click(screen.getByRole('button', { name: /Lanjut/i }))
    expect(screen.getByRole('img', { name: /Ilustrasi Entry/i })).toBeInTheDocument()
    expect(screen.getByText(/Target tetap RR 1 : 2/i)).toBeInTheDocument()
  })

  it('mode bullish menampilkan +CISD dan Model 3 memakai high bearish pertama', () => {
    render(<Ila2FlowGuide />)

    fireEvent.click(screen.getByRole('button', { name: /Bullish · Buy \(\+CISD\)/i }))
    expect(screen.getByRole('img', { name: /Ilustrasi Time Cycle/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /LTF \(CISD\)/i }))
    expect(screen.getByRole('button', { name: /Model 3 · FTM \+ SWH/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Model 3/i }))
    expect(screen.getByRole('img', { name: /LTF \+CISD Model 3/i })).toBeInTheDocument()
    expect(screen.getByText(/high candle bearish pertama/i)).toBeInTheDocument()
    expect(screen.queryByText(/low candle bullish pertama/i)).not.toBeInTheDocument()
  })
})

describe('formatSignalDetailItems', () => {
  it('merapikan teks detail engine & membersihkan sisa angka minus/desimal panjang', () => {
    const raw =
      '⏳ C3 H4 berjalan di dalam cycle DAILY, menunggu CISD di M15. +CISD belum terkonfirmasi: level CISD 3721.53 (open candle bearish pertama 11 Dec 15:00 NY), SL 3717.31. menunggu close body menembus level CISD; puncak sapuan -3717.31000 belum menyentuh swing high -3716.01000'
    const items = formatSignalDetailItems(raw, 2)
    expect(items).toHaveLength(4)
    expect(items[0]?.label).toBe('Cycle')
    expect(items[1]?.label).toBe('CISD')
    expect(items[2]?.label).toBe('Syarat')
    expect(items[3]?.label).toBe('Sapuan')
    expect(items[3]?.text).not.toContain('-3717')
    expect(items[3]?.text).not.toMatch(/swing high/i)
    expect(items[3]?.text).toMatch(/dasar sapuan/i)
    expect(items[3]?.text).toMatch(/swing low/i)
  })
})
