/** Tipe untuk pengaturan sistem, kesehatan, dan konten (plans/11 §11–13). */

export type SettingRow = {
  key: string
  label: string
  help: string
  kind: 'bool' | 'int'
  value: string
  source: 'database' | 'env'
  danger: boolean
  min?: number
  max?: number
}

export type EngineOverview = {
  strategy: string
  connected: boolean
  engine_version?: string
  market_state?: string
  last_seen_at?: string
  last_error?: string
  stale: boolean
}

export type RunnerOverview = {
  connected: boolean
  version?: string
  last_seen?: string
  stale: boolean
}

export type BrokerHealth = {
  total: number
  connected: number
  error_count: number
  frozen: number
}

export type MaintenanceState = {
  mode: 'normal' | 'read-only' | 'maintenance'
  label: string
  reason: string
  expected_end?: string
  changed_at: string
  changed_by?: string
}

export type ServerMetricRange = '1d' | '7d' | '30d'

export type ServerMetricPoint = {
  timestamp: string
  cpu_percent: number
  ram_percent: number
  ram_used_mb: number
  disk_percent: number
  disk_used_gb: number
  load_1: number
}

export type ServerMetricSnapshot = {
  sampled_at: string
  cpu_percent: number
  ram_used_mb: number
  ram_total_mb: number
  ram_percent: number
  swap_used_mb: number
  swap_total_mb: number
  disk_used_gb: number
  disk_total_gb: number
  disk_percent: number
  load_1: number
  load_5: number
  load_15: number
  uptime_sec: number
  cpu_cores: number
  goroutines: number
}

export type ServerMetricSummary = {
  avg_cpu: number
  peak_cpu: number
  avg_ram: number
  peak_ram: number
  avg_disk: number
  peak_disk: number
  samples: number
}

export type ServerNodeReport = {
  node: string
  label: string
  role: string
  status: 'online' | 'stale' | 'offline'
  stale: boolean
  latest?: ServerMetricSnapshot
  summary: ServerMetricSummary
  series: ServerMetricPoint[]
}

export type ServerMetricsResponse = {
  range: ServerMetricRange
  bucket_label: string
  sample_interval_sec: number
  retention_days: number
  server_time: string
  nodes: ServerNodeReport[]
}

export type SystemOverview = {
  mode: MaintenanceState
  settings: SettingRow[]
  engines: EngineOverview[]
  runner: RunnerOverview
  broker_health: BrokerHealth
  announcements: number
  last_engine_seen?: string
  server_time: string
  server_time_pair: { wib: string; ny: string }
}

export type SupportNoteItem = {
  id: string
  user_id: string
  actor_id: string
  channel: string
  body: string
  is_pinned: boolean
  created_at: string
}

export type FaqItem = {
  id: string
  category: string
  question: string
  answer_md: string
  sort_order: number
  is_active: boolean
  updated_at: string
}

/** Satu butir bagian halaman: kartu, langkah, pertanyaan, atau sel tabel. */
export type PageItem = {
  label: string
  value: string
  note: string
  icon: string
  href: string
  sort_order: number
}

/** Jenis bagian yang punya bentuk render tetap di antarmuka. */
export type PageSectionKind =
  'prose' | 'cards' | 'steps' | 'faq' | 'table' | 'callout' | 'features' | 'stats'

/** Satu bagian halaman publik. */
export type PageSection = {
  key: string
  kind: PageSectionKind
  eyebrow: string
  title: string
  lead: string
  body: string
  layout: string
  sort_order: number
  is_published: boolean
  items: PageItem[]
}

/** Isi lengkap satu halaman publik. */
export type PageContent = {
  slug: string
  eyebrow: string
  title: string
  lead: string
  meta_title: string
  meta_description: string
  is_published: boolean
  updated_at: string
  sections: PageSection[]
}

/** Bentuk kiriman saat admin menyimpan halaman. */
export type PageContentPayload = {
  eyebrow: string
  title: string
  lead: string
  meta_title: string
  meta_description: string
  is_published: boolean
  sections: PageSection[]
}

export type AnnouncementItem = {
  id: string
  title: string
  body: string
  level: 'info' | 'warning' | 'critical'
  starts_at: string
  ends_at?: string
  is_active: boolean
  created_at: string
}

/** Jadwal pasar dalam dua zona: sesi mengikuti NY, hari akuntansi WIB. */
export type MarketWindow = {
  open: boolean
  label: string
  next_change: string
  next_label: string
  next_change_pair: { wib: string; ny: string; utc: string }
}

export type SocialLinks = {
  discord: string
  x: string
  telegram: string
}

export type PublicStatus = {
  mode: string
  message: string
  expected_end?: string
  server_time: string
  time_pair: { wib: string; ny: string; utc: string }
  market: MarketWindow
  /**
   * Platform sedang tertutup untuk pendaftar mandiri: pendaftaran publik dan
   * halaman harga publik ditutup. Akun baru hanya dari undangan admin.
   */
  invite_only: boolean
  /** Site key Cloudflare Turnstile bila aktif di server. */
  turnstile_site_key?: string
  /** Tautan komunitas publik yang dikelola dari dashboard admin. */
  social_links?: SocialLinks
}

export type DiscordCycleOption = {
  key: string
  label: string
}

export type DiscordBroadcastItem = {
  id: string
  signal_id: string
  symbol: string
  feed_source: string
  strategy_version: string
  htf: string
  ltf: string
  direction: string
  entry_price: number
  stop_loss: number
  take_profit: number
  risk_reward: number
  sent_date: string
  sent_at: string
  eval_status: string
  eval_r_lower: number
}

export type DiscordSignalConfig = {
  enabled: boolean
  has_webhook: boolean
  webhook_url_masked: string
  max_daily_signals: number
  sent_today: number
  sent_today_by_cycle: Record<string, number>
  today_wib: string
  symbols: string[]
  strategies: string[]
  cycles: string[]
  cycle_limits: Record<string, number>
  feed_sources: string[]
  outcome_alert_enabled: boolean
  recap_enabled: boolean
  recap_hour_wib: number
  last_recap_date: string
  available_symbols: string[]
  available_feeds: string[]
  available_cycles: DiscordCycleOption[]
  recent_broadcasts: DiscordBroadcastItem[]
}

export type UpdateDiscordSignalConfigPayload = {
  enabled: boolean
  webhook_url?: string
  clear_webhook?: boolean
  max_daily_signals: number
  symbols: string[]
  strategies: string[]
  cycles: string[]
  cycle_limits: Record<string, number>
  feed_sources: string[]
  outcome_alert_enabled: boolean
  recap_enabled: boolean
  recap_hour_wib: number
}
