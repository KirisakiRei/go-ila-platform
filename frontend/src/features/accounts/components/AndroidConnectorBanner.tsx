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
  Trash2,
} from 'lucide-react'
import { Alert, Button, Input } from '@/components/ui'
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
  getUpdateStateJson?: () => string
  checkForUpdates?: () => string
  downloadAndInstallUpdate?: () => string
}

declare global {
  interface Window {
    RekaviaNative?: RekaviaNativeBridge
  }
}

function getBridge(): RekaviaNativeBridge | null {
  if (typeof window === 'undefined' || !window.RekaviaNative) return null
  return window.RekaviaNative
}

/**
 * Panel kontrol Android Local Connector yang hanya tampil saat dashboard dibuka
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
  const [showAdd, setShowAdd] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const [brokerType, setBrokerType] = useState<'matchtrader' | 'ctrader'>('matchtrader')
  const [label, setLabel] = useState('')
  const [connectorToken, setConnectorToken] = useState('')
  const [mtToken, setMtToken] = useState('')
  const [mtBaseUrl, setMtBaseUrl] = useState('')
  const [ctAccountId, setCtAccountId] = useState('')
  const [ctAccessToken, setCtAccessToken] = useState('')
  const [ctRefreshToken, setCtRefreshToken] = useState('')
  const [ctLive, setCtLive] = useState(false)
  const [ctClientId, setCtClientId] = useState('')
  const [ctClientSecret, setCtClientSecret] = useState('')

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

  const handleSaveAccount = (e: React.FormEvent) => {
    e.preventDefault()
    setNotice(null)
    const payload =
      brokerType === 'matchtrader'
        ? {
            label: label.trim() || 'Match-Trader HP',
            broker_type: 'matchtrader',
            connector_token: connectorToken.trim(),
            matchtrader_token: mtToken.trim(),
            matchtrader_base_url: mtBaseUrl.trim() || undefined,
            enabled: true,
          }
        : {
            label: label.trim() || 'cTrader HP',
            broker_type: 'ctrader',
            connector_token: connectorToken.trim(),
            ctrader_account_id: ctAccountId.trim(),
            ctrader_access_token: ctAccessToken.trim(),
            ctrader_refresh_token: ctRefreshToken.trim(),
            ctrader_live: ctLive,
            ctrader_client_id: ctClientId.trim() || undefined,
            ctrader_client_secret: ctClientSecret.trim() || undefined,
            enabled: true,
          }

    try {
      const res = JSON.parse(bridge.upsertAccountJson(JSON.stringify(payload))) as {
        ok?: boolean
        error?: string
      }
      if (!res.ok) {
        setNotice(res.error || 'Gagal menyimpan akun ke konektor HP.')
        return
      }
      setConnectorToken('')
      setMtToken('')
      setCtAccessToken('')
      setCtRefreshToken('')
      setShowAdd(false)
      setNotice('Akun tersimpan terenkripsi di Android Keystore & mulai terhubung.')
      window.setTimeout(refresh, 500)
    } catch {
      setNotice('Gagal membaca respons konektor lokal.')
    }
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-emerald-500" />
          <div>
            <p className="text-sm font-semibold">ILA Platform Connector</p>
            <p className="text-xs text-muted-foreground">
              {status?.running
                ? status.paused
                  ? 'Dijeda sementara. Sinyal tidak dieksekusi.'
                  : 'Aktif - auto eksekusi dari connector.'
                : 'Belum aktif. Nyalakan agar sinyal dijalankan dari HP Anda.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {status?.running && (
            <Button type="button" size="sm" variant="outline" onClick={handleTogglePause}>
              {status.paused ? <Play className="mr-1 h-3.5 w-3.5" /> : <Pause className="mr-1 h-3.5 w-3.5" />}
              {status.paused ? 'Lanjutkan' : 'Jeda'}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={status?.running ? 'outline' : 'default'}
            onClick={handleToggleService}
          >
            <Power className="mr-1 h-3.5 w-3.5" />
            {status?.running ? 'Matikan' : 'Nyalakan Konektor'}
          </Button>
        </div>
      </div>

      {updateState &&
        (updateState.status === 'available' ||
          updateState.status === 'downloading' ||
          updateState.status === 'ready') && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs">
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
              className="h-8 shrink-0 text-xs"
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
            <Button type="button" size="sm" variant="outline" onClick={handleBatteryPermission}>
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

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs">
        <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
          <input type="checkbox" checked={autoBoot} onChange={handleToggleAutoBoot} />
          <span>Otomatis nyala setelah HP restart</span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          {typeof bridge.checkForUpdates === 'function' && (
            <button
              type="button"
              className="underline decoration-dotted hover:text-foreground text-muted-foreground"
              onClick={handleCheckUpdate}
            >
              {updateState?.status === 'checking' ? 'Mengecek...' : 'Cek Update'}
            </button>
          )}
          <button
            type="button"
            className="underline decoration-dotted hover:text-foreground text-muted-foreground"
            onClick={() => setShowGuide((v) => !v)}
          >
            {showGuide ? 'Tutup Panduan HP' : 'Panduan Xiaomi/OPPO/Vivo/Samsung'}
          </button>
          <Button type="button" size="sm" variant="outline" onClick={() => setShowAdd((v) => !v)}>
            {showAdd ? 'Batal' : '+ Tambah ke Konektor HP'}
          </Button>
        </div>
      </div>

      {showGuide && (
        <div className="mt-3 rounded-lg bg-secondary/40 p-3 text-xs text-muted-foreground space-y-1">
          <p className="font-medium text-foreground">Pengaturan Anti-Doze per Merek HP:</p>
          <p>• <strong>Xiaomi / Redmi / POCO:</strong> Info Aplikasi → Penghemat Baterai → <em>Tanpa pembatasan</em> + aktifkan <em>Mulai otomatis</em>.</p>
          <p>• <strong>OPPO / Realme:</strong> Baterai → Optimalkan penggunaan baterai → Rekavia → <em>Jangan optimalkan</em>.</p>
          <p>• <strong>Vivo:</strong> Baterai → Konsumsi daya latar belakang → Rekavia → <em>Konsumsi tinggi</em>.</p>
          <p>• <strong>Samsung:</strong> Aplikasi → Rekavia → Baterai → <em>Tidak dibatasi</em>.</p>
        </div>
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
                className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium">{acc.label || acc.broker_type}</span>{' '}
                  <span className="text-muted-foreground">({acc.broker_type})</span>
                  <span
                    className={
                      serverOk
                        ? 'ml-2 font-medium text-emerald-600 dark:text-emerald-400'
                        : 'ml-2 text-amber-600 dark:text-amber-400'
                    }
                  >
                    {statusLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(acc.id)}
                  className="ml-2 shrink-0 text-muted-foreground hover:text-destructive"
                  title="Lepas akun dari HP ini"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {showAdd && (
        <form onSubmit={handleSaveAccount} className="mt-3 space-y-2.5 rounded-lg border border-border/70 p-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              variant={brokerType === 'matchtrader' ? 'default' : 'outline'}
              onClick={() => setBrokerType('matchtrader')}
            >
              Match-Trader
            </Button>
            <Button
              type="button"
              size="sm"
              variant={brokerType === 'ctrader' ? 'default' : 'outline'}
              onClick={() => setBrokerType('ctrader')}
            >
              cTrader
            </Button>
          </div>

          <Input
            placeholder="Label akun (mis. PropFirm 50K)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <Input
            required
            type="password"
            placeholder="Connector Token (dari tombol Konektor di kartu akun)"
            value={connectorToken}
            onChange={(e) => setConnectorToken(e.target.value)}
          />

          {brokerType === 'matchtrader' ? (
            <>
              <Input
                required
                type="password"
                placeholder="Match-Trader Access Token"
                value={mtToken}
                onChange={(e) => setMtToken(e.target.value)}
              />
              <Input
                placeholder="Base URL Match-Trader (opsional)"
                value={mtBaseUrl}
                onChange={(e) => setMtBaseUrl(e.target.value)}
              />
            </>
          ) : (
            <>
              <Input
                required
                placeholder="cTrader Account ID (angka)"
                value={ctAccountId}
                onChange={(e) => setCtAccountId(e.target.value)}
              />
              <Input
                required
                type="password"
                placeholder="cTrader Access Token"
                value={ctAccessToken}
                onChange={(e) => setCtAccessToken(e.target.value)}
              />
              <Input
                type="password"
                placeholder="cTrader Refresh Token (opsional)"
                value={ctRefreshToken}
                onChange={(e) => setCtRefreshToken(e.target.value)}
              />
              <Input
                placeholder="BYO cTrader Client ID (opsional, disarankan Prop Firm)"
                value={ctClientId}
                onChange={(e) => setCtClientId(e.target.value)}
              />
              <Input
                type="password"
                placeholder="BYO cTrader Client Secret (opsional)"
                value={ctClientSecret}
                onChange={(e) => setCtClientSecret(e.target.value)}
              />
              <label className="flex items-center gap-2 text-muted-foreground">
                <input type="checkbox" checked={ctLive} onChange={(e) => setCtLive(e.target.checked)} />
                <span>Akun Live (kosongkan jika Demo)</span>
              </label>
            </>
          )}

          <Button type="submit" size="sm" className="w-full">
            Simpan ke Konektor HP (Terenkripsi)
          </Button>
        </form>
      )}
    </div>
  )
}
