import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  BatteryCharging,
  Download,
  Pause,
  Play,
  Power,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Unlink,
} from 'lucide-react'
import { Alert, Button } from '@/components/ui'
import { accountApi } from '@/lib/api'
import { queryKeys } from '@/lib/queries'

interface NativeWorkerStatus {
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

interface NativeStatusPayload {
  running: boolean
  paused: boolean
  server_url?: string
  accounts?: NativeWorkerStatus[]
}

interface NativeUpdateState {
  current_version: string
  current_version_code?: number
  latest_version?: string
  latest_version_code?: number
  notes?: string
  status: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'up_to_date' | 'error'
  progress: number
  error?: string
}

interface RekaviaNativeBridge {
  isAndroidApp(): boolean
  getStatusJson(): string
  startService(): string
  stopService(): string
  setPaused(paused: boolean): string
  upsertAccountJson(rawJson: string): string
  deleteAccount(id: string): string
  isBatteryOptimizationIgnored(): boolean
  requestIgnoreBatteryOptimization(): boolean
  isAutoStartOnBoot(): boolean
  setAutoStartOnBoot(enabled: boolean): boolean
  openExternalUrl?: (url: string) => boolean
  getUpdateStateJson?: () => string
  checkForUpdates?: () => string
  downloadAndInstallUpdate?: () => string
  getNotificationPrefsJson?: () => string
  setNotificationPrefsJson?: (rawJson: string) => string
  sendTestNotification?: () => string
  openNotificationSettings?: () => boolean
}

declare global {
  interface Window {
    ILANative?: RekaviaNativeBridge
    RekaviaNative?: RekaviaNativeBridge
  }
}

function getBridge(): RekaviaNativeBridge | null {
  if (typeof window === 'undefined') return null
  return window.ILANative ?? window.RekaviaNative ?? null
}

/**
 * Panel kontrol Android Connector yang hanya tampil saat dashboard dibuka
 * dari dalam aplikasi Android APK (window.RekaviaNative). Tidak muncul di browser biasa.
 */
export function AndroidConnectorBanner() {
  const qc = useQueryClient()
  const bridge = getBridge()
  const [status, setStatus] = useState<NativeStatusPayload | null>(null)
  const [updateState, setUpdateState] = useState<NativeUpdateState | null>(null)
  const [batteryOk, setBatteryOk] = useState(true)
  const [autoBoot, setAutoBoot] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const refresh = useCallback(() => {
    const b = getBridge()
    if (!b) return
    try {
      const parsed = JSON.parse(b.getStatusJson()) as NativeStatusPayload
      setStatus(parsed)
    } catch {
      setStatus({ running: false, paused: false, accounts: [] })
    }
    try {
      setBatteryOk(Boolean(b.isBatteryOptimizationIgnored()))
      setAutoBoot(Boolean(b.isAutoStartOnBoot()))
    } catch {
      // abaikan bila versi APK lama
    }
    try {
      if (typeof b.getUpdateStateJson === 'function') {
        const up = JSON.parse(b.getUpdateStateJson()) as NativeUpdateState
        setUpdateState(up)
      }
    } catch {
      // abaikan bila versi APK belum mendukung auto-updater
    }
  }, [])

  useEffect(() => {
    if (!bridge) return
    refresh()
    const intervalMs = updateState?.status === 'downloading' ? 1000 : 3000
    const timer = window.setInterval(refresh, intervalMs)
    return () => window.clearInterval(timer)
  }, [bridge, refresh, updateState?.status])

  if (!bridge) return null

  const handleToggleService = () => {
    setNotice(null)
    if (status?.running) {
      bridge.stopService()
    } else {
      bridge.startService()
    }
    window.setTimeout(refresh, 600)
  }

  const handleTogglePause = () => {
    bridge.setPaused(!status?.paused)
    refresh()
  }

  const handleBatteryPermission = () => {
    bridge.requestIgnoreBatteryOptimization()
    window.setTimeout(refresh, 1500)
  }

  const handleToggleAutoBoot = () => {
    const next = !autoBoot
    bridge.setAutoStartOnBoot(next)
    setAutoBoot(next)
  }

  const handleCheckUpdate = () => {
    if (typeof bridge.checkForUpdates !== 'function') return
    setNotice(null)
    bridge.checkForUpdates()
    window.setTimeout(() => {
      refresh()
      try {
        if (typeof bridge.getUpdateStateJson === 'function') {
          const st = JSON.parse(bridge.getUpdateStateJson()) as NativeUpdateState
          if (st.status === 'up_to_date') {
            setNotice(`Aplikasi Android sudah versi terbaru (v${st.current_version}).`)
          } else if (st.status === 'error' && st.error) {
            setNotice(st.error)
          }
        }
      } catch {
        // abaikan
      }
    }, 1500)
  }

  const handleDownloadUpdate = () => {
    if (typeof bridge.downloadAndInstallUpdate !== 'function') return
    setNotice(null)
    bridge.downloadAndInstallUpdate()
    window.setTimeout(refresh, 300)
  }

  const handleDelete = async (id: string) => {
    bridge.deleteAccount(id)
    try {
      await accountApi.disconnectConnectorSession(id)
    } catch {
      // sesi server akan kedaluwarsa otomatis jika jaringan sedang putus
    }
    void qc.invalidateQueries({ queryKey: queryKeys.accounts })
    window.setTimeout(refresh, 400)
  }

  const accounts = status?.accounts ?? []

  return (
    <div className="mb-4 rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
            <Smartphone className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">ILA Platform Connector</p>
            <p className="text-xs text-muted-foreground">
              {status?.running
                ? status.paused
                  ? 'Dijeda sementara. Sinyal tidak dieksekusi.'
                  : 'Aktif - auto eksekusi dari connector.'
                : 'Belum aktif. Klik Aktifkan di HP Ini pada akun broker di bawah.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status?.running && (
            <Button type="button" size="sm" variant="outline" className="h-9 text-xs" onClick={handleTogglePause}>
              {status.paused ? <Play className="mr-1 h-3.5 w-3.5" /> : <Pause className="mr-1 h-3.5 w-3.5" />}
              {status.paused ? 'Lanjutkan' : 'Jeda'}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={status?.running ? 'outline' : 'default'}
            className="h-9 text-xs"
            onClick={handleToggleService}
          >
            <Power className="mr-1 h-3.5 w-3.5" />
            {status?.running ? 'Matikan' : 'Nyalakan'}
          </Button>
        </div>
      </div>

      {updateState &&
        (updateState.status === 'available' ||
          updateState.status === 'downloading' ||
          updateState.status === 'ready') && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5 text-xs">
            <div className="min-w-0">
              <p className="font-semibold text-emerald-800 dark:text-emerald-200">
                {updateState.status === 'downloading'
                  ? `Mengunduh pembaruan v${updateState.latest_version} (${updateState.progress}%)...`
                  : updateState.status === 'ready'
                    ? `Pembaruan v${updateState.latest_version} siap dipasang`
                    : `Pembaruan v${updateState.latest_version} tersedia`}
              </p>
              {updateState.error ? (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">{updateState.error}</p>
              ) : updateState.notes ? (
                <p className="truncate text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                  {updateState.notes}
                </p>
              ) : null}
            </div>
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={updateState.status === 'downloading'}
              className="h-9 shrink-0 text-xs"
              onClick={handleDownloadUpdate}
            >
              {updateState.status === 'ready' ? (
                <>
                  <RefreshCw className="mr-1 h-3.5 w-3.5" />
                  <span>Pasang Update</span>
                </>
              ) : (
                <>
                  <Download className="mr-1 h-3.5 w-3.5" />
                  <span>{updateState.status === 'downloading' ? `${updateState.progress}%` : 'Update Sekarang'}</span>
                </>
              )}
            </Button>
          </div>
        )}

      {!batteryOk && (
        <Alert variant="warning" className="mt-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                Penghemat baterai Android masih membatasi aplikasi ini. Izinkan latar belakang agar koneksi tidak putus saat layar mati.
              </span>
            </div>
            <Button type="button" size="sm" variant="outline" className="h-9 text-xs" onClick={handleBatteryPermission}>
              <BatteryCharging className="mr-1 h-3.5 w-3.5" />
              Izinkan Background
            </Button>
          </div>
        </Alert>
      )}

      {notice && (
        <Alert variant="default" className="mt-3 text-xs">
          {notice}
        </Alert>
      )}

      {accounts.length > 0 && (
        <div className="mt-3 space-y-1.5">
          {accounts.map((acc) => {
            const serverOk = Boolean(acc.server_connected || acc.connected)
            const brokerOk = Boolean(acc.broker_connected)
            const statusLabel = serverOk
              ? brokerOk
                ? `Tersambung · Server & Broker${acc.latency_ms ? ` · ${acc.latency_ms}ms` : ''}`
                : acc.last_error
                  ? `Server OK · Broker: ${acc.last_error}`
                  : `Server Tersambung${acc.latency_ms ? ` · ${acc.latency_ms}ms` : ''}`
              : acc.last_error || 'Menyambungkan...'
            return (
              <div
                key={acc.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      serverOk ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">
                      {acc.label || acc.broker_type}{' '}
                      <span className="font-normal text-muted-foreground">({acc.broker_type})</span>
                    </div>
                    <div
                      className={`truncate text-[11px] ${
                        serverOk
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {statusLabel}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(acc.id)}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-destructive/25 px-2.5 text-[11px] font-medium text-destructive transition-colors hover:bg-destructive/10"
                  title="Lepas akun dari HP ini"
                >
                  <Unlink className="h-3 w-3" />
                  <span>Lepas</span>
                </button>
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs">
        <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
          <input
            type="checkbox"
            checked={autoBoot}
            onChange={handleToggleAutoBoot}
            className="h-4 w-4 rounded accent-foreground"
          />
          <span>Otomatis nyala setelah HP restart</span>
        </label>
        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-muted-foreground">
          {typeof bridge.checkForUpdates === 'function' && (
            <button
              type="button"
              className="underline decoration-dotted hover:text-foreground"
              onClick={handleCheckUpdate}
            >
              {updateState?.status === 'checking' ? 'Mengecek...' : 'Cek Update'}
            </button>
          )}
          <button
            type="button"
            className="underline decoration-dotted hover:text-foreground"
            onClick={() => setShowGuide((v) => !v)}
          >
            {showGuide ? 'Tutup Panduan HP' : 'Panduan Baterai HP'}
          </button>
          {updateState?.current_version && <span>v{updateState.current_version}</span>}
        </div>
      </div>

      {showGuide && (
        <div className="mt-3 space-y-1 rounded-lg bg-secondary/40 p-3 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">Pengaturan Anti-Doze per Merek HP:</p>
          <p>• <strong>Xiaomi / Redmi / POCO:</strong> Info Aplikasi → Penghemat Baterai → <em>Tanpa pembatasan</em> + aktifkan <em>Mulai otomatis</em>.</p>
          <p>• <strong>OPPO / Realme:</strong> Baterai → Optimalkan penggunaan baterai → ILA Platform → <em>Jangan optimalkan</em>.</p>
          <p>• <strong>Vivo:</strong> Baterai → Konsumsi daya latar belakang → ILA Platform → <em>Konsumsi tinggi</em>.</p>
          <p>• <strong>Samsung:</strong> Aplikasi → ILA Platform → Baterai → <em>Tidak dibatasi</em>.</p>
        </div>
      )}
    </div>
  )
}
