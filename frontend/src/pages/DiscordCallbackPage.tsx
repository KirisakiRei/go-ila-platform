import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { Button, Card, CardContent } from '@/components/ui'
import { discordLinkApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import { queryKeys } from '@/lib/queries'
import { useAccessMode } from '@/lib/use-invite-only'
import type { DiscordLinkStatus } from '@/types/api'

const RECENT_LINK_WINDOW_MS = 60_000

function isRecentlyLinked(status: Pick<DiscordLinkStatus, 'linked' | 'linked_at'>): boolean {
  if (!status.linked || !status.linked_at?.utc) return false
  const linkedAtMs = Date.parse(status.linked_at.utc)
  if (Number.isNaN(linkedAtMs)) return false
  return Math.abs(Date.now() - linkedAtMs) <= RECENT_LINK_WINDOW_MS
}

function normalizeAppRoute(raw: string | undefined, fallback: string): string {
  const value = (raw ?? '').trim()
  if (!value || !value.startsWith('/') || value.startsWith('//')) {
    return fallback
  }
  if (value === '/app') return fallback
  if (value.startsWith('/app/')) return value.slice(4)
  return value
}

export default function DiscordCallbackPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { accessMode } = useAccessMode()
  const isPreRegister = accessMode === 'pre_register'
  const fallbackRoute = isPreRegister ? '/lobby' : '/pengaturan'
  const ranRef = useRef(false)

  const oauthError = params.get('error')?.trim() ?? ''
  const code = params.get('code')?.trim() ?? ''
  const state = params.get('state')?.trim() ?? ''

  const [status, setStatus] = useState<'loading' | 'success' | 'error'>(() => {
    if (oauthError || !code || !state) return 'error'
    return 'loading'
  })
  const [errorMessage, setErrorMessage] = useState<string>(() => {
    if (oauthError === 'access_denied') {
      return 'Otorisasi Discord dibatalkan. Anda bisa mencoba menautkan ulang kapan saja.'
    }
    if (oauthError) {
      return 'Discord menolak permintaan otorisasi. Silakan coba lagi dari halaman Pengaturan.'
    }
    if (!code || !state) {
      return 'Parameter otorisasi Discord tidak lengkap. Mulai proses penautan dari halaman Pengaturan.'
    }
    return ''
  })

  useEffect(() => {
    if (ranRef.current || oauthError || !code || !state) return
    ranRef.current = true

    const finishSuccess = async (nextRoute?: string) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.discordStatus })
      await queryClient.invalidateQueries({ queryKey: ['billing', 'quote'] })
      await queryClient.invalidateQueries({ queryKey: ['pre-register', 'status'] })
      setStatus('success')
      const target = normalizeAppRoute(nextRoute, fallbackRoute)
      navigate(target, { replace: true })
    }

    discordLinkApi
      .completeCallback({ code, state })
      .then((res) => finishSuccess(res.next))
      .catch(async (err) => {
        if (err instanceof ApiError && err.isNetworkProblem) {
          try {
            const latest = await discordLinkApi.status()
            if (isRecentlyLinked(latest)) {
              await finishSuccess(undefined)
              return
            }
          } catch {
            // Biarkan jatuh ke pesan error asli bila cek ulang status juga gagal.
          }
        }
        setStatus('error')
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Penautan akun Discord gagal diselesaikan. Silakan coba lagi.',
        )
      })
  }, [code, state, oauthError, navigate, queryClient, fallbackRoute])

  return (
    <div className="mx-auto flex min-h-[55vh] max-w-md items-center justify-center px-4 py-10">
      <Card className="w-full border-border/80">
        <CardContent className="flex flex-col items-center gap-4 p-6 text-center">
          {status === 'loading' && (
            <>
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-secondary text-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
              </span>
              <div className="space-y-1">
                <h1 className="text-base font-semibold tracking-tight">Menautkan Akun Discord</h1>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Memverifikasi akun Discord dan status keanggotaan server komunitas.
                </p>
              </div>
            </>
          )}

          {status === 'success' && (
            <>
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-5 w-5" />
              </span>
              <div className="space-y-1">
                <h1 className="text-base font-semibold tracking-tight">Discord Berhasil Ditautkan</h1>
                <p className="text-xs text-muted-foreground">Mengalihkan Anda kembali ke halaman sebelumnya.</p>
              </div>
            </>
          )}

          {status === 'error' && (
            <>
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-destructive/15 text-destructive">
                <AlertCircle className="h-5 w-5" />
              </span>
              <div className="space-y-1.5">
                <h1 className="text-base font-semibold tracking-tight">Penautan Discord Belum Berhasil</h1>
                <p className="text-xs leading-relaxed text-muted-foreground">{errorMessage}</p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {isPreRegister ? (
                  <Button size="sm" asChild>
                    <Link to="/lobby">Kembali ke Pre-Register</Link>
                  </Button>
                ) : (
                  <>
                    <Button size="sm" asChild>
                      <Link to="/pengaturan">Buka Pengaturan</Link>
                    </Button>
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/langganan">Ke Halaman Langganan</Link>
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
