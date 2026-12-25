import { BarChart3, Clock, RefreshCw, RotateCcw, Send, Users } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui'
import type { DiscordSignalConfig } from '@/types/system'

function formatRemainingSecondsID(sec: number): string {
  if (sec <= 0) return 'sebentar lagi'
  const mins = Math.max(1, Math.ceil(sec / 60))
  if (mins < 60) return `${mins} menit lagi`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h} jam lagi` : `${h} jam ${m} menit lagi`
}

type DiscordLiveStatusStripProps = {
  config: DiscordSignalConfig
  isRefreshingQuota: boolean
  onRefreshQuota: () => void
  onTriggerTestSignal: () => void
  onTriggerTestRecap: () => void
  isTestingSignal: boolean
  isTestingRecap: boolean
}

export function DiscordLiveStatusStrip({
  config,
  isRefreshingQuota,
  onRefreshQuota,
  onTriggerTestSignal,
  onTriggerTestRecap,
  isTestingSignal,
  isTestingRecap,
}: DiscordLiveStatusStripProps) {
  const aiStatus = config.ai_quota_status
  const activeCycles = Object.entries(config.sent_today_by_cycle ?? {}).filter(([, count]) => count > 0)

  const aiBadge = (() => {
    if (!aiStatus) return <Badge variant="muted">Menunggu Runner</Badge>
    if (!aiStatus.bot_active) return <Badge variant="muted">Bot Nonaktif</Badge>
    if (aiStatus.window_active && aiStatus.window_remaining <= 0) {
      return (
        <Badge
          variant="outline"
          className="border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400"
        >
          Kuota Penuh
        </Badge>
      )
    }
    if (aiStatus.window_active) {
      return (
        <Badge
          variant="outline"
          className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
        >
          Sesi Aktif
        </Badge>
      )
    }
    return <Badge variant="muted">Siap Mulai</Badge>
  })()

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Kartu 1: Status Siaran Sinyal Hari Ini */}
      <Card className="flex flex-col justify-between">
        <CardHeader className="border-b border-border/70 pb-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm">Siaran Sinyal Hari Ini</CardTitle>
              <CardDescription className="text-xs">
                Ringkasan pengiriman sinyal komunitas pada tanggal trading {config.today_wib}.
              </CardDescription>
            </div>
            <Badge variant={config.enabled ? 'solid' : 'default'}>
              {config.enabled ? 'Aktif' : 'Nonaktif'}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="flex flex-1 flex-col justify-between gap-4 pt-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-lg font-semibold tracking-tight tabular-nums text-foreground">
                  {config.sent_today}
                  {config.max_daily_signals > 0 ? ` / ${config.max_daily_signals}` : ''}
                </span>
                <span className="text-xs text-muted-foreground">
                  {config.max_daily_signals > 0 ? 'sinyal terkirim hari ini' : 'sinyal terkirim · tanpa batas harian'}
                </span>
              </div>
              <span className="text-xs tabular-nums text-muted-foreground">
                {config.has_webhook ? 'Webhook terpasang' : 'Webhook belum diisi'}
              </span>
            </div>

            {activeCycles.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {activeCycles.map(([cycleKey, count]) => {
                  const limit = config.cycle_limits?.[cycleKey] ?? 0
                  return (
                    <span
                      key={cycleKey}
                      className="rounded-md border border-border/80 bg-muted/40 px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground"
                    >
                      {cycleKey}: {count}
                      {limit > 0 ? ` / ${limit}` : ''}
                    </span>
                  )
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Belum ada sinyal yang terkirim pada sesi trading hari ini.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
            <span className="text-[11px] text-muted-foreground">
              {config.last_recap_date
                ? `Rekap terakhir: ${config.last_recap_date}`
                : 'Belum ada rekap harian terkirim'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!config.has_webhook || isTestingSignal}
                isLoading={isTestingSignal}
                onClick={onTriggerTestSignal}
                className="gap-1.5 transition-transform active:scale-[0.97]"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Uji Sinyal
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!config.has_webhook || isTestingRecap}
                isLoading={isTestingRecap}
                onClick={onTriggerTestRecap}
                className="gap-1.5 transition-transform active:scale-[0.97]"
              >
                <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                Uji Rekap
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Kartu 2: Status Live Kuota Sesi ILA AI */}
      <Card className="flex flex-col justify-between">
        <CardHeader className="border-b border-border/70 pb-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm">Kuota Sesi ILA AI</CardTitle>
              <CardDescription className="text-xs">
                Pemakaian jendela sesi bergulir channel komunitas secara real-time.
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              {aiBadge}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onRefreshQuota}
                disabled={isRefreshingQuota}
                aria-label="Segarkan status kuota sesi ILA AI"
                className="h-8 w-8 p-0 text-muted-foreground transition-transform hover:text-foreground active:scale-[0.97]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isRefreshingQuota ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-1 flex-col justify-between gap-4 pt-4">
          {!aiStatus ? (
            <p className="text-xs text-muted-foreground">
              Status sesi live belum terbaca dari Runner. Pengaturan kuota di tab bawah tetap dapat diubah.
            </p>
          ) : !aiStatus.bot_active ? (
            <p className="text-xs text-muted-foreground">
              Bot Discord ILA AI sedang nonaktif di Runner. Aktifkan token bot dan daftar channel untuk mulai menghitung sesi.
            </p>
          ) : (
            (() => {
              const limit = Math.max(1, aiStatus.window_limit)
              const used = Math.max(0, aiStatus.window_used)
              const remaining = Math.max(0, aiStatus.window_remaining)
              const ratio = Math.min(1, used / limit)
              const pct = Math.min(100, Math.round(ratio * 100))
              const barTone =
                pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
              const pctTone =
                pct >= 100
                  ? 'text-rose-600 dark:text-rose-400'
                  : pct >= 80
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-foreground'

              return (
                <>
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-2">
                        <span className="text-lg font-semibold tracking-tight tabular-nums text-foreground">
                          {used} / {limit}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          pesan pada sesi {aiStatus.window_hours} jam ini
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2 text-xs tabular-nums">
                        <span className="text-muted-foreground">Sisa {remaining}</span>
                        <span className={`font-semibold ${pctTone}`}>{pct}%</span>
                      </div>
                    </div>

                    <div
                      role="progressbar"
                      aria-label="Pemakaian kuota sesi ILA AI Discord"
                      aria-valuenow={used}
                      aria-valuemin={0}
                      aria-valuemax={limit}
                      className="h-2 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className={`h-full w-full origin-left rounded-full transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${barTone}`}
                        style={{ transform: `scaleX(${ratio})` }}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 border-t border-border/60 pt-3 sm:grid-cols-3">
                    <div className="flex items-start gap-2">
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-[11px] text-muted-foreground">Reset Sesi</p>
                        {aiStatus.window_active ? (
                          <p className="text-xs font-medium tabular-nums text-foreground">
                            {aiStatus.window_ends_wib}{' '}
                            <span className="font-normal text-muted-foreground">
                              · {formatRemainingSecondsID(aiStatus.remaining_seconds)}
                            </span>
                          </p>
                        ) : (
                          <p className="text-xs font-medium text-foreground">Menunggu pesan pertama</p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-[11px] text-muted-foreground">Anggota Aktif</p>
                        <p className="text-xs font-medium tabular-nums text-foreground">
                          {aiStatus.active_users} user{' '}
                          <span className="font-normal text-muted-foreground">
                            · {aiStatus.user_window_limit > 0 ? `maks ${aiStatus.user_window_limit} per user` : 'tanpa batas pribadi'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <RotateCcw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-[11px] text-muted-foreground">Jeda Aktif</p>
                        <p className="text-xs font-medium tabular-nums text-foreground">
                          {aiStatus.user_cooldown_sec} detik{' '}
                          <span className="font-normal text-muted-foreground">per user</span>
                        </p>
                      </div>
                    </div>
                  </div>
                </>
              )
            })()
          )}
        </CardContent>
      </Card>
    </div>
  )
}
