import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Download, Laptop, RefreshCw, Smartphone } from 'lucide-react'
import { Alert, Badge, Button, Modal } from '@/components/ui'
import { getDesktopBridge, type DesktopUpdateState } from '@/lib/desktop-bridge'

type UpdatePlatform = 'desktop' | 'android'

interface NormalizedUpdateState {
  platform: UpdatePlatform
  currentVersion: string
  latestVersion: string
  notes?: string
  status: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'up_to_date' | 'error'
  progress: number
  error?: string
}

function dismissKey(platform: UpdatePlatform, latestVersion: string): string {
  return `ila:app-update-dismissed:${platform}:${latestVersion}`
}

function isDismissed(platform: UpdatePlatform, latestVersion: string): boolean {
  try {
    return window.sessionStorage.getItem(dismissKey(platform, latestVersion)) === '1'
  } catch {
    return false
  }
}

function markDismissed(platform: UpdatePlatform, latestVersion: string): void {
  try {
    window.sessionStorage.setItem(dismissKey(platform, latestVersion), '1')
  } catch {
    // abaikan jika storage tidak tersedia
  }
}

function readAndroidUpdateState(): NormalizedUpdateState | null {
  const bridge = typeof window !== 'undefined' ? (window.ILANative ?? window.RekaviaNative) : undefined
  if (!bridge || typeof bridge.getUpdateStateJson !== 'function') return null
  try {
    const raw = JSON.parse(bridge.getUpdateStateJson()) as {
      current_version?: string
      latest_version?: string
      notes?: string
      status?: NormalizedUpdateState['status']
      progress?: number
      error?: string
    }
    return {
      platform: 'android',
      currentVersion: raw.current_version ?? '',
      latestVersion: raw.latest_version ?? '',
      notes: raw.notes,
      status: raw.status ?? 'idle',
      progress: typeof raw.progress === 'number' ? raw.progress : 0,
      error: raw.error,
    }
  } catch {
    return null
  }
}

async function readDesktopUpdateState(): Promise<NormalizedUpdateState | null> {
  const bridge = getDesktopBridge()
  if (!bridge || typeof bridge.getUpdateState !== 'function') return null
  try {
    const raw: DesktopUpdateState = await bridge.getUpdateState()
    return {
      platform: 'desktop',
      currentVersion: raw.current_version ?? '',
      latestVersion: raw.latest_version ?? '',
      notes: raw.notes,
      status: raw.status ?? 'idle',
      progress: typeof raw.progress === 'number' ? raw.progress : 0,
      error: raw.error,
    }
  } catch {
    return null
  }
}

/**
 * AppUpdateModal menampilkan notifikasi pembaruan aplikasi native
 * (ILA Platform Desktop Windows dan Android APK) secara otomatis saat versi
 * baru tersedia, agar pengguna langsung bisa memilih "Update Sekarang" atau "Nanti Aja".
 * Tidak berjalan di browser web biasa.
 */
export function AppUpdateModal() {
  const desktopBridge = getDesktopBridge()
  const androidBridge = typeof window !== 'undefined' ? (window.ILANative ?? window.RekaviaNative) : undefined
  const platform: UpdatePlatform | null = desktopBridge
    ? 'desktop'
    : androidBridge
      ? 'android'
      : null

  const [state, setState] = useState<NormalizedUpdateState | null>(null)
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const checkedOnceRef = useRef(false)

  const syncState = useCallback(async () => {
    if (!platform) return
    const next =
      platform === 'desktop' ? await readDesktopUpdateState() : readAndroidUpdateState()
    if (next) {
      setState(next)
      if (!checkedOnceRef.current && next.status === 'idle') {
        checkedOnceRef.current = true
        if (platform === 'desktop' && typeof desktopBridge?.checkForUpdates === 'function') {
          try {
            const checked = await desktopBridge.checkForUpdates()
            setState({
              platform: 'desktop',
              currentVersion: checked.current_version ?? '',
              latestVersion: checked.latest_version ?? '',
              notes: checked.notes,
              status: checked.status ?? 'idle',
              progress: typeof checked.progress === 'number' ? checked.progress : 0,
              error: checked.error,
            })
          } catch {
            // abaikan kegagalan cek latar belakang
          }
        } else if (platform === 'android' && typeof androidBridge?.checkForUpdates === 'function') {
          try {
            androidBridge.checkForUpdates()
          } catch {
            // abaikan kegagalan cek latar belakang
          }
        }
      }
    }
  }, [platform, desktopBridge, androidBridge])

  useEffect(() => {
    if (!platform) return
    const initTimer = window.setTimeout(() => {
      void syncState()
    }, 800)

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncState()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    const intervalMs = state?.status === 'downloading' ? 1000 : 5000
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncState()
      }
    }, intervalMs)

    return () => {
      window.clearTimeout(initTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(timer)
    }
  }, [platform, syncState, state?.status])

  if (!platform || !state || !state.latestVersion) return null

  const updateReadyToPrompt =
    state.platform === 'desktop'
      ? state.status === 'ready'
      : state.status === 'available' ||
        state.status === 'downloading' ||
        state.status === 'ready'

  const dismissed =
    dismissedVersion === state.latestVersion || isDismissed(state.platform, state.latestVersion)

  const open = updateReadyToPrompt && !dismissed
  if (!open) return null

  const isDownloading = state.status === 'downloading'

  const handleLater = () => {
    if (busy) return
    markDismissed(state.platform, state.latestVersion)
    setDismissedVersion(state.latestVersion)
  }

  const handleUpdateNow = async () => {
    setActionError(null)
    if (state.platform === 'desktop') {
      if (typeof desktopBridge?.restartToUpdate !== 'function') return
      setBusy(true)
      try {
        const res = await desktopBridge.restartToUpdate()
        if (!res.ok) {
          setActionError(res.error || 'Gagal memasang pembaruan aplikasi.')
          setBusy(false)
        }
      } catch {
        setActionError('Gagal memasang pembaruan aplikasi.')
        setBusy(false)
      }
      return
    }

    if (typeof androidBridge?.downloadAndInstallUpdate !== 'function') return
    setBusy(true)
    try {
      androidBridge.downloadAndInstallUpdate()
      window.setTimeout(() => {
        void syncState()
        setBusy(false)
      }, 400)
    } catch {
      setActionError('Gagal memulai unduhan pembaruan APK.')
      setBusy(false)
    }
  }

  const PlatformIcon = state.platform === 'desktop' ? Laptop : Smartphone
  const platformLabel =
    state.platform === 'desktop' ? 'ILA Platform Desktop' : 'ILA Platform Android'

  return (
    <Modal
      open={open}
      onClose={handleLater}
      size="md"
      title={`Pembaruan Tersedia — v${state.latestVersion}`}
      description={`Versi baru ${platformLabel} sudah siap dipasang untuk performa dan perbaikan terbaru.`}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={handleLater}
          >
            Nanti Aja
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy || isDownloading}
            isLoading={busy || isDownloading}
            onClick={() => void handleUpdateNow()}
          >
            {state.platform === 'desktop' ? (
              <>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                <span>Update Sekarang</span>
              </>
            ) : isDownloading ? (
              <span>Mengunduh ({Math.max(0, Math.min(100, Math.round(state.progress)))}%)...</span>
            ) : (
              <>
                <Download className="mr-1.5 h-3.5 w-3.5" />
                <span>Update Sekarang</span>
              </>
            )}
          </Button>
        </div>
      }
    >
      <div className="space-y-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/25 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-foreground">
            <PlatformIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span className="font-semibold">{platformLabel}</span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            {state.currentVersion && (
              <>
                <Badge variant="outline">v{state.currentVersion}</Badge>
                <ArrowRight className="h-3 w-3 text-muted-foreground" />
              </>
            )}
            <Badge variant="solid">v{state.latestVersion}</Badge>
          </div>
        </div>

        {state.notes && (
          <div className="space-y-1.5 rounded-xl border border-border/80 bg-card px-3.5 py-3">
            <p className="text-[11px] font-semibold text-foreground">Apa yang baru:</p>
            <p className="leading-relaxed text-muted-foreground">{state.notes}</p>
          </div>
        )}

        {isDownloading && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Mengunduh paket pembaruan...</span>
              <span className="font-mono font-semibold text-foreground">
                {Math.max(0, Math.min(100, Math.round(state.progress)))}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-foreground transition-[width] duration-200"
                style={{ width: `${Math.max(4, Math.min(100, state.progress))}%` }}
              />
            </div>
          </div>
        )}

        {(actionError || (state.status === 'error' && state.error)) && (
          <Alert variant="destructive" className="text-xs">
            {actionError || state.error}
          </Alert>
        )}

        <p className="text-[11px] text-muted-foreground">
          {state.platform === 'desktop'
            ? 'Aplikasi akan memuat ulang otomatis setelah pembaruan selesai dipasang.'
            : 'Setelah unduhan selesai, ketuk Pasang (Install) pada layar konfirmasi Android.'}
        </p>
      </div>
    </Modal>
  )
}
