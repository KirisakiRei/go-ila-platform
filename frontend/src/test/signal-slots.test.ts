import { describe, expect, it } from 'vitest'

import {
  mapSignalsToSlots,
  ringkasanSlot,
  semuaTimeframeMati,
  setTimeframeDipantau,
  signalMatchesSlot,
  timeframeSlotDipantau,
} from '@/features/signals/lib/signal-slots'
import type { Signal } from '@/types/api'

/**
 * sinyal membuat objek Signal minimal untuk pengujian pemetaan slot.
 * Hanya kolom yang dibaca mapSignalsToSlots yang diisi.
 */
function sinyal(over: Partial<Signal> & Pick<Signal, 'signal_id'>): Signal {
  return {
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
    published_at: '2026-11-09T14:59:00Z',
    updated_at: '2026-11-09T14:59:00Z',
    expires_at: '2026-11-09T15:14:00Z',
    can_confirm: false,
    delayed: false,
    ...over,
  }
}

describe('mapSignalsToSlots', () => {
  it('ILA 2.0 menghasilkan 5 slot pasangan timeframe (Monthly s.d. Micro)', () => {
    const slots = mapSignalsToSlots([], 'ila-2.0')
    expect(slots).toHaveLength(5)
    expect(slots.every((s) => s.mtf === undefined)).toBe(true)
    expect(slots.some((s) => s.htf === 'M15' && s.ltf === 'M1')).toBe(true)
  })

  it('ILA 3.0 menghasilkan 5 siklus 2-TF mandiri tanpa MTF', () => {
    const slots = mapSignalsToSlots([], 'ila-3.0')
    expect(slots).toHaveLength(5)
    expect(slots.every((s) => s.mtf === undefined)).toBe(true)
    expect(slots.every((s) => Boolean(s.cycle))).toBe(true)
    expect(slots.some((s) => s.htf === 'M15' && s.ltf === 'M1')).toBe(true)
  })

  it('memetakan status WAIT_ILA3_SSMT dan WAIT_ILA3_CISD dengan label tepat', () => {
    const ssmtSig = sinyal({
      signal_id: 'status-ila3-ssmt',
      strategy_version: 'ila-3.0',
      htf: 'H4',
      ltf: 'M15',
      status: 'WAIT_ILA3_SSMT',
    })
    const cisdSig = sinyal({
      signal_id: 'status-ila3-cisd',
      strategy_version: 'ila-3.0',
      htf: 'H1',
      ltf: 'M5',
      status: 'WAIT_ILA3_CISD',
    })
    const slots = mapSignalsToSlots([ssmtSig, cisdSig], 'ila-3.0')
    const daily = slots.find((s) => s.key === 'H4-M15')
    const m90 = slots.find((s) => s.key === 'H1-M5')

    expect(daily?.status).toBe('WAIT_SWEEP')
    expect(daily?.statusLabel).toBe('Wait SSMT')
    expect(m90?.status).toBe('WAIT_CISD')
    expect(m90?.statusLabel).toBe('Wait CISD')
  })

  it('tidak mencampur sinyal ILA 3.0 ke dalam slot ILA 2.0', () => {
    const slots = mapSignalsToSlots(
      [
        sinyal({
          signal_id: 'a',
          strategy_version: 'ila-3.0',
          htf: 'D',
          ltf: '15M',
          status: 'READY_TO_ENTRY',
        }),
      ],
      'ila-2.0',
    )
    expect(slots.some((s) => s.latestSignal)).toBe(false)
  })

  it('memilih baris radar yang masih aktif meski published_at-nya lebih lama', () => {
    // Radar memakai identitas tetap: published_at lama, updated_at baru.
    // Sinyal EXPIRED terbit lebih baru tetapi sudah tidak bergerak.
    const radar = sinyal({
      signal_id: 'status-XAUUSD-H4-M15',
      status: 'WAIT_HTF_SWEEP',
      published_at: '2026-11-09T14:59:00Z',
      updated_at: '2026-11-12T07:36:00Z',
    })
    const expired = sinyal({
      signal_id: 'sig-XAUUSD-H4-M15-1',
      status: 'EXPIRED',
      published_at: '2026-11-11T14:00:00Z',
      updated_at: '2026-11-11T14:15:00Z',
    })

    // API mengirim urutan published_at DESC, jadi sinyal EXPIRED di depan.
    const slots = mapSignalsToSlots([expired, radar], 'ila-2.0')
    const slot = slots.find((s) => s.key === 'H4-M15')

    expect(slot?.latestSignal?.signal_id).toBe('status-XAUUSD-H4-M15')
    expect(slot?.status).toBe('WAIT_SWEEP')
  })
})

describe('setTimeframeDipantau', () => {
  const matriks = (watch: Record<string, boolean>) => ({
    groups: [
      {
        strategy: 'ila-2.0',
        accounts: [
          {
            pairs: Object.entries(watch).map(([key, on]) => {
              const [htf = '', ltf = ''] = key.split('|')
              return { htf, ltf, watch: on }
            }),
          },
        ],
      },
    ],
  })

  it('mengumpulkan pasangan yang dipantau saja', () => {
    const aktif = setTimeframeDipantau(
      matriks({ 'H4|M15': true, 'H1|M5': false }),
      'ila-2.0',
    )
    expect(aktif?.size).toBe(1)
    expect(timeframeSlotDipantau(aktif, { htf: 'H4', ltf: 'M15' })).toBe(true)
    expect(timeframeSlotDipantau(aktif, { htf: 'H1', ltf: 'M5' })).toBe(false)
  })

  it('null bila belum ada akun, bukan dianggap semua mati', () => {
    // Kesalahan paling berbahaya: radar yang berjalan tampil seperti dimatikan.
    expect(setTimeframeDipantau(undefined, 'ila-2.0')).toBeNull()
    expect(setTimeframeDipantau({ groups: [] }, 'ila-2.0')).toBeNull()
    expect(setTimeframeDipantau({ groups: [{ strategy: 'ila-2.0', accounts: [] }] }, 'ila-2.0')).toBeNull()
  })

  it('himpunan kosong berarti semua switch dimatikan', () => {
    const aktif = setTimeframeDipantau(matriks({ 'H4|M15': false }), 'ila-2.0')
    expect(aktif?.size).toBe(0)
    expect(semuaTimeframeMati(aktif)).toBe(true)
  })

  it('semuaTimeframeMati tidak pernah menuduh saat status belum diketahui', () => {
    expect(semuaTimeframeMati(null)).toBe(false)
  })

  it('slot dianggap dipantau saat status belum diketahui', () => {
    expect(timeframeSlotDipantau(null, { htf: 'W', ltf: 'H4' })).toBe(true)
  })

  it('menyamakan alias penulisan timeframe', () => {
    // Server boleh mengirim D1/H1, UI memakai D/H1.
    const aktif = setTimeframeDipantau(matriks({ 'D1|H1': true }), 'ila-2.0')
    expect(timeframeSlotDipantau(aktif, { htf: 'D1', ltf: 'H1' })).toBe(true)
  })

  it('mengenali 1H/4H dari server sebagai H1/H4 milik slot', () => {
    // Regresi produksi: engine dan pengaturan akun menulis `1H`/`4H`, sedangkan
    // slot radar memakai `H1`/`H4`. Tanpa penyamaan, saklar yang MENYALA tidak
    // pernah cocok dengan slotnya sehingga radar yang berjalan tampil sebagai
    // "tidak dipantau" — kebalikan dari kenyataan.
    const aktif = setTimeframeDipantau(
      matriks({ '1H|5M': true, '4H|15M': true }),
      'ila-2.0',
    )
    expect(timeframeSlotDipantau(aktif, { htf: 'H1', ltf: 'M5' })).toBe(true)
    expect(timeframeSlotDipantau(aktif, { htf: 'H4', ltf: 'M15' })).toBe(true)
  })

  it('saklar yang menyala tidak pernah membuat semuaTimeframeMati', () => {
    // Kesalahan paling fatal: radar yang sedang berjalan dilaporkan "tidak ada
    // yang dipantau" hanya karena format timeframenya berbeda.
    const aktif = setTimeframeDipantau(matriks({ '1H|5M': true }), 'ila-2.0')
    expect(semuaTimeframeMati(aktif)).toBe(false)
  })
})

describe('ringkasanSlot', () => {
  const slot = (
    key: string,
    status: 'READY' | 'WAIT_CISD' | 'WAIT_SWEEP' | 'SCANNING' | 'INVALIDATED',
    terisi: boolean,
  ) => ({
    key,
    label: key,
    htf: key,
    ltf: key,
    status,
    statusLabel: status,
    statusTone: 'neutral' as const,
    latestSignal: terisi ? ({} as unknown as Signal) : undefined,
  })

  it('menghitung slot siap dan slot terisi', () => {
    const hasil = ringkasanSlot([
      slot('a', 'WAIT_SWEEP', true),
      slot('b', 'WAIT_CISD', true),
      slot('c', 'READY', true),
      slot('d', 'SCANNING', false),
    ])
    expect(hasil).toEqual({ total: 4, siap: 1, terisi: 3 })
  })

  it('tanpa slot siap tetap dihitung benar', () => {
    const hasil = ringkasanSlot([slot('a', 'SCANNING', false), slot('b', 'SCANNING', false)])
    expect(hasil).toEqual({ total: 2, siap: 0, terisi: 0 })
  })
})

describe('signalMatchesSlot', () => {
  it('mencocokkan sinyal dengan slot Time Cycle aktif termasuk alias timeframe', () => {
    const weekly = sinyal({ signal_id: 'w1', htf: '1D', ltf: '1H' })
    const daily = sinyal({ signal_id: 'd1', htf: '4H', ltf: '15M' })

    expect(signalMatchesSlot(weekly, { htf: 'D1', ltf: 'H1' })).toBe(true)
    expect(signalMatchesSlot(weekly, { htf: 'H4', ltf: 'M15' })).toBe(false)
    expect(signalMatchesSlot(daily, { htf: 'H4', ltf: 'M15' })).toBe(true)
    expect(signalMatchesSlot(daily, { htf: 'D1', ltf: 'H1' })).toBe(false)
  })
})
