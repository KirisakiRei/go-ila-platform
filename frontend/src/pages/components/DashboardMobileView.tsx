import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Radio,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import {
  Button,
  Card,
  CardContent,
  Dropdown,
  EmptyState,
  Skeleton,
  TradeStatusGroup,
  type DropdownOption,
  type StatusState,
} from '@/components/ui'
import { usePositions, useSignals, useSubscriptions, useSystemStatus } from '@/lib/queries'
import { formatMoney, formatR } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { BrokerAccount } from '@/types/api'
import { DashboardOnboardingWidget } from './DashboardOnboardingWidget'
import { LiveSessionClock } from '@/features/dashboard/components/LiveSessionClock'
import { PerformanceCurveCard } from '@/features/dashboard/components/PerformanceCurveCard'
import { RadarPriorityCard } from '@/features/dashboard/components/RadarPriorityCard'
import { brokerDisplayName } from '@/features/accounts/components/ConnectorHealthBadge'
import { POSISI_LIMIT_DASHBOARD } from '@/features/signals/lib/kondisi-pasar'
import {
  findActionableSignals,
  namaTimeCycle,
  nextActionableExpiryMs,
} from '@/features/dashboard/lib/dashboard-metrics'

export type DashboardMobileViewProps = {
  welcomeName: string
  accounts: BrokerAccount[]
  selectedAccount: BrokerAccount | null
  onSelectAccount: (id: string) => void
  onOpenOnboarding: () => void
  showUltimateRiskWarning: boolean
  selectedUsedTrades: number
  selectedMaxTrades: number
}

function firstDisplayName(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return 'Trader'
  const first = trimmed.split(/\s+/)[0] ?? trimmed
  return first.length > 18 ? `${first.slice(0, 17)}…` : first
}

function MobileAccountSummaryCard({
  accounts,
  selectedAccount,
  onSelect,
  usedTrades,
  maxTrades,
  showRiskWarning,
}: {
  accounts: BrokerAccount[]
  selectedAccount: BrokerAccount | null
  onSelect: (id: string) => void
  usedTrades: number
  maxTrades: number
  showRiskWarning: boolean
}) {
  if (!selectedAccount) {
    return (
      <Card className="border-border/80 bg-card">
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-foreground">
              <Wallet className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-foreground">Belum ada akun broker</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                Hubungkan akun broker dulu supaya saldo dan sinyal bisa dipantau di sini.
              </p>
            </div>
          </div>
          <Button asChild className="h-11 w-full gap-1.5 text-sm font-semibold">
            <Link to="/akun">
              Hubungkan Akun Broker
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  const healthy =
    selectedAccount.is_active && !selectedAccount.is_frozen && !selectedAccount.last_error
  const statusLabel = !selectedAccount.is_active
    ? 'Nonaktif'
    : healthy
      ? 'Terhubung'
      : selectedAccount.is_frozen
        ? 'Dijeda'
        : 'Perlu Cek'
  const balanceValue =
    selectedAccount.equity > 0 ? selectedAccount.equity : selectedAccount.balance

  const accountOptions = useMemo<DropdownOption<string>[]>(
    () =>
      accounts.map((acc) => {
        const accHealthy = acc.is_active && !acc.is_frozen && !acc.last_error
        const accDot: StatusState = !acc.is_active
          ? 'idle'
          : accHealthy
            ? 'online'
            : acc.is_frozen
              ? 'pending'
              : 'offline'
        const bal = acc.equity > 0 ? acc.equity : acc.balance
        const modeText = acc.mode === 'auto' ? 'Auto' : 'Manual'
        return {
          value: acc.id,
          label: acc.label || acc.external_account_id || acc.broker_type,
          description:
            bal > 0
              ? `${acc.broker_type.toUpperCase()} · ${formatMoney(bal, acc.currency)}`
              : acc.broker_type.toUpperCase(),
          badge: modeText,
          statusDot: accDot,
        }
      }),
    [accounts],
  )

  return (
    <Card className="border-border/80 bg-card">
      <CardContent className="flex flex-col gap-3 p-3.5">
        {/* Baris 1: Pemilih Akun pakai Dropdown global */}
        <Dropdown
          ariaLabel="Pilih akun broker dashboard"
          value={selectedAccount.id}
          onChange={onSelect}
          options={accountOptions}
          size="lg"
        />

        {/* Baris 2: Status, Saldo, Mode */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold',
                healthy
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                  : selectedAccount.is_frozen
                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'bg-secondary text-muted-foreground',
              )}
            >
              {statusLabel}
            </span>
            <span className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-semibold text-foreground">
              {selectedAccount.mode === 'auto' ? 'Mode Auto' : 'Mode Manual'}
            </span>
          </div>

          {balanceValue > 0 && (
            <span className="font-mono text-sm font-bold text-foreground tabular-nums">
              {formatMoney(balanceValue, selectedAccount.currency)}
            </span>
          )}
        </div>

        {/* Baris 3: Kuota Harian (1 tempat saja di seluruh Dashboard mobile) + Atur */}
        <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-xs">
          <span className="text-muted-foreground tabular-nums">
            Kuota hari ini:{' '}
            <strong className="font-semibold text-foreground">
              {usedTrades}/{maxTrades} trade
            </strong>
          </span>
          <Link
            to={`/akun/${selectedAccount.id}`}
            className="-mr-1.5 inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary/60 active:scale-[0.97]"
          >
            Atur Akun
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {showRiskWarning && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/[0.08] px-3 py-2 text-xs text-foreground"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <span>
              Batas trade harian hampir penuh ({usedTrades}/{maxTrades}). Jaga risiko hari ini.
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function MobileSignalStatusCard() {
  const { data: signals } = useSignals(50)
  const { data: subscriptions } = useSubscriptions()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const actionable = useMemo(() => findActionableSignals(signals, nowMs), [signals, nowMs])
  const top = actionable[0]

  useEffect(() => {
    const nextExp = nextActionableExpiryMs(actionable)
    if (nextExp == null) return
    const remaining = nextExp - Date.now()
    const delay = remaining > 0 ? remaining + 1_000 : 0
    if (delay > 2_147_483_647) return
    const id = window.setTimeout(() => setNowMs(Date.now()), delay)
    return () => window.clearTimeout(id)
  }, [actionable])

  const watchedCount = useMemo(() => {
    const seen = new Set<string>()
    for (const sub of subscriptions ?? []) {
      if (sub.symbol && sub.is_active) seen.add(sub.symbol.toUpperCase())
    }
    return seen.size
  }, [subscriptions])

  if (!top) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
            <Radio className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground">Belum ada sinyal siap entry</p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {watchedCount > 0
                ? `Sistem sedang memantau ${watchedCount} pair.`
                : 'Tambahkan pair agar radar mulai memantau.'}
            </p>
          </div>
        </div>
        <Link
          to={watchedCount > 0 ? '/sinyal' : '/sinyal?watchlist=1'}
          className="-mr-1 inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary/60 active:scale-[0.97]"
        >
          {watchedCount > 0 ? 'Radar' : 'Atur'}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    )
  }

  const cycle = namaTimeCycle(top.strategy_version, top.htf, top.ltf)
  const isBuy = top.direction === 'BUY'

  return (
    <Card className="border-emerald-500/45 bg-emerald-500/[0.06]">
      <CardContent className="flex flex-col gap-3 p-3.5">
        <div className="flex items-start gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <BellRing className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                Siap Entry
              </span>
              <span className="text-sm font-bold text-foreground">{top.symbol}</span>
              <span
                className={cn(
                  'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold',
                  isBuy
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-400',
                )}
              >
                {top.direction}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {actionable.length > 1
                ? `${actionable.length} sinyal siap entry sekarang (${cycle} dan lainnya).`
                : `Konfirmasi terpenuhi pada ${cycle}.`}
            </p>
          </div>
        </div>

        <Button asChild className="h-11 w-full gap-1.5 text-sm font-semibold">
          <Link to={`/sinyal?pair=${encodeURIComponent(top.symbol)}`}>
            Lihat & Eksekusi
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  )
}

function MobileRecentPositionsCard({
  accountId,
  accounts,
}: {
  accountId?: string
  accounts: BrokerAccount[]
}) {
  const { data, isLoading } = usePositions(POSISI_LIMIT_DASHBOARD)
  const { data: status } = useSystemStatus()

  const accountById = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc])),
    [accounts],
  )

  const { recent, openCount } = useMemo(() => {
    const filtered = accountId
      ? (data ?? []).filter((p) => p.broker_account_id === accountId)
      : (data ?? [])
    return {
      recent: filtered.slice(0, 3),
      openCount: filtered.filter((p) => p.status === 'OPEN').length,
    }
  }, [data, accountId])

  return (
    <Card className="border-border/80 bg-card">
      <CardContent className="flex flex-col gap-3 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold tracking-tight text-foreground">Posisi Terkini</h2>
            {openCount > 0 && (
              <span className="rounded-md bg-secondary px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground tabular-nums">
                {openCount} berjalan
              </span>
            )}
          </div>
          <Link
            to="/posisi"
            className="-mr-1.5 inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary/50 active:scale-[0.97]"
          >
            Semua
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {isLoading ? (
          <Skeleton className="h-28 w-full rounded-xl" />
        ) : recent.length === 0 ? (
          <EmptyState
            title="Belum ada posisi"
            description={
              status
                ? 'Posisi muncul otomatis saat sinyal dieksekusi di broker.'
                : 'Memuat riwayat posisi…'
            }
            action={
              <Button asChild variant="outline" className="h-10 px-4 text-xs font-semibold">
                <Link to="/sinyal">Buka Radar Sinyal</Link>
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-border/70 rounded-xl border border-border/80">
            {recent.map((position) => {
              const isWin =
                position.pnl_known && (position.profit_loss > 0 || position.outcome_r > 0)
              const isLoss =
                position.pnl_known && (position.profit_loss < 0 || position.outcome_r < 0)
              const pnlTone = isWin
                ? 'text-emerald-600 dark:text-emerald-400'
                : isLoss
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-foreground'

              const account = position.broker_account_id
                ? accountById.get(position.broker_account_id)
                : undefined
              const brokerName = account
                ? account.label?.trim() || brokerDisplayName(account.broker_type)
                : null

              return (
                <li key={position.id}>
                  <Link
                    to={`/posisi/order/${encodeURIComponent(position.id)}`}
                    className="flex flex-col gap-1.5 px-3 py-3 transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary/35 active:scale-[0.99]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="text-xs font-bold text-foreground">{position.symbol}</span>
                        <span
                          className={cn(
                            'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold',
                            position.direction === 'BUY'
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                              : 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
                          )}
                        >
                          {position.direction === 'BUY' ? (
                            <TrendingUp className="h-2.5 w-2.5" aria-hidden="true" />
                          ) : (
                            <TrendingDown className="h-2.5 w-2.5" aria-hidden="true" />
                          )}
                          {position.direction}
                        </span>
                      </div>
                      <TradeStatusGroup
                        status={position.status}
                        breakeven={Boolean(position.breakeven_moved_at)}
                        partial={Boolean(position.partial_closed_at)}
                        compact
                      />
                    </div>

                    {brokerName && (
                      <p className="truncate text-[11px] text-muted-foreground">{brokerName}</p>
                    )}

                    <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
                      {position.pnl_known ? (
                        <>
                          <span className={cn('font-semibold', pnlTone)}>
                            {formatMoney(position.profit_loss, position.currency)}
                          </span>
                          <span className={cn('text-[11px] font-semibold', pnlTone)}>
                            {formatR(position.outcome_r)}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Hasil belum dilaporkan broker
                        </span>
                      )}
                    </div>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

export function DashboardMobileView({
  welcomeName,
  accounts,
  selectedAccount,
  onSelectAccount,
  onOpenOnboarding,
  showUltimateRiskWarning,
  selectedUsedTrades,
  selectedMaxTrades,
}: DashboardMobileViewProps) {
  const shortName = firstDisplayName(welcomeName)

  return (
    <div className="flex flex-col gap-3.5">
      {/* 1. Header Sapaan Ringkas + Jam WIB/NY (tanpa detik/blur) */}
      <header className="flex items-center justify-between gap-2 pt-0.5">
        <h1 className="min-w-0 truncate text-lg font-bold tracking-tight text-foreground">
          Hai, {shortName}
        </h1>
        <LiveSessionClock compact />
      </header>

      {/* 2. Satu Kartu Akun Aktif (pilih akun, status, saldo, mode, & kuota harian) */}
      <MobileAccountSummaryCard
        accounts={accounts}
        selectedAccount={selectedAccount}
        onSelect={onSelectAccount}
        usedTrades={selectedUsedTrades}
        maxTrades={selectedMaxTrades}
        showRiskWarning={showUltimateRiskWarning}
      />

      {/* 3. Progres Penyiapan Akun (hanya tampil kalau belum selesai) */}
      <DashboardOnboardingWidget onOpenOnboarding={onOpenOnboarding} />

      {/* 4. Status Sinyal Hari Ini (selalu ada jawaban di layar pertama) */}
      <MobileSignalStatusCard />

      {/* 5. Kartu Performa Gabungan (P/L + R + Win Rate + Kurva; tanpa duplikasi 4 kartu KPI) */}
      <div data-tour="dashboard-summary">
        <PerformanceCurveCard
          accountId={selectedAccount?.id}
          accountCurrency={selectedAccount?.currency}
          mobileCompact
        />
      </div>

      {/* 6. Radar Terkini (maks 3 terbaru, bahasa awam) */}
      <div data-tour="dashboard-radar">
        <RadarPriorityCard mobileCompact />
      </div>

      {/* 7. Posisi Terkini (maks 3 item, nama broker, nominal & R terpisah rapi) */}
      <MobileRecentPositionsCard accountId={selectedAccount?.id} accounts={accounts} />
    </div>
  )
}
