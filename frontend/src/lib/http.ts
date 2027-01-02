import { ApiError } from './api-error'
import type { ApiResponse, PaginationMeta } from '@/types/api'

const DEFAULT_TIMEOUT_MS = 15_000

/**
 * Sesi disimpan backend di cookie HttpOnly sehingga tidak dapat dibaca
 * JavaScript. Karena itu setiap permintaan cukup mengirim `credentials`,
 * dan permintaan pengubah keadaan menyertakan header CSRF dari cookie
 * yang memang sengaja dapat dibaca.
 */

export const CSRF_COOKIE = 'ila_csrf'
export const ADMIN_CSRF_COOKIE = 'ila_admin_csrf'
export const CSRF_HEADER = 'X-CSRF-Token'

function isAdminEndpoint(path?: string): boolean {
  return Boolean(path?.startsWith('/admin') || path?.includes('/admin/'))
}

/**
 * Membaca token CSRF sesuai ranah sesi.
 * Cookie pelanggan dan admin sengaja tidak saling jatuh-cadang (fallback) agar
 * header CSRF dari satu sesi tidak pernah dikirim ke pintu sesi lain.
 */
export function readCsrfToken(path?: string): string {
  const cookieName = isAdminEndpoint(path) ? ADMIN_CSRF_COOKIE : CSRF_COOKIE

  const cookies = document.cookie.split(';').map((part) => part.trim())
  const match = cookies.find((part) => part.startsWith(`${cookieName}=`))
  if (match) {
    return decodeURIComponent(match.slice(cookieName.length + 1))
  }

  return ''
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Record<string, string | number | boolean | undefined>
  signal?: AbortSignal
  timeoutMs?: number
}

/**
 * Dipanggil HANYA saat sesi tidak sah (401). 403 tidak boleh masuk sini:
 * mencampur keduanya membuat admin biasa ter-logout hanya karena membuka
 * menu yang bukan haknya (plans/23 §6).
 */
let unauthorizedHandler: (() => void) | null = null
let adminUnauthorizedHandler: (() => void) | null = null

export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

export function onAdminUnauthorized(handler: (() => void) | null): void {
  adminUnauthorizedHandler = handler
}

function notifyUnauthorized(path: string): void {
  if (isAdminEndpoint(path)) {
    adminUnauthorizedHandler?.()
    return
  }
  unauthorizedHandler?.()
}

/**
 * selamaPemulihan menandai bahwa 401 yang muncul bukan tanda sesi berakhir.
 *
 * Dipakai saat memulihkan sesi: pengunjung yang belum pernah masuk memang
 * menerima 401 dari /me, dan itu bukan alasan menampilkan "sesi Anda habis".
 * Penghitung dipakai, bukan boolean, agar dua permintaan yang bertumpuk
 * tidak saling membatalkan penanda.
 */
let penandaPemulihan = 0

export async function selamaPemulihan<T>(fn: () => Promise<T>): Promise<T> {
  penandaPemulihan++
  try {
    return await fn()
  } finally {
    penandaPemulihan--
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

let cachedNativeAppHeaders: { client: string; version: string } | null | undefined

/**
 * Membaca versi aplikasi native (Android APK) dari JavaScript bridge WebView
 * agar server mencatat versi APK yang dipakai user tanpa perlu rebuild APK.
 */
function readNativeAppHeaders(): { client: string; version: string } | null {
  if (cachedNativeAppHeaders !== undefined) return cachedNativeAppHeaders
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    ILANative?: { getUpdateStateJson?: () => string }
    RekaviaNative?: { getUpdateStateJson?: () => string }
  }
  const bridge = w.ILANative ?? w.RekaviaNative
  if (!bridge || typeof bridge.getUpdateStateJson !== 'function') {
    cachedNativeAppHeaders = null
    return null
  }
  try {
    const parsed = JSON.parse(bridge.getUpdateStateJson()) as { current_version?: string }
    const version = String(parsed.current_version ?? '').trim()
    cachedNativeAppHeaders = version ? { client: 'android', version } : null
  } catch {
    cachedNativeAppHeaders = null
  }
  return cachedNativeAppHeaders
}

/**
 * request menangani satu panggilan API: header, CSRF, timeout, parsing balasan
 * seragam, dan penerjemahan kegagalan menjadi ApiError.
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const payload = await requestEnvelope<T>(path, options)
  return payload.data as T
}

/**
 * requestList mengembalikan data beserta metadata paginasi. Daftar yang
 * panjang butuh `total` dan `has_more` untuk tombol halaman berikutnya.
 */
export async function requestList<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ data: T[]; meta?: PaginationMeta }> {
  const payload = await requestEnvelope<T[]>(path, options)
  return { data: payload.data ?? [], meta: payload.meta }
}

/**
 * requestWithMeta mengembalikan payload objek beserta metadata paginasi.
 */
export async function requestWithMeta<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ data: T; meta?: PaginationMeta }> {
  const payload = await requestEnvelope<T>(path, options)
  return { data: payload.data as T, meta: payload.meta }
}

/** requestEnvelope adalah inti semua panggilan: header, CSRF, timeout, parsing. */
async function requestEnvelope<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse<T>> {
  const { method = 'GET', body, query, signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  // Abort dari pemanggil juga harus membatalkan permintaan.
  if (signal) {
    signal.addEventListener('abort', () => controller.abort(), { once: true })
  }

  const headers = new Headers({ Accept: 'application/json' })
  // FormData (unggahan berkas) TIDAK boleh diberi Content-Type: peramban
  // menuliskan sendiri beserta boundary multipart-nya. Memasangnya manual
  // membuat badan permintaan tidak terbaca di server.
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  if (body !== undefined && !isFormData) {
    headers.set('Content-Type', 'application/json')
  }

  // Double-submit: header harus sama dengan cookie agar backend menerima.
  if (!SAFE_METHODS.has(method)) {
    const csrf = readCsrfToken(path)
    if (csrf) headers.set(CSRF_HEADER, csrf)
  }

  // Lampirkan versi APK saat berjalan di dalam WebView Android (non-admin).
  if (!isAdminEndpoint(path)) {
    const nativeApp = readNativeAppHeaders()
    if (nativeApp) {
      headers.set('X-App-Client', nativeApp.client)
      headers.set('X-App-Version', nativeApp.version)
    }
  }

  try {
    const response = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: body === undefined ? undefined : isFormData ? (body as FormData) : JSON.stringify(body),
      signal: controller.signal,
      credentials: 'same-origin',
    })

    const payload = await parseJson<T>(response)

    if (!response.ok || !payload.success) {
      // Sesi habis hanya bermakna bila endpoint memang butuh sesi.
      // 403 berarti sesi sah tetapi tidak berwenang: pengguna tetap masuk.
      if (response.status === 401 && penandaPemulihan === 0) {
        notifyUnauthorized(path)
      }

      throw new ApiError(
        messageForStatus(response.status, payload.message),
        response.status,
        payload.error,
        payload.details,
      )
    }

    return payload
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('Permintaan melebihi batas waktu. Silakan coba lagi.', 0, 'TIMEOUT')
    }
    throw new ApiError('Tidak dapat menghubungi server. Periksa koneksi Anda.', 0, 'NETWORK')
  } finally {
    clearTimeout(timer)
  }
}

/**
 * downloadFile mengambil berkas (CSV atau biner terenkripsi) lalu menyimpannya
 * lewat tautan sementara. Nama berkas diambil dari header agar server tetap
 * yang menentukan.
 */
export async function downloadFile(
  path: string,
  query?: Record<string, string | undefined>,
  options?: { accept?: string; fallbackFilename?: string },
): Promise<string> {
  const response = await fetch(buildUrl(path, query), {
    method: 'GET',
    headers: { Accept: options?.accept ?? 'text/csv' },
    credentials: 'same-origin',
  })

  if (!response.ok) {
    if (response.status === 401 && penandaPemulihan === 0) notifyUnauthorized(path)
    let serverMsg: string | undefined
    try {
      const parsed = (await response.json()) as { message?: string }
      if (parsed?.message) serverMsg = parsed.message
    } catch {
      // Abaikan bila body error bukan JSON.
    }
    throw new ApiError(
      messageForStatus(response.status, serverMsg),
      response.status,
      'DOWNLOAD_FAILED',
    )
  }

  const disposition = response.headers.get('Content-Disposition') ?? ''
  const match = /filename="([^"]+)"/.exec(disposition)
  const filename = match?.[1] ?? options?.fallbackFilename ?? 'unduhan.csv'

  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Objek URL harus dilepas agar memori tab tidak menumpuk.
  URL.revokeObjectURL(url)

  return filename
}

const GENERIC_SERVER_MESSAGES = new Set([
  'forbidden',
  'forbidden resource',
  'too many',
  'too many requests',
  'maintenance',
  'locked',
  'unauthorized',
  'unauthorized access',
])

function hasSpecificDomainMessage(fallback?: string): fallback is string {
  if (!fallback) return false
  const trimmed = fallback.trim()
  if (!trimmed) return false
  return !GENERIC_SERVER_MESSAGES.has(trimmed.toLowerCase())
}

/**
 * messageForStatus memberi pesan yang bisa ditindaklanjuti. Pesan spesifik dari
 * backend dipertahankan bila ada; pesan generik diterjemahkan per status HTTP.
 */
function messageForStatus(status: number, fallback?: string): string {
  if (hasSpecificDomainMessage(fallback)) {
    return fallback.trim()
  }
  switch (status) {
    case 403:
      return 'Anda tidak punya hak akses untuk tindakan ini.'
    case 423:
      return 'Sistem sedang dalam pemeliharaan. Silakan coba beberapa saat lagi.'
    case 429:
      return 'Terlalu banyak percobaan. Silakan tunggu sebentar lalu coba lagi.'
    default:
      return fallback || 'Permintaan gagal diproses.'
  }
}

async function parseJson<T>(response: Response): Promise<ApiResponse<T>> {
  try {
    return (await response.json()) as ApiResponse<T>
  } catch {
    throw new ApiError('Balasan server tidak dapat dibaca.', response.status, 'INVALID_RESPONSE')
  }
}

/** buildUrl menyusun URL lengkap; parameter kosong dilewati. */
function buildUrl(
  path: string,
  query?: Record<string, string | number | boolean | undefined>,
): string {
  if (!query) return `/api/v1${path}`

  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }

  const search = params.toString()
  return search ? `/api/v1${path}?${search}` : `/api/v1${path}`
}
