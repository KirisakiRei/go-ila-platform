import { downloadFile, request, requestList, requestWithMeta } from './http'
import type {
  AdminBackupExportTicketResponse,
  AdminBackupRestoreExecuteResponse,
  AdminBackupRestorePreviewResponse,
  AdminBackupSummaryResponse,
  AdminClientVersionsResponse,
  AnnouncementItem,
  BackupSnapshotItem,
  BrokerHealth,
  DiscordBroadcastItem,
  DiscordRoleSyncReport,
  DiscordSignalConfig,
  EngineOverview,
  FaqItem,
  MaintenanceState,
  PageContent,
  PageContentPayload,
  PreRegisterClaimResponse,
  PreRegisterStatusResponse,
  PublicStatus,
  RunnerOverview,
  ServerMetricRange,
  ServerMetricsResponse,
  SettingRow,
  SocialLinks,
  SupportNoteItem,
  SystemOverview,
  UpdateDiscordSignalConfigPayload,
} from '@/types/system'
import type { PublicSignalPreview } from '@/types/public-signal'

/** Lampiran sesi admin memakai cookie sendiri, jadi path berbeda dari sesi user. */
const ADMIN = '/admin'

/** Flag sistem: membaca, mengubah, dan mengembalikan ke nilai bawaan. */
export const adminSystemApi = {
  overview: () => request<SystemOverview>(`${ADMIN}/system`),
  engines: () => request<EngineOverview[]>(`${ADMIN}/system/engine`),
  runner: () => request<RunnerOverview>(`${ADMIN}/system/runner`),
  brokers: () => request<BrokerHealth>(`${ADMIN}/system/brokers`),
  servers: (range: ServerMetricRange = '1d') =>
    request<ServerMetricsResponse>(`${ADMIN}/system/servers?range=${range}`),
  clientVersions: (
    params: {
      page?: number
      per_page?: number
      client_type?: string
      status?: string
      online_only?: boolean
      q?: string
    } = {},
  ) =>
    requestWithMeta<AdminClientVersionsResponse>(`${ADMIN}/system/client-versions`, {
      query: {
        page: params.page,
        per_page: params.per_page,
        client_type: params.client_type || undefined,
        status: params.status || undefined,
        online_only: params.online_only ? 'true' : undefined,
        q: params.q?.trim() || undefined,
      },
    }),
  settings: () => request<SettingRow[]>(`${ADMIN}/system/settings`),
  updateSetting: (key: string, payload: { value: string; reason: string; confirm: string }) =>
    request<SettingRow>(`${ADMIN}/system/settings/${key}`, { method: 'PUT', body: payload }),
  resetSetting: (key: string, payload: { reason: string; confirm: string }) =>
    request<void>(`${ADMIN}/system/settings/${key}`, { method: 'DELETE', body: payload }),
  changeMode: (payload: {
    mode: string
    reason: string
    expected_end?: string
    confirm?: string
  }) => request<MaintenanceState>(`${ADMIN}/system/mode`, { method: 'PUT', body: payload }),
  discordConfig: () => request<DiscordSignalConfig>(`${ADMIN}/system/discord`),
  discordBroadcasts: (
    params: { page?: number; per_page?: number; symbol?: string; status?: string } = {},
  ) =>
    requestList<DiscordBroadcastItem>(`${ADMIN}/system/discord/broadcasts`, {
      query: {
        page: params.page,
        per_page: params.per_page,
        symbol: params.symbol || undefined,
        status: params.status || undefined,
      },
    }),
  updateDiscordConfig: (payload: UpdateDiscordSignalConfigPayload) =>
    request<DiscordSignalConfig>(`${ADMIN}/system/discord`, { method: 'PUT', body: payload }),
  testDiscordSignal: () =>
    request<void>(`${ADMIN}/system/discord/test-signal`, { method: 'POST' }),
  testDiscordRecap: () =>
    request<void>(`${ADMIN}/system/discord/test-recap`, { method: 'POST' }),
  syncDiscordRoles: () =>
    request<DiscordRoleSyncReport>(`${ADMIN}/system/discord/sync-roles`, { method: 'POST' }),
  supportNotes: (userID: string) =>
    request<SupportNoteItem[]>(`${ADMIN}/users/${userID}/support-notes`),
  addSupportNote: (
    userID: string,
    payload: { body: string; channel?: string; is_pinned?: boolean },
  ) =>
    request<SupportNoteItem>(`${ADMIN}/users/${userID}/support-notes`, {
      method: 'POST',
      body: payload,
    }),
  vpsNodes: () => request<import('@/types/api').VPSNodeItem[]>(`${ADMIN}/vps/nodes`),
  createVpsNode: (payload: {
    name: string
    region?: string
    allowed_ip: string
    max_slots: number
    pool_type?: import('@/types/api').VPSPoolType
    max_retail_slots?: number
    max_prop_slots?: number
  }) =>
    request<import('@/types/api').CreateVPSNodeResponse>(`${ADMIN}/vps/nodes`, {
      method: 'POST',
      body: payload,
    }),
  updateVpsNode: (
    nodeID: string,
    payload: {
      name?: string
      region?: string
      allowed_ip?: string
      max_slots?: number
      pool_type?: import('@/types/api').VPSPoolType
      max_retail_slots?: number
      max_prop_slots?: number
      status?: import('@/types/api').VPSNodeStatus
    },
  ) =>
    request<import('@/types/api').VPSNodeItem>(`${ADMIN}/vps/nodes/${encodeURIComponent(nodeID)}`, {
      method: 'PATCH',
      body: payload,
    }),
  rotateVpsNodeToken: (nodeID: string) =>
    request<{ node_token: string }>(
      `${ADMIN}/vps/nodes/${encodeURIComponent(nodeID)}/rotate-token`,
      { method: 'POST' },
    ),
  syncVpsServers: () =>
    request<{ nodes_notified: number }>(`${ADMIN}/vps/nodes/sync-servers`, { method: 'POST' }),
  vpsSlots: (params: { page?: number; per_page?: number; node_id?: string; status?: string; slot_class?: string; search?: string } = {}) =>
    requestList<import('@/types/api').AdminVPSSlotItem>(`${ADMIN}/vps/slots`, {
      query: {
        page: params.page,
        per_page: params.per_page,
        node_id: params.node_id || undefined,
        status: params.status || undefined,
        slot_class: params.slot_class || undefined,
        search: params.search || undefined,
      },
    }),
  restartVpsSlot: (slotID: string) =>
    request<void>(`${ADMIN}/vps/slots/${encodeURIComponent(slotID)}/restart`, { method: 'POST' }),
  destroyVpsSlot: (slotID: string) =>
    request<void>(`${ADMIN}/vps/slots/${encodeURIComponent(slotID)}`, { method: 'DELETE' }),
  vpsBrokerServers: (search = '') =>
    request<import('@/types/api').VPSBrokerServerItem[]>(`${ADMIN}/vps/servers`, {
      query: { search: search.trim() || undefined },
    }),
  upsertVpsBrokerServer: (payload: {
    server_name: string
    broker_brand: string
    is_prop_firm: boolean
  }) =>
    request<import('@/types/api').VPSBrokerServerItem>(`${ADMIN}/vps/servers`, {
      method: 'POST',
      body: payload,
    }),
  deleteVpsBrokerServer: (id: string) =>
    request<void>(`${ADMIN}/vps/servers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  vpsBetaUsers: () =>
    request<import('@/types/api').VPSBetaUserItem[]>(`${ADMIN}/vps/beta-users`),
  setVpsBetaUserSlots: (payload: { email: string; slots: number }) =>
    request<import('@/types/api').VPSBetaUserItem>(`${ADMIN}/vps/beta-users`, {
      method: 'PUT',
      body: payload,
    }),
  ila3BetaUsers: () =>
    request<import('@/types/api').ILA3BetaUserItem[]>(`${ADMIN}/system/ila3-beta-users`),
  setIla3BetaUser: (payload: { email: string; allowed: boolean }) =>
    request<import('@/types/api').ILA3BetaUserItem>(`${ADMIN}/system/ila3-beta-users`, {
      method: 'PUT',
      body: payload,
    }),
  backups: (params: { page?: number; per_page?: number } = {}) =>
    requestWithMeta<AdminBackupSummaryResponse>(`${ADMIN}/system/backups`, {
      query: { page: params.page, per_page: params.per_page },
    }),
  createBackup: (reason?: string) =>
    request<BackupSnapshotItem>(`${ADMIN}/system/backups`, {
      method: 'POST',
      body: reason ? { reason } : {},
      timeoutMs: 120_000,
    }),
  issueBackupExportTicket: (payload: {
    filename: string
    passphrase: string
    reason: string
    password: string
    totp_code: string
  }) =>
    request<AdminBackupExportTicketResponse>(`${ADMIN}/system/backups/export-ticket`, {
      method: 'POST',
      body: payload,
    }),
  downloadBackupExport: (ticket: string, fallbackFilename?: string) =>
    downloadFile(`${ADMIN}/system/backups/export/${encodeURIComponent(ticket)}`, undefined, {
      accept: 'application/octet-stream',
      fallbackFilename: fallbackFilename ?? 'ila-backup.ila.enc',
    }),
  previewBackupRestoreServer: (filename: string) =>
    request<AdminBackupRestorePreviewResponse>(`${ADMIN}/system/backups/restore/preview`, {
      method: 'POST',
      body: { filename },
      timeoutMs: 120_000,
    }),
  previewBackupRestoreUpload: (file: File, passphrase: string) => {
    const form = new FormData()
    form.append('file', file)
    form.append('passphrase', passphrase)
    return request<AdminBackupRestorePreviewResponse>(`${ADMIN}/system/backups/restore/preview`, {
      method: 'POST',
      body: form,
      timeoutMs: 180_000,
    })
  },
  executeBackupRestore: (payload: {
    preview_id: string
    confirm_phrase: string
    reason: string
    password: string
    totp_code: string
  }) =>
    request<AdminBackupRestoreExecuteResponse>(`${ADMIN}/system/backups/restore/execute`, {
      method: 'POST',
      body: payload,
      timeoutMs: 300_000,
    }),
}

/** Konten: FAQ dan pengumuman diubah tanpa deploy ulang. */
export const adminCmsApi = {
  faq: () => request<FaqItem[]>(`${ADMIN}/faq`),
  createFaq: (payload: Record<string, unknown>) =>
    request<FaqItem>(`${ADMIN}/faq`, { method: 'POST', body: payload }),
  updateFaq: (id: string, payload: Record<string, unknown>) =>
    request<FaqItem>(`${ADMIN}/faq/${id}`, { method: 'PATCH', body: payload }),
  deleteFaq: (id: string) => request<void>(`${ADMIN}/faq/${id}`, { method: 'DELETE' }),

  announcements: () => request<AnnouncementItem[]>(`${ADMIN}/announcements`),
  createAnnouncement: (payload: Record<string, unknown>) =>
    request<AnnouncementItem>(`${ADMIN}/announcements`, { method: 'POST', body: payload }),
  updateAnnouncement: (id: string, payload: Record<string, unknown>) =>
    request<AnnouncementItem>(`${ADMIN}/announcements/${id}`, { method: 'PATCH', body: payload }),
  deleteAnnouncement: (id: string) =>
    request<void>(`${ADMIN}/announcements/${id}`, { method: 'DELETE' }),

  pages: () => request<PageContent[]>(`${ADMIN}/pages`),
  page: (slug: string) => request<PageContent>(`${ADMIN}/pages/${slug}`),
  savePage: (slug: string, payload: PageContentPayload) =>
    request<PageContent>(`${ADMIN}/pages/${slug}`, { method: 'PUT', body: payload }),
  socialLinks: () => request<SocialLinks>(`${ADMIN}/social-links`),
  saveSocialLinks: (payload: SocialLinks) =>
    request<SocialLinks>(`${ADMIN}/social-links`, { method: 'PUT', body: payload }),
}

/** Konten publik: dibaca halaman bantuan dan dashboard tanpa sesi. */
export const publicContentApi = {
  faq: (lang?: 'en' | 'id') =>
    request<FaqItem[]>(lang === 'en' ? '/faq?lang=en' : '/faq'),
  announcements: () => request<AnnouncementItem[]>('/announcements'),
  status: () => request<PublicStatus>('/status'),
  /** Isi halaman publik dikelola admin; halaman menampilkan keadaan kosong bila belum ada. */
  page: (slug: string, lang?: 'en' | 'id') =>
    request<PageContent>(lang === 'en' ? `/pages/${slug}?lang=en` : `/pages/${slug}`),
  /**
   * Ringkasan arah sinyal terakhir untuk halaman depan.
   *
   * Hanya memuat arah dan waktu; harga masuk, batas kerugian, dan target tidak
   * pernah ikut pada endpoint publik ini.
   */
  signalPreview: (symbols?: string[]) =>
    request<PublicSignalPreview>(
      symbols && symbols.length > 0
        ? `/signals/preview?symbols=${encodeURIComponent(symbols.join(','))}`
        : '/signals/preview',
    ),
}

/** Pre-Launch Lobby: membaca status slot & mengunci kupon gratis 1 bulan. */
export const preRegisterApi = {
  status: (refreshDiscord = false) =>
    request<PreRegisterStatusResponse>(
      refreshDiscord ? '/pre-register/status?refresh_discord=1' : '/pre-register/status',
    ),
  claim: (plan_code: string) =>
    request<PreRegisterClaimResponse>('/pre-register/claim', {
      method: 'POST',
      body: { plan_code },
    }),
}

export type {
  AnnouncementItem,
  BrokerHealth,
  EngineOverview,
  FaqItem,
  MaintenanceState,
  PublicStatus,
  RunnerOverview,
  ServerMetricRange,
  ServerMetricsResponse,
  SettingRow,
  SocialLinks,
  SupportNoteItem,
  SystemOverview,
}
