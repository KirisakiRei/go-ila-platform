import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import {
  TradeManagementSection,
  validateTradeManagement,
} from '@/features/accounts/components/TradeManagementSection'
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

  it('menolak trigger yang melewati Target TP (Ikuti Sinyal = 2R)', () => {
    const v = validateTradeManagement(null, [{ trigger_r: 1.9, move_sl_to_r: 0 }], [])
    expect(v.valid).toBe(false)
    expect(v.slErrors[0]).toBeDefined()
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

function Harness() {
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
        isLocalConnector={false}
      />
      <output data-testid="state">{JSON.stringify({ targetRR, sl, partial })}</output>
    </>
  )
}

const readState = () => JSON.parse(screen.getByTestId('state').textContent ?? '{}')

describe('TradeManagementSection', () => {
  it('preset Safe Runner 3R mengisi target, SL, dan partial sekaligus', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Safe Runner 3R' }))
    const s = readState()
    expect(s.targetRR).toBe(3)
    expect(s.sl).toHaveLength(2)
    expect(s.partial).toEqual([{ trigger_r: 1.5, percent: 50 }])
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
    fireEvent.click(screen.getByRole('button', { name: 'Safe Runner 3R' }))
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
})
