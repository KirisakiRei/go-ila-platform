import { useEffect, useState } from 'react'
import { Bell, Laptop, Send, Settings2, Smartphone, Volume2 } from 'lucide-react'
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@/components/ui'
import { getDesktopBridge, type NativeNotificationPrefs } from '@/lib/desktop-bridge'
import { getAppPlatform } from '@/lib/platform'

const DEFAULT_PREFS: NativeNotificationPrefs = {
  enabled: true,
  signals: true,
  positions: true,
  connection: true,
  sound: true,
}

function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="text-xs font-medium text-foreground">{label}</p>
        <p className="text-[11px] text-muted-foreground">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
          checked
            ? 'border-emerald-500/60 bg-emerald-500'
            : 'border-border bg-secondary'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
          }`}
        />
      </button>
    </div>
  )
}

export function NativeNotificationPanel() {
  const platform = getAppPlatform()
  const desktop = getDesktopBridge()
  const android = typeof window !== 'undefined' ? (window.ILANative ?? window.RekaviaNative ?? null) : null

  const supportsPrefs =
    (platform === 'desktop' && typeof desktop?.getNotificationPrefs === 'function') ||
    (platform === 'android' && typeof android?.getNotificationPrefsJson === 'function')

  const [prefs, setPrefs] = useState<NativeNotificationPrefs>(DEFAULT_PREFS)
  const [loading, setLoading] = useState(supportsPrefs)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    if (!supportsPrefs) return
    let cancelled = false
    const load = async () => {
      try {
        if (platform === 'desktop' && desktop?.getNotificationPrefs) {
          const data = await desktop.getNotificationPrefs()
          if (!cancelled && data) setPrefs({ ...DEFAULT_PREFS, ...data })
        } else if (platform === 'android' && android?.getNotificationPrefsJson) {
          const parsed = JSON.parse(android.getNotificationPrefsJson()) as Partial<NativeNotificationPrefs>
          if (!cancelled && parsed) setPrefs({ ...DEFAULT_PREFS, ...parsed })
        }
      } catch {
        // pakai default bila pembacaan awal gagal
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [android, desktop, platform, supportsPrefs])

  if (platform === 'web') return null

  const updatePref = async (patch: Partial<NativeNotificationPrefs>) => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    setSaving(true)
    setNotice(null)
    try {
      if (platform === 'desktop' && desktop?.setNotificationPrefs) {
        const res = await desktop.setNotificationPrefs(next)
        if (!res.ok) {
          setNotice({ type: 'error', text: res.error || 'Gagal menyimpan preferensi.' })
        }
      } else if (platform === 'android' && android?.setNotificationPrefsJson) {
        const res = JSON.parse(android.setNotificationPrefsJson(JSON.stringify(next))) as {
          ok?: boolean
          error?: string
        }
        if (!res.ok) {
          setNotice({ type: 'error', text: res.error || 'Gagal menyimpan preferensi.' })
        }
      }
    } catch {
      setNotice({ type: 'error', text: 'Gagal menyimpan pengaturan notifikasi.' })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setNotice(null)
    try {
      if (platform === 'desktop' && desktop?.sendTestNotification) {
        const res = await desktop.sendTestNotification()
        if (res.ok) {
          setNotice({
            type: 'success',
            text: 'Notifikasi uji dikirim ke pojok kanan bawah layar Windows.',
          })
        } else {
          setNotice({ type: 'error', text: res.error || 'Gagal mengirim notifikasi uji.' })
        }
      } else if (platform === 'android' && android?.sendTestNotification) {
        const res = JSON.parse(android.sendTestNotification()) as { ok?: boolean; error?: string }
        if (res.ok) {
          setNotice({
            type: 'success',
            text: 'Notifikasi uji dikirim ke panel notifikasi Android.',
          })
        } else {
          setNotice({ type: 'error', text: res.error || 'Gagal mengirim notifikasi uji.' })
        }
      }
    } catch {
      setNotice({ type: 'error', text: 'Gagal mengirim notifikasi uji.' })
    } finally {
      setTesting(false)
    }
  }

  const PlatformIcon = platform === 'desktop' ? Laptop : Smartphone
  const title =
    platform === 'desktop' ? 'Notifikasi Desktop (Windows)' : 'Notifikasi Aplikasi Android'

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PlatformIcon className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm">{title}</CardTitle>
          </div>
          <Badge variant={prefs.enabled ? 'solid' : 'muted'}>
            {prefs.enabled ? 'Aktif' : 'Nonaktif'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {!supportsPrefs ? (
          <Alert variant="warning">
            Pengaturan notifikasi native memerlukan aplikasi versi terbaru (
            {platform === 'desktop' ? 'Desktop v1.4.1' : 'Android v1.2.2'}). Buka halaman{' '}
            <strong>Akun</strong> lalu klik <strong>Cek Pembaruan</strong> untuk memperbarui
            otomatis.
          </Alert>
        ) : (
          <>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {platform === 'desktop'
                ? 'Muncul sebagai kartu notifikasi di pojok kanan bawah Windows tanpa mencuri fokus saat Anda membuka chart.'
                : 'Muncul langsung di bar notifikasi Android secara real-time selama layanan konektor aktif.'}
            </p>

            <div className="divide-y divide-border/70 rounded-xl border border-border/80 bg-secondary/15 px-3.5">
              <ToggleRow
                label="Aktifkan Notifikasi Perangkat Ini"
                description="Saklar utama seluruh notifikasi native pada perangkat ini."
                checked={prefs.enabled}
                disabled={loading || saving}
                onChange={(v) => void updatePref({ enabled: v })}
              />
              <ToggleRow
                label="Sinyal & Peluang Entry"
                description="Alert saat setup siap entry atau peluang baru terdeteksi."
                checked={prefs.signals}
                disabled={loading || saving || !prefs.enabled}
                onChange={(v) => void updatePref({ signals: v })}
              />
              <ToggleRow
                label="Eksekusi & Update Posisi"
                description="Order terbuka, Auto Break Even, Partial Close, TP, dan SL."
                checked={prefs.positions}
                disabled={loading || saving || !prefs.enabled}
                onChange={(v) => void updatePref({ positions: v })}
              />
              <ToggleRow
                label="Status Koneksi Broker & MT5"
                description="Pemberitahuan saat akun terhubung, terputus, atau dijeda."
                checked={prefs.connection}
                disabled={loading || saving || !prefs.enabled}
                onChange={(v) => void updatePref({ connection: v })}
              />
              <ToggleRow
                label="Suara Notifikasi"
                description={
                  platform === 'desktop'
                    ? 'Putar bunyi sistem lembut saat toast muncul.'
                    : 'Bunyikan nada & getar saat notifikasi masuk.'
                }
                checked={prefs.sound}
                disabled={loading || saving || !prefs.enabled}
                onChange={(v) => void updatePref({ sound: v })}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                isLoading={testing}
                onClick={() => void handleTest()}
              >
                <Send className="mr-1.5 h-3.5 w-3.5" />
                <span>Kirim Tes Notifikasi</span>
              </Button>
              {platform === 'android' && typeof android?.openNotificationSettings === 'function' && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => android.openNotificationSettings?.()}
                >
                  <Settings2 className="mr-1.5 h-3.5 w-3.5" />
                  <span>Atur Nada di Android</span>
                </Button>
              )}
              {platform === 'desktop' && (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Volume2 className="h-3 w-3" />
                  <Bell className="h-3 w-3" />
                  <span>Tersimpan lokal di perangkat ini</span>
                </span>
              )}
            </div>

            {notice && (
              <Alert variant={notice.type === 'success' ? 'success' : 'destructive'}>
                {notice.text}
              </Alert>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
