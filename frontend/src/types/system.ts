/** Tipe untuk pengaturan sistem, kesehatan, dan konten (plans/11 §11–13). */

export type SettingRow = {
  key: string
  label: string
  help: string
  kind: 'bool' | 'int' | 'string'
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

export type ClientVersionType = 'desktop' | 'mt5_ea' | 'mt4_ea' | 'android'

export type ClientVersionLatest = {
  desktop_win: string
  mt5_ea: string
  mt4_ea?: string
  android_apk: string
}

export type ClientVersionTypeSummary = {
  client_type: ClientVersionType
  latest_version: string
  total: number
  up_to_date: number
  outdated: number
  online: number
}

export type AdminClientVersionItem = {
  source: 'connector' | 'mobile_session'
  client_type: ClientVersionType
  user_id: string
  user_email: string
  user_name: string
  account_id?: string
  account_label?: string
  broker_server?: string
  device_name?: string
  current_version: string
  latest_version?: string
  outdated: boolean
  managed_vps?: boolean
  online: boolean
  last_seen_at?: string
}

export type AdminClientVersionsResponse = {
  latest: ClientVersionLatest
  summary: ClientVersionTypeSummary[]
  total_clients: number
  total_outdated: number
  total_up_to_date: number
  total_online: number
  items: AdminClientVersionItem[]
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

export type AccessMode = 'invite_only' | 'pre_register' | 'open'

export type PreRegisterPromoSummary = {
  code: string
  badge?: string
  description?: string
  allowed_plans: string[]
  max_redemptions: number
  remaining_quota: number
  activation_starts_at?: { wib: string; ny: string; utc: string }
  activation_ends_at?: { wib: string; ny: string; utc: string }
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
  /** Mode akses 3-state efektif: invite_only | pre_register | open. */
  access_mode?: AccessMode
  /** Jadwal peluncuran resmi untuk countdown pre-register & auto-launch. */
  launch_at?: { wib: string; ny: string; utc: string }
  /** Ringkasan kuota promo pra-peluncuran bila kupon aktif. */
  pre_register_promo?: PreRegisterPromoSummary | null
  /** Ambang hari penyembunyian sementara menu & checkout billing (0 = tampil penuh). */
  billing_hide_until_days_left?: number
  /** Ringkasan promo kupon fase Open wajib Discord bila aktif. */
  launch_promo?: PreRegisterPromoSummary | null
  /** Site key Cloudflare Turnstile bila aktif di server. */
  turnstile_site_key?: string
  /** Tautan komunitas publik yang dikelola dari dashboard admin. */
  social_links?: SocialLinks
}

export type PreRegisterPlanOption = {
  code: string
  name: string
  max_accounts: number
  promo_price_usd_cents: number
  renewal_price_usd_cents: number
  interval: string
  eligible: boolean
  eligibility?: {
    eligible: boolean
    blocking_reason?: string
    checks: Array<{ key: string; label: string; passed: boolean; detail?: string }>
    discord_linked: boolean
    discord_username?: string
    discord_age_days: number
    discord_member: boolean
    server_invite_url?: string
  }
}

export type PreRegisterStatusResponse = {
  access_mode: AccessMode
  server_time: { wib: string; ny: string; utc: string }
  launch_at?: { wib: string; ny: string; utc: string }
  coupon_configured: boolean
  coupon_code?: string
  promo_badge?: string
  promo_description?: string
  max_redemptions: number
  remaining_quota: number
  activation_starts_at?: { wib: string; ny: string; utc: string }
  activation_ends_at?: { wib: string; ny: string; utc: string }
  email_verified: boolean
  discord?: {
    configured: boolean
    linked: boolean
    discord_user_id?: string
    discord_username?: string
    linked_at?: { wib: string; ny: string; utc: string }
    account_age_days: number
    is_guild_member: boolean
    server_invite_url?: string
  }
  claimed: boolean
  claimed_plan_code?: string
  claimed_plan_name?: string
  claimed_period_start?: { wib: string; ny: string; utc: string }
  claimed_period_end?: { wib: string; ny: string; utc: string }
  plans: PreRegisterPlanOption[]
}

export type PreRegisterClaimResponse = {
  already_claimed: boolean
  plan_code: string
  plan_name: string
  invoice_number?: string
  period_start?: { wib: string; ny: string; utc: string }
  period_end?: { wib: string; ny: string; utc: string }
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

export type DiscordAIQuotaStatus = {
  bot_active: boolean
  window_active: boolean
  window_hours: number
  window_limit: number
  window_used: number
  window_remaining: number
  user_window_limit: number
  user_cooldown_sec: number
  active_users: number
  window_started_at?: string
  window_ends_at?: string
  window_ends_wib?: string
  remaining_seconds: number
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
  ai_window_hours: number
  ai_window_limit: number
  ai_user_window_limit: number
  ai_user_cooldown_sec: number
  ai_quota_status?: DiscordAIQuotaStatus
  role_sync_enabled: boolean
  tier_role_ids: Record<string, string>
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
  ai_window_hours: number
  ai_window_limit: number
  ai_user_window_limit: number
  ai_user_cooldown_sec: number
  role_sync_enabled: boolean
  tier_role_ids: Record<string, string>
}

export type DiscordRoleSyncReport = {
  total_linked: number
  synced: number
  updated: number
  skipped_not_member: number
  failed: number
}

export type BackupSnapshotItem = {
  filename: string
  kind: 'auto' | 'manual' | 'prerestore'
  size_bytes: number
  created_at: string
  sha256?: string
  sha256_short?: string
  verified: boolean
}

export type BackupOffsiteStatus = {
  enabled: boolean
  encrypted: boolean
  status: 'ok' | 'error' | 'not_configured'
  last_sync_at?: string
  last_file?: string
  remote_host?: string
  remote_path?: string
  remote_disk_free_bytes?: number
  error?: string
}

export type AdminBackupSummaryResponse = {
  last_snapshot?: BackupSnapshotItem
  disk_free_bytes: number
  master_key_version: number
  restore_ui_enabled: boolean
  platform_mode: 'normal' | 'read-only' | 'maintenance' | string
  two_factor_enabled: boolean
  active_job?: string
  schedule_label: string
  retention_daily: number
  retention_weekly: number
  max_upload_mb: number
  offsite: BackupOffsiteStatus
  items: BackupSnapshotItem[]
}

export type AdminBackupExportTicketResponse = {
  ticket: string
  download_filename: string
  expires_in_sec: number
  expires_at: string
}

export type AdminBackupRestorePreviewResponse = {
  preview_id: string
  source: 'server' | 'upload'
  filename: string
  confirm_phrase: string
  size_bytes: number
  pgdmp_valid: boolean
  sha256: string
  sha256_match: boolean
  object_count: number
  archive_master_key_version?: number
  server_master_key_version: number
  master_key_match: boolean
  warnings: string[]
  can_execute: boolean
  expires_at: string
  expires_in_sec: number
}

export type AdminBackupRestoreExecuteResponse = {
  restored_from: string
  pre_restore_snapshot: string
  completed_at: string
}
