import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ExternalLink,
  HelpCircle,
  KeyRound,
  Lock,
  MonitorSmartphone,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Alert, Button, Input, Label, Select } from '@/components/ui'
import { Mt5SetupWizard } from '@/features/accounts/components/Mt5SetupWizard'
import { accountApi, legalApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import { getAppPlatform, isNativeConnectorApp, openExternalSafe } from '@/lib/platform'
import { useCreateAccount } from '@/lib/queries'
import { canAutoExecute, canUseLocalConnector } from '@/lib/tier'
import { useIsMobile } from '@/lib/use-mobile-viewport'
import type { Tier } from '@/types/api'

const matchTraderSchema = z.object({
  label: z.string().min(1, 'Nama akun wajib diisi').max(100, 'Maksimal 100 karakter'),
  token: z.string().min(20, 'Access token minimal 20 karakter'),
  mode: z.enum(['manual', 'auto']),
  risk_percent: z.coerce.number().min(0.1, 'Minimal 0,10%').max(5, 'Maksimal 5,00%'),
})

type MatchTraderFormValues = z.input<typeof matchTraderSchema>

/**
 * AccountForm melayani 2 platform broker:
 * 1. cTrader (OAuth 1-klik via Spotware ID)
 * 2. Match-Trader (Access Token terenkripsi + Panduan)
 */
export function AccountForm({ tier, onDone }: { tier: Tier; onDone?: () => void }) {
  const isMobile = useIsMobile()
  const isAndroidApp = getAppPlatform() === 'android'
  const nativeApp = isNativeConnectorApp()
  const autoAllowed = canAutoExecute(tier)
  const connectorAllowed = canUseLocalConnector(tier)
  const [activeTab, setActiveTab] = useState<'ctrader' | 'matchtrader' | 'mt5'>('ctrader')
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [ctraderLoading, setCtraderLoading] = useState(false)
  const [showGuide, setShowGuide] = useState(() => !isMobile)

  // Status persetujuan dokumen legal (wajib Disclaimer Risiko sebelum akun broker terhubung)
  const queryClient = useQueryClient()
  const legalQuery = useQuery({
    queryKey: ['me', 'legal'],
    queryFn: legalApi.me,
    staleTime: 60_000,
  })

  const isRiskAccepted = Boolean(
    legalQuery.data?.documents?.find((doc) => doc.slug === 'risk')?.accepted,
  )
  const [acceptRisk, setAcceptRisk] = useState(false)

  // Pengaturan default untuk cTrader OAuth
  const [ctraderMode, setCtraderMode] = useState<'manual' | 'auto'>('manual')
  const [ctraderRisk, setCtraderRisk] = useState<number>(0.5)

  const createAccount = useCreateAccount()

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<MatchTraderFormValues>({
    resolver: zodResolver(matchTraderSchema),
    defaultValues: {
      label: '',
      token: '',
      mode: 'manual',
      risk_percent: 0.5,
    },
  })

  // Alur 1: cTrader OAuth
  const handleConnectCTrader = async () => {
    setSubmitError(null)

    if (!acceptRisk) {
      setSubmitError('Centang persetujuan Disclaimer Risiko Trading sebelum menghubungkan akun.')
      return
    }

    setCtraderLoading(true)
    try {
      if (!isRiskAccepted) {
        await legalApi.accept('risk', 0)
        queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
      }

      const res = await accountApi.ctraderAuthUrl()
      if (!res.auth_url) {
        throw new Error('Gagal mendapatkan tautan otorisasi cTrader dari server.')
      }

      // Simpan preferensi sementara agar dikirim saat callback kembali
      sessionStorage.setItem(
        'ctrader_pending_settings',
        JSON.stringify({
          mode: ctraderMode,
          risk_percent: ctraderRisk,
        }),
      )

      // Arahkan browser ke cTrader OAuth Spotware
      window.location.href = res.auth_url
    } catch (err) {
      setCtraderLoading(false)
      setSubmitError(err instanceof Error ? err.message : 'Gagal menghubungkan ke cTrader.')
    }
  }

  // Alur 2: Match-Trader Token
  const onSubmitMatchTrader = handleSubmit(async (values) => {
    setSubmitError(null)

    if (!acceptRisk) {
      setSubmitError('Centang persetujuan Disclaimer Risiko Trading sebelum menghubungkan akun.')
      return
    }

    try {
      if (!isRiskAccepted) {
        await legalApi.accept('risk', 0)
        queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
      }

      await createAccount.mutateAsync({
        broker_type: 'matchtrader',
        label: values.label,
        mode: values.mode,
        risk_percent: Number(values.risk_percent),
        is_dry_run: false,
        token: values.token,
        base_url: '',
      })
      reset()
      onDone?.()
    } catch (error) {
      // Bila server masih menolak karena risk belum tercatat, coba terima sekali lagi lalu buat akun
      if (error instanceof ApiError && error.message.toLowerCase().includes('disclaimer risiko')) {
        try {
          await legalApi.accept('risk', 0)
          queryClient.invalidateQueries({ queryKey: ['me', 'legal'] })
          await createAccount.mutateAsync({
            broker_type: 'matchtrader',
            label: values.label,
            mode: values.mode,
            risk_percent: Number(values.risk_percent),
            is_dry_run: false,
            token: values.token,
            base_url: '',
          })
          reset()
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

  return (
    <div className="space-y-4">
      {/* Tab Selector Platform Broker */}
      <div
        className={`grid gap-1 rounded-xl border border-border bg-secondary/30 p-1 ${
          isAndroidApp ? 'grid-cols-2' : 'grid-cols-3'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            setActiveTab('ctrader')
            setSubmitError(null)
          }}
          className={`flex min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-[11.5px] font-semibold transition-all sm:gap-1.5 sm:px-2 sm:text-xs ${
            activeTab === 'ctrader'
              ? 'bg-foreground text-background shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Sparkles className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
          <span className="truncate">cTrader</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('matchtrader')
            setSubmitError(null)
          }}
          className={`flex min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-[11.5px] font-semibold transition-all sm:gap-1.5 sm:px-2 sm:text-xs ${
            activeTab === 'matchtrader'
              ? 'bg-foreground text-background shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <KeyRound className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
          <span className="truncate">Match-Trader</span>
        </button>
        {!isAndroidApp && (
          <button
            type="button"
            onClick={() => {
              setActiveTab('mt5')
              setSubmitError(null)
            }}
            className={`flex min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-[11.5px] font-semibold transition-all sm:gap-1.5 sm:px-2 sm:text-xs ${
              activeTab === 'mt5'
                ? 'bg-foreground text-background shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <MonitorSmartphone className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="truncate">MT5</span>
            {!connectorAllowed && <Lock className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />}
          </button>
        )}
      </div>

      {submitError && <Alert variant="destructive">{submitError}</Alert>}

      {/* --- KONTEN TAB 3: METATRADER 5 (EA WIZARD) --- */}
      {activeTab === 'mt5' && <Mt5SetupWizard tier={tier} onDone={onDone} />}

      {/* --- KONTEN TAB 1: CTRADER --- */}
      {activeTab === 'ctrader' && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-border bg-secondary/20 p-4 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>Login dengan akun cTrader</span>
            </div>
            <p className="text-muted-foreground leading-relaxed">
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

          {/* Persetujuan risiko trading: wajib dicentang langsung oleh pengguna */}
          <div className="rounded-xl border border-border/80 bg-secondary/15 p-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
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
                  className="font-semibold underline underline-offset-2 hover:text-primary inline-flex items-center gap-0.5"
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
          <div className="pt-1">
            <Button
              className="w-full gap-2 font-semibold shadow-sm"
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

      {/* --- KONTEN TAB 2: MATCH-TRADER --- */}
      {activeTab === 'matchtrader' && (
        <form onSubmit={onSubmitMatchTrader} className="flex flex-col gap-3.5 text-xs" noValidate>
          <div className="rounded-xl border border-border bg-secondary/20 p-3.5 space-y-2">
            <button
              type="button"
              onClick={() => setShowGuide(!showGuide)}
              className="flex w-full items-center justify-between text-left font-semibold text-foreground hover:underline"
            >
              <span className="flex items-center gap-1.5">
                <HelpCircle className="h-3.5 w-3.5 text-foreground" />
                Cara ambil Access Token Match-Trader
              </span>
              <span className="text-[11px] text-muted-foreground font-normal">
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
            <Input id="label" placeholder="Contoh: Akun Utama Match-Trader" {...register('label')} />
            {errors.label && <p className="text-[12px] text-destructive">{errors.label.message}</p>}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="token">Access Token</Label>
            <Input
              id="token"
              type="password"
              autoComplete="off"
              placeholder="Tempel token Match-Trader di sini"
              className="font-mono"
              {...register('token')}
            />
            {errors.token && <p className="text-[12px] text-destructive">{errors.token.message}</p>}
            <p className="text-[11px] text-muted-foreground">
              Token disimpan terenkripsi dan tidak bisa dilihat ulang.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mode">Mode Eksekusi</Label>
              <Select id="mode" {...register('mode')} disabled={!autoAllowed}>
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
                {...register('risk_percent')}
              />
              {errors.risk_percent && (
                <p className="text-[12px] text-destructive">{errors.risk_percent.message}</p>
              )}
            </div>
          </div>

          {/* Persetujuan risiko trading: wajib dicentang langsung oleh pengguna */}
          <div className="rounded-xl border border-border/80 bg-secondary/15 p-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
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
                  className="font-semibold underline underline-offset-2 hover:text-primary inline-flex items-center gap-0.5"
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

          <Button type="submit" size="lg" className="w-full mt-1" isLoading={isSubmitting}>
            Hubungkan Match-Trader
          </Button>
        </form>
      )}
    </div>
  )
}
