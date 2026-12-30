import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { FloatingSaveBar } from '@/components/ui'
import { TradeManagementPresetsModal } from '@/features/accounts/components/TradeManagementPresetsModal'
import { PengaturanPairModal } from '@/features/signals/components/PengaturanPairModal'
import { WatchlistManagerModal } from '@/features/signals/components/WatchlistManagerModal'
import { AuthContext } from '@/features/auth/auth-context'
import { tradeManagementPresetApi } from '@/lib/api'
import * as queries from '@/lib/queries'
import type { User } from '@/types/api'

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

describe('FloatingSaveBar & Mobile Pages Refactor', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('FloatingSaveBar merender tombol default "Simpan", tombol "Batal", dan pesan galat bila ada', () => {
    const onCancel = vi.fn()
    const onSave = vi.fn()

    const { rerender } = render(
      <FloatingSaveBar open={false} onCancel={onCancel} onSave={onSave} />,
    )
    expect(screen.queryByRole('button', { name: 'Simpan' })).not.toBeInTheDocument()

    rerender(<FloatingSaveBar open onCancel={onCancel} onSave={onSave} />)
    expect(screen.getByText('Perubahan belum disimpan')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Batal' }))
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledTimes(1)

    rerender(<FloatingSaveBar open errorText="Risiko tidak valid" onSave={onSave} />)
    expect(screen.getByText('Risiko tidak valid')).toBeInTheDocument()
  })

  it('Setelan Populer Komunitas (asPage) memakai tombol Filter ringkas dan membuka drawer filter tunggal', async () => {
    vi.spyOn(tradeManagementPresetApi, 'list').mockResolvedValue({
      data: {
        scope_resolved: { fallback_used: false },
        current_config: undefined,
        filters: {
          symbols: ['XAUUSD'],
          cycles: [{ htf: 'H4', ltf: 'M15', label: 'Daily Cycle (H4 · M15)' }],
        },
        items: [
          {
            rank: 1,
            badge: '#1 Populer',
            trade_mgmt_hash: 'hash-1',
            label: 'Standard 2R',
            is_official: true,
            is_qualified: true,
            style_bucket: 'conservative',
            target_rr: null,
            sl_rules: [{ trigger_r: 1, move_sl_to_r: 0 }],
            partial_rules: [],
            win_rate: 60,
            total_r: 12,
            avg_r: 0.6,
            total_trades: 20,
            win_trades: 12,
            breakeven_trades: 2,
            loss_trades: 6,
            active_account_count: 5,
            unique_account_count: 5,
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

    const onApply = vi.fn()
    const onBack = vi.fn()
    const qc = makeQueryClient()

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <TradeManagementPresetsModal
            open
            asPage
            onClose={onBack}
            onBack={onBack}
            backLabel="Kembali ke Manajemen Trade"
            currentHash="other-hash"
            targetRR={2}
            slRules={[]}
            partialRules={[]}
            onApply={onApply}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Halaman utama bukan dialog, dan kontrol filter tersembunyi di balik tombol Filter
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Setelan Populer Komunitas' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Filter Pair')).not.toBeInTheDocument()

    // Klik Filter -> membuka satu drawer Filter
    fireEvent.click(screen.getByRole('button', { name: /^Filter/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText('Filter Pair')).toBeInTheDocument()

    // Pilih gaya "Resmi ILA" lalu klik Terapkan Filter -> drawer tutup dan chip aktif muncul
    fireEvent.click(screen.getByRole('button', { name: 'Resmi ILA' }))
    fireEvent.click(screen.getByRole('button', { name: 'Terapkan Filter' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /Gaya: Resmi ILA/i })).toBeInTheDocument()

    // Klik Terapkan pada kartu preset
    const applyBtn = await screen.findByRole('button', { name: /Terapkan/i })
    fireEvent.click(applyBtn)
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        targetRR: null,
        slRules: [{ trigger_r: 1, move_sl_to_r: 0 }],
      }),
    )
  })

  it('PengaturanPairModal (asPage) merender halaman penuh dan hanya membuka 1 Drawer saat klik Advanced', () => {
    vi.spyOn(queries, 'useStrategySwitchMatrix').mockReturnValue({
      data: {
        symbol: 'XAUUSD',
        accounts: [
          {
            account_id: 'acc-1',
            label: 'ILA SHOWCASE',
            broker_type: 'mt5',
            allowed: true,
            auto_allowed: true,
            strategies: { 'ila-2.0': true, 'ila-3.0': false },
          },
        ],
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof queries.useStrategySwitchMatrix>)

    vi.spyOn(queries, 'useTimeframeSwitchMatrix').mockReturnValue({
      data: {
        symbol: 'XAUUSD',
        groups: [
          {
            strategy: 'ila-2.0',
            accounts: [
              {
                account_id: 'acc-1',
                label: 'ILA SHOWCASE',
                pairs: [
                  {
                    htf: 'H4',
                    ltf: 'M15',
                    watch: true,
                    auto: false,
                    bias_filter: 'both',
                    htf_type_filter: 'both',
                    has_trade_management_override: false,
                  },
                ],
              },
            ],
          },
        ],
      },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof queries.useTimeframeSwitchMatrix>)

    vi.spyOn(queries, 'useAccounts').mockReturnValue({
      data: [{ id: 'acc-1', label: 'ILA SHOWCASE', broker_type: 'mt5' }],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useAccounts>)

    const noopMutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, error: null }
    vi.spyOn(queries, 'useSetStrategySwitch').mockReturnValue(
      noopMutation as unknown as ReturnType<typeof queries.useSetStrategySwitch>,
    )
    vi.spyOn(queries, 'useSetTimeframeSwitch').mockReturnValue(
      noopMutation as unknown as ReturnType<typeof queries.useSetTimeframeSwitch>,
    )
    vi.spyOn(queries, 'useSetPairTimeframeTradeManagement').mockReturnValue(
      noopMutation as unknown as ReturnType<typeof queries.useSetPairTimeframeTradeManagement>,
    )

    const qc = makeQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <PengaturanPairModal
            open
            asPage
            onClose={vi.fn()}
            onBack={vi.fn()}
            backLabel="Kembali ke Sinyal"
            symbol="XAUUSD"
            initialStrategy="ila-2.0"
            adaIla3={false}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // View 1 adalah halaman (bukan dialog)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Pengaturan XAUUSD' })).toBeInTheDocument()

    // Klik Advanced -> muncul tepat 1 drawer (tanpa nested drawer)
    fireEvent.click(screen.getByRole('button', { name: /Pengaturan lanjutan/i }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByText('Filter Pantauan & Eksekusi')).toBeInTheDocument()
  })

  it('WatchlistManagerModal (asPage) merender halaman penuh tanpa modal overlay', () => {
    vi.spyOn(queries, 'usePairCatalog').mockReturnValue({
      data: { symbols: ['XAUUSD'], categories: [] },
      isLoading: false,
    } as unknown as ReturnType<typeof queries.usePairCatalog>)
    vi.spyOn(queries, 'useSubscriptions').mockReturnValue({
      data: [{ id: 'sub-1', symbol: 'XAUUSD', is_active: true }],
      isLoading: false,
    } as unknown as ReturnType<typeof queries.useSubscriptions>)
    const noopMutation = { mutateAsync: vi.fn(), isPending: false }
    vi.spyOn(queries, 'useCreateSubscription').mockReturnValue(
      noopMutation as unknown as ReturnType<typeof queries.useCreateSubscription>,
    )
    vi.spyOn(queries, 'useDeleteSubscription').mockReturnValue(
      noopMutation as unknown as ReturnType<typeof queries.useDeleteSubscription>,
    )

    const authValue = {
      user: { id: 'u1', email: 'u@ila.local', tier: 'plus', max_symbols: 30 } as User,
      isAuthenticated: true,
      isLoading: false,
      login: vi.fn(),
      logout: vi.fn(),
      refreshUser: vi.fn(),
      setUser: vi.fn(),
    }

    const qc = makeQueryClient()
    render(
      <AuthContext.Provider value={authValue as never}>
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <WatchlistManagerModal
              open
              asPage
              onClose={vi.fn()}
              onBack={vi.fn()}
              backLabel="Kembali ke Sinyal"
            />
          </MemoryRouter>
        </QueryClientProvider>
      </AuthContext.Provider>,
    )

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Kelola Watchlist Pair' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Kembali ke Sinyal/i })).toBeInTheDocument()
  })
})
