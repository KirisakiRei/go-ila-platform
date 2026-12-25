import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, RotateCcw, Save, Search } from 'lucide-react'
import {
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
} from '@/components/ui'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { AdminTabs } from '@/features/admin/components/AdminTabs'
import { ConfirmReasonModal } from '@/features/admin/components/ConfirmReasonModal'
import { DiscordLiveStatusStrip } from '@/features/admin/discord/DiscordLiveStatusStrip'
import { DiscordBroadcastHistoryCard } from '@/features/admin/discord/DiscordBroadcastHistoryCard'
import { adminSystemApi } from '@/lib/system-api'
import type { DiscordSignalConfig } from '@/types/system'

const STRATEGY_OPTIONS = [
  { key: 'ila-2.0', label: 'ILA 2.0' },
  { key: 'ila-3.0', label: 'ILA 3.0' },
] as const

const DAILY_LIMIT_PRESETS = [
  { value: 1, label: '1 per hari' },
  { value: 2, label: '2 per hari' },
  { value: 3, label: '3 per hari' },
  { value: 5, label: '5 per hari' },
  { value: 0, label: 'Tanpa batas' },
] as const

type DiscordTabId = 'siaran' | 'filter' | 'ai' | 'roles'

const TIER_ROLE_FIELDS = [
  {
    key: 'early_access',
    label: 'Role ID Early Access',
    hint: 'Dipasang untuk pendaftar Pre-Register sebelum peluncuran resmi, lalu otomatis naik ke Plus.',
  },
  {
    key: 'basic',
    label: 'Role ID Tier Basic',
    hint: 'Dipasang otomatis untuk anggota aktif dengan paket Basic.',
  },
  {
    key: 'plus',
    label: 'Role ID Tier Plus',
    hint: 'Mencakup paket Plus, Plus 3, Plus 5, Plus 10, dan Ultimate.',
  },
  {
    key: 'pioneer',
    label: 'Role ID Tier Pioneer',
    hint: 'Dipasang otomatis untuk anggota aktif dengan paket Pioneer.',
  },
] as const

function isSnowflakeOrEmpty(value: string): boolean {
  const trimmed = value.trim()
  return trimmed === '' || /^\d{17,20}$/.test(trimmed)
}

function toggleItem(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

function cleanCycleLabel(raw: string): string {
  return raw.replace(/\s*\(([^)]+)\)/g, ' · $1')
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
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
        <Skeleton className="h-72 w-full rounded-xl" />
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
    rse: data.role_sync_enabled,
    tri: data.tier_role_ids,
  })

  return (
    <div className="space-y-5">
      <PageHeader
        title="Siaran Discord"
        description="Pantau status siaran dan kuota ILA AI, atur filter sinyal, serta tinjau riwayat kiriman komunitas."
      />
      <DiscordWorkspace
        key={formKey}
        config={data}
        isRefreshingQuota={isFetching}
        onRefreshQuota={() => void refetch()}
      />
    </div>
  )
}

function DiscordWorkspace({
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

  const buildInitialTierRoles = () => ({
    early_access: config.tier_role_ids?.early_access ?? '',
    basic: config.tier_role_ids?.basic ?? '',
    plus: config.tier_role_ids?.plus ?? '',
    pioneer: config.tier_role_ids?.pioneer ?? '',
  })

  const [activeTab, setActiveTab] = useState<DiscordTabId>('siaran')
  const [enabled, setEnabled] = useState(config.enabled)
  const [webhookURL, setWebhookURL] = useState('')
  const [maxDaily, setMaxDaily] = useState(String(config.max_daily_signals))
  const [symbols, setSymbols] = useState<string[]>(config.symbols ?? [])
  const [strategies, setStrategies] = useState<string[]>(config.strategies ?? [])
  const [cycles, setCycles] = useState<string[]>(config.cycles ?? [])
  const [cycleLimits, setCycleLimits] = useState<Record<string, string>>(buildInitialCycleLimits)
  const [feedSources, setFeedSources] = useState<string[]>(config.feed_sources ?? [])
  const [outcomeAlertEnabled, setOutcomeAlertEnabled] = useState(
    config.outcome_alert_enabled ?? false,
  )
  const [recapEnabled, setRecapEnabled] = useState(config.recap_enabled)
  const [recapHour, setRecapHour] = useState(config.recap_hour_wib)
  const [aiWindowHours, setAiWindowHours] = useState(String(config.ai_window_hours ?? 5))
  const [aiWindowLimit, setAiWindowLimit] = useState(String(config.ai_window_limit ?? 200))
  const [aiUserWindowLimit, setAiUserWindowLimit] = useState(
    String(config.ai_user_window_limit ?? 15),
  )
  const [aiUserCooldownSec, setAiUserCooldownSec] = useState(
    String(config.ai_user_cooldown_sec ?? 20),
  )
  const [roleSyncEnabled, setRoleSyncEnabled] = useState(config.role_sync_enabled ?? false)
  const [tierRoleIDs, setTierRoleIDs] = useState<Record<string, string>>(buildInitialTierRoles)
  const [pairSearch, setPairSearch] = useState('')
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [pendingAction, setPendingAction] = useState<'signal' | 'recap' | 'sync-roles' | null>(null)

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
        roleSyncEnabled: config.role_sync_enabled ?? false,
        tierRoleIDs: buildInitialTierRoles(),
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
        roleSyncEnabled,
        tierRoleIDs,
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
      roleSyncEnabled,
      tierRoleIDs,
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
    setRoleSyncEnabled(config.role_sync_enabled ?? false)
    setTierRoleIDs(buildInitialTierRoles())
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

  const tierRolesValid = TIER_ROLE_FIELDS.every((f) => isSnowflakeOrEmpty(tierRoleIDs[f.key] ?? ''))
  const hasAnyTierRoleID = TIER_ROLE_FIELDS.some(
    (f) => (tierRoleIDs[f.key] ?? '').trim().length > 0,
  )

  const save = useMutation({
    mutationFn: () => {
      const cleanedRoles: Record<string, string> = {}
      for (const f of TIER_ROLE_FIELDS) {
        const trimmed = (tierRoleIDs[f.key] ?? '').trim()
        if (trimmed !== '') cleanedRoles[f.key] = trimmed
      }
      return adminSystemApi.updateDiscordConfig({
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
        role_sync_enabled: roleSyncEnabled,
        tier_role_ids: cleanedRoles,
      })
    },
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
      setPendingAction(null)
      setNotice({ kind: 'success', text: 'Contoh sinyal terkirim ke channel Discord.' })
    },
    onError: (err) => {
      setPendingAction(null)
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengirim contoh sinyal.',
      })
    },
  })

  const testRecap = useMutation({
    mutationFn: () => adminSystemApi.testDiscordRecap(),
    onSuccess: () => {
      setPendingAction(null)
      setNotice({ kind: 'success', text: 'Rekap harian terkirim ke channel Discord.' })
    },
    onError: (err) => {
      setPendingAction(null)
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengirim rekap harian.',
      })
    },
  })

  const syncRoles = useMutation({
    mutationFn: () => adminSystemApi.syncDiscordRoles(),
    onSuccess: (report) => {
      setPendingAction(null)
      const parts = [
        `Sinkronisasi role selesai`,
        `${report.total_linked} akun tertaut`,
        `${report.synced} disinkronkan`,
        `${report.updated} diperbarui`,
        `${report.skipped_not_member} belum di server`,
      ]
      if (report.failed > 0) parts.push(`${report.failed} gagal`)
      setNotice({
        kind: report.failed > 0 ? 'error' : 'success',
        text: `${parts.join(' · ')}.`,
      })
    },
    onError: (err) => {
      setPendingAction(null)
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menjalankan sinkronisasi role Discord.',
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
    if (!tierRolesValid) {
      setNotice({
        kind: 'error',
        text: 'Role ID Discord harus berupa angka snowflake 17 sampai 20 digit.',
      })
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

      {/* Zona 1: Status Live Siaran & Kuota Sesi ILA AI */}
      <DiscordLiveStatusStrip
        config={config}
        isRefreshingQuota={isRefreshingQuota}
        onRefreshQuota={onRefreshQuota}
        onTriggerTestSignal={() => {
          setNotice(null)
          setPendingAction('signal')
        }}
        onTriggerTestRecap={() => {
          setNotice(null)
          setPendingAction('recap')
        }}
        isTestingSignal={testSignal.isPending}
        isTestingRecap={testRecap.isPending}
      />

      {/* Zona 2: Konfigurasi Bertab */}
      <form id="discord-config-form" onSubmit={handleSubmit} className="space-y-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Pengaturan Siaran &amp; ILA AI</CardTitle>
            <CardDescription className="text-xs">
              Kelola webhook, jadwal rekap, filter sinyal, dan batas sesi ILA AI dari satu tempat.
            </CardDescription>
          </CardHeader>

          <CardContent className="pt-0">
            <AdminTabs
              ariaLabel="Kategori pengaturan Discord"
              activeTab={activeTab}
              onChange={setActiveTab}
              tabs={[
                { id: 'siaran', label: 'Siaran & Webhook' },
                { id: 'filter', label: 'Filter Sinyal' },
                { id: 'ai', label: 'Kuota ILA AI' },
                { id: 'roles', label: 'Role Tier' },
              ]}
            >
            {activeTab === 'siaran' && (
              <div className="divide-y divide-border/60">
                <div className="flex items-center justify-between gap-4 pb-5">
                  <div>
                    <Label htmlFor="discord-enabled" className="cursor-pointer text-xs font-medium">
                      Aktifkan Siaran Sinyal
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Kirim sinyal pilihan ke channel Discord komunitas secara otomatis.
                    </p>
                  </div>
                  <Switch
                    id="discord-enabled"
                    checked={enabled}
                    onCheckedChange={setEnabled}
                    aria-label="Aktifkan siaran Discord"
                  />
                </div>

                <div className="space-y-1.5 py-5">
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
                        ? `Tersimpan: ${config.webhook_url_masked} · kosongkan bila tidak diubah`
                        : 'https://discord.com/api/webhooks/...'
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Disimpan terenkripsi di server. Hanya menerima URL resmi{' '}
                    <code>discord.com/api/webhooks/...</code>.
                  </p>
                </div>

                <div className="space-y-2.5 py-5">
                  <Label htmlFor="discord-daily-limit" className="text-xs font-medium">
                    Batas Sinyal Harian · Reset 18:00 NY
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    {DAILY_LIMIT_PRESETS.map((p) => {
                      const active = limitValid && parsedLimit === p.value
                      return (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => setMaxDaily(String(p.value))}
                          className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-all active:scale-[0.97] ${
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
                    <p className="text-[11px] text-destructive">
                      Masukkan bilangan bulat 0 sampai 50.
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-4 py-5">
                  <div>
                    <Label
                      htmlFor="discord-outcome-alert-enabled"
                      className="cursor-pointer text-xs font-medium"
                    >
                      Alert Hasil TP / SL
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Kirim pembaruan otomatis saat sinyal menyentuh TP atau SL beserta tautan ke pesan entry.
                    </p>
                  </div>
                  <Switch
                    id="discord-outcome-alert-enabled"
                    checked={outcomeAlertEnabled}
                    onCheckedChange={setOutcomeAlertEnabled}
                    aria-label="Aktifkan alert hasil TP atau SL Discord"
                  />
                </div>

                <div className="space-y-4 pt-5">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <Label
                        htmlFor="discord-recap-enabled"
                        className="cursor-pointer text-xs font-medium"
                      >
                        Rekap Harian Otomatis
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        Kirim ringkasan TP, SL, Running, dan Net R hanya pada hari yang memiliki sinyal terkirim.
                      </p>
                    </div>
                    <Switch
                      id="discord-recap-enabled"
                      checked={recapEnabled}
                      onCheckedChange={setRecapEnabled}
                      aria-label="Aktifkan rekap harian Discord"
                    />
                  </div>

                  <div className="w-full space-y-1.5 sm:max-w-xs">
                    <Label htmlFor="discord-recap-hour" className="text-xs font-medium">
                      Jam Kirim Rekap · WIB
                    </Label>
                    <Select
                      id="discord-recap-hour"
                      value={String(recapHour)}
                      onChange={(e) => setRecapHour(Number(e.target.value))}
                      disabled={!recapEnabled}
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={String(h)}>
                          {String(h).padStart(2, '0')}:00 WIB ·{' '}
                          {h < 12 ? 'rekap hari kemarin' : 'rekap hari ini'}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'filter' && (
              <div className="divide-y divide-border/60">
                <div className="space-y-2.5 pb-5">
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
                          className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-all active:scale-[0.97] ${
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

                <div className="space-y-3 py-5">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <Label className="text-xs font-medium">Time Cycle &amp; Kuota per Cycle</Label>
                      <p className="text-[11px] text-muted-foreground">
                        Kosongkan pilihan untuk mengizinkan semua cycle. Isi angka di kanan bila ingin membatasi sinyal harian per cycle.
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
                      const labelClean = cleanCycleLabel(cyc.label)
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
                              <p className="truncate text-xs font-medium text-foreground">
                                {labelClean}
                              </p>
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
                              aria-label={`Batas harian ${labelClean}`}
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
                        className="h-8 text-xs transition-transform active:scale-[0.97]"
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
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setSymbols([])}
                        >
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
                            className={`rounded-md border px-2 py-1 font-mono text-[11px] font-medium transition-all active:scale-[0.97] ${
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

                {(config.available_feeds ?? []).length > 0 && (
                  <div className="space-y-2.5 pt-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label className="text-xs font-medium">Broker Feed</Label>
                        <p className="text-[11px] text-muted-foreground">
                          Kosongkan untuk semua feed dengan anti-duplikat otomatis 30 menit lintas feed.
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
                            className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-all active:scale-[0.97] ${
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
              </div>
            )}

            {activeTab === 'ai' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="discord-ai-window-hours" className="text-xs font-medium">
                    Durasi Sesi · Jam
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
                    Rentang 1 sampai 24 jam · bawaan 5 jam per sesi.
                  </p>
                  {!aiWindowHoursValid && (
                    <p className="text-[11px] text-destructive">Isi bilangan bulat 1 sampai 24.</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="discord-ai-window-limit" className="text-xs font-medium">
                    Kuota Channel per Sesi · Pesan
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
                    Kuota bersama seluruh anggota di satu channel · 10 sampai 2000 · bawaan 200.
                  </p>
                  {!aiWindowLimitValid && (
                    <p className="text-[11px] text-destructive">
                      Isi bilangan bulat 10 sampai 2000.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="discord-ai-user-window-limit" className="text-xs font-medium">
                    Batas per Pengguna per Sesi · Pesan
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
                    Isi 0 untuk menonaktifkan batas pribadi · bawaan 15 pesan per sesi.
                  </p>
                  {!aiUserWindowLimitValid && (
                    <p className="text-[11px] text-destructive">Isi bilangan bulat 0 sampai 500.</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="discord-ai-user-cooldown" className="text-xs font-medium">
                    Jeda Antar Pesan per Pengguna · Detik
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
                    Jeda minimum antar pertanyaan dari pengguna yang sama · 5 sampai 300 detik.
                  </p>
                  {!aiUserCooldownSecValid && (
                    <p className="text-[11px] text-destructive">Isi bilangan bulat 5 sampai 300.</p>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'roles' && (
              <div className="divide-y divide-border/60">
                <div className="flex items-center justify-between gap-4 pb-5">
                  <div>
                    <Label
                      htmlFor="discord-role-sync-enabled"
                      className="cursor-pointer text-xs font-medium"
                    >
                      Aktifkan Sinkronisasi Role Otomatis
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Pasang dan copot role tier Discord secara otomatis saat pengguna klaim akses,
                      pembayaran lunas, masa aktif berakhir, atau tautan Discord diputus.
                    </p>
                  </div>
                  <Switch
                    id="discord-role-sync-enabled"
                    checked={roleSyncEnabled}
                    onCheckedChange={setRoleSyncEnabled}
                    aria-label="Aktifkan sinkronisasi role Discord otomatis"
                  />
                </div>

                <div className="grid gap-5 py-5 sm:grid-cols-2 lg:grid-cols-4">
                  {TIER_ROLE_FIELDS.map((field) => {
                    const value = tierRoleIDs[field.key] ?? ''
                    const valid = isSnowflakeOrEmpty(value)
                    return (
                      <div key={field.key} className="space-y-1.5">
                        <Label htmlFor={`discord-role-${field.key}`} className="text-xs font-medium">
                          {field.label}
                        </Label>
                        <Input
                          id={`discord-role-${field.key}`}
                          type="text"
                          inputMode="numeric"
                          placeholder="1585961421177364511"
                          value={value}
                          onChange={(e) =>
                            setTierRoleIDs((prev) => ({
                              ...prev,
                              [field.key]: e.target.value,
                            }))
                          }
                          className="h-9 font-mono text-xs tabular-nums"
                        />
                        <p className="text-[11px] text-muted-foreground">{field.hint}</p>
                        {!valid && (
                          <p className="text-[11px] text-destructive">
                            Isi 17 sampai 20 digit angka Role ID Discord.
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-5">
                  <div className="space-y-0.5">
                    <p className="text-xs font-medium text-foreground">
                      Sinkronisasi Massal Anggota Tertaut
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Samakan role seluruh pengguna yang sudah menautkan Discord dengan status tier
                      aktif saat ini. Hanya role tier di atas yang diubah.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    isLoading={syncRoles.isPending}
                    disabled={isDirty || !hasAnyTierRoleID || !tierRolesValid}
                    onClick={() => {
                      setNotice(null)
                      setPendingAction('sync-roles')
                    }}
                    className="gap-1.5 transition-transform active:scale-[0.97]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Sinkronkan Semua Member
                  </Button>
                </div>
              </div>
            )}
            </AdminTabs>
          </CardContent>
        </Card>

        {/* Sticky action bar kondisional: hanya muncul saat ada perubahan belum disimpan */}
        {isDirty && (
          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 shadow-md backdrop-blur transition-all duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]">
            <p className="text-xs font-medium text-foreground">
              Ada perubahan pengaturan yang belum disimpan.
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={resetForm}
                className="gap-1.5 transition-transform active:scale-[0.97]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Batalkan
              </Button>
              <Button
                type="submit"
                size="sm"
                isLoading={save.isPending}
                disabled={!limitValid || !cycleLimitsValid || !aiQuotaValid || !tierRolesValid}
                className="gap-1.5 transition-transform active:scale-[0.97]"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Simpan Pengaturan
              </Button>
            </div>
          </div>
        )}
      </form>

      <ConfirmReasonModal
        open={pendingAction !== null}
        onClose={() => setPendingAction(null)}
        onConfirm={() => {
          if (pendingAction === 'signal') testSignal.mutate()
          else if (pendingAction === 'recap') testRecap.mutate()
          else if (pendingAction === 'sync-roles') syncRoles.mutate()
        }}
        mode="simple"
        title={
          pendingAction === 'signal'
            ? 'Kirim Contoh Sinyal ke Discord?'
            : pendingAction === 'recap'
              ? 'Kirim Uji Rekap Harian ke Discord?'
              : 'Sinkronkan Role Semua Member Tertaut?'
        }
        description={
          pendingAction === 'signal'
            ? 'Pesan contoh sinyal akan langsung muncul di channel Discord webhook aktif dan terlihat oleh anggota komunitas.'
            : pendingAction === 'recap'
              ? 'Pesan rekap harian akan langsung dikirim ke channel Discord webhook aktif.'
              : 'Sistem akan mencocokkan role Early Access, Basic, Plus, dan Pioneer seluruh anggota yang sudah menautkan akun Discord. Role admin dan komunitas lain tidak diubah.'
        }
        confirmLabel={
          pendingAction === 'signal'
            ? 'Kirim Uji Sinyal'
            : pendingAction === 'recap'
              ? 'Kirim Uji Rekap'
              : 'Mulai Sinkronisasi'
        }
        pending={testSignal.isPending || testRecap.isPending || syncRoles.isPending}
      />

      {/* Zona 3: Riwayat Kiriman Terpaginasi */}
      <DiscordBroadcastHistoryCard availableSymbols={config.available_symbols ?? []} />
    </div>
  )
}
