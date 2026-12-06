import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Check,
  Coins,
  Copy,
  ExternalLink,
  HelpCircle,
  KeyRound,
  Lock,
  MonitorSmartphone,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Alert, Badge, Button, Input, Label, Select } from '@/components/ui'
import { Mt5SetupWizard } from '@/features/accounts/components/Mt5SetupWizard'
import { accountApi, legalApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import { getAppPlatform, isNativeConnectorApp, openExternalSafe } from '@/lib/platform'
import { useCreateAccount } from '@/lib/queries'
import { canAutoExecute, canUseLocalConnector } from '@/lib/tier'
import { useIsMobile } from '@/lib/use-mobile-viewport'
import type { MarginMode, Tier } from '@/types/api'

type PlatformChoice = 'ctrader' | 'matchtrader' | 'mt5' | 'binance_futures'

const LEVERAGE_PRESETS = [1, 3, 5, 10, 20] as const

const matchTraderSchema = z.object({
  label: z.string().min(1, 'Nama akun wajib diisi').max(100, 'Maksimal 100 karakter'),
  token: z.string().min(20, 'Access token minimal 20 karakter'),
  mode: z.enum(['manual', 'auto']),
  risk_percent: z.coerce.number().min(0.1, 'Minimal 0,10%').max(5, 'Maksimal 5,00%'),
})

type MatchTraderFormValues = z.input<typeof matchTraderSchema>

const binanceSchema = z.object({
  label: z.string().min(1, 'Nama akun wajib diisi').max(60, 'Maksimal 60 karakter'),
  api_key: z.string().min(16, 'API Key minimal 16 karakter'),
  api_secret: z.string().min(16, 'API Secret minimal 16 karakter'),
  mode: z.enum(['manual', 'auto']),
  risk_percent: z.coerce.number().min(0.1, 'Minimal 0,10%').max(5, 'Maksimal 5,00%'),
  default_leverage: z.coerce
    .number()
    .int('Leverage harus bilangan bulat')
    .min(1, 'Minimal 1x')
    .max(50, 'Maksimal 50x'),
  margin_mode: z.enum(['isolated', 'cross']),
})

type BinanceFormValues = z.input<typeof binanceSchema>

const PLATFORM_TITLES: Record<PlatformChoice, { name: string; badge: string }> = {
  ctrader: { name: 'cTrader', badge: 'OAuth 1-Klik' },
  matchtrader: { name: 'Match-Trader', badge: 'Access Token' },
  mt5: { name: 'MetaTrader 5', badge: 'EA Lokal' },
  binance_futures: { name: 'Binance Futures', badge: 'Cloud · 24/7' },
}

/**
 * AccountForm memakai alur 2 langkah dalam 1 modal:
 * Step 1: Grid Card Picker terkelompok (Forex/CFD & Crypto Perpetual Futures).
 * Step 2: Detail & form penautan khusus platform terpilih.
 */
export function AccountForm({ tier, onDone }: { tier: Tier; onDone?: () => void }) {
  const isMobile = useIsMobile()
  const isAndroidApp = getAppPlatform() === 'android'
  const nativeApp = isNativeConnectorApp()
  const autoAllowed = canAutoExecute(tier)
  const connectorAllowed = canUseLocalConnector(tier)

  const [selected, setSelected] = useState<PlatformChoice | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [ctraderLoading, setCtraderLoading] = useState(false)
  const [showGuide, setShowGuide] = useState(() => !isMobile)
  const [copiedIP, setCopiedIP] = useState(false)

  const queryClient = useQueryClient()
  const legalQuery = useQuery({
    queryKey: ['me', 'legal'],
    queryFn: legalApi.me,
    staleTime: 60_000,
  })
  const cryptoConfigQuery = useQuery({
    queryKey: ['accounts', 'crypto-config'],
    queryFn: accountApi.cryptoConfig,
    staleTime: 5 * 60_000,
  })

  const isRiskAccepted = Boolean(
    legalQuery.data?.documents?.find((doc) => doc.slug === 'risk')?.accepted,
  )
  const [acceptRisk, setAcceptRisk] = useState(false)

  // Pengaturan default untuk cTrader OAuth
  const [ctraderMode, setCtraderMode] = useState<'manual' | 'auto'>('manual')
  const [ctraderRisk, setCtraderRisk] = useState<number>(0.5)

  const createAccount = useCreateAccount()

  const mtForm = useForm<MatchTraderFormValues>({
    resolver: zodResolver(matchTraderSchema),
    defaultValues: {
      label: '',
      token: '',
      mode: 'manual',
      risk_percent: 0.5,
    },
  })

  const binanceForm = useForm<BinanceFormValues>({
    resolver: zodResolver(binanceSchema),
    defaultValues: {
      label: 'Binance Futures',
      api_key: '',
      api_secret: '',
      mode: 'manual',
      risk_percent: 0.5,
      default_leverage: 5,
      margin_mode: 'isolated',
    },
  })

  const watchedLev = useWatch({
    control: binanceForm.control,
    name: 'default_leverage',
  })
  const watchedMarginMode = useWatch({
    control: binanceForm.control,
    name: 'margin_mode',
  })

  const selectPlatform = (choice: PlatformChoice) => {
    setSubmitError(null)
    setSelected(choice)
  }

  const goBackToPicker = () => {
    setSubmitError(null)
    setSelected(null)
  }

  const ensureRiskAccepted = async () => {
    if (!isRiskAccepted) {
      await legalApi.accept('risk', 0)
      queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
    }
  }

  const handleCopyIP = async (ip: string) => {
    if (!ip) return
    try {
      await navigator.clipboard.writeText(ip)
      setCopiedIP(true)
      window.setTimeout(() => setCopiedIP(false), 2000)
    } catch {
      // Abaikan bila izin clipboard tidak tersedia.
    }
  }

  // Alur 1: cTrader OAuth
  const handleConnectCTrader = async () => {
    setSubmitError(null)
    if (!acceptRisk) {
      setSubmitError('Centang persetujuan Disclaimer Risiko Trading sebelum menghubungkan akun.')
      return
    }
    setCtraderLoading(true)
    try {
      await ensureRiskAccepted()
      const res = await accountApi.ctraderAuthUrl()
      if (!res.auth_url) {
        throw new Error('Gagal mendapatkan tautan otorisasi cTrader dari server.')
      }
      sessionStorage.setItem(
        'ctrader_pending_settings',
        JSON.stringify({ mode: ctraderMode, risk_percent: ctraderRisk }),
      )
      window.location.href = res.auth_url
    } catch (err) {
      setCtraderLoading(false)
      setSubmitError(err instanceof Error ? err.message : 'Gagal menghubungkan ke cTrader.')
    }
  }

  // Alur 2: Match-Trader Token
  const onSubmitMatchTrader = mtForm.handleSubmit(async (values) => {
    setSubmitError(null)
    if (!acceptRisk) {
      setSubmitError('Centang persetujuan Disclaimer Risiko Trading sebelum menghubungkan akun.')
      return
    }
    const payload = {
      broker_type: 'matchtrader' as const,
      label: values.label,
      mode: autoAllowed ? values.mode : ('manual' as const),
      risk_percent: Number(values.risk_percent),
      is_dry_run: false,
      token: values.token,
      base_url: '',
    }
    try {
      await ensureRiskAccepted()
      await createAccount.mutateAsync(payload)
      mtForm.reset()
      onDone?.()
    } catch (error) {
      if (error instanceof ApiError && error.message.toLowerCase().includes('disclaimer risiko')) {
        try {
          await legalApi.accept('risk', 0)
          queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
          await createAccount.mutateAsync(payload)
          mtForm.reset()
          onDone?.()
          return
        } catch (retryErr) {
          setSubmitError(retryErr instanceof ApiError ? retryErr.message : 'Gagal menyimpan akun Match-Trader.')
          return
        }
      }
      setSubmitError(error instanceof ApiError ? error.message : 'Gagal menyimpan akun Match-Trader.')
    }
  })

  // Alur 3: Binance USD-M Futures (API Key + Auto-Audit)
  const onSubmitBinance = binanceForm.handleSubmit(async (values) => {
    setSubmitError(null)
    if (!acceptRisk) {
      setSubmitError('Centang persetujuan Disclaimer Risiko Trading sebelum menghubungkan akun.')
      return
    }
    const payload = {
      broker_type: 'binance_futures' as const,
      label: values.label.trim(),
      mode: autoAllowed ? values.mode : ('manual' as const),
      risk_percent: Number(values.risk_percent),
      is_dry_run: false,
      api_key: values.api_key.trim(),
      api_secret: values.api_secret.trim(),
      default_leverage: Number(values.default_leverage),
      margin_mode: values.margin_mode as MarginMode,
    }
    try {
      await ensureRiskAccepted()
      await createAccount.mutateAsync(payload)
      binanceForm.reset()
      onDone?.()
    } catch (error) {
      if (error instanceof ApiError && error.message.toLowerCase().includes('disclaimer risiko')) {
        try {
          await legalApi.accept('risk', 0)
          queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
          await createAccount.mutateAsync(payload)
          binanceForm.reset()
          onDone?.()
          return
        } catch (retryErr) {
          setSubmitError(
            retryErr instanceof ApiError ? retryErr.message : 'Gagal memverifikasi API Key Binance Futures.',
          )
          return
        }
      }
      setSubmitError(
        error instanceof ApiError ? error.message : 'Gagal memverifikasi API Key Binance Futures.',
      )
    }
  })

  const riskDisclaimerCheckbox = (
    <div className="rounded-xl border border-border/80 bg-secondary/15 p-3">
      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={acceptRisk}
          onChange={(e) => {
            setAcceptRisk(e.target.checked)
            if (e.target.checked) setSubmitError(null)
          }}
          className="mt-0.5 h-4 w-4 shrink-0 rounded accent-foreground"
        />
        <span className="text-[11.5px] leading-relaxed text-foreground">
          Saya memahami risiko trading dan menyetujui{' '}
          <a
            href="/legal/risk"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2 hover:text-primary"
            onClick={(e) => {
              e.stopPropagation()
              if (nativeApp) {
                e.preventDefault()
                openExternalSafe('/legal/risk')
              }
            }}
          >
            Disclaimer Risiko Trading
            <ExternalLink className="h-3 w-3" />
          </a>
          .
        </span>
      </label>
    </div>
  )

  // --- STEP 1: GRID CARD PROVIDER PICKER ---
  if (selected === null) {
    return (
      <div className="ui-step-enter space-y-5">
        {/* Grup 1: Forex, Gold & Indices */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11.5px] font-semibold uppercase tracking-wider text-muted-foreground">
              Forex, Gold &amp; Indices
            </h3>
            <span className="text-[11px] text-muted-foreground">Pasar Reguler</span>
          </div>
          <div className={`grid grid-cols-1 gap-2.5 ${isAndroidApp ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
            <ProviderCard
              icon={<Sparkles className="h-4 w-4" />}
              title="cTrader"
              subtitle="OAuth 1-klik via Spotware ID"
              onClick={() => selectPlatform('ctrader')}
            />
            <ProviderCard
              icon={<KeyRound className="h-4 w-4" />}
              title="Match-Trader"
              subtitle="Access Token terenkripsi"
              onClick={() => selectPlatform('matchtrader')}
            />
            {!isAndroidApp && (
              <ProviderCard
                icon={<MonitorSmartphone className="h-4 w-4" />}
                title="MetaTrader 5"
                subtitle="EA Lokal di terminal MT5"
                pill={
                  !connectorAllowed ? (
                    <span className="inline-flex items-center gap-0.5 rounded-md border border-border bg-secondary/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                      Ultimate
                    </span>
                  ) : undefined
                }
                onClick={() => selectPlatform('mt5')}
              />
            )}
          </div>
        </section>

        {/* Grup 2: Crypto Perpetual Futures */}
        <section className="space-y-2.5 border-t border-border/70 pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11.5px] font-semibold uppercase tracking-wider text-muted-foreground">
              Crypto Perpetual Futures
            </h3>
            <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-700 dark:text-sky-300">
              Cloud · 24/7
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <ProviderCard
              icon={<Coins className="h-4 w-4" />}
              title="Binance Futures"
              subtitle="API Key + IP Whitelist"
              pill={
                <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  USD-M
                </span>
              }
              onClick={() => selectPlatform('binance_futures')}
            />
            <ProviderCard
              icon={<Coins className="h-4 w-4" />}
              title="Bybit Futures"
              subtitle="V5 Linear Perpetual"
              pill={
                <span className="rounded-md border border-border bg-secondary/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  Segera
                </span>
              }
              disabled
            />
            <ProviderCard
              icon={<Coins className="h-4 w-4" />}
              title="OKX Futures"
              subtitle="V5 USDT-M Swap"
              pill={
                <span className="rounded-md border border-border bg-secondary/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  Segera
                </span>
              }
              disabled
            />
          </div>
        </section>
      </div>
    )
  }

  // --- STEP 2: DETAIL & FORM PENAUTAN PLATFORM TERPILIH ---
  const activeMeta = PLATFORM_TITLES[selected]
  const egressIP = cryptoConfigQuery.data?.egress_ip ?? ''
  const selectedLev = Number(watchedLev || 5)
  const selectedMarginMode = watchedMarginMode || 'isolated'

  return (
    <div key={selected} className="ui-step-enter space-y-4">
      {/* Bar Header Ringkas Kembali ke Picker */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-secondary/25 px-3 py-2">
        <button
          type="button"
          onClick={goBackToPicker}
          className="press inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Pilih platform lain</span>
        </button>
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-foreground">{activeMeta.name}</span>
          <Badge variant="outline" className="text-[10px]">
            {activeMeta.badge}
          </Badge>
        </div>
      </div>

      {submitError && <Alert variant="destructive">{submitError}</Alert>}

      {/* MT5 EA Wizard */}
      {selected === 'mt5' && <Mt5SetupWizard tier={tier} onDone={onDone} />}

      {/* cTrader OAuth */}
      {selected === 'ctrader' && (
        <div className="space-y-4 text-xs">
          <div className="space-y-1.5 rounded-xl border border-border bg-secondary/20 p-4">
            <div className="flex items-center gap-2 font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>Login dengan akun cTrader</span>
            </div>
            <p className="leading-relaxed text-muted-foreground">
              Masuk lewat halaman resmi cTrader untuk menyambungkan akun trading Anda. Kata sandi
              tetap berada di cTrader, dan seluruh akun di bawah ID tersebut langsung terbaca.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ctrader-mode">Mode Eksekusi Awal</Label>
              <Select
                id="ctrader-mode"
                value={autoAllowed ? ctraderMode : 'manual'}
                onChange={(e) => setCtraderMode(e.target.value as 'manual' | 'auto')}
                disabled={!autoAllowed}
              >
                <option value="manual">Manual, perlu konfirmasi</option>
                <option value="auto">Otomatis, langsung eksekusi</option>
              </Select>
              {!autoAllowed && (
                <p className="text-[11px] text-muted-foreground">Mode otomatis tersedia mulai paket Plus.</p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ctrader-risk">Risiko per Trade (%)</Label>
              <Input
                id="ctrader-risk"
                type="number"
                step="0.05"
                min="0.1"
                max="1"
                value={ctraderRisk}
                onChange={(e) => setCtraderRisk(Number(e.target.value))}
              />
              <p className="text-[11px] text-muted-foreground">Rentang aman: 0,10% sampai 1,00%.</p>
            </div>
          </div>

          {riskDisclaimerCheckbox}

          <div className="pt-1">
            <Button
              className="press w-full gap-2 font-semibold shadow-sm"
              size="lg"
              disabled={ctraderLoading}
              isLoading={ctraderLoading}
              onClick={handleConnectCTrader}
            >
              <span>Lanjutkan ke cTrader</span>
              <ExternalLink className="h-4 w-4" />
            </Button>
            <p className="mt-2 text-center text-[11px] text-muted-foreground">
              Anda akan dialihkan ke halaman login resmi cTrader.
            </p>
          </div>
        </div>
      )}

      {/* Match-Trader Token */}
      {selected === 'matchtrader' && (
        <form onSubmit={onSubmitMatchTrader} className="flex flex-col gap-3.5 text-xs" noValidate>
          <div className="space-y-2 rounded-xl border border-border bg-secondary/20 p-3.5">
            <button
              type="button"
              onClick={() => setShowGuide(!showGuide)}
              className="flex w-full items-center justify-between text-left font-semibold text-foreground hover:underline"
            >
              <span className="flex items-center gap-1.5">
                <HelpCircle className="h-3.5 w-3.5 text-foreground" />
                Cara ambil Access Token Match-Trader
              </span>
              <span className="text-[11px] font-normal text-muted-foreground">
                {showGuide ? 'Sembunyikan' : 'Lihat panduan'}
              </span>
            </button>

            {showGuide && (
              <ol className="list-decimal space-y-1 pl-4 pt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                <li>Buka web atau aplikasi Match-Trader dari broker Anda.</li>
                <li>Masuk ke menu Profil atau Pengaturan Akun di pojok kanan atas.</li>
                <li>Buka bagian API Access, lalu buat atau salin token Anda.</li>
                <li>Tempel token tersebut pada kolom di bawah ini.</li>
              </ol>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="label">Nama Akun</Label>
            <Input id="label" placeholder="Contoh: Akun Utama Match-Trader" {...mtForm.register('label')} />
            {mtForm.formState.errors.label && (
              <p className="text-[12px] text-destructive">{mtForm.formState.errors.label.message}</p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="token">Access Token</Label>
            <Input
              id="token"
              type="password"
              autoComplete="off"
              placeholder="Tempel token Match-Trader di sini"
              className="font-mono"
              {...mtForm.register('token')}
            />
            {mtForm.formState.errors.token && (
              <p className="text-[12px] text-destructive">{mtForm.formState.errors.token.message}</p>
            )}
            <p className="text-[11px] text-muted-foreground">
              Token disimpan terenkripsi dan tidak bisa dilihat ulang.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mode">Mode Eksekusi</Label>
              <Select id="mode" {...mtForm.register('mode')} disabled={!autoAllowed}>
                <option value="manual">Manual, perlu konfirmasi</option>
                <option value="auto">Otomatis, langsung eksekusi</option>
              </Select>
              {!autoAllowed && (
                <p className="text-[11px] text-muted-foreground">Mode otomatis tersedia mulai paket Plus.</p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="risk_percent">Risiko per Trade (%)</Label>
              <Input
                id="risk_percent"
                type="number"
                step="0.05"
                min="0.1"
                max="1"
                {...mtForm.register('risk_percent')}
              />
              {mtForm.formState.errors.risk_percent && (
                <p className="text-[12px] text-destructive">
                  {mtForm.formState.errors.risk_percent.message}
                </p>
              )}
            </div>
          </div>

          {riskDisclaimerCheckbox}

          <Button
            type="submit"
            size="lg"
            className="press mt-1 w-full"
            isLoading={mtForm.formState.isSubmitting}
          >
            Hubungkan Match-Trader
          </Button>
        </form>
      )}

      {/* Binance USD-M Futures (API Key + Static IP Whitelist + Auto-Audit) */}
      {selected === 'binance_futures' && (
        <form onSubmit={onSubmitBinance} className="flex flex-col gap-3.5 text-xs" noValidate>
          {/* Kotak Static IP Whitelist + Panduan 4 Langkah */}
          <div className="space-y-2.5 rounded-xl border border-border bg-secondary/20 p-3.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold text-foreground">Static IP Server (Wajib IP Whitelist)</p>
                <p className="text-[11px] text-muted-foreground">
                  Tempel alamat ini pada kolom <em>Restrict access to trusted IPs only</em> di Binance.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <code className="rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[12px] font-semibold tabular-nums text-foreground">
                  {egressIP || 'Belum dikonfigurasi'}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="press h-8 gap-1 px-2.5 text-[11px]"
                  disabled={!egressIP}
                  onClick={() => void handleCopyIP(egressIP)}
                >
                  {copiedIP ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Salin</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(!showGuide)}
              className="flex w-full items-center justify-between border-t border-border/60 pt-2 text-left font-semibold text-foreground hover:underline"
            >
              <span className="flex items-center gap-1.5">
                <HelpCircle className="h-3.5 w-3.5" />
                Checklist Izin API Key Binance (4 Langkah)
              </span>
              <span className="text-[11px] font-normal text-muted-foreground">
                {showGuide ? 'Sembunyikan' : 'Lihat panduan'}
              </span>
            </button>

            {showGuide && (
              <ol className="list-decimal space-y-1 pl-4 text-[11.5px] leading-relaxed text-muted-foreground">
                <li>
                  Buka <strong>Binance → API Management → Create API → System generated</strong>.
                </li>
                <li>
                  Pilih <strong>Restrict access to trusted IPs only</strong> lalu masukkan IP server di atas.
                </li>
                <li>
                  Centang <strong>HANYA Enable Reading</strong> dan <strong>Enable Futures</strong>.
                  Matikan <em>Withdrawals</em> &amp; <em>Universal/Internal Transfer</em>.
                </li>
                <li>
                  Pastikan akun Binance USD-M Futures Anda memakai <strong>One-Way Mode</strong> (bukan Hedge Mode).
                </li>
              </ol>
            )}

            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>Sistem otomatis menolak API Key jika izin Withdraw atau Transfer masih aktif.</span>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="binance-label">Nama Akun</Label>
            <Input
              id="binance-label"
              placeholder="Contoh: Binance Futures Utama"
              {...binanceForm.register('label')}
            />
            {binanceForm.formState.errors.label && (
              <p className="text-[12px] text-destructive">
                {binanceForm.formState.errors.label.message}
              </p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="binance-api-key">API Key</Label>
              <Input
                id="binance-api-key"
                type="password"
                autoComplete="off"
                placeholder="Tempel API Key Binance"
                className="font-mono"
                {...binanceForm.register('api_key')}
              />
              {binanceForm.formState.errors.api_key && (
                <p className="text-[12px] text-destructive">
                  {binanceForm.formState.errors.api_key.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="binance-api-secret">API Secret</Label>
              <Input
                id="binance-api-secret"
                type="password"
                autoComplete="off"
                placeholder="Tempel API Secret Binance"
                className="font-mono"
                {...binanceForm.register('api_secret')}
              />
              {binanceForm.formState.errors.api_secret && (
                <p className="text-[12px] text-destructive">
                  {binanceForm.formState.errors.api_secret.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="binance-mode">Mode Eksekusi</Label>
              <Select id="binance-mode" {...binanceForm.register('mode')} disabled={!autoAllowed}>
                <option value="manual">Manual, perlu konfirmasi</option>
                <option value="auto">Otomatis, langsung eksekusi</option>
              </Select>
              {!autoAllowed && (
                <p className="text-[11px] text-muted-foreground">Mode otomatis tersedia mulai paket Plus.</p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="binance-risk">Risiko per Trade (% Ekuitas)</Label>
              <Input
                id="binance-risk"
                type="number"
                step="0.05"
                min="0.1"
                max="1"
                {...binanceForm.register('risk_percent')}
              />
              {binanceForm.formState.errors.risk_percent && (
                <p className="text-[12px] text-destructive">
                  {binanceForm.formState.errors.risk_percent.message}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                Ukuran posisi dihitung otomatis dari % ekuitas (tanpa fixed lot).
              </p>
            </div>
          </div>

          {/* Leverage & Margin Mode */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="binance-leverage">Default Leverage (1x – 50x)</Label>
              <div className="flex flex-wrap items-center gap-1.5">
                {LEVERAGE_PRESETS.map((preset) => {
                  const active = selectedLev === preset
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => binanceForm.setValue('default_leverage', preset, { shouldValidate: true })}
                      className={`press rounded-md border px-2 py-1 text-[11px] font-semibold tabular-nums ${
                        active
                          ? 'border-foreground bg-foreground text-background'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {preset}x
                    </button>
                  )
                })}
                <Input
                  id="binance-leverage"
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  className="h-7 w-16 px-2 text-center text-xs tabular-nums"
                  {...binanceForm.register('default_leverage')}
                />
              </div>
              {binanceForm.formState.errors.default_leverage && (
                <p className="text-[12px] text-destructive">
                  {binanceForm.formState.errors.default_leverage.message}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                Leverage otomatis diturunkan bila jarak SL melebihi batas aman likuidasi.
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>Margin Mode</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {(['isolated', 'cross'] as const).map((mm) => {
                  const active = selectedMarginMode === mm
                  return (
                    <button
                      key={mm}
                      type="button"
                      onClick={() => binanceForm.setValue('margin_mode', mm)}
                      className={`press rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                        active
                          ? 'border-foreground bg-foreground text-background'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {mm === 'isolated' ? 'Isolated (Aman)' : 'Cross'}
                    </button>
                  )
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Bot melewati sinyal jika ada posisi manual terbuka pada pair yang sama.
              </p>
            </div>
          </div>

          {riskDisclaimerCheckbox}

          <Button
            type="submit"
            size="lg"
            className="press mt-1 w-full font-semibold"
            isLoading={binanceForm.formState.isSubmitting}
          >
            Verifikasi &amp; Hubungkan Binance Futures
          </Button>
        </form>
      )}
    </div>
  )
}

function ProviderCard({
  icon,
  title,
  subtitle,
  pill,
  disabled = false,
  onClick,
}: {
  icon: React.ReactNode
  title: string
  subtitle: string
  pill?: React.ReactNode
  disabled?: boolean
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      className={`group flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        disabled
          ? 'cursor-not-allowed opacity-55'
          : 'hover-lift press cursor-pointer hover:border-foreground/40'
      }`}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-border/80 bg-secondary/40 text-foreground">
          {icon}
        </span>
        {pill}
      </div>
      <div className="min-w-0 space-y-0.5">
        <p className="truncate text-[13px] font-semibold text-foreground">{title}</p>
        <p className="line-clamp-1 text-[11px] text-muted-foreground">{subtitle}</p>
      </div>
    </button>
  )
}
