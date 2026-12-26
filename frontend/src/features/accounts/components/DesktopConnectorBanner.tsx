import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  Download,
  FolderPlus,
  Laptop,
  Pause,
  Play,
  Power,
  RefreshCw,
  Settings2,
} from 'lucide-react'
import { Alert, Button, Switch } from '@/components/ui'
import {
  getDesktopBridge,
  type DesktopAppSettings,
  type DesktopStatusPayload,
  type DesktopUpdateState,
} from '@/lib/desktop-bridge'

/**
 * Panel kontrol khusus ILA Platform Desktop (Windows WebView2).
 * Hanya tampil saat dibuka dari dalam aplikasi desktop; tidak muncul di browser biasa.
 */
export function DesktopConnectorBanner() {
  const bridge = getDesktopBridge()
  const [status, setStatus] = useState<DesktopStatusPayload | null>(null)
  const [settings, setSettings] = useState<DesktopAppSettings | null>(null)
  const [updateState, setUpdateState] = useState<DesktopUpdateState | null>(null)
  const [openSettings, setOpenSettings] = useState(false)
  const [openLogs, setOpenLogs] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async (includeSettings = false) => {
    const b = getDesktopBridge()
    if (!b) return
    try {
      const [st, cfg] = await Promise.all([
        b.getStatus(),
        includeSettings ? b.getSettings() : Promise.resolve(null),
      ])
      setStatus(st)
      if (cfg) setSettings(cfg)
      if (typeof b.getUpdateState === 'function') {
        const up = await b.getUpdateState()
        setUpdateState(up)
      }
    } catch {
      // abaikan sementara jika RPC sedang memuat ulang
    }
  }, [])

  useEffect(() => {
    if (!bridge) return
    const initTimer = window.setTimeout(() => {
      void refresh(true)
    }, 0)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refresh(true)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refresh(false)
      }
    }, 3000)
    return () => {
      window.clearTimeout(initTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(timer)
    }
  }, [bridge, refresh])

  if (!bridge) return null

  const onlineCount = (status?.accounts ?? []).filter(
    (a) => Boolean(a.server_connected || a.connected),
  ).length
  const totalLocal = (status?.accounts ?? []).length

  const handleTogglePause = async () => {
    setNotice(null)
    await bridge.setPaused(!status?.paused)
    await refresh()
  }

  const handleToggleAutoStartup = async () => {
    if (!settings) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await bridge.setAutoStartup(!settings.auto_startup)
      if (!res.ok) setNotice(res.error || 'Gagal mengubah pengaturan startup.')
      await refresh(true)
    } finally {
      setBusy(false)
    }
  }

  const handleToggleStartMinimized = async () => {
    if (!settings) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await bridge.setStartMinimized(!settings.start_minimized)
      if (!res.ok) setNotice(res.error || 'Gagal mengubah pengaturan mulai di latar belakang.')
      await refresh(true)
    } finally {
      setBusy(false)
    }
  }

  const handleCreateShortcuts = async () => {
    setBusy(true)
    setNotice(null)
    try {
      const res = await bridge.createShortcuts()
      if (res.ok) {
        setNotice('Shortcut ILA Platform berhasil dipasang di Desktop dan Start Menu.')
      } else {
        setNotice(res.error || 'Gagal membuat shortcut.')
      }
      await refresh(true)
    } finally {
      setBusy(false)
    }
  }

  const handleQuit = async () => {
    await bridge.quitApp()
  }

  const handleCheckUpdate = async () => {
    if (typeof bridge.checkForUpdates !== 'function') return
    setBusy(true)
    setNotice(null)
    try {
      const st = await bridge.checkForUpdates()
      setUpdateState(st)
      if (st.status === 'up_to_date') {
        setNotice(`ILA Platform Desktop sudah versi terbaru (v${st.current_version}).`)
      } else if (st.status === 'ready' && st.latest_version) {
        setNotice(`Pembaruan v${st.latest_version} siap dipasang. Klik Pasang Update.`)
      } else if (st.status === 'error' && st.error) {
        setNotice(st.error)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleRestartToUpdate = async () => {
    if (typeof bridge.restartToUpdate !== 'function') return
    setBusy(true)
    setNotice(null)
    try {
      const res = await bridge.restartToUpdate()
      if (!res.ok) {
        setNotice(res.error || 'Gagal memasang pembaruan.')
        setBusy(false)
      }
    } catch {
      setBusy(false)
    }
  }

  return (
    <div className="mb-4 rounded-xl border border-border bg-card p-3.5 shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-secondary text-foreground">
            <Laptop className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-foreground">ILA Platform Desktop</p>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  status?.paused
                    ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                    : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    status?.paused ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                />
                {status?.paused ? 'Dijeda' : 'Aktif'}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {totalLocal === 0
                ? 'Aktifkan akun cTrader atau Match-Trader di bawah untuk dijalankan dari PC ini.'
                : `${onlineCount} dari ${totalLocal} akun aktif dari PC ini. Menutup jendela tetap menjaga konektor berjalan di taskbar.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {updateState?.status === 'ready' && updateState.latest_version && (
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={busy}
              className="h-8 text-xs transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
              onClick={() => void handleRestartToUpdate()}
            >
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
              <span>Pasang Update v{updateState.latest_version}</span>
            </Button>
          )}
          {updateState?.status === 'downloading' && (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-secondary/40 px-2.5 text-[11px] font-medium text-muted-foreground">
              <Download className="h-3 w-3 animate-bounce" />
              <span>Mengunduh update {updateState.progress}%</span>
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            onClick={() => void handleTogglePause()}
          >
            {status?.paused ? (
              <Play className="mr-1 h-3.5 w-3.5" />
            ) : (
              <Pause className="mr-1 h-3.5 w-3.5" />
            )}
            <span>{status?.paused ? 'Lanjutkan' : 'Jeda Eksekusi'}</span>
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            onClick={() => setOpenSettings((v) => !v)}
          >
            <Settings2 className="mr-1 h-3.5 w-3.5" />
            <span>Pengaturan</span>
            <ChevronDown
              className={`ml-1 h-3 w-3 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                openSettings ? 'rotate-180' : ''
              }`}
            />
          </Button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            onClick={() => void handleQuit()}
            title="Hentikan konektor dan tutup aplikasi"
          >
            <Power className="mr-1 h-3.5 w-3.5" />
            <span>Tutup Aplikasi</span>
          </Button>
        </div>
      </div>

      {(updateState?.status === 'ready' || updateState?.status === 'downloading') &&
        updateState.notes && (
          <div className="mt-2.5 rounded-lg border border-border bg-secondary/40 px-3 py-2 text-[11.5px] leading-relaxed text-foreground/90">
            <span className="font-semibold text-foreground">
              Catatan v{updateState.latest_version}:
            </span>{' '}
            {updateState.notes}
          </div>
        )}

      {notice && (
        <Alert variant="default" className="mt-3 text-xs">
          {notice}
        </Alert>
      )}

      {openSettings && settings && (
        <div className="mt-3 space-y-2.5 border-t border-border/70 pt-3 text-xs">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5">
              <div>
                <p className="font-medium text-foreground">Jalankan saat startup</p>
                <p className="text-[11px] text-muted-foreground">
                  Otomatis aktif setiap kali PC dinyalakan.
                </p>
              </div>
              <Switch
                checked={settings.auto_startup}
                disabled={busy}
                aria-label="Jalankan saat startup"
                onCheckedChange={() => void handleToggleAutoStartup()}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5">
              <div>
                <p className="font-medium text-foreground">Mulai di latar belakang</p>
                <p className="text-[11px] text-muted-foreground">
                  Berjalan di pojok taskbar tanpa membuka jendela utama.
                </p>
              </div>
              <Switch
                checked={settings.start_minimized}
                disabled={busy}
                aria-label="Mulai di latar belakang"
                onCheckedChange={() => void handleToggleStartMinimized()}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2">
            <div className="flex items-center gap-2">
              {settings.has_desktop_shortcut && settings.has_start_menu ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              ) : (
                <FolderPlus className="h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              <div>
                <p className="font-medium text-foreground">Shortcut aplikasi</p>
                <p className="text-[11px] text-muted-foreground">
                  {settings.has_desktop_shortcut && settings.has_start_menu
                    ? 'Terpasang di Desktop dan Start Menu.'
                    : 'Pasang pintasan di Desktop dan Start Menu agar mudah dibuka.'}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              className="h-7 text-[11.5px] transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
              onClick={() => void handleCreateShortcuts()}
            >
              {settings.has_desktop_shortcut ? 'Perbarui Shortcut' : 'Buat Shortcut'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
            <button
              type="button"
              onClick={() => setOpenLogs((v) => !v)}
              className="underline decoration-dotted hover:text-foreground"
            >
              {openLogs ? 'Sembunyikan log aktivitas lokal' : 'Lihat log aktivitas lokal'}
            </button>
            <div className="flex items-center gap-3">
              {typeof bridge.checkForUpdates === 'function' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCheckUpdate()}
                  className="underline decoration-dotted hover:text-foreground disabled:opacity-50"
                >
                  {updateState?.status === 'checking' ? 'Mengecek...' : 'Cek Pembaruan'}
                </button>
              )}
              <span>Versi {settings.app_version}</span>
            </div>
          </div>

          {openLogs && (
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-background p-2.5 font-mono text-[11px] text-muted-foreground space-y-1">
              {(status?.logs ?? []).length === 0 ? (
                <p>Belum ada aktivitas tercatat.</p>
              ) : (
                (status?.logs ?? [])
                  .slice(-25)
                  .reverse()
                  .map((entry, idx) => (
                    <div key={`${entry.time}-${idx}`} className="truncate">
                      <span className="text-foreground/60">[{entry.time}]</span>{' '}
                      <span className="font-semibold text-foreground">{entry.source}:</span>{' '}
                      <span>{entry.message}</span>
                    </div>
                  ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
