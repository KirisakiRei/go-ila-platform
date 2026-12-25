import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  Copy,
  CreditCard,
  Link2,
  MoreHorizontal,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { adminUserApi } from '@/lib/admin-api'
import { formatInvoice, formatUSD } from '@/features/admin/lib/format'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import { AdminTabs, type AdminTabItem } from '@/features/admin/components/AdminTabs'
import { ConfirmReasonModal } from '@/features/admin/components/ConfirmReasonModal'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import {
  AdjustCreditModal,
  ChangeTierModal,
  ModerationModal,
  type ModerationAction,
} from '@/features/admin/user-detail/UserActionModals'
import { UserOverviewTab } from '@/features/admin/user-detail/UserOverviewTab'
import { UserBillingTab } from '@/features/admin/user-detail/UserBillingTab'
import { UserBrokersTab } from '@/features/admin/user-detail/UserBrokersTab'
import { UserWatchlistTab } from '@/features/admin/user-detail/UserWatchlistTab'
import { UserTradingHistoryTab } from '@/features/admin/user-detail/UserTradingHistoryTab'
import { UserActivityTab } from '@/features/admin/user-detail/UserActivityTab'
import { USER_STATUS_LABEL } from '@/features/admin/user-detail/formatters'
import { tierLabelAdmin } from '@/lib/tier'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Skeleton,
  StatusPill,
} from '@/components/ui'

type DetailTab = 'ringkasan' | 'billing' | 'broker' | 'pantau' | 'trading' | 'aktivitas'

const VALID_TABS: readonly DetailTab[] = [
  'ringkasan',
  'billing',
  'broker',
  'pantau',
  'trading',
  'aktivitas',
]

function parseTab(raw: string | null): DetailTab {
  if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
    return raw as DetailTab
  }
  return 'ringkasan'
}

export default function AdminUserDetailPage() {
  const { id = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const { can, canAny } = usePermissions()

  const activeTab = parseTab(searchParams.get('tab'))
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [copiedEmail, setCopiedEmail] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [tierOpen, setTierOpen] = useState(false)
  const [creditOpen, setCreditOpen] = useState(false)
  const [inviteAccessOpen, setInviteAccessOpen] = useState(false)
  const [modAction, setModAction] = useState<ModerationAction | null>(null)
  const [inspectedBrokerID, setInspectedBrokerID] = useState<string | null>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const setTab = (next: DetailTab) => {
    const params = new URLSearchParams(searchParams)
    if (next === 'ringkasan') params.delete('tab')
    else params.set('tab', next)
    setSearchParams(params, { replace: true })
  }

  const detail = useQuery({
    queryKey: ['admin', 'user', id],
    queryFn: () => adminUserApi.detail(id),
  })
  const accounts = useQuery({
    queryKey: ['admin', 'user', id, 'accounts'],
    queryFn: () => adminUserApi.accounts(id),
    enabled: can('account.view'),
  })
  const watchlist = useQuery({
    queryKey: ['admin', 'user', id, 'watchlist'],
    queryFn: () => adminUserApi.watchlist(id),
    enabled: can('account.view'),
  })
  const notes = useQuery({
    queryKey: ['admin', 'user', id, 'notes'],
    queryFn: () => adminUserApi.notes(id),
    enabled: can('user.view'),
  })
  const legal = useQuery({
    queryKey: ['admin', 'user', id, 'legal'],
    queryFn: () => adminUserApi.legal(id),
    enabled: can('user.legal') && activeTab === 'aktivitas',
  })
  const credit = useQuery({
    queryKey: ['admin', 'user', id, 'credit'],
    queryFn: () => adminUserApi.credit(id),
    retry: false,
    enabled: canAny(['billing.view', 'billing.voucher']),
  })

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'user', id] })
    void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
  }

  const quickAction = useMutation({
    mutationFn: async (kind: 'unsuspend' | 'unban') => {
      if (kind === 'unsuspend') return adminUserApi.unsuspend(id)
      return adminUserApi.unban(id)
    },
    onSuccess: (_, kind) => {
      setMenuOpen(false)
      setNotice({
        kind: 'success',
        text: kind === 'unsuspend' ? 'Penangguhan akun dibuka.' : 'Blokir akun dibuka.',
      })
      refreshAll()
    },
    onError: (err) => {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Tindakan gagal dijalankan.',
      })
    },
  })

  const toggleInviteAccess = useMutation({
    mutationFn: ({ enabled, reason }: { enabled: boolean; reason: string }) =>
      adminUserApi.setInviteAccess(id, { enabled, reason }),
    onSuccess: (_, vars) => {
      setInviteAccessOpen(false)
      setNotice({
        kind: 'success',
        text: vars.enabled
          ? 'Akses generator undangan diaktifkan untuk akun ini.'
          : 'Akses generator undangan dinonaktifkan untuk akun ini.',
      })
      refreshAll()
    },
    onError: (err) => {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengubah akses generator undangan.',
      })
    },
  })

  const accountList = accounts.data ?? []
  const inspectedBroker = useMemo(
    () => (inspectedBrokerID ? accountList.find((a) => a.id === inspectedBrokerID) ?? null : null),
    [accountList, inspectedBrokerID],
  )
  const watchlistSummary = useMemo(() => {
    const tfs = watchlist.data?.timeframes ?? []
    const watchSlots = tfs.filter((t) => t.is_watch).length
    const autoSlots = tfs.filter((t) => t.is_watch && t.is_auto).length
    const activePairs = new Set(
      (watchlist.data?.subscriptions ?? []).filter((s) => s.is_active).map((s) => s.symbol),
    ).size
    return { activePairs, watchSlots, autoSlots }
  }, [watchlist.data])

  const onlineBrokers = useMemo(
    () => accountList.filter((a) => a.connector_online || a.connected).length,
    [accountList],
  )

  const tabs: AdminTabItem<DetailTab>[] = useMemo(
    () => [
      { id: 'ringkasan', label: 'Ringkasan' },
      { id: 'billing', label: 'Paket & billing' },
      {
        id: 'broker',
        label: 'Broker & setting',
        badge: accountList.length > 0 ? accountList.length : undefined,
      },
      {
        id: 'pantau',
        label: 'Pantau & auto',
        badge: watchlistSummary.autoSlots > 0 ? `${watchlistSummary.autoSlots} auto` : undefined,
      },
      { id: 'trading', label: 'Riwayat trading' },
      { id: 'aktivitas', label: 'Catatan & legal' },
    ],
    [accountList.length, watchlistSummary.autoSlots],
  )

  if (detail.isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (detail.isError || !detail.data) {
    return (
      <EmptyState
        title="Pengguna tidak ditemukan"
        description="Periksa kembali tautan atau kembali ke daftar pengguna."
        action={
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/pengguna">Kembali ke pengguna</Link>
          </Button>
        }
      />
    )
  }

  const user = detail.data
  const isDeleted = user.status === 'deleted'
  const canModerate = !isDeleted && canAny(['user.suspend', 'user.ban', 'user.delete'])

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(user.email)
      setCopiedEmail(true)
      window.setTimeout(() => setCopiedEmail(false), 1800)
    } catch {
      // Abaikan jika clipboard diblokir browser
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" asChild className="-ml-2">
          <Link to="/admin/pengguna">
            <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Daftar pengguna
          </Link>
        </Button>
        {user.role === 'admin' && can('role.view') && (
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/audit?tab=staf">Kelola role admin</Link>
          </Button>
        )}
      </div>

      <Card>
        <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight text-foreground">
                  {user.name}
                </h1>
                {user.username && (
                  <span className="font-mono text-xs text-muted-foreground">
                    @{user.username}
                  </span>
                )}
                <StatusPill
                  tone={
                    user.status === 'active'
                      ? 'outline'
                      : user.status === 'suspended'
                        ? 'muted'
                        : 'solid'
                  }
                >
                  {USER_STATUS_LABEL[user.status] ?? user.status}
                </StatusPill>
                <Badge variant={user.tier === 'free' ? 'default' : 'solid'}>
                  {tierLabelAdmin(user.tier)}
                </Badge>
                {user.two_factor_enabled && <Badge variant="default">2FA aktif</Badge>}
                {user.telegram_linked && <Badge variant="default">Telegram</Badge>}
                {user.can_generate_invites && <Badge variant="default">Generator Undangan</Badge>}
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <button
                  type="button"
                  onClick={copyEmail}
                  className="inline-flex items-center gap-1 hover:text-foreground"
                  title="Salin email"
                >
                  <span>{user.email}</span>
                  {copiedEmail ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
                {user.phone && <span>· {user.phone}</span>}
                <span>· Daftar {formatInvoice(user.created_at.wib)} WIB</span>
                {user.last_login_at && (
                  <span>· Login {formatInvoice(user.last_login_at.wib)} WIB</span>
                )}
              </div>
            </div>

            {!isDeleted && (
              <div className="flex flex-wrap items-center gap-2">
                {can('user.tier') && (
                  <Button variant="outline" size="sm" onClick={() => setTierOpen(true)}>
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Ubah paket
                  </Button>
                )}
                {can('user.tier') && (
                  <Button
                    variant={user.can_generate_invites ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setInviteAccessOpen(true)}
                  >
                    <Link2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {user.can_generate_invites ? 'Undangan: Aktif' : 'Izinkan Undangan'}
                  </Button>
                )}
                {can('billing.voucher') && (
                  <Button variant="outline" size="sm" onClick={() => setCreditOpen(true)}>
                    <CreditCard className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Atur kredit
                  </Button>
                )}
                {canModerate && (
                  <div ref={menuRef} className="relative">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-expanded={menuOpen}
                      aria-haspopup="menu"
                      onClick={() => setMenuOpen((prev) => !prev)}
                    >
                      <MoreHorizontal className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      Tindakan akun
                    </Button>
                    {menuOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 z-20 mt-1.5 w-48 rounded-lg border border-border bg-card p-1 shadow-lg"
                      >
                        {can('user.suspend') && user.status !== 'suspended' && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center rounded-md px-2.5 py-2 text-left text-xs hover:bg-muted"
                            onClick={() => {
                              setMenuOpen(false)
                              setModAction('suspend')
                            }}
                          >
                            Tangguhkan akun
                          </button>
                        )}
                        {can('user.suspend') && user.status === 'suspended' && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={quickAction.isPending}
                            className="flex w-full items-center rounded-md px-2.5 py-2 text-left text-xs hover:bg-muted"
                            onClick={() => quickAction.mutate('unsuspend')}
                          >
                            Buka penangguhan
                          </button>
                        )}
                        {can('user.ban') && user.status !== 'banned' && user.role !== 'admin' && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center rounded-md px-2.5 py-2 text-left text-xs text-destructive hover:bg-muted"
                            onClick={() => {
                              setMenuOpen(false)
                              setModAction('ban')
                            }}
                          >
                            Blokir akun
                          </button>
                        )}
                        {can('user.ban') && user.status === 'banned' && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={quickAction.isPending}
                            className="flex w-full items-center rounded-md px-2.5 py-2 text-left text-xs hover:bg-muted"
                            onClick={() => quickAction.mutate('unban')}
                          >
                            Buka blokir
                          </button>
                        )}
                        {can('user.delete') && (
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-center rounded-md px-2.5 py-2 text-left text-xs text-destructive hover:bg-muted"
                            onClick={() => {
                              setMenuOpen(false)
                              setModAction('delete')
                            }}
                          >
                            Hapus akun permanen
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {isDeleted && (
            <Alert>
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              Akun ini sudah dihapus dan dianonimkan.
            </Alert>
          )}
          {user.ban_reason && (
            <Alert variant="destructive">
              Alasan blokir/penangguhan: {user.ban_reason}
            </Alert>
          )}
        </CardContent>
      </Card>

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Paket aktif"
          value={tierLabelAdmin(user.tier)}
          detail={
            user.subscription
              ? `Langganan s/d ${formatInvoice(user.subscription.period_end.wib)}`
              : user.tier_expires_at
                ? `Berakhir ${formatInvoice(user.tier_expires_at.wib)}`
                : 'Tanpa masa berakhir'
          }
          onClick={() => setTab('billing')}
        />
        <KpiCard
          label="Akun broker"
          value={`${accountList.length} akun`}
          detail={
            accountList.length > 0
              ? `${onlineBrokers} online · ${accountList.filter((a) => a.is_frozen).length} beku`
              : 'Belum terhubung'
          }
          onClick={() => setTab('broker')}
        />
        <KpiCard
          label="Pantau & auto"
          value={`${watchlistSummary.activePairs} pair`}
          detail={`${watchlistSummary.watchSlots} pantau · ${watchlistSummary.autoSlots} auto-eksekusi`}
          onClick={() => setTab('pantau')}
        />
        <KpiCard
          label="Saldo kredit"
          value={credit.data ? formatUSD(credit.data.balance_usd_cents) : '-'}
          detail={
            credit.data
              ? `${credit.data.history.length} mutasi tercatat`
              : 'Tidak tersedia'
          }
          onClick={() => setTab('billing')}
        />
      </div>

      <AdminTabs
        ariaLabel="Bagian detail pengguna"
        tabs={tabs}
        activeTab={activeTab}
        onChange={setTab}
      >
        {activeTab === 'ringkasan' && (
          <UserOverviewTab
            user={user}
            accounts={accountList}
            notes={notes.data ?? []}
            onInspectBroker={(acc) => {
              setInspectedBrokerID(acc.id)
              setTab('broker')
            }}
            onOpenTab={(next) => setTab(parseTab(next))}
          />
        )}
        {activeTab === 'billing' && (
          <UserBillingTab
            user={user}
            credit={credit.data}
            onOpenChangeTier={() => setTierOpen(true)}
            onOpenAdjustCredit={() => setCreditOpen(true)}
          />
        )}
        {activeTab === 'broker' && (
          <UserBrokersTab
            userID={id}
            accounts={accountList}
            watchlist={watchlist.data}
            selectedAccount={inspectedBroker}
            onSelectAccount={(acc) => setInspectedBrokerID(acc ? acc.id : null)}
            onOpenWatchlist={() => setTab('pantau')}
            onDone={refreshAll}
          />
        )}
        {activeTab === 'pantau' && (
          <UserWatchlistTab
            accounts={accountList}
            watchlist={watchlist.data}
            isLoading={watchlist.isLoading}
          />
        )}
        {activeTab === 'trading' && (
          <UserTradingHistoryTab userID={id} accounts={accountList} />
        )}
        {activeTab === 'aktivitas' && (
          <UserActivityTab
            userID={id}
            notes={notes.data ?? []}
            legal={legal.data ?? []}
            onDone={refreshAll}
          />
        )}
      </AdminTabs>

      <ChangeTierModal
        open={tierOpen}
        user={user}
        onClose={() => setTierOpen(false)}
        onSuccess={(text) => {
          setNotice({ kind: 'success', text })
          refreshAll()
        }}
      />
      <AdjustCreditModal
        open={creditOpen}
        user={user}
        onClose={() => setCreditOpen(false)}
        onSuccess={(text) => {
          setNotice({ kind: 'success', text })
          refreshAll()
        }}
      />
      <ModerationModal
        action={modAction}
        user={user}
        onClose={() => setModAction(null)}
        onSuccess={(text) => {
          setNotice({ kind: 'success', text })
          refreshAll()
        }}
      />
      <ConfirmReasonModal
        open={inviteAccessOpen}
        onClose={() => setInviteAccessOpen(false)}
        onConfirm={(reason) => {
          toggleInviteAccess.mutate({ enabled: !user.can_generate_invites, reason })
        }}
        mode="reason"
        destructive={Boolean(user.can_generate_invites)}
        minReasonLength={3}
        title={
          user.can_generate_invites
            ? `Cabut akses generator undangan ${user.name}?`
            : `Aktifkan generator undangan untuk ${user.name}?`
        }
        description={
          user.can_generate_invites
            ? 'Menu Link Undangan di dashboard web akan langsung disembunyikan. Tautan yang sudah dibuat sebelumnya tetap tercatat di panel admin.'
            : 'Akun ini akan mendapat menu Link Undangan di dashboard web untuk membuat, memantau pemakaian, dan mencabut tautan undangannya sendiri.'
        }
        reasonLabel="Alasan perubahan minimal 3 karakter"
        reasonPlaceholder={
          user.can_generate_invites
            ? 'Contoh: akses undangan sudah tidak dibutuhkan'
            : 'Contoh: akses generator undangan untuk co-founder'
        }
        confirmLabel={user.can_generate_invites ? 'Nonaktifkan akses' : 'Aktifkan akses'}
        pending={toggleInviteAccess.isPending}
      />
    </div>
  )
}

function KpiCard({
  label,
  value,
  detail,
  onClick,
}: {
  label: string
  value: string
  detail: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-start rounded-lg border border-border bg-card px-4 py-3 text-left transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      <span className="mt-1 text-base font-semibold tabular-nums text-foreground">{value}</span>
      <span className="mt-0.5 text-[11px] text-muted-foreground">{detail}</span>
    </button>
  )
}
