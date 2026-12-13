import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  CalendarClock,
  ChevronRight,
  Crown,
  Receipt,
  Tag,
  X,
} from 'lucide-react'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { Button, EmptyState, Skeleton } from '@/components/ui'
import { formatIDR, formatInvoice, formatUSD } from '@/features/admin/lib/format'
import { tierLabel, TIER_SUMMARY } from '@/lib/tier'
import { cn } from '@/lib/utils'
import type { BillingSubscription, PublicPlan } from '@/types/admin'
import type { TimePair } from '@/types/api'

export type MobileInvoice = {
  id: string
  number: string
  plan_code: string
  rail?: string
  total_usd_cents: number
  total_idr?: number
  status: string
  created_at: TimePair
  paid_at?: TimePair
}

type InvoiceFilter = 'all' | 'paid' | 'pending' | 'expired'

type BillingMobileViewProps = {
  userName: string
  userEmail: string
  currentTier: string
  plans: PublicPlan[]
  plansLoading: boolean
  subscription?: BillingSubscription | null
  hasActivePaidSub?: boolean
  invoices: MobileInvoice[]
  invoicesLoading: boolean
  onOpenRedeem: () => void
  onSelectPlan?: (plan: PublicPlan, action: 'checkout' | 'renew' | 'upgrade' | 'downgrade') => void
  onCancelScheduledDowngrade?: () => void
  cancellingDowngrade?: boolean
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Menunggu',
  paid: 'Lunas',
  expired: 'Kedaluwarsa',
  cancelled: 'Dibatalkan',
  refunded: 'Dikembalikan',
}

const STATUS_STYLE: Record<string, string> = {
  paid: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  pending: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  expired: 'border-border bg-secondary text-muted-foreground',
}

const FILTERS: { key: InvoiceFilter; label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'paid', label: 'Lunas' },
  { key: 'pending', label: 'Menunggu' },
  { key: 'expired', label: 'Kedaluwarsa' },
]

export function BillingMobileView({
  userName,
  userEmail,
  currentTier,
  plans,
  plansLoading,
  subscription,
  hasActivePaidSub = false,
  invoices,
  invoicesLoading,
  onOpenRedeem,
  onSelectPlan,
  onCancelScheduledDowngrade,
  cancellingDowngrade = false,
}: BillingMobileViewProps) {
  const [view, setView] = useState<'main' | 'invoices'>('main')
  const [filter, setFilter] = useState<InvoiceFilter>('all')

  const tierName = tierLabel(currentTier)
  const isPioneer = currentTier === 'pioneer'
  const visiblePlans = plans.filter((p) => p.code !== 'pioneer' && p.code !== 'ultimate')
  const initial = (userName || userEmail || 'I').trim().charAt(0).toUpperCase()

  const counts = useMemo(() => {
    const base: Record<InvoiceFilter, number> = { all: invoices.length, paid: 0, pending: 0, expired: 0 }
    for (const row of invoices) {
      if (row.status === 'paid') base.paid++
      else if (row.status === 'pending') base.pending++
      else if (row.status === 'expired') base.expired++
    }
    return base
  }, [invoices])

  const filteredInvoices = useMemo(() => {
    if (filter === 'all') return invoices
    return invoices.filter((row) => row.status === filter)
  }, [invoices, filter])

  const recentInvoices = invoices.slice(0, 3)

  if (view === 'invoices') {
    return (
      <div className="flex flex-col gap-4 pb-2 lg:hidden">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => setView('main')}
            aria-label="Kembali ke Langganan"
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-foreground active:scale-95"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold tracking-tight text-foreground">Riwayat Tagihan</h1>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
              Daftar seluruh riwayat pembayaran paket dan langganan resmi Anda.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setFilter(item.key)}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all active:scale-95',
                filter === item.key
                  ? 'bg-foreground text-background shadow-xs'
                  : 'border border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              <span>{item.label}</span>
              <span
                className={cn(
                  'rounded-full px-1.5 text-[9.5px]',
                  filter === item.key
                    ? 'bg-background/20 text-background'
                    : 'bg-secondary text-muted-foreground',
                )}
              >
                {counts[item.key]}
              </span>
            </button>
          ))}
        </div>

        {invoicesLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-28 w-full rounded-2xl" />
            ))}
          </div>
        ) : filteredInvoices.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-4">
            <EmptyState
              title="Belum ada tagihan"
              description="Tagihan akan tampil di sini setelah Anda menyelesaikan checkout paket."
            />
          </div>
        ) : (
          <div className="space-y-3">
            {filteredInvoices.map((row) => (
              <div key={row.id} className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[13px] font-bold tracking-tight text-foreground">
                      {row.number}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {formatInvoice(row.created_at?.wib)} WIB
                    </p>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-lg border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                      STATUS_STYLE[row.status] ?? 'border-border bg-secondary text-muted-foreground',
                    )}
                  >
                    {STATUS_LABEL[row.status] ?? row.status}
                  </span>
                </div>
                <div className="mt-3 flex items-end justify-between gap-2 border-t border-border/70 pt-3">
                  <div className="min-w-0">
                    <p className="truncate text-[11.5px] font-medium text-muted-foreground">
                      Paket {tierLabel(row.plan_code)}
                    </p>
                    <p className="text-[15px] font-bold tabular-nums text-foreground">
                      {formatUSD(row.total_usd_cents)}
                      {row.rail === 'fiat' && row.total_idr ? (
                        <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                          ({formatIDR(row.total_idr)})
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] font-semibold text-muted-foreground">
                    {row.status === 'pending' ? 'Menunggu pembayaran' : STATUS_LABEL[row.status] ?? row.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        <Button variant="outline" size="sm" className="mt-1 w-full gap-1.5 text-xs" onClick={() => setView('main')}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Kembali ke Langganan
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 pb-2 lg:hidden">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-foreground">Langganan &amp; Tagihan</h1>
        <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
          Kelola paket aktif, bandingkan benefit, dan akses riwayat tagihan resmi.
        </p>
      </div>

      {/* Kartu profil ringkas */}
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3.5 shadow-xs">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-foreground text-base font-bold text-background">
          {initial}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold tracking-tight text-foreground">{userName}</p>
          <p className="truncate text-[11px] text-muted-foreground">{userEmail}</p>
        </div>
        <span className="shrink-0 rounded-lg border border-border bg-secondary px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-foreground">
          {tierName}
        </span>
      </div>

      {/* Paket aktif saat ini */}
      <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Paket Aktif Saat Ini
        </p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Crown className="h-4 w-4 text-foreground" />
            <span className="text-[17px] font-bold tracking-tight text-foreground">
              {isPioneer
                ? 'Paket Pioneer'
                : subscription
                  ? `Paket ${tierLabel(subscription.plan_code)}`
                  : `Paket ${tierName}`}
            </span>
          </div>
          <span
            className={cn(
              'rounded-lg border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
              isPioneer || subscription
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                : 'border-border bg-secondary text-muted-foreground',
            )}
          >
            {isPioneer ? 'Undangan Khusus' : subscription ? 'Aktif' : 'Gratis'}
          </span>
        </div>
        <p className="mt-1 text-[11.5px] text-muted-foreground">
          {isPioneer
            ? TIER_SUMMARY.pioneer.description
            : subscription
              ? `Berlaku hingga ${formatInvoice(subscription.period_end?.wib)} WIB`
              : 'Belum ada langganan berbayar yang aktif saat ini.'}
        </p>

        {subscription?.scheduled_plan_code && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px]">
            <div className="flex items-center gap-1.5 text-foreground">
              <CalendarClock className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
              <span>
                Ganti ke <strong>{tierLabel(subscription.scheduled_plan_code)}</strong> akhir periode
              </span>
            </div>
            {onCancelScheduledDowngrade && (
              <button
                type="button"
                disabled={cancellingDowngrade}
                onClick={onCancelScheduledDowngrade}
                className="inline-flex items-center gap-0.5 rounded-md border border-border bg-background px-2 py-1 text-[10.5px] font-semibold text-foreground"
              >
                <X className="h-3 w-3" />
                Batal
              </button>
            )}
          </div>
        )}

        {!isPioneer && (
          <div className="mt-3 flex items-center gap-2 border-t border-border/70 pt-3">
            <Button size="sm" variant="outline" className="w-full gap-1.5 text-xs font-semibold" onClick={onOpenRedeem}>
              <Tag className="h-3.5 w-3.5" />
              Tukar Kode Kredit
            </Button>
          </div>
        )}
      </div>

      {/* Kartu Pilihan Paket (Shared PricingCardGrid) */}
      <div className="space-y-3">
        {plansLoading ? (
          [1, 2, 3].map((i) => <Skeleton key={i} className="h-64 w-full rounded-2xl" />)
        ) : (
          <PricingCardGrid
            plans={visiblePlans}
            mode="billing"
            currentTier={currentTier}
            hasActivePaidSub={hasActivePaidSub}
            scheduledPlanCode={subscription?.scheduled_plan_code}
            onSelectPlan={onSelectPlan}
          />
        )}
      </div>

      {/* Riwayat tagihan ringkas */}
      <div className="rounded-2xl border border-border bg-card shadow-xs">
        <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-3">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-[13px] font-bold tracking-tight text-foreground">Tagihan Terakhir</h2>
          </div>
          <button
            type="button"
            onClick={() => setView('invoices')}
            className="flex items-center gap-0.5 text-[11px] font-semibold text-foreground"
          >
            Lihat Semua
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {invoicesLoading ? (
          <div className="space-y-2 p-3.5">
            {[1, 2].map((i) => (
              <Skeleton key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : recentInvoices.length === 0 ? (
          <p className="px-3.5 py-5 text-center text-[11.5px] text-muted-foreground">
            Belum ada tagihan. Riwayat akan muncul setelah checkout pertama Anda.
          </p>
        ) : (
          <div className="divide-y divide-border/70">
            {recentInvoices.map((row) => (
              <div key={row.id} className="flex items-center justify-between gap-2 px-3.5 py-3">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs font-semibold text-foreground">{row.number}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {tierLabel(row.plan_code)} · {formatInvoice(row.created_at?.wib)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-xs font-bold tabular-nums text-foreground">
                    {formatUSD(row.total_usd_cents)}
                  </p>
                  <span className="text-[10px] font-medium text-muted-foreground">
                    {STATUS_LABEL[row.status] ?? row.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
