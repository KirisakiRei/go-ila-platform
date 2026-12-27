import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Loader2,
  RefreshCw,
  Terminal,
  Wifi,
} from 'lucide-react'
import { Alert, Button, Modal } from '@/components/ui'
import { accountApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import {
  getDesktopBridge,
  type MT5InstallResult,
  type MT5TerminalInfo,
} from '@/lib/desktop-bridge'
import { formatMoney } from '@/lib/format'
import { queryKeys } from '@/lib/queries'
import type { ConnectorHealth } from '@/types/api'

interface Mt5OneClickModalProps {
  open: boolean
  onClose: () => void
  accountId: string
  accountLabel: string
  initialToken?: string
  initialMagic?: number
  onConnected?: (health: ConnectorHealth) => void
  onInstalled?: () => void
}

type Phase = 'select' | 'installing' | 'waiting' | 'connected' | 'timeout'

export function Mt5OneClickModal({
  open,
  onClose,
  accountId,
  accountLabel,
  initialToken,
  initialMagic,
  onConnected,
  onInstalled,
}: Mt5OneClickModalProps) {
  const queryClient = useQueryClient()
  const bridge = getDesktopBridge()
  const supportsMT5Install = Boolean(
    bridge && typeof bridge.discoverMT5 === 'function' && typeof bridge.installMT5 === 'function',
  )

  const [scanning, setScanning] = useState(false)
  const [terminals, setTerminals] = useState<MT5TerminalInfo[]>([])
  const [selectedId, setSelectedId] = useState<string>('')
  const [phase, setPhase] = useState<Phase>('select')
  const [error, setError] = useState<string | null>(null)
  const [installResult, setInstallResult] = useState<MT5InstallResult | null>(null)
  const [liveHealth, setLiveHealth] = useState<ConnectorHealth | null>(null)
  const [autoLaunch, setAutoLaunch] = useState(true)

  const scan = useCallback(async () => {
    const b = getDesktopBridge()
    if (!b?.discoverMT5) return
    setScanning(true)
    setError(null)
    try {
      const res = await b.discoverMT5()
      const list = res.terminals ?? []
      setTerminals(list)
      setSelectedId((prev) => {
        if (prev && list.some((t) => t.id === prev)) return prev
        return list[0]?.id ?? ''
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memindai instalasi MetaTrader 5.')
    } finally {
      setScanning(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setPhase('select')
    setError(null)
    setInstallResult(null)
    setLiveHealth(null)
    if (supportsMT5Install) {
      void scan()
      if (bridge?.getMT5AutoLaunch) {
        void bridge
          .getMT5AutoLaunch()
          .then((list) => {
            const existing = (list ?? []).find((item) => item.account_id === accountId)
            setAutoLaunch(existing ? Boolean(existing.enabled) : true)
          })
          .catch(() => {
            setAutoLaunch(true)
          })
      }
    }
  }, [open, supportsMT5Install, scan, bridge, accountId])

  // Poll status koneksi dari server setelah MT5 dibuka ulang.
  useEffect(() => {
    if (!open || phase !== 'waiting') return
    let cancelled = false
    let attempts = 0
    const maxAttempts = 22 // ~45 detik

    const poll = async () => {
      attempts += 1
      try {
        const h = await accountApi.connectorHealth(accountId)
        if (cancelled) return
        if (h.status === 'online') {
          setLiveHealth(h)
          setPhase('connected')
          void queryClient.invalidateQueries({ queryKey: queryKeys.accounts })
          onConnected?.(h)
          return
        }
      } catch {
        // tunggu siklus berikutnya
      }
      if (!cancelled && attempts >= maxAttempts) {
        setPhase('timeout')
      }
    }

    const timer = window.setInterval(() => void poll(), 2000)
    const initialTimer = window.setTimeout(() => void poll(), 1200)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.clearTimeout(initialTimer)
    }
  }, [accountId, onConnected, open, phase, queryClient])

  const selected = terminals.find((t) => t.id === selectedId) ?? null

  const handleBrowsePortable = async () => {
    const b = getDesktopBridge()
    if (!b?.browseMT5Folder) return
    setError(null)
    try {
      const res = await b.browseMT5Folder()
      if (res.cancelled) return
      if (!res.ok || !res.terminal) {
        setError(res.error || 'Folder tersebut tidak berisi terminal64.exe.')
        return
      }
      const added = res.terminal
      setTerminals((prev) => {
        const exists = prev.some((t) => t.id === added.id)
        return exists ? prev.map((t) => (t.id === added.id ? added : t)) : [added, ...prev]
      })
      setSelectedId(added.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memilih folder MT5.')
    }
  }

  const handleInstall = async () => {
    const b = getDesktopBridge()
    if (!b?.installMT5 || !selected) return
    setError(null)
    setPhase('installing')

    try {
      let token = initialToken?.trim() ?? ''
      let magic = initialMagic ?? 0
      if (!token) {
        const rotated = await accountApi.rotateConnectorToken(accountId)
        token = rotated.connector_token
        magic = rotated.magic_number
      }

      const res = await b.installMT5({
        data_dir: selected.data_dir,
        install_dir: selected.install_dir,
        portable: selected.portable,
        account_id: accountId,
        account_label: accountLabel,
        connector_token: token,
        magic_number: magic,
        restart_mt5: true,
        auto_launch: autoLaunch,
      })

      if (!res.ok) {
        setError(res.error || 'Gagal memasang EA ke MetaTrader 5.')
        setPhase('select')
        return
      }

      onInstalled?.()
      setInstallResult(res)
      setPhase('waiting')
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Gagal memulai pemasangan otomatis MT5.'
      setError(msg)
      setPhase('select')
    }
  }

  const renderFooter = () => {
    if (!supportsMT5Install) {
      return (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            Tutup
          </Button>
        </div>
      )
    }
    if (phase === 'connected' || phase === 'timeout') {
      return (
        <div className="flex justify-end gap-2">
          {phase === 'timeout' && (
            <Button size="sm" variant="outline" onClick={() => setPhase('select')}>
              Coba Lagi
            </Button>
          )}
          <Button size="sm" onClick={onClose}>
            Selesai
          </Button>
        </div>
      )
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          size="sm"
          variant="ghost"
          type="button"
          disabled={phase === 'installing' || phase === 'waiting'}
          onClick={() => void handleBrowsePortable()}
        >
          <FolderOpen className="mr-1.5 h-3.5 w-3.5" />
          <span>Folder MT5 Portable</span>
        </Button>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={phase === 'installing'}
            onClick={onClose}
          >
            {phase === 'waiting' ? 'Tutup' : 'Batal'}
          </Button>
          {phase === 'select' && (
            <Button
              size="sm"
              disabled={!selected || scanning}
              onClick={() => void handleInstall()}
            >
              <Terminal className="mr-1.5 h-3.5 w-3.5" />
              <span>Pasang & Buka MT5</span>
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Pasang Otomatis ke MT5 — ${accountLabel}`}
      description="EA, preset token, Algo Trading, dan chart akan disiapkan otomatis tanpa pengaturan WebRequest manual."
      footer={renderFooter()}
    >
      <div className="space-y-3 py-1 text-xs">
        {!supportsMT5Install ? (
          <Alert variant="warning">
            Fitur pemasangan 1-klik MT5 memerlukan aplikasi ILA Platform Desktop versi terbaru
            (v1.3.0). Klik <strong>Cek Pembaruan</strong> pada banner atas untuk memperbarui
            otomatis.
          </Alert>
        ) : (
          <>
            {error && <Alert variant="destructive">{error}</Alert>}

            {phase === 'select' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">
                    Terminal MetaTrader 5 di PC ini
                  </span>
                  <button
                    type="button"
                    onClick={() => void scan()}
                    disabled={scanning}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
                    <span>Pindai Ulang</span>
                  </button>
                </div>

                {scanning ? (
                  <div className="flex items-center gap-2 rounded-xl border border-border bg-secondary/20 px-3.5 py-4 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin text-foreground" />
                    <span>Mencari instalasi MetaTrader 5 di Windows...</span>
                  </div>
                ) : terminals.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border bg-secondary/20 p-4 text-center space-y-2">
                    <p className="font-semibold text-foreground">
                      MetaTrader 5 belum terdeteksi di PC ini
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Pastikan MetaTrader 5 sudah terpasang dan pernah dibuka sekali. Jika Anda
                      memakai MT5 versi portable, pilih foldernya lewat tombol di bawah.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {terminals.map((term) => {
                      const active = term.id === selectedId
                      return (
                        <button
                          key={term.id}
                          type="button"
                          onClick={() => setSelectedId(term.id)}
                          className={`w-full rounded-xl border p-3 text-left transition-colors ${
                            active
                              ? 'border-foreground bg-secondary/40'
                              : 'border-border bg-card hover:border-foreground/40 hover:bg-secondary/20'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-foreground">{term.name}</span>
                                {term.portable && (
                                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                    Portable
                                  </span>
                                )}
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                    term.running
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-secondary text-muted-foreground'
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      term.running ? 'bg-emerald-500' : 'bg-muted-foreground/60'
                                    }`}
                                  />
                                  {term.running ? 'Sedang berjalan' : 'Tertutup'}
                                </span>
                              </div>
                              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                                {term.has_login
                                  ? `Login ${term.login}${term.server ? ` · ${term.server}` : ''}`
                                  : 'Belum ada akun broker login di terminal ini'}
                              </p>
                              <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground/80">
                                {term.install_dir} · Chart: {term.default_symbol}
                              </p>
                            </div>
                            <span
                              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                active
                                  ? 'border-foreground bg-foreground text-background'
                                  : 'border-muted-foreground/40'
                              }`}
                            >
                              {active && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                            </span>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}

                {selected && (
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-[11.5px] text-foreground">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-border accent-foreground"
                      checked={autoLaunch}
                      onChange={(e) => setAutoLaunch(e.target.checked)}
                    />
                    <span className="leading-snug">
                      <span className="font-medium">
                        Buka MT5 otomatis saat ILA Desktop menyala
                      </span>
                      <span className="mt-0.5 block text-[10.5px] text-muted-foreground">
                        Menjalankan terminal MT5 di taskbar secara otomatis ketika PC dinyalakan agar
                        EA langsung terhubung.
                      </span>
                    </span>
                  </label>
                )}

                {selected && !selected.has_login && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      Terminal ini belum login akun broker (demo, live, maupun prop firm). EA tetap
                      bisa dipasang sekarang — silakan login ke akun broker di MT5 setelah terbuka
                      supaya status menjadi hijau.
                    </span>
                  </div>
                )}

                {selected?.running && (
                  <p className="text-[11px] text-muted-foreground">
                    MetaTrader 5 yang dipilih akan ditutup sebentar secara aman lalu dibuka ulang
                    otomatis dengan EA aktif pada chart{' '}
                    <span className="font-mono font-medium text-foreground">
                      {selected.default_symbol}
                    </span>
                    .
                  </p>
                )}
              </>
            )}

            {phase === 'installing' && (
              <div className="flex items-center gap-3 rounded-xl border border-border bg-secondary/20 px-4 py-5">
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-foreground" />
                <div>
                  <p className="font-semibold text-foreground">
                    Memasang EA dan menyiapkan MetaTrader 5...
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Mengunduh file EA, menulis preset token, menyalakan Algo Trading, dan membuka
                    MT5.
                  </p>
                </div>
              </div>
            )}

            {phase === 'waiting' && (
              <div className="space-y-2.5 rounded-xl border border-border bg-secondary/20 p-4">
                <div className="flex items-center gap-2.5">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-foreground" />
                  <p className="font-semibold text-foreground">
                    MetaTrader 5 dibuka — menunggu sinyal pertama dari EA...
                  </p>
                </div>
                {installResult && (
                  <p className="text-[11px] text-muted-foreground">
                    {installResult.message} (Chart{' '}
                    <span className="font-mono text-foreground">{installResult.symbol}</span>)
                  </p>
                )}
              </div>
            )}

            {phase === 'connected' && liveHealth && (
              <div className="space-y-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>MetaTrader 5 Terhubung!</span>
                </div>
                <dl className="grid grid-cols-2 gap-2.5 text-[11.5px]">
                  <div>
                    <dt className="text-muted-foreground">Server Broker</dt>
                    <dd className="font-semibold text-foreground">
                      {liveHealth.broker_server || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Login MT5</dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {liveHealth.broker_login_bound || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Saldo</dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {formatMoney(liveHealth.balance, liveHealth.currency)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Ping Broker</dt>
                    <dd className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                      {liveHealth.latency_ms} ms
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {phase === 'timeout' && (
              <div className="space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4">
                <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300">
                  <Wifi className="h-4 w-4 shrink-0" />
                  <span>EA sudah terpasang, tetapi belum terdeteksi online</span>
                </div>
                <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
                  Periksa hal berikut di jendela MetaTrader 5 Anda, lalu klik <strong>Coba Pasang Ulang</strong> bila perlu:
                </p>
                <ul className="list-disc space-y-1 pl-4 text-[11px] text-amber-900/90 dark:text-amber-200/90">
                  <li>Pastikan MT5 sudah login ke akun broker dan tombol <strong>Algo Trading</strong> di toolbar atas berwarna hijau.</li>
                  <li>Pastikan MT5 tidak dijalankan sebagai <strong>Administrator</strong> (tutup MT5 dulu jika tadi dibuka sebagai Admin).</li>
                  <li>Buka tab <strong>Experts</strong> di bawah MT5 untuk melihat jika ada pesan error token/lease (401/403/409).</li>
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
