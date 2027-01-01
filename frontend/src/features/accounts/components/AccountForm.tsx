import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Lock,
} from 'lucide-react'
import { Alert, Button, Input, Label, Select } from '@/components/ui'
import { BrokerLogo } from '@/features/accounts/components/BrokerLogo'
import { Mt5SetupWizard } from '@/features/accounts/components/Mt5SetupWizard'
import { accountApi, legalApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import {
  getAppPlatform,
  isNativeConnectorApp,
  openExternalSafe,
  publicSiteUrl,
  resolveAppBasename,
} from '@/lib/platform'
import { useCreateAccount } from '@/lib/queries'
import { canAutoExecute, canUseLocalConnector } from '@/lib/tier'
import { useIsMobile } from '@/lib/use-mobile-viewport'
import type { MarginMode, Tier } from '@/types/api'

type CryptoBrokerChoice = 'binance_futures' | 'bybit_futures' | 'okx_futures'
type PlatformChoice = 'ctrader' | 'matchtrader' | 'mt5' | 'mt4' | CryptoBrokerChoice

const LEVERAGE_PRESETS = [1, 3, 5, 10, 20] as const

function isCryptoChoice(choice: PlatformChoice | null): choice is CryptoBrokerChoice {
  return choice === 'binance_futures' || choice === 'bybit_futures' || choice === 'okx_futures'
}

const matchTraderSchema = z.object({
  label: z.string().min(1, 'Nama akun wajib diisi').max(100, 'Maksimal 100 karakter'),
  token: z.string().min(20, 'Access token minimal 20 karakter'),
  mode: z.enum(['manual', 'auto']),
  risk_percent: z.coerce.number().min(0.1, 'Minimal 0,10%').max(5, 'Maksimal 5,00%'),
})

type MatchTraderFormValues = z.input<typeof matchTraderSchema>

const cryptoSchema = z.object({
  label: z.string().min(1, 'Nama akun wajib diisi').max(60, 'Maksimal 60 karakter'),
  api_key: z.string().min(16, 'API Key minimal 16 karakter'),
  api_secret: z.string().min(16, 'API Secret minimal 16 karakter'),
  passphrase: z.string().max(128, 'Maksimal 128 karakter').optional(),
  mode: z.enum(['manual', 'auto']),
  risk_percent: z.coerce.number().min(0.1, 'Minimal 0,10%').max(5, 'Maksimal 5,00%'),
  default_leverage: z.coerce
    .number()
    .int('Leverage harus bilangan bulat')
    .min(1, 'Minimal 1x')
    .max(50, 'Maksimal 50x'),
  margin_mode: z.enum(['isolated', 'cross']),
})

type CryptoFormValues = z.input<typeof cryptoSchema>

const PLATFORM_NAMES: Record<PlatformChoice, string> = {
  ctrader: 'cTrader',
  matchtrader: 'Match-Trader',
  mt5: 'MetaTrader 5',
  mt4: 'MetaTrader 4',
  binance_futures: 'Binance Futures',
  bybit_futures: 'Bybit Futures',
  okx_futures: 'OKX Futures',
}

const PLATFORM_SHORT_NAMES: Record<PlatformChoice, string> = {
  ctrader: 'cTrader',
  matchtrader: 'Match-Trader',
  mt5: 'MetaTrader 5',
  mt4: 'MetaTrader 4',
  binance_futures: 'Binance',
  bybit_futures: 'Bybit',
  okx_futures: 'OKX',
}

type GuideStep = {
  title: string
  detail: string
}

const CRYPTO_EXCHANGE_META: Record<
  CryptoBrokerChoice,
  {
    name: string
    placeholderLabel: string
    ipFieldHint: string
    requiresPassphrase: boolean
    steps: GuideStep[]
  }
> = {
  binance_futures: {
    name: 'Binance Futures',
    placeholderLabel: 'Contoh: Binance Utama',
    ipFieldHint: 'Tempel pada kolom Restrict access to trusted IPs only di Binance.',
    requiresPassphrase: false,
    steps: [
      {
        title: 'Buat API Key baru',
        detail: 'Buka API Management di Binance, pilih Create API lalu System generated.',
      },
      {
        title: 'Batasi akses IP',
        detail: 'Pilih Restrict access to trusted IPs only dan tempel IP server di atas.',
      },
      {
        title: 'Atur izin akses',
        detail: 'Centang hanya Enable Reading dan Enable Futures. Biarkan Withdraw & Transfer mati.',
      },
      {
        title: 'Pastikan One-Way Mode',
        detail: 'Gunakan Position Mode One-Way pada pengaturan USD-M Futures (bukan Hedge Mode).',
      },
    ],
  },
  bybit_futures: {
    name: 'Bybit Futures',
    placeholderLabel: 'Contoh: Bybit Utama',
    ipFieldHint: 'Tempel pada kolom Only IPs with permissions granted di Bybit.',
    requiresPassphrase: false,
    steps: [
      {
        title: 'Buat API Key baru',
        detail: 'Buka API Management di Bybit, pilih System-generated API Keys dengan akses Read-Write.',
      },
      {
        title: 'Batasi akses IP',
        detail: 'Pilih Only IPs with permissions granted dan tempel IP server di atas.',
      },
      {
        title: 'Atur izin akses',
        detail: 'Centang hanya Contract Trade (Orders & Positions). Biarkan Withdraw & Transfer mati.',
      },
      {
        title: 'Pastikan One-Way Mode',
        detail: 'Gunakan One-Way Mode pada pengaturan kontrak Linear Perpetual Anda.',
      },
    ],
  },
  okx_futures: {
    name: 'OKX Futures',
    placeholderLabel: 'Contoh: OKX Utama',
    ipFieldHint: 'Tempel pada kolom IP address allowlist di OKX.',
    requiresPassphrase: true,
    steps: [
      {
        title: 'Buat V5 API Key & Passphrase',
        detail: 'Buka menu API di OKX, pilih API Trading lalu buat Passphrase khusus untuk kunci ini.',
      },
      {
        title: 'Batasi akses IP',
        detail: 'Tempel IP server di atas pada kolom IP address allowlist.',
      },
      {
        title: 'Atur izin akses',
        detail: 'Centang hanya Read dan Trade. Biarkan izin Withdraw tetap nonaktif.',
      },
      {
        title: 'Pastikan Margin & One-Way Mode',
        detail: 'Gunakan mode Single/Multi-currency Margin (bukan Simple) dengan Position Mode One-Way.',
      },
    ],
  },
}

const MATCHTRADER_STEPS: GuideStep[] = [
  {
    title: 'Masuk ke Match-Trader',
    detail: 'Buka web atau aplikasi Match-Trader dari broker Anda.',
  },
  {
    title: 'Buka menu API Access',
    detail:
      'Masuk ke Profil atau Pengaturan Akun di pojok kanan atas, lalu pilih API Access. Tidak semua broker atau Prop Firm membuka fitur ini. Hubungi layanan broker jika menu tidak tersedia.',
  },
  {
    title: 'Salin Access Token',
    detail: 'Buat atau salin token Anda, lalu tempel pada kolom di bawah ini.',
  },
]

/**
 * AccountForm memakai alur 2 langkah di dalam 1 modal:
 * Step 1: Grid kartu logo broker (nama tampil saat hover/focus).
 * Step 2: Form & panduan penautan khusus platform terpilih.
 */
export function AccountForm({
  tier,
  onDone,
  onPlatformChange,
}: {
  tier: Tier
  onDone?: () => void
  onPlatformChange?: (platformName: string | null) => void
}) {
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

  const [ctraderMode, setCtraderMode] = useState<'manual' | 'auto'>('manual')
  const [ctraderRisk, setCtraderRisk] = useState<number>(0.5)
  const [useCtraderByo, setUseCtraderByo] = useState(false)
  const [ctraderClientId, setCtraderClientId] = useState('')
  const [ctraderClientSecret, setCtraderClientSecret] = useState('')
  const [copiedRedirect, setCopiedRedirect] = useState(false)

  const ctraderRedirectQuery = useQuery({
    queryKey: ['accounts', 'ctrader-redirect-uri'],
    queryFn: () => accountApi.ctraderAuthUrl(),
    enabled: selected === 'ctrader' && useCtraderByo,
    staleTime: 10 * 60_000,
    retry: false,
  })
  const ctraderRedirectUri =
    ctraderRedirectQuery.data?.redirect_uri ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}${resolveAppBasename() === '/' ? '' : '/app'}/akun`
      : 'https://app.ilatrading.com/akun')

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

  const cryptoForm = useForm<CryptoFormValues>({
    resolver: zodResolver(cryptoSchema),
    defaultValues: {
      label: 'Binance Futures',
      api_key: '',
      api_secret: '',
      passphrase: '',
      mode: 'manual',
      risk_percent: 0.5,
      default_leverage: 5,
      margin_mode: 'isolated',
    },
  })

  const watchedLev = useWatch({
    control: cryptoForm.control,
    name: 'default_leverage',
  })
  const watchedMarginMode = useWatch({
    control: cryptoForm.control,
    name: 'margin_mode',
  })

  const selectPlatform = (choice: PlatformChoice) => {
    setSubmitError(null)
    if (isCryptoChoice(choice)) {
      cryptoForm.reset({
        label: CRYPTO_EXCHANGE_META[choice].name,
        api_key: '',
        api_secret: '',
        passphrase: '',
        mode: 'manual',
        risk_percent: 0.5,
        default_leverage: cryptoConfigQuery.data?.default_leverage ?? 5,
        margin_mode: 'isolated',
      })
    }
    setSelected(choice)
    onPlatformChange?.(PLATFORM_NAMES[choice])
  }

  const goBackToPicker = () => {
    setSubmitError(null)
    setSelected(null)
    onPlatformChange?.(null)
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

  const handleCopyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(ctraderRedirectUri)
      setCopiedRedirect(true)
      window.setTimeout(() => setCopiedRedirect(false), 2000)
    } catch {
      // Abaikan bila izin clipboard tidak tersedia.
    }
  }

  // Alur 1: cTrader OAuth (standar atau BYO Open API)
  const handleConnectCTrader = async () => {
    setSubmitError(null)
    if (!acceptRisk) {
      setSubmitError('Centang persetujuan Disclaimer Risiko Trading sebelum menghubungkan akun.')
      return
    }
    const byoId = ctraderClientId.trim()
    const byoSecret = ctraderClientSecret.trim()
    if (useCtraderByo && (!byoId || !byoSecret)) {
      setSubmitError('Isi Client ID dan Client Secret Open API Anda sebelum melanjutkan.')
      return
    }
    setCtraderLoading(true)
    try {
      await ensureRiskAccepted()
      const res = await accountApi.ctraderAuthUrl(useCtraderByo ? byoId : undefined)
      if (!res?.auth_url) {
        throw new Error('Gagal mendapatkan tautan otorisasi cTrader dari server.')
      }
      sessionStorage.setItem(
        'ctrader_pending_settings',
        JSON.stringify({
          mode: autoAllowed ? ctraderMode : 'manual',
          risk_percent: ctraderRisk,
          ...(useCtraderByo ? { client_id: byoId, client_secret: byoSecret } : {}),
        }),
      )
      window.location.href = res.auth_url
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Gagal menghubungkan ke cTrader.')
      setCtraderLoading(false)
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
          setSubmitError(
            retryErr instanceof ApiError ? retryErr.message : 'Gagal menyimpan akun Match-Trader.',
          )
          return
        }
      }
      setSubmitError(error instanceof ApiError ? error.message : 'Gagal menyimpan akun Match-Trader.')
    }
  })

  // Alur 3: Crypto Perpetual Futures (Binance / Bybit / OKX)
  const onSubmitCrypto = cryptoForm.handleSubmit(async (values) => {
    if (!isCryptoChoice(selected)) return
    const meta = CRYPTO_EXCHANGE_META[selected]
    setSubmitError(null)
    if (meta.requiresPassphrase && !(values.passphrase ?? '').trim()) {
      cryptoForm.setError('passphrase', { message: 'Passphrase OKX wajib diisi' })
      return
    }
    if (!acceptRisk) {
      setSubmitError('Centang persetujuan Disclaimer Risiko Trading sebelum menghubungkan akun.')
      return
    }
    const payload = {
      broker_type: selected,
      label: values.label.trim(),
      mode: autoAllowed ? values.mode : ('manual' as const),
      risk_percent: Number(values.risk_percent),
      is_dry_run: false,
      api_key: values.api_key.trim(),
      api_secret: values.api_secret.trim(),
      ...(meta.requiresPassphrase ? { passphrase: (values.passphrase ?? '').trim() } : {}),
      default_leverage: Number(values.default_leverage),
      margin_mode: values.margin_mode as MarginMode,
    }
    try {
      await ensureRiskAccepted()
      await createAccount.mutateAsync(payload)
      cryptoForm.reset()
      onDone?.()
    } catch (error) {
      if (error instanceof ApiError && error.message.toLowerCase().includes('disclaimer risiko')) {
        try {
          await legalApi.accept('risk', 0)
          queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
          await createAccount.mutateAsync(payload)
          cryptoForm.reset()
          onDone?.()
          return
        } catch (retryErr) {
          setSubmitError(
            retryErr instanceof ApiError
              ? retryErr.message
              : `Gagal memverifikasi API Key ${meta.name}.`,
          )
          return
        }
      }
      setSubmitError(
        error instanceof ApiError ? error.message : `Gagal memverifikasi API Key ${meta.name}.`,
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
            href={publicSiteUrl('/legal/risk')}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2 hover:text-primary"
            onClick={(e) => {
              e.stopPropagation()
              if (nativeApp) {
                e.preventDefault()
                openExternalSafe(publicSiteUrl('/legal/risk'))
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

  // --- STEP 1: GRID LOGO PICKER ---
  if (selected === null) {
    return (
      <div className="ui-step-enter space-y-5">
        <section className="space-y-2.5">
          <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Forex, Gold &amp; Indices
          </h3>
          <div className={`grid gap-2 sm:gap-2.5 ${isAndroidApp ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
            <ProviderCard
              platform="ctrader"
              name={PLATFORM_NAMES.ctrader}
              shortName={PLATFORM_SHORT_NAMES.ctrader}
              onClick={() => selectPlatform('ctrader')}
            />
            <ProviderCard
              platform="matchtrader"
              name={PLATFORM_NAMES.matchtrader}
              shortName={PLATFORM_SHORT_NAMES.matchtrader}
              onClick={() => selectPlatform('matchtrader')}
            />
            {!isAndroidApp && (
              <>
                <ProviderCard
                  platform="mt5"
                  name={PLATFORM_NAMES.mt5}
                  shortName={PLATFORM_SHORT_NAMES.mt5}
                  locked={!connectorAllowed}
                  onClick={() => selectPlatform('mt5')}
                />
                <ProviderCard
                  platform="mt4"
                  name={PLATFORM_NAMES.mt4}
                  shortName={PLATFORM_SHORT_NAMES.mt4}
                  locked={!connectorAllowed}
                  onClick={() => selectPlatform('mt4')}
                />
              </>
            )}
          </div>
        </section>

        <section className="space-y-2.5 border-t border-border/60 pt-4">
          <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Crypto Perpetual Futures
          </h3>
          <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
            {(['binance_futures', 'bybit_futures', 'okx_futures'] as const).map((exType) => {
              const serverOption = cryptoConfigQuery.data?.exchanges?.find(
                (ex) => ex.broker_type === exType,
              )
              const enabled = serverOption ? serverOption.enabled : true
              return (
                <ProviderCard
                  key={exType}
                  platform={exType}
                  name={PLATFORM_NAMES[exType]}
                  shortName={PLATFORM_SHORT_NAMES[exType]}
                  disabled={!enabled}
                  onClick={enabled ? () => selectPlatform(exType) : undefined}
                />
              )
            })}
          </div>
        </section>
      </div>
    )
  }

  // --- STEP 2: DETAIL & FORM PENAUTAN PLATFORM TERPILIH ---
  const egressIP = cryptoConfigQuery.data?.egress_ip ?? ''
  const selectedLev = Number(watchedLev || 5)
  const selectedMarginMode = watchedMarginMode || 'isolated'

  return (
    <div key={selected} className="ui-step-enter space-y-4">
      <button
        type="button"
        onClick={goBackToPicker}
        className="press -ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Pilih platform lain</span>
      </button>

      {submitError && <Alert variant="destructive">{submitError}</Alert>}

      {/* MetaTrader 5 / MetaTrader 4 */}
      {selected === 'mt5' && <Mt5SetupWizard platform="mt5" tier={tier} onDone={onDone} />}
      {selected === 'mt4' && <Mt5SetupWizard platform="mt4" tier={tier} onDone={onDone} />}

      {/* cTrader */}
      {selected === 'ctrader' && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-border/80 bg-secondary/20 p-4">
            <p className="font-semibold text-foreground">Otorisasi langsung via cTrader ID</p>
            <p className="mt-1 leading-relaxed text-muted-foreground">
              Anda akan diarahkan ke halaman resmi cTrader untuk menyetujui akses. Kata sandi tetap
              berada di cTrader dan seluruh akun di bawah cTrader ID Anda akan tersambung otomatis.
            </p>
            <p className="mt-1.5 leading-relaxed text-muted-foreground">
              Pastikan broker atau Prop Firm Anda mendukung akses cTrader Open API.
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
                <p className="text-[11px] text-muted-foreground">
                  Mode otomatis tersedia mulai paket Plus.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ctrader-risk">Risiko per Trade (%)</Label>
              <Input
                id="ctrader-risk"
                type="number"
                step="0.05"
                min="0.1"
                max="5"
                value={ctraderRisk}
                onChange={(e) => setCtraderRisk(Number(e.target.value))}
              />
              <p className="text-[11px] text-muted-foreground">Rentang aman: 0,10% sampai 1,00%.</p>
            </div>
          </div>

          <div className="rounded-xl border border-border/80 bg-secondary/15 p-3.5 space-y-3">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={useCtraderByo}
                onChange={(e) => {
                  setUseCtraderByo(e.target.checked)
                  setSubmitError(null)
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-foreground"
              />
              <span className="space-y-0.5">
                <span className="block font-semibold text-foreground">
                  Gunakan Open API milik sendiri
                </span>
                <span className="block text-[11px] leading-relaxed text-muted-foreground">
                  Disarankan untuk akun Prop Firm. Memisahkan App ID Anda dari pengguna lain untuk
                  mengurangi risiko deteksi group copy trading.
                </span>
              </span>
            </label>

            {useCtraderByo && (
              <div className="space-y-3 border-t border-border/70 pt-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-foreground">
                      Redirect URI untuk portal openapi.ctrader.com
                    </span>
                    <a
                      href={publicSiteUrl('/bantuan/akun-broker/ctrader')}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-foreground underline underline-offset-2"
                    >
                      <span>Panduan daftar</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[11px]">
                    <span className="truncate">{ctraderRedirectUri}</span>
                    <button
                      type="button"
                      onClick={handleCopyRedirect}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-secondary/60 px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary"
                    >
                      {copiedRedirect ? (
                        <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{copiedRedirect ? 'Tersalin' : 'Salin'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="ctrader-byo-client-id">Client ID</Label>
                    <Input
                      id="ctrader-byo-client-id"
                      autoComplete="off"
                      placeholder="Tempel Client ID aplikasi Anda"
                      className="font-mono"
                      value={ctraderClientId}
                      onChange={(e) => setCtraderClientId(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="ctrader-byo-client-secret">Client Secret</Label>
                    <Input
                      id="ctrader-byo-client-secret"
                      type="password"
                      autoComplete="off"
                      placeholder="Tempel Client Secret aplikasi Anda"
                      className="font-mono"
                      value={ctraderClientSecret}
                      onChange={(e) => setCtraderClientSecret(e.target.value)}
                    />
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Client Secret dikirim saat otorisasi dan disimpan terenkripsi. Redirect URI yang
                  sama dapat dipakai oleh setiap pengguna tanpa konflik.
                </p>
              </div>
            )}
          </div>

          {riskDisclaimerCheckbox}

          <div className="pt-1">
            <Button
              type="button"
              size="lg"
              className="press w-full font-semibold"
              isLoading={ctraderLoading}
              onClick={handleConnectCTrader}
            >
              {useCtraderByo ? 'Lanjutkan ke cTrader · Open API Sendiri' : 'Lanjutkan ke cTrader'}
            </Button>
          </div>
        </div>
      )}

      {/* Match-Trader */}
      {selected === 'matchtrader' && (
        <form onSubmit={onSubmitMatchTrader} className="flex flex-col gap-3.5 text-xs" noValidate>
          <GuideAccordion
            title="Cara mengambil Access Token"
            open={showGuide}
            onToggle={() => setShowGuide(!showGuide)}
            steps={MATCHTRADER_STEPS}
          />

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="label">Nama Akun</Label>
            <Input
              id="label"
              placeholder="Contoh: Akun Utama Match-Trader"
              {...mtForm.register('label')}
            />
            {mtForm.formState.errors.label && (
              <p className="text-[12px] text-destructive">
                {mtForm.formState.errors.label.message}
              </p>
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
              <p className="text-[12px] text-destructive">
                {mtForm.formState.errors.token.message}
              </p>
            )}
            <p className="text-[11px] text-muted-foreground">
              Token disimpan terenkripsi dan tidak dapat dilihat ulang.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mode">Mode Eksekusi</Label>
              <Select
                id="mode"
                value={autoAllowed ? mtForm.watch('mode') : 'manual'}
                onChange={(e) =>
                  mtForm.setValue('mode', e.target.value as 'manual' | 'auto', {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
                disabled={!autoAllowed}
              >
                <option value="manual">Manual, perlu konfirmasi</option>
                <option value="auto">Otomatis, langsung eksekusi</option>
              </Select>
              {!autoAllowed && (
                <p className="text-[11px] text-muted-foreground">
                  Mode otomatis tersedia mulai paket Plus.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="risk_percent">Risiko per Trade (%)</Label>
              <Input
                id="risk_percent"
                type="number"
                step="0.05"
                min="0.1"
                max="5"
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
            className="press mt-1 w-full font-semibold"
            isLoading={mtForm.formState.isSubmitting}
          >
            Hubungkan Match-Trader
          </Button>
        </form>
      )}

      {/* Crypto Perpetual Futures (Binance / Bybit / OKX) */}
      {isCryptoChoice(selected) &&
        (() => {
          const cryptoMeta = CRYPTO_EXCHANGE_META[selected]
          return (
            <form onSubmit={onSubmitCrypto} className="flex flex-col gap-3.5 text-xs" noValidate>
              {/* IP Whitelist + Panduan Langkah Terstruktur */}
              <div className="overflow-hidden rounded-xl border border-border/80 bg-secondary/20">
                <div className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <p className="font-semibold text-foreground">IP Server (Whitelist)</p>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {cryptoMeta.ipFieldHint}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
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

                <div className="border-t border-border/60 px-3.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => setShowGuide(!showGuide)}
                    aria-expanded={showGuide}
                    className="flex w-full items-center justify-between text-left text-[11.5px] font-medium text-foreground focus-visible:outline-none focus-visible:underline"
                  >
                    <span>Panduan pengaturan API</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-muted-foreground transition-transform duration-150 ${
                        showGuide ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {showGuide && (
                    <ol className="mt-3 space-y-2.5">
                      {cryptoMeta.steps.map((step, index) => (
                        <li key={step.title} className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-background text-[10.5px] font-semibold tabular-nums text-foreground">
                            {index + 1}
                          </span>
                          <div className="space-y-0.5 leading-relaxed">
                            <p className="text-[11.5px] font-medium text-foreground">{step.title}</p>
                            <p className="text-[11px] text-muted-foreground">{step.detail}</p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="crypto-label">Nama Akun</Label>
                <Input
                  id="crypto-label"
                  placeholder={cryptoMeta.placeholderLabel}
                  {...cryptoForm.register('label')}
                />
                {cryptoForm.formState.errors.label && (
                  <p className="text-[12px] text-destructive">
                    {cryptoForm.formState.errors.label.message}
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="crypto-api-key">API Key</Label>
                  <Input
                    id="crypto-api-key"
                    type="password"
                    autoComplete="off"
                    placeholder={`Tempel API Key ${cryptoMeta.name}`}
                    className="font-mono"
                    {...cryptoForm.register('api_key')}
                  />
                  {cryptoForm.formState.errors.api_key && (
                    <p className="text-[12px] text-destructive">
                      {cryptoForm.formState.errors.api_key.message}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="crypto-api-secret">API Secret</Label>
                  <Input
                    id="crypto-api-secret"
                    type="password"
                    autoComplete="off"
                    placeholder={`Tempel API Secret ${cryptoMeta.name}`}
                    className="font-mono"
                    {...cryptoForm.register('api_secret')}
                  />
                  {cryptoForm.formState.errors.api_secret && (
                    <p className="text-[12px] text-destructive">
                      {cryptoForm.formState.errors.api_secret.message}
                    </p>
                  )}
                </div>
              </div>

              {cryptoMeta.requiresPassphrase && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="crypto-passphrase">API Passphrase</Label>
                  <Input
                    id="crypto-passphrase"
                    type="password"
                    autoComplete="off"
                    placeholder="Passphrase yang dibuat saat membuat API Key OKX"
                    className="font-mono"
                    {...cryptoForm.register('passphrase')}
                  />
                  {cryptoForm.formState.errors.passphrase && (
                    <p className="text-[12px] text-destructive">
                      {cryptoForm.formState.errors.passphrase.message}
                    </p>
                  )}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="crypto-mode">Mode Eksekusi</Label>
                  <Select
                    id="crypto-mode"
                    value={autoAllowed ? cryptoForm.watch('mode') : 'manual'}
                    onChange={(e) =>
                      cryptoForm.setValue('mode', e.target.value as 'manual' | 'auto', {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                    disabled={!autoAllowed}
                  >
                    <option value="manual">Manual, perlu konfirmasi</option>
                    <option value="auto">Otomatis, langsung eksekusi</option>
                  </Select>
                  {!autoAllowed && (
                    <p className="text-[11px] text-muted-foreground">
                      Mode otomatis tersedia mulai paket Plus.
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="crypto-risk">Risiko per Trade (% Ekuitas)</Label>
                  <Input
                    id="crypto-risk"
                    type="number"
                    step="0.05"
                    min="0.1"
                    max="5"
                    {...cryptoForm.register('risk_percent')}
                  />
                  {cryptoForm.formState.errors.risk_percent && (
                    <p className="text-[12px] text-destructive">
                      {cryptoForm.formState.errors.risk_percent.message}
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    Ukuran posisi dihitung otomatis dari persen ekuitas.
                  </p>
                </div>
              </div>

              {/* Leverage & Margin Mode */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="crypto-leverage">Leverage (1x – 50x)</Label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {LEVERAGE_PRESETS.map((preset) => {
                      const active = selectedLev === preset
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            cryptoForm.setValue('default_leverage', preset, { shouldValidate: true })
                          }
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
                      id="crypto-leverage"
                      type="number"
                      min={1}
                      max={50}
                      step={1}
                      className="h-7 w-16 px-2 text-center text-xs tabular-nums"
                      {...cryptoForm.register('default_leverage')}
                    />
                  </div>
                  {cryptoForm.formState.errors.default_leverage && (
                    <p className="text-[12px] text-destructive">
                      {cryptoForm.formState.errors.default_leverage.message}
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    Otomatis diturunkan jika jarak SL melebihi batas aman likuidasi.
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
                          onClick={() => cryptoForm.setValue('margin_mode', mm)}
                          className={`press rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                            active
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-border bg-background text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {mm === 'isolated' ? 'Isolated' : 'Cross'}
                        </button>
                      )
                    })}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Sinyal dilewati jika ada posisi aktif pada pair yang sama.
                  </p>
                </div>
              </div>

              {riskDisclaimerCheckbox}

              <Button
                type="submit"
                size="lg"
                className="press mt-1 w-full font-semibold"
                isLoading={cryptoForm.formState.isSubmitting}
              >
                Hubungkan {cryptoMeta.name}
              </Button>
            </form>
          )
        })()}
    </div>
  )
}

function GuideAccordion({
  title,
  open,
  onToggle,
  steps,
}: {
  title: string
  open: boolean
  onToggle: () => void
  steps: GuideStep[]
}) {
  return (
    <div className="rounded-xl border border-border/80 bg-secondary/20 px-3.5 py-3">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between text-left text-[11.5px] font-medium text-foreground focus-visible:outline-none focus-visible:underline"
      >
        <span>{title}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-muted-foreground transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <ol className="mt-3 space-y-2.5">
          {steps.map((step, index) => (
            <li key={step.title} className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-background text-[10.5px] font-semibold tabular-nums text-foreground">
                {index + 1}
              </span>
              <div className="space-y-0.5 leading-relaxed">
                <p className="text-[11.5px] font-medium text-foreground">{step.title}</p>
                <p className="text-[11px] text-muted-foreground">{step.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function ProviderCard({
  platform,
  name,
  shortName,
  locked = false,
  disabled = false,
  onClick,
}: {
  platform: PlatformChoice
  name: string
  shortName: string
  locked?: boolean
  disabled?: boolean
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      aria-label={locked ? `${name} (mulai paket Basic)` : name}
      className={`group relative flex h-[84px] w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-card px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-24 sm:flex-row sm:gap-0 sm:px-4 ${
        disabled
          ? 'cursor-not-allowed opacity-45'
          : 'hover-lift press cursor-pointer transition-[transform,border-color,background-color] duration-150 hover:border-foreground/35 hover:bg-secondary/30'
      }`}
    >
      {locked && (
        <Lock
          className="absolute right-2 top-2 h-3 w-3 text-muted-foreground/75 sm:right-2.5 sm:top-2.5"
          aria-hidden="true"
        />
      )}

      <span className="flex h-7 items-center justify-center transition-transform duration-150 ease-out sm:h-auto sm:group-hover:-translate-y-2 sm:group-focus-visible:-translate-y-2 motion-reduce:transform-none">
        <BrokerLogo brokerType={platform} size="picker" />
      </span>

      <span
        aria-hidden="true"
        className="pointer-events-none max-w-full truncate text-center text-[10.5px] font-medium leading-tight text-muted-foreground sm:hidden"
      >
        {shortName}
      </span>

      <span
        aria-hidden="true"
        className="pointer-events-none hidden truncate text-center text-[11px] font-medium text-muted-foreground opacity-0 translate-y-1 transition-[opacity,transform] duration-150 ease-out sm:block sm:absolute sm:inset-x-2 sm:bottom-2 sm:group-hover:translate-y-0 sm:group-hover:opacity-100 sm:group-focus-visible:translate-y-0 sm:group-focus-visible:opacity-100 motion-reduce:transform-none"
      >
        {name}
      </span>
    </button>
  )
}
