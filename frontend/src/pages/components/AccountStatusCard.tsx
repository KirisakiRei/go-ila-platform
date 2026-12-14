import { Link } from 'react-router-dom'
import { ArrowRight, Bot, ShieldCheck, Zap } from 'lucide-react'
import { Badge, Button, Card, CardContent } from '@/components/ui'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { useSystemStatus } from '@/lib/queries'
import { isNativeConnectorApp } from '@/lib/platform'
import { canAutoExecute, normalizeTier, TIER_SUMMARY } from '@/lib/tier'

export function AccountStatusCard() {
  const { user } = useAuthContext()
  const { data: status } = useSystemStatus()
  const nativeApp = isNativeConnectorApp()

  if (!user) return null

  const tier = normalizeTier(user.tier)
  const meta = TIER_SUMMARY[tier]
  const isSimulated = tier === 'free'

  return (
    <Card className="border-border bg-gradient-to-br from-card via-card to-secondary/20">
      <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-start gap-3.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-foreground text-background shadow-sm">
            {canAutoExecute(tier) ? (
              <Zap className="h-5 w-5" />
            ) : (
              <Bot className="h-5 w-5" />
            )}
          </span>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold tracking-tight">{user.name}</h3>
              <Badge variant={meta.badgeVariant}>Paket {meta.label}</Badge>
            </div>

            <p className="text-[12.5px] text-muted-foreground">{meta.description}</p>

            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11.5px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-foreground" />
                Mode: <strong className="font-medium text-foreground">{isSimulated ? 'Simulasi' : 'Live Broker'}</strong>
              </span>

              {status && (
                <span>
                  Broker tersambung:{' '}
                  <strong className="font-medium text-foreground">
                    {status.brokers.connected} / {status.brokers.total}
                  </strong>
                </span>
              )}
            </div>
          </div>
        </div>

        {!nativeApp && tier !== 'pioneer' && (
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
            {tier === 'free' ? (
              <Button size="sm" variant="default" asChild className="gap-1.5 text-xs font-semibold">
                <Link to="/langganan">
                  Lihat Paket &amp; Promo
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            ) : (
              <Button size="sm" variant="outline" asChild className="gap-1.5 text-xs">
                <Link to="/langganan">Kelola Langganan</Link>
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
