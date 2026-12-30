import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { FeatureInfoPopover } from '@/components/pricing/FeatureInfoPopover'
import { PlanComparisonTable } from '@/components/pricing/PlanComparisonTable'
import { PricingCardGrid, computeDiscountPercent } from '@/components/pricing/PricingCardGrid'
import { Ila3UnderDevState } from '@/features/signals/components/Ila3UnderDevState'
import type { PublicPlan } from '@/types/admin'

const SAMPLE_PLANS: PublicPlan[] = [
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
    description: 'Plus',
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
  },
  {
    code: 'plus',
    name: 'Pro (2 Akun)',
    description: 'Pro 2',
    price_usd_cents: 1200,
    compare_at_usd_cents: 1900,
    discount_percent: 37,
    interval: 'monthly',
    ila3_coming_soon: true,
    active: true,
    features: { account_limit: '2', max_symbols: '30', max_symbols_ila3: '30', ai_daily_quota: '35' },
  },
  {
    code: 'plus_3',
    name: 'Pro (3 Akun)',
    description: 'Pro 3',
    price_usd_cents: 1600,
    compare_at_usd_cents: 2500,
    discount_percent: 36,
    interval: 'monthly',
    ila3_coming_soon: true,
    active: true,
    features: { account_limit: '3', max_symbols: '30', max_symbols_ila3: '30', ai_daily_quota: '35' },
  },
  {
    code: 'plus_5',
    name: 'Pro (5 Akun)',
    description: 'Pro 5',
    price_usd_cents: 2400,
    compare_at_usd_cents: 3900,
    discount_percent: 38,
    interval: 'monthly',
    ila3_coming_soon: false,
    active: true,
    features: { account_limit: '5', max_symbols: '30', max_symbols_ila3: '30', ai_daily_quota: '35' },
  },
  {
    code: 'plus_10',
    name: 'Pro (10 Akun)',
    description: 'Pro 10',
    price_usd_cents: 4200,
    compare_at_usd_cents: 6900,
    discount_percent: 39,
    interval: 'monthly',
    ila3_coming_soon: false,
    active: true,
    features: { account_limit: '10', max_symbols: '30', max_symbols_ila3: '30', ai_daily_quota: '35' },
  },
]

describe('PricingCardGrid (Plan 35)', () => {
  it('computes compare-at discount percent accurately', () => {
    expect(computeDiscountPercent(300, 500)).toBe(40)
    expect(computeDiscountPercent(500, 900)).toBe(44)
    expect(computeDiscountPercent(1700, 3000)).toBe(43)
    expect(computeDiscountPercent(500, 500)).toBe(0)
    expect(computeDiscountPercent(500, 0)).toBe(0)
  })

  it('switches Plus account tabs 2 | 3 | 5 | 10 and updates price, discount badge, symmetric features, and popover', () => {
    render(
      <MemoryRouter>
        <PricingCardGrid plans={SAMPLE_PLANS} mode="public" />
      </MemoryRouter>,
    )

    // Default Pro 2 akun ($12, coret $19, Hemat 37%)
    expect(screen.getByRole('heading', { name: 'Free' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Plus' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Pro' })).toBeInTheDocument()
    expect(screen.getByText('30 pair di strategi ILA 2.0')).toBeInTheDocument()
    expect(screen.getByText('30 pair di strategi ILA 2.0 & 3.0')).toBeInTheDocument()
    expect(screen.getByText('Discord ILA AI')).toBeInTheDocument()
    expect(screen.getByText('Private ILA AI (15 pertanyaan/hari)')).toBeInTheDocument()
    expect(screen.getByText('Private ILA AI (35 pertanyaan/hari)')).toBeInTheDocument()
    expect(screen.getByText('2 Akun Trading aktif')).toBeInTheDocument()
    expect(screen.getAllByText('Strategi ILA 3.0').length).toBeGreaterThan(0)

    // Klik fitur membuka popover penjelasan dan Escape menutupnya
    fireEvent.click(screen.getByRole('button', { name: '30 pair di strategi ILA 2.0' }))
    expect(screen.getByText('Pantau pair sesuai pilihanmu')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('Pantau pair sesuai pilihanmu')).not.toBeInTheDocument()

    // Pindah ke tab 10 akun ($42, coret $69, Hemat 39%, Bonus 2 Slot VPS aktif)
    fireEvent.click(screen.getByRole('tab', { name: 'Pro 10 akun' }))
    expect(screen.getByText('10 Akun Trading aktif')).toBeInTheDocument()
    expect(screen.getByText('Hemat 39%')).toBeInTheDocument()
    expect(screen.getByText('Bonus 2 Slot VPS (sesuai ketersediaan)')).toBeInTheDocument()
  })

  it('renders PlanComparisonTable with grouped rows and syncs Pro selector', () => {
    const onPlusChange = vi.fn()
    render(
      <MemoryRouter>
        <PlanComparisonTable
          allPlans={SAMPLE_PLANS}
          selectedPlusCode="plus"
          onPlusVariantChange={onPlusChange}
        />
      </MemoryRouter>,
    )

    expect(screen.getByText('ILA Signal')).toBeInTheDocument()
    expect(screen.getByText('ILA Auto Trade')).toBeInTheDocument()
    expect(screen.getByText('ILA AI')).toBeInTheDocument()
    expect(screen.getByText('Mentorship & Perks')).toBeInTheDocument()
    expect(screen.getByText('30 pair (ILA 2.0)')).toBeInTheDocument()
    expect(screen.getByText('Private (15/hari)')).toBeInTheDocument()
    expect(screen.getByText('Private (35/hari)')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Pro 5 akun' }))
    expect(onPlusChange).toHaveBeenCalledWith('plus_5')
  })

  it('supports billing mode in PlanComparisonTable with logged-in plan actions instead of register links', () => {
    const onSelect = vi.fn()
    const onPlusChange = vi.fn()
    render(
      <MemoryRouter>
        <PlanComparisonTable
          allPlans={SAMPLE_PLANS}
          selectedPlusCode="plus_5"
          onPlusVariantChange={onPlusChange}
          mode="billing"
          currentTier="plus"
          hasActivePaidSub
          onSelectPlan={onSelect}
        />
      </MemoryRouter>,
    )

    // Tidak ada link ke /app/register pada mode billing
    expect(screen.queryByRole('link', { name: /Mulai Gratis|Pilih Plus|Pilih Pro/i })).not.toBeInTheDocument()

    // Plus (basic) < Pro (plus) -> tombol Pindah ke Plus memicu downgrade
    fireEvent.click(screen.getByRole('button', { name: 'Pindah ke Plus' }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'basic' }), 'downgrade')

    // Pro 5 > Pro 2 -> tombol Upgrade ke Pro memicu upgrade
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade ke Pro' }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'plus_5' }), 'upgrade')

    // Tab selector Pro tetap sinkron
    fireEvent.click(screen.getByRole('tab', { name: 'Pro 10 akun' }))
    expect(onPlusChange).toHaveBeenCalledWith('plus_10')
  })

  it('emits upgrade for higher tier and downgrade schedule for lower tier in billing mode', () => {
    const onSelect = vi.fn()
    render(
      <MemoryRouter>
        <PricingCardGrid
          plans={SAMPLE_PLANS}
          mode="billing"
          currentTier="plus"
          hasActivePaidSub
          onSelectPlan={onSelect}
        />
      </MemoryRouter>,
    )

    // Plus (basic) < Pro (plus) -> Pindah ke Plus (downgrade)
    fireEvent.click(screen.getByRole('button', { name: /Pindah ke Plus/i }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'basic' }), 'downgrade')

    // Pro 5 > Pro 2 -> Upgrade
    fireEvent.click(screen.getByRole('tab', { name: 'Pro 5 akun' }))
    fireEvent.click(screen.getByRole('button', { name: /Upgrade ke Pro/i }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'plus_5' }), 'upgrade')
  })

  it('renders clean ILA 3.0 Under Development panel without raw flags or cycle UI', () => {
    const onBack = vi.fn()
    render(<Ila3UnderDevState id="panel-ila3" labelledBy="tab-ila3" onBackToIla2={onBack} />)

    expect(screen.getByRole('tabpanel')).toBeInTheDocument()
    expect(screen.getByText('ILA 3.0')).toBeInTheDocument()
    expect(screen.getByText('Sedang dalam pengembangan.')).toBeInTheDocument()
    expect(screen.queryByText(/ILA3_UNDER_DEVELOPMENT/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Mode Pratinjau Admin/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Kembali ke ILA 2\.0/i }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('delays FeatureInfoPopover hover open by 260ms and cancels on quick leave', () => {
    vi.useFakeTimers()
    try {
      render(
        <MemoryRouter>
          <FeatureInfoPopover
            label="5 pair di strategi ILA 2.0"
            title="Pantau pair sesuai pilihan Anda"
            description="Pilih pair favorit Anda."
          />
        </MemoryRouter>,
      )

      const trigger = screen.getByRole('button', { name: '5 pair di strategi ILA 2.0' })

      // Hover singkat (<260ms) lalu leave tidak boleh membuka popover
      fireEvent.mouseEnter(trigger)
      act(() => {
        vi.advanceTimersByTime(150)
      })
      expect(screen.queryByRole('region', { name: 'Pantau pair sesuai pilihan Anda' })).not.toBeInTheDocument()

      fireEvent.mouseLeave(trigger)
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(screen.queryByRole('region', { name: 'Pantau pair sesuai pilihan Anda' })).not.toBeInTheDocument()

      // Hover >= 260ms membuka popover
      fireEvent.mouseEnter(trigger)
      act(() => {
        vi.advanceTimersByTime(259)
      })
      expect(screen.queryByRole('region', { name: 'Pantau pair sesuai pilihan Anda' })).not.toBeInTheDocument()

      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(screen.getByRole('region', { name: 'Pantau pair sesuai pilihan Anda' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
