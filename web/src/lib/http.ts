import { ApiError } from './api-error'
import { API_URL } from './app-links'

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

type Envelope<T> = {
  success?: boolean
  message?: string
  data?: T
  error?: string
  details?: unknown
}

/**
 * Klien HTTP khusus situs publik (ilatrading.com -> api.ilatrading.com).
 * Selalu memakai `credentials: 'omit'` agar cookie sesi dashboard di app.* tidak
 * pernah dikirim dari domain publik.
 */
export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const url = `${API_URL}/api/v1${cleanPath}`
  const method = opts.method ?? 'GET'
  const headers: Record<string, string> = {
    Accept: 'application/json',
  }
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  let res: Response
  try {
    res = await fetch(url, {
      method,
      headers,
      credentials: 'omit',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    })
  } catch (err) {
    throw new ApiError('Gagal terhubung ke server API.', 0, 'NETWORK_ERROR', err)
  }

  const text = await res.text()
  let parsed: Envelope<T> | null = null
  if (text) {
    try {
      parsed = JSON.parse(text) as Envelope<T>
    } catch {
      parsed = null
    }
  }

  if (!res.ok || (parsed && parsed.success === false)) {
    throw new ApiError(
      parsed?.message || res.statusText || 'Permintaan gagal diproses.',
      res.status,
      parsed?.error || `HTTP_${res.status}`,
      parsed?.details,
    )
  }

  return (parsed?.data ?? (parsed as unknown)) as T
}
