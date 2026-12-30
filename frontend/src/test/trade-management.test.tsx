import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import {
  TradeManagementSection,
  validateTradeManagement,
} from '@/features/accounts/components/TradeManagementSection'
import { computeTradeManagementHash } from '@/features/accounts/lib/trade-management-hash'
import { tradeManagementPresetApi } from '@/lib/api'
import type { PartialCloseRule, SLMoveRule } from '@/types/api'

describe('validateTradeManagement', () => {
  it('menerima konfigurasi valid', () => {
    const v = validateTradeManagement(
      3,
      [
        { trigger_r: 1, move_sl_to_r: 0 },
        { trigger_r: 2, move_sl_to_r: 1 },
      ],
      [{ trigger_r: 1.5, percent: 50 }],
    )
    expect(v.valid).toBe(true)
    expect(v.firstError).toBeNull()
  })

  it('menolak Target RR di luar 1R-6R', () => {
    expect(validateTradeManagement(7, [], []).targetRRError).not.toBeNull()
  })

  it('menolak trigger yang melewati atau terlalu dekat dengan Target TP dengan pesan kontekstual', () => {
    const nearSignal = validateTradeManagement(null, [{ trigger_r: 1.9, move_sl_to_r: 0 }], [])
    expect(nearSignal.valid).toBe(false)
    expect(nearSignal.slErrors[0]).toBe(
      'Terlalu dekat dengan Target TP sinyal (~2R). Maksimal +1,75R (beri jarak 0,25R dari TP).',
    )

    const overCustom = validateTradeManagement(2, [{ trigger_r: 5, move_sl_to_r: 0.5 }], [])
    expect(overCustom.valid).toBe(false)
    expect(overCustom.slErrors[0]).toBe(
      'Melebihi Target TP (+2R). Maksimal +1,75R, atau naikkan Target TP dulu.',
    )
  })

  it('menolak total partial di atas 90%', () => {
    const v = validateTradeManagement(
      4,
      [],
      [
        { trigger_r: 1, percent: 50 },
        { trigger_r: 2, percent: 50 },
      ],
    )
    expect(v.valid).toBe(false)
    expect(v.partialTotalError).not.toBeNull()
  })
})

function Harness({ isLocalConnector = false }: { isLocalConnector?: boolean }) {
  const [targetRR, setTargetRR] = useState<number | null>(null)
  const [sl, setSL] = useState<SLMoveRule[]>([])
  const [partial, setPartial] = useState<PartialCloseRule[]>([])
  return (
    <>
      <TradeManagementSection
        targetRR={targetRR}
        onTargetRRChange={setTargetRR}
        slRules={sl}
        onSLRulesChange={setSL}
        partialRules={partial}
        onPartialRulesChange={setPartial}
        validation={validateTradeManagement(targetRR, sl, partial)}
        isLocalConnector={isLocalConnector}
      />
      <output data-testid="state">{JSON.stringify({ targetRR, sl, partial })}</output>
    </>
  )
}

const readState = () => JSON.parse(screen.getByTestId('state').textContent ?? '{}')

describe('TradeManagementSection', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('computeTradeManagementHash konsisten dengan hash kanonik backend Go', () => {
    // Standard 2R: target_rr=0, sl=[{1,0}], partial=[] -> 59ffe4a82ea7d4cc
    expect(computeTradeManagementHash(null, [{ trigger_r: 1, move_sl_to_r: 0 }], [])).toBe(
      '59ffe4a82ea7d4cc',
    )
    // Urutan rule berbeda tetap menghasilkan hash identik
    const h1 = computeTradeManagementHash(
      3,
      [
        { trigger_r: 2, move_sl_to_r: 1 },
        { trigger_r: 1, move_sl_to_r: 0 },
      ],
      [{ trigger_r: 1.5, percent: 50 }],
    )
    const h2 = computeTradeManagementHash(
      3,
      [
        { trigger_r: 1, move_sl_to_r: 0 },
        { trigger_r: 2, move_sl_to_r: 1 },
      ],
      [{ trigger_r: 1.5, percent: 50 }],
    )
    expect(h1).toBe(h2)
    expect(h1).toHaveLength(16)
  })

  it('preset Safe Runner 3R mengisi target, SL, dan partial sekaligus lalu beralih ke Custom jika diubah', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Terapkan Safe Runner 3R' }))
    const s = readState()
    expect(s.targetRR).toBe(3)
    expect(s.sl).toHaveLength(2)
    expect(s.partial).toEqual([{ trigger_r: 1.5, percent: 50 }])
    expect(screen.queryByText('Custom')).not.toBeInTheDocument()

    // Ubah satu parameter -> status otomatis jadi Custom
    const group = screen.getByRole('group', { name: 'Pilihan Target Risk Reward' })
    fireEvent.click(Array.from(group.querySelectorAll('button')).find((b) => b.textContent === '4R')!)
    expect(screen.getByText('Custom')).toBeInTheDocument()
  })

  it('pilihan Target RR dan Ikuti Sinyal berganti', () => {
    render(<Harness />)
    const group = screen.getByRole('group', { name: 'Pilihan Target Risk Reward' })
    fireEvent.click(Array.from(group.querySelectorAll('button')).find((b) => b.textContent === '5R')!)
    expect(readState().targetRR).toBe(5)
    fireEvent.click(screen.getByRole('button', { name: 'Ikuti Sinyal' }))
    expect(readState().targetRR).toBeNull()
  })

  it('menambah dan menghapus tahap Auto Move SL', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('switch', { name: 'Aktifkan Auto Move SL' }))
    expect(readState().sl.length).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: /Tambah Tahap/i }))
    expect(readState().sl.length).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Hapus tahap Move SL 2' }))
    expect(readState().sl.length).toBe(1)
  })

  it('Auto Partial Close menampilkan input persentase dan bisa dihapus', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('switch', { name: 'Aktifkan Auto Partial Close' }))
    const pct = screen.getByLabelText('Persentase Partial Close tahap 1') as HTMLInputElement
    fireEvent.change(pct, { target: { value: '95' } })
    expect(readState().partial[0].percent).toBe(95)
    fireEvent.click(screen.getByRole('button', { name: 'Hapus tahap Partial Close 1' }))
    expect(readState().partial).toHaveLength(0)
  })

  it('tooltip info terbuka saat diklik', () => {
    render(<Harness />)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Info Target Risk Reward' }))
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })

  it('diagram vertikal mobile mengurutkan milestone dari R tertinggi ke terendah di atas Entry', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Terapkan Safe Runner 3R' }))
    const mobileDiagram = screen.getByLabelText('Diagram vertikal rasio Risk Reward')
    const text = mobileDiagram.textContent ?? ''
    const idxTP = text.indexOf('+3R')
    const idx2R = text.indexOf('SL → +1R')
    const idx15R = text.indexOf('TP 50%')
    const idx1R = text.indexOf('SL → BE')
    const idxEntry = text.indexOf('0R')
    const idxSL = text.indexOf('-1R')
    expect(idxTP).toBeGreaterThanOrEqual(0)
    expect(idxTP).toBeLessThan(idx2R)
    expect(idx2R).toBeLessThan(idx15R)
    expect(idx15R).toBeLessThan(idx1R)
    expect(idx1R).toBeLessThan(idxEntry)
    expect(idxEntry).toBeLessThan(idxSL)
  })

  it('rak komunitas memuat statistik Total R, membuka Modal Lihat Semua, Detail, dan Terapkan tanpa status aktif ganda', async () => {
    const hash4 = computeTradeManagementHash(
      4,
      [{ trigger_r: 1, move_sl_to_r: 0 }],
      [{ trigger_r: 2, percent: 50 }],
    )
    vi.spyOn(tradeManagementPresetApi, 'list').mockResolvedValue({
      data: {
        scope_resolved: { fallback_used: false },
        current_config: {
          trade_mgmt_hash: hash4,
          rank: 1,
          total_ranked: 4,
          win_rate: 66.7,
          total_r: 40.8,
          avg_r: 0.85,
          total_trades: 48,
          active_account_count: 9,
        },
        filters: {
          symbols: ['XAUUSD', 'EURUSD'],
          cycles: [{ htf: '4H', ltf: '15M', label: 'H4 · M15' }],
        },
        items: [
          {
            rank: 1,
            badge: '#1 Populer',
            trade_mgmt_hash: hash4,
            label: 'Runner 4R · BE 1R · Partial 50%',
            is_official: false,
            is_qualified: true,
            style_bucket: 'runner',
            target_rr: 4,
            sl_rules: [{ trigger_r: 1, move_sl_to_r: 0 }],
            partial_rules: [{ trigger_r: 2, percent: 50 }],
            win_rate: 66.7,
            total_r: 40.8,
            avg_r: 0.85,
            total_trades: 48,
            win_trades: 32,
            breakeven_trades: 4,
            loss_trades: 12,
            active_account_count: 9,
            unique_account_count: 7,
          },
        ],
      },
      meta: {
        page: 1,
        current_page: 1,
        per_page: 10,
        total: 1,
        total_items: 1,
        total_pages: 1,
      },
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <Harness />
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('66.7% WR')).toBeInTheDocument()
      expect(screen.getByText('+40.8R')).toBeInTheDocument()
    })

    // Buka Modal Lihat Semua
    fireEvent.click(screen.getByRole('button', { name: /Lihat Semua/i }))
    await waitFor(() => {
      expect(screen.getByText('Setelan Populer Komunitas')).toBeInTheDocument()
    })

    // Klik Detail untuk melihat rincian Menang/BE/Kalah
    const detailBtn = await screen.findByRole('button', { name: /Detail/i })
    fireEvent.click(detailBtn)
    expect(screen.getByText(/Menang:/i)).toBeInTheDocument()

    // Klik Terapkan di dalam modal -> menutup modal, mengisi form, dan menandai tombol aktif disabled tanpa badge ganda
    const dialog = screen.getByRole('dialog')
    const applyBtns = Array.from(dialog.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Terapkan',
    )
    fireEvent.click(applyBtns[0]!)
    await waitFor(() => {
      expect(screen.queryByText('Setelan Populer Komunitas')).not.toBeInTheDocument()
    })
    expect(readState().targetRR).toBe(4)
    expect(screen.queryByText('Sedang Dipakai')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /sedang dipakai/i })).toBeDisabled()
  })

  it('input desimal bebas dikosongkan tanpa angka 0 menempel, mendukung .7 maupun 0,7, dan menampilkan ringkasan singkat tiap tahap', () => {
    render(<Harness isLocalConnector />)

    // Ringkasan default Target RR saat Ikuti Sinyal
    expect(screen.getByText('TP otomatis mengikuti target bawaan sinyal (~2R).')).toBeInTheDocument()

    // Aktifkan Auto Move SL -> ringkasan valid langsung tampil
    fireEvent.click(screen.getByRole('switch', { name: 'Aktifkan Auto Move SL' }))
    expect(
      screen.getByText('Saat profit +1R, SL otomatis pindah ke harga entry (BE).'),
    ).toBeInTheDocument()

    const triggerInput = screen.getByLabelText('Trigger R Move SL tahap 1') as HTMLInputElement
    const moveSLInput = screen.getByLabelText('Target SL tahap 1') as HTMLInputElement

    // Kosongkan input -> tetap kosong (tidak memaksa angka 0 kembali) dan tampil pesan error jelas
    fireEvent.change(triggerInput, { target: { value: '' } })
    expect(triggerInput.value).toBe('')
    expect(screen.getByText('Isi profit pemicu (minimal +0,25R).')).toBeInTheDocument()

    // Ketik .7 langsung tanpa 0 di depan -> terbaca 0.7, saat blur dinormalisasi jadi 0.7
    fireEvent.change(triggerInput, { target: { value: '.7' } })
    expect(triggerInput.value).toBe('.7')
    expect(readState().sl[0].trigger_r).toBe(0.7)
    fireEvent.blur(triggerInput)
    expect(triggerInput.value).toBe('0.7')

    // Ketik 0,5 pakai koma -> validasi jarak minimal 0,25R tampil dengan format koma konsisten
    fireEvent.change(moveSLInput, { target: { value: '0,5' } })
    expect(readState().sl[0].move_sl_to_r).toBe(0.5)
    expect(
      screen.getByText('Posisi SL maksimal +0,45R (beri jarak minimal 0,25R dari profit pemicu).'),
    ).toBeInTheDocument()

    // Perbaiki ke 0,4 -> kembali menampilkan ringkasan singkat valid
    fireEvent.change(moveSLInput, { target: { value: '0,4' } })
    expect(
      screen.getByText('Saat profit +0,7R, SL otomatis naik mengunci profit +0,4R.'),
    ).toBeInTheDocument()

    // Aktifkan Partial Close -> tampil ringkasan singkat valid
    fireEvent.click(screen.getByRole('switch', { name: 'Aktifkan Auto Partial Close' }))
    expect(
      screen.getByText('Saat profit +1R, tutup 50% lot awal secara otomatis.'),
    ).toBeInTheDocument()

    // Tambah tahap kedua pada akun lokal -> catatan versi tampil dengan bahasa ramah user
    fireEvent.click(screen.getAllByRole('button', { name: /Tambah Tahap/i })[0]!)
    expect(
      screen.getByText(
        'Pastikan aplikasi MT5 EA / Desktop / Android sudah versi terbaru agar semua tahap berjalan penuh. Versi lama hanya menjalankan tahap 1.',
      ),
    ).toBeInTheDocument()
  })
})
