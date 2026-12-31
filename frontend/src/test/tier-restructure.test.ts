import { describe, expect, it } from 'vitest'
import {
  ALL_TIERS,
  PLUS_TIERS,
  PUBLIC_PAID_TIERS,
  canAutoExecute,
  canUseAI,
  canUseLocalConnector,
  isPlusTier,
  normalizeTier,
  tierAIDailyQuota,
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
    expect(tierMaxSymbols('basic')).toBe(30)
    expect(tierMaxSymbols('plus')).toBe(30)
    expect(tierMaxSymbols('plus_5')).toBe(30)

    expect(tierMaxSymbolsILA3('free')).toBe(0)
    expect(tierMaxSymbolsILA3('basic')).toBe(0)
    expect(tierMaxSymbolsILA3('plus')).toBe(30)
    expect(tierMaxSymbolsILA3('pioneer')).toBe(30)

    expect(tierAIDailyQuota('free')).toBe(0)
    expect(tierAIDailyQuota('basic')).toBe(15)
    expect(tierAIDailyQuota('plus')).toBe(35)
    expect(tierAIDailyQuota('plus_10')).toBe(35)
    expect(tierAIDailyQuota('pioneer')).toBe(100)

    expect(tierLabel('basic')).toBe('Plus')
    expect(tierLabel('plus_5')).toBe('Pro')
    expect(tierLabelAdmin('plus_5')).toBe('Pro · 5 akun')
  })

  it('formats Pricing v2 plan features into concise Indonesian ChatGPT x Claude copy', () => {
    const plusPlan: PublicPlan = {
      code: 'plus_5',
      name: 'Pro (5 Akun)',
      description: 'Paket Pro 5 Akun',
      price_usd_cents: 2400,
      compare_at_usd_cents: 3900,
      discount_percent: 38,
      interval: 'monthly',
      ila3_coming_soon: true,
      active: true,
      features: {
        max_symbols: '30',
        max_cycles: '4',
        max_symbols_ila3: '30',
        account_limit: '5',
        auto_execute: 'true',
        max_daily_trades: '-1',
        local_connector: 'true',
        ai_daily_quota: '35',
      },
    }

    const copy = getPlanCardCopy(plusPlan)
    expect(copy.headline).toBe('Pro')
    expect(copy.groups).toHaveLength(4)
    const labels = formatPlanBenefits(plusPlan).map((b) => b.label)
    expect(labels).toContain('5 Akun Trading aktif')
    expect(labels).toContain('30 pair di strategi ILA 2.0 & 3.0')
    expect(labels).toContain('Strategi ILA 3.0')
    expect(labels).toContain('Discord ILA AI')
    expect(labels).toContain('Private ILA AI (35 pertanyaan/hari)')
    expect(labels).toContain('Auto Position Management')
    expect(labels.some((l) => l.toLowerCase().includes('trailing'))).toBe(false)
    expect(labels.some((l) => l.toLowerCase().includes('backtest'))).toBe(false)

    const freePlan: PublicPlan = {
      ...plusPlan,
      code: 'free',
      name: 'Free',
      price_usd_cents: 0,
      features: { max_symbols: '1', account_limit: '0', auto_execute: 'false', local_connector: 'false', ai_daily_quota: '0' },
    }
    const freeAiGroup = getPlanCardCopy(freePlan).groups.find((g) => g.id === 'ai')
    expect(freeAiGroup?.items).toHaveLength(2)
    expect(freeAiGroup?.items[0]).toMatchObject({ id: 'discord_ai', label: 'Discord ILA AI', included: true })
    expect(freeAiGroup?.items[1]).toMatchObject({ id: 'private_ai', label: 'Private ILA AI', included: false })
  })

  it('formats UTC timestamp into concise WIB date without hour/minute noise', () => {
    expect(formatDateWIB('2027-02-14T18:00:00Z')).toBe('15 Feb 2027')
    expect(formatDateWIB('')).toBe('—')
    expect(formatDateWIB('not-a-date')).toBe('—')
  })
})
