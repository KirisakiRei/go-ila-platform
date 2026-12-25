import { request, requestList } from './http'
import type { TimePair } from '@/types/api'
import type { PublicPlan } from '@/types/admin'
import type {
  AdminRole,
  AdminRoleDetail,
  AdminPermissionGroup,
  AdminAccountBalanceItem,
  AdminAccountItem,
  AdminInvoiceItem,
  AdminPairCatalog,
  AdminPairCategory,
  AdminPairGroup,
  AdminPairItem,
  CreditCodeItem,
  AdminLegalItem,
  AdminNoteItem,
  AdminPositionItem,
  AdminSignalItem,
  AdminSignalPairOverview,
  AdminSignalTrace,
  AdminUserDetail,
  AdminUserListItem,
  AdminUserTradingEvents,
  AdminUserWatchlist,
  AuditCatalogEntry,
  AuditEntry,
  CouponItem,
  CouponReport,
  CreditSummary,
  CustomerReport,
  OperationReport,
  RevenueReport,
  UserActionPayload,
  AdminCreateUserPayload,
} from '@/types/admin'

/** Envelope daftar: data dan meta dikirim terpisah oleh backend. */

/** Lampiran sesi admin memakai cookie sendiri, jadi path berbeda dari sesi user. */
const ADMIN = '/admin'

/** Identitas admin yang dikirim server pada login dan profil. */
export type AdminIdentity = {
  id: string
  name: string
  email: string
  role: string
}

/** Hasil login admin: sesi terbit, atau perlu kode dua faktor. */
export type AdminLoginResult = {
  step?: 'complete' | 'two_factor_required'
  challenge_id?: string
  expires_in_seconds?: number
  expires_at: string
  user: AdminIdentity
  role_code: string
  permissions: string[]
}

/** Profil sesi admin beserta role RBAC-nya. */
export type AdminProfile = {
  user: AdminIdentity
  role: { code: string; name: string; is_superadmin: boolean }
  permissions: string[]
}

export const adminAuthApi = {
  /**
   * Masuk ke pintu admin. Server hanya menerima akun ber-role admin dan
   * menerbitkan cookie sesi admin yang terpisah dari sesi pelanggan.
   */
  login: (payload: { identifier: string; password: string }) =>
    request<AdminLoginResult>(`${ADMIN}/auth/login`, { method: 'POST', body: payload }),
  verify2fa: (payload: { challenge_id: string; code: string }) =>
    request<AdminLoginResult>(`${ADMIN}/auth/verify-2fa`, { method: 'POST', body: payload }),
  me: () => request<AdminProfile>(`${ADMIN}/auth/me`),
  /** Memperpanjang cookie sesi; dipanggil hanya saat ada interaksi nyata. */
  heartbeat: () =>
    request<{ expires_at: string; idle_minutes: number }>(`${ADMIN}/auth/heartbeat`, {
      method: 'POST',
      body: {},
    }),
  logout: () => request<void>(`${ADMIN}/auth/logout`, { method: 'POST', body: {} }),
}

export const adminUserApi = {
  list: (query: Record<string, string | number | boolean | undefined>) =>
    requestList<AdminUserListItem>(`${ADMIN}/users`, { query }),
  create: (payload: AdminCreateUserPayload) =>
    request<AdminUserListItem>(`${ADMIN}/users`, { method: 'POST', body: payload }),
  detail: (id: string) => request<AdminUserDetail>(`${ADMIN}/users/${id}`),
  accounts: (id: string) => request<AdminAccountItem[]>(`${ADMIN}/users/${id}/accounts`),
  balances: (id: string) => request<AdminAccountBalanceItem[]>(`${ADMIN}/users/${id}/account-balances`),
  watchlist: (id: string) => request<AdminUserWatchlist>(`${ADMIN}/users/${id}/watchlist`),
  positions: (id: string) => request<AdminPositionItem[]>(`${ADMIN}/users/${id}/positions`),
  tradingEvents: (id: string) => request<AdminUserTradingEvents>(`${ADMIN}/users/${id}/trading-events`),
  positionsExportUrl: (id: string, from?: string, to?: string) => {
    const params = new URLSearchParams()
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    const qs = params.toString()
    return `/api/v1${ADMIN}/users/${id}/positions-export${qs ? `?${qs}` : ''}`
  },
  legal: (id: string) => request<AdminLegalItem[]>(`${ADMIN}/users/${id}/legal`),
  notes: (id: string) => request<AdminNoteItem[]>(`${ADMIN}/users/${id}/notes`),
  addNote: (id: string, body: string) =>
    request<void>(`${ADMIN}/users/${id}/notes`, { method: 'POST', body: { body } }),

  suspend: (id: string, payload: UserActionPayload) =>
    request<void>(`${ADMIN}/users/${id}/suspend`, { method: 'POST', body: payload }),
  unsuspend: (id: string) =>
    request<void>(`${ADMIN}/users/${id}/unsuspend`, { method: 'POST', body: {} }),
  ban: (id: string, payload: UserActionPayload) =>
    request<void>(`${ADMIN}/users/${id}/ban`, { method: 'POST', body: payload }),
  unban: (id: string) => request<void>(`${ADMIN}/users/${id}/unban`, { method: 'POST', body: {} }),
  remove: (id: string, payload: UserActionPayload) =>
    request<void>(`${ADMIN}/users/${id}/delete`, { method: 'POST', body: payload }),
  changeTier: (id: string, payload: { tier: string; reason: string; days?: number }) =>
    request<void>(`${ADMIN}/users/${id}/tier`, { method: 'PATCH', body: payload }),
  setInviteAccess: (id: string, payload: { enabled: boolean; reason: string }) =>
    request<void>(`${ADMIN}/users/${id}/invite-access`, { method: 'PATCH', body: payload }),

  freezeAccount: (accountID: string, reason: string) =>
    request<void>(`${ADMIN}/accounts/${accountID}/freeze`, { method: 'POST', body: { reason } }),
  unfreezeAccount: (accountID: string) =>
    request<void>(`${ADMIN}/accounts/${accountID}/unfreeze`, { method: 'POST', body: {} }),
  updateAccountLabel: (accountID: string, label: string) =>
    request<void>(`${ADMIN}/accounts/${accountID}/label`, { method: 'PATCH', body: { label } }),
  deleteAccount: (accountID: string, reason: string) =>
    request<void>(`${ADMIN}/accounts/${accountID}`, {
      method: 'DELETE',
      body: { reason, category: 'other' },
    }),

  credit: (id: string) => request<CreditSummary>(`${ADMIN}/users/${id}/credit`),
  adjustCredit: (id: string, payload: { amount_usd_cents: number; reason: string }) =>
    request<CreditSummary>(`${ADMIN}/users/${id}/credit`, { method: 'POST', body: payload }),
}

export const adminAuditApi = {
  list: (query: Record<string, string | number | boolean | undefined>) =>
    requestList<AuditEntry>(`${ADMIN}/audit`, { query }),
  detail: (id: string) => request<AuditEntry>(`${ADMIN}/audit/${id}`),
  catalog: () => request<AuditCatalogEntry[]>(`${ADMIN}/audit-catalog`),
}

/**
 * RBAC: role, katalog permission, dan penugasan role ke akun admin.
 *
 * PATCH role mengirim SELURUH daftar permission, bukan selisih, karena server
 * mengganti isi role secara utuh. Mengirim tambahan saja akan mencabut yang
 * tidak disebut.
 */
export const adminRoleApi = {
  list: () => request<AdminRole[]>(`${ADMIN}/roles`),
  detail: (id: string) => request<AdminRoleDetail>(`${ADMIN}/roles/${id}`),
  permissions: () => request<AdminPermissionGroup[]>(`${ADMIN}/permissions`),
  create: (payload: { code: string; name: string; description?: string; permissions: string[] }) =>
    request<AdminRole>(`${ADMIN}/roles`, { method: 'POST', body: payload }),
  updatePermissions: (id: string, permissions: string[]) =>
    request<AdminRole>(`${ADMIN}/roles/${id}`, { method: 'PATCH', body: { permissions } }),
  remove: (id: string) => request<void>(`${ADMIN}/roles/${id}`, { method: 'DELETE' }),
  assign: (userId: string, roleId: string | null) =>
    request<void>(`${ADMIN}/users/${userId}/role`, { method: 'PATCH', body: { role_id: roleId } }),
  /**
   * Membuat akun pengelola dari panel RBAC.
   *
   * Akun pengelola cukup dibuat dengan username, kata sandi, dan role — tanpa
   * verifikasi email dan tanpa alur trial/onboarding. Email opsional; bila
   * kosong server menyusun alamat internal dari username.
   */
  createAdmin: (payload: {
    username: string
    password: string
    role_id: string
    name?: string
    email?: string
  }) => request<AdminUserListItem>(`${ADMIN}/admins`, { method: 'POST', body: payload }),
  /**
   * Menghapus akun pengelola.
   *
   * Alasan wajib (minimal 10 karakter) karena penghapusan ini tidak bisa
   * dibatalkan. Akun superadmin utama (is_protected) selalu ditolak server,
   * begitu pula penghapusan akun sendiri.
   */
  deleteAdmin: (id: string, reason: string) =>
    request<void>(`${ADMIN}/admins/${id}`, { method: 'DELETE', body: { reason } }),
}

/**
 * Katalog pair dikelola admin: kategori → grup → pair.
 *
 * Pair yang dipakai user pada halaman Pair Pantauan hanya boleh berasal dari
 * katalog ini, sehingga penulisan simbol bebas tidak pernah terjadi.
 */
export const adminPairApi = {
  catalog: () => request<AdminPairCatalog>(`${ADMIN}/pairs`),

  createPair: (payload: Record<string, unknown>) =>
    request<AdminPairItem>(`${ADMIN}/pairs`, { method: 'POST', body: payload }),
  updatePair: (id: string, payload: Record<string, unknown>) =>
    request<void>(`${ADMIN}/pairs/${id}`, { method: 'PATCH', body: payload }),
  deletePair: (id: string) => request<void>(`${ADMIN}/pairs/${id}`, { method: 'DELETE' }),

  createCategory: (payload: Record<string, unknown>) =>
    request<AdminPairCategory>(`${ADMIN}/pair-categories`, { method: 'POST', body: payload }),
  updateCategory: (id: string, payload: Record<string, unknown>) =>
    request<void>(`${ADMIN}/pair-categories/${id}`, { method: 'PATCH', body: payload }),
  deleteCategory: (id: string) =>
    request<void>(`${ADMIN}/pair-categories/${id}`, { method: 'DELETE' }),

  createGroup: (payload: Record<string, unknown>) =>
    request<AdminPairGroup>(`${ADMIN}/pair-groups`, { method: 'POST', body: payload }),
  updateGroup: (id: string, payload: Record<string, unknown>) =>
    request<void>(`${ADMIN}/pair-groups/${id}`, { method: 'PATCH', body: payload }),
  deleteGroup: (id: string) => request<void>(`${ADMIN}/pair-groups/${id}`, { method: 'DELETE' }),
}

export const adminPlanApi = {
  list: () => request<PublicPlan[]>(`${ADMIN}/plans`),
  update: (code: string, payload: Record<string, unknown>) =>
    request<void>(`${ADMIN}/plans/${code}`, { method: 'PATCH', body: payload }),
  setGuard: (code: string, payload: { min_price_usd_cents: number; reason: string }) =>
    request<void>(`${ADMIN}/plans/${code}/guard`, { method: 'PUT', body: payload }),
}

export const adminCouponApi = {
  list: (query?: Record<string, string | number | undefined>) =>
    requestList<CouponItem>(`${ADMIN}/coupons`, { query }),
  create: (payload: Record<string, unknown>) =>
    request<CouponItem>(`${ADMIN}/coupons`, { method: 'POST', body: payload }),
  update: (id: string, payload: Record<string, unknown>) =>
    request<void>(`${ADMIN}/coupons/${id}`, { method: 'PATCH', body: payload }),
  disable: (id: string, reason: string) =>
    request<void>(`${ADMIN}/coupons/${id}/disable`, { method: 'POST', body: { reason } }),
}

export const adminInvoiceApi = {
  list: (query?: Record<string, string | number | undefined>) =>
    requestList<AdminInvoiceItem>(`${ADMIN}/invoices`, { query }),
  markPaid: (id: string, payload: { amount_usd_cents: number; note: string }) =>
    request<void>(`${ADMIN}/invoices/${id}/mark-paid`, { method: 'POST', body: payload }),
  refund: (
    id: string,
    payload: { payment_id: string; amount_usd_cents: number; reason: string; gateway_ref?: string },
  ) => request<void>(`${ADMIN}/invoices/${id}/refund`, { method: 'POST', body: payload }),
}

export type AdminRailStatus = {
  rail: 'fiat' | 'crypto' | string
  provider: string
  env: string
  ready: boolean
  is_sandbox: boolean
  callback_url?: string
}

export type AdminGatewayOverview = {
  provider: string
  env: string
  ready: boolean
  is_sandbox: boolean
  callback_url?: string
  fx_rate?: number
  fx_source?: string
  fiat?: AdminRailStatus
  crypto?: AdminRailStatus
  methods: {
    code: string
    name: string
    category: 'qris' | 'va' | 'ewallet' | 'crypto'
    rail?: 'fiat' | 'crypto'
    currency?: string
    description: string
    fee_idr: number
    fee_by_customer: boolean
    image_url?: string
  }[]
}

export type AdminSandboxCheckoutResult = {
  invoice_number: string
  rail?: 'fiat' | 'crypto' | string
  payable_currency?: string
  total_usd_cents?: number
  fx_rate?: number
  total_idr?: number
  fee_idr?: number
  payment_method?: string
  reference?: string
  payment_url?: string
  va_number?: string
  qr_string?: string
  expires_at?: TimePair
  status: string
}

export type AdminSandboxStatus = {
  rail?: 'fiat' | 'crypto' | string
  order_id: string
  reference?: string
  amount_usd_cents?: number
  amount_idr?: number
  fee_idr?: number
  status: string
  raw_status: string
  status_message?: string
}

export const adminPaymentGatewayApi = {
  overview: (amountUSDCents = 300) =>
    request<AdminGatewayOverview>(`${ADMIN}/payment-gateway/overview`, {
      query: { amount_usd_cents: String(amountUSDCents) },
    }),
  sandboxCheckout: (payload: {
    rail?: 'fiat' | 'crypto'
    amount_usd_cents?: number
    amount_idr?: number
    payment_method: string
    customer_email?: string
    customer_name?: string
  }) =>
    request<AdminSandboxCheckoutResult>(`${ADMIN}/payment-gateway/sandbox-checkout`, {
      method: 'POST',
      body: payload,
    }),
  sandboxStatus: (orderId: string, rail?: 'fiat' | 'crypto') =>
    request<AdminSandboxStatus>(
      `${ADMIN}/payment-gateway/sandbox-status/${encodeURIComponent(orderId)}`,
      rail ? { query: { rail } } : undefined,
    ),
}

export const adminCreditCodeApi = {
  list: (query?: Record<string, string | number | undefined>) =>
    requestList<CreditCodeItem>(`${ADMIN}/credit-codes`, { query }),
  create: (payload: Record<string, unknown>) =>
    request<CreditCodeItem>(`${ADMIN}/credit-codes`, { method: 'POST', body: payload }),
  disable: (id: string, reason: string) =>
    request<void>(`${ADMIN}/credit-codes/${id}/disable`, { method: 'POST', body: { reason } }),
}



/**
 * Panel sinyal admin: daftar sinyal terbit dan telusur perjalanannya.
 *
 * Rentang tanggal wajib agar tabel sinyal tidak dipindai seluruhnya; server
 * memakai bawaan 7 hari bila rentang tidak disebut.
 */
export const adminSignalApi = {
  list: (query: Record<string, string | number | boolean | undefined>) =>
    requestList<AdminSignalItem>(`${ADMIN}/signals`, { query }),
  pairs: (query?: Record<string, string | number | boolean | undefined>) =>
    request<AdminSignalPairOverview[]>(`${ADMIN}/signals/pairs`, { query }),
  trace: (id: string) => request<AdminSignalTrace>(`${ADMIN}/signals/${id}/trace`),
}

export const adminReportApi = {
  revenue: (from?: string, to?: string) =>
    request<RevenueReport>(`${ADMIN}/reports/revenue`, { query: { from, to } }),
  customers: (from?: string, to?: string) =>
    request<CustomerReport>(`${ADMIN}/reports/customers`, { query: { from, to } }),
  coupons: (from?: string, to?: string) =>
    request<CouponReport>(`${ADMIN}/reports/coupons`, { query: { from, to } }),
  operations: (from?: string, to?: string) =>
    request<OperationReport>(`${ADMIN}/reports/operations`, { query: { from, to } }),
  exportUrl: (kind: 'revenue' | 'customers' | 'coupons', from?: string, to?: string) => {
    const params = new URLSearchParams({ kind })
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    return `/api/v1${ADMIN}/reports-export?${params.toString()}`
  },
}

/** Paket publik (tanpa sesi) dan paket khusus pengguna login (selalu terbuka meski invite-only). */
export const publicPlanApi = {
  list: () => request<PublicPlan[]>('/billing/plans'),
  listMine: () => request<PublicPlan[]>('/billing/me/plans'),
}

export type { TimePair }
