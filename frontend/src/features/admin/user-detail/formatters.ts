import type { AdminAccountItem, AdminPartialCloseRule, AdminSLMoveRule } from '@/types/admin'

export const USER_STATUS_LABEL: Record<string, string> = {
  active: 'Aktif',
  suspended: 'Ditangguhkan',
  banned: 'Diblokir',
  deleted: 'Dihapus',
}

export const BROKER_TYPE_LABEL: Record<string, string> = {
  mt5: 'MT5',
  mt4: 'MT4',
  oanda: 'OANDA',
  tradelocker: 'TradeLocker',
  binance_futures: 'Binance Futures',
  bybit_futures: 'Bybit Futures',
  okx_futures: 'OKX Futures',
}

export const EXECUTION_VIA_LABEL: Record<string, string> = {
  cloud: 'Cloud API',
  connector: 'Konektor Lokal',
  connector_fallback_cloud: 'Konektor + Fallback Cloud',
}

export const CONNECTOR_TYPE_LABEL: Record<string, string> = {
  mt5_ea: 'MT5 EA',
  mt4_ea: 'MT4 EA',
  desktop: 'Desktop Windows',
  android: 'Android',
}

export const SUBSCRIPTION_STATUS_LABEL: Record<string, string> = {
  active: 'Aktif',
  grace: 'Masa tenggang',
  past_due: 'Lewat jatuh tempo',
  canceled: 'Dibatalkan',
}

export const CREDIT_KIND_LABEL: Record<string, string> = {
  code: 'Kode kredit',
  manual: 'Penyesuaian admin',
  used: 'Dipakai bayar',
  refund: 'Pengembalian',
}

export const INVOICE_STATUS_LABEL: Record<string, string> = {
  paid: 'Lunas',
  pending: 'Menunggu',
  expired: 'Kedaluwarsa',
  canceled: 'Dibatalkan',
  refunded: 'Dikembalikan',
}

export function brokerTypeLabel(raw: string): string {
  return BROKER_TYPE_LABEL[raw] ?? (raw || '-')
}

export function formatRiskSummary(account: AdminAccountItem): string {
  if (account.risk_mode === 'lot') {
    const lot = account.lot_size ?? 0
    return `${lot.toFixed(2)} lot tetap`
  }
  return `${account.risk_percent}% / trade`
}

export function formatDailyLimitSummary(account: AdminAccountItem): string {
  const maxTrades = account.max_daily_trades ?? 2
  const tradePart = maxTrades < 0 ? 'Tanpa batas trade' : `Maks ${maxTrades} trade/hari`
  const maxWin = account.max_win_stop ?? 1
  const winPart = maxWin > 0 ? `Stop ${maxWin} win` : 'Win stop off'
  return `${tradePart}, ${winPart}`
}

export function formatSLRule(rule: AdminSLMoveRule): string {
  const target = rule.move_sl_to_r === 0 ? 'BE' : `+${rule.move_sl_to_r}R`
  return `+${rule.trigger_r}R -> SL ${target}`
}

export function formatPartialRule(rule: AdminPartialCloseRule): string {
  return `+${rule.trigger_r}R -> Tutup ${rule.percent}%`
}

export function formatTradeMgmtSummary(account: AdminAccountItem): string {
  const parts: string[] = []
  if (account.target_rr && account.target_rr > 0) {
    parts.push(`RR ${account.target_rr}R`)
  } else {
    parts.push('RR ikut sinyal')
  }
  const slCount = account.sl_rules?.length ?? 0
  if (slCount > 0) parts.push(`${slCount} aturan SL`)
  const partialCount = account.partial_rules?.length ?? 0
  if (partialCount > 0) parts.push(`${partialCount} partial`)
  return parts.join(', ')
}

export function formatMoney(amount: number, currency = 'USD'): string {
  const code = (currency || 'USD').toUpperCase()
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
  if (code === 'USD' || code === 'USDT') return `$${formatted}`
  return `${formatted} ${code}`
}

export function isCryptoBroker(brokerType: string): boolean {
  return (
    brokerType === 'binance_futures' ||
    brokerType === 'bybit_futures' ||
    brokerType === 'okx_futures'
  )
}
