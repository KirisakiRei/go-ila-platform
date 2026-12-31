import { describe, expect, it } from 'vitest'
import { buildSignalNotifications } from '@/features/notifications/useTradeNotifications'
import type { Signal } from '@/types/api'

function makeSignal(over: Partial<Signal> = {}): Signal {
  return {
    signal_id: 'sig-1',
    symbol: 'USTEC',
    strategy_version: 'ila-3.0',
    engine_version: '3.0.0',
    htf: 'H4',
    ltf: 'M15',
    direction: 'BUY',
    status: 'READY_TO_ENTRY',
    entry_price: 27484.7,
    stop_loss: 27336.2,
    take_profit: 27781.7,
    risk_reward: 2,
    summary: '💎 SETUP NEW ILA 3.0 (H4 ➡️ M15, Daily Cycle): raw engine text',
    next_action: '',
    reject_reason: '',
    published_at: '2026-12-31T14:30:00Z',
    updated_at: '2026-12-31T14:30:00Z',
    expires_at: '2026-12-31T14:45:00Z',
    is_watched: true,
    can_confirm: true,
    delayed: false,
    ...over,
  }
}

describe('buildSignalNotifications', () => {
  it('hanya memasukkan sinyal is_watched yang masih aktif, memisahkan ILA 2.0 & ILA 3.0, dan tanpa summary mentah', () => {
    const now = Date.parse('2026-12-31T14:35:00Z')
    const signals: Signal[] = [
      // Tidak dipantau -> harus diblokir
      makeSignal({
        signal_id: 'sig-unwatched',
        symbol: 'USTEC',
        strategy_version: 'ila-3.0',
        is_watched: false,
      }),
      // Sudah kedaluwarsa -> harus diblokir
      makeSignal({
        signal_id: 'sig-expired',
        symbol: 'XAUUSD',
        strategy_version: 'ila-2.0',
        expires_at: '2026-12-31T14:30:00Z',
      }),
      // ILA 2.0 aktif
      makeSignal({
        signal_id: 'sig-xau-ila2',
        symbol: 'XAUUSD',
        strategy_version: 'ila-2.0',
        htf: 'H1',
        ltf: 'M5',
        direction: 'SELL',
        updated_at: '2026-12-31T14:32:00Z',
      }),
      // ILA 3.0 aktif berbarengan dengan ILA 2.0
      makeSignal({
        signal_id: 'sig-xau-ila3',
        symbol: 'XAUUSD',
        strategy_version: 'ila-3.0',
        htf: 'M15',
        ltf: 'M1',
        direction: 'BUY',
        updated_at: '2026-12-31T14:34:00Z',
      }),
    ]

    const items = buildSignalNotifications(signals, new Set(), now)
    expect(items).toHaveLength(2)
    expect(items.map((i) => i.signalId)).toEqual(['sig-xau-ila3', 'sig-xau-ila2'])
    expect(items[0]).toMatchObject({
      symbol: 'XAUUSD',
      strategyVersion: 'ila-3.0',
      kind: 'SIGNAL_READY',
      title: 'Siap Entry · BUY',
      detail: 'Micro Cycle (M15 → M1)',
      targetUrl: '/sinyal?pair=XAUUSD&strategy=ila-3.0&slot=M15-M1',
    })
    expect(items[1]).toMatchObject({
      symbol: 'XAUUSD',
      strategyVersion: 'ila-2.0',
      kind: 'SIGNAL_READY',
      title: 'Siap Entry · SELL',
      detail: '90M Cycle (H1 → M5)',
      targetUrl: '/sinyal?pair=XAUUSD&strategy=ila-2.0&slot=H1-M5',
    })
    // Pastikan raw summary dengan emoji tidak bocor ke judul atau detail notifikasi
    for (const item of items) {
      expect(item.title).not.toContain('💎')
      expect(item.detail).not.toContain('💎')
      expect(item.detail).not.toContain('SETUP NEW')
    }
  })

  it('menghormati daftar dismissed untuk notifikasi sinyal', () => {
    const now = Date.parse('2026-12-31T14:35:00Z')
    const sig = makeSignal({ signal_id: 'sig-dismissed' })
    const items = buildSignalNotifications([sig], new Set(['signal:sig-dismissed']), now)
    expect(items).toEqual([])
  })
})
