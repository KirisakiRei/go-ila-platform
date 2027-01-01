import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  KeyRound,
  Laptop,
  Lock,
  Settings,
  Smartphone,
  Terminal,
  Unlink,
} from 'lucide-react'
import { Badge, Button, Input, Label, Modal, StatusDot } from '@/components/ui'
import { BrokerLogoTile } from '@/features/accounts/components/BrokerLogo'
import {
  brokerDisplayName,
  ConnectorHealthBadge,
  effectiveExecutionVia,
  isCryptoBrokerType,
  isMetaTraderBrokerType,
  isRunningCloudWithoutConnector,
  PropFirmCloudWarning,
} from '@/features/accounts/components/ConnectorHealthBadge'
import { Mt5OneClickModal } from '@/features/accounts/components/Mt5OneClickModal'
import { ManagedVpsPanel } from '@/features/accounts/components/ManagedVpsPanel'
import { useSafeBillingHidden } from '@/lib/billing-visibility'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { canUseLocalConnector } from '@/lib/tier'
import { accountApi } from '@/lib/api'
import { bootstrapToLocalConfig, getDesktopBridge } from '@/lib/desktop-bridge'
import { formatDateTime, formatMoney, formatNumber } from '@/lib/format'
import {
  queryKeys,
  useBootstrapConnector,
  useDeleteAccount,
  useDisconnectConnectorSession,
  useRotateConnectorToken,
  useUpdateAccount,
  useUpdateExecutionMode,
} from '@/lib/queries'
import type { BrokerAccount, ConnectorTokenResult } from '@/types/api'

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="truncate text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="truncate tabular text-[13px] font-medium">{value}</dd>
    </div>
  )
}

/** AccountCard menampilkan satu akun trading beserta aksi yang tersedia. */
export function AccountCard({ account }: { account: BrokerAccount }) {
  const { user } = useAuthContext()
  const hideBilling = useSafeBillingHidden()
  const connectorAllowed = canUseLocalConnector(user?.tier ?? 'free')
  const qc = useQueryClient()
  const update = useUpdateAccount()
  const updateExecMode = useUpdateExecutionMode()
  const rotateConnector = useRotateConnectorToken()
  const bootstrapConnector = useBootstrapConnector()
  const disconnectSession = useDisconnectConnectorSession()
  const remove = useDeleteAccount()
  const [expanded, setExpanded] = useState(false)
  const [konfirmasiHapus, setKonfirmasiHapus] = useState(false)
  const [gantiToken, setGantiToken] = useState(false)
  const [token, setToken] = useState('')
  const [modalKonektor, setModalKonektor] = useState(false)
  const [modalMt5Auto, setModalMt5Auto] = useState(false)
  const [connectorTokenRes, setConnectorTokenRes] = useState<ConnectorTokenResult | null>(null)
  const [copiedConnToken, setCopiedConnToken] = useState(false)
  const [localLinked, setLocalLinked] = useState(false)
  const [localBusy, setLocalBusy] = useState(false)
  const [localNotice, setLocalNotice] = useState<string | null>(null)
  const [mt5AutoLaunch, setMt5AutoLaunch] = useState(false)
  const [mt5AutoBusy, setMt5AutoBusy] = useState(false)

  const desktopBridge = getDesktopBridge()
  const androidBridge =
    typeof window !== 'undefined' ? (window.ILANative ?? window.RekaviaNative ?? null) : null
  const isNativeApp = Boolean(desktopBridge || androidBridge)
  const isCrypto = isCryptoBrokerType(account.broker_type)
  const isMetaTrader = isMetaTraderBrokerType(account.broker_type)
  const mtPlatform: 'mt5' | 'mt4' = account.broker_type === 'mt4' ? 'mt4' : 'mt5'
  const mtShortName = mtPlatform === 'mt4' ? 'MT4' : 'MT5'
  const mtFullName = mtPlatform === 'mt4' ? 'MetaTrader 4' : 'MetaTrader 5'
  const canOneClickLocal = !isCrypto && !isMetaTrader && isNativeApp
  const canOneClickMT5 = isMetaTrader && Boolean(desktopBridge)
  const supportsMT5AutoLaunch = canOneClickMT5 && typeof desktopBridge?.setMT5AutoLaunch === 'function'

  const refreshMT5AutoLaunch = async () => {
    if (!desktopBridge?.getMT5AutoLaunch) return
    try {
      const list = await desktopBridge.getMT5AutoLaunch()
      const entry = (list ?? []).find((item) => item.account_id === account.id)
      setMt5AutoLaunch(Boolean(entry?.enabled))
    } catch {
      // Abaikan jika bridge belum mendukung
    }
  }

  useEffect(() => {
    if (!supportsMT5AutoLaunch) return
    let cancelled = false
    void desktopBridge
      ?.getMT5AutoLaunch?.()
      .then((list) => {
        if (cancelled) return
        const entry = (list ?? []).find((item) => item.account_id === account.id)
        setMt5AutoLaunch(Boolean(entry?.enabled))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [supportsMT5AutoLaunch, desktopBridge, account.id])

  const handleToggleMT5AutoLaunch = async () => {
    if (!desktopBridge?.setMT5AutoLaunch || mt5AutoBusy) return
    const next = !mt5AutoLaunch
    setMt5AutoBusy(true)
    setLocalNotice(null)
    try {
      const res = await desktopBridge.setMT5AutoLaunch(account.id, next)
      if (!res.ok) {
        if (res.needs_install) {
          setLocalNotice(
            res.error || `Pasang ke ${mtShortName} sekali terlebih dahulu agar folder ${mtShortName} tersimpan.`,
          )
          setModalMt5Auto(true)
        } else {
          setLocalNotice(res.error || `Gagal menyimpan pengaturan buka ${mtShortName} otomatis.`)
        }
        return
      }
      setMt5AutoLaunch(Boolean(res.entry?.enabled ?? next))
    } catch (err) {
      setLocalNotice(
        err instanceof Error ? err.message : `Gagal menyimpan pengaturan buka ${mtShortName} otomatis.`,
      )
    } finally {
      setMt5AutoBusy(false)
    }
  }
  const health = account.connector_health
  const remoteClientType = health?.client_type || account.connector_type || ''
  const remoteDeviceLabel =
    remoteClientType === 'android'
      ? 'Android'
      : remoteClientType === 'desktop'
        ? 'Desktop'
        : remoteClientType === 'mt5_ea'
          ? 'MT5 EA'
          : remoteClientType === 'mt4_ea'
            ? 'MT4 EA'
            : 'perangkat lain'
  // Cegah bentrok antar-perangkat: jika sesi sedang online di perangkat lain,
  // nonaktifkan aktivasi di perangkat ini sampai dilepas dari perangkat aktif atau web.
  const activeElsewhere =
    canOneClickLocal && !localLinked && health?.status === 'online'
  const canRemoteDisconnectFromWeb =
    !isNativeApp && !isCrypto && !isMetaTrader && health?.status === 'online'

  useEffect(() => {
    if (!canOneClickLocal) return
    let cancelled = false
    const checkLocal = async () => {
      try {
        if (desktopBridge) {
          const st = await desktopBridge.getStatus()
          if (!cancelled) {
            setLocalLinked((st.accounts ?? []).some((a) => a.id === account.id))
          }
        } else if (androidBridge) {
          const parsed = JSON.parse(androidBridge.getStatusJson()) as {
            accounts?: Array<{ id: string }>
          }
          if (!cancelled) {
            setLocalLinked((parsed.accounts ?? []).some((a) => a.id === account.id))
          }
        }
      } catch {
        // abaikan jika status lokal belum siap
      }
    }
    void checkLocal()
    const timer = window.setInterval(() => void checkLocal(), 4000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [account.id, androidBridge, canOneClickLocal, desktopBridge])

  const handleConnectLocal = async () => {
    setLocalNotice(null)
    setLocalBusy(true)
    try {
      const boot = await bootstrapConnector.mutateAsync(account.id)
      const cfg = bootstrapToLocalConfig(boot)
      if (desktopBridge) {
        const res = await desktopBridge.upsertAccount(cfg)
        if (!res.ok) {
          setLocalNotice(res.error || 'Gagal menyimpan konfigurasi ke aplikasi Desktop.')
          return
        }
      } else if (androidBridge) {
        const res = JSON.parse(androidBridge.upsertAccountJson(JSON.stringify(cfg))) as {
          ok?: boolean
          error?: string
        }
        if (!res.ok) {
          setLocalNotice(res.error || 'Gagal menyimpan konfigurasi ke aplikasi Android.')
          return
        }
      }
      setLocalLinked(true)
      setLocalNotice('Tersambung ke perangkat ini. Status server diperbarui otomatis.')
      window.setTimeout(() => void qc.invalidateQueries({ queryKey: queryKeys.accounts }), 1500)
      window.setTimeout(() => void qc.invalidateQueries({ queryKey: queryKeys.accounts }), 4500)
    } catch (err) {
      setLocalNotice(err instanceof Error ? err.message : 'Gagal menyambungkan akun ke perangkat ini.')
    } finally {
      setLocalBusy(false)
    }
  }

  const handleDisconnectLocal = async () => {
    setLocalNotice(null)
    setLocalBusy(true)
    try {
      if (desktopBridge) {
        await desktopBridge.deleteAccount(account.id)
      } else if (androidBridge) {
        androidBridge.deleteAccount(account.id)
      }
      setLocalLinked(false)
      try {
        await disconnectSession.mutateAsync(account.id)
      } catch {
        void qc.invalidateQueries({ queryKey: queryKeys.accounts })
      }
      setLocalNotice('Akun dilepas dari perangkat ini dan sesi server sudah diputus.')
    } catch (err) {
      setLocalNotice(err instanceof Error ? err.message : 'Gagal melepas akun dari perangkat ini.')
    } finally {
      setLocalBusy(false)
    }
  }

  const handleRemoteDisconnect = async () => {
    setLocalNotice(null)
    setLocalBusy(true)
    try {
      await disconnectSession.mutateAsync(account.id)
      setLocalNotice(`Sesi konektor di ${remoteDeviceLabel} telah diputus.`)
    } catch (err) {
      setLocalNotice(err instanceof Error ? err.message : 'Gagal memutus sesi konektor.')
    } finally {
      setLocalBusy(false)
    }
  }

  const execVia = effectiveExecutionVia(account)
  const showCloudWarning = account.is_active && isRunningCloudWithoutConnector(account)

  const simpanToken = () => {
    if (!token.trim()) return
    update.mutate(
      { id: account.id, payload: { token: token.trim() } },
      {
        onSuccess: () => {
          // Token hanya dikirim sekali; jangan disimpan di state lebih lama.
          setToken('')
          setGantiToken(false)
        },
      },
    )
  }

  const status = account.connected ? 'online' : account.last_error ? 'offline' : 'idle'
  const statusText = account.connected
    ? 'Sesi aktif'
    : account.last_error
      ? 'Bermasalah'
      : 'Belum tersambung'
  const accountMeta = isCrypto
    ? `${account.default_leverage ?? 5}x ${account.margin_mode === 'cross' ? 'Cross' : 'Isolated'}`
    : account.external_account_id
      ? account.external_account_id
      : isMetaTrader
        ? 'Menunggu EA'
        : null

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex flex-col gap-2.5 border-b border-border px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <BrokerLogoTile brokerType={account.broker_type} size="md" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <StatusDot state={status} label={statusText} />
              <h3 className="truncate text-[13.5px] font-semibold sm:text-[14px]">{account.label}</h3>
            </div>
            <p className="truncate text-[11.5px] text-muted-foreground sm:text-[12px]">
              {brokerDisplayName(account.broker_type)}
              {accountMeta ? ` · ${accountMeta}` : ''} · {statusText}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
          <ConnectorHealthBadge account={account} />
          <Badge variant="outline">{account.mode === 'auto' ? 'Auto' : 'Manual'}</Badge>
          {account.slot_exceeded && (
            <Badge
              variant="outline"
              className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
            >
              Slot Terlampaui
            </Badge>
          )}
          {account.is_prop_firm && <Badge variant="muted">Prop Firm</Badge>}
          {!account.is_active && <Badge variant="muted">Nonaktif</Badge>}
        </div>
      </header>

      <div className="flex flex-col gap-2.5 px-3.5 py-3 sm:gap-3 sm:px-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:max-w-xl sm:grid-cols-4 sm:gap-x-6 sm:gap-y-3">
          <Field label="Balance" value={formatMoney(account.balance, account.currency)} />
          <Field label="Equity" value={formatMoney(account.equity, account.currency)} />
          <Field label="Free Margin" value={formatMoney(account.free_margin, account.currency)} />
          <Field
            label="Risk / Trade"
            value={
              account.risk_mode === 'lot'
                ? `${formatNumber(account.lot_size ?? 0.01, 2)} lot`
                : `${formatNumber(account.risk_percent, 2)}%`
            }
          />
        </dl>

        {account.last_error && (
          <p className="break-words border-l-2 border-foreground pl-2.5 text-[12px]">
            {account.last_error}
          </p>
        )}

        {localNotice && (
          <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11.5px] text-emerald-800 dark:text-emerald-200">
            {localNotice}
          </p>
        )}
        {activeElsewhere && (
          <p className="rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
            Akun ini sedang aktif di <span className="font-semibold text-foreground">{remoteDeviceLabel}</span>
            {health?.device_name ? ` (${health.device_name})` : ''}. Lepas dulu dari perangkat tersebut atau lewat website sebelum memindahkan ke sini.
          </p>
        )}

        {/* Baris Aksi Utama (selalu terlihat saat collapse maupun expand) */}
        <div className="flex flex-col gap-1.5 border-t border-border pt-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:pt-3">
          <Link
            to={`/akun/${account.id}`}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-foreground px-3 text-xs font-semibold text-background transition-colors duration-150 hover:bg-foreground/90 active:scale-[0.98] sm:h-8 sm:w-auto"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>Detail &amp; Pengaturan</span>
            <ArrowRight className="h-3 w-3" />
          </Link>

          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary/40 px-3 text-xs font-medium text-foreground transition-colors hover:bg-secondary active:scale-[0.98] sm:h-8 sm:w-auto"
          >
            <span>{expanded ? 'Tutup Opsi' : 'Opsi & Konektor'}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 ${
                expanded ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        </div>

        {/* Bagian Expand: Prop Firm, Cadangan Otomatis, & Tombol Aksi Lanjutan */}
        {expanded && (
          <div className="flex flex-col gap-2.5 border-t border-border/70 pt-2.5 sm:gap-3 sm:pt-3">
            {showCloudWarning && <PropFirmCloudWarning isPropFirm={Boolean(account.is_prop_firm)} />}

            {account.broker_type === 'mt5' && <ManagedVpsPanel account={account} />}

            {supportsMT5AutoLaunch && (
              <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5 text-[11.5px]">
                <button
                  type="button"
                  role="switch"
                  aria-checked={mt5AutoLaunch}
                  disabled={mt5AutoBusy}
                  onClick={() => void handleToggleMT5AutoLaunch()}
                  className="flex w-full items-center justify-between gap-2.5 text-left transition-opacity disabled:opacity-60"
                >
                  <span className="font-medium text-foreground">
                    Buka {mtShortName} otomatis saat aplikasi menyala
                  </span>
                  <span
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 ${
                      mt5AutoLaunch ? 'bg-foreground' : 'bg-muted-foreground/30'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-background shadow-sm transition-transform duration-150 ${
                        mt5AutoLaunch ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      }`}
                    />
                  </span>
                </button>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {mt5AutoLaunch
                    ? `Terminal ${mtShortName} akun ini otomatis dijalankan di taskbar setiap kali ILA Desktop menyala.`
                    : `Aktifkan agar ${mtShortName} langsung terbuka di belakang layar saat PC hidup tanpa perlu dibuka manual.`}
                </p>
              </div>
            )}

            {!isCrypto && !isMetaTrader && (() => {
              const usesConnector =
                execVia !== 'cloud' || localLinked || Boolean(account.connector_health?.has_token)
              const fallbackEnabled = execVia === 'connector_fallback_cloud'
              return (
                <div className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5 text-[11.5px]">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex cursor-pointer items-center gap-2 text-foreground">
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 rounded border-border accent-foreground sm:h-3.5 sm:w-3.5"
                        checked={Boolean(account.is_prop_firm)}
                        disabled={updateExecMode.isPending}
                        onChange={(e) =>
                          updateExecMode.mutate({
                            id: account.id,
                            payload: { is_prop_firm: e.target.checked },
                          })
                        }
                      />
                      <span>Tandai sebagai akun Prop Firm</span>
                    </label>

                    {usesConnector && connectorAllowed ? (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={fallbackEnabled}
                        disabled={updateExecMode.isPending}
                        onClick={() =>
                          updateExecMode.mutate({
                            id: account.id,
                            payload: {
                              execution_via: fallbackEnabled ? 'connector' : 'connector_fallback_cloud',
                            },
                          })
                        }
                        className="flex w-full items-center justify-between gap-2.5 text-left transition-opacity disabled:opacity-60 sm:w-auto sm:justify-end"
                      >
                        <span className="font-medium text-foreground">Cadangan Server Otomatis</span>
                        <span
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 ${
                            fallbackEnabled ? 'bg-foreground' : 'bg-muted-foreground/30'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-background shadow-sm transition-transform duration-150 ${
                              fallbackEnabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                            }`}
                          />
                        </span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        Eksekusi saat ini berjalan via cloud
                      </span>
                    )}
                  </div>

                  {usesConnector && (
                    <div className="space-y-1 border-t border-border/50 pt-2 text-[11px] leading-relaxed text-muted-foreground">
                      <p>
                        {fallbackEnabled
                          ? 'Saat PC/HP mati atau tidak terhubung, cadangan otomatis mengambil alih eksekusi dan proteksi posisi.'
                          : 'Eksekusi hanya berjalan dari perangkat lokal. Jika offline, sinyal dilewati untuk menjaga konsistensi koneksi.'}
                      </p>
                      {account.is_prop_firm && fallbackEnabled && (
                        <p className="font-medium text-amber-700 dark:text-amber-300">
                          Akun Prop Firm: cadangan otomatis dapat mengganti jalur koneksi saat
                          perangkat lokal offline.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )
            })()}

            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-2">
                {canOneClickLocal &&
                  (localLinked ? (
                    <>
                      <span className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 sm:h-8 sm:w-auto">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {desktopBridge ? 'Aktif di PC Ini' : 'Aktif di HP Ini'}
                        </span>
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        isLoading={localBusy}
                        className="h-9 w-full whitespace-nowrap border-destructive/30 text-xs text-destructive hover:bg-destructive/10 sm:h-8 sm:w-auto"
                        onClick={() => void handleDisconnectLocal()}
                      >
                        <Unlink className="mr-1 h-3.5 w-3.5 shrink-0" />
                        <span>Lepas</span>
                      </Button>
                    </>
                  ) : activeElsewhere ? (
                    <span
                      className="inline-flex h-9 w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-2.5 text-xs font-medium text-muted-foreground sm:h-8 sm:w-auto"
                      title={`Sedang aktif di ${remoteDeviceLabel}. Lepas dari ${remoteDeviceLabel} atau website terlebih dahulu.`}
                    >
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Aktif di {remoteDeviceLabel}</span>
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="default"
                      isLoading={localBusy}
                      className="h-9 w-full whitespace-nowrap text-xs transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] sm:h-8 sm:w-auto"
                      onClick={() => void handleConnectLocal()}
                    >
                      {desktopBridge ? (
                        <Laptop className="mr-1 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Smartphone className="mr-1 h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="truncate">
                        {desktopBridge ? 'Aktifkan di PC Ini' : 'Aktifkan di HP Ini'}
                      </span>
                    </Button>
                  ))}
                {canRemoteDisconnectFromWeb && (
                  <Button
                    size="sm"
                    variant="outline"
                    isLoading={localBusy}
                    className="h-9 w-full whitespace-nowrap border-destructive/30 text-xs text-destructive hover:bg-destructive/10 sm:h-8 sm:w-auto"
                    onClick={() => void handleRemoteDisconnect()}
                  >
                    <Unlink className="mr-1 h-3.5 w-3.5 shrink-0" />
                    <span>Putuskan {remoteDeviceLabel}</span>
                  </Button>
                )}
                {account.broker_type === 'matchtrader' && (
                  <Button size="sm" variant="outline" className="h-9 w-full whitespace-nowrap text-xs sm:h-8 sm:w-auto" onClick={() => setGantiToken(true)}>
                    Token Broker
                  </Button>
                )}
                {canOneClickMT5 &&
                  (health?.status === 'online' ? (
                    <>
                      <span className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 sm:h-8 sm:w-auto">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Aktif di {mtShortName}</span>
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 w-full whitespace-nowrap text-xs sm:h-8 sm:w-auto"
                        onClick={() => setModalMt5Auto(true)}
                      >
                        <Terminal className="mr-1 h-3.5 w-3.5 shrink-0" />
                        <span>Pasang Ulang</span>
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="default"
                      className="h-9 w-full whitespace-nowrap text-xs transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] sm:h-8 sm:w-auto"
                      onClick={() => setModalMt5Auto(true)}
                    >
                      <Terminal className="mr-1 h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Pasang ke {mtShortName}</span>
                    </Button>
                  ))}
                {!isCrypto && !canOneClickLocal && !canOneClickMT5 && !(androidBridge && isMetaTrader) && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 w-full whitespace-nowrap text-xs sm:h-8 sm:w-auto"
                    onClick={() => {
                      setConnectorTokenRes(null)
                      setModalKonektor(true)
                    }}
                  >
                    <KeyRound className="mr-1 h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {isMetaTrader ? `Token ${mtShortName} EA` : 'Token Konektor'}
                    </span>
                  </Button>
                )}
                {androidBridge && isMetaTrader && (
                  <span className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-border/70 bg-secondary/30 px-2.5 text-[11px] font-medium text-muted-foreground sm:h-8 sm:w-auto">
                    {mtShortName} EA dikelola di PC/Web
                  </span>
                )}

                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 w-full whitespace-nowrap text-xs sm:h-8 sm:w-auto"
                  isLoading={update.isPending}
                  onClick={() =>
                    update.mutate({ id: account.id, payload: { is_active: !account.is_active } })
                  }
                >
                  {account.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                </Button>

                <Button
                  size="sm"
                  variant="ghost"
                  className="h-9 w-full whitespace-nowrap border border-destructive/25 text-xs text-destructive hover:bg-destructive/10 odd:col-span-2 sm:hidden"
                  onClick={() => setKonfirmasiHapus(true)}
                >
                  Hapus Akun
                </Button>
              </div>

              <Button
                size="sm"
                variant="ghost"
                className="hidden text-destructive hover:bg-destructive/10 sm:inline-flex"
                onClick={() => setKonfirmasiHapus(true)}
              >
                Hapus Akun
              </Button>
            </div>
          </div>
        )}

        {/* Modal Token & Pengaturan Konektor Lokal */}
        <Modal
          open={modalKonektor}
          onClose={() => {
            setModalKonektor(false)
            setConnectorTokenRes(null)
          }}
          title={
            isMetaTrader
              ? `Token ${mtShortName} EA: ${account.label}`
              : `Token Konektor: ${account.label}`
          }
          description={
            isMetaTrader
              ? `Buat token untuk menghubungkan akun ini ke EA ILAConnector di ${mtFullName}.`
              : `Buat token untuk menghubungkan akun ${brokerDisplayName(account.broker_type)} ini ke Windows Desktop atau Android APK agar order memakai IP perangkat Anda. Lewati jika Anda menggunakan Server Cloud.`
          }
          footer={
            !connectorAllowed ? (
              <div className="flex w-full items-center justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setModalKonektor(false)}>
                  Tutup
                </Button>
                {!hideBilling && (
                  <Button size="sm" asChild>
                    <Link to="/langganan" onClick={() => setModalKonektor(false)}>
                      Upgrade ke Plus
                    </Link>
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex w-full items-center justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setModalKonektor(false)
                    setConnectorTokenRes(null)
                  }}
                >
                  Tutup
                </Button>
                <Button
                  size="sm"
                  isLoading={rotateConnector.isPending}
                  onClick={() =>
                    rotateConnector.mutate(account.id, {
                      onSuccess: (res) => setConnectorTokenRes(res),
                    })
                  }
                >
                  {account.connector_health?.has_token ? 'Buat Ulang Token' : 'Buat Token Konektor'}
                </Button>
              </div>
            )
          }
        >
          <div className="space-y-3 py-2 text-xs">
            {!connectorAllowed ? (
              <p className="leading-relaxed text-muted-foreground">
                Local Connector (Windows Desktop, Android APK, dan MT5 Expert Advisor) tersedia mulai paket{' '}
                <strong className="font-semibold text-foreground">Basic</strong>. Upgrade paket Anda untuk menjalankan order langsung dari perangkat lokal.
              </p>
            ) : connectorTokenRes ? (
              <div className="space-y-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3">
                <p className="font-semibold text-foreground">
                  Token baru siap dipakai. Salin sekarang karena hanya muncul sekali.
                </p>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-[11px]">
                  <span className="truncate">{connectorTokenRes.connector_token}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(connectorTokenRes.connector_token)
                      setCopiedConnToken(true)
                      setTimeout(() => setCopiedConnToken(false), 1800)
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-2 py-1 text-[11px] font-medium hover:bg-secondary"
                  >
                    {copiedConnToken ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedConnToken ? 'Tersalin' : 'Salin'}</span>
                  </button>
                </div>
                {isMetaTrader && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <a
                      href={accountApi.mt5SetDownloadUrl(account.id, connectorTokenRes.connector_token)}
                      className="inline-flex items-center gap-1 rounded-lg bg-foreground px-2.5 py-1.5 text-[11px] font-semibold text-background"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download Preset .set Akun Ini</span>
                    </a>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground leading-relaxed">
                Membuat token baru akan langsung memutus perangkat lama agar tidak terjadi order
                ganda. Tempel token ke{' '}
                {isMetaTrader
                  ? `EA ILAConnector di ${mtShortName}.`
                  : 'aplikasi Windows Desktop atau Android APK ILA Platform.'}
              </p>
            )}
          </div>
        </Modal>

        {canOneClickMT5 && (
          <Mt5OneClickModal
            open={modalMt5Auto}
            onClose={() => setModalMt5Auto(false)}
            accountId={account.id}
            accountLabel={account.label}
            platform={mtPlatform}
            onInstalled={() => void refreshMT5AutoLaunch()}
          />
        )}

        {/* Modal Ganti Token */}
        <Modal
          open={gantiToken}
          onClose={() => {
            setToken('')
            setGantiToken(false)
          }}
          title="Ganti Token Akses Match-Trader"
          description={`Perbarui access token untuk akun ${account.label}. Token lama langsung digantikan seketika.`}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setToken('')
                  setGantiToken(false)
                }}
              >
                Batal
              </Button>
              <Button size="sm" isLoading={update.isPending} onClick={simpanToken} disabled={!token.trim()}>
                Simpan Token Baru
              </Button>
            </div>
          }
        >
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label htmlFor={`token-${account.id}`}>Access Token Baru</Label>
              <Input
                id={`token-${account.id}`}
                type="password"
                autoComplete="off"
                placeholder="Tempel token Match-Trader di sini"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <p className="text-[12px] text-muted-foreground leading-relaxed">
              Token ini dienkripsi di server dan hanya digunakan untuk eksekusi sinyal atas nama Anda.
              Jangan bagikan token ini kepada siapa pun.
            </p>
          </div>
        </Modal>

        {/* Modal Konfirmasi Hapus Akun */}
        <Modal
          open={konfirmasiHapus}
          onClose={() => setKonfirmasiHapus(false)}
          title="Hapus Akun Trading?"
          description={`Anda akan menghapus akun ${account.label} (${account.external_account_id || account.broker_type}) secara permanen.`}
          footer={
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
                    onSuccess: () => setKonfirmasiHapus(false),
                  })
                }}
              >
                Hapus Permanen
              </Button>
            </div>
          }
        >
          <div className="space-y-2 py-2 text-[13px] text-muted-foreground leading-relaxed">
            <p>
              Seluruh kredensial token broker yang tersimpan di sistem akan langsung dihapus. Sinyal trading
              tidak lagi dapat diteruskan ke akun ini.
            </p>
          </div>
        </Modal>

        <div className="flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted-foreground">
          <span>Sinkron terakhir {formatDateTime(account.last_synced_at)}</span>
        </div>
      </div>
    </article>
  )
}
