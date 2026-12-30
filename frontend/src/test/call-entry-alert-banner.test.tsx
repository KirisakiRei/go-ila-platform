import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  CallEntryAlertBanner,
  formatInstrumentDistance,
} from '@/features/signals/components/CallEntryAlertBanner'
import type { BrokerAccount, Signal } from '@/types/api'

const issueMutateAsync = vi.fn()
const confirmMutateAsync = vi.fn()
const declineMutateAsync = vi.fn()
const mockAccounts = vi.fn<() => { data: BrokerAccount[] }>()

vi.mock('@/lib/queries', () => ({
  useAccounts: () => mockAccounts(),
  useIssueApproval: () => ({ mutateAsync: issueMutateAsync, isPending: false, data: undefined }),
  useConfirmApproval: () => ({ mutateAsync: confirmMutateAsync, isPending: false, data: undefined, error: null }),
  useDeclineApproval: () => ({ mutateAsync: declineMutateAsync, isPending: false, data: undefined, error: null }),
}))

describe('formatInstrumentDistance', () => {
  it('formats crypto distance in USD and percent instead of bogus millions of pips', () => {
    const out = formatInstrumentDistance('BTCUSDT', 67000, 328.7, '-')
    expect(out).toMatch(/^-\$328[,.]70 \(0[,.]49%\)$/)
    expect(out).not.toContain('pips')
  })

  it('formats index, gold, JPY, and major forex pairs accurately', () => {
    expect(formatInstrumentDistance('USTEC', 21000, 45.5, '+')).toMatch(/^\+45[,.]5 poin$/)
    expect(formatInstrumentDistance('XAUUSD', 3680, 7.0, '-')).toMatch(/^-70[,.]0 pips$/)
    expect(formatInstrumentDistance('USDJPY', 152.5, 0.35, '+')).toMatch(/^\+35[,.]0 pips$/)
    expect(formatInstrumentDistance('EURUSD', 1.085, 0.0012, '-')).toMatch(/^-12[,.]0 pips$/)
  })
})

describe('CallEntryAlertBanner multi-account execution', () => {
  beforeEach(() => {
    issueMutateAsync.mockReset()
    confirmMutateAsync.mockReset()
    declineMutateAsync.mockReset()
    mockAccounts.mockReturnValue({
      data: [
        {
          id: 'acc-1',
          broker_type: 'matchtrader',
          label: 'ryn-mt',
          external_account_id: 'MT-1',
          mode: 'auto',
          risk_mode: 'percent',
          risk_percent: 1,
          fixed_lot: 0,
          max_daily_trades: 3,
          max_win_stop: 1,
          is_active: true,
          is_frozen: false,
          is_dry_run: false,
          has_credential: true,
        } as unknown as BrokerAccount,
        {
          id: 'acc-2',
          broker_type: 'binance_futures',
          label: 'Binance Live',
          external_account_id: 'BN-1',
          mode: 'manual',
          risk_mode: 'percent',
          risk_percent: 1,
          fixed_lot: 0,
          max_daily_trades: 3,
          max_win_stop: 1,
          is_active: true,
          is_frozen: false,
          is_dry_run: false,
          has_credential: true,
        } as unknown as BrokerAccount,
      ],
    })
  })

  it('allows selecting target broker account and forwards brokerAccountID to issue and confirm', async () => {
    issueMutateAsync.mockResolvedValue({ token: 'tok-123', can_confirm: true })
    confirmMutateAsync.mockResolvedValue({ status: 'CONSUMED', message: 'OK' })

    const sig: Signal = {
      signal_id: 'sig-btc-1',
      symbol: 'BTCUSDT',
      strategy_version: 'ila-2.0',
      engine_version: '2.0',
      htf: 'H1',
      ltf: 'M5',
      direction: 'BUY',
      entry_price: 67000,
      stop_loss: 66671.3,
      take_profit: 67657.4,
      risk_reward: 2.0,
      status: 'READY_TO_ENTRY',
      summary: 'CISD valid',
      next_action: 'Entry',
      reject_reason: '',
      published_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      can_confirm: true,
      delayed: false,
      eligible_account_ids: ['acc-1', 'acc-2'],
    }

    const user = userEvent.setup()
    render(<CallEntryAlertBanner signals={[sig]} />)

    // Pastikan BTCUSDT ditampilkan dalam USD, bukan jutaan pips
    expect(screen.getByText(/-\$328[,.]70 .*batas risiko/)).toBeInTheDocument()

    const trigger = screen.getByRole('combobox', { name: 'Pilih akun eksekusi' })
    await user.click(trigger)
    await user.click(screen.getByRole('option', { name: /Binance Live/i }))
    await user.click(screen.getByRole('button', { name: /Eksekusi di Binance Live/i }))

    expect(issueMutateAsync).toHaveBeenCalledWith({
      signalID: 'sig-btc-1',
      brokerAccountID: 'acc-2',
    })
    expect(confirmMutateAsync).toHaveBeenCalledWith({
      token: 'tok-123',
      brokerAccountID: 'acc-2',
    })

    // Setelah acc-2 dieksekusi, dropdown hilang karena tinggal 1 akun (acc-1) yang masih bisa dieksekusi.
    expect(screen.queryByLabelText('Pilih akun eksekusi')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Eksekusi di ryn-mt/i })).toBeEnabled()
  })

  it('executes all remaining eligible accounts when "Semua akun tersisa" is selected', async () => {
    issueMutateAsync
      .mockResolvedValueOnce({ token: 'tok-1', can_confirm: true })
      .mockResolvedValueOnce({ token: 'tok-2', can_confirm: true })
    confirmMutateAsync
      .mockResolvedValueOnce({ status: 'CONSUMED', message: 'OK 1' })
      .mockResolvedValueOnce({ status: 'CONSUMED', message: 'OK 2' })

    const sig: Signal = {
      signal_id: 'sig-btc-all',
      symbol: 'BTCUSDT',
      strategy_version: 'ila-2.0',
      engine_version: '2.0',
      htf: 'H1',
      ltf: 'M5',
      direction: 'BUY',
      entry_price: 67000,
      stop_loss: 66671.3,
      take_profit: 67657.4,
      risk_reward: 2.0,
      status: 'READY_TO_ENTRY',
      summary: 'CISD valid',
      next_action: 'Entry',
      reject_reason: '',
      published_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      can_confirm: true,
      delayed: false,
      eligible_account_ids: ['acc-1', 'acc-2'],
    }

    const user = userEvent.setup()
    render(<CallEntryAlertBanner signals={[sig]} />)

    const trigger = screen.getByRole('combobox', { name: 'Pilih akun eksekusi' })
    await user.click(trigger)
    await user.click(screen.getByRole('option', { name: /Semua akun tersisa/i }))
    await user.click(screen.getByRole('button', { name: /Eksekusi di 2 Akun/i }))

    expect(issueMutateAsync).toHaveBeenCalledTimes(2)
    expect(confirmMutateAsync).toHaveBeenCalledTimes(2)
    expect(screen.getByText(/Order terkirim ke 2\/2 akun/i)).toBeInTheDocument()
  })
})
