import { AlertTriangle, Cloud, Laptop, Smartphone, Wifi, WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { BrokerAccount, ExecutionVia } from '@/types/api'

const CLIENT_LABEL: Record<string, string> = {
  mt5_ea: 'MT5 EA',
  mt4_ea: 'MT4 EA',
  desktop: 'Desktop',
  android: 'Android APK',
}

export function isMetaTraderBrokerType(brokerType: string): boolean {
  return brokerType === 'mt5' || brokerType === 'mt4'
}

export function isCryptoBrokerType(brokerType: string): boolean {
  return (
    brokerType === 'binance_futures' ||
    brokerType === 'bybit_futures' ||
    brokerType === 'okx_futures'
  )
}

export function brokerDisplayName(brokerType: string): string {
  switch (brokerType) {
    case 'mt5':
      return 'MetaTrader 5'
    case 'mt4':
      return 'MetaTrader 4'
    case 'ctrader':
      return 'cTrader'
    case 'matchtrader':
      return 'Match-Trader'
    case 'binance_futures':
      return 'Binance Futures'
    case 'bybit_futures':
      return 'Bybit Futures'
    case 'okx_futures':
      return 'OKX Futures'
    default:
      return brokerType
  }
}

export function effectiveExecutionVia(account: BrokerAccount): ExecutionVia {
  if (isMetaTraderBrokerType(account.broker_type)) return 'connector'
  if (isCryptoBrokerType(account.broker_type)) return 'cloud'
  return account.execution_via ?? account.connector_health?.execution_via ?? 'cloud'
}

export function isRunningCloudWithoutConnector(account: BrokerAccount): boolean {
  if (isMetaTraderBrokerType(account.broker_type) || isCryptoBrokerType(account.broker_type)) return false
  const status = account.connector_health?.status
  if (status === 'online' || status === 'standby') return false
  const via = effectiveExecutionVia(account)
  return via === 'cloud' || via === 'connector_fallback_cloud'
}

/** ConnectorHealthBadge menampilkan status konektor lokal secara ringkas. */
export function ConnectorHealthBadge({
  account,
  compact = false,
}: {
  account: BrokerAccount
  compact?: boolean
}) {
  if (isCryptoBrokerType(account.broker_type)) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 font-medium text-sky-700 dark:text-sky-300',
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
        )}
        title="Eksekusi berjalan langsung dari server cloud ILA Platform"
      >
        <Cloud className="h-3 w-3 shrink-0" />
        <span>Cloud</span>
      </span>
    )
  }

  const health = account.connector_health
  const status = health?.status ?? 'unconfigured'
  const via = effectiveExecutionVia(account)
  const clientType = health?.client_type || account.connector_type || ''
  const clientLabel =
    CLIENT_LABEL[clientType] ||
    (account.broker_type === 'mt4'
      ? 'MT4 EA'
      : account.broker_type === 'mt5'
        ? 'MT5 EA'
        : 'Konektor')

  if (status === 'online') {
    const latency = health && health.latency_ms > 0 ? ` · ${health.latency_ms}ms` : ''
    const Icon = clientType === 'android' ? Smartphone : clientType === 'desktop' ? Laptop : Wifi
    const titleParts = [
      health?.device_name ? `Perangkat: ${health.device_name}` : 'Konektor aktif',
      health && health.latency_ms > 0 ? `Ping broker: ${health.latency_ms}ms` : '',
    ].filter(Boolean)
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-300',
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
        )}
        title={titleParts.join(' · ')}
      >
        <Icon className="h-3 w-3 shrink-0" />
        <span className="truncate">
          {clientLabel} Aktif{latency}
        </span>
      </span>
    )
  }

  if (status === 'standby') {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 font-medium text-sky-700 dark:text-sky-300',
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
        )}
        title="Android APK siap bangun otomatis lewat notifikasi sinyal"
      >
        <Smartphone className="h-3 w-3 shrink-0" />
        <span>APK Standby</span>
      </span>
    )
  }

  if (via === 'connector' || isMetaTraderBrokerType(account.broker_type)) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 font-medium text-rose-700 dark:text-rose-300',
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
        )}
        title="Perangkat lokal sedang offline. Eksekusi dijeda sampai konektor kembali aktif."
      >
        <WifiOff className="h-3 w-3 shrink-0" />
        <span>{compact ? `${clientLabel} Offline` : `${clientLabel} Offline · Dijeda`}</span>
      </span>
    )
  }

  if (via === 'connector_fallback_cloud' && (health?.has_token || Boolean(clientType))) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 font-medium text-amber-800 dark:text-amber-300',
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
        )}
        title="Perangkat lokal sedang offline; server ILA Platform otomatis mengambil alih eksekusi dan proteksi posisi."
      >
        <Cloud className="h-3 w-3 shrink-0" />
        <span>Fallback Cloud</span>
      </span>
    )
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 font-medium text-sky-700 dark:text-sky-300',
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
      )}
      title="Eksekusi berjalan langsung dari server cloud ILA Platform"
    >
      <Cloud className="h-3 w-3 shrink-0" />
      <span>Cloud</span>
    </span>
  )
}

/** PropFirmCloudWarning memberi peringatan jelas ketika akun berjalan di server platform. */
export function PropFirmCloudWarning({
  compact = false,
  isPropFirm = false,
}: {
  compact?: boolean
  isPropFirm?: boolean
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-200',
        compact ? 'px-2.5 py-2 text-[11px]' : 'px-3 py-2.5 text-[11.5px]',
      )}
    >
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      <p className="leading-relaxed">
        {isPropFirm ? (
          <>
            Konektor lokal belum aktif. Untuk akun Prop Firm, aktifkan konektor di PC atau HP Anda
            dan matikan Cadangan Otomatis.
          </>
        ) : (
          <>
            Eksekusi berjalan via cloud. Untuk akun Prop Firm, aktifkan konektor di PC atau HP Anda.
          </>
        )}
      </p>
    </div>
  )
}
