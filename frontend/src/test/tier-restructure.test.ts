import { describe, expect, it } from 'vitest'
import {
  ALL_TIERS,
  PUBLIC_PAID_TIERS,
  canAutoExecute,
  canUseAI,
  canUseBacktest,
  canUseLocalConnector,
  normalizeTier,
  tierAIDailyQuota,
  tierBacktestDailyQuota,
  tierDailyTradeWarnAt,
  tierLabel,
  tierMaxAccounts,
  tierMaxDailyTrades,
  tierMaxSymbols,
  tierMaxSymbolsILA3,
} from '@/lib/tier'
import { formatPlanBenefits } from '@/pages/public/lib/plan-benefits'
import type { PublicPlan } from '@/types/admin'

describe('5-tier helper & plan benefits (Plan 30)', () => {
  it('enforces exact capability gates across free, basic, plus, ultimate, pioneer', () => {
    expect(ALL_TIERS).toEqual(['free', 'basic', 'plus', 'ultimate', 'pioneer'])
    expect(PUBLIC_PAID_TIERS).toEqual(['basic', 'plus', 'ultimate'])

    expect(canAutoExecute('free')).toBe(false)
    expect(canAutoExecute('basic')).toBe(false)
    expect(canAutoExecute('plus')).toBe(true)
    expect(canAutoExecute('ultimate')).toBe(true)
    expect(canAutoExecute('pioneer')).toBe(true)

    expect(canUseLocalConnector('plus')).toBe(false)
    expect(canUseLocalConnector('ultimate')).toBe(true)
    expect(canUseLocalConnector('pioneer')).toBe(true)

    expect(canUseBacktest('basic')).toBe(false)
    expect(canUseBacktest('plus')).toBe(true)
    expect(canUseBacktest('ultimate')).toBe(true)
    expect(canUseBacktest('pioneer')).toBe(true)

    expect(canUseAI('free')).toBe(false)
    expect(canUseAI('basic')).toBe(true)
    expect(canUseAI('pioneer')).toBe(true)
  })

  it('returns accurate limits & warning thresholds per tier', () => {
    expect(tierMaxAccounts('free')).toBe(0)
    expect(tierMaxAccounts('basic')).toBe(1)
    expect(tierMaxAccounts('plus')).toBe(2)
    expect(tierMaxAccounts('ultimate')).toBe(5)
    expect(tierMaxAccounts('pioneer')).toBe(10)

    expect(tierMaxDailyTrades('basic')).toBe(1)
    expect(tierMaxDailyTrades('plus')).toBe(3)
    expect(tierMaxDailyTrades('ultimate')).toBe(5)
    expect(tierMaxDailyTrades('pioneer')).toBe(5)

    expect(tierDailyTradeWarnAt('plus')).toBe(0)
    expect(tierDailyTradeWarnAt('ultimate')).toBe(3)
    expect(tierDailyTradeWarnAt('pioneer')).toBe(0)

    expect(tierMaxSymbols('free')).toBe(1)
    expect(tierMaxSymbols('basic')).toBe(6)
    expect(tierMaxSymbols('plus')).toBe(12)
    expect(tierMaxSymbols('ultimate')).toBe(15)
    expect(tierMaxSymbols('pioneer')).toBe(20)

    expect(tierMaxSymbolsILA3('free')).toBe(0)
    expect(tierMaxSymbolsILA3('basic')).toBe(1)
    expect(tierMaxSymbolsILA3('ultimate')).toBe(15)

    expect(tierBacktestDailyQuota('basic')).toBe(0)
    expect(tierBacktestDailyQuota('plus')).toBe(10)
    expect(tierBacktestDailyQuota('ultimate')).toBe(20)
    expect(tierBacktestDailyQuota('pioneer')).toBe(30)

    expect(tierAIDailyQuota('free')).toBe(0)
    expect(tierAIDailyQuota('basic')).toBe(20)
    expect(tierAIDailyQuota('plus')).toBe(50)
    expect(tierAIDailyQuota('ultimate')).toBe(100)
    expect(tierAIDailyQuota('pioneer')).toBe(100)

    expect(normalizeTier('PIONEER')).toBe('pioneer')
    expect(normalizeTier('unknown')).toBe('free')
    expect(tierLabel('pioneer')).toBe('Pioneer')
  })

  it('formats ultimate plan features into readable Indonesian benefits', () => {
    const ultimatePlan: PublicPlan = {
      code: 'ultimate',
      name: 'Ultimate',
      description: 'Paket Ultimate',
      price_usd_cents: 900,
      interval: 'monthly',
      ila3_coming_soon: false,
      active: true,
      features: {
        max_symbols: '15',
        max_cycles: '4',
        max_symbols_ila3: '15',
        account_limit: '5',
        auto_execute: 'true',
        max_daily_trades: '5',
        local_connector: 'true',
        backtest_enabled: 'true',
        backtest_daily_quota: '20',
        ai_daily_quota: '100',
      },
    }

    const labels = formatPlanBenefits(ultimatePlan).map((b) => b.label)
    expect(labels.some((l) => l.includes('15 pair'))).toBe(true)
    expect(labels.some((l) => l.includes('5 akun broker') && l.includes('5 trade/hari'))).toBe(true)
    expect(labels.some((l) => l.includes('Local Connector'))).toBe(true)
    expect(labels.some((l) => l.includes('Backtest historis (20× per hari)'))).toBe(true)
    expect(labels.some((l) => l.includes('ILA AI (100 chat/hari)'))).toBe(true)
  })
})
