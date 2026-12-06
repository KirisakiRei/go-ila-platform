import { useState, useMemo, type FormEvent } from 'react'
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Calculator,
  Check,
  Laptop,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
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
import {
  useAccounts,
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
import { PengaturanPairModal } from '@/features/signals/components/PengaturanPairModal'
import { WatchlistManagerModal } from '@/features/signals/components/WatchlistManagerModal'
import type { BrokerAccount, MarginMode, PairItem, RiskMode } from '@/types/api'

type MobileAccountSub = 'risiko' | 'pair' | 'riwayat'
type DesktopAccountTab = 'risk' | 'pairs' | 'history'

function parseMobileSub(raw: string | null, tabRaw: string | null): MobileAccountSub | null {
  if (raw === 'risiko' || raw === 'pair' || raw === 'riwayat') {
    return raw
  }
  if (tabRaw === 'pairs') return 'pair'
  if (tabRaw === 'history') return 'riwayat'
  if (tabRaw === 'risk') return 'risiko'
  return null
}

function parseDesktopTab(raw: string | null, subRaw: string | null): DesktopAccountTab {
  if (raw === 'risk' || raw === 'pairs' || raw === 'history') return raw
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
  const adaIla3 = useMemo(
    () => (strategies ?? []).some((s) => s.version === 'ila-3.0' && s.allowed),
    [strategies],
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
          desc: `Atur mode eksekusi, batas risiko, simulasi lot, dan proteksi untuk ${account.label}.`,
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
            <TabRiskSettings key={account.id} account={account} tier={user?.tier ?? 'free'} />
          )}
          {mobileSub === 'pair' && (
            <TabPairFilter
              accountId={account.id}
              accountLabel={account.label}
              adaIla3={adaIla3}
              initialConfigPair={deepLinkPair}
              initialConfigStrategy={deepLinkStrategy}
              onCloseDeepLinkPair={clearDeepLinkPair}
            />
          )}
          {mobileSub === 'riwayat' && <TabOrderHistory accountId={account.id} compactMobile />}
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
                {formatMoney(account.balance)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Equity
              </dt>
              <dd className="mt-0.5 truncate font-mono text-[13px] font-bold tabular-nums text-foreground">
                {formatMoney(account.equity)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Free Margin
              </dt>
              <dd className="mt-0.5 truncate font-mono text-[13px] font-bold tabular-nums text-foreground">
                {formatMoney(account.free_margin)}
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
            description="Mode manual/otomatis, risiko, simulasi lot, & proteksi"
            badge={
              <Badge variant="outline" className="text-[10px]">
                {riskLabel}
              </Badge>
            }
            onClick={() => setMobileSub('risiko')}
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
                {formatMoney(account.balance)}
              </p>
            </div>

            <div className="min-w-0 rounded-lg border border-border bg-secondary/20 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Equity
              </p>
              <p className="mt-1 truncate text-base font-bold tabular-nums text-foreground">
                {formatMoney(account.equity)}
              </p>
            </div>

            <div className="min-w-0 rounded-lg border border-border bg-secondary/20 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Free Margin
              </p>
              <p className="mt-1 truncate text-base font-bold tabular-nums text-foreground">
                {formatMoney(account.free_margin)}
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
      {activeTab === 'risk' && <TabRiskSettings key={account.id} account={account} tier={user?.tier ?? 'free'} />}
      {activeTab === 'pairs' && (
        <TabPairFilter
          accountId={account.id}
          accountLabel={account.label}
          adaIla3={adaIla3}
          initialConfigPair={deepLinkPair}
          initialConfigStrategy={deepLinkStrategy}
          onCloseDeepLinkPair={clearDeepLinkPair}
        />
      )}
      {activeTab === 'history' && <TabOrderHistory accountId={account.id} />}

      {deleteModal}
    </div>
  )
}

const TRIGGER_R_OPTIONS = [
  { value: 0.25, label: '0.25R' },
  { value: 0.5, label: '0.5R' },
  { value: 1, label: '1R (Default)' },
  { value: 1.5, label: '1.5R' },
] as const

const PARTIAL_PERCENT_PRESETS = [25, 50, 75] as const
const DAILY_TRADE_PRESETS = [1, 2, 3, 5] as const
const CRYPTO_LEVERAGE_PRESETS = [1, 3, 5, 10, 20] as const

function normalizeMaxDailyTrades(v: number | undefined): number {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 10) {
    return Math.round(v)
  }
  return 2
}

function normalizeTriggerR(v: number | undefined): number {
  if (v === 0.25 || v === 0.5 || v === 1 || v === 1.5) return v
  return 1
}

function normalizePartialPercent(v: number | undefined): number {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 100) {
    return Math.round(v)
  }
  return 50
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

/** TAB 1: MANAJEMEN RISIKO & PENGATURAN */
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
  const tierDailyCap = Math.max(1, tierMaxDailyTrades(tier))
  const dailyPresets = DAILY_TRADE_PRESETS.filter((p) => p <= tierDailyCap)

  const [label, setLabel] = useState(account.label)
  const [mode, setMode] = useState<'manual' | 'auto'>(autoAllowed ? account.mode : 'manual')
  const [riskMode, setRiskMode] = useState<RiskMode>(isCrypto ? 'percent' : (account.risk_mode ?? 'percent'))
  const [riskPercent, setRiskPercent] = useState(account.risk_percent)
  const [lotSize, setLotSize] = useState(account.lot_size ?? 0.01)
  const initialLeverage = Math.min(50, Math.max(1, Math.round(account.default_leverage ?? 5)))
  const initialMarginMode: MarginMode = account.margin_mode === 'cross' ? 'cross' : 'isolated'
  const [defaultLeverageInput, setDefaultLeverageInput] = useState(() => String(initialLeverage))
  const [marginMode, setMarginMode] = useState<MarginMode>(initialMarginMode)
  const [maxDailyTradesInput, setMaxDailyTradesInput] = useState(() =>
    String(Math.min(tierDailyCap, normalizeMaxDailyTrades(account.max_daily_trades))),
  )
  const initialMaxWinStop = Math.min(tierDailyCap, Math.max(0, Math.round(account.max_win_stop ?? 0)))
  const [maxWinStop, setMaxWinStop] = useState<number>(initialMaxWinStop)
  const [applyWinStopGlobal, setApplyWinStopGlobal] = useState(false)
  const [isActive, setIsActive] = useState(account.is_active)

  const [beEnabled, setBeEnabled] = useState(Boolean(account.breakeven_enabled))
  const [beTriggerR, setBeTriggerR] = useState(() => normalizeTriggerR(account.breakeven_trigger_r))
  const [partialEnabled, setPartialEnabled] = useState(Boolean(account.partial_close_enabled))
  const [partialPercentInput, setPartialPercentInput] = useState(() =>
    String(normalizePartialPercent(account.partial_close_percent)),
  )
  const [partialTriggerR, setPartialTriggerR] = useState(() =>
    normalizeTriggerR(account.partial_close_trigger_r),
  )

  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [konfirmasiRisiko, setKonfirmasiRisiko] = useState(false)
  const [simulasiOpen, setSimulasiOpen] = useState(false)

  const parsedPartialPercent = Number(partialPercentInput)
  const partialPercentValid =
    partialPercentInput.trim() !== '' &&
    Number.isInteger(parsedPartialPercent) &&
    parsedPartialPercent >= 1 &&
    parsedPartialPercent <= 100

  const parsedMaxDailyTrades = Number(maxDailyTradesInput)
  const maxDailyTradesValid =
    maxDailyTradesInput.trim() !== '' &&
    Number.isInteger(parsedMaxDailyTrades) &&
    parsedMaxDailyTrades >= 1 &&
    parsedMaxDailyTrades <= tierDailyCap

  const parsedLeverage = Number(defaultLeverageInput)
  const leverageValid =
    !isCrypto ||
    (defaultLeverageInput.trim() !== '' &&
      Number.isInteger(parsedLeverage) &&
      parsedLeverage >= 1 &&
      parsedLeverage <= 50)

  // Risiko di atas 1% tetap disimpan, tetapi wajib dikonfirmasi lebih dulu.
  const risikoAgresif = riskMode === 'percent' && riskPercent > 1
  const risikoTidakSah =
    riskMode === 'percent' && (!Number.isFinite(riskPercent) || riskPercent < 0.1 || riskPercent > 5)
  const lotTidakSah =
    !isCrypto && riskMode === 'lot' && (!Number.isFinite(lotSize) || lotSize < 0.01 || lotSize > 10)
  const dailyTradesTidakSah = !maxDailyTradesValid
  const partialTidakSah = partialEnabled && !partialPercentValid

  const isDirty =
    label.trim() !== account.label ||
    mode !== account.mode ||
    (!isCrypto && riskMode !== (account.risk_mode ?? 'percent')) ||
    Number(riskPercent) !== account.risk_percent ||
    (!isCrypto && Number(lotSize) !== (account.lot_size ?? 0.01)) ||
    (isCrypto && (parsedLeverage !== initialLeverage || marginMode !== initialMarginMode)) ||
    parsedMaxDailyTrades !== Math.min(tierDailyCap, normalizeMaxDailyTrades(account.max_daily_trades)) ||
    maxWinStop !== initialMaxWinStop ||
    applyWinStopGlobal ||
    isActive !== account.is_active ||
    beEnabled !== Boolean(account.breakeven_enabled) ||
    beTriggerR !== normalizeTriggerR(account.breakeven_trigger_r) ||
    partialEnabled !== Boolean(account.partial_close_enabled) ||
    parsedPartialPercent !== normalizePartialPercent(account.partial_close_percent) ||
    partialTriggerR !== normalizeTriggerR(account.partial_close_trigger_r)

  const simpan = async () => {
    setNotice(null)
    try {
      const effectiveMaxDaily = maxDailyTradesValid
        ? parsedMaxDailyTrades
        : Math.min(tierDailyCap, normalizeMaxDailyTrades(account.max_daily_trades))
      const effectiveWinStop = Math.min(effectiveMaxDaily, Math.max(0, maxWinStop))
      await update.mutateAsync({
        id: account.id,
        payload: {
          label: label.trim(),
          mode: autoAllowed ? mode : 'manual',
          risk_mode: isCrypto ? 'percent' : riskMode,
          risk_percent: Number(riskPercent),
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
          breakeven_enabled: beEnabled,
          breakeven_trigger_r: beTriggerR,
          partial_close_enabled: partialEnabled,
          partial_close_percent: partialPercentValid
            ? parsedPartialPercent
            : normalizePartialPercent(account.partial_close_percent),
          partial_close_trigger_r: partialTriggerR,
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
    if (partialTidakSah) {
      setNotice({ kind: 'error', text: 'Persentase partial close harus bilangan bulat 1% sampai 100%.' })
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
    setRiskPercent(0.5)
    setLotSize(0.01)
    setMaxDailyTradesInput('2')
    if (isCrypto) {
      setDefaultLeverageInput('5')
      setMarginMode('isolated')
    }
    setIsActive(true)
    setBeEnabled(false)
    setBeTriggerR(1)
    setPartialEnabled(false)
    setPartialPercentInput('50')
    setPartialTriggerR(1)
    setNotice({
      kind: 'success',
      text: 'Setelan dikembalikan ke default (Manual, Risk 0,5%, 2 trade/hari, Break Even & Partial Close nonaktif). Klik Simpan untuk menerapkan.',
    })
  }

  return (
    <Card>
      <CardHeader className="border-b border-border/70 pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-sm font-semibold">Pengaturan Risiko & Proteksi</CardTitle>
            <CardDescription className="mt-0.5 text-xs">
              Berlaku khusus untuk eksekusi dan manajemen posisi pada akun broker ini.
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
                <Label htmlFor="account-active-switch" className="cursor-pointer text-xs font-medium">
                  Akun Aktif
                </Label>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Menerima dan memproses sinyal untuk akun broker ini.
                </p>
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
                      step="0.05"
                      min="0.1"
                      max="5"
                      value={riskPercent}
                      onChange={(e) => setRiskPercent(Number(e.target.value))}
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
                    <Label htmlFor="max-daily-trades" className="text-xs font-medium">
                      Limit Trade Harian
                    </Label>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Reset otomatis pukul 00:00 WIB. Batas paket {tierLabel(tier)}: maks.{' '}
                      <span className="font-mono font-medium text-foreground tabular-nums">
                        {tierDailyCap}
                      </span>{' '}
                      trade/hari per akun.
                    </p>
                  </div>
                  <div className="mt-2 flex items-center gap-2 sm:mt-0">
                    {dailyPresets.length > 1 && (
                      <div className="inline-flex rounded-lg border border-border/80 bg-muted/50 p-0.5">
                        {dailyPresets.map((preset) => {
                          const active = parsedMaxDailyTrades === preset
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
                    <Label htmlFor="max-win-stop" className="text-xs font-medium">
                      Berhenti Setelah Menang (Max Win Stop)
                    </Label>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Hentikan entry baru di hari yang sama (WIB) setelah mencapai jumlah trade profit tertentu. Pilih Nonaktif jika hanya memakai limit total trade.
                    </p>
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

          {/* Bagian 3: Proteksi Posisi Otomatis (Break Even & Partial Close) */}
          <section className="space-y-5 py-6">
            <div>
              <h3 className="text-xs font-semibold text-foreground">Proteksi Posisi Otomatis</h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Berjalan otomatis setelah posisi tereksekusi di broker. Jika target R sama, Break Even dijalankan lebih dulu.
              </p>
            </div>

            <div className="divide-y divide-border/60">
              {/* Auto Break Even */}
              <div className="space-y-3 pb-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <Label htmlFor="be-switch" className="cursor-pointer text-xs font-medium">
                      Break Even (SL ke Entry)
                    </Label>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Pindahkan Stop Loss tepat ke harga open begitu profit menyentuh target R.
                    </p>
                  </div>
                  <Switch
                    id="be-switch"
                    checked={beEnabled}
                    onCheckedChange={setBeEnabled}
                    aria-label="Aktifkan Break Even"
                  />
                </div>

                <div
                  className={`grid gap-3 transition-opacity duration-150 sm:max-w-xs ${
                    beEnabled ? 'opacity-100' : 'opacity-50'
                  }`}
                >
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="be-trigger-r">Trigger Break Even</Label>
                    <Select
                      id="be-trigger-r"
                      value={String(beTriggerR)}
                      onChange={(e) => setBeTriggerR(Number(e.target.value))}
                      disabled={!beEnabled}
                      className="tabular-nums"
                    >
                      {TRIGGER_R_OPTIONS.map((opt) => (
                        <option key={opt.value} value={String(opt.value)}>
                          {opt.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </div>

              {/* Auto Partial Close */}
              <div className="space-y-3 pt-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <Label htmlFor="partial-switch" className="cursor-pointer text-xs font-medium">
                      Partial Close (Take Profit Parsial)
                    </Label>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Tutup sebagian volume posisi secara otomatis saat profit mencapai target R.
                    </p>
                  </div>
                  <Switch
                    id="partial-switch"
                    checked={partialEnabled}
                    onCheckedChange={setPartialEnabled}
                    aria-label="Aktifkan Partial Close"
                  />
                </div>

                <div
                  className={`grid gap-4 transition-opacity duration-150 sm:grid-cols-2 sm:items-start ${
                    partialEnabled ? 'opacity-100' : 'opacity-50'
                  }`}
                >
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="partial-percent">Volume Profit Parsial</Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1.5" role="group" aria-label="Preset persentase partial close">
                        {PARTIAL_PERCENT_PRESETS.map((preset) => {
                          const selected =
                            partialPercentValid && parsedPartialPercent === preset
                          return (
                            <button
                              key={preset}
                              type="button"
                              disabled={!partialEnabled}
                              aria-pressed={selected}
                              onClick={() => setPartialPercentInput(String(preset))}
                              className={`min-h-[40px] min-w-[54px] rounded-md border px-2.5 text-xs font-medium tabular-nums transition-[transform,background-color,color,border-color] duration-150 [transition-timing-function:var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                !partialEnabled
                                  ? 'cursor-not-allowed border-border bg-muted/40 text-muted-foreground'
                                  : selected
                                    ? 'border-primary bg-primary text-primary-foreground active:scale-[0.97]'
                                    : 'border-input bg-background text-foreground hover:bg-accent active:scale-[0.97]'
                              }`}
                            >
                              {preset}%
                            </button>
                          )
                        })}
                      </div>

                      <div className="relative min-w-[96px] flex-1">
                        <Input
                          id="partial-percent"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={100}
                          step={1}
                          disabled={!partialEnabled}
                          value={partialPercentInput}
                          onChange={(e) => setPartialPercentInput(e.target.value)}
                          aria-label="Persentase partial close manual"
                          className="pr-8 tabular-nums"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-muted-foreground">
                          %
                        </span>
                      </div>
                    </div>
                    <p
                      className={`text-[11px] ${
                        partialTidakSah ? 'text-destructive' : 'text-muted-foreground'
                      }`}
                    >
                      {partialTidakSah
                        ? 'Masukkan angka bulat antara 1% sampai 100%.'
                        : partialEnabled && parsedPartialPercent === 100
                          ? '100% akan menutup seluruh posisi saat target R tercapai.'
                          : 'Pilih preset atau ketik manual 1% – 100%.'}
                    </p>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="partial-trigger-r">Trigger Partial Close</Label>
                    <Select
                      id="partial-trigger-r"
                      value={String(partialTriggerR)}
                      onChange={(e) => setPartialTriggerR(Number(e.target.value))}
                      disabled={!partialEnabled}
                      className="tabular-nums"
                    >
                      {TRIGGER_R_OPTIONS.map((opt) => (
                        <option key={opt.value} value={String(opt.value)}>
                          {opt.label}
                        </option>
                      ))}
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      Dieksekusi satu kali per posisi ketika profit menyentuh level ini.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Footer Aksi */}
          <div className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {isDirty ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />
                  <span>Ada perubahan yang belum disimpan</span>
                </>
              ) : (
                <span>Semua pengaturan sudah tersinkronisasi</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!hideSimulator && (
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
              )}
              <Button
                type="submit"
                size="sm"
                isLoading={update.isPending}
                disabled={risikoTidakSah || lotTidakSah || partialTidakSah}
                className="w-full gap-1.5 sm:w-auto"
              >
                <Save className="h-3.5 w-3.5" />
                Simpan Pengaturan
              </Button>
            </div>
          </div>
        </form>
      </CardContent>

      {/* Modal Simulasi Risiko */}
      {!hideSimulator && (
        <Modal
          open={simulasiOpen}
          onClose={() => setSimulasiOpen(false)}
          size="xl"
          title="Simulasi Risiko"
          description="Pratinjau ukuran lot dan nominal risiko berdasarkan jarak Stop Loss."
        >
          <RiskSimulatorPanel
            accountId={account.id}
            defaultEquity={account.equity}
            riskMode={riskMode}
            riskPercent={Number(riskPercent)}
            lotSize={Number(lotSize)}
            frameless
          />
        </Modal>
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

/** TAB 2: PENGATURAN PAIR (CENTANG + GEAR PANTAU & EKSEKUSI PER AKUN) */
function TabPairFilter({
  accountId,
  accountLabel,
  adaIla3,
  initialConfigPair,
  initialConfigStrategy = 'ila-2.0',
  onCloseDeepLinkPair,
}: {
  accountId: string
  accountLabel: string
  adaIla3: boolean
  initialConfigPair?: string | null
  initialConfigStrategy?: 'ila-2.0' | 'ila-3.0'
  onCloseDeepLinkPair?: () => void
}) {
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
                onClick={() => setWatchlistOpen(true)}
                className="gap-1.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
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
  compactMobile = false,
}: {
  accountId: string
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
                ? `${pos.profit_loss >= 0 ? '+' : ''}${formatMoney(pos.profit_loss)}`
                : '—'

              return (
                <li
                  key={pos.id}
                  className="space-y-2 rounded-xl border border-border bg-secondary/15 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="font-bold text-foreground">{pos.symbol}</span>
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
                      <TableCell className="font-bold">{pos.symbol}</TableCell>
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
                          ? `${pos.profit_loss >= 0 ? '+' : ''}${formatMoney(pos.profit_loss)}`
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
