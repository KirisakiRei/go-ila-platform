import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ExternalLink, RefreshCw, Unlink, AlertCircle } from 'lucide-react'
import { DiscordWordmark } from '@/components/brand/SocialBrandLogos'
import { Alert, Badge, Button, Card, Skeleton } from '@/components/ui'
import { discordLinkApi } from '@/lib/api'
import { queryKeys, useDiscordStatus } from '@/lib/queries'

type DiscordLinkCardProps = {
  /** Path tujuan setelah OAuth2 Discord selesai. */
  returnTo?: string
}

export function DiscordLinkCard({ returnTo = '/app/pengaturan?tab=profil' }: DiscordLinkCardProps) {
  const queryClient = useQueryClient()
  const { data, isLoading, isError } = useDiscordStatus()
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [confirmUnlink, setConfirmUnlink] = useState(false)

  const connectMutation = useMutation({
    mutationFn: () => discordLinkApi.connect(returnTo),
    onSuccess: (res) => {
      if (res.url) {
        window.location.assign(res.url)
      }
    },
    onError: (err) => {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal memulai otorisasi Discord.',
      })
    },
  })

  const checkMutation = useMutation({
    mutationFn: () => discordLinkApi.checkMembership(),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.discordStatus, next)
      void queryClient.invalidateQueries({ queryKey: ['billing', 'quote'] })
      setFeedback({
        kind: next.is_guild_member ? 'ok' : 'err',
        text: next.is_guild_member
          ? 'Status keanggotaan server Discord terverifikasi.'
          : 'Akun Discord Anda belum terdeteksi di server komunitas. Gabung server dulu, lalu cek ulang.',
      })
    },
    onError: (err) => {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal memeriksa keanggotaan Discord.',
      })
    },
  })

  const unlinkMutation = useMutation({
    mutationFn: () => discordLinkApi.unlink(),
    onSuccess: async () => {
      setConfirmUnlink(false)
      setFeedback({ kind: 'ok', text: 'Tautan akun Discord berhasil diputuskan.' })
      await queryClient.invalidateQueries({ queryKey: queryKeys.discordStatus })
      await queryClient.invalidateQueries({ queryKey: ['billing', 'quote'] })
    },
    onError: (err) => {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Gagal memutuskan tautan Discord.',
      })
    },
  })

  if (isLoading) {
    return <Skeleton className="h-36 w-full rounded-2xl" />
  }

  if (isError || !data) {
    return (
      <Card className="p-4">
        <p className="text-xs text-muted-foreground">
          Status tautan Discord belum bisa dimuat saat ini.
        </p>
      </Card>
    )
  }

  return (
    <Card className="p-4 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[13.5px] font-semibold text-foreground">Tautan Akun Discord</h3>
            {data.linked ? (
              <Badge
                variant="outline"
                className="border-emerald-500/40 bg-emerald-500/15 text-[10.5px] text-emerald-700 dark:text-emerald-400"
              >
                Terhubung
              </Badge>
            ) : (
              <Badge variant="muted" className="text-[10.5px]">
                Belum tertaut
              </Badge>
            )}
          </div>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            Digunakan untuk verifikasi kelayakan promo voucher dan keanggotaan komunitas.
          </p>
        </div>
      </div>

      {!data.configured ? (
        <p className="text-[12px] text-muted-foreground">
          Integrasi Discord belum diaktifkan pada server ini.
        </p>
      ) : data.linked ? (
        <div className="space-y-3">
          <div className="grid gap-2 rounded-xl border border-border/80 bg-secondary/25 p-3 sm:grid-cols-3">
            <div>
              <p className="text-[11px] text-muted-foreground">Username Discord</p>
              <p className="mt-0.5 truncate text-[12.5px] font-semibold text-foreground">
                @{data.discord_username || data.discord_user_id}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Usia Akun</p>
              <p className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-foreground">
                {data.account_age_days} hari
              </p>
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Keanggotaan Server</p>
              <div className="mt-0.5 flex items-center gap-1.5 text-[12.5px] font-semibold">
                {data.is_guild_member ? (
                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Anggota aktif
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Belum bergabung
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!data.is_guild_member && data.server_invite_url && (
              <Button size="sm" variant="default" asChild className="gap-1.5 text-xs">
                <a
                  href={data.server_invite_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Gabung Server Discord"
                >
                  <span>Gabung Server</span>
                  <DiscordWordmark className="h-[12.5px] w-auto shrink-0" />
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5 text-xs"
              isLoading={checkMutation.isPending}
              onClick={() => {
                setFeedback(null)
                checkMutation.mutate()
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Cek Keanggotaan
            </Button>

            {confirmUnlink ? (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="text-xs"
                  isLoading={unlinkMutation.isPending}
                  onClick={() => unlinkMutation.mutate()}
                >
                  Ya, Putuskan
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-xs"
                  onClick={() => setConfirmUnlink(false)}
                >
                  Batal
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="gap-1.5 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => setConfirmUnlink(true)}
              >
                <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                Putuskan Tautan
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            aria-label="Tautkan Akun Discord"
            className="gap-1.5 text-xs font-semibold"
            isLoading={connectMutation.isPending}
            onClick={() => {
              setFeedback(null)
              connectMutation.mutate()
            }}
          >
            <span>Tautkan</span>
            <DiscordWordmark className="h-[12.5px] w-auto shrink-0" />
          </Button>
          {data.server_invite_url && (
            <Button size="sm" variant="outline" asChild className="gap-1.5 text-xs">
              <a
                href={data.server_invite_url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Gabung Server Komunitas Discord"
              >
                <span>Gabung</span>
                <DiscordWordmark className="h-[12.5px] w-auto shrink-0" />
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </Button>
          )}
        </div>
      )}

      {feedback && (
        <Alert variant={feedback.kind === 'ok' ? 'info' : 'destructive'}>{feedback.text}</Alert>
      )}
    </Card>
  )
}
