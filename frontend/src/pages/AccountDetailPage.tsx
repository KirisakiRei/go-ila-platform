import { useState, useMemo, type FormEvent } from 'react'
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ArrowLeft,
  Calculator,
  Check,
  Laptop,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  Shield,
  Sliders,
  Trash2,
} from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Drawer,
  EmptyState,
  Input,
  Label,
  MobileMenuGroup,
  MobileMenuRow,
  MobileSubpageHeader,
  Modal,
  Pagination,
  Select,
  Skeleton,
  StatusDot,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  usePaginasiLokal,
} from '@/components/ui'
import { resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import {
  useAccounts,
  useAccountCycleOverrides,
  useAccountPairs,
  useDeleteAccount,
  usePositions,
  useStrategies,
  useSubscriptions,
  useUpdateAccount,
  useUpdateAccountPairs,
} from '@/lib/queries'
import { formatDateTime, formatMoney, formatNumber } from '@/lib/format'
import { canAutoExecute, tierLabel, tierMaxDailyTrades } from '@/lib/tier'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { ApiError } from '@/lib/api-error'
import { useIsTabletOrMobile } from '@/lib/use-mobile-viewport'
import { BrokerLogoTile } from '@/features/accounts/components/BrokerLogo'
import {
  brokerDisplayName,
  ConnectorHealthBadge,
  isCryptoBrokerType,
} from '@/features/accounts/components/ConnectorHealthBadge'
import { RiskSimulatorPanel } from '@/features/accounts/components/RiskSimulatorPanel'
import { InfoTooltip } from '@/features/accounts/components/InfoTooltip'
import {
  TradeManagementSection,
  normalizeAccountPartialRules,
  normalizeAccountSLRules,
  normalizeAccountTargetRR,
  rulesEqualPartial,
  rulesEqualSL,
  validateTradeManagement,
} from '@/features/accounts/components/TradeManagementSection'
import { PengaturanPairModal } from '@/features/signals/components/PengaturanPairModal'
import { WatchlistManagerModal } from '@/features/signals/components/WatchlistManagerModal'
import type {
  BrokerAccount,
  MarginMode,
  PairItem,
  PartialCloseRule,
  RiskBasis,
  RiskMode,
  SLMoveRule,
} from '@/types/api'

type MobileAccountSub = 'risiko' | 'manajemen' | 'pair' | 'riwayat'
type DesktopAccountTab = 'risk' | 'trade-mgmt' | 'pairs' | 'history'

function parseMobileSub(raw: string | null, tabRaw: string | null): MobileAccountSub | null {
  if (raw === 'risiko' || raw === 'manajemen' || raw === 'pair' || raw === 'riwayat') {
    return raw
  }
  if (tabRaw === 'trade-mgmt') return 'manajemen'
  if (tabRaw === 'pairs') return 'pair'
  if (tabRaw === 'history') return 'riwayat'
  if (tabRaw === 'risk') return 'risiko'
  return null
}

function parseDesktopTab(raw: string | null, subRaw: string | null): DesktopAccountTab {
  if (raw === 'risk' || raw === 'trade-mgmt' || raw === 'pairs' || raw === 'history') return raw
  if (subRaw === 'manajemen') return 'trade-mgmt'
  if (subRaw === 'pair') return 'pairs'
  if (subRaw === 'riwayat') return 'history'
  return 'risk'
}

export default function AccountDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user } = useAuthContext()
  const isMobileHub = useIsTabletOrMobile()
  const [searchParams, setSearchParams] = useSearchParams()

  const { data: accounts, isLoading: accountsLoading } = useAccounts()
  const { data: strategies } = useStrategies()
  const account = accounts?.find((a) => a.id === id)
  const ila3UnderDev = useMemo(
    () => (strategies ?? []).some((s) => s.version === 'ila-3.0' && s.status === 'under_development'),
    [strategies],
  )
  const adaIla3 = useMemo(
    () =>
      (strategies ?? []).some(
        (s) => s.version === 'ila-3.0' && s.allowed && s.available && s.status !== 'under_development',
      ),
    [strategies],
  )
  const ila3TierLocked = useMemo(
    () =>
      Boolean(
        (strategies ?? []).some((s) => s.version === 'ila-3.0') && !ila3UnderDev && !adaIla3,
      ),
    [strategies, ila3UnderDev, adaIla3],
  )
  const activeTab = parseDesktopTab(searchParams.get('tab'), searchParams.get('sub'))
  const setActiveTab = (next: DesktopAccountTab) => {
    const params = new URLSearchParams(searchParams)
    if (next === 'risk') params.delete('tab')
    else params.set('tab', next)
    params.delete('sub')
    setSearchParams(params, { replace: true })
  }
  const deepLinkPair = searchParams.get('pair')?.toUpperCase() || null
  const deepLinkStrategy =
    searchParams.get('strategy') === 'ila-3.0' && adaIla3 ? 'ila-3.0' : 'ila-2.0'
  const clearDeepLinkPair = () => {
    if (!searchParams.has('pair') && !searchParams.has('strategy')) return
    const params = new URLSearchParams(searchParams)
    params.delete('pair')
    params.delete('strategy')
    setSearchParams(params, { replace: true })
  }
  const [konfirmasiHapus, setKonfirmasiHapus] = useState(false)
  const remove = useDeleteAccount()
  const mobileSub = parseMobileSub(searchParams.get('sub'), searchParams.get('tab'))
  const setMobileSub = (next: MobileAccountSub | null) => {
    const params = new URLSearchParams(searchParams)
    if (next) params.set('sub', next)
    else params.delete('sub')
    params.delete('tab')
    params.delete('pair')
    params.delete('strategy')
    setSearchParams(params)
  }

  if (accountsLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (!account) {
    return (
      <div className="space-y-4 py-8">
        <EmptyState
          title="Akun broker tidak ditemukan"
          description="Akun mungkin sudah dihapus atau tautan tidak valid."
          action={
            <Link
              to="/akun"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Daftar Akun
            </Link>
          }
        />
      </div>
    )
  }

  const isCrypto = isCryptoBrokerType(account.broker_type)
  const cryptoSpec = `${account.default_leverage ?? 5}x ${account.margin_mode === 'cross' ? 'Cross' : 'Isolated'}`
  const status = account.connected ? 'online' : account.last_error ? 'offline' : 'idle'
  const statusText = account.connected
    ? 'Sesi Aktif / Terhubung'
    : account.last_error
      ? 'Bermasalah'
      : 'Belum Tersambung'

  const riskLabel =
    account.risk_mode === 'lot'
      ? `${formatNumber(account.lot_size ?? 0.01, 2)} lot`
      : `${formatNumber(account.risk_percent, 2)}%`
  const tmTargetRR = normalizeAccountTargetRR(account)
  const tmBadgeLabel = tmTargetRR ? `TP ${tmTargetRR}R` : 'TP Sinyal'

  const deleteModal = (
    <Modal
      open={konfirmasiHapus}
      onClose={() => setKonfirmasiHapus(false)}
      title="Hapus Akun Broker?"
      description={`Anda akan menghapus akun ${account.label} (${account.external_account_id || account.broker_type}) secara permanen.`}
    >
      <div className="space-y-4 pt-1">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Seluruh kredensial token broker yang tersimpan di sistem akan langsung dihapus. Sinyal trading
          tidak lagi dapat diteruskan ke akun ini.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => setKonfirmasiHapus(false)}>
            Batal
          </Button>
          <Button
            variant="destructive"
            size="sm"
            isLoading={remove.isPending}
            onClick={() => {
              remove.mutate(account.id, {
                onSuccess: () => {
                  setKonfirmasiHapus(false)
                  navigate('/akun')
                },
              })
            }}
          >
            Hapus Permanen
          </Button>
        </div>
      </div>
    </Modal>
  )

  if (isMobileHub) {
    if (mobileSub) {
      const subMeta: Record<MobileAccountSub, { title: string; desc: string }> = {
        risiko: {
          title: 'Risiko & Mode',
          desc: `Atur mode eksekusi, batas risiko, batas harian, dan simulasi lot untuk ${account.label}.`,
        },
        manajemen: {
          title: 'Manajemen Trade',
          desc: `Atur Target RR, Auto Move SL, Partial Close, atau terapkan setelan populer untuk ${account.label}.`,
        },
        pair: {
          title: 'Pengaturan Pair',
          desc: 'Centang pair yang aktif lalu klik ikon gear untuk atur pantau & eksekusi otomatis.',
        },
        riwayat: {
          title: 'Riwayat Order Akun',
          desc: 'Daftar tiket transaksi dan hasil eksekusi terbaru.',
        },
      }
      return (
        <div className="space-y-4">
          <MobileSubpageHeader
            backLabel={`Kembali ke ${account.label}`}
            onBack={() => setMobileSub(null)}
            title={subMeta[mobileSub].title}
            description={subMeta[mobileSub].desc}
          />
          {mobileSub === 'risiko' && (
            <TabRiskSettings
              key={account.id}
              account={account}
              tier={user?.tier ?? 'free'}
            />
          )}
          {mobileSub === 'manajemen' && (
            <TabTradeManagement
              key={account.id}
              account={account}
              onManageOverrides={() => setMobileSub('pair')}
            />
          )}
          {mobileSub === 'pair' && (
            <TabPairFilter
              accountId={account.id}
              accountLabel={account.label}
              adaIla3={adaIla3}
              ila3UnderDev={ila3UnderDev}
              ila3TierLocked={ila3TierLocked}
              initialConfigPair={deepLinkPair}
              initialConfigStrategy={deepLinkStrategy}
              onCloseDeepLinkPair={clearDeepLinkPair}
            />
          )}
          {mobileSub === 'riwayat' && (
            <TabOrderHistory accountId={account.id} accountCurrency={account.currency} compactMobile />
          )}
          {deleteModal}
        </div>
      )
    }

    return (
      <div className="space-y-4">
        <Link
          to="/akun"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Kembali ke Daftar Akun</span>
        </Link>

        {/* Kartu Ringkasan Akun Mobile */}
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="space-y-2.5">
            <div className="flex items-center gap-3">
              <BrokerLogoTile brokerType={account.broker_type} size="md" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <StatusDot state={status} label={statusText} />
                  <h1 className="truncate text-[15px] font-bold text-foreground">{account.label}</h1>
                </div>
                <p className="truncate text-[11px] text-muted-foreground">
                  {brokerDisplayName(account.broker_type)}
                  {isCrypto
                    ? ` · ${cryptoSpec}`
                    : account.external_account_id
                      ? ` · #${account.external_account_id}`
                      : account.broker_type === 'mt5'
                        ? ' · Menunggu EA'
                        : ''}{' '}
                  · {statusText}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <ConnectorHealthBadge account={account} compact />
              <Badge variant="outline" className="text-[10px]">
                {account.mode === 'auto' ? 'Auto' : 'Manual'}
              </Badge>
              {account.is_prop_firm && (
                <Badge variant="muted" className="text-[10px]">
                  Prop Firm
                </Badge>
              )}
              {!account.is_active && (
                <Badge
                  variant="outline"
                  className="border-red-500/30 bg-red-500/10 text-[10px] text-red-600 dark:text-red-400"
                >
                  Nonaktif
                </Badge>
              )}
              <span className="ml-auto text-[10.5px] text-muted-foreground">
                Sinkron {formatDateTime(account.last_synced_at)}
              </span>
            </div>
          </div>

          {account.last_error && (
            <Alert variant="destructive" className="mt-2.5 text-xs">
              {account.last_error}
            </Alert>
          )}

          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border pt-3">
            <div className="min-w-0">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Balance
              </dt>
              <dd className="mt-0.5 truncate font-mono text-[13px] font-bold tabular-nums text-foreground">
                {formatMoney(account.balance, account.currency)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Equity
              </dt>
              <dd className="mt-0.5 truncate font-mono text-[13px] font-bold tabular-nums text-foreground">
                {formatMoney(account.equity, account.currency)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Free Margin
              </dt>
              <dd className="mt-0.5 truncate font-mono text-[13px] font-bold tabular-nums text-foreground">
                {formatMoney(account.free_margin, account.currency)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Risiko / Trade
              </dt>
              <dd className="mt-0.5 truncate font-mono text-[13px] font-bold tabular-nums text-foreground">
                {riskLabel}
              </dd>
            </div>
          </dl>
        </div>

        <MobileMenuGroup title="Pengaturan & Operasional">
          <MobileMenuRow
            icon={Sliders}
            label="Risiko & Mode"
            description="Mode manual/otomatis, ukuran risiko, batas harian, & simulasi lot"
            badge={
              <Badge variant="outline" className="text-[10px]">
                {riskLabel}
              </Badge>
            }
            onClick={() => setMobileSub('risiko')}
          />
          <MobileMenuRow
            icon={Shield}
            label="Manajemen Trade"
            description="Target RR, Auto Move SL, Partial Close, & setelan populer"
            badge={
              <Badge variant="outline" className="text-[10px]">
                {tmBadgeLabel}
              </Badge>
            }
            onClick={() => setMobileSub('manajemen')}
          />
          <MobileMenuRow
            icon={Settings}
            label="Pengaturan Pair"
            description="Pilih pair, metode analisis, & toggle pantau/eksekusi"
            onClick={() => setMobileSub('pair')}
          />
          <MobileMenuRow
            icon={Laptop}
            label="Riwayat Order Akun"
            description="Tiket transaksi & hasil eksekusi terbaru"
            onClick={() => setMobileSub('riwayat')}
          />
        </MobileMenuGroup>

        <MobileMenuGroup title="Manajemen Koneksi">
          <MobileMenuRow
            icon={Trash2}
            tone="danger"
            label="Hapus Akun Broker"
            description="Cabut kredensial dan hentikan eksekusi sinyal"
            onClick={() => setKonfirmasiHapus(true)}
          />
        </MobileMenuGroup>

        {deleteModal}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Navigasi Kembali */}
      <div className="flex items-center justify-between gap-2">
        <Link
          to="/akun"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Kembali ke Daftar Akun</span>
        </Link>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="text-destructive hover:bg-destructive/10"
            onClick={() => setKonfirmasiHapus(true)}
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            Hapus Akun
          </Button>
        </div>
      </div>

      {/* Header Info Akun */}
      <Card>
        <CardContent className="p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3.5">
              <BrokerLogoTile brokerType={account.broker_type} size="lg" />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusDot state={status} label={statusText} />
                  <h1 className="truncate text-lg font-bold text-foreground">{account.label}</h1>
                  <Badge variant={account.broker_type === 'ctrader' ? 'solid' : 'outline'}>
                    {account.broker_type === 'ctrader'
                      ? 'cTrader OAuth'
                      : account.broker_type === 'mt5'
                        ? 'MT5 EA'
                        : brokerDisplayName(account.broker_type)}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {isCrypto ? (
                    <>
                      Leverage: <strong className="text-foreground">{cryptoSpec}</strong> ·{' '}
                    </>
                  ) : account.external_account_id ? (
                    <>
                      Nomor Login:{' '}
                      <strong className="text-foreground">{account.external_account_id}</strong> ·{' '}
                    </>
                  ) : account.broker_type === 'mt5' ? (
                    <>
                      Nomor Login: <strong className="text-foreground">Menunggu EA</strong> ·{' '}
                    </>
                  ) : null}
                  Status: {statusText} · Sinkron terakhir: {formatDateTime(account.last_synced_at)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              <ConnectorHealthBadge account={account} />
              <Badge variant="outline">{account.mode === 'auto' ? 'Auto' : 'Manual'}</Badge>
              {account.is_prop_firm && <Badge variant="muted">Prop Firm</Badge>}
              {!account.is_active && (
                <Badge
                  variant="outline"
                  className="border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400"
                >
                  Nonaktif
                </Badge>
              )}
            </div>
          </div>

          {account.last_error && (
            <Alert variant="destructive" className="mt-4 text-xs">
              {account.last_error}
            </Alert>
          )}

          {/* 4 Kolom Metrik Finansial */}
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-4">
            <div className="min-w-0 rounded-lg border border-border bg-secondary/20 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Balance
              </p>
              <p className="mt-1 truncate text-base font-bold tabular-nums text-foreground">
                {formatMoney(account.balance, account.currency)}
              </p>
            </div>

            <div className="min-w-0 rounded-lg border border-border bg-secondary/20 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Equity
              </p>
              <p className="mt-1 truncate text-base font-bold tabular-nums text-foreground">
                {formatMoney(account.equity, account.currency)}
              </p>
            </div>

            <div className="min-w-0 rounded-lg border border-border bg-secondary/20 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Free Margin
              </p>
              <p className="mt-1 truncate text-base font-bold tabular-nums text-foreground">
                {formatMoney(account.free_margin, account.currency)}
              </p>
            </div>

            <div className="min-w-0 rounded-lg border border-border bg-secondary/20 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Risk / Trade
              </p>
              <p className="mt-1 truncate text-base font-bold tabular-nums text-foreground">
                {riskLabel}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Tab Navigasi Halaman Detail */}
      <div className="flex flex-wrap border-b border-border">
        <button
          type="button"
          onClick={() => setActiveTab('risk')}
          className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold transition-all ${
            activeTab === 'risk'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          <Sliders className="h-3.5 w-3.5 shrink-0" />
          <span>Risiko & Mode</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('trade-mgmt')}
          className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold transition-all ${
            activeTab === 'trade-mgmt'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          <Shield className="h-3.5 w-3.5 shrink-0" />
          <span>Manajemen Trade</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('pairs')}
          className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold transition-all ${
            activeTab === 'pairs'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          <Settings className="h-3.5 w-3.5 shrink-0" />
          <span>Pengaturan Pair</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold transition-all ${
            activeTab === 'history'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          <Laptop className="h-3.5 w-3.5 shrink-0" />
          <span>Riwayat Order</span>
        </button>
      </div>
      {/* Konten Tab Aktif */}
      {activeTab === 'risk' && (
        <TabRiskSettings
          key={account.id}
          account={account}
          tier={user?.tier ?? 'free'}
        />
      )}
      {activeTab === 'trade-mgmt' && (
        <TabTradeManagement
          key={account.id}
          account={account}
          onManageOverrides={() => setActiveTab('pairs')}
        />
      )}
      {activeTab === 'pairs' && (
        <TabPairFilter
          accountId={account.id}
          accountLabel={account.label}
          adaIla3={adaIla3}
          ila3UnderDev={ila3UnderDev}
          ila3TierLocked={ila3TierLocked}
          initialConfigPair={deepLinkPair}
          initialConfigStrategy={deepLinkStrategy}
          onCloseDeepLinkPair={clearDeepLinkPair}
        />
      )}
      {activeTab === 'history' && (
        <TabOrderHistory accountId={account.id} accountCurrency={account.currency} />
      )}

      {deleteModal}
    </div>
  )
}

const DAILY_TRADE_PRESETS = [1, 2, 3, 5, 10] as const
const CRYPTO_LEVERAGE_PRESETS = [1, 3, 5, 10, 20] as const

function normalizeMaxDailyTrades(v: number | undefined, unlimitedAllowed: boolean): number {
  if (v === -1 && unlimitedAllowed) return -1
  if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 50) {
    return Math.round(v)
  }
  return unlimitedAllowed ? -1 : 2
}



function SegmentedToggle<T extends string>({
  ariaLabel,
  value,
  onChange,
  left,
  right,
}: {
  ariaLabel: string
  value: T
  onChange: (next: T) => void
  left: { value: T; label: string; disabled?: boolean }
  right: { value: T; label: string; disabled?: boolean }
}) {
  const isRight = value === right.value
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="relative grid grid-cols-2 rounded-lg border border-border/80 bg-muted/60 p-1"
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-md border border-border/70 bg-background shadow-xs transition-transform duration-200 [transition-timing-function:var(--ease-out)] ${
          isRight ? 'translate-x-full' : 'translate-x-0'
        }`}
      />
      {[left, right].map((opt) => {
        const active = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={opt.disabled}
            onClick={() => !opt.disabled && onChange(opt.value)}
            className={`relative z-10 flex min-h-[36px] items-center justify-center rounded-md px-3 text-xs font-medium transition-[transform,color] duration-150 [transition-timing-function:var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
              opt.disabled
                ? 'cursor-not-allowed text-muted-foreground/45'
                : active
                  ? 'text-foreground active:scale-[0.98]'
                  : 'text-muted-foreground hover:text-foreground active:scale-[0.97]'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

/** TAB 1: RISIKO & MODE */
function TabRiskSettings({
  account,
  tier,
  hideSimulator = false,
}: {
  account: BrokerAccount
  tier: string
  hideSimulator?: boolean
}) {
  const update = useUpdateAccount()
  const isCrypto = isCryptoBrokerType(account.broker_type)
  const autoAllowed = canAutoExecute(tier)
  const rawTierDaily = tierMaxDailyTrades(tier)
  const unlimitedTier = rawTierDaily < 0
  const tierDailyCap = unlimitedTier ? 50 : Math.max(1, rawTierDaily)
  const dailyPresets = DAILY_TRADE_PRESETS.filter((p) => p <= tierDailyCap)
  const initialMaxDaily = normalizeMaxDailyTrades(account.max_daily_trades, unlimitedTier)

  const [label, setLabel] = useState(account.label)
  const [mode, setMode] = useState<'manual' | 'auto'>(autoAllowed ? account.mode : 'manual')
  const [riskMode, setRiskMode] = useState<RiskMode>(isCrypto ? 'percent' : (account.risk_mode ?? 'percent'))
  const [riskPercentInput, setRiskPercentInput] = useState(() => String(account.risk_percent))
  const riskPercent = riskPercentInput.trim() === '' ? Number.NaN : Number(riskPercentInput)
  const initialRiskBasis: RiskBasis =
    account.risk_basis === 'initial_equity' ? 'initial_equity' : 'dynamic'
  const initialRiskBaseEquity = Number(account.risk_base_equity ?? 0)
  const accountCurrency = account.currency || (isCrypto ? 'USDT' : 'USD')
  const suggestedBaseEquity =
    account.balance > 0 ? account.balance : account.equity > 0 ? account.equity : 0
  const [riskBasis, setRiskBasis] = useState<RiskBasis>(initialRiskBasis)
  const [riskBaseEquityInput, setRiskBaseEquityInput] = useState(() =>
    initialRiskBaseEquity > 0
      ? String(Number(initialRiskBaseEquity.toFixed(2)))
      : suggestedBaseEquity > 0
        ? String(Number(suggestedBaseEquity.toFixed(2)))
        : '',
  )
  const parsedBaseEquity =
    riskBaseEquityInput.trim() === '' ? Number.NaN : Number(riskBaseEquityInput)
  const [lotSize, setLotSize] = useState(account.lot_size ?? 0.01)
  const initialLeverage = Math.min(50, Math.max(1, Math.round(account.default_leverage ?? 5)))
  const initialMarginMode: MarginMode = account.margin_mode === 'cross' ? 'cross' : 'isolated'
  const [defaultLeverageInput, setDefaultLeverageInput] = useState(() => String(initialLeverage))
  const [marginMode, setMarginMode] = useState<MarginMode>(initialMarginMode)
  const [maxDailyTradesInput, setMaxDailyTradesInput] = useState(() =>
    initialMaxDaily === -1 ? '-1' : String(Math.min(tierDailyCap, initialMaxDaily)),
  )
  const initialMaxWinStop = Math.min(tierDailyCap, Math.max(0, Math.round(account.max_win_stop ?? 0)))
  const [maxWinStop, setMaxWinStop] = useState<number>(initialMaxWinStop)
  const [applyWinStopGlobal, setApplyWinStopGlobal] = useState(false)
  const [isActive, setIsActive] = useState(account.is_active)
  const reduceMotion = useReducedMotion()
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [konfirmasiRisiko, setKonfirmasiRisiko] = useState(false)
  const [simulasiOpen, setSimulasiOpen] = useState(false)

  const isUnlimitedSelected = unlimitedTier && maxDailyTradesInput.trim() === '-1'
  const parsedMaxDailyTrades = Number(maxDailyTradesInput)
  const maxDailyTradesValid =
    isUnlimitedSelected ||
    (maxDailyTradesInput.trim() !== '' &&
      Number.isInteger(parsedMaxDailyTrades) &&
      parsedMaxDailyTrades >= 1 &&
      parsedMaxDailyTrades <= tierDailyCap)

  const parsedLeverage = Number(defaultLeverageInput)
  const leverageValid =
    !isCrypto ||
    (defaultLeverageInput.trim() !== '' &&
      Number.isInteger(parsedLeverage) &&
      parsedLeverage >= 1 &&
      parsedLeverage <= 50)

  // Risiko di atas 1% tetap disimpan, tetapi wajib dikonfirmasi lebih dulu.
  const isPercentMode = isCrypto || riskMode === 'percent'
  const risikoAgresif = isPercentMode && riskPercent > 1
  const risikoTidakSah =
    isPercentMode && (!Number.isFinite(riskPercent) || riskPercent < 0.1 || riskPercent > 5)
  const baseEquityTidakSah =
    isPercentMode &&
    riskBasis === 'initial_equity' &&
    (!Number.isFinite(parsedBaseEquity) || parsedBaseEquity <= 0)
  const lotTidakSah =
    !isCrypto && riskMode === 'lot' && (!Number.isFinite(lotSize) || lotSize < 0.01 || lotSize > 10)
  const dailyTradesTidakSah = !maxDailyTradesValid

  const normalizedBaseEquity =
    Number.isFinite(parsedBaseEquity) && parsedBaseEquity > 0
      ? Math.round(parsedBaseEquity * 100) / 100
      : 0
  const isDirty =
    label.trim() !== account.label ||
    mode !== account.mode ||
    (!isCrypto && riskMode !== (account.risk_mode ?? 'percent')) ||
    Number(riskPercent) !== account.risk_percent ||
    (isPercentMode && riskBasis !== initialRiskBasis) ||
    (isPercentMode &&
      riskBasis === 'initial_equity' &&
      normalizedBaseEquity !== Math.round(initialRiskBaseEquity * 100) / 100) ||
    (!isCrypto && Number(lotSize) !== (account.lot_size ?? 0.01)) ||
    (isCrypto && (parsedLeverage !== initialLeverage || marginMode !== initialMarginMode)) ||
    parsedMaxDailyTrades !== (initialMaxDaily === -1 ? -1 : Math.min(tierDailyCap, initialMaxDaily)) ||
    maxWinStop !== initialMaxWinStop ||
    applyWinStopGlobal ||
    isActive !== account.is_active

  const simpan = async () => {
    setNotice(null)
    try {
      const effectiveMaxDaily = maxDailyTradesValid
        ? parsedMaxDailyTrades
        : initialMaxDaily === -1
          ? -1
          : Math.min(tierDailyCap, initialMaxDaily)
      const effectiveWinStop =
        effectiveMaxDaily < 0
          ? Math.max(0, Math.min(tierDailyCap, maxWinStop))
          : Math.min(effectiveMaxDaily, Math.max(0, maxWinStop))
      await update.mutateAsync({
        id: account.id,
        payload: {
          label: label.trim(),
          mode: autoAllowed ? mode : 'manual',
          risk_mode: isCrypto ? 'percent' : riskMode,
          risk_percent: Number(riskPercent),
          ...(isPercentMode
            ? {
                risk_basis: riskBasis,
                risk_base_equity:
                  riskBasis === 'initial_equity'
                    ? normalizedBaseEquity
                    : initialRiskBaseEquity,
              }
            : {}),
          lot_size: Number(lotSize),
          ...(isCrypto
            ? {
                default_leverage: leverageValid ? parsedLeverage : initialLeverage,
                margin_mode: marginMode,
              }
            : {}),
          max_daily_trades: effectiveMaxDaily,
          max_win_stop: effectiveWinStop,
          apply_max_win_stop_global: applyWinStopGlobal,
          is_dry_run: false,
          is_active: Boolean(isActive),
        },
      })
      setApplyWinStopGlobal(false)
      setNotice({
        kind: 'success',
        text: applyWinStopGlobal
          ? 'Pengaturan akun & batas win harian global berhasil disimpan.'
          : 'Pengaturan akun berhasil disimpan.',
      })
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Gagal menyimpan pengaturan akun.',
      })
    }
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault()
    if (risikoTidakSah) {
      setNotice({ kind: 'error', text: 'Batas risiko harus antara 0,10% sampai 5,00%.' })
      return
    }
    if (baseEquityTidakSah) {
      setNotice({ kind: 'error', text: 'Equity awal harus lebih besar dari 0.' })
      return
    }
    if (lotTidakSah) {
      setNotice({ kind: 'error', text: 'Ukuran lot harus 0,01 sampai 10,00.' })
      return
    }
    if (dailyTradesTidakSah) {
      setNotice({
        kind: 'error',
        text: `Limit harus bilangan bulat 1 sampai ${tierDailyCap} trade per hari untuk paket ${tierLabel(tier)}.`,
      })
      return
    }
    if (!leverageValid) {
      setNotice({ kind: 'error', text: 'Default leverage harus bilangan bulat antara 1x sampai 50x.' })
      return
    }
    if (risikoAgresif) {
      setKonfirmasiRisiko(true)
      return
    }
    await simpan()
  }

  const handleResetToDefault = () => {
    setMode('manual')
    setRiskMode('percent')
    setRiskPercentInput('0.5')
    setRiskBasis('dynamic')
    setLotSize(0.01)
    setMaxDailyTradesInput('2')
    if (isCrypto) {
      setDefaultLeverageInput('5')
      setMarginMode('isolated')
    }
    setIsActive(true)
    setNotice({
      kind: 'success',
      text: 'Setelan risiko dikembalikan ke default (Manual, Risk 0,5%, 2 trade/hari). Klik Simpan untuk menerapkan.',
    })
  }

  return (
    <Card>
      <CardHeader className="border-b border-border/70 pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-sm font-semibold">Pengaturan Risiko & Mode</CardTitle>
            <CardDescription className="mt-0.5 text-xs">
              Berlaku khusus untuk ukuran lot, mode eksekusi, dan batas harian akun broker ini.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleResetToDefault}
            className="gap-1.5 self-start text-xs sm:self-auto"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Default
          </Button>
        </div>
      </CardHeader>

      <CardContent className="pt-5">
        <form onSubmit={handleSave} className="divide-y divide-border/70">
          {notice && (
            <div className="pb-5">
              <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'} className="text-xs">
                {notice.text}
              </Alert>
            </div>
          )}

          {/* Bagian 1: Identitas & Mode Eksekusi */}
          <section className="space-y-4 pb-6 first:pt-0">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="account-label">Nama Label Akun</Label>
                <Input
                  id="account-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Contoh: Akun Utama"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label>Mode Eksekusi</Label>
                <SegmentedToggle
                  ariaLabel="Mode Eksekusi"
                  value={autoAllowed ? mode : 'manual'}
                  onChange={setMode}
                  left={{ value: 'manual', label: 'Manual' }}
                  right={{ value: 'auto', label: 'Auto', disabled: !autoAllowed }}
                />
                <p className="text-[11px] text-muted-foreground">
                  {!autoAllowed
                    ? 'Mode Auto tersedia mulai paket Plus.'
                    : mode === 'auto'
                      ? 'Sinyal yang lolos filter langsung dieksekusi ke broker.'
                      : 'Sinyal menunggu konfirmasi Anda sebelum order dikirim.'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 pt-1">
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <Label htmlFor="account-active-switch" className="cursor-pointer text-xs font-medium">
                    Akun Aktif
                  </Label>
                  <InfoTooltip content="Menerima dan memproses sinyal untuk akun broker ini." />
                </div>
              </div>
              <Switch
                id="account-active-switch"
                checked={isActive}
                onCheckedChange={setIsActive}
                aria-label="Aktifkan akun broker"
              />
            </div>
          </section>

          {/* Bagian 2: Metode & Ukuran Risiko */}
          <section className="space-y-4 py-6">
            <div>
              <h3 className="text-xs font-semibold text-foreground">Ukuran Risiko</h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Pilih cara menentukan ukuran lot setiap kali posisi dibuka.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
              {!isCrypto && (
                <div className="flex flex-col gap-1.5">
                  <Label>Metode Risiko</Label>
                  <SegmentedToggle
                    ariaLabel="Metode Risiko"
                    value={riskMode}
                    onChange={setRiskMode}
                    left={{ value: 'percent', label: 'Persen Ekuitas' }}
                    right={{ value: 'lot', label: 'Lot Tetap' }}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {riskMode === 'percent'
                      ? 'Lot dihitung otomatis dari persen ekuitas terhadap jarak Stop Loss.'
                      : 'Setiap transaksi memakai lot tetap; nominal risiko mengikuti jarak SL.'}
                  </p>
                </div>
              )}

              {isCrypto || riskMode === 'percent' ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="risk-percent">Persentase Risiko per Transaksi</Label>
                  <div className="relative">
                    <Input
                      id="risk-percent"
                      type="number"
                      inputMode="decimal"
                      step="0.05"
                      min="0.1"
                      max="5"
                      value={riskPercentInput}
                      onChange={(e) => setRiskPercentInput(e.target.value)}
                      className="pr-9 tabular-nums"
                    />
                    <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-muted-foreground">
                      %
                    </span>
                  </div>
                  <p
                    className={`text-[11px] ${
                      risikoTidakSah ? 'text-destructive' : 'text-muted-foreground'
                    }`}
                  >
                    {risikoTidakSah
                      ? 'Masukkan antara 0,10% sampai 5,00%.'
                      : 'Rentang 0,10% – 5,00%. Di atas 1% memerlukan konfirmasi.'}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="risk-lot">Ukuran Lot Tetap</Label>
                  <div className="relative">
                    <Input
                      id="risk-lot"
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="10"
                      value={lotSize}
                      onChange={(e) => setLotSize(Number(e.target.value))}
                      className="pr-11 tabular-nums"
                    />
                    <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-muted-foreground">
                      lot
                    </span>
                  </div>
                  <p
                    className={`text-[11px] ${
                      lotTidakSah ? 'text-destructive' : 'text-muted-foreground'
                    }`}
                  >
                    {lotTidakSah
                      ? 'Ukuran lot harus 0,01 sampai 10,00.'
                      : 'Rentang 0,01 – 10,00 lot per order.'}
                  </p>
                </div>
              )}
            </div>

            {isPercentMode && (
              <div className="grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-2 sm:items-start">
                <div className="flex flex-col gap-1.5">
                  <Label>Acuan Risiko</Label>
                  <SegmentedToggle
                    ariaLabel="Acuan Risiko"
                    value={riskBasis}
                    onChange={(next) => {
                      setRiskBasis(next)
                      if (
                        next === 'initial_equity' &&
                        riskBaseEquityInput.trim() === '' &&
                        suggestedBaseEquity > 0
                      ) {
                        setRiskBaseEquityInput(String(Number(suggestedBaseEquity.toFixed(2))))
                      }
                    }}
                    left={{ value: 'dynamic', label: 'Dinamis' }}
                    right={{ value: 'initial_equity', label: 'Equity Awal' }}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {riskBasis === 'dynamic'
                      ? 'Nominal risiko mengikuti equity saat ini — naik saat profit dan mengecil saat drawdown.'
                      : 'Nominal risiko dikunci ke angka equity awal agar nilai 1R konsisten di setiap transaksi.'}
                  </p>
                </div>

                {riskBasis === 'initial_equity' && (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="risk-base-equity">Equity Awal</Label>
                    <div className="relative">
                      <Input
                        id="risk-base-equity"
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min="0.01"
                        value={riskBaseEquityInput}
                        onChange={(e) => setRiskBaseEquityInput(e.target.value)}
                        placeholder={suggestedBaseEquity > 0 ? String(Number(suggestedBaseEquity.toFixed(2))) : '1000'}
                        className="pr-14 tabular-nums"
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-muted-foreground">
                        {accountCurrency}
                      </span>
                    </div>
                    <p
                      className={`text-[11px] ${
                        baseEquityTidakSah ? 'text-destructive' : 'text-muted-foreground'
                      }`}
                    >
                      {baseEquityTidakSah
                        ? 'Masukkan nominal equity awal lebih besar dari 0.'
                        : Number.isFinite(riskPercent) && riskPercent > 0 && normalizedBaseEquity > 0
                          ? `Estimasi 1R tetap: ${formatMoney((normalizedBaseEquity * riskPercent) / 100, accountCurrency)} per transaksi.${account.broker_type === 'mt5' ? ' Pastikan EA MT5 versi 1.26+.' : ''}`
                          : 'Bisa diubah kapan saja saat deposit atau penarikan dana.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {isCrypto && (
              <div className="grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-2 sm:items-start">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="crypto-default-leverage">Default Leverage (1x – 50x)</Label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CRYPTO_LEVERAGE_PRESETS.map((preset) => {
                      const active = parsedLeverage === preset
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setDefaultLeverageInput(String(preset))}
                          className={`press rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums ${
                            active
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-border bg-background text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {preset}x
                        </button>
                      )
                    })}
                    <Input
                      id="crypto-default-leverage"
                      type="number"
                      min={1}
                      max={50}
                      step={1}
                      value={defaultLeverageInput}
                      onChange={(e) => setDefaultLeverageInput(e.target.value)}
                      className="h-8 w-16 px-2 text-center text-xs tabular-nums"
                    />
                  </div>
                  <p className={`text-[11px] ${!leverageValid ? 'text-destructive' : 'text-muted-foreground'}`}>
                    {!leverageValid
                      ? 'Masukkan bilangan bulat antara 1 sampai 50.'
                      : 'Sistem otomatis menurunkan leverage bila jarak SL terlalu lebar agar jauh dari likuidasi.'}
                  </p>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label>Margin Mode</Label>
                  <SegmentedToggle
                    ariaLabel="Margin Mode"
                    value={marginMode}
                    onChange={setMarginMode}
                    left={{ value: 'isolated', label: 'Isolated' }}
                    right={{ value: 'cross', label: 'Cross' }}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {marginMode === 'isolated'
                      ? 'Disarankan: risiko margin terisolasi per posisi.'
                      : 'Cross membagikan seluruh margin bebas antar posisi aktif.'}
                  </p>
                </div>
              </div>
            )}

            {/* Limit Trade (Independen per Akun Broker) */}
            <div className="space-y-4 border-t border-border/60 pt-4">
              <div className="space-y-2">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex items-center gap-1">
                      <Label htmlFor="max-daily-trades" className="text-xs font-medium">
                        Limit Trade Harian
                      </Label>
                      <InfoTooltip
                        content={
                          unlimitedTier
                            ? `Reset otomatis pukul 18:00 NY (Daily Cycle baru). Paket ${tierLabel(tier)} tidak membatasi jumlah trade harian—pilih Tanpa Batas atau atur batas pribadi 1–${tierDailyCap} trade/hari.`
                            : `Reset otomatis pukul 18:00 NY (Daily Cycle baru). Batas paket ${tierLabel(tier)}: maks. ${tierDailyCap} trade/hari per akun.`
                        }
                      />
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 sm:mt-0">
                    {(unlimitedTier || dailyPresets.length > 1) && (
                      <div className="inline-flex rounded-lg border border-border/80 bg-muted/50 p-0.5">
                        {unlimitedTier && (
                          <button
                            type="button"
                            onClick={() => setMaxDailyTradesInput('-1')}
                            className={`min-h-[30px] rounded-md px-2.5 text-xs font-semibold transition-colors duration-150 ${
                              isUnlimitedSelected
                                ? 'bg-background text-foreground shadow-xs'
                                : 'text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            Tanpa Batas
                          </button>
                        )}
                        {dailyPresets.map((preset) => {
                          const active = !isUnlimitedSelected && parsedMaxDailyTrades === preset
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => {
                                setMaxDailyTradesInput(String(preset))
                                if (maxWinStop > preset) setMaxWinStop(preset)
                              }}
                              className={`min-h-[30px] min-w-[32px] rounded-md px-2 text-xs font-semibold tabular-nums transition-colors duration-150 ${
                                active
                                  ? 'bg-background text-foreground shadow-xs'
                                  : 'text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              {preset}
                            </button>
                          )
                        })}
                      </div>
                    )}
                    {!isUnlimitedSelected && (
                      <div className="relative w-28">
                        <Input
                          id="max-daily-trades"
                          type="number"
                          step="1"
                          min="1"
                          max={tierDailyCap}
                          value={maxDailyTradesInput}
                          onChange={(e) => setMaxDailyTradesInput(e.target.value)}
                          className="h-9 pr-14 tabular-nums"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[11px] font-medium text-muted-foreground">
                          / hari
                        </span>
                      </div>
                    )}
                  </div>
                </div>
                {dailyTradesTidakSah && (
                  <p className="text-[11px] text-destructive">
                    Masukkan bilangan bulat antara 1 sampai {tierDailyCap} trade per hari.
                  </p>
                )}
              </div>

              {/* Max Win Trade Stop (Per-Akun atau Global) */}
              <div className="space-y-3 border-t border-border/60 pt-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <Label htmlFor="max-win-stop" className="text-xs font-medium">
                      Max Win Stop
                    </Label>
                    <InfoTooltip content="Hentikan entry baru di hari yang sama (WIB) setelah mencapai jumlah trade profit tertentu. Pilih Nonaktif jika hanya memakai limit total trade." />
                  </div>
                  </div>
                  <div className="w-full shrink-0 sm:w-56">
                    <Select
                      id="max-win-stop"
                      value={String(maxWinStop)}
                      onChange={(e) => setMaxWinStop(Number(e.target.value))}
                      className="tabular-nums"
                    >
                      <option value="0">Nonaktif (bebas jumlah win)</option>
                      {Array.from(
                        { length: Math.max(1, maxDailyTradesValid ? parsedMaxDailyTrades : tierDailyCap) },
                        (_, idx) => idx + 1,
                      ).map((n) => (
                        <option key={n} value={String(n)}>
                          Stop setelah {n} win / hari
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Cakupan pengaturan Max Win Stop saat disimpan:
                  </span>
                  <div className="inline-flex rounded-md border border-border/80 bg-background p-0.5 text-[11px]">
                    <button
                      type="button"
                      aria-pressed={!applyWinStopGlobal}
                      onClick={() => setApplyWinStopGlobal(false)}
                      className={`rounded px-2.5 py-1 font-medium transition-colors ${
                        !applyWinStopGlobal
                          ? 'bg-foreground text-background'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      Akun ini saja
                    </button>
                    <button
                      type="button"
                      aria-pressed={applyWinStopGlobal}
                      onClick={() => setApplyWinStopGlobal(true)}
                      className={`rounded px-2.5 py-1 font-medium transition-colors ${
                        applyWinStopGlobal
                          ? 'bg-foreground text-background'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      Global semua akun
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {!hideSimulator && (
            <div className="pt-5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSimulasiOpen(true)}
                className="w-full gap-1.5 sm:w-auto"
              >
                <Calculator className="h-3.5 w-3.5" />
                Simulasi Risiko
              </Button>
            </div>
          )}

          {/* Sticky Save Bar: muncul saat ada perubahan, di atas bottom nav mobile */}
          <AnimatePresence>
            {isDirty && (
              <motion.div
                key="save-bar"
                initial={reduceMotion ? false : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 mt-5 lg:bottom-4"
              >
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/95 px-3 py-2.5 shadow-lg backdrop-blur">
                  <div
                    className={
                      notice?.kind === 'error'
                        ? 'flex min-w-0 items-center gap-2 text-xs text-destructive'
                        : 'flex min-w-0 items-center gap-2 text-xs text-muted-foreground'
                    }
                  >
                    <span
                      className={
                        notice?.kind === 'error'
                          ? 'h-2 w-2 shrink-0 rounded-full bg-destructive'
                          : 'h-2 w-2 shrink-0 rounded-full bg-amber-500'
                      }
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {notice?.kind === 'error' ? notice.text : 'Perubahan belum disimpan'}
                    </span>
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    isLoading={update.isPending}
                    disabled={
                      risikoTidakSah ||
                      baseEquityTidakSah ||
                      lotTidakSah ||
                      dailyTradesTidakSah ||
                      !leverageValid
                    }
                    className="shrink-0 gap-1.5"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Simpan Pengaturan
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </form>
      </CardContent>

      {/* Drawer Simulasi Risiko */}
      {!hideSimulator && (
        <Drawer
          open={simulasiOpen}
          onClose={() => setSimulasiOpen(false)}
          size="lg"
          title="Simulasi Risiko"
          description="Pratinjau ukuran lot dan nominal risiko berdasarkan jarak Stop Loss."
        >
          <RiskSimulatorPanel
            accountId={account.id}
            defaultEquity={
              isPercentMode && riskBasis === 'initial_equity' && normalizedBaseEquity > 0
                ? normalizedBaseEquity
                : account.equity
            }
            riskMode={riskMode}
            riskPercent={Number(riskPercent)}
            lotSize={Number(lotSize)}
            frameless
          />
        </Drawer>
      )}

      {/* Konfirmasi risiko agresif: disimpan hanya setelah user menyetujui. */}
      <Modal
        open={konfirmasiRisiko}
        onClose={() => setKonfirmasiRisiko(false)}
        title="Risiko di atas 1%"
        description="Setelan ini masih dapat disimpan, tetapi tergolong agresif untuk akun live."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setKonfirmasiRisiko(false)}>
              Batal
            </Button>
            <Button
              size="sm"
              isLoading={update.isPending}
              onClick={() => {
                setKonfirmasiRisiko(false)
                void simpan()
              }}
            >
              Saya Mengerti, Simpan
            </Button>
          </div>
        }
      >
        <div className="space-y-2 text-xs leading-relaxed text-muted-foreground">
          <p>
            Anda memilih risiko <strong className="text-foreground">{formatNumber(riskPercent, 2)}%</strong>{' '}
            per transaksi. Sepuluh kerugian beruntun pada tingkat ini akan menggerus sekitar{' '}
            <strong className="text-foreground">{formatNumber(Math.min(riskPercent * 10, 100), 0)}%</strong>{' '}
            ekuitas.
          </p>
          <p>Gunakan simulasi risiko untuk melihat padanan lot dan nominal risikonya.</p>
        </div>
      </Modal>
    </Card>
  )
}

/** TAB 2: MANAJEMEN TRADE (TARGET RR, AUTO MOVE SL, PARTIAL CLOSE, & SETELAN POPULER) */
function TabTradeManagement({
  account,
  onManageOverrides,
}: {
  account: BrokerAccount
  onManageOverrides?: () => void
}) {
  const update = useUpdateAccount()
  const { data: cycleOverrides = [] } = useAccountCycleOverrides(account.id)
  const reduceMotion = useReducedMotion()

  const initialTargetRR = normalizeAccountTargetRR(account)
  const initialSLRules = normalizeAccountSLRules(account)
  const initialPartialRules = normalizeAccountPartialRules(account)

  const [targetRR, setTargetRR] = useState<number | null>(() => initialTargetRR)
  const [slRules, setSLRules] = useState<SLMoveRule[]>(() => initialSLRules)
  const [partialRules, setPartialRules] = useState<PartialCloseRule[]>(() => initialPartialRules)
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const tmValidation = validateTradeManagement(targetRR, slRules, partialRules)

  const isDirty =
    targetRR !== initialTargetRR ||
    !rulesEqualSL(slRules, initialSLRules) ||
    !rulesEqualPartial(partialRules, initialPartialRules)

  const resetForm = () => {
    setTargetRR(initialTargetRR)
    setSLRules(initialSLRules)
    setPartialRules(initialPartialRules)
    setNotice(null)
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setNotice(null)
    if (!tmValidation.valid) {
      setNotice({
        kind: 'error',
        text: tmValidation.firstError ?? 'Pengaturan Manajemen Trade tidak valid.',
      })
      return
    }
    try {
      await update.mutateAsync({
        id: account.id,
        payload: {
          target_rr: targetRR ?? 0,
          sl_rules: slRules,
          partial_rules: partialRules,
          breakeven_enabled: slRules.length > 0,
          breakeven_trigger_r: slRules[0]?.trigger_r ?? 1,
          partial_close_enabled: partialRules.length > 0,
          partial_close_percent: partialRules[0]?.percent ?? 50,
          partial_close_trigger_r: partialRules[0]?.trigger_r ?? 1,
        },
      })
      setNotice({
        kind: 'success',
        text: 'Pengaturan Manajemen Trade berhasil disimpan.',
      })
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Gagal menyimpan Manajemen Trade.',
      })
    }
  }

  return (
    <Card className="border-border/80">
      <CardContent className="p-5 sm:p-6">
        <form onSubmit={(e) => void onSubmit(e)} className="space-y-5">
          {notice && (
            <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'} className="text-xs">
              {notice.text}
            </Alert>
          )}

          <TradeManagementSection
            targetRR={targetRR}
            onTargetRRChange={setTargetRR}
            slRules={slRules}
            onSLRulesChange={setSLRules}
            partialRules={partialRules}
            onPartialRulesChange={setPartialRules}
            validation={tmValidation}
            isLocalConnector={Boolean(account.execution_via && account.execution_via !== 'cloud')}
            accountOverrides={cycleOverrides}
            onManageOverrides={onManageOverrides}
          />

          <AnimatePresence>
            {isDirty && (
              <motion.div
                key="tm-save-bar"
                initial={reduceMotion ? false : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 mt-5 lg:bottom-4"
              >
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/95 px-3 py-2.5 shadow-lg backdrop-blur">
                  <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                    <span className="truncate">Perubahan belum disimpan</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={update.isPending}
                      onClick={resetForm}
                      className="text-xs"
                    >
                      Batal
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      isLoading={update.isPending}
                      disabled={!tmValidation.valid}
                      className="gap-1.5"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Simpan Manajemen Trade
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </form>
      </CardContent>
    </Card>
  )
}

/** TAB 2: PENGATURAN PAIR (CENTANG + GEAR PANTAU & EKSEKUSI PER AKUN) */
function TabPairFilter({
  accountId,
  accountLabel,
  adaIla3,
  ila3UnderDev = false,
  ila3TierLocked = false,
  initialConfigPair,
  initialConfigStrategy = 'ila-2.0',
  onCloseDeepLinkPair,
}: {
  accountId: string
  accountLabel: string
  adaIla3: boolean
  ila3UnderDev?: boolean
  ila3TierLocked?: boolean
  initialConfigPair?: string | null
  initialConfigStrategy?: 'ila-2.0' | 'ila-3.0'
  onCloseDeepLinkPair?: () => void
}) {
  const { user } = useAuthContext()
  const promoPairRestriction = user?.promo_pair_restriction ?? null
  const watchlistLocked = Boolean(promoPairRestriction && promoPairRestriction.allowed_pairs.length > 0)
  const { data, isLoading, isError, error } = useAccountPairs(accountId)
  const { data: subscriptions, isLoading: loadingSubs } = useSubscriptions()
  const updatePairs = useUpdateAccountPairs()
  const [pilihanLokal, setPilihanLokal] = useState<string[] | null>(null)
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [manualConfigPair, setManualConfigPair] = useState<string | null>(null)
  const [watchlistOpen, setWatchlistOpen] = useState(false)

  const activeConfigPair = manualConfigPair ?? initialConfigPair ?? null
  const closeConfigPair = () => {
    setManualConfigPair(null)
    onCloseDeepLinkPair?.()
  }

  const watchlistSymbols = useMemo(() => {
    const set = new Set<string>()
    for (const sub of subscriptions ?? []) {
      if (sub.symbol && sub.is_active) set.add(sub.symbol.toUpperCase())
    }
    return set
  }, [subscriptions])

  // Hanya tampilkan pair yang sudah terdaftar aktif di Watchlist Pair.
  const allPairs = useMemo(() => {
    const katalogBySymbol = new Map<string, PairItem>()
    for (const cat of data?.catalog?.categories ?? []) {
      for (const grp of cat.groups) {
        for (const p of grp.pairs) {
          katalogBySymbol.set(p.symbol.toUpperCase(), p)
        }
      }
    }
    return Array.from(watchlistSymbols)
      .sort()
      .map((sym) => katalogBySymbol.get(sym) ?? { symbol: sym, name: sym })
  }, [data?.catalog?.categories, watchlistSymbols])

  const selectedSymbols = useMemo(() => {
    const raw = pilihanLokal ?? data?.selected ?? []
    return raw.map((s) => s.toUpperCase()).filter((s) => watchlistSymbols.has(s))
  }, [pilihanLokal, data?.selected, watchlistSymbols])

  const filteredPairs = useMemo(() => {
    if (!search.trim()) return allPairs
    const q = search.toLowerCase()
    return allPairs.filter(
      (p) =>
        p.symbol.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.aliases && p.aliases.toLowerCase().includes(q)),
    )
  }, [allPairs, search])

  const persistSelection = async (next: string[], feedback?: string) => {
    setNotice(null)
    setPilihanLokal(next)
    try {
      await updatePairs.mutateAsync({ id: accountId, symbols: next })
      setPilihanLokal(null)
      if (feedback) setNotice({ kind: 'success', text: feedback })
    } catch (err) {
      setPilihanLokal(null)
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Gagal menyimpan pengaturan pair.',
      })
    }
  }

  const toggleSymbol = (symbol: string) => {
    const canonical = symbol.toUpperCase()
    const next = selectedSymbols.includes(canonical)
      ? selectedSymbols.filter((s) => s !== canonical)
      : [...selectedSymbols, canonical]
    void persistSelection(next)
  }

  const selectAll = () => {
    void persistSelection(
      allPairs.map((p) => p.symbol.toUpperCase()),
      'Semua pair watchlist diaktifkan untuk akun ini.',
    )
  }

  const loadingAll = isLoading || loadingSubs

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle className="text-sm font-semibold">Pengaturan Pair Akun</CardTitle>
              <CardDescription className="mt-0.5 text-xs">
                Centang pair yang dimainkan akun ini, lalu klik ikon gear untuk mengatur metode ILA
                dan toggle Pantau / Eksekusi tiap time cycle. Perubahan tersimpan otomatis.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={watchlistLocked}
                title={
                  watchlistLocked && promoPairRestriction
                    ? `Promo ${promoPairRestriction.coupon_code}: kelola watchlist penuh terbuka otomatis setelah masa promo berakhir.`
                    : undefined
                }
                onClick={() => setWatchlistOpen(true)}
                className="gap-1.5 text-xs"
              >
                {watchlistLocked ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Kelola Watchlist
              </Button>
              {allPairs.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={updatePairs.isPending}
                  onClick={selectAll}
                  className="text-xs"
                >
                  Pilih Semua
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {notice && (
            <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'} className="text-xs">
              {notice.text}
            </Alert>
          )}
          {loadingAll && <Skeleton className="h-48 w-full" />}
          {isError && <Alert variant="destructive">{(error as Error).message}</Alert>}
          {!loadingAll && allPairs.length === 0 && (
            <div className="rounded-xl border border-dashed border-border bg-secondary/20 px-4 py-8 text-center">
              <p className="text-xs font-medium text-foreground">Belum ada pair di Watchlist.</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Tambahkan pair yang ingin dipantau terlebih dahulu agar dapat diaktifkan untuk akun
                ini.
              </p>
              <div className="mt-3">
                <Button size="sm" variant="outline" onClick={() => setWatchlistOpen(true)}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Tambah Watchlist Pair
                </Button>
              </div>
            </div>
          )}
          {!loadingAll && allPairs.length > 0 && (
            <>
              {allPairs.length > 6 && (
                <div className="relative">
                  <Search className="absolute left-3 top-3 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    placeholder="Cari simbol pair (misal: XAUUSD, EURUSD)..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-9"
                  />
                </div>
              )}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {filteredPairs.map((pair) => {
                  const canonical = pair.symbol.toUpperCase()
                  const isSelected = selectedSymbols.includes(canonical)
                  return (
                    <div
                      key={pair.symbol}
                      className={`flex min-w-0 items-center gap-2 rounded-xl border p-2.5 transition-all ${
                        isSelected
                          ? 'border-foreground bg-secondary/50 shadow-xs'
                          : 'border-border bg-card hover:border-foreground/30'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={updatePairs.isPending}
                        onClick={() => toggleSymbol(pair.symbol)}
                        aria-pressed={isSelected}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            isSelected
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-input bg-background'
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold text-foreground">
                            {pair.symbol}
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {isSelected ? 'Aktif · klik gear untuk atur' : pair.name}
                          </span>
                        </span>
                      </button>

                      {isSelected && (
                        <button
                          type="button"
                          onClick={() => setManualConfigPair(canonical)}
                          aria-label={`Konfigurasi pantau dan eksekusi ${pair.symbol}`}
                          title={`Atur metode, pantau, & eksekusi ${pair.symbol}`}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground shadow-xs transition-colors hover:bg-secondary active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Settings className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              {filteredPairs.length === 0 && (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  Tidak ada simbol pair yang sesuai pencarian.
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                <span>
                  Aktif: <strong className="text-foreground">{selectedSymbols.length}</strong> dari{' '}
                  {allPairs.length} pair watchlist
                </span>
                <span className="text-[11px]">
                  {updatePairs.isPending ? 'Menyimpan perubahan…' : 'Perubahan tersimpan otomatis'}
                </span>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {activeConfigPair && (
        <PengaturanPairModal
          open
          onClose={closeConfigPair}
          symbol={activeConfigPair}
          initialStrategy={initialConfigStrategy}
          adaIla3={adaIla3}
          ila3UnderDev={ila3UnderDev}
          ila3TierLocked={ila3TierLocked}
          accountId={accountId}
          accountLabel={accountLabel}
        />
      )}

      <WatchlistManagerModal open={watchlistOpen} onClose={() => setWatchlistOpen(false)} />
    </>
  )
}

/** TAB 3: RIWAYAT ORDER AKUN */
function TabOrderHistory({
  accountId,
  accountCurrency,
  compactMobile = false,
}: {
  accountId: string
  accountCurrency?: string
  compactMobile?: boolean
}) {
  const { data: positions, isLoading } = usePositions(100)
  const isSmallScreen = useIsTabletOrMobile()
  const renderCards = compactMobile || isSmallScreen

  const rows = (positions ?? []).filter((pos) =>
    pos.broker_account_id ? pos.broker_account_id === accountId : true,
  )

  const paginasi = usePaginasiLokal(rows, renderCards ? 10 : 20)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold">Riwayat Eksekusi Order</CardTitle>
        <CardDescription className="text-xs">
          Daftar tiket transaksi dan eksekusi sinyal trading terbaru.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <Skeleton className="h-32 w-full" />}

        {!isLoading && rows.length === 0 && (
          <p className="py-8 text-center text-xs text-muted-foreground">
            Belum ada posisi atau tiket eksekusi yang tercatat.
          </p>
        )}

        {!isLoading && rows.length > 0 && renderCards && (
          <ul className="space-y-2.5">
            {paginasi.baris.map((pos) => {
              const isProfit = pos.pnl_known && pos.profit_loss > 0
              const isLoss = pos.pnl_known && pos.profit_loss < 0
              const pnlLabel = pos.pnl_known
                ? `${pos.profit_loss >= 0 ? '+' : ''}${formatMoney(pos.profit_loss, pos.currency || accountCurrency)}`
                : '—'

              return (
                <li
                  key={pos.id}
                  className="space-y-2 rounded-xl border border-border bg-secondary/15 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="font-bold text-foreground">{pos.symbol}</span>
                      {(() => {
                        const cycle = resolveCycleShortName(pos.strategy_version, pos.htf, pos.ltf)
                        return cycle ? (
                          <span
                            className="text-[11px] font-normal text-muted-foreground"
                            title={pos.htf && pos.ltf ? `${pos.htf} · ${pos.ltf}` : undefined}
                          >
                            ({cycle})
                          </span>
                        ) : null
                      })()}
                      <Badge variant={pos.direction === 'BUY' ? 'solid' : 'outline'} className="text-[10px]">
                        {pos.direction}
                      </Badge>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {pos.lot_size} lot
                      </span>
                    </div>
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      {pos.status}
                    </Badge>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 rounded-lg border border-border/70 bg-card p-2.5 text-[11px]">
                    <div className="min-w-0">
                      <dt className="text-[10px] uppercase text-muted-foreground">Harga Open</dt>
                      <dd className="truncate font-mono font-semibold tabular-nums">{pos.open_price}</dd>
                    </div>
                    <div className="min-w-0 text-right">
                      <dt className="text-[10px] uppercase text-muted-foreground">PnL</dt>
                      <dd
                        className={`truncate font-mono font-bold tabular-nums ${
                          isProfit
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isLoss
                              ? 'text-red-500 dark:text-red-400'
                              : 'text-foreground'
                        }`}
                      >
                        {pnlLabel}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[10px] uppercase text-muted-foreground">Stop Loss</dt>
                      <dd className="truncate font-mono tabular-nums text-muted-foreground">
                        {pos.stop_loss ?? '—'}
                      </dd>
                    </div>
                    <div className="min-w-0 text-right">
                      <dt className="text-[10px] uppercase text-muted-foreground">Take Profit</dt>
                      <dd className="truncate font-mono tabular-nums text-muted-foreground">
                        {pos.take_profit ?? '—'}
                      </dd>
                    </div>
                  </dl>

                  <p className="text-[11px] text-muted-foreground">
                    Dibuka {formatDateTime(pos.opened_at)}
                  </p>
                </li>
              )
            })}
          </ul>
        )}

        {!isLoading && rows.length > 0 && !renderCards && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Waktu</TableHead>
                  <TableHead className="text-xs">Simbol</TableHead>
                  <TableHead className="text-xs">Arah</TableHead>
                  <TableHead className="text-xs">Lot</TableHead>
                  <TableHead className="text-xs">Open</TableHead>
                  <TableHead className="text-xs">TP / SL</TableHead>
                  <TableHead className="text-xs">PnL</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginasi.baris.map((pos) => {
                  const isProfit = pos.pnl_known && pos.profit_loss > 0
                  const isLoss = pos.pnl_known && pos.profit_loss < 0

                  return (
                    <TableRow key={pos.id} className="text-xs">
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {formatDateTime(pos.opened_at)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-bold">
                        <span className="inline-flex items-center gap-1.5">
                          {pos.symbol}
                          {(() => {
                            const cycle = resolveCycleShortName(pos.strategy_version, pos.htf, pos.ltf)
                            return cycle ? (
                              <span
                                className="text-[11px] font-normal text-muted-foreground"
                                title={pos.htf && pos.ltf ? `${pos.htf} · ${pos.ltf}` : undefined}
                              >
                                ({cycle})
                              </span>
                            ) : null
                          })()}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={pos.direction === 'BUY' ? 'solid' : 'outline'}>
                          {pos.direction}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono tabular-nums">{pos.lot_size}</TableCell>
                      <TableCell className="font-mono tabular-nums">{pos.open_price}</TableCell>
                      <TableCell className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {pos.take_profit ?? '—'} / {pos.stop_loss ?? '—'}
                      </TableCell>
                      <TableCell
                        className={`font-bold tabular-nums ${
                          isProfit
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isLoss
                              ? 'text-red-500 dark:text-red-400'
                              : ''
                        }`}
                      >
                        {pos.pnl_known
                          ? `${pos.profit_loss >= 0 ? '+' : ''}${formatMoney(pos.profit_loss, pos.currency || accountCurrency)}`
                          : '—'}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[10px]">
                          {pos.status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {!isLoading && rows.length > 0 && (
          <div className="pt-1">
            <Pagination
              page={paginasi.page}
              totalPages={paginasi.totalPages}
              shown={paginasi.baris.length}
              total={paginasi.total}
              unit="tiket"
              pageSize={paginasi.pageSize}
              pageSizeOptions={[10, 20, 50, 100]}
              onPageChange={paginasi.setPage}
              onPageSizeChange={paginasi.setPageSize}
            />
          </div>
        )}
      </CardContent>
    </Card>
  )
}
