import { describe, expect, it } from 'vitest'
import {
  ALL_TIERS,
  PLUS_TIERS,
  PUBLIC_PAID_TIERS,
  canAutoExecute,
  canUseAI,
  canUseBacktest,
  canUseLocalConnector,
  isPlusTier,
  normalizeTier,
  tierAIDailyQuota,
  tierBacktestDailyQuota,
  tierDailyTradeWarnAt,
  tierLabel,
  tierLabelAdmin,
  tierMaxAccounts,
  tierMaxDailyTrades,
  tierMaxSymbols,
  tierMaxSymbolsILA3,
  tierRank,
} from '@/lib/tier'
import { formatPlanBenefits, getPlanCardCopy } from '@/pages/public/lib/plan-benefits'
import { formatDateWIB } from '@/features/admin/lib/format'
import type { PublicPlan } from '@/types/admin'

describe('Pricing v2 tier helper & plan benefits (Plan 35)', () => {
  it('enforces exact capability gates across free, basic, plus variants, and pioneer', () => {
    expect(ALL_TIERS).toEqual([
      'free',
      'basic',
      'plus',
      'plus_3',
      'plus_5',
      'plus_10',
      'ultimate',
      'pioneer',
    ])
    expect(PLUS_TIERS).toEqual(['plus', 'plus_3', 'plus_5', 'plus_10'])
    expect(PUBLIC_PAID_TIERS).toEqual(['basic', 'plus', 'plus_3', 'plus_5', 'plus_10'])

    expect(normalizeTier('PLUS_5')).toBe('plus_5')
    expect(normalizeTier('unknown')).toBe('free')
    expect(isPlusTier('plus')).toBe(true)
    expect(isPlusTier('plus_10')).toBe(true)
    expect(isPlusTier('basic')).toBe(false)

    // Auto execute & local connector aktif mulai Basic ke atas
    expect(canAutoExecute('free')).toBe(false)
    expect(canAutoExecute('basic')).toBe(true)
    expect(canAutoExecute('plus')).toBe(true)
    expect(canAutoExecute('plus_10')).toBe(true)
    expect(canAutoExecute('pioneer')).toBe(true)

    expect(canUseLocalConnector('free')).toBe(false)
    expect(canUseLocalConnector('basic')).toBe(true)
    expect(canUseLocalConnector('plus')).toBe(true)
    expect(canUseLocalConnector('plus_5')).toBe(true)
    expect(canUseLocalConnector('pioneer')).toBe(true)

    // Backtest hanya khusus admin/superadmin
    expect(canUseBacktest('plus', 'user')).toBe(false)
    expect(canUseBacktest('pioneer', 'user')).toBe(false)
    expect(canUseBacktest('free', 'admin')).toBe(true)
    expect(canUseBacktest('free', 'superadmin')).toBe(true)

    // ILA AI aktif mulai Basic ke atas
    expect(canUseAI('free')).toBe(false)
    expect(canUseAI('basic')).toBe(true)
    expect(canUseAI('plus_3')).toBe(true)
    expect(canUseAI('pioneer')).toBe(true)
  })

  it('returns accurate limits, rankings, and quotas per tier', () => {
    expect(tierRank('free')).toBeLessThan(tierRank('basic'))
    expect(tierRank('basic')).toBeLessThan(tierRank('plus'))
    expect(tierRank('plus')).toBeLessThan(tierRank('plus_3'))
    expect(tierRank('plus_3')).toBeLessThan(tierRank('plus_5'))
    expect(tierRank('plus_5')).toBeLessThan(tierRank('plus_10'))

    expect(tierMaxAccounts('free')).toBe(0)
    expect(tierMaxAccounts('basic')).toBe(1)
    expect(tierMaxAccounts('plus')).toBe(2)
    expect(tierMaxAccounts('plus_3')).toBe(3)
    expect(tierMaxAccounts('plus_5')).toBe(5)
    expect(tierMaxAccounts('plus_10')).toBe(10)
    expect(tierMaxAccounts('pioneer')).toBe(10)

    expect(tierMaxDailyTrades('free')).toBe(0)
    expect(tierMaxDailyTrades('basic')).toBe(-1)
    expect(tierMaxDailyTrades('plus')).toBe(-1)
    expect(tierMaxDailyTrades('plus_10')).toBe(-1)
    expect(tierDailyTradeWarnAt('basic')).toBe(0)

    expect(tierMaxSymbols('free')).toBe(1)
    expect(tierMaxSymbols('basic')).toBe(15)
    expect(tierMaxSymbols('plus')).toBe(-1)
    expect(tierMaxSymbols('plus_5')).toBe(-1)

    expect(tierMaxSymbolsILA3('free')).toBe(0)
    expect(tierMaxSymbolsILA3('basic')).toBe(0)
    expect(tierMaxSymbolsILA3('plus')).toBe(-1)
    expect(tierMaxSymbolsILA3('pioneer')).toBe(-1)

    expect(tierAIDailyQuota('free')).toBe(0)
    expect(tierAIDailyQuota('basic')).toBe(25)
    expect(tierAIDailyQuota('plus')).toBe(80)
    expect(tierAIDailyQuota('plus_10')).toBe(80)
    expect(tierAIDailyQuota('pioneer')).toBe(100)

    expect(tierBacktestDailyQuota('plus')).toBe(0)
    expect(tierLabel('plus_5')).toBe('Plus')
    expect(tierLabelAdmin('plus_5')).toBe('Plus · 5 akun')
  })

  it('formats Pricing v2 plan features into concise Indonesian ChatGPT x Claude copy', () => {
    const plusPlan: PublicPlan = {
      code: 'plus_5',
      name: 'Plus (5 Akun)',
      description: 'Paket Plus 5 Akun',
      price_usd_cents: 1000,
      compare_at_usd_cents: 1800,
      discount_percent: 44,
      interval: 'monthly',
      ila3_coming_soon: true,
      active: true,
      features: {
        max_symbols: '-1',
        max_cycles: '4',
        max_symbols_ila3: '-1',
        account_limit: '5',
        auto_execute: 'true',
        max_daily_trades: '-1',
        local_connector: 'true',
        ai_daily_quota: '80',
      },
    }

    const copy = getPlanCardCopy(plusPlan)
    expect(copy.headline).toBe('Plus')
    expect(copy.subtitle).toBe('Multi-akun, semua pair, dan kuota ILA AI lebih besar')
    expect(copy.listHeader).toBe('Semua di Basic, ditambah:')
    const labels = formatPlanBenefits(plusPlan).map((b) => b.label)
    expect(labels).toContain('5 akun broker aktif sekaligus')
    expect(labels).toContain('Semua pair ILA 2.0')
    expect(labels).toContain('Akses awal ILA 3.0 saat rilis')
    expect(labels).toContain('Asisten ILA AI hingga 80 pertanyaan per hari')
    expect(labels.some((l) => l.toLowerCase().includes('backtest'))).toBe(false)
  })

  it('formats UTC timestamp into concise WIB date without hour/minute noise', () => {
    expect(formatDateWIB('2027-02-14T18:00:00Z')).toBe('15 Feb 2027')
    expect(formatDateWIB('')).toBe('—')
    expect(formatDateWIB('not-a-date')).toBe('—')
  })
})
