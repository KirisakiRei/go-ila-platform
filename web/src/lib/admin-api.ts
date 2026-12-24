import { request } from './http'
import type { PublicPlan } from '@/types/admin'

export const publicPlanApi = {
  list: () => request<PublicPlan[]>('/billing/plans'),
}
