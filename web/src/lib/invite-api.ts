import { request } from './http'

export type SubmitInviteRequestPayload = {
  name: string
  email: string
  contact?: string
  note?: string
  website?: string
  turnstile_token?: string
}

export const inviteRequestApi = {
  submit: (payload: SubmitInviteRequestPayload) =>
    request<void>('/invite-requests', { method: 'POST', body: payload }),
}
