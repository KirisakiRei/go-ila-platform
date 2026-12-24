import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowRight, Check, Download, Laptop, RefreshCw, Smartphone } from 'lucide-react'
import { Alert, Badge, Button, Modal } from '@/components/ui'
import { getDesktopBridge, type DesktopUpdateState } from '@/lib/desktop-bridge'
import { cn } from '@/lib/utils'

const OPEN_UPDATE_MODAL_EVENT = 'ila:open-app-update'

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
  const [forceOpen, setForceOpen] = useState(false)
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

    const onManualOpen = () => {
      setForceOpen(true)
      setDismissedVersion(null)
      void syncState()
    }
    window.addEventListener(OPEN_UPDATE_MODAL_EVENT, onManualOpen)

    const intervalMs = state?.status === 'downloading' ? 1000 : 5000
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncState()
      }
    }, intervalMs)

    return () => {
      window.clearTimeout(initTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener(OPEN_UPDATE_MODAL_EVENT, onManualOpen)
      window.clearInterval(timer)
    }
  }, [platform, syncState, state?.status])

  if (!platform || !state || !state.latestVersion) return null

  const updateReadyToPrompt =
    state.platform === 'desktop'
      ? state.status === 'ready' || (forceOpen && (state.status === 'available' || state.status === 'downloading'))
      : state.status === 'available' ||
        state.status === 'downloading' ||
        state.status === 'ready'

  const dismissed =
    !forceOpen &&
    (dismissedVersion === state.latestVersion || isDismissed(state.platform, state.latestVersion))

  const open = updateReadyToPrompt && !dismissed
  if (!open) return null

  const isDownloading = state.status === 'downloading'

  const handleLater = () => {
    if (busy) return
    setForceOpen(false)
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

/**
 * Tombol cek & pasang pembaruan aplikasi native di header (Desktop & Mobile).
 * Hanya tampil saat dashboard dibuka dari Desktop App atau Android APK.
 */
export function AppUpdateHeaderButton({
  compact = false,
  className,
}: {
  compact?: boolean
  className?: string
}) {
  const desktopBridge = getDesktopBridge()
  const androidBridge =
    typeof window !== 'undefined' ? (window.ILANative ?? window.RekaviaNative) : undefined
  const platform: UpdatePlatform | null = desktopBridge
    ? 'desktop'
    : androidBridge
      ? 'android'
      : null

  const [state, setState] = useState<NormalizedUpdateState | null>(null)
  const [checking, setChecking] = useState(false)
  const [justUpToDate, setJustUpToDate] = useState(false)

  const refresh = useCallback(async () => {
    if (!platform) return null
    const next =
      platform === 'desktop' ? await readDesktopUpdateState() : readAndroidUpdateState()
    if (next) setState(next)
    return next
  }, [platform])

  useEffect(() => {
    if (!platform) return
    const initTimer = window.setTimeout(() => {
      void refresh()
    }, 600)
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refresh()
      }
    }, 10000)
    return () => {
      window.clearTimeout(initTimer)
      window.clearInterval(interval)
    }
  }, [platform, refresh])

  if (!platform) return null

  const hasUpdate =
    Boolean(state?.latestVersion) &&
    (state?.status === 'ready' ||
      state?.status === 'available' ||
      state?.status === 'downloading')
  const isDownloading = state?.status === 'downloading'
  const isBusy = checking || state?.status === 'checking'

  const handleClick = async () => {
    if (hasUpdate) {
      window.dispatchEvent(new CustomEvent(OPEN_UPDATE_MODAL_EVENT))
      return
    }
    if (isBusy) return
    setChecking(true)
    setJustUpToDate(false)
    try {
      if (platform === 'desktop' && typeof desktopBridge?.checkForUpdates === 'function') {
        const checked = await desktopBridge.checkForUpdates()
        const normalized: NormalizedUpdateState = {
          platform: 'desktop',
          currentVersion: checked.current_version ?? '',
          latestVersion: checked.latest_version ?? '',
          notes: checked.notes,
          status: checked.status ?? 'idle',
          progress: typeof checked.progress === 'number' ? checked.progress : 0,
          error: checked.error,
        }
        setState(normalized)
        if (
          normalized.status === 'ready' ||
          normalized.status === 'available' ||
          normalized.status === 'downloading'
        ) {
          window.dispatchEvent(new CustomEvent(OPEN_UPDATE_MODAL_EVENT))
        } else if (normalized.status === 'up_to_date') {
          setJustUpToDate(true)
          window.setTimeout(() => setJustUpToDate(false), 2500)
        }
      } else if (platform === 'android' && typeof androidBridge?.checkForUpdates === 'function') {
        androidBridge.checkForUpdates()
        window.setTimeout(() => {
          void refresh().then((next) => {
            if (
              next &&
              (next.status === 'available' ||
                next.status === 'downloading' ||
                next.status === 'ready')
            ) {
              window.dispatchEvent(new CustomEvent(OPEN_UPDATE_MODAL_EVENT))
            } else if (next?.status === 'up_to_date') {
              setJustUpToDate(true)
              window.setTimeout(() => setJustUpToDate(false), 2500)
            }
          })
        }, 700)
      }
    } finally {
      setChecking(false)
    }
  }

  const label = hasUpdate
    ? isDownloading
      ? `Updating ${Math.max(0, Math.min(100, Math.round(state?.progress ?? 0)))}%`
      : 'Update Now'
    : isBusy
      ? 'Checking...'
      : justUpToDate
        ? 'Up to date'
        : 'Update App'

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={isBusy}
        aria-label={label}
        title={label}
        className={cn(
          'relative inline-flex h-8 items-center justify-center rounded-lg border text-xs font-medium transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.96] disabled:opacity-60',
          hasUpdate
            ? 'gap-1 border-emerald-500/40 bg-emerald-500/15 px-2 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
            : 'w-8 border-border/70 bg-background/60 text-muted-foreground hover:bg-secondary hover:text-foreground',
          className,
        )}
      >
        {isBusy ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : justUpToDate ? (
          <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
        ) : (
          <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        {hasUpdate && <span className="text-[11px] font-semibold">Update</span>}
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={isBusy}
      aria-label={label}
      title={
        state?.currentVersion
          ? `${label} (v${state.currentVersion}${state.latestVersion && hasUpdate ? ` → v${state.latestVersion}` : ''})`
          : label
      }
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-[transform,background-color,color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] disabled:opacity-60',
        hasUpdate
          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
          : 'border-border/80 bg-card/60 text-muted-foreground hover:bg-secondary hover:text-foreground',
        className,
      )}
    >
      {hasUpdate && !isDownloading && (
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      )}
      {isBusy ? (
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : justUpToDate ? (
        <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
      ) : (
        <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{label}</span>
    </button>
  )
}
