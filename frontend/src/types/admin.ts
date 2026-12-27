/** Tipe data panel admin. Semua waktu memakai TimePair dari server. */
import type { Tier, TimePair } from './api'

export type AdminUserListItem = {
  id: string
  name: string
  email: string
  tier: Tier
  status: 'active' | 'suspended' | 'banned' | 'deleted'
  role: string
  role_code?: string
  telegram_linked: boolean
  /** Akun superadmin utama: tidak boleh dihapus dari panel. */
  is_protected?: boolean
  account_count: number
  created_at: TimePair
  last_login_at?: TimePair
  tier_expires_at?: TimePair
}

export type AdminDailySummaryBrief = {
  day: string
  win_count: number
  loss_count: number
  total_trades: number
  locked_at?: TimePair
  lock_reason?: string
}

export type AdminSubscriptionBrief = {
  plan_code: Tier
  status: string
  period_start: TimePair
  period_end: TimePair
  cancel_at_period_end: boolean
  scheduled_plan_code?: string
}

export type AdminUserDetail = AdminUserListItem & {
  username?: string
  phone?: string
  email_verified_at?: TimePair
  tier_started_at?: TimePair
  trial_used: boolean
  trial_started_at?: TimePair
  trial_expires_at?: TimePair
  grace_until?: TimePair
  suspended_at?: TimePair
  banned_at?: TimePair
  ban_reason?: string
  ban_category?: string
  internal_note?: string
  idle_warning: boolean
  notify_enabled: boolean
  onboarding_done?: boolean
  can_generate_invites?: boolean
  telegram_linked_at?: TimePair
  two_factor_enabled: boolean
  recovery_codes_left?: number
  active_session_count?: number
  invite_code_used?: string
  daily_summary?: AdminDailySummaryBrief
  subscription?: AdminSubscriptionBrief
}

export type AdminSLMoveRule = {
  trigger_r: number
  move_sl_to_r: number
}

export type AdminPartialCloseRule = {
  trigger_r: number
  percent: number
}

export type AdminAccountItem = {
  id: string
  label: string
  broker_type: string
  external_account_id: string
  mode: string
  risk_mode: string
  risk_percent: number
  lot_size?: number
  max_daily_trades?: number
  max_win_stop?: number
  target_rr?: number
  sl_rules?: AdminSLMoveRule[]
  partial_rules?: AdminPartialCloseRule[]
  execution_via?: string
  is_prop_firm?: boolean
  connector_type?: string
  connector_magic?: number
  default_leverage?: number
  margin_mode?: string
  is_active: boolean
  is_frozen: boolean
  is_dry_run: boolean
  frozen_at?: TimePair
  frozen_reason?: string
  last_verified_at?: TimePair
  last_error?: string
  connected?: boolean
  connector_online?: boolean
  connector_device?: string
  connector_version?: string
  broker_server?: string
  latency_ms?: number
  last_heartbeat_at?: TimePair
  open_positions_count?: number
  daily?: AdminDailySummaryBrief
}

export type AdminAccountBalanceItem = {
  account_id: string
  balance: number
  equity: number
  free_margin: number
  currency: string
  source?: string
  observed_at: TimePair
}

export type AdminPositionItem = {
  id: string
  user_id?: string
  user_name?: string
  user_email?: string
  broker_account_id?: string
  broker_account_label?: string
  broker_type?: string
  source_signal_id?: string
  ticket_number?: string
  symbol: string
  direction: string
  strategy_version: string
  htf?: string
  ltf?: string
  status: string
  lot_size?: number
  risk_percent?: number
  open_price: number
  stop_loss?: number
  take_profit?: number
  exit_price: number
  profit_loss: number
  currency?: string
  outcome_r: number
  is_dry_run: boolean
  breakeven_moved_at?: TimePair
  partial_closed_at?: TimePair
  opened_at: TimePair
  closed_at?: TimePair
}

export type AdminSubscriptionPair = {
  symbol: string
  feed_source?: string
  is_active: boolean
  broker_account_id?: string
}

export type AdminAccountPairStrategy = {
  broker_account_id: string
  symbol: string
  strategy: string
  is_enabled: boolean
}

export type AdminAccountPairTimeframe = {
  broker_account_id: string
  symbol: string
  strategy: string
  htf: string
  ltf: string
  is_watch: boolean
  is_auto: boolean
  bias_filter: string
  htf_type_filter: string
  target_rr?: number
  sl_rules?: AdminSLMoveRule[]
  partial_rules?: AdminPartialCloseRule[]
}

export type AdminUserWatchlist = {
  subscriptions: AdminSubscriptionPair[]
  strategies: AdminAccountPairStrategy[]
  timeframes: AdminAccountPairTimeframe[]
}

export type AdminUserSignalItem = {
  signal_id: string
  symbol: string
  strategy_version?: string
  htf?: string
  ltf?: string
  direction?: string
  broker_account_id?: string
  status: string
  reject_reason?: string
  eval_status?: string
  eval_r_lower?: number
  decided_at?: TimePair
  created_at: TimePair
}

export type AdminExecutionRecordItem = {
  id: string
  signal_id: string
  broker_account_id: string
  position_id?: string
  status: string
  failure_reason?: string
  created_at: TimePair
  completed_at?: TimePair
}

export type AdminUserTradingEvents = {
  signals: AdminUserSignalItem[]
  executions: AdminExecutionRecordItem[]
}

export type AdminLegalItem = {
  slug: string
  title: string
  version: string
  accepted_at: TimePair
  ip_hash: string
}

export type AdminNoteItem = {
  id: string
  author_id: string
  author_name: string
  body: string
  created_at: TimePair
}

export type AuditEntry = {
  id: string
  actor_id: string
  actor_type: string
  actor_email?: string
  action: string
  target_type: string
  target_id: string
  reason?: string
  before_state?: string
  after_state?: string
  request_id?: string
  created_at: TimePair
}

export type AuditCatalogEntry = {
  action: string
  group: string
  label: string
  sensitive: boolean
}

export type PublicPlanPromo = {
  code: string
  badge: string
  description?: string
  discount_type: 'percent' | 'fixed'
  discount_value: number
  promo_price_usd_cents: number
  allow_free_checkout: boolean
  max_redemptions: number
  remaining_quota: number
  ends_at: TimePair
  require_discord_link: boolean
  require_discord_member: boolean
  min_discord_age_days: number
}

export type CouponEligibilityCheck = {
  key: string
  label: string
  passed: boolean
  detail?: string
}

export type CouponEligibility = {
  eligible: boolean
  blocking_reason?: string
  checks: CouponEligibilityCheck[]
  discord_linked: boolean
  discord_username?: string
  discord_age_days: number
  discord_member: boolean
  server_invite_url?: string
}

export type PublicPlan = {
  code: Tier
  name: string
  description: string
  price_usd_cents: number
  compare_at_usd_cents?: number
  min_price_usd_cents?: number
  discount_percent?: number
  fx_rate?: number
  estimated_idr?: number
  compare_at_estimated_idr?: number
  interval: string
  promo?: string
  active_promo?: PublicPlanPromo
  features: Record<string, string>
  ila3_coming_soon: boolean
  active: boolean
  is_public?: boolean
}

export type PriceQuote = {
  plan_code: string
  plan_name: string
  billing_action: 'new' | 'renew' | 'upgrade' | 'downgrade' | 'downgrade_renewal' | string
  current_plan_code?: string
  subtotal_usd_cents: number
  proration_usd_cents?: number
  discount_usd_cents: number
  credit_used_usd_cents: number
  total_usd_cents: number
  min_floor_applied?: boolean
  can_checkout: boolean
  requires_schedule_downgrade?: boolean
  downgrade_no_coupon?: boolean
  renewal_opens_at?: TimePair
  renewal_blocked_reason?: string
  effective_period_start?: TimePair
  effective_period_end?: TimePair
  fx_rate?: number
  estimated_idr?: number
  coupon_code?: string
  coupon_label?: string
  allow_free_checkout?: boolean
  coupon_eligibility?: CouponEligibility
  promo?: string
}

export type BillingSubscription = {
  plan_code: string
  status: string
  period_start?: TimePair
  period_end: TimePair
  grace_until?: TimePair
  scheduled_plan_code?: string
  scheduled_at?: TimePair
}

/** AdminInvoiceItem adalah tagihan lintas pengguna di panel admin. */
export type AdminInvoiceItem = {
  id: string
  number: string
  user_id: string
  user_name?: string
  user_email: string
  plan_code: string
  billing_action?: string
  replaced_plan_code?: string
  rail?: 'fiat' | 'crypto' | string
  payable_currency?: string
  amount_usd_cents: number
  proration_usd_cents?: number
  discount_usd_cents: number
  credit_usd_cents: number
  total_usd_cents: number
  fx_rate?: number
  amount_idr?: number
  discount_idr?: number
  credit_idr?: number
  fee_idr?: number
  total_idr?: number
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'refunded'
  coupon_code?: string
  gateway?: string
  gateway_ref?: string
  payment_method?: string
  payment_url?: string
  va_number?: string
  payment_id?: string
  period_start: TimePair
  period_end: TimePair
  created_at: TimePair
  paid_at?: TimePair
  expires_at: TimePair
}



/** CreditCodeItem adalah voucher saldo yang bisa ditukar pengguna. */
export type CreditCodeItem = {
  id: string
  code: string
  amount_usd_cents: number
  max_redemptions: number
  max_per_user: number
  starts_at: TimePair
  ends_at: TimePair
  is_active: boolean
  redeemed: number
  status: 'active' | 'scheduled' | 'expired' | 'exhausted' | 'disabled'
}

export type CouponItem = {
  id: string
  code: string
  description: string
  discount_type: 'percent' | 'fixed'
  discount_value: number
  max_discount_usd_cents?: number
  min_amount_usd_cents: number
  applies_to_plans: string
  first_purchase_only: boolean
  allow_free_checkout: boolean
  require_verified_email: boolean
  require_discord_link: boolean
  require_discord_member: boolean
  min_discord_age_days: number
  prevent_repeat_free_promo: boolean
  show_on_pricing: boolean
  promo_badge?: string
  allowed_pairs?: string
  activation_starts_at?: TimePair
  activation_ends_at?: TimePair
  starts_at: TimePair
  ends_at: TimePair
  max_redemptions: number
  max_per_user: number
  is_active: boolean
  redeemed: number
  status: 'active' | 'scheduled' | 'expired' | 'exhausted' | 'disabled'
}

export type CreditEntry = {
  id: string
  delta_usd_cents: number
  balance_after_usd_cents: number
  kind: string
  reason: string
  created_at: TimePair
}

export type CreditSummary = {
  user_id: string
  balance_usd_cents: number
  history: CreditEntry[]
}

export type RevenueDay = {
  date: string
  paid_usd_cents: number
  refund_usd_cents: number
  net_usd_cents?: number
  count: number
}

export type RevenuePlanRow = {
  plan_code: string
  count: number
  paid_usd_cents: number
  total_idr: number
}

export type RevenueActionRow = {
  action: string
  count: number
  paid_usd_cents: number
}

export type RevenueRailRow = {
  rail: string
  count: number
  paid_usd_cents: number
  total_idr: number
}

export type RevenueReport = {
  from: TimePair
  to: TimePair
  gross_usd_cents: number
  refund_usd_cents: number
  net_usd_cents: number
  gross_idr?: number
  refund_idr?: number
  net_idr?: number
  paid_invoice_count?: number
  free_promo_count?: number
  daily: RevenueDay[]
  by_plan?: RevenuePlanRow[]
  by_action?: RevenueActionRow[]
  by_rail?: RevenueRailRow[]
}

export type TierBreakdownItem = {
  tier: string
  total: number
  billing_active: number
  invite_or_manual: number
}

export type RegistrationSourceBreakdown = {
  pre_register: number
  pre_register_claimed: number
  invite: number
  public: number
}

export type SubscriptionHealthBreakdown = {
  active: number
  scheduled: number
  grace: number
  scheduled_downgrade: number
  not_renewed: number
  not_renewed_in_period: number
  churn_rate_percent: number
}

export type CustomerReport = {
  from: TimePair
  to: TimePair
  total_users?: number
  new_users: number
  paid_users: number
  canceled: number
  trial_started: number
  tier_breakdown?: TierBreakdownItem[]
  sources?: RegistrationSourceBreakdown
  subscriptions?: SubscriptionHealthBreakdown
}

export type CouponReport = {
  from: TimePair
  to: TimePair
  items: { code: string; uses: number; free_uses?: number; discount_usd_cents: number }[]
}

export type OperationReport = {
  from: TimePair
  to: TimePair
  positions_opened: number
  positions_closed: number
  positions_dry_run: number
  notifications_sent: number
  notifications_failed: number
}

/** Aksi berlapis terhadap pengguna. Alasan wajib, email wajib untuk ban/hapus. */
export type UserActionPayload = {
  reason: string
  category?: string
  confirm_email?: string
  acknowledge?: boolean
}

/** Payload pembuatan akun pelanggan baru oleh admin. */
export type AdminCreateUserPayload = {
  name: string
  email: string
  username?: string
  password: string
  tier: Tier
}

// --- Katalog pair -----------------------------------------------------------

/** Satu pair pada katalog admin, lengkap dengan jumlah pelanggan aktif. */
export type AdminPairItem = {
  id: string
  symbol: string
  display_name: string
  category_id: string
  category_key: string
  group_id?: string
  group_key?: string
  aliases?: string
  correlated_symbols?: string
  sort_order: number
  is_enabled: boolean
  description?: string
  subscribers: number
  /** Sumber candle pilihan admin, mis. "ICMARKETS". Kosong = bawaan engine. */
  feed_source?: string
}

/** Sub-kategori (grup) di dalam sebuah kategori pair. */
export type AdminPairGroup = {
  id: string
  key: string
  label: string
  sort_order: number
  is_enabled: boolean
}

/** Kategori pair beserta grup dan pair di dalamnya. */
export type AdminPairCategory = {
  id: string
  key: string
  label: string
  sort_order: number
  is_enabled: boolean
  groups: AdminPairGroup[]
  pairs: AdminPairItem[]
}

/** Seluruh katalog pair untuk panel admin. */
export type AdminPairCatalog = {
  categories: AdminPairCategory[]
}

// --- RBAC -------------------------------------------------------------------

/** Satu role RBAC beserta permission yang dipegangnya. */
export type AdminRole = {
  id: string
  code: string
  name: string
  description: string
  /** Role bawaan sistem tidak dapat diubah atau dihapus. */
  is_system: boolean
  editable: boolean
  permissions: string[]
  user_count: number
  created_at: string
}

/** Satu kewenangan di katalog permission. */
export type AdminPermission = {
  key: string
  group: string
  label: string
  risk: 'rendah' | 'sedang' | 'tinggi'
  /** false berarti pelaku tidak boleh memberikan izin ini. */
  grantable: boolean
}

/** Katalog permission yang dikelompokkan untuk tampilan centang bergrup. */
export type AdminPermissionGroup = {
  group: string
  permissions: AdminPermission[]
}

/** Detail role beserta katalog permission yang bisa dipilih. */
export type AdminRoleDetail = AdminRole & {
  available_permissions: AdminPermission[]
}

// --- Sinyal admin -----------------------------------------------------------

/** Satu sinyal dari sudut pandang admin. */
export type AdminSignalItem = {
  signal_id: string
  symbol: string
  feed_source?: string
  htf?: string
  ltf?: string
  strategy_version: string
  engine_version: string
  direction: string
  entry_price: number
  stop_loss: number
  take_profit: number
  risk_reward: number
  status: string
  summary: string
  next_action: string
  published_at: TimePair
  updated_at?: TimePair
  expires_at: TimePair
  cancel_reason?: string
  /** Jumlah user yang menerima sinyal ini. */
  recipients: number
  /** Jumlah user yang benar-benar entry. */
  executed: number
}

/** Ringkasan satu cycle timeframe pada satu pair di panel admin. */
export type AdminSignalCycleSlot = {
  strategy: string
  htf: string
  ltf: string
  subscriber_count: number
  auto_account_count: number
  latest_signal?: AdminSignalItem
}

/** Ringkasan kondisi pantauan dan subscriber satu pair di panel admin. */
export type AdminSignalPairOverview = {
  symbol: string
  feed_source: string
  display_name?: string
  total_subscribers: number
  total_auto_accounts: number
  executed_recent: number
  cycles: AdminSignalCycleSlot[]
}

/** Nasib sinyal pada satu user. */
export type AdminSignalRecipient = {
  user_id: string
  user_name: string
  user_email: string
  broker_account_id?: string
  broker_account_label?: string
  broker_type?: string
  status: string
  reject_reason?: string
  position_id?: string
  decided_at?: TimePair
  created_at: TimePair
}

/** Satu perubahan status sinyal. */
export type AdminSignalEvent = {
  user_id: string
  user_name?: string
  user_email?: string
  from_status?: string
  to_status: string
  reason?: string
  created_at: TimePair
}

/** Klaim eksekusi satu sinyal pada satu akun. */
export type AdminSignalExecution = {
  user_id: string
  user_name?: string
  user_email?: string
  broker_account_id: string
  broker_account_label?: string
  broker_type?: string
  status: string
  created_at: TimePair
}

/** Perjalanan lengkap satu sinyal. */
export type AdminSignalTrace = {
  signal: AdminSignalItem
  recipients: AdminSignalRecipient[]
  events: AdminSignalEvent[]
  executions: AdminSignalExecution[]
  positions: AdminPositionItem[]
}
