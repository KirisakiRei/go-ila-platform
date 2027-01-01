import type { ConnectorBootstrapResult } from '@/types/api'

export interface DesktopWorkerStatus {
  id: string
  label: string
  broker_type: string
  enabled: boolean
  server_connected?: boolean
  broker_connected?: boolean
  connected?: boolean
  latency_ms?: number
  last_error?: string
}

export interface DesktopLogEntry {
  time: string
  level: string
  source: string
  message: string
}

export interface DesktopStatusPayload {
  running: boolean
  paused: boolean
  server_url: string
  device_id: string
  accounts: DesktopWorkerStatus[]
  logs: DesktopLogEntry[]
}

export interface DesktopAppSettings {
  auto_startup: boolean
  start_minimized: boolean
  has_desktop_shortcut: boolean
  has_start_menu: boolean
  server_url: string
  app_version: string
}

export interface DesktopUpdateState {
  current_version: string
  latest_version?: string
  notes?: string
  status: 'idle' | 'checking' | 'downloading' | 'ready' | 'up_to_date' | 'error'
  progress: number
  error?: string
}

export interface MT5TerminalInfo {
  id: string
  name: string
  platform?: 'mt5' | 'mt4' | string
  install_dir: string
  data_dir: string
  portable: boolean
  login: string
  server: string
  has_login: boolean
  experts_enabled: boolean
  ea_installed: boolean
  running: boolean
  default_symbol: string
}

export interface MT5DiscoverResult {
  ok: boolean
  terminals: MT5TerminalInfo[]
  error?: string
}

export interface MT5InstallPayload {
  platform?: 'mt5' | 'mt4'
  data_dir: string
  install_dir: string
  portable: boolean
  account_id: string
  account_label: string
  connector_token: string
  magic_number: number
  server_url?: string
  restart_mt5?: boolean
  auto_launch?: boolean
}

export interface MT5AutoLaunchEntry {
  account_id: string
  platform?: 'mt5' | 'mt4' | string
  install_dir: string
  data_dir: string
  portable?: boolean
  enabled: boolean
}

export interface MT5InstallResult {
  ok: boolean
  error?: string
  broker_name?: string
  login?: string
  server?: string
  has_login?: boolean
  symbol?: string
  restarted?: boolean
  preset_file?: string
  message?: string
}

export interface MT5BrowseResult {
  ok: boolean
  cancelled?: boolean
  terminal?: MT5TerminalInfo
  error?: string
}

export interface NativeNotificationPrefs {
  enabled: boolean
  signals: boolean
  positions: boolean
  connection: boolean
  sound: boolean
}

export interface RekaviaDesktopBridge {
  isDesktopApp(): boolean
  getStatus(): Promise<DesktopStatusPayload>
  setPaused(paused: boolean): Promise<boolean>
  upsertAccount(payload: Record<string, unknown>): Promise<{ ok: boolean; error?: string }>
  deleteAccount(id: string): Promise<{ ok: boolean; error?: string }>
  getSettings(): Promise<DesktopAppSettings>
  setAutoStartup(enabled: boolean): Promise<{ ok: boolean; auto_startup?: boolean; error?: string }>
  setStartMinimized(enabled: boolean): Promise<{ ok: boolean; start_minimized?: boolean; error?: string }>
  createShortcuts(): Promise<{ ok: boolean; error?: string }>
  openExternal(url: string): Promise<boolean>
  quitApp(): Promise<void>
  getUpdateState?: () => Promise<DesktopUpdateState>
  checkForUpdates?: () => Promise<DesktopUpdateState>
  restartToUpdate?: () => Promise<{ ok: boolean; error?: string }>
  discoverMT5?: () => Promise<MT5DiscoverResult>
  browseMT5Folder?: () => Promise<MT5BrowseResult>
  installMT5?: (payload: MT5InstallPayload) => Promise<MT5InstallResult>
  discoverMT4?: () => Promise<MT5DiscoverResult>
  browseMT4Folder?: () => Promise<MT5BrowseResult>
  installMT4?: (payload: MT5InstallPayload) => Promise<MT5InstallResult>
  getMT5AutoLaunch?: () => Promise<MT5AutoLaunchEntry[]>
  setMT5AutoLaunch?: (
    accountId: string,
    enabled: boolean,
  ) => Promise<{
    ok: boolean
    entry?: MT5AutoLaunchEntry
    needs_install?: boolean
    error?: string
  }>
  getNotificationPrefs?: () => Promise<NativeNotificationPrefs>
  setNotificationPrefs?: (
    prefs: NativeNotificationPrefs,
  ) => Promise<{ ok: boolean; prefs?: NativeNotificationPrefs; error?: string }>
  sendTestNotification?: () => Promise<{ ok: boolean; error?: string }>
}

declare global {
  interface Window {
    ILADesktop?: RekaviaDesktopBridge
    RekaviaDesktop?: RekaviaDesktopBridge
  }
}

export function getDesktopBridge(): RekaviaDesktopBridge | null {
  if (typeof window === 'undefined') return null
  return window.ILADesktop ?? window.RekaviaDesktop ?? null
}

export function bootstrapToLocalConfig(res: ConnectorBootstrapResult): Record<string, unknown> {
  return {
    id: res.account_id,
    label: res.label,
    broker_type: res.broker_type,
    connector_token: res.connector_token,
    enabled: true,
    matchtrader_token: res.matchtrader_token || undefined,
    matchtrader_base_url: res.matchtrader_base_url || undefined,
    ctrader_account_id: res.ctrader_account_id || undefined,
    ctrader_access_token: res.ctrader_access_token || undefined,
    ctrader_refresh_token: res.ctrader_refresh_token || undefined,
    ctrader_live: Boolean(res.ctrader_live),
    ctrader_client_id: res.ctrader_client_id || undefined,
    ctrader_client_secret: res.ctrader_client_secret || undefined,
  }
}
