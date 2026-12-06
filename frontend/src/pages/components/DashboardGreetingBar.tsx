import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { useSystemStatus } from '@/lib/queries'
import { normalizeTier, TIER_LABEL_UPPER } from '@/lib/tier'

export function DashboardGreetingBar() {
  const { user } = useAuthContext()
  const { data: status } = useSystemStatus()

  if (!user) return null

  const tier = normalizeTier(user.tier)
  const tierName = TIER_LABEL_UPPER[tier]

  const connectedBrokers = status?.brokers?.connected ?? 0
  const totalBrokers = status?.brokers?.total ?? 0

  return (
    <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-3 pt-1">
      {/* Kiri: Halo, Nama User + Tier Badge */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <h1 className="truncate text-base font-bold tracking-tight text-foreground sm:text-lg">
          Halo, {user.name}
        </h1>
        <span className="shrink-0 rounded bg-foreground px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-background">
          {tierName}
        </span>
      </div>

      {/* Kanan: Live Broker Indicator */}
      <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
        <span className="text-[11px] sm:text-[11.5px]">
          Broker · <strong className="font-semibold text-foreground">{connectedBrokers}/{totalBrokers} Aktif</strong>
        </span>
      </div>
    </div>
  )
}
