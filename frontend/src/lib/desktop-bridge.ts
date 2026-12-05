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
}

declare global {
  interface Window {
    RekaviaDesktop?: RekaviaDesktopBridge
  }
}

export function getDesktopBridge(): RekaviaDesktopBridge | null {
  if (typeof window === 'undefined' || !window.RekaviaDesktop) return null
  return window.RekaviaDesktop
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
