import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, Copy, Link2, MailCheck, Users } from 'lucide-react'
import {
  inviteApi,
  inviteRequestApi,
  type ApprovedInviteRequestResult,
  type CreatedInvite,
  type InviteItem,
  type InviteRequestItem,
} from '@/lib/invite-api'
import { Can } from '@/features/admin/components/Can'
import { AdminTabs } from '@/features/admin/components/AdminTabs'
import { ConfirmReasonModal } from '@/features/admin/components/ConfirmReasonModal'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { formatDate, formatDateTime } from '@/lib/format'
import { publicSiteUrl } from '@/lib/platform'
import { ALL_TIERS, tierLabelAdmin } from '@/lib/tier'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Modal,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'

const STATUS_VARIANT: Record<string, 'muted' | 'outline' | 'solid'> = {
  aktif: 'solid',
  habis: 'outline',
  kedaluwarsa: 'muted',
  dicabut: 'muted',
}

const STATUS_TEXT: Record<string, string> = {
  aktif: 'Aktif',
  habis: 'Habis',
  kedaluwarsa: 'Kedaluwarsa',
  dicabut: 'Dicabut',
}

const REQ_STATUS_VARIANT: Record<string, 'muted' | 'outline' | 'solid'> = {
  pending: 'solid',
  approved: 'outline',
  rejected: 'muted',
}

const REQ_STATUS_TEXT: Record<string, string> = {
  pending: 'Menunggu',
  approved: 'Disetujui',
  rejected: 'Ditolak',
}

type CreatedModalState = {
  invite: CreatedInvite
  recipientName?: string
  emailQueued?: boolean
}

/**
 * AdminInvitesPage mengelola permohonan akses masuk dan tautan undangan komunitas.
 *
 * Kode mentah hanya tampil SEKALI saat dibuat: backend hanya menyimpan hash-nya,
 * sehingga daftar tidak bisa menampilkan ulang tautan yang sudah ada. Bila
 * tautan hilang, admin membuat yang baru.
 */
export default function AdminInvitesPage() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const tab: 'permohonan' | 'tautan' = rawTab === 'tautan' || rawTab === 'invites' ? 'tautan' : 'permohonan'

  const setTab = (next: 'permohonan' | 'tautan') => {
    const updated = new URLSearchParams(searchParams)
    updated.set('tab', next)
    setSearchParams(updated, { replace: true })
  }

  const [status, setStatus] = useState('')
  const [invitePage, setInvitePage] = useState(1)
  const [invitePerPage, setInvitePerPage] = useState(20)
  const [reqStatus, setReqStatus] = useState<'pending' | 'approved' | 'rejected' | ''>('pending')
  const [creating, setCreating] = useState(false)
  const [approving, setApproving] = useState<InviteRequestItem | null>(null)
  const [rejectTarget, setRejectTarget] = useState<InviteRequestItem | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<InviteItem | null>(null)
  const [redemptionTarget, setRedemptionTarget] = useState<InviteItem | null>(null)
  const [created, setCreated] = useState<CreatedModalState | null>(null)
  const [notice, setNotice] = useState<AdminNotice | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'invites', status, invitePage, invitePerPage],
    queryFn: () =>
      inviteApi.list({
        status: status || undefined,
        page: invitePage,
        per_page: invitePerPage,
      }),
  })

  const requestsQuery = useQuery({
    queryKey: ['admin', 'invite-requests', reqStatus],
    queryFn: () => inviteRequestApi.list({ status: reqStatus || undefined, per_page: 50 }),
  })

  const rows = data?.data ?? []
  const meta = data?.meta
  const totalInvites = meta?.total_items ?? meta?.total ?? rows.length
  const totalInvitePages = Math.max(1, meta?.total_pages ?? 1)
  const requestRows = requestsQuery.data?.items ?? []
  const pendingCount = requestsQuery.data?.pending_count ?? 0

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'invites'] })
    void queryClient.invalidateQueries({ queryKey: ['admin', 'invite-requests'] })
  }

  const revoke = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => inviteApi.revoke(id, reason),
    onSuccess: () => {
      setRevokeTarget(null)
      setNotice({ kind: 'success', text: 'Tautan undangan dicabut.' })
      invalidate()
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mencabut undangan.',
      }),
  })

  const rejectRequest = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      inviteRequestApi.reject(id, reason),
    onSuccess: () => {
      setRejectTarget(null)
      setNotice({ kind: 'success', text: 'Permohonan akses ditolak.' })
      invalidate()
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal menolak permohonan.',
      }),
  })

  const fullInviteUrl = created ? publicSiteUrl(created.invite.url) : ''
  const chatTemplate = created
    ? `Halo${created.recipientName ? ` ${created.recipientName}` : ''},\n\nPermohonan akses Anda ke Imaginary Liquidity telah disetujui. Silakan daftar memakai tautan undangan pribadi berikut:\n${fullInviteUrl}\n\nTautan berlaku 1x pakai sampai ${formatDate(created.invite.expires_at)}.`
    : ''

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Undangan"
        description="Tinjau permohonan akses masuk dan kelola tautan undangan selama platform invite only."
        actions={
          <Can permission="user.edit">
            <Button size="sm" onClick={() => setCreating(true)} className="gap-1.5">
              <Link2 className="h-4 w-4" />
              Buat Undangan
            </Button>
          </Can>
        }
      />
      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      <AdminTabs
        ariaLabel="Tab undangan"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          {
            id: 'permohonan',
            label: 'Permintaan Masuk',
            badge:
              pendingCount > 0 ? (
                <Badge variant="solid" className="px-1.5 py-0 tabular-nums">
                  {pendingCount}
                </Badge>
              ) : undefined,
          },
          { id: 'tautan', label: 'Tautan Undangan' },
        ]}
      >
        {tab === 'permohonan' ? (
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-end gap-3">
              <div className="flex w-full flex-col gap-1 sm:w-44">
                <Label htmlFor="status-permohonan">Status permohonan</Label>
                <Select
                  id="status-permohonan"
                  value={reqStatus}
                  onChange={(e) =>
                    setReqStatus(e.target.value as 'pending' | 'approved' | 'rejected' | '')
                  }
                >
                  <option value="pending">Menunggu</option>
                  <option value="approved">Disetujui</option>
                  <option value="rejected">Ditolak</option>
                  <option value="">Semua</option>
                </Select>
              </div>
            </div>

          {requestsQuery.isLoading ? (
            <Skeleton className="h-40 w-full rounded-xl" />
          ) : requestRows.length === 0 ? (
            <EmptyState
              title="Belum ada permohonan"
              description="Permohonan akses yang dikirim dari beranda publik akan masuk ke sini."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pemohon</TableHead>
                  <TableHead>Kontak</TableHead>
                  <TableHead>Catatan</TableHead>
                  <TableHead>Masuk</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {requestRows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <p className="text-xs font-medium text-foreground">{row.name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{row.email}</p>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {row.contact || '—'}
                    </TableCell>
                    <TableCell className="max-w-xs text-xs text-muted-foreground">
                      <span className="line-clamp-2">{row.note || '—'}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatDateTime(row.created_at)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={REQ_STATUS_VARIANT[row.status] ?? 'muted'}>
                        {REQ_STATUS_TEXT[row.status] ?? row.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {row.status === 'pending' ? (
                        <Can permission="user.edit">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              size="sm"
                              onClick={() => {
                                setNotice(null)
                                setApproving(row)
                              }}
                            >
                              Setujui
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={rejectRequest.isPending}
                              onClick={() => {
                                setNotice(null)
                                setRejectTarget(row)
                              }}
                            >
                              Tolak
                            </Button>
                          </div>
                        </Can>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">
                          {row.review_note || 'Selesai'}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      ) : (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <div className="flex w-full flex-col gap-1 sm:w-44">
              <Label htmlFor="status-undangan">Status</Label>
              <Select
                id="status-undangan"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value)
                  setInvitePage(1)
                }}
              >
                <option value="">Semua</option>
                <option value="aktif">Aktif</option>
                <option value="habis">Habis</option>
                <option value="kedaluwarsa">Kedaluwarsa</option>
                <option value="dicabut">Dicabut</option>
              </Select>
            </div>
          </div>

          {isLoading ? (
            <Skeleton className="h-40 w-full rounded-xl" />
          ) : rows.length === 0 ? (
            <EmptyState
              title="Belum ada undangan"
              description="Buat tautan pertama untuk mengundang anggota komunitas."
            />
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Kode</TableHead>
                    <TableHead>Pembuat</TableHead>
                    <TableHead>Tier</TableHead>
                    <TableHead>Kuota</TableHead>
                    <TableHead>Berlaku s.d.</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => {
                    const redemptions = row.redemptions ?? []
                    return (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">
                        <div>
                          {row.prefix}…
                          {row.email && (
                            <span className="ml-1 text-[11px] text-muted-foreground">
                              · {row.email}
                            </span>
                          )}
                        </div>
                        {row.note && (
                          <div className="mt-0.5 font-sans text-[11px] text-muted-foreground">
                            {row.note}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {row.created_by_name || row.created_by_email ? (
                          <div>
                            <div className="font-medium text-foreground">
                              {row.created_by_name || '—'}
                            </div>
                            {row.created_by_email && (
                              <div className="font-mono text-[11px] text-muted-foreground">
                                {row.created_by_email}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        <span className="uppercase">{tierLabelAdmin(row.tier)}</span>
                        {row.tier !== 'free' && row.tier !== 'pioneer' && (
                          <span className="ml-1.5 text-[11px] text-muted-foreground">
                            · {row.tier_duration_days && row.tier_duration_days > 0 ? `${row.tier_duration_days} hari` : 'Permanen'}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">
                        <div className="flex items-center gap-1.5">
                          <span>
                            {row.used_count}/{row.max_uses}
                          </span>
                          {redemptions.length > 0 && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => setRedemptionTarget(row)}
                            >
                              <Users className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              Pemakai
                            </Button>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">{formatDate(row.expires_at)}</TableCell>
                      <TableCell>
                        <Badge variant={STATUS_VARIANT[row.status] ?? 'muted'}>
                          {STATUS_TEXT[row.status] ?? row.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {row.status !== 'dicabut' && (
                          <Can permission="user.edit">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setNotice(null)
                                setRevokeTarget(row)
                              }}
                            >
                              Cabut
                            </Button>
                          </Can>
                        )}
                      </TableCell>
                    </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
              <div className="border-t border-border px-3 py-2">
                <Pagination
                  page={meta?.current_page ?? meta?.page ?? invitePage}
                  totalPages={totalInvitePages}
                  shown={rows.length}
                  total={totalInvites}
                  unit="undangan"
                  pageSize={invitePerPage}
                  onPageChange={setInvitePage}
                  onPageSizeChange={(next) => {
                    setInvitePerPage(next)
                    setInvitePage(1)
                  }}
                />
              </div>
            </>
          )}
        </Card>
      )}
      </AdminTabs>

      <ConfirmReasonModal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        onConfirm={(reason) => {
          if (!rejectTarget) return
          rejectRequest.mutate({ id: rejectTarget.id, reason })
        }}
        mode="reason"
        destructive
        minReasonLength={0}
        title={rejectTarget ? `Tolak permohonan ${rejectTarget.name}?` : 'Tolak permohonan?'}
        description="Permohonan akan ditandai ditolak. Catatan internal tidak dikirimkan ke pemohon."
        reasonLabel="Catatan penolakan internal (opsional)"
        reasonPlaceholder="Contoh: data pemohon belum lengkap atau duplikat"
        confirmLabel="Tolak permohonan"
        pending={rejectRequest.isPending}
      />

      <ConfirmReasonModal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        onConfirm={(reason) => {
          if (!revokeTarget) return
          revoke.mutate({ id: revokeTarget.id, reason })
        }}
        mode="reason"
        destructive
        minReasonLength={3}
        title={revokeTarget ? `Cabut undangan ${revokeTarget.prefix}…?` : 'Cabut undangan?'}
        description="Tautan undangan yang dicabut langsung tidak bisa digunakan untuk mendaftar."
        reasonLabel="Alasan pencabutan (minimal 3 karakter)"
        reasonPlaceholder="Contoh: tautan terkirim ke alamat salah"
        confirmLabel="Cabut undangan"
        pending={revoke.isPending}
      />

      <Modal
        open={Boolean(redemptionTarget)}
        onClose={() => setRedemptionTarget(null)}
        title={
          redemptionTarget
            ? `Pemakai tautan ${redemptionTarget.prefix}…`
            : 'Riwayat pemakaian tautan'
        }
      >
        {redemptionTarget && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">
              Terpakai {redemptionTarget.used_count} dari {redemptionTarget.max_uses} kuota.
              {redemptionTarget.created_by_name
                ? ` Dibuat oleh ${redemptionTarget.created_by_name}.`
                : ''}
            </p>
            {(redemptionTarget.redemptions ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada catatan pemakaian.</p>
            ) : (
              <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {(redemptionTarget.redemptions ?? []).map((rd) => (
                  <div
                    key={`${rd.user_id}-${rd.used_at}`}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <span className="truncate font-mono text-foreground">
                      {rd.email || rd.user_id}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {formatDateTime(rd.used_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <BuatUndanganModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(result) => {
          setCreating(false)
          setCreated({ invite: result })
          invalidate()
        }}
        onError={(msg) => setNotice({ kind: 'error', text: msg })}
      />

      <SetujuiPermohonanModal
        item={approving}
        onClose={() => setApproving(null)}
        onApproved={(result) => {
          setApproving(null)
          setCreated({
            invite: result.invite,
            recipientName: result.request.name,
            emailQueued: result.email_queued,
          })
          invalidate()
        }}
        onError={(msg) => setNotice({ kind: 'error', text: msg })}
      />

      {/* Kode hanya bisa dilihat sekarang. Peringatan ini bagian dari desain. */}
      <Modal
        open={Boolean(created)}
        onClose={() => setCreated(null)}
        title="Salin tautan sekarang"
      >
        {created && (
          <div className="flex flex-col gap-3.5">
            {created.emailQueued === true && (
              <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                <MailCheck className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Email undangan sedang dikirim ke {created.invite.email}.</span>
              </div>
            )}
            {created.emailQueued === false && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Pengiriman email otomatis nonaktif. Kirim tautan atau pesan di bawah secara
                  manual ke {created.invite.email}.
                </span>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Simpan sekarang. Tautan ini tidak dapat ditampilkan ulang setelah jendela ditutup.
            </p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tautan-undangan">Tautan undangan</Label>
              <div className="flex gap-2">
                <Input
                  id="tautan-undangan"
                  readOnly
                  value={fullInviteUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="font-mono text-xs"
                />
                <TombolSalin teks={fullInviteUrl} label="Salin" />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="template-pesan">
                Template pesan untuk Telegram, Discord, atau email
              </Label>
              <textarea
                id="template-pesan"
                readOnly
                rows={6}
                value={chatTemplate}
                className="w-full resize-none rounded-md border border-input bg-secondary/30 px-3 py-2 text-xs leading-relaxed text-foreground"
              />
              <div className="flex justify-end">
                <TombolSalin teks={chatTemplate} label="Salin Pesan" />
              </div>
            </div>
            <p className="border-t border-border/60 pt-2.5 text-[12px] tabular-nums text-muted-foreground">
              Kuota {created.invite.max_uses} akun · Paket {tierLabelAdmin(created.invite.tier)}
              {created.invite.tier !== 'free' && created.invite.tier !== 'pioneer'
                ? ` · ${created.invite.tier_duration_days && created.invite.tier_duration_days > 0 ? `Aktif ${created.invite.tier_duration_days} hari` : 'Tanpa batas durasi'}`
                : ''}{' '}
              · Berlaku sampai {formatDate(created.invite.expires_at)}
            </p>
          </div>
        )}
      </Modal>
    </div>
  )
}

/** TombolSalin menyalin teks dan memberi tanda sesaat bahwa itu berhasil. */
function TombolSalin({ teks, label = 'Salin' }: { teks: string; label?: string }) {
  const [tersalin, setTersalin] = useState(false)
  async function salin() {
    try {
      await navigator.clipboard.writeText(teks)
      setTersalin(true)
      window.setTimeout(() => setTersalin(false), 2000)
    } catch {
      // Klipboard bisa ditolak browser; isian tetap bisa dipilih manual.
    }
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => void salin()}
      className="gap-1.5 transition-transform active:scale-[0.97]"
    >
      {tersalin ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      {tersalin ? 'Tersalin' : label}
    </Button>
  )
}

/** SetujuiPermohonanModal menentukan tier & masa berlaku sebelum membuat undangan terkunci email. */
function SetujuiPermohonanModal({
  item,
  onClose,
  onApproved,
  onError,
}: {
  item: InviteRequestItem | null
  onClose: () => void
  onApproved: (result: ApprovedInviteRequestResult) => void
  onError: (msg: string) => void
}) {
  const [tier, setTier] = useState('plus')
  const [tierDurationDays, setTierDurationDays] = useState('30')
  const [expiresDays, setExpiresDays] = useState('7')
  const [note, setNote] = useState('')
  const durationDisabled = tier === 'free' || tier === 'pioneer'

  const approve = useMutation({
    mutationFn: () => {
      if (!item) return Promise.reject(new Error('Permohonan tidak ditemukan'))
      const parsedDuration = durationDisabled
        ? 0
        : Math.max(0, Math.min(365, Number.parseInt(tierDurationDays, 10) || 0))
      return inviteRequestApi.approve(item.id, {
        tier,
        tier_duration_days: parsedDuration,
        expires_days: Math.max(1, Number(expiresDays) || 7),
        note: note.trim() || undefined,
      })
    },
    onSuccess: (res) => {
      setNote('')
      onApproved(res)
    },
    onError: (err) => onError(err instanceof Error ? err.message : 'Gagal menyetujui permohonan.'),
  })

  return (
    <Modal open={Boolean(item)} onClose={onClose} title="Setujui & buat tautan undangan">
      {item && (
        <div className="flex flex-col gap-3">
          <div className="rounded-lg border border-border bg-secondary/30 p-3 text-xs">
            <p className="font-semibold text-foreground">{item.name}</p>
            <p className="font-mono text-muted-foreground">{item.email}</p>
            {item.contact && <p className="mt-1 text-muted-foreground">Kontak: {item.contact}</p>}
            {item.note && <p className="mt-1 text-muted-foreground">Catatan: {item.note}</p>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="approve-tier">Tier akun</Label>
              <Select
                id="approve-tier"
                value={tier}
                onChange={(e) => setTier(e.target.value)}
              >
                {ALL_TIERS.map((t) => (
                  <option key={t} value={t}>
                    {tierLabelAdmin(t)}
                    {t === 'pioneer' ? ' (Undangan Khusus)' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="approve-tier-duration">Durasi aktif tier (hari)</Label>
              <Input
                id="approve-tier-duration"
                type="number"
                min={0}
                max={365}
                disabled={durationDisabled}
                placeholder="0 = permanen"
                value={durationDisabled ? '0' : tierDurationDays}
                onChange={(e) => setTierDurationDays(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="approve-days">Masa berlaku tautan (hari)</Label>
              <Input
                id="approve-days"
                type="number"
                min={1}
                max={365}
                value={expiresDays}
                onChange={(e) => setExpiresDays(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="approve-note">Catatan internal (opsional)</Label>
              <Input
                id="approve-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Kosong = nama pemohon"
              />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {durationDisabled
              ? 'Tier Free/Pioneer tidak memakai batas durasi.'
              : 'Isi 30 untuk 1 bulan aktif (otomatis turun ke Free saat habis agar user berlangganan). Isi 0 untuk tanpa batas.'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Tautan akan dikunci 1× pakai khusus untuk <span className="font-mono">{item.email}</span>{' '}
            dan otomatis masuk antrean email bila SMTP server aktif.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={onClose}>
              Batal
            </Button>
            <Button type="button" isLoading={approve.isPending} onClick={() => approve.mutate()}>
              Setujui &amp; Buat Tautan
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}

/** BuatUndanganModal mengumpulkan kuota, masa berlaku, tier, dan alamat tujuan. */
function BuatUndanganModal({
  open,
  onClose,
  onCreated,
  onError,
}: {
  open: boolean
  onClose: () => void
  onCreated: (result: CreatedInvite) => void
  onError: (pesan: string) => void
}) {
  const [tier, setTier] = useState('plus')
  const [tierDurationDays, setTierDurationDays] = useState('30')
  const [maxUses, setMaxUses] = useState('1')
  const [hari, setHari] = useState('7')
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const durationDisabled = tier === 'free' || tier === 'pioneer'

  const buat = useMutation({
    mutationFn: () => {
      const kuota = Number.parseInt(maxUses, 10)
      const masaHari = Number.parseInt(hari, 10)
      const parsedDuration = durationDisabled
        ? 0
        : Math.max(0, Math.min(365, Number.parseInt(tierDurationDays, 10) || 0))
      const expires = new Date(Date.now() + masaHari * 24 * 60 * 60 * 1000).toISOString()
      return inviteApi.create({
        tier,
        tier_duration_days: parsedDuration,
        max_uses: Number.isFinite(kuota) ? kuota : 1,
        expires_at: expires,
        email: email.trim() || undefined,
        note: note.trim() || undefined,
      })
    },
    onSuccess: onCreated,
    onError: (err) => {
      const pesan = err instanceof Error ? err.message : 'Gagal membuat undangan.'
      onError(pesan)
    },
  })

  return (
    <Modal open={open} onClose={onClose} title="Buat undangan">
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="tier-undangan">Tier akun</Label>
            <Select id="tier-undangan" value={tier} onChange={(e) => setTier(e.target.value)}>
              {ALL_TIERS.map((t) => (
                <option key={t} value={t}>
                  {tierLabelAdmin(t)}
                  {t === 'pioneer' ? ' (Undangan Khusus)' : ''}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="durasi-tier-undangan">Durasi aktif tier (hari)</Label>
            <Input
              id="durasi-tier-undangan"
              type="number"
              min={0}
              max={365}
              disabled={durationDisabled}
              placeholder="0 = permanen"
              value={durationDisabled ? '0' : tierDurationDays}
              onChange={(e) => setTierDurationDays(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="kuota-undangan">Kuota akun</Label>
            <Input
              id="kuota-undangan"
              type="number"
              min={1}
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="hari-undangan">Masa berlaku tautan (hari)</Label>
            <Input
              id="hari-undangan"
              type="number"
              min={1}
              max={365}
              value={hari}
              onChange={(e) => setHari(e.target.value)}
            />
          </div>
          <div className="col-span-2 flex flex-col gap-1">
            <Label htmlFor="email-undangan">Khusus surel (opsional)</Label>
            <Input
              id="email-undangan"
              type="email"
              placeholder="kosong = siapa pun"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {durationDisabled
            ? 'Tier Free/Pioneer tidak memakai batas durasi.'
            : 'Durasi tier dihitung sejak akun mendaftar (mis. 30 hari → otomatis turun ke Free saat habis agar user berlangganan). Isi 0 untuk tanpa batas.'}
        </p>
        <div className="flex flex-col gap-1">
          <Label htmlFor="catatan-undangan">Catatan (opsional)</Label>
          <Input
            id="catatan-undangan"
            placeholder="misal: kelas batch Januari"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} type="button">
            Batal
          </Button>
          <Button onClick={() => buat.mutate()} isLoading={buat.isPending} type="button">
            Buat tautan
          </Button>
        </div>
      </div>
    </Modal>
  )
}
