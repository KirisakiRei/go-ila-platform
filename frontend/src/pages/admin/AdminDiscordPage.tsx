import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, Clock, RefreshCw, RotateCcw, Save, Search, Send, Users } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { ConfirmReasonModal } from '@/features/admin/components/ConfirmReasonModal'
import { adminSystemApi } from '@/lib/system-api'
import { formatDateTime } from '@/lib/format'
import type { DiscordBroadcastItem, DiscordSignalConfig } from '@/types/system'

const STRATEGY_OPTIONS = [
  { key: 'ila-2.0', label: 'ILA 2.0' },
  { key: 'ila-3.0', label: 'ILA 3.0' },
] as const

const DAILY_LIMIT_PRESETS = [
  { value: 1, label: '1 / hari' },
  { value: 2, label: '2 / hari' },
  { value: 3, label: '3 / hari' },
  { value: 5, label: '5 / hari' },
  { value: 0, label: 'Tanpa batas' },
] as const

function toggleItem(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

function evalBadge(item: DiscordBroadcastItem) {
  const status = (item.eval_status || '').toUpperCase()
  if (status === 'TP') {
    const r = item.eval_r_lower > 0 ? item.eval_r_lower : item.risk_reward || 2
    return (
      <Badge variant="outline" className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
        TP (+{r.toFixed(1)}R)
      </Badge>
    )
  }
  if (status === 'SL') {
    return (
      <Badge variant="outline" className="border-rose-500/40 text-rose-600 dark:text-rose-400">
        SL (-1.0R)
      </Badge>
    )
  }
  if (status === 'NO_ENTRY') {
    return <Badge variant="default">No Entry</Badge>
  }
  return <Badge variant="muted">Running</Badge>
}

function formatRemainingSecondsID(sec: number): string {
  if (sec <= 0) return 'sebentar lagi'
  const mins = Math.max(1, Math.ceil(sec / 60))
  if (mins < 60) return `${mins} menit lagi`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h} jam lagi` : `${h} jam ${m} menit lagi`
}

export default function AdminDiscordPage() {
  const { data, isLoading, isError, error, isFetching, refetch } = useQuery({
    queryKey: ['admin', 'system', 'discord'],
    queryFn: adminSystemApi.discordConfig,
    refetchInterval: 30_000,
  })

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    )
  }

  if (isError || !data) {
    return (
      <EmptyState
        title="Gagal memuat pengaturan Discord"
        description={error instanceof Error ? error.message : 'Coba muat ulang halaman.'}
      />
    )
  }

  // Key berubah tiap config diperbarui dari server agar form sinkron tanpa useEffect.
  const formKey = JSON.stringify({
    e: data.enabled,
    w: data.webhook_url_masked,
    m: data.max_daily_signals,
    s: data.symbols,
    st: data.strategies,
    c: data.cycles,
    cl: data.cycle_limits,
    f: data.feed_sources,
    oa: data.outcome_alert_enabled,
    re: data.recap_enabled,
    rh: data.recap_hour_wib,
    awh: data.ai_window_hours,
    awl: data.ai_window_limit,
    auw: data.ai_user_window_limit,
    auc: data.ai_user_cooldown_sec,
  })

  return (
    <>
      <PageHeader
        title="Siaran Discord"
        description="Atur webhook, kuota sinyal, filter strategi/cycle/pair, alert hasil TP/SL, rekap harian, dan kuota sesi ILA AI Discord."
      />
      <DiscordConfigForm
        key={formKey}
        config={data}
        isRefreshingQuota={isFetching}
        onRefreshQuota={() => void refetch()}
      />
    </>
  )
}

function DiscordConfigForm({
  config,
  isRefreshingQuota,
  onRefreshQuota,
}: {
  config: DiscordSignalConfig
  isRefreshingQuota: boolean
  onRefreshQuota: () => void
}) {
  const queryClient = useQueryClient()

  const buildInitialCycleLimits = () => {
    const init: Record<string, string> = {}
    for (const [k, v] of Object.entries(config.cycle_limits ?? {})) {
      if (v > 0) init[k] = String(v)
    }
    return init
  }

  const [enabled, setEnabled] = useState(config.enabled)
  const [webhookURL, setWebhookURL] = useState('')
  const [maxDaily, setMaxDaily] = useState(String(config.max_daily_signals))
  const [symbols, setSymbols] = useState<string[]>(config.symbols ?? [])
  const [strategies, setStrategies] = useState<string[]>(config.strategies ?? [])
  const [cycles, setCycles] = useState<string[]>(config.cycles ?? [])
  const [cycleLimits, setCycleLimits] = useState<Record<string, string>>(buildInitialCycleLimits)
  const [feedSources, setFeedSources] = useState<string[]>(config.feed_sources ?? [])
  const [outcomeAlertEnabled, setOutcomeAlertEnabled] = useState(config.outcome_alert_enabled ?? false)
  const [recapEnabled, setRecapEnabled] = useState(config.recap_enabled)
  const [recapHour, setRecapHour] = useState(config.recap_hour_wib)
  const [aiWindowHours, setAiWindowHours] = useState(String(config.ai_window_hours ?? 5))
  const [aiWindowLimit, setAiWindowLimit] = useState(String(config.ai_window_limit ?? 200))
  const [aiUserWindowLimit, setAiUserWindowLimit] = useState(String(config.ai_user_window_limit ?? 15))
  const [aiUserCooldownSec, setAiUserCooldownSec] = useState(String(config.ai_user_cooldown_sec ?? 20))
  const [pairSearch, setPairSearch] = useState('')
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [pendingTest, setPendingTest] = useState<'signal' | 'recap' | null>(null)

  const initialSnapshot = useMemo(
    () =>
      JSON.stringify({
        enabled: config.enabled,
        maxDaily: String(config.max_daily_signals),
        symbols: [...(config.symbols ?? [])].sort(),
        strategies: [...(config.strategies ?? [])].sort(),
        cycles: [...(config.cycles ?? [])].sort(),
        cycleLimits: buildInitialCycleLimits(),
        feedSources: [...(config.feed_sources ?? [])].sort(),
        outcomeAlertEnabled: config.outcome_alert_enabled ?? false,
        recapEnabled: config.recap_enabled,
        recapHour: config.recap_hour_wib,
        aiWindowHours: String(config.ai_window_hours ?? 5),
        aiWindowLimit: String(config.ai_window_limit ?? 200),
        aiUserWindowLimit: String(config.ai_user_window_limit ?? 15),
        aiUserCooldownSec: String(config.ai_user_cooldown_sec ?? 20),
      }),
    [config],
  )

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        enabled,
        maxDaily,
        symbols: [...symbols].sort(),
        strategies: [...strategies].sort(),
        cycles: [...cycles].sort(),
        cycleLimits,
        feedSources: [...feedSources].sort(),
        outcomeAlertEnabled,
        recapEnabled,
        recapHour,
        aiWindowHours,
        aiWindowLimit,
        aiUserWindowLimit,
        aiUserCooldownSec,
      }),
    [
      enabled,
      maxDaily,
      symbols,
      strategies,
      cycles,
      cycleLimits,
      feedSources,
      outcomeAlertEnabled,
      recapEnabled,
      recapHour,
      aiWindowHours,
      aiWindowLimit,
      aiUserWindowLimit,
      aiUserCooldownSec,
    ],
  )

  const isDirty = webhookURL.trim().length > 0 || currentSnapshot !== initialSnapshot

  const resetForm = () => {
    setEnabled(config.enabled)
    setWebhookURL('')
    setMaxDaily(String(config.max_daily_signals))
    setSymbols(config.symbols ?? [])
    setStrategies(config.strategies ?? [])
    setCycles(config.cycles ?? [])
    setCycleLimits(buildInitialCycleLimits())
    setFeedSources(config.feed_sources ?? [])
    setOutcomeAlertEnabled(config.outcome_alert_enabled ?? false)
    setRecapEnabled(config.recap_enabled)
    setRecapHour(config.recap_hour_wib)
    setAiWindowHours(String(config.ai_window_hours ?? 5))
    setAiWindowLimit(String(config.ai_window_limit ?? 200))
    setAiUserWindowLimit(String(config.ai_user_window_limit ?? 15))
    setAiUserCooldownSec(String(config.ai_user_cooldown_sec ?? 20))
    setNotice(null)
  }

  const parsedLimit = Number(maxDaily)
  const limitValid =
    maxDaily.trim() !== '' && Number.isInteger(parsedLimit) && parsedLimit >= 0 && parsedLimit <= 50

  const parsedAIWindowHours = Number(aiWindowHours)
  const aiWindowHoursValid =
    aiWindowHours.trim() !== '' &&
    Number.isInteger(parsedAIWindowHours) &&
    parsedAIWindowHours >= 1 &&
    parsedAIWindowHours <= 24

  const parsedAIWindowLimit = Number(aiWindowLimit)
  const aiWindowLimitValid =
    aiWindowLimit.trim() !== '' &&
    Number.isInteger(parsedAIWindowLimit) &&
    parsedAIWindowLimit >= 10 &&
    parsedAIWindowLimit <= 2000

  const parsedAIUserWindowLimit = Number(aiUserWindowLimit)
  const aiUserWindowLimitValid =
    aiUserWindowLimit.trim() !== '' &&
    Number.isInteger(parsedAIUserWindowLimit) &&
    parsedAIUserWindowLimit >= 0 &&
    parsedAIUserWindowLimit <= 500

  const parsedAIUserCooldownSec = Number(aiUserCooldownSec)
  const aiUserCooldownSecValid =
    aiUserCooldownSec.trim() !== '' &&
    Number.isInteger(parsedAIUserCooldownSec) &&
    parsedAIUserCooldownSec >= 5 &&
    parsedAIUserCooldownSec <= 300

  const aiQuotaValid =
    aiWindowHoursValid && aiWindowLimitValid && aiUserWindowLimitValid && aiUserCooldownSecValid

  const filteredSymbols = useMemo(() => {
    const q = pairSearch.trim().toUpperCase()
    const base = config.available_symbols ?? []
    if (!q) return base
    return base.filter((s) => s.includes(q))
  }, [config.available_symbols, pairSearch])

  const parsedCycleLimits = useMemo(() => {
    const out: Record<string, number> = {}
    for (const [k, raw] of Object.entries(cycleLimits)) {
      const trimmed = raw.trim()
      if (!trimmed) continue
      const n = Number(trimmed)
      if (Number.isInteger(n) && n > 0 && n <= 50) {
        out[k] = n
      }
    }
    return out
  }, [cycleLimits])

  const cycleLimitsValid = useMemo(() => {
    return Object.values(cycleLimits).every((raw) => {
      const trimmed = raw.trim()
      if (!trimmed) return true
      const n = Number(trimmed)
      return Number.isInteger(n) && n >= 0 && n <= 50
    })
  }, [cycleLimits])

  const save = useMutation({
    mutationFn: () =>
      adminSystemApi.updateDiscordConfig({
        enabled,
        webhook_url: webhookURL.trim() || undefined,
        max_daily_signals: limitValid ? parsedLimit : 3,
        symbols,
        strategies,
        cycles,
        cycle_limits: parsedCycleLimits,
        feed_sources: feedSources,
        outcome_alert_enabled: outcomeAlertEnabled,
        recap_enabled: recapEnabled,
        recap_hour_wib: recapHour,
        ai_window_hours: aiWindowHoursValid ? parsedAIWindowHours : 5,
        ai_window_limit: aiWindowLimitValid ? parsedAIWindowLimit : 200,
        ai_user_window_limit: aiUserWindowLimitValid ? parsedAIUserWindowLimit : 15,
        ai_user_cooldown_sec: aiUserCooldownSecValid ? parsedAIUserCooldownSec : 20,
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['admin', 'system', 'discord'], updated)
      setWebhookURL('')
      setNotice({
        kind: 'success',
        text: 'Pengaturan Discord disimpan. Berlaku di Runner maksimal 30 detik tanpa restart.',
      })
    },
    onError: (err) => {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan Discord.',
      })
    },
  })

  const testSignal = useMutation({
    mutationFn: () => adminSystemApi.testDiscordSignal(),
    onSuccess: () => {
      setPendingTest(null)
      setNotice({ kind: 'success', text: 'Contoh sinyal terkirim ke channel Discord.' })
    },
    onError: (err) => {
      setPendingTest(null)
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengirim contoh sinyal.',
      })
    },
  })

  const testRecap = useMutation({
    mutationFn: () => adminSystemApi.testDiscordRecap(),
    onSuccess: () => {
      setPendingTest(null)
      setNotice({ kind: 'success', text: 'Rekap harian terkirim ke channel Discord.' })
    },
    onError: (err) => {
      setPendingTest(null)
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengirim rekap harian.',
      })
    },
  })

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    setNotice(null)
    if (!limitValid) {
      setNotice({ kind: 'error', text: 'Batas sinyal harian harus angka bulat 0 sampai 50.' })
      return
    }
    if (!cycleLimitsValid) {
      setNotice({ kind: 'error', text: 'Batas sinyal per cycle harus angka bulat 0 sampai 50.' })
      return
    }
    if (enabled && !config.has_webhook && !webhookURL.trim()) {
      setNotice({ kind: 'error', text: 'Masukkan URL Webhook Discord terlebih dahulu.' })
      return
    }
    save.mutate()
  }

  return (
    <div className="space-y-5">
      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      <form id="discord-config-form" onSubmit={handleSubmit} className="space-y-5">
        {/* Status & Webhook */}
        <Card>
          <CardHeader className="border-b border-border/70 pb-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-sm">Siaran Sinyal Discord</CardTitle>
                  <Badge variant={enabled ? 'solid' : 'default'}>
                    {enabled ? 'Aktif' : 'Nonaktif'}
                  </Badge>
                  <Badge variant="muted" className="tabular-nums">
                    Hari ini: {config.sent_today}
                    {config.max_daily_signals > 0 ? ` / ${config.max_daily_signals}` : ' (∞)'}
                  </Badge>
                </div>
                <CardDescription className="text-xs">
                  Kirim sinyal gratis pilihan ke channel Discord komunitas dengan kuota harian dan rekap otomatis.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2.5 self-start sm:self-auto">
                <Label htmlFor="discord-enabled" className="cursor-pointer text-xs font-medium">
                  Aktifkan Siaran
                </Label>
                <Switch
                  id="discord-enabled"
                  checked={enabled}
                  onCheckedChange={setEnabled}
                  aria-label="Aktifkan siaran Discord"
                />
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-5">
            <div className="space-y-1.5">
              <Label htmlFor="discord-webhook" className="text-xs font-medium">
                Discord Webhook URL
              </Label>
              <Input
                id="discord-webhook"
                type="password"
                autoComplete="off"
                value={webhookURL}
                onChange={(e) => setWebhookURL(e.target.value)}
                placeholder={
                  config.has_webhook
                    ? `Tersimpan: ${config.webhook_url_masked} (kosongkan jika tidak diubah)`
                    : 'https://discord.com/api/webhooks/...'
                }
              />
              <p className="text-[11px] text-muted-foreground">
                Disimpan terenkripsi di server. Hanya menerima URL resmi <code>discord.com/api/webhooks/...</code>.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!config.has_webhook || testSignal.isPending}
                isLoading={testSignal.isPending}
                onClick={() => {
                  setNotice(null)
                  setPendingTest('signal')
                }}
                className="gap-1.5"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Uji Sinyal
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!config.has_webhook || testRecap.isPending}
                isLoading={testRecap.isPending}
                onClick={() => {
                  setNotice(null)
                  setPendingTest('recap')
                }}
                className="gap-1.5"
              >
                <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                Uji Rekap
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Kuota & Filter */}
        <Card>
          <CardHeader className="border-b border-border/70 pb-4">
            <CardTitle className="text-sm">Kuota &amp; Filter Sinyal</CardTitle>
            <CardDescription className="text-xs">
              Kosongkan pilihan filter jika ingin mengizinkan semua item pada kategori tersebut.
            </CardDescription>
          </CardHeader>

          <CardContent className="divide-y divide-border/60 pt-5">
            {/* Kuota Harian */}
            <div className="space-y-2.5 pb-5">
              <Label htmlFor="discord-daily-limit" className="text-xs font-medium">
                Batas Sinyal per Hari (Reset 18:00 NY)
              </Label>
              <div className="flex flex-wrap items-center gap-2">
                {DAILY_LIMIT_PRESETS.map((p) => {
                  const active = limitValid && parsedLimit === p.value
                  return (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => setMaxDaily(String(p.value))}
                      className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-foreground bg-foreground text-background'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {p.label}
                    </button>
                  )
                })}
                <Input
                  id="discord-daily-limit"
                  type="number"
                  min={0}
                  max={50}
                  step={1}
                  value={maxDaily}
                  onChange={(e) => setMaxDaily(e.target.value)}
                  className="h-8 w-20 text-center text-xs tabular-nums"
                />
              </div>
              {!limitValid && (
                <p className="text-[11px] text-destructive">Masukkan bilangan bulat 0 sampai 50.</p>
              )}
            </div>

            {/* Strategi */}
            <div className="space-y-2.5 py-5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-medium">Strategi</Label>
                <span className="text-[11px] text-muted-foreground">
                  {strategies.length === 0 ? 'Semua strategi' : `${strategies.length} dipilih`}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {STRATEGY_OPTIONS.map((st) => {
                  const active = strategies.includes(st.key)
                  return (
                    <button
                      key={st.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStrategies((prev) => toggleItem(prev, st.key))}
                      className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-foreground bg-foreground text-background'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {st.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Time Cycle & Kuota per Cycle */}
            <div className="space-y-3 py-5">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <Label className="text-xs font-medium">Time Cycle &amp; Kuota per Cycle</Label>
                  <p className="text-[11px] text-muted-foreground">
                    Pilih cycle yang diizinkan (kosong = semua). Isi angka di kanan jika ingin membatasi jumlah sinyal per hari khusus cycle tersebut.
                  </p>
                </div>
                {(cycles.length > 0 || Object.keys(parsedCycleLimits).length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setCycles([])
                      setCycleLimits({})
                    }}
                    className="self-start text-[11px] font-medium text-muted-foreground underline hover:text-foreground sm:self-auto"
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {(config.available_cycles ?? []).map((cyc) => {
                  const active = cycles.includes(cyc.key)
                  const rawLim = cycleLimits[cyc.key] ?? ''
                  const limNum = parsedCycleLimits[cyc.key] ?? 0
                  const sentCount = config.sent_today_by_cycle?.[cyc.key] ?? 0
                  const dimmed = cycles.length > 0 && !active
                  return (
                    <div
                      key={cyc.key}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                        active
                          ? 'border-foreground/50 bg-secondary/40'
                          : dimmed
                            ? 'border-border/50 bg-muted/20 opacity-65'
                            : 'border-border/80 bg-background'
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCycles((prev) => toggleItem(prev, cyc.key))}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span
                          aria-hidden="true"
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold ${
                            active
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-border bg-background text-transparent'
                          }`}
                        >
                          ✓
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">{cyc.label}</p>
                          <p className="text-[10.5px] tabular-nums text-muted-foreground">
                            Hari ini: {sentCount}
                            {limNum > 0 ? ` / ${limNum}` : ''}
                          </p>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <Input
                          type="number"
                          min={0}
                          max={50}
                          step={1}
                          value={rawLim}
                          onChange={(e) =>
                            setCycleLimits((prev) => ({ ...prev, [cyc.key]: e.target.value }))
                          }
                          placeholder="∞"
                          aria-label={`Batas harian ${cyc.label}`}
                          className="h-7 w-14 px-1.5 text-center text-xs tabular-nums"
                        />
                        <span className="text-[10.5px] text-muted-foreground">/hr</span>
                      </div>
                    </div>
                  )
                })}
              </div>
              {!cycleLimitsValid && (
                <p className="text-[11px] text-destructive">
                  Batas harian tiap cycle harus bilangan bulat 0 sampai 50.
                </p>
              )}
            </div>

            {/* Filter Pair */}
            <div className="space-y-3 py-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <Label className="text-xs font-medium">Filter Pair</Label>
                  <p className="text-[11px] text-muted-foreground">
                    {symbols.length === 0
                      ? 'Semua pair aktif diizinkan'
                      : `${symbols.length} pair dipilih: ${symbols.slice(0, 6).join(', ')}${symbols.length > 6 ? '…' : ''}`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSymbols(['XAUUSD'])}
                    className="h-8 text-xs"
                  >
                    Fokus XAUUSD
                  </Button>
                  <div className="relative w-full sm:w-44">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      value={pairSearch}
                      onChange={(e) => setPairSearch(e.target.value)}
                      placeholder="Cari pair..."
                      aria-label="Cari pair"
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  {symbols.length > 0 && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSymbols([])}>
                      Reset
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-border/70 bg-muted/20 p-2.5">
                {filteredSymbols.length === 0 ? (
                  <p className="py-2 text-xs text-muted-foreground">Tidak ada pair cocok.</p>
                ) : (
                  filteredSymbols.map((sym) => {
                    const active = symbols.includes(sym)
                    return (
                      <button
                        key={sym}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSymbols((prev) => toggleItem(prev, sym))}
                        className={`rounded-md border px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-foreground bg-foreground text-background'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {sym}
                      </button>
                    )
                  })
                )}
              </div>
            </div>

            {/* Broker Feed (Opsional) */}
            {(config.available_feeds ?? []).length > 0 && (
              <div className="space-y-2.5 pt-5">
                <div className="flex items-center justify-between">
                  <div>
                    <Label className="text-xs font-medium">Broker Feed (Opsional)</Label>
                    <p className="text-[11px] text-muted-foreground">
                      Kosong = semua feed (otomatis anti-duplikat 30 menit lintas feed untuk setup yang sama).
                    </p>
                  </div>
                  {feedSources.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFeedSources([])}
                      className="text-[11px] font-medium text-muted-foreground underline hover:text-foreground"
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {config.available_feeds.map((feed) => {
                    const active = feedSources.includes(feed)
                    return (
                      <button
                        key={feed}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFeedSources((prev) => toggleItem(prev, feed))}
                        className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-foreground bg-foreground text-background'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {feed}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Alert Hasil TP / SL */}
        <Card>
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <CardTitle className="text-sm">Alert Hasil TP / SL</CardTitle>
                <CardDescription className="text-xs">
                  Kirim alert otomatis saat sinyal menyentuh TP atau SL (dilengkapi nomor kode, tautan ke pesan entry, dan pembaruan status kartu entry).
                </CardDescription>
              </div>
              <Switch
                id="discord-outcome-alert-enabled"
                checked={outcomeAlertEnabled}
                onCheckedChange={setOutcomeAlertEnabled}
                aria-label="Aktifkan alert hasil TP atau SL Discord"
              />
            </div>
          </CardHeader>
        </Card>

        {/* Rekap Harian */}
        <Card>
          <CardHeader className="border-b border-border/70 pb-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <CardTitle className="text-sm">Rekap Harian Otomatis</CardTitle>
                <CardDescription className="text-xs">
                  Kirim ringkasan TP, SL, Running, dan Net R hanya pada hari yang memiliki sinyal terkirim.
                </CardDescription>
              </div>
              <Switch
                id="discord-recap-enabled"
                checked={recapEnabled}
                onCheckedChange={setRecapEnabled}
                aria-label="Aktifkan rekap harian Discord"
              />
            </div>
          </CardHeader>

          <CardContent className="pt-5">
            <div className="w-full space-y-1.5 sm:max-w-xs">
              <Label htmlFor="discord-recap-hour" className="text-xs font-medium">
                Jam Kirim Rekap (WIB)
              </Label>
              <Select
                id="discord-recap-hour"
                value={String(recapHour)}
                onChange={(e) => setRecapHour(Number(e.target.value))}
                disabled={!recapEnabled}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={String(h)}>
                    {String(h).padStart(2, '0')}:00 WIB ({h < 12 ? 'rekap hari kemarin' : 'rekap hari ini'})
                  </option>
                ))}
              </Select>
              <p className="text-xs text-muted-foreground">
                {config.last_recap_date
                  ? `Rekap terakhir terkirim untuk tanggal ${config.last_recap_date}.`
                  : 'Belum pernah mengirim rekap harian otomatis.'}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Kuota Sesi ILA AI (Discord) */}
        <Card>
          <CardHeader className="border-b border-border/70 pb-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-sm">Kuota Sesi ILA AI (Discord)</CardTitle>
                <CardDescription className="text-xs">
                  Pantau pemakaian sesi aktif secara real-time dan atur batas pesan per jendela sesi bergulir untuk channel komunitas.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {(() => {
                  const st = config.ai_quota_status
                  if (!st) {
                    return <Badge variant="muted">Menunggu Runner</Badge>
                  }
                  if (!st.bot_active) {
                    return <Badge variant="muted">Bot Tidak Aktif</Badge>
                  }
                  if (st.window_active && st.window_remaining <= 0) {
                    return (
                      <Badge
                        variant="outline"
                        className="border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                      >
                        Kuota Penuh
                      </Badge>
                    )
                  }
                  if (st.window_active) {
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
                })()}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onRefreshQuota}
                  disabled={isRefreshingQuota}
                  aria-label="Segarkan status kuota sesi ILA AI"
                  className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isRefreshingQuota ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="divide-y divide-border/70 pt-0">
            {/* Ringkasan Progress Sesi Live */}
            <div className="space-y-4 py-5">
              {(() => {
                const st = config.ai_quota_status
                if (!st) {
                  return (
                    <p className="text-xs text-muted-foreground">
                      Status pemakaian sesi live belum terbaca dari Runner. Pengaturan di bawah tetap bisa diubah.
                    </p>
                  )
                }
                if (!st.bot_active) {
                  return (
                    <p className="text-xs text-muted-foreground">
                      Bot Discord ILA AI sedang nonaktif di Runner. Aktifkan token bot dan whitelist channel untuk mulai menghitung sesi.
                    </p>
                  )
                }

                const limit = Math.max(1, st.window_limit)
                const used = Math.max(0, st.window_used)
                const remaining = Math.max(0, st.window_remaining)
                const pct = Math.min(100, Math.round((used / limit) * 100))
                const barTone =
                  pct >= 100
                    ? 'bg-rose-500'
                    : pct >= 80
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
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
                          <span className="text-base font-semibold tracking-tight tabular-nums text-foreground">
                            {used} / {limit}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            pesan terpakai di sesi {st.window_hours} jam ini
                          </span>
                        </div>
                        <div className="flex items-baseline gap-2 text-xs tabular-nums">
                          <span className="text-muted-foreground">Sisa {remaining} pesan</span>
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
                          className={`h-full rounded-full transition-[width] duration-200 ease-out ${barTone}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 pt-1 sm:grid-cols-3">
                      <div className="flex items-start gap-2.5">
                        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-[11px] text-muted-foreground">Reset Sesi</p>
                          {st.window_active ? (
                            <p className="text-xs font-medium tabular-nums text-foreground">
                              {st.window_ends_wib}{' '}
                              <span className="font-normal text-muted-foreground">
                                ({formatRemainingSecondsID(st.remaining_seconds)})
                              </span>
                            </p>
                          ) : (
                            <p className="text-xs font-medium text-foreground">
                              Menunggu pesan pertama
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-[11px] text-muted-foreground">Member Aktif Sesi Ini</p>
                          <p className="text-xs font-medium tabular-nums text-foreground">
                            {st.active_users} user{' '}
                            <span className="font-normal text-muted-foreground">
                              · {st.user_window_limit > 0 ? `maks ${st.user_window_limit}/user` : 'tanpa batas pribadi'}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-2.5">
                        <RotateCcw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-[11px] text-muted-foreground">Cooldown Aktif</p>
                          <p className="text-xs font-medium tabular-nums text-foreground">
                            {st.user_cooldown_sec} detik{' '}
                            <span className="font-normal text-muted-foreground">/ user</span>
                          </p>
                        </div>
                      </div>
                    </div>
                  </>
                )
              })()}
            </div>

            {/* Form Pengaturan Kuota Sesi */}
            <div className="grid gap-4 py-5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="discord-ai-window-hours" className="text-xs font-medium">
                  Durasi Sesi (Jam)
                </Label>
                <Input
                  id="discord-ai-window-hours"
                  type="number"
                  min={1}
                  max={24}
                  step={1}
                  value={aiWindowHours}
                  onChange={(e) => setAiWindowHours(e.target.value)}
                  className="h-9 text-xs tabular-nums"
                />
                <p className="text-[11px] text-muted-foreground">
                  Rentang 1–24 jam (bawaan: 5 jam per sesi).
                </p>
                {!aiWindowHoursValid && (
                  <p className="text-[11px] text-destructive">Isi bilangan bulat 1 sampai 24.</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="discord-ai-window-limit" className="text-xs font-medium">
                  Kuota Channel per Sesi (Pesan)
                </Label>
                <Input
                  id="discord-ai-window-limit"
                  type="number"
                  min={10}
                  max={2000}
                  step={1}
                  value={aiWindowLimit}
                  onChange={(e) => setAiWindowLimit(e.target.value)}
                  className="h-9 text-xs tabular-nums"
                />
                <p className="text-[11px] text-muted-foreground">
                  Kuota bersama seluruh member di 1 channel (10–2000, bawaan: 200).
                </p>
                {!aiWindowLimitValid && (
                  <p className="text-[11px] text-destructive">Isi bilangan bulat 10 sampai 2000.</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="discord-ai-user-window-limit" className="text-xs font-medium">
                  Batas per User per Sesi (Pesan)
                </Label>
                <Input
                  id="discord-ai-user-window-limit"
                  type="number"
                  min={0}
                  max={500}
                  step={1}
                  value={aiUserWindowLimit}
                  onChange={(e) => setAiUserWindowLimit(e.target.value)}
                  className="h-9 text-xs tabular-nums"
                />
                <p className="text-[11px] text-muted-foreground">
                  Isi 0 untuk menonaktifkan batas pribadi dan murni berbagi kuota channel (bawaan: 15).
                </p>
                {!aiUserWindowLimitValid && (
                  <p className="text-[11px] text-destructive">Isi bilangan bulat 0 sampai 500.</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="discord-ai-user-cooldown" className="text-xs font-medium">
                  Cooldown per User (Detik)
                </Label>
                <Input
                  id="discord-ai-user-cooldown"
                  type="number"
                  min={5}
                  max={300}
                  step={1}
                  value={aiUserCooldownSec}
                  onChange={(e) => setAiUserCooldownSec(e.target.value)}
                  className="h-9 text-xs tabular-nums"
                />
                <p className="text-[11px] text-muted-foreground">
                  Jeda minimum antar pertanyaan dari user yang sama (5–300 detik, bawaan: 20).
                </p>
                {!aiUserCooldownSecValid && (
                  <p className="text-[11px] text-destructive">Isi bilangan bulat 5 sampai 300.</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Sticky action bar agar tombol Simpan selalu terjangkau dari bagian mana pun */}
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 shadow-md backdrop-blur">
          <p className="text-xs text-muted-foreground">
            {isDirty
              ? 'Ada perubahan pengaturan yang belum disimpan.'
              : 'Semua pengaturan Discord sudah tersimpan.'}
          </p>
          <div className="flex items-center gap-2">
            {isDirty && (
              <Button type="button" variant="outline" size="sm" onClick={resetForm} className="gap-1.5">
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </Button>
            )}
            <Button
              type="submit"
              size="sm"
              isLoading={save.isPending}
              disabled={!isDirty || !limitValid || !cycleLimitsValid || !aiQuotaValid}
              className="gap-1.5"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Simpan Pengaturan
            </Button>
          </div>
        </div>
      </form>

      <ConfirmReasonModal
        open={pendingTest !== null}
        onClose={() => setPendingTest(null)}
        onConfirm={() => {
          if (pendingTest === 'signal') testSignal.mutate()
          else if (pendingTest === 'recap') testRecap.mutate()
        }}
        mode="simple"
        title={pendingTest === 'signal' ? 'Kirim Contoh Sinyal ke Discord?' : 'Kirim Uji Rekap Harian ke Discord?'}
        description={
          pendingTest === 'signal'
            ? 'Pesan contoh sinyal akan langsung muncul di channel Discord webhook aktif dan terlihat oleh anggota komunitas.'
            : 'Pesan rekap harian akan langsung dikirim ke channel Discord webhook aktif.'
        }
        confirmLabel={pendingTest === 'signal' ? 'Kirim Uji Sinyal' : 'Kirim Uji Rekap'}
        pending={testSignal.isPending || testRecap.isPending}
      />

      {/* Riwayat Kiriman Terbaru */}
      <Card>
        <CardHeader className="border-b border-border/70 pb-4">
          <CardTitle className="text-sm">Riwayat Kiriman Terbaru</CardTitle>
          <CardDescription className="text-xs">
            Sinyal yang terkirim ke Discord beserta hasil evaluasi otomatisnya.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {config.recent_broadcasts.length === 0 ? (
            <div className="px-6 py-8 text-center text-xs text-muted-foreground">
              Belum ada sinyal yang dikirim ke Discord.
            </div>
          ) : (
            <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Waktu</TableHead>
                    <TableHead>Pair</TableHead>
                    <TableHead>Arah</TableHead>
                    <TableHead>Cycle</TableHead>
                    <TableHead>Hasil</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {config.recent_broadcasts.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                        {formatDateTime(item.sent_at)}
                      </TableCell>
                      <TableCell className="font-mono text-xs font-semibold">
                        {item.symbol}
                        {item.feed_source && (
                          <span className="ml-1.5 font-normal text-muted-foreground">
                            {item.feed_source}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={
                            item.direction === 'BUY'
                              ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                              : 'border-rose-500/40 text-rose-600 dark:text-rose-400'
                          }
                        >
                          {item.direction}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {item.strategy_version.toUpperCase()} · {item.htf}/{item.ltf}
                      </TableCell>
                      <TableCell>{evalBadge(item)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
