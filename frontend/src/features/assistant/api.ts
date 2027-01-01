import { ApiError } from '@/lib/api-error'
import { CSRF_HEADER, readCsrfToken, request } from '@/lib/http'
import type { AssistantImageInput, AssistantSession, AssistantStreamEvent } from './types'

export const assistantApi = {
  getSession: (params?: { beforeSeq?: number; limit?: number }) =>
    request<AssistantSession>('/assistant/session', {
      query: {
        before_seq: params?.beforeSeq,
        limit: params?.limit,
      },
    }),

  compactSession: () =>
    request<AssistantSession>('/assistant/compact', {
      method: 'POST',
      timeoutMs: 95_000,
    }),
}

type StreamChatOptions = {
  message: string
  images?: AssistantImageInput[]
  signal?: AbortSignal
  onEvent: (event: AssistantStreamEvent) => void
}

/**
 * Mengirim pertanyaan ke POST /api/v1/assistant/chat dan membaca aliran SSE
 * memakai fetch + ReadableStream agar cookie sesi HttpOnly dan header CSRF
 * tetap terkirim (EventSource standar hanya mendukung GET).
 */
export async function streamAssistantChat({
  message,
  images,
  signal,
  onEvent,
}: StreamChatOptions): Promise<void> {
  const headers = new Headers({
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
  })
  const csrf = readCsrfToken('/assistant/chat')
  if (csrf) {
    headers.set(CSRF_HEADER, csrf)
  }

  const body: { message: string; images?: AssistantImageInput[] } = { message }
  if (images && images.length > 0) {
    body.images = images
  }

  const response = await fetch('/api/v1/assistant/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    credentials: 'same-origin',
    signal,
  })

  if (!response.ok) {
    let msg =
      response.status === 504
        ? 'Respons ILA AI melebihi batas waktu. Silakan coba lagi sebentar.'
        : response.status === 502 || response.status === 503
          ? 'Layanan ILA AI sedang mengalami gangguan sementara. Silakan coba lagi sebentar.'
          : 'Gagal menghubungi ILA AI.'
    let code = response.status === 504 ? 'ASSISTANT_TIMEOUT' : 'ASSISTANT_ERROR'
    try {
      const payload = (await response.json()) as { message?: string; error?: string }
      if (payload?.message) msg = payload.message
      if (payload?.error) code = payload.error
    } catch {
      // Abaikan kegagalan parsing JSON error non-standar (mis. halaman HTML 502/504 proxy).
    }
    throw new ApiError(msg, response.status, code)
  }

  if (!response.body) {
    throw new ApiError('Aliran respons tidak tersedia.', response.status, 'STREAM_UNAVAILABLE')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let sawTerminal = false

  const dispatchBlock = (block: string) => {
    const lines = block.split(/\r?\n/)
    let eventName = ''
    const dataLines: string[] = []

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) return

    const rawData = dataLines.join('\n')
    try {
      const parsed = JSON.parse(rawData) as AssistantStreamEvent
      if (!parsed.type && eventName) {
        ;(parsed as { type: string }).type = eventName
      }
      if (parsed.type === 'done' || parsed.type === 'error') {
        sawTerminal = true
      }
      onEvent(parsed)
    } catch {
      // Abaikan frame JSON tak lengkap.
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = blocks.pop() ?? ''

      for (const block of blocks) {
        if (block.trim()) dispatchBlock(block)
      }
    }
    if (buffer.trim()) {
      dispatchBlock(buffer)
    }
    if (!sawTerminal && !signal?.aborted) {
      throw new ApiError(
        'Koneksi ke ILA AI terputus sebelum jawaban selesai. Silakan coba kirim ulang.',
        504,
        'STREAM_INTERRUPTED',
      )
    }
  } finally {
    reader.releaseLock()
  }
}
