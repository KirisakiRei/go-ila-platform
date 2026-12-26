import { request, requestList, requestWithMeta } from './http'
import type {
  AccountCycleOverrideSummary,
  AccountPairSelectionResponse,
  BacktestCoverage,
  BacktestCreatePayload,
  BacktestQuota,
  BacktestRun,
  BacktestRunDetail,
  BacktestTrade,
  BacktestTradeDetail,
  Approval,
  ApprovalIssue,
  ApprovalResult,
  BrokerAccount,
  ConnectorBootstrapResult,
  ConnectorDownloadItem,
  ConnectorHealth,
  ConnectorTokenResult,
  CreateAccountPayload,
  CreateMT5AccountPayload,
  CryptoConfig,
  ExecutionVia,
  CreateSubscriptionPayload,
  JournalResponse,
  JournalEvalStatus,
  MarketCandlesResponse,
  SignalCandleSnapshotResponse,
  PairCatalogResponse,
  Position,
  RiskSimRequest,
  RiskSimResult,
  Session,
  Signal,
  Strategy,
  StrategySwitchMatrix,
  StrategyVersion,
  Subscription,
  SystemStatus,
  TelegramLink,
  TimeframeSwitchItem,
  TimeframeSwitchMatrix,
  DiscordCallbackResponse,
  DiscordLinkStatus,
  TradeManagementPresetsQuery,
  TradeManagementPresetsResponse,
  UpdateAccountPayload,
  UpdatePairTimeframeTradeManagementPayload,
} from '@/types/api'

/** Akun broker. Token kredensial hanya dikirim sekali saat dibuat. */
export const accountApi = {
  list: () => request<BrokerAccount[]>('/accounts'),
  create: (payload: CreateAccountPayload) =>
    request<BrokerAccount>('/accounts', { method: 'POST', body: payload }),
  update: (id: string, payload: UpdateAccountPayload) =>
    request<BrokerAccount>(`/accounts/${id}`, { method: 'PATCH', body: payload }),
  remove: (id: string) => request<void>(`/accounts/${id}`, { method: 'DELETE' }),
  ctraderAuthUrl: (clientId?: string) => {
    const qs = clientId?.trim() ? `?client_id=${encodeURIComponent(clientId.trim())}` : ''
    return request<{ auth_url: string; redirect_uri?: string }>(`/accounts/ctrader/auth-url${qs}`)
  },
  cryptoConfig: () => request<CryptoConfig>('/accounts/crypto-config'),
  ctraderCallback: (payload: {
    code: string
    mode?: string
    risk_percent?: number
    client_id?: string
    client_secret?: string
  }) =>
    request<{ total_connected: number; accounts: BrokerAccount[] }>('/accounts/ctrader/callback', {
      method: 'POST',
      body: payload,
    }),
  createMT5: (payload: CreateMT5AccountPayload) =>
    request<ConnectorTokenResult>('/accounts/mt5', { method: 'POST', body: payload }),
  rotateConnectorToken: (id: string) =>
    request<ConnectorTokenResult>(`/accounts/${encodeURIComponent(id)}/connector/token`, {
      method: 'POST',
    }),
  bootstrapConnector: (id: string) =>
    request<ConnectorBootstrapResult>(`/accounts/${encodeURIComponent(id)}/connector/bootstrap`, {
      method: 'POST',
    }),
  disconnectConnectorSession: (id: string) =>
    request<null>(`/accounts/${encodeURIComponent(id)}/connector/session`, {
      method: 'DELETE',
    }),
  updateExecutionMode: (
    id: string,
    payload: { execution_via?: ExecutionVia; is_prop_firm?: boolean },
  ) =>
    request<ConnectorHealth>(`/accounts/${encodeURIComponent(id)}/execution-mode`, {
      method: 'PATCH',
      body: payload,
    }),
  connectorHealth: (id: string) =>
    request<ConnectorHealth>(`/accounts/${encodeURIComponent(id)}/connector/health`),
  connectorDownloads: () => request<ConnectorDownloadItem[]>('/connectors/downloads'),
  mt5SetDownloadUrl: (id: string, token?: string) => {
    const q = token ? `?token=${encodeURIComponent(token)}` : ''
    return `/api/v1/accounts/${encodeURIComponent(id)}/connector/mt5-set${q}`
  },
  vpsServers: (search = '') =>
    request<import('@/types/api').VPSBrokerServerItem[]>('/vps/servers', {
      query: { search: search.trim() || undefined },
    }),
  vpsQuota: () => request<import('@/types/api').VPSUserQuota>('/vps/quota'),
  provisionVPS: (
    accountID: string,
    payload: {
      broker_server: string
      broker_login: string
      broker_password: string
      consent_custody: boolean
      confirm_prop_risk?: boolean
    },
  ) =>
    request<import('@/types/api').VPSSlotHealth>(`/accounts/${encodeURIComponent(accountID)}/vps/provision`, {
      method: 'POST',
      body: payload,
    }),
  updateVPSCredentials: (
    accountID: string,
    payload: {
      broker_server: string
      broker_login: string
      broker_password: string
    },
  ) =>
    request<import('@/types/api').VPSSlotHealth>(
      `/accounts/${encodeURIComponent(accountID)}/vps/credentials`,
      { method: 'PATCH', body: payload },
    ),
  restartVPS: (accountID: string) =>
    request<import('@/types/api').VPSSlotHealth>(`/accounts/${encodeURIComponent(accountID)}/vps/restart`, {
      method: 'POST',
    }),
  destroyVPS: (accountID: string) =>
    request<void>(`/accounts/${encodeURIComponent(accountID)}/vps`, {
      method: 'DELETE',
    }),
  pairs: (id: string) => request<AccountPairSelectionResponse>(`/accounts/${id}/pairs`),
  updatePairs: (id: string, symbols: string[]) =>
    request<{ symbols: string[] }>(`/accounts/${id}/pairs`, {
      method: 'PUT',
      body: { symbols },
    }),
}

function isAdminBacktestContext(): boolean {
  return typeof window !== 'undefined' && window.location.pathname.startsWith('/admin/backtest')
}

function backtestPrefix(): string {
  return isAdminBacktestContext() ? '/admin/backtest' : '/backtest'
}

export const pairApi = {
  catalog: () => request<PairCatalogResponse>('/pairs'),
  backtestCatalog: () =>
    request<PairCatalogResponse>(isAdminBacktestContext() ? '/admin/backtest/pairs' : '/pairs'),
}

/** Simulasi risiko: satu tempat hitungan lot, dipakai pratinjau di detail akun. */
export const riskApi = {
  simulate: (payload: RiskSimRequest) =>
    request<RiskSimResult>('/calc/risk-sim', { method: 'POST', body: payload }),
}

/**
 * Saklar metode analisis per akun × pair.
 *
 * Pair pantauan bersifat global, sedangkan metode yang benar-benar dieksekusi
 * ditentukan per akun lewat saklar ini.
 */
export const strategySwitchApi = {
  matrix: (symbol: string) =>
    request<StrategySwitchMatrix>(`/pairs/${encodeURIComponent(symbol)}/strategies`),
  set: (accountID: string, symbol: string, strategies: Record<string, boolean>) =>
    request<StrategySwitchMatrix>(
      `/accounts/${accountID}/pairs/${encodeURIComponent(symbol)}/strategies`,
      { method: 'PUT', body: { strategies } },
    ),
}

/**
 * Saklar pasangan timeframe per akun × pair.
 *
 * Pasangan timeframe milik aturan trading ILA (pakem engine); endpoint ini hanya
 * mencatat mana yang dipantau dan mana yang dieksekusi otomatis.
 */
export const timeframeSwitchApi = {
  matrix: (symbol: string) =>
    request<TimeframeSwitchMatrix>(`/pairs/${encodeURIComponent(symbol)}/timeframes`),
  set: (
    accountID: string,
    symbol: string,
    strategy: StrategyVersion,
    pairs: TimeframeSwitchItem[],
  ) =>
    request<TimeframeSwitchMatrix>(
      `/accounts/${accountID}/pairs/${encodeURIComponent(symbol)}/timeframes`,
      { method: 'PUT', body: { strategy, pairs } },
    ),
  listAccountOverrides: (accountID: string) =>
    request<AccountCycleOverrideSummary[]>(
      `/accounts/${encodeURIComponent(accountID)}/pair-timeframes/trade-management`,
    ),
  setTradeManagement: (
    accountID: string,
    payload: UpdatePairTimeframeTradeManagementPayload,
  ) =>
    request<TimeframeSwitchMatrix>(
      `/accounts/${encodeURIComponent(accountID)}/pair-timeframes/trade-management`,
      { method: 'PUT', body: payload },
    ),
}

export const tradeManagementPresetApi = {
  list: (query: TradeManagementPresetsQuery = {}) =>
    requestWithMeta<TradeManagementPresetsResponse>('/trade-management/presets', {
      query: {
        page: query.page,
        per_page: query.per_page,
        symbol: query.symbol || undefined,
        htf: query.htf || undefined,
        ltf: query.ltf || undefined,
        style: query.style && query.style !== 'all' ? query.style : undefined,
        sort: query.sort,
        qualified_only: query.qualified_only ? true : undefined,
        current_hash: query.current_hash || undefined,
      },
    }),
}

export const subscriptionApi = {
  list: () => request<Subscription[]>('/subscriptions'),
  create: (payload: CreateSubscriptionPayload) =>
    request<Subscription>('/subscriptions', { method: 'POST', body: payload }),
  remove: (id: string) => request<void>(`/subscriptions/${id}`, { method: 'DELETE' }),
}

export const strategyApi = {
  list: () => request<Strategy[]>('/strategies'),
}

export type SignalHistoryQuery = {
  symbol: string
  feedSource?: string
  strategy: string
  htf: string
  ltf: string
  limit?: number
}

export const tradingApi = {
  signals: (limit = 50) => request<Signal[]>('/signals', { query: { limit } }),
  signalHistory: (params: SignalHistoryQuery) =>
    request<Signal[]>('/signals', {
      query: {
        symbol: params.symbol,
        feed_source: params.feedSource || undefined,
        strategy: params.strategy,
        htf: params.htf,
        ltf: params.ltf,
        include_radar: 'false',
        limit: params.limit ?? 24,
      },
    }),
  signalCandleSnapshot: (signalId: string) =>
    request<SignalCandleSnapshotResponse>(`/signals/${encodeURIComponent(signalId)}/candle-snapshot`),
  positions: (limit = 100) => request<Position[]>('/positions', { query: { limit } }),
  /**
   * Jurnal eksekusi: posisi, ringkasan, dan peluang yang terlewat.
   *
   * Rentang dikirim sebagai `days` bila pengguna tidak memilih tanggal,
   * supaya server yang menentukan batas hari pada zona hari akuntansi.
   */
  journal: (params: {
    days?: number
    from?: string
    to?: string
    accountId?: string
    strategy?: string
    symbol?: string
    limit?: number
    skippedLimit?: number
    skippedPage?: number
    evalStatus?: JournalEvalStatus | ''
  }) =>
    request<JournalResponse>('/journal', {
      query: {
        days: params.days,
        from: params.from || undefined,
        to: params.to || undefined,
        account_id: params.accountId || undefined,
        strategy: params.strategy || undefined,
        symbol: params.symbol || undefined,
        limit: params.limit,
        skipped_limit: params.skippedLimit,
        skipped_page: params.skippedPage,
        eval_status: params.evalStatus || undefined,
      },
    }),
}

/**
 * Data candle untuk chart dashboard.
 *
 * Feed tidak dikirim dari klien: server memakai feed milik pair yang dipilih
 * admin, lalu mengembalikan feed yang benar-benar dipakai.
 */
/**
 * Backtest ILA 2.0 atas data historis.
 *
 * Cakupan dibaca sekali per pasangan lalu dipakai untuk mengunci pemilih
 * tanggal: pengguna tidak bisa memilih rentang yang datanya tidak ada.
 */
export const backtestApi = {
  coverage: (symbol: string, periksaUlang = false) =>
    request<BacktestCoverage>(`${backtestPrefix()}/coverage`, {
      query: { symbol, periksa_ulang: periksaUlang },
      // Pemeriksaan pertama menghubungi feed empat kali, jadi butuh waktu jauh
      // lebih panjang daripada permintaan biasa.
      timeoutMs: 60_000,
    }),
  quota: () => request<BacktestQuota>(`${backtestPrefix()}/quota`),
  create: (payload: BacktestCreatePayload) =>
    request<BacktestRun>(backtestPrefix(), { method: 'POST', body: payload }),
  detail: (id: string) => request<BacktestRunDetail>(`${backtestPrefix()}/${encodeURIComponent(id)}`),
  trades: (id: string, limit = 200, offset = 0) =>
    requestList<BacktestTrade>(`${backtestPrefix()}/${encodeURIComponent(id)}/trades`, {
      query: { limit, offset },
    }),
  trade: (id: string, seq: number) =>
    request<BacktestTradeDetail>(`${backtestPrefix()}/${encodeURIComponent(id)}/trades/${seq}`),
  /**
   * history mengambil daftar run yang sudah ada.
   *
   * Jumlah halaman dikembalikan di meta.total supaya antarmuka bisa
   * menampilkan tombol halaman tanpa memuat seluruh riwayat sekali jalan.
   */
  history: (limit = 20, offset = 0) =>
    requestList<BacktestRun>(`${backtestPrefix()}/history`, { query: { limit, offset } }),
  remove: (id: string) => request<void>(`${backtestPrefix()}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
}

export const marketApi = {
  candles: (symbol: string, tf: string, limit = 200, feed?: string) =>
    request<MarketCandlesResponse>('/market/candles', {
      query: feed ? { symbol, tf, limit, feed } : { symbol, tf, limit },
    }),
  candlesStreamUrl: (symbol: string, tf: string, feed?: string) => {
    const params = new URLSearchParams({
      symbol: symbol.trim().toUpperCase(),
      tf: tf.trim().toUpperCase(),
    })
    if (feed?.trim()) {
      params.set('feed', feed.trim().toUpperCase())
    }
    return `/api/v1/market/candles/stream?${params.toString()}`
  },
}

export const systemApi = {
  status: () => request<SystemStatus>('/system/status'),
}

export const legalApi = {
  me: () =>
    request<{
      documents: {
        slug: string
        title: string
        current_version: number
        accepted_version: number
        accepted: boolean
        require_reaccept: boolean
      }[]
      pending: { slug: string; title: string; required: boolean }[]
      blocked: boolean
    }>('/me/legal'),
  accept: (slug: string, version = 0) =>
    request<void>(`/me/legal/${encodeURIComponent(slug)}/accept`, {
      method: 'POST',
      body: { version },
    }),
}



/** Perangkat yang sedang masuk dan pencabutannya. */
export const sessionApi = {
  list: () => request<Session[]>('/me/sessions'),
  revoke: (id: string) => request<{ revoked: boolean }>(`/me/sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  }),
  revokeOthers: () => request<{ revoked: boolean }>('/me/sessions', {
    method: 'DELETE',
  }),
}

/** Keamanan akun: ganti password dan cabut semua sesi. */
export const securityApi = {
  changePassword: (payload: { current_password: string; new_password: string }) =>
    request<{ re_login_required: boolean }>('/me/password', { method: 'POST', body: payload }),
  logoutAll: () => request<{ logged_out: boolean }>('/me/logout-all', { method: 'POST' }),
}

export const telegramApi = {
  link: () => request<TelegramLink>('/telegram/link', { method: 'POST' }),
  unlink: () => request<void>('/telegram/link', { method: 'DELETE' }),
}

export const discordLinkApi = {
  status: () => request<DiscordLinkStatus>('/me/discord/status'),
  connect: (next?: string) =>
    request<{ url: string }>('/me/discord/connect', {
      query: next ? { next } : undefined,
    }),
  completeCallback: (payload: { code: string; state: string }) =>
    request<DiscordCallbackResponse>('/me/discord/callback', {
      method: 'POST',
      body: payload,
    }),
  checkMembership: () =>
    request<DiscordLinkStatus>('/me/discord/check-membership', {
      method: 'POST',
    }),
  unlink: () => request<void>('/me/discord', { method: 'DELETE' }),
}

/** Deep-link konfirmasi entry dari bot Telegram. */
export const approvalApi = {
  get: (token: string) => request<Approval>(`/approve/${encodeURIComponent(token)}`),
  confirm: (token: string, brokerAccountID?: string) =>
    request<ApprovalResult>(`/approve/${encodeURIComponent(token)}/confirm`, {
      method: 'POST',
      body: brokerAccountID ? { broker_account_id: brokerAccountID } : undefined,
    }),
  decline: (token: string) =>
    request<ApprovalResult>(`/approve/${encodeURIComponent(token)}/decline`, {
      method: 'POST',
    }),
  /**
   * Menerbitkan token untuk tombol eksekusi di dashboard.
   *
   * Token sengaja tetap dipakai walau tombol berada di dalam aplikasi: dengan
   * begitu tombol dan tautan Telegram melewati alur yang sama, termasuk
   * pemeriksaan ulang seluruh syarat trading saat benar-benar ditekan.
   */
  issue: (signalID: string, brokerAccountID?: string) =>
    request<ApprovalIssue>(`/approve/signals/${encodeURIComponent(signalID)}`, {
      method: 'POST',
      body: brokerAccountID ? { broker_account_id: brokerAccountID } : undefined,
    }),
}
