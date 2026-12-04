import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  Loader2,
  ShieldCheck,
  Wifi,
} from 'lucide-react'
import { Alert, Button, Input, Label, Select } from '@/components/ui'
import { accountApi, legalApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import { formatMoney } from '@/lib/format'
import { useCreateMT5Account } from '@/lib/queries'
import type { ConnectorHealth, ConnectorTokenResult, Tier } from '@/types/api'

const WEBREQUEST_URL = 'https://rekavia.com'

function CopyChip({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    void navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? 'Tersalin' : label || 'Salin'}</span>
    </button>
  )
}

/**
 * Mt5SetupWizard memandu pengguna menghubungkan MetaTrader 5 (Windows / VPS)
 * dalam 3 langkah ringkas: Buat Koneksi -> Pasang EA & .set -> Tes Koneksi Live.
 */
export function Mt5SetupWizard({
  tier,
  onDone,
}: {
  tier: Tier
  onDone?: () => void
}) {
  const queryClient = useQueryClient()
  const createMT5 = useCreateMT5Account()

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [label, setLabel] = useState('')
  const [mode, setMode] = useState<'manual' | 'auto'>(tier === 'plus' ? 'auto' : 'manual')
  const [riskPercent, setRiskPercent] = useState('0.5')
  const [isPropFirm, setIsPropFirm] = useState(true)
  const [acceptRisk, setAcceptRisk] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<ConnectorTokenResult | null>(null)
  const [showTroubleshoot, setShowTroubleshoot] = useState(false)

  const legalQuery = useQuery({
    queryKey: ['me', 'legal'],
    queryFn: legalApi.me,
    staleTime: 60_000,
  })
  const isRiskAccepted = Boolean(
    legalQuery.data?.documents?.find((doc) => doc.slug === 'risk')?.accepted,
  )

  // Step 3: Polling status health real-time setiap 2.5 detik sampai EA terhubung.
  const healthQuery = useQuery<ConnectorHealth>({
    queryKey: ['connector-health', created?.account_id],
    queryFn: () => accountApi.connectorHealth(created!.account_id),
    enabled: Boolean(created?.account_id && (step === 2 || step === 3)),
    refetchInterval: (q) => (q.state.data?.status === 'online' ? false : 2500),
  })

  const isOnline = healthQuery.data?.status === 'online'

  useEffect(() => {
    if (isOnline && step === 2) {
      setStep(3)
      void queryClient.invalidateQueries({ queryKey: ['accounts'] })
    }
  }, [isOnline, step, queryClient])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (label.trim().length < 2) {
      setError('Nama akun minimal 2 karakter (contoh: FTMO 100K).')
      return
    }
    if (!isRiskAccepted && !acceptRisk) {
      setError('Harap centang persetujuan Disclaimer Risiko Trading terlebih dahulu.')
      return
    }
    try {
      if (!isRiskAccepted) {
        await legalApi.accept('risk', 0)
        void queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
      }
      const res = await createMT5.mutateAsync({
        label: label.trim(),
        mode: tier === 'plus' ? mode : 'manual',
        risk_mode: 'percent',
        risk_percent: Number(riskPercent) || 0.5,
        is_prop_firm: isPropFirm,
      })
      setCreated(res)
      setStep(2)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal membuat koneksi MetaTrader 5.')
    }
  }

  return (
    <div className="space-y-4 text-xs">
      {/* Stepper Ringkas */}
      <ol className="grid grid-cols-3 gap-1.5 text-[11px]">
        {[
          { n: 1, title: '1. Buat Token' },
          { n: 2, title: '2. Pasang di MT5' },
          { n: 3, title: '3. Verifikasi Live' },
        ].map((item) => {
          const active = step === item.n
          const done = step > item.n || (item.n === 3 && isOnline)
          return (
            <li
              key={item.n}
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 font-medium ${
                done
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : active
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-secondary/30 text-muted-foreground'
              }`}
            >
              {done && <CheckCircle2 className="h-3 w-3 shrink-0" />}
              <span className="truncate">{item.title}</span>
            </li>
          )
        })}
      </ol>

      {error && <Alert variant="destructive">{error}</Alert>}

      {/* STEP 1: BUAT KONEKSI MT5 */}
      {step === 1 && (
        <form onSubmit={handleCreate} className="space-y-3.5">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>Eksekusi 100% dari IP Perangkat Anda (Tanpa DLL)</span>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              Order dikirim langsung oleh EA di MetaTrader 5 Windows/VPS milik Anda dengan Comment
              kosong &amp; Magic Number unik. Hasil entry, BE, Partial Close, TP, dan SL tetap
              tersinkron penuh ke jurnal Rekavia.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mt5-label">Nama Akun</Label>
            <Input
              id="mt5-label"
              placeholder="Contoh: FTMO 100K Phase 1"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mt5-mode">Mode Eksekusi</Label>
              <Select
                id="mt5-mode"
                value={tier === 'plus' ? mode : 'manual'}
                onChange={(e) => setMode(e.target.value as 'manual' | 'auto')}
                disabled={tier !== 'plus'}
              >
                <option value="manual">Manual (Perlu Konfirmasi)</option>
                <option value="auto">Otomatis (Langsung Eksekusi)</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mt5-risk">Risiko / Trade (%)</Label>
              <Input
                id="mt5-risk"
                type="number"
                step="0.05"
                min="0.1"
                max="5"
                value={riskPercent}
                onChange={(e) => setRiskPercent(e.target.value)}
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2 text-foreground">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 rounded border-border accent-foreground"
              checked={isPropFirm}
              onChange={(e) => setIsPropFirm(e.target.checked)}
            />
            <span>Ini akun Prop Firm (aktifkan jeda acak ringan anti-serempak)</span>
          </label>

          {!isRiskAccepted && (
            <div className="rounded-xl border border-border/80 bg-secondary/15 p-3">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptRisk}
                  onChange={(e) => setAcceptRisk(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border accent-foreground"
                />
                <span className="text-[11.5px] leading-relaxed text-muted-foreground">
                  Saya telah memahami dan menyetujui{' '}
                  <a
                    href="/legal/risk"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-foreground underline"
                  >
                    Disclaimer Risiko Trading
                  </a>{' '}
                  serta aturan masing-masing broker/prop firm.
                </span>
              </label>
            </div>
          )}

          <div className="flex justify-end">
            <Button type="submit" isLoading={createMT5.isPending}>
              Buat Koneksi MT5 &amp; Ambil File EA
            </Button>
          </div>
        </form>
      )}

      {/* STEP 2: PASANG EA DI MT5 WINDOWS */}
      {step === 2 && created && (
        <div className="space-y-3.5">
          {/* Token & Tombol Unduh */}
          <div className="rounded-xl border border-border bg-secondary/20 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">Token Konektor (Tampil Sekali)</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                Magic unik: #{created.magic_number}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-[11px]">
              <span className="truncate">{created.connector_token}</span>
              <CopyChip value={created.connector_token} label="Copy Token" />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <a
                href="/api/v1/connectors/downloads/mt5-ea"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-foreground px-3 py-2 text-xs font-semibold text-background transition-colors hover:bg-foreground/90"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download EA (RekaviaConnector)</span>
              </a>
              <a
                href={accountApi.mt5SetDownloadUrl(created.account_id, created.connector_token)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-secondary"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>Download Config Siap Pakai (.set)</span>
              </a>
            </div>
          </div>

          {/* Checklist 3 Langkah Ringkas */}
          <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5">
            <p className="font-semibold text-foreground">Panduan Pasang (1 Menit):</p>
            <ol className="space-y-2 text-[11.5px] text-muted-foreground">
              <li className="flex gap-2">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">
                  1
                </span>
                <span>
                  Di MT5 buka <strong className="text-foreground">File → Open Data Folder → MQL5 → Experts</strong>, tempel file EA, lalu klik kanan <em>Expert Advisors → Refresh</em>.
                </span>
              </li>
              <li className="flex gap-2">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">
                  2
                </span>
                <div className="flex-1 space-y-1">
                  <span>
                    Buka <strong className="text-foreground">Tools → Options → Expert Advisors</strong>, centang <em>Allow Algorithmic Trading</em> &amp; <em>Allow WebRequest</em>, lalu tambahkan URL:
                  </span>
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary/30 px-2 py-1 font-mono text-[11px] text-foreground">
                    <span>{WEBREQUEST_URL}</span>
                    <CopyChip value={WEBREQUEST_URL} label="Copy URL" />
                  </div>
                </div>
              </li>
              <li className="flex gap-2">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">
                  3
                </span>
                <span>
                  Tarik <strong className="text-foreground">RekaviaConnector</strong> ke <strong>1 chart mana saja</strong> → tab <em>Inputs</em> → klik <strong>Load</strong> pilih file <code>.set</code> tadi (atau paste Token) → klik <strong>OK</strong>. <em>(1 chart otomatis mengeksekusi semua pair.)</em>
                </span>
              </li>
            </ol>

            {/* Troubleshoot Ringkas */}
            <button
              type="button"
              onClick={() => setShowTroubleshoot((v) => !v)}
              className="flex items-center gap-1 pt-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showTroubleshoot ? 'rotate-180' : ''}`} />
              <span>Kendala umum?</span>
            </button>
            {showTroubleshoot && (
              <ul className="list-disc space-y-1 pl-4 text-[11px] text-muted-foreground">
                <li>Pastikan tombol <strong>Algo Trading</strong> di toolbar atas MT5 menyala hijau.</li>
                <li>Jika di tab Experts muncul <code>WebRequest error 4014</code>, cek kembali URL <code>https://rekavia.com</code> pada <em>Allow WebRequest</em>.</li>
                <li>Pastikan simbol pair (mis. XAUUSD / GOLD / US100) sudah tampil di jendela <em>Market Watch</em> MT5.</li>
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/20 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground" />
              <span>Menunggu heartbeat pertama dari MT5 Anda...</span>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => setStep(3)}>
              Cek Status
            </Button>
          </div>
        </div>
      )}

      {/* STEP 3: VERIFIKASI LIVE */}
      {step === 3 && created && (
        <div className="space-y-3.5">
          {isOnline && healthQuery.data ? (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-300">
                <Wifi className="h-4 w-4" />
                <span>MetaTrader 5 Terhubung!</span>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-[11.5px] sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">Server Broker</dt>
                  <dd className="font-semibold text-foreground">
                    {healthQuery.data.broker_server || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Login MT5</dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {healthQuery.data.broker_login_bound || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Saldo</dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {formatMoney(healthQuery.data.balance)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Latensi</dt>
                  <dd className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                    {healthQuery.data.latency_ms} ms
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-secondary/20 p-4 space-y-2">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Belum menerima heartbeat dari MT5</span>
              </div>
              <p className="text-muted-foreground">
                Anda tetap bisa menutup jendela ini dan memasang EA nanti. Begitu EA dijalankan di
                MT5, status pada Dashboard dan kartu akun otomatis berubah menjadi hijau.
              </p>
            </div>
          )}

          <div className="flex justify-between gap-2">
            {!isOnline && (
              <Button type="button" variant="outline" onClick={() => setStep(2)}>
                Kembali ke Panduan
              </Button>
            )}
            <Button
              type="button"
              className="ml-auto"
              onClick={() => {
                void queryClient.invalidateQueries({ queryKey: ['accounts'] })
                onDone?.()
              }}
            >
              Selesai
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
