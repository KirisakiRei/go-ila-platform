/** Bentuk balasan seragam dari backend (pkg/httpx). */

export type Tier = 'free' | 'basic' | 'plus' | 'plus_3' | 'plus_5' | 'plus_10' | 'ultimate' | 'pioneer'
export type Role = 'user' | 'admin' | 'superadmin' | 'support'

export type ApiResponse<T> = {
  success: boolean
  message: string
  data?: T
  meta?: PaginationMeta
  error?: string
  details?: unknown
}

export type PaginationMeta = {
  page: number
  current_page?: number
  per_page: number
  total: number
  total_items?: number
  total_pages: number
  has_more?: boolean
  sort?: string
  order?: string
  /** Penanda total hanya perkiraan pada tabel besar; tampilkan dengan "~". */
  approx_total?: boolean
  /** Kursor halaman berikutnya pada daftar panjang. */
  next_cursor?: string
}

/**
 * TimePair menyajikan satu waktu dalam dua zona. Server yang menghitung,
 * bukan browser, supaya hasilnya sama di perangkat mana pun (plans/22).
 */
export type TimePair = {
  utc: string
  wib: string
  ny: string
}

export type PromoPairRestriction = {
  coupon_code: string
  allowed_pairs: string[]
  locked_until?: string | null
}

export type User = {
  id: string
  name: string
  username: string
  username_updated_at?: string | null
  phone: string
  email: string
  role: Role
  tier: Tier
  tier_expires_at?: string | null
  max_symbols?: number
  promo_pair_restriction?: PromoPairRestriction | null
  registration_source?: 'public' | 'invite' | 'pre_register' | string
  can_generate_invites?: boolean
  /** Memutuskan apakah modal "masih di sini?" ditampilkan. */
  idle_warning: boolean
  email_verified_at: string | null
  created_at: string
  updated_at: string
}

/** identifier menerima email atau username dalam satu kolom. */
export type LoginPayload = {
  identifier: string
  password: string
  remember_me?: boolean
}

export type RegisterPayload = {
  /** Nama opsional; bila kosong backend memakai username. */
  name?: string
  username: string
  email: string
  phone?: string
  password: string
  /** Token sekali pakai hasil verifikasi OTP email pada langkah 1. */
  signup_token?: string
  /** Wajib true: backend menolak pendaftaran tanpa persetujuan. */
  accept_terms: boolean
  /**
   * Kode dari tautan undangan. Wajib saat platform sedang invite only;
   * diabaikan pada pendaftaran mandiri biasa.
   */
  invite_code?: string
  /** Token verifikasi Cloudflare Turnstile bila aktif di server. */
  turnstile_token?: string
}

export type RegisterOTPRequestPayload = {
  email: string
  invite_code?: string
  turnstile_token?: string
}

export type RegisterOTPResult = {
  email: string
  resend_after_seconds: number
  expires_in_seconds: number
}

export type RegisterOTPVerifyResult = {
  email: string
  signup_token: string
  expires_at: string
}

export type LoginResult = {
  /** "complete" berarti sesi sudah terbit; "two_factor_required" belum. */
  step?: 'complete' | 'two_factor_required'
  /** Diisi hanya saat langkah 2FA diperlukan. */
  challenge_id?: string
  expires_in_seconds?: number
  session_id?: string
  expires_at: string
  user: User
}

/** Hasil verifikasi 2FA: sama seperti login yang tuntas. */
export type VerifyTwoFactorResult = LoginResult & { step: 'complete' }

export type BrokerType =
  | 'matchtrader'
  | 'ctrader'
  | 'mt5'
  | 'mt4'
  | 'binance_futures'
  | 'bybit_futures'
  | 'okx_futures'
export type MarginMode = 'isolated' | 'cross'
export type AccountMode = 'manual' | 'auto'
export type ExecutionVia = 'cloud' | 'connector' | 'connector_fallback_cloud'
export type ConnectorStatus = 'online' | 'standby' | 'offline' | 'unconfigured'

export type ConnectorHealth = {
  status: ConnectorStatus
  execution_via: ExecutionVia
  is_prop_firm: boolean
  has_token: boolean
  client_type?: string
  device_name?: string
  client_version?: string
  broker_login_bound?: string
  broker_server?: string
  latency_ms: number
  balance: number
  equity: number
  currency?: string
  open_positions_count: number
  last_heartbeat_at?: string | null
  has_fcm: boolean
  managed_vps?: VPSSlotHealth | null
}

export type VPSSlotStatus =
  | 'QUEUED'
  | 'PROVISIONING'
  | 'RUNNING'
  | 'AUTH_FAILED'
  | 'INVALID_SERVER'
  | 'STOPPED'
  | 'ERROR'
  | 'DESTROYING'

export type VPSSlotHealth = {
  slot_id: string
  node_name?: string
  node_region?: string
  broker_server: string
  broker_login: string
  status: VPSSlotStatus
  last_error?: string
  restart_count: number
  ram_mb: number
  started_at?: string | null
  updated_at: string
}

export type VPSBrokerServerItem = {
  id: string
  server_name: string
  broker_brand: string
  is_prop_firm: boolean
  is_active: boolean
}

export type VPSUserQuota = {
  allowed_slots: number
  used_slots: number
}

export type VPSNodeStatus = 'ONLINE' | 'DRAINING' | 'OFFLINE'
export type VPSPoolType = 'mixed' | 'retail_only'
export type VPSSlotClass = 'retail' | 'prop_firm'

export type VPSNodeItem = {
  id: string
  name: string
  region: string
  allowed_ip: string
  pool_type: VPSPoolType
  max_slots: number
  used_slots: number
  max_retail_slots: number
  used_retail_slots: number
  max_prop_slots: number
  used_prop_slots: number
  active_prop_brands?: string[]
  status: VPSNodeStatus
  ram_used_mb: number
  ram_total_mb: number
  cpu_pct: number
  agent_version: string
  last_heartbeat_at?: string | null
  created_at: string
}

export type CreateVPSNodeResponse = {
  node: VPSNodeItem
  node_token: string
}

export type AdminVPSSlotItem = {
  id: string
  vps_node_id: string
  vps_node_name: string
  broker_account_id: string
  user_id: string
  user_email?: string
  account_label?: string
  broker_server: string
  broker_login: string
  slot_class: VPSSlotClass
  broker_brand?: string
  container_name: string
  status: VPSSlotStatus
  last_error?: string
  restart_count: number
  ram_mb: number
  started_at?: string | null
  updated_at: string
}

export type VPSBetaUserItem = {
  user_id: string
  name: string
  email: string
  tier: string
  allowed_slots: number
  used_slots: number
}

export type ILA3BetaUserItem = {
  user_id: string
  name: string
  email: string
  tier: string
  role: string
  allowed: boolean
}

export type CreateMT5AccountPayload = {
  label: string
  broker_type?: 'mt5' | 'mt4'
  mode?: AccountMode
  risk_mode?: RiskMode
  risk_percent?: number
  risk_basis?: RiskBasis
  risk_base_equity?: number
  lot_size?: number
  max_daily_trades?: number
  is_prop_firm?: boolean
}

export type ConnectorTokenResult = {
  account?: BrokerAccount
  account_id: string
  connector_token: string
  magic_number: number
}

export type ConnectorDownloadItem = {
  id: 'mt5-ea' | 'mt4-ea' | 'desktop-win' | 'android-apk' | string
  available: boolean
  filename: string
  version?: string
  download_url: string
}

export type ConnectorBootstrapResult = {
  account_id: string
  label: string
  broker_type: 'ctrader' | 'matchtrader' | string
  connector_token: string
  matchtrader_token?: string
  matchtrader_base_url?: string
  ctrader_account_id?: string
  ctrader_access_token?: string
  ctrader_refresh_token?: string
  ctrader_live?: boolean
  ctrader_client_id?: string
  ctrader_client_secret?: string
}

/** Mode risiko per akun: persentase ekuitas atau ukuran lot tetap. */
export type RiskMode = 'percent' | 'lot'

/** Acuan ekuitas saat mode risiko persen: dinamis (ekuitas berjalan) atau equity awal tetap. */
export type RiskBasis = 'dynamic' | 'initial_equity'

/** Permintaan simulasi risiko ke server. */
export type RiskSimRequest = {
  account_id?: string
  symbol: string
  entry_price: number
  stop_loss: number
  equity?: number
  mode?: RiskMode
  risk_percent?: number
  lot_size?: number
}

/** Satu baris tabel padanan persen (1%–5%). */
export type RiskTabelPersen = {
  risk_percent: number
  lots: number
  risk_amount: number
  warning: boolean
}

/** Satu baris tabel padanan lot. */
export type RiskTabelLot = {
  lots: number
  risk_amount: number
  risk_percent: number
  warning: boolean
}

/** Hasil simulasi risiko dari server. */
export type RiskSimResult = {
  /** Asal nilai per lot: "broker" | "katalog" | "kategori". */
  sumber_nilai: 'broker' | 'katalog' | 'kategori'
  value_per_lot: number
  contract_size: number
  min_lot: number
  max_lot: number
  lot_step: number
  equity: number
  currency?: string
  stop_distance: number
  mode: RiskMode
  hasil: {
    lots: number
    risk_amount: number
    risk_percent: number
    stop_distance: number
    warning: boolean
  }
  tabel: RiskTabelPersen[]
  tabel_lot: RiskTabelLot[]
  peringatan: string[]
}

export type SLMoveRule = {
  trigger_r: number
  move_sl_to_r: number
}

export type PartialCloseRule = {
  trigger_r: number
  percent: number
}

export type BrokerAccount = {
  id: string
  broker_type: BrokerType
  label: string
  external_account_id: string
  mode: AccountMode
  risk_mode: RiskMode
  risk_percent: number
  risk_basis?: RiskBasis
  risk_base_equity?: number
  lot_size: number
  max_daily_trades?: number
  max_win_stop?: number
  breakeven_enabled?: boolean
  breakeven_trigger_r?: number
  partial_close_enabled?: boolean
  partial_close_percent?: number
  partial_close_trigger_r?: number
  target_rr?: number | null
  sl_rules?: SLMoveRule[]
  partial_rules?: PartialCloseRule[]
  is_active: boolean
  is_frozen: boolean
  is_dry_run: boolean
  slot_exceeded?: boolean
  has_credential: boolean
  last_verified_at: string | null
  last_error: string
  connected: boolean
  balance: number
  equity: number
  free_margin: number
  currency?: string
  last_synced_at: string | null
  execution_via?: ExecutionVia
  is_prop_firm?: boolean
  connector_type?: string
  connector_magic?: number
  connector_health?: ConnectorHealth
  default_leverage?: number
  margin_mode?: MarginMode
}
export type CreateAccountPayload = {
  broker_type: BrokerType
  label: string
  mode: AccountMode
  risk_percent: number
  is_dry_run: boolean
  token?: string
  base_url?: string
  api_key?: string
  api_secret?: string
  passphrase?: string
  default_leverage?: number
  margin_mode?: MarginMode
  is_prop_firm?: boolean
  execution_via?: ExecutionVia
}

export type CryptoExchangeOption = {
  broker_type: BrokerType
  label: string
  enabled: boolean
}

export type CryptoConfig = {
  egress_ip: string
  default_leverage: number
  min_leverage: number
  max_leverage: number
  margin_modes: MarginMode[]
  exchanges: CryptoExchangeOption[]
}

export type UpdateAccountPayload = {
  label?: string
  mode?: AccountMode
  risk_mode?: RiskMode
  risk_percent?: number
  risk_basis?: RiskBasis
  risk_base_equity?: number
  lot_size?: number
  max_daily_trades?: number
  max_win_stop?: number
  apply_max_win_stop_global?: boolean
  breakeven_enabled?: boolean
  breakeven_trigger_r?: number
  partial_close_enabled?: boolean
  partial_close_percent?: number
  partial_close_trigger_r?: number
  target_rr?: number
  sl_rules?: SLMoveRule[]
  partial_rules?: PartialCloseRule[]
  is_active?: boolean
  is_dry_run?: boolean
  /** Diisi hanya saat token broker diganti; kosong berarti token lama dipakai. */
  token?: string
  api_key?: string
  api_secret?: string
  passphrase?: string
  default_leverage?: number
  margin_mode?: MarginMode
  base_url?: string
  is_prop_firm?: boolean
  execution_via?: ExecutionVia
}

export type StrategyVersion = 'ila-2.0' | 'ila-3.0'

/** Satu baris matriks saklar metode: satu akun dan status saklar tiap metode. */
export type StrategySwitchAccount = {
  account_id: string
  label: string
  broker_type: BrokerType | 'watch'
  is_active: boolean
  is_dry_run: boolean
  /** Nama metode -> saklar menyala. */
  strategies: Record<string, boolean>
  /** Nama metode -> apakah tier pengguna berhak. Metode tanpa hak disembunyikan. */
  allowed: Record<string, boolean>
}

/** Matriks saklar metode untuk satu pair. */
export type StrategySwitchMatrix = {
  symbol: string
  accounts: StrategySwitchAccount[]
}

/** Satu pasangan timeframe yang dikenal dari data sinyal nyata. */
export type TimeframePair = {
  htf: string
  ltf: string
  label: string
}

/** Saklar satu akun untuk satu pasangan timeframe. */
export type CycleBiasFilter = 'both' | 'bullish' | 'bearish'
export type CycleHTFTypeFilter = 'both' | 'erl' | 'irl'

export type TimeframeSwitchItem = {
  htf: string
  ltf: string
  /** Dipantau: sinyalnya diminta ke engine dan ditampilkan. */
  watch: boolean
  /** Diizinkan dieksekusi otomatis. Selalu false bila tidak dipantau. */
  auto: boolean
  /** Filter arah pantauan & eksekusi per cycle: both, bullish, atau bearish. */
  bias_filter?: CycleBiasFilter
  /** Filter tipe key level HTF per cycle: both, erl, atau irl. */
  htf_type_filter?: CycleHTFTypeFilter
  /** Menandai apakah cycle ini memakai override Trade Management khusus. */
  has_trade_management_override?: boolean
  /** Ringkasan singkat aturan khusus (mis. "Runner 4R · BE 1R · Partial 50%"). */
  trade_management_summary?: string
  target_rr?: number | null
  sl_rules?: SLMoveRule[]
  partial_rules?: PartialCloseRule[]
}

export type TradeManagementPresetStyle = 'all' | 'official' | 'conservative' | 'balanced' | 'runner'
export type TradeManagementPresetSort = 'recommended' | 'popular' | 'winrate' | 'total_r'

export type TradeManagementPresetsQuery = {
  page?: number
  per_page?: number
  symbol?: string
  htf?: string
  ltf?: string
  style?: TradeManagementPresetStyle
  sort?: TradeManagementPresetSort
  qualified_only?: boolean
  current_hash?: string
}

export type TradeManagementScopeResolved = {
  requested_symbol?: string
  requested_cycle?: string
  fallback_used: boolean
  fallback_label?: string
}

export type TradeManagementCurrentConfig = {
  trade_mgmt_hash: string
  rank: number
  total_ranked: number
  win_rate: number
  total_r: number
  avg_r: number
  total_trades: number
  active_account_count: number
}

export type TradeManagementPresetItem = {
  rank: number
  badge: string
  scope_hint?: string
  trade_mgmt_hash: string
  label: string
  hint?: string
  is_official: boolean
  is_qualified: boolean
  style_bucket: string
  target_rr: number | null
  sl_rules: SLMoveRule[]
  partial_rules: PartialCloseRule[]
  win_rate: number
  total_r: number
  avg_r: number
  total_trades: number
  win_trades: number
  breakeven_trades: number
  loss_trades: number
  active_account_count: number
  unique_account_count: number
}

export type TradeManagementPresetsResponse = {
  scope_resolved: TradeManagementScopeResolved
  current_config?: TradeManagementCurrentConfig
  filters: {
    symbols: string[]
    cycles: TimeframePair[]
  }
  items: TradeManagementPresetItem[]
}

export type UpdatePairTimeframeTradeManagementPayload = {
  symbol: string
  strategy: StrategyVersion
  htf: string
  ltf: string
  use_account_default: boolean
  target_rr: number | null
  sl_rules: SLMoveRule[]
  partial_rules: PartialCloseRule[]
}

export type AccountCycleOverrideSummary = {
  symbol: string
  strategy: StrategyVersion
  htf: string
  ltf: string
  summary: string
  target_rr: number | null
  sl_rules: SLMoveRule[]
  partial_rules: PartialCloseRule[]
}

export type TimeframeSwitchAccount = {
  account_id: string
  label: string
  pair_allowed?: boolean
  pairs: TimeframeSwitchItem[]
}

export type StrategyTimeframeGroup = {
  strategy: StrategyVersion
  accounts: TimeframeSwitchAccount[]
}

/**
 * Matriks saklar timeframe untuk satu pair.
 *
 * `tersedia` kosong berarti engine belum pernah mengirim pasangan timeframe —
 * bukan berarti tidak ada pilihan.
 */
export type TimeframeSwitchMatrix = {
  symbol: string
  tersedia: Record<string, TimeframePair[]>
  auto_allowed: boolean
  groups: StrategyTimeframeGroup[]
}

export type PairItem = {
  symbol: string
  name: string
  description?: string
  aliases?: string
  /** Simbol pembanding SMT, hanya informasi. */
  correlated_symbols?: string[]
  /** Metadata kontrak untuk kalkulator risiko; 0 berarti belum diisi. */
  value_per_lot?: number
  contract_size?: number
  min_lot?: number
  max_lot?: number
  lot_step?: number
  /** Sumber candle pilihan admin, mis. "FOREXCOM" atau "ICMARKETS". */
  feed_source?: string
}

export type PairGroupView = {
  key: string
  label: string
  pairs: PairItem[]
}

export type PairCategoryView = {
  key: string
  label: string
  groups: PairGroupView[]
}

export type PairCatalogResponse = {
  categories: PairCategoryView[]
  symbols: string[]
}

export type AccountPairSelectionResponse = {
  account_id: string
  risk_percent: number
  selected: string[]
  catalog: PairCatalogResponse
}

export type Subscription = {
  id: string
  symbol: string
  feed_source?: string
  broker_account_id: string | null
  is_active: boolean
}

/**
 * Pair pantauan bersifat global.
 *
 * Metode analisis tidak lagi dipilih saat memantau pair: satu pair dipantau
 * oleh kedua metode, dan metode mana yang dieksekusi ditentukan per akun
 * trading lewat matriks saklar (`GET /pairs/:symbol/strategies`).
 * `broker_account_id` juga opsional dan tidak dipakai halaman Pair Pantauan.
 */
export type CreateSubscriptionPayload = {
  symbol: string
  feed_source?: string
  broker_account_id?: string
}

export type StrategyStatus = 'active' | 'beta' | 'coming_soon' | 'under_development'

export type Strategy = {
  version: StrategyVersion
  name: string
  status: StrategyStatus
  available: boolean
  allowed: boolean
  selected: boolean
  description: string
}

export type SignalStatus =
  | 'READY_TO_ENTRY'
  | 'WAIT_HTF_SWEEP'
  | 'WAIT_HTF_CANDLE_CLOSE'
  | 'WAIT_LTF_CISD'
  /** Status kemajuan ILA 3.0 dari engine (HTF Key Level → SSMT → LTF CISD). */
  | 'WAIT_ILA3_HTF_KEY_LEVEL'
  | 'WAIT_ILA3_SSMT'
  | 'WAIT_ILA3_CISD'
  | 'WAIT_ILA3_MTF_REVERSAL'
  | 'WAIT_ILA3_LTF_CISD_1'
  | 'ILA3_EXPANSION_1_ACTIVE'
  | 'WAIT_ILA3_MTF_FVG_RETR'
  | 'WAIT_ILA3_LTF_CISD_2'
  | 'ILA3_EXPANSION_2_ACTIVE'
  | 'ILA3_TARGET_REACHED'
  | 'INVALIDATED'
  | 'ACKED'
  | 'REJECTED'
  /**
   * Peluang: setup tidak dieksekusi otomatis, tetapi tetap ditampilkan agar
   * user bisa memutuskan sendiri. Bukan penolakan.
   */
  | 'OPPORTUNITY'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'SUPERSEDED'
  | 'CONSUMED'
  | 'SKIPPED'

export type TradeDirection = 'BUY' | 'SELL' | 'NEUTRAL' | string

export type SignalHtfSweep = {
  detected: boolean
  sweep_in_progress: boolean
  direction: string
  stop_loss: number
  target_dol: number
  details: string
  sweep_time?: string
  /** Area FVG yang terbentuk pada sweep; digambar sebagai kotak di chart. */
  fvg?: SignalFairValueGap
  /** Lilin yang menyapu likuiditas. */
  sweep_candle?: SignalCandle
  /** Lilin yang ekornya tersapu; high/low-nya menjadi level sweep. */
  swept_candle?: SignalCandle
}

/** Satu lilin pendukung rincian sweep/CISD. */
export type SignalCandle = {
  timestamp: string
  open: number
  high: number
  low: number
  close: number
  is_closed: boolean
}

/** Fair Value Gap: area antara harga atas dan bawah. */
export type SignalFairValueGap = {
  type?: string
  top: number
  bottom: number
  candle3_time?: string
  mitigated: boolean
}

export type SignalCISD = {
  detected: boolean
  direction: string
  cisd_level: number
  extreme_sl: number
  entry_price: number
  details: string
  break_time?: string
  ref_candle?: SignalCandle
  break_candle?: SignalCandle
}

export type Signal = {
  signal_id: string
  symbol: string
  strategy_version: StrategyVersion
  engine_version: string
  /**
   * Pasangan timeframe sumber sinyal, mis. H4/M15.
   *
   * String kosong berarti engine belum mengirimkannya — jangan ditampilkan.
   */
  htf: string
  ltf: string
  direction: TradeDirection
  entry_price: number
  stop_loss: number
  take_profit: number
  risk_reward: number
  status: SignalStatus
  summary: string
  next_action: string
  reject_reason: string
  htf_sweep?: SignalHtfSweep
  cisd?: SignalCISD
  /** Ringkasan posisi Quarterly Theory (khusus ILA 3.0). */
  quarter_info?: string
  /** Ringkasan hasil SSMT di dalam cycle (khusus ILA 3.0). */
  ssmt_result?: string
  /**
   * Sumber candle yang dipakai engine saat sinyal ini dihitung, mis.
   * "FOREXCOM" atau "ICMARKETS". Chart dashboard memakai nilai ini sebagai
   * acuan agar garis setup jatuh pada lilin yang sama.
   */
  feed_source?: string
  published_at: string
  /**
   * Kapan baris sinyal terakhir diperbarui (ringkasan/masa berlaku disegarkan
   * engine). Dipakai label "Update" agar tidak tampak macet pada waktu terbit.
   */
  updated_at?: string
  expires_at: string
  /** True bila (symbol, strategy, htf, ltf) sinyal aktif dipantau user. */
  is_watched?: boolean
  can_confirm: boolean
  delayed: boolean
  /** Sinyal berada di luar kuota harian tier Free (harga diredaksi di server). */
  locked?: boolean
  lock_reason?: string
  /** Daftar ID akun aktif milik user yang masih eligible untuk eksekusi sinyal ini. */
  eligible_account_ids?: string[]
  /** Daftar ID akun milik user yang sudah mengeksekusi sinyal ini. */
  executed_account_ids?: string[]
  /** Hasil evaluasi setup pasar (forward test) selaras dengan jurnal. */
  eval_status?: JournalEvalStatus
  eval_entry_at?: string | null
  eval_at?: string | null
  eval_price?: number
  eval_r_lower?: number
  eval_note?: string
  eval_evidence?: string
  /** Penanda bahwa setup ini telah dieksekusi oleh akun trading user. */
  is_executed?: boolean
  position_id?: string
  position_status?: PositionStatus
  outcome_r?: number
  profit_loss?: number
  position_currency?: string
  pnl_known?: boolean
  closed_at?: string | null
}

export type PositionStatus = 'OPEN' | 'CLOSED_TP' | 'CLOSED_SL' | 'CLOSED_MANUAL' | 'UNTRACKED'

/** Satu lilin pada chart. `time` adalah Unix detik UTC. */
export type MarketCandle = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** Balasan endpoint candle: feed efektif ikut dikirim agar bisa dilabeli. */
export type MarketCandlesResponse = {
  symbol: string
  feed: string
  timeframe: string
  candles: MarketCandle[]
}

export type SignalCandleSnapshotResponse = {
  available: boolean
  signal_id?: string
  symbol?: string
  feed_source?: string
  htf?: string
  ltf?: string
  outcome_status?: string
  entry_at?: string
  closed_at?: string
  htf_candles?: MarketCandle[]
  ltf_candles?: MarketCandle[]
}

export type Position = {
  id: string
  source_signal_id?: string
  htf?: string
  ltf?: string
  feed_source?: string
  broker_account_id?: string
  symbol: string
  strategy_version: StrategyVersion
  direction: TradeDirection
  ticket_number: string
  lot_size: number
  open_price: number
  /** Harga referensi entry dari candle konfirmasi CISD sinyal sumber (0 jika tidak tersedia). */
  signal_entry_price?: number
  stop_loss: number
  initial_stop_loss?: number
  take_profit: number
  exit_price: number
  profit_loss: number
  currency?: string
  outcome_r: number
  risk_percent: number
  status: PositionStatus
  is_dry_run: boolean
  breakeven_moved_at?: string | null
  partial_closed_at?: string | null
  partial_closed_lot?: number
  partial_close_price?: number
  partial_closed_profit?: number | null
  opened_at: string
  opened_at_pair: TimePair
  closed_at: string | null
  closed_at_pair: TimePair | null
  /**
   * false berarti hasil belum terbaca dari broker. Jangan tampilkan 0 —
   * gunakan garis "(—)" agar tidak menyesatkan (plans/19 C9).
   */
  pnl_known: boolean
}

/**
 * JournalStats merangkum jurnal eksekusi.
 *
 * Angka R dan winrate hanya memakai posisi yang sudah ditutup, sehingga tidak
 * berubah setiap halaman dimuat oleh posisi baru yang masih berjalan.
 */
export type JournalStats = {
  total_positions: number
  open_positions: number
  closed_tp: number
  closed_sl: number
  closed_manual: number
  untracked: number
  wins: number
  losses: number
  /** Persen 0-100; nol bila belum ada penutupan yang hasilnya diketahui. */
  win_rate: number
  total_r: number
  average_r: number
  total_profit: number
  currency?: string
  mixed_currencies?: boolean
  dry_run_positions: number
}

/**
 * JournalSkipped adalah sinyal yang tidak berakhir sebagai posisi.
 *
 * Ditampilkan agar jurnal tidak hanya berisi trade yang jadi: peluang yang
 * terlewat juga bagian dari rekam jejak.
 */
export type JournalEvalStatus = 'PENDING' | 'RUNNING' | 'TP' | 'SL' | 'NO_ENTRY' | 'UNKNOWN'

export type JournalSkipped = {
  signal_id: string
  symbol: string
  strategy_version: StrategyVersion
  direction: TradeDirection
  htf: string
  ltf: string
  entry_price: number
  stop_loss: number
  take_profit: number
  risk_reward: number
  /** Status user_signal, bukan status sinyal. */
  status: string
  reason?: string
  occurred_at: string
  occurred_at_pair: TimePair
  /**
   * Hasil hipotetis bila setup ini tidak dieksekusi: apakah harga menyentuh TP
   * lebih dulu, SL lebih dulu, atau tidak pernah menyentuh level entry.
   * Kosong berarti belum dinilai.
   */
  eval_status?: JournalEvalStatus
  /** JSON evidence; method signal_forward_v1 memakai entry teoritis saat publikasi. */
  eval_evidence?: string
  /** Makna waktu entry mengikuti metode pada eval_evidence, bukan fill broker. */
  eval_entry_at?: string
  eval_at?: string
  /** Harga exit simulasi (field lama, tetap didukung). */
  eval_price?: number
  eval_checked_at?: string
  eval_entry_price?: number
  eval_exit_price?: number
  eval_r_lower?: number
  eval_note?: string
}

/** Balasan satu permintaan jurnal. */
export type JournalResponse = {
  stats: JournalStats
  positions: Position[]
  skipped: JournalSkipped[]
  /** Halaman daftar peluang terlewat; daftar bisa lebih panjang dari satu layar. */
  skipped_meta: JournalMeta
  filters: {
    from?: string
    to?: string
    broker_account_id?: string
    strategy_version?: string
    symbol?: string
    eval_status?: JournalEvalStatus | ''
    htf?: string
    ltf?: string
  }
}

/** JournalMeta menjelaskan halaman daftar peluang terlewat. */
export type JournalMeta = {
  page: number
  per_page: number
  total: number
  total_pages: number
  has_more: boolean
}

/** Struktur alur entry terpisah khusus ILA 2.0 (tabel signal_setup_ila2). */
export type SignalSetupILA2 = {
  signal_id: string
  symbol: string
  feed_source?: string
  engine_version?: string
  htf: string
  ltf: string
  cycle_name?: string
  direction: string
  htf_key_level_type?: 'ERL' | 'IRL' | string
  htf_key_level_subtype?: 'SWING_HIGH' | 'SWING_LOW' | 'SIBI' | 'BISI' | string
  htf_key_level_price?: number
  htf_fvg_top?: number
  htf_fvg_bottom?: number
  htf_c2_time?: string
  htf_switched_to_erl?: boolean
  htf_details?: string
  cisd_model?: 'MODEL_1' | 'MODEL_2' | 'MODEL_3' | string
  cisd_direction?: '+CISD' | '-CISD' | string
  cisd_level?: number
  cisd_extreme_sl?: number
  ltf_erl_type?: 'SWING_HIGH' | 'SWING_LOW' | string
  ltf_erl_price?: number
  ltf_erl_status?: 'VALID_SWEPT' | 'FTM_IFVG' | 'FTM_SWING' | string
  cisd_break_time?: string
  cisd_details?: string
  entry_price: number
  stop_loss: number
  take_profit: number
  risk_reward: number
  entry_at: string
  outcome_status?: string
  outcome_r?: number
  outcome_price?: number
  outcome_at?: string
}

/** Struktur alur entry terpisah khusus ILA 3.0 (tabel signal_setup_ila3). */
export type SignalSetupILA3 = {
  signal_id: string
  symbol: string
  feed_source?: string
  engine_version?: string
  htf: string
  ltf: string
  cycle_name?: string
  direction: string
  setup_type?: string
  sequence_state?: string
  htf_key_level_type?: 'ERL' | 'IRL' | string
  htf_key_level_subtype?: string
  htf_key_level_price?: number
  htf_fvg_top?: number
  htf_fvg_bottom?: number
  quarter_info?: string
  ssmt_result?: string
  ssmt_confirmed?: boolean
  htf_details?: string
  cisd_model?: 'MODEL_1' | 'MODEL_2' | 'MODEL_3' | string
  cisd_direction?: '+CISD' | '-CISD' | string
  cisd_level?: number
  cisd_extreme_sl?: number
  cisd_break_time?: string
  cisd_details?: string
  entry_price: number
  stop_loss: number
  take_profit: number
  critical_zone_tp?: number
  final_zone_tp?: number
  risk_reward: number
  entry_at: string
  outcome_status?: string
  outcome_r?: number
  outcome_price?: number
  outcome_at?: string
}

export type JournalPositionDetailResponse = {
  position: Position
  signal?: Signal
  setup_ila2?: SignalSetupILA2
  setup_ila3?: SignalSetupILA3
}

export type JournalSkippedDetailResponse = {
  skipped: JournalSkipped
  signal?: Signal
  setup_ila2?: SignalSetupILA2
  setup_ila3?: SignalSetupILA3
}

export type SignalDetailResponse = {
  signal: Signal
  setup_ila2?: SignalSetupILA2
  setup_ila3?: SignalSetupILA3
  position_id?: string
}

/** Satu perangkat yang sedang masuk ke akun ini. */
export type Session = {
  id: string
  device_label: string
  user_agent: string
  last_seen_at: string
  last_seen_pair: TimePair
  created_at: string
  created_pair: TimePair
  expires_at: string
  expires_pair: TimePair
  /** true untuk perangkat yang sedang dipakai. */
  current: boolean
}

export type MarketState = 'OPEN' | 'CLOSED' | 'ROLLOVER' | 'UNKNOWN'

export type SystemStatus = {
  market: { state: MarketState; label: string; updated_at: string }
  engines: {
    strategy: StrategyVersion
    connected: boolean
    engine_version: string
    last_seen_at: string
  }[]
  brokers: { total: number; connected: number; any_error: boolean }
  daily: {
    day: string
    win_count: number
    loss_count: number
    total_trades: number
    max_trades: number
    open_count: number
    locked: boolean
    lock_reason: string
  }
  daily_by_account?: Record<
    string,
    {
      day: string
      win_count: number
      loss_count: number
      total_trades: number
      max_trades: number
      open_count: number
      locked: boolean
      lock_reason: string
    }
  >
  server_time: string
  daily_timezone: string
}

export type DiscordLinkStatus = {
  configured: boolean
  linked: boolean
  discord_user_id?: string
  discord_username?: string
  linked_at?: TimePair
  account_age_days: number
  is_guild_member: boolean
  server_invite_url?: string
}

export type DiscordCallbackResponse = {
  next: string
  status: DiscordLinkStatus
}

export type TelegramLink = {
  url: string
  expires_at: string
}

/** Token konfirmasi untuk tombol eksekusi di dashboard. */
export type ApprovalIssue = {
  token: string
  expires_at: string
  can_confirm: boolean
  blocked_reason?: string
}

export type Approval = {
  signal_id: string
  symbol: string
  direction: TradeDirection
  strategy_version: StrategyVersion
  entry_price: number
  stop_loss: number
  take_profit: number
  risk_reward: number
  expires_at: string
  broker_account_id: string
  eligible_account_ids?: string[]
  can_confirm: boolean
  blocked_reason?: string
}

export type ApprovalResult = {
  signal_id: string
  status: SignalStatus
  message: string
}

/** Posisi terakhir alur mulai; dipakai agar bisa dilanjutkan. */
export type OnboardingState = {
  step: number
  done: boolean
  total_steps: number
  steps: string[]
  step_done?: Record<string, boolean>
  completed_count?: number
  has_broker: boolean
  email_verified: boolean
  telegram_linked: boolean
  strategy_selected?: boolean
  risk_configured?: boolean
  next_action: string
}

/** Keadaan langganan untuk banner dashboard. */
export type SubscriptionBanner = {
  state: 'normal' | 'ending' | 'grace' | 'expired'
  title: string
  message: string
  plan_code?: string
  expires_at?: string
  days_left: number
  level: 'info' | 'warning' | 'critical'
}
