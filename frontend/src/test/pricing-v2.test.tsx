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
    name: 'Basic',
    description: 'Basic',
    price_usd_cents: 300,
    compare_at_usd_cents: 500,
    discount_percent: 40,
    interval: 'monthly',
    ila3_coming_soon: false,
    active: true,
    features: {
      account_limit: '1',
      max_symbols: '5',
      auto_execute: 'true',
      max_daily_trades: '-1',
      local_connector: 'true',
      ai_daily_quota: '15',
    },
  },
  {
    code: 'plus',
    name: 'Plus (2 Akun)',
    description: 'Plus 2',
    price_usd_cents: 500,
    compare_at_usd_cents: 900,
    discount_percent: 44,
    interval: 'monthly',
    ila3_coming_soon: true,
    active: true,
    features: { account_limit: '2', max_symbols: '-1', max_symbols_ila3: '-1', ai_daily_quota: '50' },
  },
  {
    code: 'plus_3',
    name: 'Plus (3 Akun)',
    description: 'Plus 3',
    price_usd_cents: 700,
    compare_at_usd_cents: 1200,
    discount_percent: 42,
    interval: 'monthly',
    ila3_coming_soon: true,
    active: true,
    features: { account_limit: '3', max_symbols: '-1', max_symbols_ila3: '-1', ai_daily_quota: '50' },
  },
  {
    code: 'plus_5',
    name: 'Plus (5 Akun)',
    description: 'Plus 5',
    price_usd_cents: 1000,
    compare_at_usd_cents: 1800,
    discount_percent: 44,
    interval: 'monthly',
    ila3_coming_soon: false,
    active: true,
    features: { account_limit: '5', max_symbols: '-1', max_symbols_ila3: '-1', ai_daily_quota: '50' },
  },
  {
    code: 'plus_10',
    name: 'Plus (10 Akun)',
    description: 'Plus 10',
    price_usd_cents: 1700,
    compare_at_usd_cents: 3000,
    discount_percent: 43,
    interval: 'monthly',
    ila3_coming_soon: false,
    active: true,
    features: { account_limit: '10', max_symbols: '-1', max_symbols_ila3: '-1', ai_daily_quota: '50' },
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

    // Default Plus 2 akun ($5, coret $9, Hemat 44%, ILA 3.0 coming soon)
    expect(screen.getByRole('heading', { name: 'Free' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Basic' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Plus' })).toBeInTheDocument()
    expect(screen.getByText('5 pair di strategi ILA 2.0')).toBeInTheDocument()
    expect(screen.getByText('Asisten ILA AI (15 pertanyaan/hari)')).toBeInTheDocument()
    expect(screen.getByText('Asisten ILA AI (50 pertanyaan/hari)')).toBeInTheDocument()
    expect(screen.getByText('2 akun broker aktif')).toBeInTheDocument()
    expect(screen.getByText('Strategi ILA 3.0 (akses awal)')).toBeInTheDocument()

    // Klik fitur membuka popover penjelasan ASD-STE100 dan Escape menutupnya
    fireEvent.click(screen.getByRole('button', { name: '5 pair di strategi ILA 2.0' }))
    expect(screen.getByText('Pantau pair sesuai pilihan Anda')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('Pantau pair sesuai pilihan Anda')).not.toBeInTheDocument()

    // Pindah ke tab 10 akun ($17, coret $30, Hemat 43%, ILA 3.0 aktif)
    fireEvent.click(screen.getByRole('tab', { name: 'Plus 10 akun' }))
    expect(screen.getByText('10 akun broker aktif')).toBeInTheDocument()
    expect(screen.getByText('Hemat 43%')).toBeInTheDocument()
    expect(screen.getByText('Strategi ILA 3.0 (semua pair)')).toBeInTheDocument()
  })

  it('renders PlanComparisonTable with grouped rows and syncs Plus selector', () => {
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

    expect(screen.getByText('Sinyal & Strategi')).toBeInTheDocument()
    expect(screen.getByText('Eksekusi & Akun Broker')).toBeInTheDocument()
    expect(screen.getByText('Notifikasi & Asisten AI')).toBeInTheDocument()
    expect(screen.getByText('5 pair')).toBeInTheDocument()
    expect(screen.getByText('15 / hari')).toBeInTheDocument()
    expect(screen.getByText('50 / hari')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Plus 5 akun' }))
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
    expect(screen.queryByRole('link', { name: /Mulai Gratis|Pilih Basic|Pilih Plus/i })).not.toBeInTheDocument()

    // Basic < Plus -> tombol Pindah ke Basic memicu downgrade
    fireEvent.click(screen.getByRole('button', { name: 'Pindah ke Basic' }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'basic' }), 'downgrade')

    // Plus 5 > Plus -> tombol Upgrade ke Plus memicu upgrade
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade ke Plus' }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'plus_5' }), 'upgrade')

    // Tab selector Plus tetap sinkron
    fireEvent.click(screen.getByRole('tab', { name: 'Plus 10 akun' }))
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

    // Basic < Plus -> Pindah ke Basic (downgrade)
    fireEvent.click(screen.getByRole('button', { name: /Pindah ke Basic/i }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ code: 'basic' }), 'downgrade')

    // Plus 5 > Plus -> Upgrade
    fireEvent.click(screen.getByRole('tab', { name: 'Plus 5 akun' }))
    fireEvent.click(screen.getByRole('button', { name: /Upgrade ke Plus/i }))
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
