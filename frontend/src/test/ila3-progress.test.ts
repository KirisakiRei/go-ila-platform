import { describe, expect, it } from 'vitest'
import { buildIla3Timeline } from '@/features/signals/lib/ila3-progress'
import { getCycleBadge, getIla3Progress } from '@/features/signals/lib/status'
import type { Signal } from '@/types/api'

function makeSignal(over: Partial<Signal>): Signal {
  return {
    signal_id: 'sig-ila3-1',
    symbol: 'XAUUSD',
    strategy_version: 'ila-3.0',
    engine_version: '3.1.0',
    htf: 'H4',
    ltf: 'M15',
    direction: 'SELL',
    entry_price: 0,
    stop_loss: 0,
    take_profit: 0,
    risk_reward: 0,
    status: 'WAIT_ILA3_HTF_KEY_LEVEL',
    summary: '',
    next_action: '',
    reject_reason: '',
    published_at: '2026-12-15T06:00:00Z',
    expires_at: '2026-12-15T06:30:00Z',
    can_confirm: false,
    delayed: false,
    ...over,
  }
}

describe('buildIla3Timeline & status ILA 3.0', () => {
  it('memetakan 7 cycle 2-TF standar untuk ILA 3.0', () => {
    expect(getCycleBadge('ila-3.0', 'Q', 'W')).toBe('Yearly Cycle')
    expect(getCycleBadge('ila-3.0', 'MN', 'D')).toBe('Quarterly Cycle')
    expect(getCycleBadge('ila-3.0', 'W', 'H4')).toBe('Monthly Cycle')
    expect(getCycleBadge('ila-3.0', 'D1', 'H1')).toBe('Weekly Cycle')
    expect(getCycleBadge('ila-3.0', 'H4', 'M15')).toBe('Daily Cycle')
    expect(getCycleBadge('ila-3.0', 'H1', 'M5')).toBe('90M Cycle')
    expect(getCycleBadge('ila-3.0', 'M15', 'M1')).toBe('Micro Cycle')
  })

  it('tahap 1 WAIT_ILA3_SSMT menandai HTF done dan SSMT active dengan quarter_info', () => {
    const tl = buildIla3Timeline(
      makeSignal({
        status: 'WAIT_ILA3_SSMT',
        quarter_info: 'Daily Cycle · Q2 (00:00–06:00 NY)',
      }),
    )
    expect(tl.completedSteps).toBe(1)
    expect(tl.steps[0].state).toBe('done')
    expect(tl.steps[0].meta).toBe('Daily Cycle · Q2 (00:00–06:00 NY)')
    expect(tl.steps[1].state).toBe('active')
    expect(tl.steps[2].state).toBe('pending')
    expect(getIla3Progress('WAIT_ILA3_SSMT').step).toBe(1)
  })

  it('tahap 2 WAIT_ILA3_CISD menandai SSMT done dengan ssmt_result dan CISD active', () => {
    const tl = buildIla3Timeline(
      makeSignal({
        status: 'WAIT_ILA3_CISD',
        quarter_info: 'Daily Cycle · Q2',
        ssmt_result: 'Daily Cycle SSMT Q1-Q2',
      }),
    )
    expect(tl.completedSteps).toBe(2)
    expect(tl.steps[0].state).toBe('done')
    expect(tl.steps[1].state).toBe('done')
    expect(tl.steps[1].meta).toBe('Daily Cycle SSMT Q1-Q2')
    expect(tl.steps[2].state).toBe('active')
    expect(getIla3Progress('WAIT_ILA3_CISD').step).toBe(2)
  })

  it('READY_TO_ENTRY menandai seluruh 3 tahap done', () => {
    const tl = buildIla3Timeline(
      makeSignal({
        status: 'READY_TO_ENTRY',
        entry_price: 2650,
        stop_loss: 2660,
        take_profit: 2630,
        risk_reward: 2,
        ssmt_result: 'Daily Cycle SSMT Q1-Q2',
      }),
    )
    expect(tl.completedSteps).toBe(3)
    expect(tl.steps.every((s) => s.state === 'done')).toBe(true)
    expect(tl.entry.confirmed).toBe(true)
    expect(tl.entry.entryPrice).toBe(2650)
    expect(getIla3Progress('READY_TO_ENTRY').step).toBe(3)
  })

  it('WAIT_ILA3_CISD saat CISD sebelumnya sudah lewat tetap menjaga substeps berurutan dan menyembunyikan level CISD lama', () => {
    const tl = buildIla3Timeline(
      makeSignal({
        status: 'WAIT_ILA3_CISD',
        direction: 'BUY',
        quarter_info: 'Daily Cycle · Q1 (18:00–00:00 NY)',
        ssmt_result: 'Daily Cycle SSMT Q3-Q4 (Low 3626.45 < 3628.41)',
        summary: 'Daily Cycle · Q1 | ⏳ CISD sebelumnya sudah lewat (candle close lalu), tetap memantau M15 selama HTF key level valid.',
        cisd: {
          detected: true,
          direction: 'BUY',
          cisd_level: 3638.665,
          extreme_sl: 3630.0,
          entry_price: 3640.09,
          details: '+CISD terkonfirmasi (CISD model 2), level 3638.66, entry 3640.09 (27 Dec 20:00 NY)',
        },
      }),
    )
    expect(tl.cisdLevel).toBeUndefined()
    expect(tl.steps[2].state).toBe('active')
    expect(tl.steps[2].substeps[0]?.state).toBe('active')
    expect(tl.steps[2].substeps[1]?.state).toBe('pending')
    expect(tl.steps[2].detail).not.toMatch(/\+CISD terkonfirmasi/i)
    expect(tl.entry.confirmed).toBe(false)
  })

  it('riwayat sinyal EXPIRED / REJECTED / SUPERSEDED / CANCELLED dengan entry terkonfirmasi tetap menampilkan alur 3/3 selesai', () => {
    for (const status of ['EXPIRED', 'REJECTED', 'SUPERSEDED', 'CANCELLED'] as const) {
      const tl = buildIla3Timeline(
        makeSignal({
          status,
          symbol: 'BTCUSDT',
          htf: 'M15',
          ltf: 'M1',
          direction: 'SELL',
          entry_price: 46955.4,
          stop_loss: 47048.1,
          take_profit: 46770.0,
          risk_reward: 2,
          quarter_info: 'Micro Cycle · Q3 (02:15–02:38 NY)',
          ssmt_result: 'Micro Cycle SSMT Q2-Q3 (High 47014.60 > 46993.60)',
          htf_sweep: {
            detected: true,
            sweep_in_progress: false,
            direction: 'BEARISH',
            stop_loss: 47048.1,
            target_dol: 46770.0,
            details: 'Swing High M15 (VALID): level 47038.40',
          },
          cisd: {
            detected: true,
            direction: 'BEARISH',
            cisd_level: 46973.6,
            extreme_sl: 47048.1,
            entry_price: 46955.4,
            details: '-CISD terkonfirmasi (CISD model 2), level 46973.60, entry 46955.40 (02 Jan 02:28 NY)',
          },
        }),
      )

      expect(tl.completedSteps, `status=${status}`).toBe(3)
      expect(tl.steps.every((s) => s.state === 'done'), `status=${status}`).toBe(true)
      expect(tl.steps[1].headline, `status=${status}`).toContain('Micro Cycle SSMT Q2-Q3')
      expect(tl.steps[2].badge, `status=${status}`).toBe('CISD Valid')
      expect(tl.cisdLevel, `status=${status}`).toBe(46973.6)
      expect(tl.entry.confirmed, `status=${status}`).toBe(true)
      expect(tl.entry.entryPrice, `status=${status}`).toBe(46955.4)
      expect(tl.nextStepSummary, `status=${status}`).not.toContain('siap eksekusi')
    }

    // CANCELLED sebelum entry terbentuk tetap ditandai invalid/batal.
    const cancelledBeforeEntry = buildIla3Timeline(
      makeSignal({
        status: 'CANCELLED',
        entry_price: 0,
      }),
    )
    expect(cancelledBeforeEntry.steps[0].state).toBe('invalid')
    expect(cancelledBeforeEntry.entry.confirmed).toBe(false)
    expect(cancelledBeforeEntry.entry.state).toBe('invalid')
  })
})
