import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2, ExternalLink, RefreshCw } from 'lucide-react'
import { DiscordWordmark } from '@/components/brand/SocialBrandLogos'
import { Badge, Button } from '@/components/ui'
import { discordLinkApi } from '@/lib/api'
import { queryKeys } from '@/lib/queries'
import type { CouponEligibility } from '@/types/admin'

type PromoEligibilityPanelProps = {
  eligibility: CouponEligibility
  returnTo: string
  onRecheck: () => void
  isRechecking?: boolean
}

export function PromoEligibilityPanel({
  eligibility,
  returnTo,
  onRecheck,
  isRechecking = false,
}: PromoEligibilityPanelProps) {
  const queryClient = useQueryClient()
  const [actionError, setActionError] = useState<string | null>(null)

  const connectDiscord = useMutation({
    mutationFn: () => discordLinkApi.connect(returnTo),
    onSuccess: (res) => {
      if (res.url) window.location.assign(res.url)
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Gagal memulai otorisasi Discord.')
    },
  })

  const checkMember = useMutation({
    mutationFn: () => discordLinkApi.checkMembership(),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.discordStatus, next)
      onRecheck()
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'Gagal memeriksa keanggotaan server.')
    },
  })

  const emailFailed = eligibility.checks.some((c) => c.key === 'email_verified' && !c.passed)
  const discordLinkFailed = eligibility.checks.some((c) => c.key === 'discord_linked' && !c.passed)
  const discordMemberFailed = eligibility.checks.some((c) => c.key === 'discord_member' && !c.passed)

  return (
    <div
      className={
        eligibility.eligible
          ? 'space-y-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-3'
          : 'space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-3'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11.5px] font-semibold text-foreground">Syarat Promo Voucher</p>
        <Badge
          variant="outline"
          className={
            eligibility.eligible
              ? 'border-emerald-500/40 bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-400'
              : 'border-amber-500/40 bg-amber-500/15 text-[10px] text-amber-700 dark:text-amber-400'
          }
        >
          {eligibility.eligible ? 'Memenuhi syarat' : 'Perlu dilengkapi'}
        </Badge>
      </div>

      {eligibility.checks.length > 0 && (
        <ul className="space-y-1.5">
          {eligibility.checks.map((item) => (
            <li key={item.key} className="flex items-start gap-2 text-[11.5px]">
              {item.passed ? (
                <CheckCircle2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <AlertCircle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0 flex-1">
                <span className={item.passed ? 'text-foreground' : 'font-medium text-foreground'}>
                  {item.label}
                </span>
                {item.detail && (
                  <span className="block text-[11px] text-muted-foreground">{item.detail}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {!eligibility.eligible && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {emailFailed && (
            <Button size="sm" variant="outline" asChild className="h-7 text-[11px]">
              <Link to="/pengaturan?tab=keamanan">Verifikasi Email</Link>
            </Button>
          )}

          {discordLinkFailed && (
            <Button
              type="button"
              size="sm"
              aria-label="Tautkan Akun Discord"
              className="h-7 gap-1.5 text-[11px] font-semibold"
              isLoading={connectDiscord.isPending}
              onClick={() => {
                setActionError(null)
                connectDiscord.mutate()
              }}
            >
              <span>Tautkan</span>
              <DiscordWordmark className="h-[11.5px] w-auto shrink-0" />
            </Button>
          )}

          {!discordLinkFailed && discordMemberFailed && eligibility.server_invite_url && (
            <Button size="sm" variant="default" asChild className="h-7 gap-1.5 text-[11px] font-semibold">
              <a
                href={eligibility.server_invite_url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Gabung Server Discord"
              >
                <span>Gabung Server</span>
                <DiscordWordmark className="h-[11.5px] w-auto shrink-0" />
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 text-[11px]"
            isLoading={checkMember.isPending || isRechecking}
            onClick={() => {
              setActionError(null)
              if (eligibility.discord_linked && discordMemberFailed) {
                checkMember.mutate()
              } else {
                onRecheck()
              }
            }}
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Cek Ulang
          </Button>
        </div>
      )}

      {actionError && <p className="text-[11px] text-destructive">{actionError}</p>}
    </div>
  )
}
