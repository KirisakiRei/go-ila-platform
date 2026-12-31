import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { AlertTriangle, ArrowRight, BellRing, TrendingDown, TrendingUp, Wallet } from 'lucide-react'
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
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { useAccounts, usePositions, useSignals, useSystemStatus } from '@/lib/queries'
import { formatDateTime, formatMoney, formatR } from '@/lib/format'
import { tierDailyTradeWarnAt } from '@/lib/tier'
import { cn } from '@/lib/utils'
import { useIsTabletOrMobile } from '@/lib/use-mobile-viewport'
import type { BrokerAccount } from '@/types/api'
import { OnboardingCard, OnboardingModal } from '@/features/onboarding'
import { DashboardMobileView } from './components/DashboardMobileView'
import { DashboardOnboardingWidget } from './components/DashboardOnboardingWidget'
import { POSISI_LIMIT_DASHBOARD } from '@/features/signals/lib/kondisi-pasar'
import { DashboardKpiStrip } from '@/features/dashboard/components/DashboardKpiStrip'
import { LiveSessionClock } from '@/features/dashboard/components/LiveSessionClock'
import { PerformanceCurveCard } from '@/features/dashboard/components/PerformanceCurveCard'
import { RadarPriorityCard } from '@/features/dashboard/components/RadarPriorityCard'
import { BrokerStatusCard } from '@/features/dashboard/components/BrokerStatusCard'
import { brokerDisplayName } from '@/features/accounts/components/ConnectorHealthBadge'
import { LaunchPromoClaimCard } from '@/features/dashboard/components/LaunchPromoClaimCard'
import {
  EASE_OUT,
  findActionableSignals,
  namaTimeCycle,
  nextActionableExpiryMs,
} from '@/features/dashboard/lib/dashboard-metrics'
export { POSISI_LIMIT_DASHBOARD }

const WELCOME_SUBTITLES = [
  'Siap trading untuk hari ini?',
  'Tetap disiplin di rencana, biar sistem yang eksekusi.',
  'Tunggu konfirmasi terbaik, jaga risiko tetap terukur.',
  'Satu setup presisi lebih bernilai dari banyak entri terburu-buru.',
  'Fokus pada proses dan manajemen risiko hari ini.',
] as const

function ActionableSignalBanner() {
  const reduceMotion = useReducedMotion()
  const { data: signals } = useSignals(50)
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

  if (!top) return null

  const cycle = namaTimeCycle(top.strategy_version, top.htf, top.ltf)
  const isSell = top.direction === 'SELL'

  return (
    <motion.div
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.22, ease: EASE_OUT }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/[0.08] px-3.5 py-2.5 sm:px-4 sm:py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-400 sm:h-8 sm:w-8">
            <BellRing className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-foreground">
              Siap Entry: {top.symbol} {top.direction} ·{' '}
              <span className="font-mono">
                {top.strategy_version === 'ila-2.0'
                  ? `${cycle} (${isSell ? '-CISD' : '+CISD'})`
                  : `ILA 3.0 (${top.htf} → ${top.ltf})`}
              </span>
            </p>
            <p className="truncate text-[11px] text-muted-foreground sm:text-[11.5px]">
              {actionable.length > 1
                ? `${actionable.length} sinyal siap entry aktif sekarang.`
                : top.summary || 'Konfirmasi LTF CISD terpenuhi dalam Time Cycle aktif.'}
            </p>
          </div>
        </div>
        <Button asChild size="sm" className="h-7 shrink-0 gap-1 px-2.5 text-[11px] active:scale-[0.97] sm:h-8 sm:px-3 sm:text-xs">
          <Link to={`/sinyal?pair=${encodeURIComponent(top.symbol)}`}>
            Buka
            <ArrowRight className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
          </Link>
        </Button>
      </div>
    </motion.div>
  )
}

function RecentPositionsCard({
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

  const recent = useMemo(() => {
    const filtered = accountId
      ? (data ?? []).filter((p) => p.broker_account_id === accountId)
      : (data ?? [])
    return filtered.slice(0, 6)
  }, [data, accountId])

  return (
    <Card className="flex h-full flex-col border-border/80 bg-card/95">
      <CardContent className="flex flex-1 flex-col gap-3 p-3.5 sm:gap-3.5 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold tracking-tight text-foreground">Posisi Terkini</h2>
            <p className="truncate text-[11px] text-muted-foreground sm:text-[11.5px]">
              {status
                ? `Server ${formatDateTime(status.server_time)}`
                : 'Memuat waktu server…'}
            </p>
          </div>
          <Link
            to="/posisi"
            className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-foreground transition-colors hover:text-muted-foreground"
          >
            Semua
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {isLoading ? (
          <Skeleton className="h-40 w-full rounded-lg" />
        ) : recent.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState
              title="Belum ada posisi"
              description="Posisi muncul saat sinyal dieksekusi di broker."
              action={
                <Button asChild variant="outline" size="sm" className="active:scale-[0.97]">
                  <Link to="/sinyal">Lihat Sinyal</Link>
                </Button>
              }
            />
          </div>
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
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs transition-colors duration-150 hover:bg-secondary/35 sm:gap-3 sm:px-3.5 sm:text-[12.5px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
                        <span className="font-semibold text-foreground">{position.symbol}</span>
                        <span
                          className={cn(
                            'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold sm:text-[10px]',
                            position.direction === 'BUY'
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                              : 'bg-rose-500/12 text-rose-700 dark:text-rose-400',
                          )}
                        >
                          {position.direction === 'BUY' ? (
                            <TrendingUp className="h-2.5 w-2.5" />
                          ) : (
                            <TrendingDown className="h-2.5 w-2.5" />
                          )}
                          {position.direction}
                        </span>
                        <span className="hidden rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline-block">
                          {position.strategy_version === 'ila-2.0' ? 'ILA 2.0' : 'ILA 3.0'}
                        </span>
                        <TradeStatusGroup
                          status={position.status}
                          breakeven={Boolean(position.breakeven_moved_at)}
                          partial={Boolean(position.partial_closed_at)}
                          compact
                        />
                      </div>
                      {brokerName && (
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {brokerName}
                        </p>
                      )}
                    </div>

                    <span className="shrink-0 text-right font-mono tabular-nums">
                      {position.pnl_known ? (
                        <span className="flex flex-col items-end leading-tight sm:flex-row sm:items-center sm:gap-1.5">
                          <span className={cn('text-xs font-semibold', pnlTone)}>
                            {formatMoney(position.profit_loss, position.currency)}
                          </span>
                          <span className={cn('text-[10.5px] font-semibold sm:text-[11.5px]', pnlTone)}>
                            ({formatR(position.outcome_r)})
                          </span>
                        </span>
                      ) : (
                        <span
                          className="text-muted-foreground"
                          title="Hasil belum dilaporkan broker"
                        >
                          —
                        </span>
                      )}
                    </span>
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

const DASHBOARD_ACCOUNT_KEY = 'ila_dashboard_account_id'

function DashboardAccountSelector({
  accounts,
  selectedAccount,
  onSelect,
}: {
  accounts: BrokerAccount[]
  selectedAccount: BrokerAccount
  onSelect: (id: string) => void
}) {
  const { data: status } = useSystemStatus()
  const daily = status?.daily_by_account?.[selectedAccount.id]
  const usedTrades = daily?.total_trades ?? 0
  const maxTrades = daily?.max_trades ?? selectedAccount.max_daily_trades ?? 2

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
        return {
          value: acc.id,
          label: acc.label || acc.external_account_id || acc.broker_type,
          description:
            bal > 0
              ? `${acc.broker_type.toUpperCase()} · ${formatMoney(bal, acc.currency)}`
              : acc.broker_type.toUpperCase(),
          badge: acc.mode === 'auto' ? 'Auto' : 'Manual',
          statusDot: accDot,
        }
      }),
    [accounts],
  )

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border/80 bg-card/95 px-3 py-2 sm:px-3.5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:flex-initial">
        <span className="hidden items-center gap-1.5 text-[11px] font-medium text-muted-foreground sm:inline-flex">
          <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
          Akun Trading
        </span>

        <div className="min-w-0 flex-1 sm:w-64 sm:flex-initial">
          <Dropdown
            ariaLabel="Pilih Akun Trading dashboard"
            value={selectedAccount.id}
            onChange={onSelect}
            options={accountOptions}
            size="sm"
            className="h-9"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
        <span
          className={cn(
            'rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase',
            selectedAccount.mode === 'auto'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : 'border-border bg-secondary/60 text-foreground',
          )}
        >
          {selectedAccount.mode}
        </span>
        {(selectedAccount.equity > 0 || selectedAccount.balance > 0) && (
          <span className="font-mono font-semibold text-foreground">
            {formatMoney(
              selectedAccount.equity > 0 ? selectedAccount.equity : selectedAccount.balance,
              selectedAccount.currency,
            )}
          </span>
        )}
        <span className="hidden text-border sm:inline">·</span>
        <span className="font-mono">
          Limit{' '}
          <strong className="font-semibold text-foreground">
            {usedTrades}/{maxTrades}
          </strong>
        </span>
        <Link
          to={`/akun/${selectedAccount.id}`}
          className="ml-0.5 inline-flex items-center gap-0.5 font-medium text-foreground underline-offset-4 hover:underline"
        >
          Atur
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      </div>
    </div>
  )
}

export default function DashboardPage() {
  const { user } = useAuthContext()
  const reduceMotion = useReducedMotion()
  const isTabletOrMobile = useIsTabletOrMobile()
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [welcomeSubtitle] = useState(
    () => WELCOME_SUBTITLES[Math.floor(Math.random() * WELCOME_SUBTITLES.length)] ?? WELCOME_SUBTITLES[0],
  )
  const { data: accounts } = useAccounts()
  const { data: systemStatus } = useSystemStatus()
  const [storedAccountId, setStoredAccountId] = useState<string>(() => {
    try {
      return localStorage.getItem(DASHBOARD_ACCOUNT_KEY) ?? ''
    } catch {
      return ''
    }
  })

  const accountList = accounts ?? []
  const selectedAccount = useMemo(() => {
    if (accountList.length === 0) return null
    const matched = accountList.find((a) => a.id === storedAccountId)
    if (matched) return matched
    return accountList.find((a) => a.is_active) ?? accountList[0] ?? null
  }, [accountList, storedAccountId])

  useEffect(() => {
    if (!selectedAccount) return
    try {
      localStorage.setItem(DASHBOARD_ACCOUNT_KEY, selectedAccount.id)
    } catch {
      // Abaikan bila storage dibatasi browser.
    }
  }, [selectedAccount])

  const selectedAccountId = selectedAccount?.id
  const warnAt = tierDailyTradeWarnAt(user?.tier)
  const selectedDaily =
    (selectedAccountId ? systemStatus?.daily_by_account?.[selectedAccountId] : undefined) ??
    systemStatus?.daily
  const selectedUsedTrades = selectedDaily?.total_trades ?? 0
  const selectedMaxTrades = selectedDaily?.max_trades ?? selectedAccount?.max_daily_trades ?? 5
  const showUltimateRiskWarning = warnAt > 0 && selectedUsedTrades >= warnAt
  const welcomeName =
    user?.name?.trim() || (user?.username ? `@${user.username}` : user?.email || 'Trader')

  if (isTabletOrMobile) {
    return (
      <>
        <div className="space-y-3.5">
          <LaunchPromoClaimCard />
          <DashboardMobileView
            welcomeName={welcomeName}
            accounts={accountList}
            selectedAccount={selectedAccount}
            onSelectAccount={setStoredAccountId}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            showUltimateRiskWarning={showUltimateRiskWarning}
            selectedUsedTrades={selectedUsedTrades}
            selectedMaxTrades={selectedMaxTrades}
          />
        </div>
        <OnboardingModal
          forceOpen={onboardingOpen}
          onCloseForce={() => setOnboardingOpen(false)}
        />
      </>
    )
  }

  return (
    <>
      <div className="flex flex-col gap-3.5 sm:gap-4 lg:gap-5">
        {/* Header Sapaan + Jam Realtime WIB <-> NY */}
        <header className="flex flex-wrap items-center justify-between gap-3 pb-1">
          <div className="min-w-0">
            <motion.h1
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
              className="truncate text-lg font-bold tracking-tight text-foreground sm:text-xl"
            >
              Selamat datang, {welcomeName}
            </motion.h1>
            <motion.p
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: reduceMotion ? 0 : 0.05, ease: EASE_OUT }}
              className="mt-0.5 text-xs text-muted-foreground sm:text-[13px]"
            >
              {welcomeSubtitle}
            </motion.p>
          </div>
          <LiveSessionClock />
        </header>

        {/* Kartu Klaim Promo Peluncuran Januari (Wajib Discord) untuk user Free di fase Open */}
        <LaunchPromoClaimCard />

        {/* Dropdown Pemilih Akun Trading (Kiri Atas) */}
        {selectedAccount && (
          <DashboardAccountSelector
            accounts={accountList}
            selectedAccount={selectedAccount}
            onSelect={setStoredAccountId}
          />
        )}

        {/* Onboarding (widget tipis di mobile, kartu penuh di desktop) */}
        <div className="lg:hidden">
          <DashboardOnboardingWidget onOpenOnboarding={() => setOnboardingOpen(true)} />
        </div>
        <div className="hidden lg:block">
          <OnboardingCard />
        </div>

        {/* Banner Aksi Cepat — hanya muncul bila ada sinyal READY_TO_ENTRY */}
        <ActionableSignalBanner />

        {/* Peringatan risiko overtrading (khusus Ultimate saat masuk trade ke-3+) */}
        {showUltimateRiskWarning && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/[0.08] px-3.5 py-2.5 text-xs sm:items-center sm:px-4"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 sm:mt-0"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground tabular-nums">
                Batas risiko harian: {selectedUsedTrades}/{selectedMaxTrades} trade
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Kuota harian direset pukul 18:00 NY.
              </p>
            </div>
          </div>
        )}

        {/* Baris 1: 4 Kartu KPI (2x2 kompak di HP/tablet, 4x1 di xl) */}
        <div data-tour="dashboard-summary">
          <DashboardKpiStrip accountId={selectedAccountId} account={selectedAccount} />
        </div>

        {/* Baris 2: Kurva Performa (7) + Radar Terpanas (5) */}
        <div className="grid gap-3.5 sm:gap-4 lg:grid-cols-12 lg:gap-5">
          <div className="min-w-0 lg:col-span-7">
            <PerformanceCurveCard
              accountId={selectedAccountId}
              accountCurrency={selectedAccount?.currency}
            />
          </div>
          <div data-tour="dashboard-radar" className="min-w-0 lg:col-span-5">
            <RadarPriorityCard />
          </div>
        </div>

        {/* Baris 3: Posisi Terkini (7) + Akun Broker Aktif (5) */}
        <div className="grid gap-3.5 sm:gap-4 lg:grid-cols-12 lg:gap-5">
          <div className="min-w-0 lg:col-span-7">
            <RecentPositionsCard accountId={selectedAccountId} accounts={accountList} />
          </div>
          <div className="min-w-0 lg:col-span-5">
            <BrokerStatusCard selectedAccountId={selectedAccountId} />
          </div>
        </div>
      </div>

      {/* Modal Onboarding jika dibuka dari widget mobile */}
      <OnboardingModal
        forceOpen={onboardingOpen}
        onCloseForce={() => setOnboardingOpen(false)}
      />
    </>
  )
}
