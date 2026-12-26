export interface PublicShowcaseInvestorAccess {
  server: string
  login: string
  investor_password: string
}

export interface PublicShowcaseStats {
  initial_balance: number
  balance: number
  equity: number
  floating_pnl: number
  net_pnl: number
  net_pnl_pct: number
  total_r: number
  total_trades: number
  win_count: number
  loss_count: number
  breakeven_count: number
  win_rate: number
  profit_factor: number
  max_drawdown_pct: number
  open_count: number
}

export interface PublicShowcaseEquityPoint {
  time: string
  balance: number
  pnl: number
  r: number
  symbol?: string
}

export interface PublicShowcasePositionItem {
  id: string
  symbol: string
  strategy_version: string
  htf: string
  ltf: string
  direction: string
  ticket_number: string
  lot_size: number
  initial_lot_size: number
  open_price: number
  signal_entry_price: number
  stop_loss: number
  initial_stop_loss: number
  take_profit: number
  exit_price: number
  profit_loss: number
  currency: string
  outcome_r: number
  risk_percent: number
  status: string
  breakeven_moved_at?: string | null
  partial_closed_at?: string | null
  partial_closed_lot?: number
  partial_closed_profit?: number | null
  opened_at: string
  closed_at?: string | null
}

export interface PublicShowcaseOverview {
  slug: string
  title: string
  subtitle: string
  broker_display_name: string
  account_tier_label: string
  currency: string
  started_at: string
  is_live_connected: boolean
  last_synced_at?: string | null
  stats: PublicShowcaseStats
  equity_curve: PublicShowcaseEquityPoint[]
  open_positions: PublicShowcasePositionItem[]
  symbols: string[]
  investor_access?: PublicShowcaseInvestorAccess | null
  generated_at: string
}

export interface PublicShowcaseCandle {
  time: number
  open: number
  high: number
  low: number
  close: number
}

export interface PublicShowcaseTradeChart {
  position: PublicShowcasePositionItem
  feed_source: string
  htf: string
  ltf: string
  htf_candles: PublicShowcaseCandle[]
  ltf_candles: PublicShowcaseCandle[]
  is_live_candles: boolean
  signal_summary?: string
  htf_sweep_json?: string
  cisd_json?: string
  published_at?: string | null
}

export interface AdminShowcaseAccountOption {
  id: string
  label: string
  broker_type: string
  mode: string
  user_email: string
  is_active: boolean
  balance: number
  currency: string
}

export interface AdminShowcaseItem {
  id: string
  slug: string
  title: string
  subtitle: string
  broker_account_id: string
  broker_account_label: string
  broker_type: string
  broker_display_name: string
  account_tier_label: string
  initial_balance: number
  currency: string
  started_at: string
  is_enabled: boolean
  mt5_server: string
  mt5_login: string
  mt5_investor_password: string
  discord_enabled: boolean
  discord_webhook_configured: boolean
  public_base_url: string
  public_url: string
  created_at: string
  updated_at: string
}

export interface AdminShowcaseUpsertPayload {
  slug: string
  title: string
  subtitle?: string
  broker_account_id: string
  broker_display_name?: string
  account_tier_label?: string
  initial_balance: number
  currency?: string
  started_at?: string
  is_enabled: boolean
  mt5_server?: string
  mt5_login?: string
  mt5_investor_password?: string
  discord_enabled: boolean
  discord_webhook_url?: string
  public_base_url?: string
}
