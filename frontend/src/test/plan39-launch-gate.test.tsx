import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { hasActiveLaunchPromo, isBillingHiddenForUser } from '@/lib/billing-visibility'
import type { PublicPlan } from '@/types/admin'
import type { PublicStatus } from '@/types/system'

function makeStatus(overrides: Partial<PublicStatus> = {}): PublicStatus {
  return {
    mode: 'normal',
    message: '',
    server_time: '2027-01-15T00:00:00Z',
    time_pair: { wib: '15 Jan 2027 07:00 WIB', ny: '14 Jan 2027 19:00 NY', utc: '2027-01-15T00:00:00Z' },
    market: {
      open: true,
      label: 'Buka',
      next_change: '2027-01-16T00:00:00Z',
      next_label: 'Tutup',
      next_change_pair: { wib: '', ny: '', utc: '' },
    },
    invite_only: false,
    access_mode: 'open',
    billing_hide_until_days_left: 0,
    launch_promo: null,
    ...overrides,
  }
}

const PLAN_FIXTURES: PublicPlan[] = [
  {
    code: 'free',
    name: 'Free',
    description: 'Gratis',
    price_usd_cents: 0,
    compare_at_usd_cents: 0,
    discount_percent: 0,
    interval: 'monthly',
    ila3_coming_soon: false,
    active: true,
    features: { max_symbols: '1', max_daily_signals_per_cycle: '2', account_limit: '0' },
  },
  {
    code: 'basic',
    name: 'Plus',
    description: '1 Akun Trading',
    price_usd_cents: 500,
    compare_at_usd_cents: 900,
    discount_percent: 44,
    interval: 'monthly',
    ila3_coming_soon: false,
    active: true,
    features: {
      account_limit: '1',
      max_symbols: '30',
      auto_execute: 'true',
      max_daily_trades: '-1',
      local_connector: 'true',
      ai_daily_quota: '15',
    },
    active_promo: {
      code: 'LAUNCHJAN',
      badge: 'Gratis Bulan ke-1',
      description: 'Promo pembukaan Januari',
      discount_type: 'percent',
      discount_value: 100,
      promo_price_usd_cents: 0,
      allow_free_checkout: true,
      max_redemptions: 500,
      remaining_quota: 420,
      ends_at: { utc: '2027-01-31T16:59:59Z', wib: '31 Jan 2027 · 23:59 WIB', ny: '' },
      require_discord_link: true,
      require_discord_member: true,
      min_discord_age_days: 0,
    },
  },
  {
    code: 'plus',
    name: 'Pro (2 Akun)',
    description: '2 Akun Trading',
    price_usd_cents: 1200,
    compare_at_usd_cents: 1900,
    discount_percent: 37,
    interval: 'monthly',
    ila3_coming_soon: true,
    active: true,
    features: { account_limit: '2', max_symbols: '30', max_symbols_ila3: '30', ai_daily_quota: '35' },
  },
  {
    code: 'plus_10',
    name: 'Pro (10 Akun)',
    description: '10 Akun Trading',
    price_usd_cents: 4200,
    compare_at_usd_cents: 6900,
    discount_percent: 39,
    interval: 'monthly',
    ila3_coming_soon: false,
    active: true,
    features: { account_limit: '10', max_symbols: '30', max_symbols_ila3: '30', ai_daily_quota: '35' },
  },
]

describe('Plan 39 — Billing Visibility Gate & Launch Pricing', () => {
  it('hides billing during launch window and re-opens automatically at H-N (Gate 2)', () => {
    const openPromoStatus = makeStatus({
      billing_hide_until_days_left: 3,
      launch_promo: {
        code: 'LAUNCHJAN',
        allowed_plans: ['basic'],
        max_redemptions: 500,
        remaining_quota: 100,
      },
    })

    expect(hasActiveLaunchPromo(openPromoStatus)).toBe(true)

    // Paid user with 16 days remaining (> 3) -> billing hidden
    expect(
      isBillingHiddenForUser(
        { tier: 'basic', tier_expires_at: '2027-01-31T00:00:00Z' },
        openPromoStatus,
        { now: new Date('2027-01-15T00:00:00Z') },
      ),
    ).toBe(true)

    // Paid user registering on Jan 30 ending Jan 31 (1 day left <= 3) -> billing visible
    expect(
      isBillingHiddenForUser(
        { tier: 'basic', tier_expires_at: '2027-01-31T16:59:59Z' },
        openPromoStatus,
        { now: new Date('2027-01-30T10:00:00Z') },
      ),
    ).toBe(false)

    // Free user while launch promo active -> billing hidden (directed to Dashboard claim card)
    expect(isBillingHiddenForUser({ tier: 'free', tier_expires_at: null }, openPromoStatus)).toBe(true)

    // Free user when launch promo is off -> billing visible
    expect(
      isBillingHiddenForUser(
        { tier: 'free', tier_expires_at: null },
        makeStatus({ billing_hide_until_days_left: 3, launch_promo: null }),
      ),
    ).toBe(false)

    // After January (hideDays = 0) -> always visible for non-pioneer web users
    expect(
      isBillingHiddenForUser(
        { tier: 'basic', tier_expires_at: '2027-02-28T00:00:00Z' },
        makeStatus({ billing_hide_until_days_left: 0 }),
      ),
    ).toBe(false)

    // Pioneer & nativeApp always hide billing
    expect(
      isBillingHiddenForUser({ tier: 'pioneer', tier_expires_at: null }, makeStatus({ billing_hide_until_days_left: 0 })),
    ).toBe(true)
    expect(
      isBillingHiddenForUser(
        { tier: 'basic', tier_expires_at: '2027-01-16T00:00:00Z' },
        makeStatus({ billing_hide_until_days_left: 0 }),
        { nativeApp: true },
      ),
    ).toBe(true)
  })

  it('hides Pro tier & renewal subtext on public pricing during Gate 1 and renders Discord CTA + VPS perks', () => {
    const { rerender } = render(
      <MemoryRouter>
        <PricingCardGrid
          plans={PLAN_FIXTURES}
          mode="public"
          hideProTier
          hideRenewalSubtext
          promoAudienceBadge="Promo Peluncuran"
          discordUrl="https://discord.gg/imaginary"
        />
      </MemoryRouter>,
    )

    // Gate 1: only Free & Plus cards visible; Pro hidden
    expect(screen.getByRole('heading', { name: 'Free' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Plus' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Pro' })).not.toBeInTheDocument()
    expect(screen.getByText('Promo Peluncuran')).toBeInTheDocument()
    expect(screen.queryByText(/lanjut \$5\/bulan/i)).not.toBeInTheDocument()

    // No "Trailing Stop" wording anywhere; Auto Position Management is shown
    expect(screen.getAllByText('Auto Position Management').length).toBeGreaterThan(0)
    expect(screen.queryByText(/trailing stop/i)).not.toBeInTheDocument()

    // Free plan Discord ILA AI popover includes external Discord CTA
    fireEvent.click(screen.getByRole('button', { name: 'Discord ILA AI' }))
    const discordLink = screen.getByRole('link', { name: /Gabung Discord/i })
    expect(discordLink).toHaveAttribute('href', 'https://discord.gg/imaginary')

    // When hideProTier is false, Pro shows Bonus 2 Slot VPS with Khusus 10 Akun badge on Pro 2
    rerender(
      <MemoryRouter>
        <PricingCardGrid
          plans={PLAN_FIXTURES}
          mode="public"
          hideProTier={false}
          discordUrl="https://discord.gg/imaginary"
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Pro' })).toBeInTheDocument()
    expect(screen.getByText('Khusus 10 Akun')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Pro 10 akun' }))
    expect(screen.queryByText('Khusus 10 Akun')).not.toBeInTheDocument()
    expect(screen.getByText('Bonus 2 Slot VPS (sesuai ketersediaan)')).toBeInTheDocument()
  })
})
