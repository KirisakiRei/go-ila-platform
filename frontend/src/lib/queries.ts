import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  accountApi,
  approvalApi,
  marketApi,
  pairApi,
  riskApi,
  securityApi,
  sessionApi,
  strategyApi,
  strategySwitchApi,
  timeframeSwitchApi,
  tradeManagementPresetApi,
  subscriptionApi,
  discordLinkApi,
  systemApi,
  telegramApi,
} from '@/lib/api'
import { tradingApi } from '@/lib/api'
import type {
  CreateAccountPayload,
  CreateMT5AccountPayload,
  CreateSubscriptionPayload,
  ExecutionVia,
  JournalEvalStatus,
  StrategyVersion,
  TimeframeSwitchItem,
  TradeManagementPresetsQuery,
  UpdateAccountPayload,
  UpdatePairTimeframeTradeManagementPayload,
} from '@/types/api'

/** Kunci query dipusatkan agar invalidasi tidak salah sasaran. */
export const queryKeys = {
  accounts: ['accounts'] as const,
  subscriptions: ['subscriptions'] as const,
  strategies: ['strategies'] as const,
  strategySwitch: (symbol: string) => ['strategy-switch', symbol] as const,
  timeframeSwitch: (symbol: string) => ['timeframe-switch', symbol] as const,
  accountCycleOverrides: (accountID: string) => ['accounts', accountID, 'cycle-overrides'] as const,
  tradeManagementPresets: (query: TradeManagementPresetsQuery) =>
    [
      'trade-management-presets',
      query.page ?? 1,
      query.per_page ?? 10,
      query.symbol ?? '',
      query.htf ?? '',
      query.ltf ?? '',
      query.style ?? 'all',
      query.sort ?? 'recommended',
      Boolean(query.qualified_only),
      query.current_hash ?? '',
    ] as const,
  signals: (limit: number) => ['signals', limit] as const,
  signalDetail: (signalId: string) => ['signals', 'detail', signalId] as const,
  signalHistory: (params: {
    symbol: string
    feedSource?: string
    strategy: string
    htf: string
    ltf: string
    limit?: number
  }) =>
    [
      'signals',
      'history',
      params.symbol,
      params.feedSource ?? '',
      params.strategy,
      params.htf,
      params.ltf,
      params.limit ?? 24,
    ] as const,
  marketCandles: (symbol: string, timeframe: string, limit: number, feed?: string) =>
    ['market', 'candles', symbol, timeframe, limit, feed ?? ''] as const,
  positions: (limit: number) => ['positions', limit] as const,
  journal: (params: JournalParams) => ['journal', params] as const,
  journalPositionDetail: (id: string) => ['journal', 'position-detail', id] as const,
  journalSkippedDetail: (signalId: string) => ['journal', 'skipped-detail', signalId] as const,
  systemStatus: ['system', 'status'] as const,
  discordStatus: ['me', 'discord'] as const,
  sessions: ['me', 'sessions'] as const,
  accountPairs: (id: string) => ['accounts', id, 'pairs'] as const,
  pairCatalog: ['pairs', 'catalog'] as const,
}

export function useAccounts() {
  return useQuery({
    queryKey: queryKeys.accounts,
    queryFn: accountApi.list,
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
  })
}

export function useCreateAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateAccountPayload) => accountApi.create(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
      void qc.invalidateQueries({ queryKey: queryKeys.systemStatus })
    },
  })
}

export function useUpdateAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateAccountPayload }) =>
      accountApi.update(id, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
      void qc.invalidateQueries({ queryKey: queryKeys.systemStatus })
    },
  })
}

export function useDeleteAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => accountApi.remove(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
      void qc.invalidateQueries({ queryKey: queryKeys.systemStatus })
    },
  })
}

export function useCreateMT5Account() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateMT5AccountPayload) => accountApi.createMT5(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
      void qc.invalidateQueries({ queryKey: queryKeys.systemStatus })
    },
  })
}

export function useUpdateExecutionMode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string
      payload: { execution_via?: ExecutionVia; is_prop_firm?: boolean }
    }) => accountApi.updateExecutionMode(id, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
    },
  })
}

export function useConnectorDownloads(enabled = true) {
  return useQuery({
    queryKey: ['connector-downloads'] as const,
    queryFn: () => accountApi.connectorDownloads(),
    enabled,
    staleTime: 60_000,
  })
}

export function useRotateConnectorToken() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => accountApi.rotateConnectorToken(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
    },
  })
}

export function useDisconnectConnectorSession() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => accountApi.disconnectConnectorSession(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
    },
  })
}

export function useBootstrapConnector() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => accountApi.bootstrapConnector(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
    },
  })
}

export function useAccountPairs(accountId: string) {
  return useQuery({
    queryKey: queryKeys.accountPairs(accountId),
    queryFn: () => accountApi.pairs(accountId),
    enabled: Boolean(accountId),
  })
}

export function useUpdateAccountPairs() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, symbols }: { id: string; symbols: string[] }) =>
      accountApi.updatePairs(id, symbols),
    onSuccess: (_, variables) => {
      void qc.invalidateQueries({ queryKey: queryKeys.accountPairs(variables.id) })
      void qc.invalidateQueries({ queryKey: queryKeys.subscriptions })
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
      void qc.invalidateQueries({ queryKey: ['timeframe-switch'] })
    },
  })
}

export function usePairCatalog() {
  return useQuery({
    queryKey: queryKeys.pairCatalog,
    queryFn: pairApi.catalog,
  })
}

/**
 * useRiskSimulation menghitung pratinjau risiko di server.
 *
 * Sengaja berupa mutation, bukan query: hasilnya bergantung pada isian formulir
 * yang belum tentu valid, dan tidak perlu di-cache.
 */
export function useRiskSimulation() {
  return useMutation({ mutationFn: riskApi.simulate })
}

/** Menerbitkan token konfirmasi untuk tombol eksekusi di dashboard. */
export function useIssueApproval() {
  return useMutation({
    mutationFn: (arg: string | { signalID: string; brokerAccountID?: string }) =>
      typeof arg === 'string'
        ? approvalApi.issue(arg)
        : approvalApi.issue(arg.signalID, arg.brokerAccountID),
  })
}

/**
 * useConfirmApproval mengeksekusi sinyal lewat token.
 *
 * Seluruh syarat trading diperiksa ulang di Runner, jadi penolakan bisa muncul
 * di sini walau tombol sempat aktif.
 */
export function useConfirmApproval() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (arg: string | { token: string; brokerAccountID?: string }) =>
      typeof arg === 'string'
        ? approvalApi.confirm(arg)
        : approvalApi.confirm(arg.token, arg.brokerAccountID),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['signals'] })
      void qc.invalidateQueries({ queryKey: queryKeys.positions(100) })
    },
  })
}

/** useDeclineApproval menandai sinyal dilewati user. */
export function useDeclineApproval() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (token: string) => approvalApi.decline(token),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['signals'] })
    },
  })
}

/** Matriks saklar pasangan timeframe per akun untuk satu pair. */
export function useTimeframeSwitchMatrix(symbol: string | null) {
  return useQuery({
    queryKey: queryKeys.timeframeSwitch(symbol ?? ''),
    queryFn: () => timeframeSwitchApi.matrix(symbol ?? ''),
    enabled: Boolean(symbol),
  })
}

/**
 * useSetTimeframeSwitch mengubah saklar satu akun untuk satu metode.
 *
 * Respons server berisi matriks terbaru, jadi cache langsung ditimpa agar
 * perubahan saklar terasa seketika.
 */
export function useSetTimeframeSwitch(symbol: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (vars: {
      accountID: string
      strategy: StrategyVersion
      pairs: TimeframeSwitchItem[]
    }) => timeframeSwitchApi.set(vars.accountID, symbol, vars.strategy, vars.pairs),
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.timeframeSwitch(symbol), data)
      void qc.invalidateQueries({ queryKey: ['signals'] })
    },
  })
}

/** Daftar override Trade Management khusus per time cycle milik satu akun. */
export function useAccountCycleOverrides(accountID: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.accountCycleOverrides(accountID ?? ''),
    queryFn: () => timeframeSwitchApi.listAccountOverrides(accountID ?? ''),
    enabled: Boolean(accountID),
  })
}

/** Menyimpan atau mereset override Trade Management satu pasangan timeframe. */
export function useSetPairTimeframeTradeManagement(accountID: string, symbol: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: UpdatePairTimeframeTradeManagementPayload) =>
      timeframeSwitchApi.setTradeManagement(accountID, payload),
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.timeframeSwitch(symbol), data)
      void qc.invalidateQueries({ queryKey: queryKeys.accountCycleOverrides(accountID) })
      void qc.invalidateQueries({ queryKey: ['trade-management-presets'] })
    },
  })
}

/** Rekomendasi setelan Trade Management komunitas (Top 3 & daftar penuh). */
export function useTradeManagementPresets(
  query: TradeManagementPresetsQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.tradeManagementPresets(query),
    queryFn: () => tradeManagementPresetApi.list(query),
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/** Matriks saklar metode per akun untuk satu pair. */
export function useStrategySwitchMatrix(symbol: string | null) {
  return useQuery({
    queryKey: queryKeys.strategySwitch(symbol ?? ''),
    queryFn: () => strategySwitchApi.matrix(symbol ?? ''),
    enabled: Boolean(symbol),
  })
}

/**
 * useSetStrategySwitch mengubah saklar satu akun lalu menyegarkan matriks.
 *
 * Respons server sudah berisi matriks terbaru, jadi cache langsung ditimpa agar
 * saklar terasa seketika tanpa menunggu permintaan ulang.
 */
export function useSetStrategySwitch(symbol: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (vars: { accountID: string; strategies: Record<string, boolean> }) =>
      strategySwitchApi.set(vars.accountID, symbol, vars.strategies),
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.strategySwitch(symbol), data)
    },
  })
}

export function useCTraderCallback() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: Parameters<typeof accountApi.ctraderCallback>[0]) =>
      accountApi.ctraderCallback(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts })
      void qc.invalidateQueries({ queryKey: queryKeys.systemStatus })
    },
  })
}

export function useSubscriptions() {
  return useQuery({ queryKey: queryKeys.subscriptions, queryFn: subscriptionApi.list })
}

export function useCreateSubscription() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateSubscriptionPayload) => subscriptionApi.create(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.subscriptions })
      void qc.invalidateQueries({ queryKey: queryKeys.strategies })
    },
  })
}

export function useDeleteSubscription() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => subscriptionApi.remove(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.subscriptions })
      void qc.invalidateQueries({ queryKey: queryKeys.strategies })
    },
  })
}

export function useStrategies() {
  return useQuery({ queryKey: queryKeys.strategies, queryFn: strategyApi.list })
}

export function useSignals(limit = 50) {
  return useQuery({
    queryKey: queryKeys.signals(limit),
    queryFn: () => tradingApi.signals(limit),
    staleTime: 5_000,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    // Daftar tetap tampil selama penyegaran berkala; tanpa ini setiap polling
    // sempat mengosongkan data dan memicu kedipan.
    placeholderData: keepPreviousData,
  })
}

/**
 * useSignalHistory mengambil riwayat setup sinyal khusus untuk 1 pair + metode + cycle
 * langsung dari server (tanpa baris radar), sehingga cycle swing (mis. W/H4, D1/H1)
 * tidak pernah tergeser oleh limit global dari cycle cepat M15/M1.
 */
export function useSignalHistory(
  params: {
    symbol: string
    feedSource?: string
    strategy: string
    htf: string
    ltf: string
    limit?: number
  } | null,
) {
  return useQuery({
    queryKey: params
      ? queryKeys.signalHistory(params)
      : (['signals', 'history', 'idle'] as const),
    queryFn: () => tradingApi.signalHistory(params!),
    enabled: Boolean(params && params.symbol && params.strategy && params.htf && params.ltf),
    staleTime: 30_000,
    refetchInterval: 45_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  })
}

/**
 * JournalParams adalah kunci permintaan jurnal.
 *
 * Dipakai juga sebagai bagian kunci cache, sehingga setiap kombinasi filter
 * mendapat hasilnya sendiri tanpa saling menimpa.
 */
export type JournalParams = {
  days?: number
  from?: string
  to?: string
  accountId?: string
  strategy?: string
  symbol?: string
  htf?: string
  ltf?: string
  /** Halaman daftar peluang terlewat, dimulai dari 1. */
  skippedPage?: number
  /** Jumlah baris peluang per halaman. */
  skippedLimit?: number
  evalStatus?: JournalEvalStatus | ''
}

/**
 * useJournal membaca jurnal eksekusi.
 *
 * Jurnal menyegarkan diri lebih lambat daripada daftar posisi: isinya
 * ringkasan dan riwayat, dan memuat ulang terlalu sering hanya menambah beban
 * tanpa informasi baru.
 */
export function useJournal(params: JournalParams) {
  return useQuery({
    queryKey: queryKeys.journal(params),
    queryFn: () =>
      tradingApi.journal({
        ...params,
        limit: 100,
        skippedLimit: params.skippedLimit ?? 20,
        skippedPage: params.skippedPage,
      }),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  })
}

export function useJournalPositionDetail(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.journalPositionDetail(id ?? ''),
    queryFn: () => tradingApi.journalPositionDetail(id!),
    enabled: Boolean(id),
    staleTime: 30_000,
  })
}

export function useJournalSkippedDetail(signalId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.journalSkippedDetail(signalId ?? ''),
    queryFn: () => tradingApi.journalSkippedDetail(signalId!),
    enabled: Boolean(signalId),
    staleTime: 60_000,
  })
}

export function usePositions(limit = 50) {
  return useQuery({
    queryKey: queryKeys.positions(limit),
    queryFn: () => tradingApi.positions(limit),
    staleTime: 8_000,
    refetchInterval: (query) => {
      const items = query.state.data
      const hasOpen = Array.isArray(items) && items.some((p) => p.status === 'OPEN')
      return hasOpen ? 15_000 : 60_000
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
  })
}

/**
 * Candle untuk chart dashboard.
 *
 * Segarkan berkala dipakai sebagai pengganti streaming: cache server sudah
 * menahan beban feed, sehingga interval pendek tetap ringan.
 */
export function useSignalDetail(signalId: string | undefined) {
  const id = (signalId ?? '').trim()
  return useQuery({
    queryKey: queryKeys.signalDetail(id),
    queryFn: () => tradingApi.signalDetail(id),
    enabled: Boolean(id),
    staleTime: 60_000,
  })
}

export function useSignalCandleSnapshot(signalId?: string | null, enabled = true) {
  const id = (signalId ?? '').trim()
  return useQuery({
    queryKey: ['signals', 'candle-snapshot', id],
    queryFn: () => tradingApi.signalCandleSnapshot(id),
    enabled: enabled && Boolean(id),
    staleTime: 24 * 60 * 60_000,
    retry: false,
  })
}

export function useMarketCandles(
  symbol: string | null,
  timeframe: string,
  limit = 200,
  enabled = true,
  options?: { staticSnapshot?: boolean; liveStreaming?: boolean; feed?: string },
) {
  const isStatic = Boolean(options?.staticSnapshot)
  const isStreaming = Boolean(options?.liveStreaming)
  const normFeed = options?.feed?.trim().toUpperCase() || undefined
  return useQuery({
    queryKey: queryKeys.marketCandles(symbol ?? '', timeframe, limit, normFeed),
    queryFn: () => marketApi.candles(symbol ?? '', timeframe, limit, normFeed),
    enabled: Boolean(symbol) && enabled,
    staleTime: isStatic ? 60_000 : 8_000,
    refetchInterval: isStatic ? false : isStreaming ? 60_000 : 20_000,
    refetchIntervalInBackground: false,
    // Pertahankan candle sebelumnya saat timeframe berganti, supaya chart tidak
    // berkedip kembali ke skeleton di tengah pemakaian.
    placeholderData: keepPreviousData,
    retry: 1,
  })
}

export function useSystemStatus() {
  return useQuery({
    queryKey: queryKeys.systemStatus,
    queryFn: systemApi.status,
    staleTime: 15_000,
    refetchInterval: 45_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  })
}

export function useDiscordStatus() {
  return useQuery({
    queryKey: queryKeys.discordStatus,
    queryFn: discordLinkApi.status,
    staleTime: 30_000,
  })
}

export function useSessions() {
  return useQuery({ queryKey: queryKeys.sessions, queryFn: sessionApi.list })
}

export function useRevokeSession() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: sessionApi.revoke,
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.sessions }),
  })
}

export function useChangePassword() {
  return useMutation({ mutationFn: securityApi.changePassword })
}

export function useLogoutAll() {
  return useMutation({ mutationFn: securityApi.logoutAll })
}

export function useTelegramLink() {
  return useMutation({ mutationFn: telegramApi.link })
}

export function useTelegramUnlink() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: telegramApi.unlink,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['me', 'onboarding'] })
    },
  })
}


