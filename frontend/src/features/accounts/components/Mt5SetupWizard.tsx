import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Laptop,
  Loader2,
  Lock,
  Server,
  ShieldCheck,
  Terminal,
  Wifi,
} from 'lucide-react'
import { Alert, Badge, Button, Input, Label, Select } from '@/components/ui'
import { ManagedVpsPanel } from '@/features/accounts/components/ManagedVpsPanel'
import { Mt5OneClickModal } from '@/features/accounts/components/Mt5OneClickModal'
import { accountApi, legalApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import { useSafeBillingHidden } from '@/lib/billing-visibility'
import { getDesktopBridge } from '@/lib/desktop-bridge'
import { publicSiteUrl } from '@/lib/platform'
import { formatMoney } from '@/lib/format'
import { useCreateMT5Account } from '@/lib/queries'
import { canAutoExecute, canUseLocalConnector } from '@/lib/tier'
import type { ConnectorHealth, ConnectorTokenResult, Tier } from '@/types/api'

const WEBREQUEST_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '') ||
  'https://api.ilatrading.com'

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
 * Mt5SetupWizard memandu pengguna menghubungkan MetaTrader 5 atau MetaTrader 4 (Windows / VPS)
 * dalam 3 langkah ringkas: Buat Koneksi -> Pasang EA & .set -> Tes Koneksi Live.
 */
export function Mt5SetupWizard({
  platform = 'mt5',
  tier,
  onDone,
}: {
  platform?: 'mt5' | 'mt4'
  tier: Tier
  onDone?: () => void
}) {
  const isMT4 = platform === 'mt4'
  const shortName = isMT4 ? 'MT4' : 'MT5'
  const fullName = isMT4 ? 'MetaTrader 4' : 'MetaTrader 5'
  const mqlDir = isMT4 ? 'MQL4' : 'MQL5'
  const eaDownloadUrl = isMT4
    ? '/api/v1/connectors/downloads/mt4-ea'
    : '/api/v1/connectors/downloads/mt5-ea'
  const autoTradeLabel = isMT4 ? 'AutoTrading' : 'Algo Trading'
  const allowAutoLabel = isMT4 ? 'Allow automated trading' : 'Allow Algorithmic Trading'

  const queryClient = useQueryClient()
  const createMT5 = useCreateMT5Account()
  const hideBilling = useSafeBillingHidden()
  const connectorAllowed = canUseLocalConnector(tier)
  const autoAllowed = canAutoExecute(tier)

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [label, setLabel] = useState('')
  const [mode, setMode] = useState<'manual' | 'auto'>(autoAllowed ? 'auto' : 'manual')
  const [riskPercent, setRiskPercent] = useState('0.5')
  const [isPropFirm, setIsPropFirm] = useState(true)
  const [acceptRisk, setAcceptRisk] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<ConnectorTokenResult | null>(null)
  const [showTroubleshoot, setShowTroubleshoot] = useState(false)
  const [showManualSteps, setShowManualSteps] = useState(false)
  const [openAutoModal, setOpenAutoModal] = useState(false)
  const [connectMethod, setConnectMethod] = useState<'vps' | 'windows' | 'ubuntu' | null>(null)
  const [ubuntuServer, setUbuntuServer] = useState('')
  const [ubuntuLogin, setUbuntuLogin] = useState('')
  const [ubuntuPassword, setUbuntuPassword] = useState('')
  const [showUbuntuPassword, setShowUbuntuPassword] = useState(false)
  const [copiedUbuntuCmd, setCopiedUbuntuCmd] = useState(false)
  const isDesktop = Boolean(getDesktopBridge())

  const vpsQuotaQuery = useQuery({
    queryKey: ['user-vps-quota'],
    queryFn: accountApi.vpsQuota,
    enabled: connectorAllowed && !isMT4,
    staleTime: 60_000,
    retry: false,
  })
  const vpsQuota = vpsQuotaQuery.data
  // Managed VPS ILA & Docker Ubuntu khusus MT5; MT4 menggunakan Desktop Windows / VPS Windows.
  const hasVpsAccess = !isMT4 && (vpsQuota?.allowed_slots ?? 0) > 0
  const vpsAvailableSlots = Math.max(0, (vpsQuota?.allowed_slots ?? 0) - (vpsQuota?.used_slots ?? 0))
  const defaultMethod: 'vps' | 'windows' = hasVpsAccess && vpsAvailableSlots > 0 ? 'vps' : 'windows'
  const activeMethod: 'vps' | 'windows' | 'ubuntu' = isMT4
    ? 'windows'
    : (connectMethod === 'vps' && !hasVpsAccess ? 'windows' : (connectMethod ?? defaultMethod))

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
      setError('Nama akun minimal 2 karakter.')
      return
    }
    if (!acceptRisk) {
      setError('Centang persetujuan Disclaimer Risiko Trading sebelum menghubungkan akun.')
      return
    }
    try {
      if (!isRiskAccepted) {
        await legalApi.accept('risk', 0)
        void queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
      }
      const res = await createMT5.mutateAsync({
        label: label.trim(),
        broker_type: platform,
        mode: autoAllowed ? mode : 'manual',
        risk_mode: 'percent',
        risk_percent: Number(riskPercent) || 0.5,
        is_prop_firm: isPropFirm,
      })
      setCreated(res)
      setStep(2)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Gagal membuat koneksi ${fullName}.`)
    }
  }

  if (!connectorAllowed) {
    return (
      <div className="space-y-3 rounded-xl border border-border bg-secondary/20 p-4 text-xs">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground">
            <Lock className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold text-foreground">{fullName} EA tersedia mulai paket Plus</p>
            <p className="leading-relaxed text-muted-foreground">
              Hubungkan {fullName} PC/VPS serta aplikasi Local Connector Windows &amp; Android langsung dari IP perangkat Anda mulai paket Plus.
            </p>
          </div>
        </div>
        {!hideBilling && (
          <div className="flex justify-end">
            <Link
              to="/langganan"
              onClick={() => onDone?.()}
              className="inline-flex h-8 items-center justify-center rounded-md bg-foreground px-3 text-xs font-semibold text-background transition-opacity hover:opacity-90"
            >
              Lihat Paket Plus
            </Link>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4 text-xs">
      {/* Stepper Ringkas */}
      <ol className="grid grid-cols-3 gap-1.5 text-[11px]">
        {[
          { n: 1, title: '1. Buat Akun' },
          { n: 2, title: `2. Hubungkan ${shortName}` },
          { n: 3, title: '3. Cek Koneksi' },
        ].map((item) => {
          const active = step === item.n
          const done = step > item.n || (item.n === 3 && isOnline)
          return (
            <li
              key={item.n}
              className={`flex min-w-0 items-center justify-center gap-1 rounded-lg border px-1.5 py-1.5 font-medium sm:px-2 ${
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
              <span>Eksekusi langsung dari {shortName} Anda</span>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              Order dijalankan langsung oleh EA di {fullName} PC atau VPS Windows Anda memakai IP
              sendiri. Hasil entry, TP, SL, dan penutupan posisi tetap tercatat otomatis di jurnal
              ILA Platform.
            </p>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {hasVpsAccess ? (
                <>
                  Anda bisa menjalankan MT5 otomatis 24 jam di VPS ILA tanpa install, atau di PC /
                  VPS Windows Anda sendiri.
                </>
              ) : (
                <>
                  {fullName} membutuhkan PC atau VPS Windows yang tetap menyala selama jam trading.{' '}
                  <a
                    href={publicSiteUrl('/bantuan/vps-windows')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-foreground underline underline-offset-2"
                  >
                    Lihat panduan VPS Windows
                  </a>
                  .
                </>
              )}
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
                value={autoAllowed ? mode : 'manual'}
                onChange={(e) => setMode(e.target.value as 'manual' | 'auto')}
                disabled={!autoAllowed}
              >
                <option value="manual">Manual, perlu konfirmasi</option>
                <option value="auto">Otomatis, langsung eksekusi</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mt5-risk">Risiko per Trade (%)</Label>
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
            <span>Ini akun Prop Firm, aktifkan jeda acak ringan sebelum entry</span>
          </label>

          <div className="rounded-xl border border-border/80 bg-secondary/15 p-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={acceptRisk}
                onChange={(e) => {
                  setAcceptRisk(e.target.checked)
                  if (e.target.checked) setError(null)
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-foreground"
              />
              <span className="text-[11.5px] leading-relaxed text-foreground">
                Saya memahami risiko trading dan menyetujui{' '}
                <a
                  href={publicSiteUrl('/legal/risk')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline underline-offset-2"
                >
                  Disclaimer Risiko Trading
                </a>
                .
              </span>
            </label>
          </div>

          <div className="flex justify-end">
            <Button type="submit" size="lg" className="w-full sm:w-auto" isLoading={createMT5.isPending}>
              Buat Koneksi {shortName}
            </Button>
          </div>
        </form>
      )}

      {/* STEP 2: HUBUNGKAN MT5 (ONBOARDING JALUR: VPS ILA / DESKTOP WINDOWS / VPS UBUNTU DOCKER) */}
      {step === 2 && created && (
        <div className="space-y-3.5">
          {!isMT4 && (
            <div className="space-y-2">
              <p className="text-[11.5px] font-medium text-foreground">
                Pilih perangkat yang Anda pakai untuk menjalankan MetaTrader 5:
              </p>
              <div
                className={`grid gap-2 ${hasVpsAccess ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}
                role="group"
                aria-label="Metode koneksi MT5"
              >
                {hasVpsAccess && (
                  <button
                    type="button"
                    aria-pressed={activeMethod === 'vps'}
                    onClick={() => setConnectMethod('vps')}
                    className={`flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors ${
                      activeMethod === 'vps'
                        ? 'border-foreground bg-secondary/40'
                        : 'border-border bg-background hover:bg-secondary/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                        <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>VPS ILA (24 Jam)</span>
                      </span>
                      <Badge
                        variant="outline"
                        className={
                          vpsAvailableSlots > 0
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300'
                            : 'text-[10px]'
                        }
                      >
                        {vpsAvailableSlots > 0 ? `Sisa ${vpsAvailableSlots} slot` : 'Slot penuh'}
                      </Badge>
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Dikelola otomatis oleh ILA. Cukup isi login broker, tanpa install apa pun.
                    </p>
                  </button>
                )}

                <button
                  type="button"
                  aria-pressed={activeMethod === 'windows'}
                  onClick={() => setConnectMethod('windows')}
                  className={`flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors ${
                    activeMethod === 'windows'
                      ? 'border-foreground bg-secondary/40'
                      : 'border-border bg-background hover:bg-secondary/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                      <Laptop className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Desktop / VPS Windows</span>
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      1 Klik
                    </Badge>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Hubungkan 1 klik lewat ILA Desktop di PC atau VPS Windows Anda.
                  </p>
                </button>

                <button
                  type="button"
                  aria-pressed={activeMethod === 'ubuntu'}
                  onClick={() => setConnectMethod('ubuntu')}
                  className={`flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors ${
                    activeMethod === 'ubuntu'
                      ? 'border-foreground bg-secondary/40'
                      : 'border-border bg-background hover:bg-secondary/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                      <Server className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>VPS Ubuntu (Docker)</span>
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      Linux 24 Jam
                    </Badge>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Jalankan MT5 otomatis di VPS Ubuntu 64-bit Anda cukup dengan 1 perintah.
                  </p>
                </button>
              </div>
            </div>
          )}

          {activeMethod === 'vps' && hasVpsAccess ? (
            <ManagedVpsPanel
              account={{
                id: created.account_id,
                is_prop_firm: isPropFirm,
                connector_health: healthQuery.data,
              }}
              defaultOpenForm={vpsAvailableSlots > 0}
            />
          ) : activeMethod === 'ubuntu' && !isMT4 ? (
            (() => {
              const sq = (v: string) => `'${v.replace(/'/g, "'\\''")}'`
              const shortSlug = created.account_id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase() || '1'
              const containerName = `ila-mt5-${shortSlug}`
              const volumeName = `ila_mt5_${shortSlug}`
              const cleanServer = ubuntuServer.trim()
              const cleanLogin = ubuntuLogin.trim()
              const cleanPass = ubuntuPassword
              const readyToCopy = Boolean(cleanServer && cleanLogin && cleanPass)
              const buildCmd = (masked: boolean) =>
                [
                  `docker run -d --name ${containerName} --restart unless-stopped --memory 768m --shm-size 128m \\`,
                  `  -v ${volumeName}:/opt/mt5 \\`,
                  `  -e ILA_CONNECTOR_TOKEN=${sq(created.connector_token)} \\`,
                  `  -e ILA_MAGIC_NUMBER=${sq(String(created.magic_number))} \\`,
                  `  -e MT5_LOGIN=${sq(cleanLogin || 'NOMOR_LOGIN_MT5')} \\`,
                  `  -e MT5_PASSWORD=${masked ? "'••••••••'" : sq(cleanPass)} \\`,
                  `  -e MT5_SERVER=${sq(cleanServer || 'NAMA_SERVER_BROKER')} \\`,
                  `  favcreamyy/ila-mt5-runner:latest`,
                ].join('\n')
              const fullCmd = buildCmd(false)
              const previewCmd = buildCmd(true)

              return (
                <div className="space-y-3 rounded-xl border border-foreground/20 bg-secondary/20 p-3.5">
                  <div className="space-y-1">
                    <p className="font-semibold text-foreground">
                      Hubungkan MT5 di VPS Ubuntu / Linux (Docker)
                    </p>
                    <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                      Isi detail akun broker MT5 Anda di bawah, lalu salin 1 perintah untuk ditempel di
                      terminal SSH VPS Ubuntu. Token, EA, dan simbol broker (Standard/Cent) diatur otomatis.
                    </p>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="ubuntu-mt5-server">Server MT5 Broker</Label>
                      <Input
                        id="ubuntu-mt5-server"
                        placeholder="Contoh: Exness-MT5Real20 atau Exness-MT5Trial8"
                        value={ubuntuServer}
                        onChange={(e) => setUbuntuServer(e.target.value)}
                        autoComplete="off"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="ubuntu-mt5-login">Nomor Login MT5</Label>
                      <Input
                        id="ubuntu-mt5-login"
                        inputMode="numeric"
                        placeholder="Contoh: 12345678"
                        value={ubuntuLogin}
                        onChange={(e) => setUbuntuLogin(e.target.value.replace(/\s+/g, ''))}
                        autoComplete="off"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="ubuntu-mt5-password">Password Trading MT5</Label>
                      <div className="relative">
                        <Input
                          id="ubuntu-mt5-password"
                          type={showUbuntuPassword ? 'text' : 'password'}
                          placeholder="Password akun broker"
                          value={ubuntuPassword}
                          onChange={(e) => setUbuntuPassword(e.target.value)}
                          autoComplete="new-password"
                          className="pr-8"
                        />
                        <button
                          type="button"
                          onClick={() => setShowUbuntuPassword((v) => !v)}
                          aria-label={showUbuntuPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        >
                          {showUbuntuPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                    <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>
                      Password hanya dirakit di browser Anda untuk perintah Docker — tidak dikirim atau disimpan di server ILA.
                    </span>
                  </p>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-foreground">
                        Perintah siap tempel di SSH VPS Ubuntu
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!readyToCopy}
                        onClick={() => {
                          void navigator.clipboard.writeText(fullCmd)
                          setCopiedUbuntuCmd(true)
                          setTimeout(() => setCopiedUbuntuCmd(false), 2000)
                        }}
                      >
                        {copiedUbuntuCmd ? (
                          <>
                            <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-500" />
                            <span>Perintah Disalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="mr-1.5 h-3.5 w-3.5" />
                            <span>Salin Perintah Docker</span>
                          </>
                        )}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-lg border border-border bg-background p-2.5 font-mono text-[10.5px] leading-relaxed text-foreground">
                      {previewCmd}
                    </pre>
                    {!readyToCopy && (
                      <p className="text-[11px] text-muted-foreground">
                        Lengkapi Server, Nomor Login, dan Password MT5 terlebih dahulu untuk mengaktifkan tombol salin.
                      </p>
                    )}
                  </div>

                  <p className="text-[11px] text-muted-foreground">
                    Persyaratan minimum: <strong className="font-medium text-foreground">Ubuntu / Debian 64-bit (<code>amd64</code>)</strong>, minimal <strong className="font-medium text-foreground">1 GB RAM</strong> dan <strong className="font-medium text-foreground">5 GB ruang kosong</strong>.
                  </p>

                  <ol className="space-y-1.5 border-t border-border pt-2.5 text-[11px] text-muted-foreground">
                    <li>1. Masuk ke terminal SSH VPS Ubuntu Anda.</li>
                    <li>
                      2. Jika Docker belum terpasang, jalankan dulu sekali:{' '}
                      <code className="rounded bg-background px-1 py-0.5 text-foreground">
                        curl -fsSL https://get.docker.com | sh
                      </code>
                    </li>
                    <li>
                      3. Tempel perintah di atas lalu tekan <strong>Enter</strong>. Tunggu ~20 detik sampai status di bawah otomatis menjadi <strong>Terhubung</strong>.
                    </li>
                  </ol>
                </div>
              )
            })()
          ) : (
            <>
              {isDesktop ? (
                <div className="rounded-xl border border-foreground/20 bg-secondary/30 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      Hubungkan 1 Klik di ILA Desktop Windows
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Magic: #{created.magic_number}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-muted-foreground">
                    Deteksi {fullName} di PC ini, salin konektor dan preset akun, aktifkan{' '}
                    {autoTradeLabel}, lalu buka chart secara otomatis tanpa pengaturan manual.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    className="w-full sm:w-auto"
                    onClick={() => setOpenAutoModal(true)}
                  >
                    <Terminal className="mr-1.5 h-3.5 w-3.5" />
                    <span>Hubungkan Otomatis ke {shortName}</span>
                  </Button>
                </div>
              ) : (
                <div className="rounded-xl border border-foreground/20 bg-secondary/30 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      Disarankan: Hubungkan 1 Klik lewat ILA Desktop Windows
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Magic: #{created.magic_number}
                    </span>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                    Akun {shortName} Anda sudah tersimpan. Buka ILA Desktop di PC atau VPS Windows yang
                    menjalankan {shortName}, masuk dengan akun ILA Anda, lalu klik{' '}
                    <strong className="font-semibold text-foreground">Pasang Otomatis ke {shortName}</strong>{' '}
                    pada kartu akun ini.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="/api/v1/connectors/downloads/desktop-win"
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-foreground px-3 text-xs font-semibold text-background transition-opacity hover:opacity-90"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Unduh ILA Desktop Windows</span>
                    </a>
                    <a
                      href={publicSiteUrl('/bantuan/vps-windows')}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center justify-center rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                    >
                      Panduan VPS Windows
                    </a>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Persyaratan minimum: <strong className="font-medium text-foreground">Windows 10 / 11 (64-bit)</strong> atau{' '}
                    <strong className="font-medium text-foreground">Windows Server 2016 ke atas (64-bit)</strong>. Windows 7 dan 8 tidak didukung.
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowManualSteps((v) => !v)}
                className="flex items-center gap-1 text-[11.5px] font-semibold text-muted-foreground hover:text-foreground"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showManualSteps ? 'rotate-180' : ''}`}
                />
                <span>Atau atur manual di {shortName} PC / VPS Windows lain</span>
              </button>

              {showManualSteps && (
                <>
                  {/* Token & Tombol Unduh */}
                  <div className="rounded-xl border border-border bg-secondary/20 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">Token {shortName} EA, simpan sekarang</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        Magic: #{created.magic_number}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-[11px]">
                      <span className="truncate">{created.connector_token}</span>
                      <CopyChip value={created.connector_token} label="Salin" />
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <a
                        href={eaDownloadUrl}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-foreground px-3 py-2 text-xs font-semibold text-background transition-colors hover:bg-foreground/90"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Unduh File EA</span>
                      </a>
                      <a
                        href={accountApi.mt5SetDownloadUrl(created.account_id, created.connector_token)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-secondary"
                      >
                        <FileCode2 className="h-3.5 w-3.5" />
                        <span>Unduh Preset .set</span>
                      </a>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5">
                    <p className="font-semibold text-foreground">Langkah pengaturan di {shortName}</p>
                    <ol className="space-y-2 text-[11.5px] text-muted-foreground">
                      <li className="flex gap-2">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">
                          1
                        </span>
                        <span>
                          Di {shortName} buka File, Open Data Folder, {mqlDir}, lalu Experts. Tempel file EA di sana,
                          kemudian klik kanan Expert Advisors dan pilih Refresh.
                        </span>
                      </li>
                      <li className="flex gap-2">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">
                          2
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <span>
                            Buka Tools, Options, lalu tab Expert Advisors. Centang {allowAutoLabel}
                            {' '}dan Allow WebRequest, lalu tambahkan alamat berikut:
                          </span>
                          <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary/30 px-2 py-1 font-mono text-[11px] text-foreground">
                            <span className="truncate">{WEBREQUEST_URL}</span>
                            <CopyChip value={WEBREQUEST_URL} label="Salin URL" />
                          </div>
                        </div>
                      </li>
                      <li className="flex gap-2">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">
                          3
                        </span>
                        <span>
                          Tarik ILAConnector ke satu chart mana saja, buka tab Inputs, klik Load untuk
                          memilih file <code>.set</code> tadi, lalu klik OK. Satu chart sudah menangani
                          semua pair.
                        </span>
                      </li>
                    </ol>

                    <button
                      type="button"
                      onClick={() => setShowTroubleshoot((v) => !v)}
                      className="flex items-center gap-1 pt-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                    >
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showTroubleshoot ? 'rotate-180' : ''}`} />
                      <span>Jika belum tersambung</span>
                    </button>
                    {showTroubleshoot && (
                      <ul className="list-disc space-y-1 pl-4 text-[11px] text-muted-foreground">
                        <li>Pastikan tombol {autoTradeLabel} di toolbar atas {shortName} menyala hijau.</li>
                        <li>Jika muncul error 4014 di tab Experts, periksa lagi alamat <code>{WEBREQUEST_URL}</code> pada daftar Allow WebRequest.</li>
                        <li>Pastikan pair yang Anda pakai tampil di Market Watch {shortName}.</li>
                      </ul>
                    )}
                  </div>
                </>
              )}

              {isDesktop && (
                <Mt5OneClickModal
                  open={openAutoModal}
                  onClose={() => setOpenAutoModal(false)}
                  accountId={created.account_id}
                  accountLabel={label.trim() || shortName}
                  platform={platform}
                  initialToken={created.connector_token}
                  initialMagic={created.magic_number}
                  onConnected={() => {
                    setOpenAutoModal(false)
                    setStep(3)
                  }}
                />
              )}
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/20 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-foreground" />
              <span>
                {healthQuery.data?.managed_vps?.status === 'PROVISIONING' ||
                healthQuery.data?.managed_vps?.status === 'QUEUED'
                  ? 'Menyiapkan MT5 di VPS ILA... status diperbarui otomatis.'
                  : healthQuery.data?.managed_vps?.status === 'AUTH_FAILED' ||
                      healthQuery.data?.managed_vps?.status === 'INVALID_SERVER'
                    ? 'Login MT5 gagal. Perbaiki detail akun di atas untuk mencoba lagi.'
                    : `Menunggu sinyal koneksi pertama dari ${shortName}...`}
              </span>
            </div>
            <Button type="button" size="sm" variant="outline" className="w-full sm:w-auto" onClick={() => setStep(3)}>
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
                <span>{fullName} Terhubung!</span>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-[11.5px] sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">Server Broker</dt>
                  <dd className="font-semibold text-foreground">
                    {healthQuery.data.broker_server || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Login {shortName}</dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {healthQuery.data.broker_login_bound || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Saldo</dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {formatMoney(healthQuery.data.balance, healthQuery.data.currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Ping Broker</dt>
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
                <span>{shortName} belum tersambung</span>
              </div>
              <p className="text-muted-foreground">
                Anda bisa menutup jendela ini dan menyelesaikan koneksi nanti dari kartu akun.
                Begitu {shortName} aktif, status pada Dashboard dan kartu akun langsung berubah hijau.
              </p>
            </div>
          )}

          <div className="flex justify-between gap-2">
            {!isOnline && (
              <Button type="button" variant="outline" onClick={() => setStep(2)}>
                Kembali ke Pengaturan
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
