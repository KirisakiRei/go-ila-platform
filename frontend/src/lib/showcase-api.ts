import { request, requestList } from './http'
import type {
  AdminShowcaseAccountOption,
  AdminShowcaseItem,
  AdminShowcaseUpsertPayload,
  PublicShowcaseOverview,
  PublicShowcasePositionItem,
  PublicShowcaseTradeChart,
} from '@/types/showcase'

export const publicShowcaseApi = {
  overview: (slug: string) =>
    request<PublicShowcaseOverview>(`/public/showcases/${encodeURIComponent(slug)}`),
  trades: (
    slug: string,
    params: { page?: number; per_page?: number; symbol?: string; status?: string } = {},
  ) =>
    requestList<PublicShowcasePositionItem>(
      `/public/showcases/${encodeURIComponent(slug)}/trades`,
      {
        query: {
          page: params.page,
          per_page: params.per_page,
          symbol: params.symbol || undefined,
          status: params.status || undefined,
        },
      },
    ),
  tradeChart: (slug: string, positionID: string) =>
    request<PublicShowcaseTradeChart>(
      `/public/showcases/${encodeURIComponent(slug)}/trades/${encodeURIComponent(positionID)}/chart`,
    ),
}

export const adminShowcaseApi = {
  list: () => request<AdminShowcaseItem[]>('/admin/showcases'),
  accounts: () => request<AdminShowcaseAccountOption[]>('/admin/showcases/accounts'),
  create: (payload: AdminShowcaseUpsertPayload) =>
    request<AdminShowcaseItem>('/admin/showcases', { method: 'POST', body: payload }),
  update: (id: string, payload: AdminShowcaseUpsertPayload) =>
    request<AdminShowcaseItem>(`/admin/showcases/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: payload,
    }),
  remove: (id: string) =>
    request<void>(`/admin/showcases/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testDiscord: (id: string) =>
    request<void>(`/admin/showcases/${encodeURIComponent(id)}/test-discord`, { method: 'POST' }),
}
