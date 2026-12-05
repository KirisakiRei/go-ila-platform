import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, CheckCircle2, Send } from 'lucide-react'
import { authApi } from '@/lib/auth-api'
import { isNativeConnectorApp } from '@/lib/platform'
import { useAccounts } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui'
import type { OnboardingState } from '@/types/api'

type StepMeta = {
  title: string
  hint: string
  actionLabel: string
  href: string
}

const STEP_META: Record<string, StepMeta> = {
  verifikasi_email: {
    title: 'Verifikasi Email',
    hint: 'Wajib aktif sebelum simulasi, menghubungkan broker, dan memilih paket.',
    actionLabel: 'Kirim tautan verifikasi',
    href: '',
  },
  hubungkan_broker: {
    title: 'Hubungkan Akun Broker',
    hint: 'Gunakan cTrader OAuth atau access token broker Anda untuk eksekusi sinyal.',
    actionLabel: 'Buka halaman akun',
    href: '/akun',
  },
  pilih_strategi: {
    title: 'Pilih Watchlist Pair',
    hint: 'Tentukan instrumen pair yang ingin Anda pantau di Radar & Sinyal.',
    actionLabel: 'Kelola watchlist',
    href: '/sinyal?watchlist=1',
  },
  hubungkan_telegram: {
    title: 'Aktifkan Notifikasi & Telegram',
    hint: 'Terima peringatan sinyal siap entry dan perubahan status akun secara real-time.',
    actionLabel: 'Buka notifikasi',
    href: '/pengaturan/notifikasi',
  },
  setel_risiko: {
    title: 'Setel Risiko & Pair Akun',
    hint: 'Tetapkan batas risiko per trade, proteksi posisi, serta pilih pair yang dieksekusi.',
    actionLabel: 'Atur akun broker',
    href: '/akun',
  },
}

type OnboardingChecklistProps = {
  data: OnboardingState
  onNavigate?: () => void
}

export function OnboardingChecklist({ data, onNavigate }: OnboardingChecklistProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: accounts } = useAccounts()
  const [resendNotice, setResendNotice] = useState<string | null>(null)
  const firstAccountId = accounts?.[0]?.id
  const nativeApp = isNativeConnectorApp()

  const resend = useMutation({
    mutationFn: () => authApi.resendVerification(),
    onSuccess: () => {
      setResendNotice('Tautan verifikasi baru berhasil dikirim ke email Anda.')
      void queryClient.invalidateQueries({ queryKey: ['me', 'onboarding'] })
    },
    onError: (err) => {
      setResendNotice(err instanceof Error ? err.message : 'Gagal mengirim tautan verifikasi.')
    },
  })

  const stepDoneMap = data.step_done ?? {
    verifikasi_email: data.email_verified,
    hubungkan_broker: data.has_broker,
    pilih_strategi: Boolean(data.strategy_selected),
    hubungkan_telegram: data.telegram_linked,
    setel_risiko: Boolean(data.risk_configured),
  }

  const handleGo = (href: string) => {
    if (onNavigate) onNavigate()
    navigate(href)
  }

  return (
    <div className="space-y-3">
      {resendNotice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-[12px] font-medium text-emerald-800 dark:text-emerald-300">
          {resendNotice}
        </div>
      )}

      <div className="space-y-2.5">
        {data.steps.map((stepKey, index) => {
          const isDone = Boolean(stepDoneMap[stepKey])
          const baseMeta = STEP_META[stepKey] ?? {
            title: stepKey,
            hint: '',
            actionLabel: 'Buka',
            href: '/',
          }
          const meta: StepMeta =
            stepKey === 'setel_risiko' && firstAccountId
              ? { ...baseMeta, href: `/akun/${firstAccountId}` }
              : stepKey === 'hubungkan_telegram' && nativeApp
                ? {
                    ...baseMeta,
                    title: 'Atur Notifikasi Aplikasi & Telegram',
                  }
                : baseMeta

          return (
            <div
              key={stepKey}
              className={cn(
                'flex flex-col gap-3 rounded-xl border p-4 transition-colors sm:flex-row sm:items-center sm:justify-between',
                isDone
                  ? 'border-emerald-500/30 bg-emerald-500/[0.03]'
                  : 'border-border bg-card hover:border-foreground/30',
              )}
            >
              <div className="flex items-start gap-3.5">
                <span
                  className={cn(
                    'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold transition-transform',
                    isDone
                      ? 'border-emerald-500 bg-emerald-500 text-white shadow-sm shadow-emerald-500/20'
                      : 'border-input bg-secondary/80 text-foreground',
                  )}
                  aria-label={isDone ? 'Selesai' : `Langkah ${index + 1}`}
                >
                  {isDone ? <Check className="h-4 w-4 stroke-[2.5]" /> : index + 1}
                </span>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p
                      className={cn(
                        'text-[13.5px] font-semibold tracking-tight',
                        isDone ? 'text-foreground' : 'text-foreground',
                      )}
                    >
                      {meta.title}
                    </p>
                    {isDone ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        Selesai
                      </span>
                    ) : (
                      <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        Belum selesai
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                    {meta.hint}
                  </p>
                </div>
              </div>

              {!isDone && (
                <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                  {stepKey === 'verifikasi_email' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full gap-1.5 text-xs font-medium sm:w-auto"
                      disabled={resend.isPending}
                      onClick={() => resend.mutate()}
                    >
                      <Send className="h-3.5 w-3.5" />
                      {resend.isPending ? 'Mengirim...' : 'Kirim Ulang Email'}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="default"
                      className="w-full gap-1.5 text-xs font-semibold sm:w-auto"
                      onClick={() => handleGo(meta.href)}
                    >
                      {meta.actionLabel}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
