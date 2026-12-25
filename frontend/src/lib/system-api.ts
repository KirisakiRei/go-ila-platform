import { request, requestList } from './http'
import type {
  AnnouncementItem,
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
