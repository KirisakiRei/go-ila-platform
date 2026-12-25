import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Link2, Users } from 'lucide-react'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { ConfirmReasonModal } from '@/features/admin/components/ConfirmReasonModal'
import {
  userInviteApi,
  type CreatedInvite,
  type InviteItem,
} from '@/lib/invite-api'
import { formatDate, formatDateTime } from '@/lib/format'
import { isNativeConnectorApp, publicSiteUrl } from '@/lib/platform'
import { ALL_TIERS, tierLabelAdmin } from '@/lib/tier'
import {
  Alert,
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

type NoticeState = {
  kind: 'success' | 'error'
  text: string
}

/**
 * UserInvitesPage adalah halaman generator tautan undangan khusus untuk akun
 * yang diberi izin oleh admin. Hanya tersedia di versi web.
 */
export default function UserInvitesPage() {
  const { user } = useAuthContext()
  const queryClient = useQueryClient()

  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(20)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<CreatedInvite | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<InviteItem | null>(null)
  const [redemptionTarget, setRedemptionTarget] = useState<InviteItem | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)

  const canAccess = !isNativeConnectorApp() && Boolean(user?.can_generate_invites)

  const { data, isLoading } = useQuery({
    queryKey: ['me', 'invites', status, page, perPage],
    queryFn: () =>
      userInviteApi.list({
        status: status || undefined,
        page,
        per_page: perPage,
      }),
    enabled: canAccess,
  })

  const revoke = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      userInviteApi.revoke(id, reason),
    onSuccess: () => {
      setRevokeTarget(null)
      setNotice({ kind: 'success', text: 'Tautan undangan berhasil dicabut.' })
      void queryClient.invalidateQueries({ queryKey: ['me', 'invites'] })
    },
    onError: (err) => {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal mencabut tautan undangan.',
      })
    },
  })

  if (!canAccess) {
    return <Navigate to="/dashboard" replace />
  }

  const rows = data?.data ?? []
  const meta = data?.meta
  const totalInvites = meta?.total_items ?? meta?.total ?? rows.length
  const totalPages = Math.max(1, meta?.total_pages ?? 1)

  const fullInviteUrl = created ? publicSiteUrl(created.url) : ''
  const durationSummary =
    created && created.tier !== 'free' && created.tier !== 'pioneer'
      ? created.tier_duration_days && created.tier_duration_days > 0
        ? `Aktif ${created.tier_duration_days} hari`
        : 'Permanen'
      : 'Tanpa batas durasi'
  const chatTemplate = created
    ? `Halo,\n\nSilakan daftar ke Imaginary Liquidity memakai tautan undangan berikut:\n${fullInviteUrl}\n\nPaket: ${tierLabelAdmin(created.tier)} · ${durationSummary}\nKuota: ${created.max_uses} akun · Berlaku sampai ${formatDate(created.expires_at)}.`
    : ''

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Link Undangan"
        description="Buat tautan undangan dengan paket dan masa aktif sesuai kebutuhan, pantau pemakaiannya, atau cabut kapan saja."
        actions={
          <Button
            size="sm"
            onClick={() => {
              setNotice(null)
              setCreating(true)
            }}
            className="gap-1.5"
          >
            <Link2 className="h-4 w-4" aria-hidden="true" />
            Buat Undangan
          </Button>
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <div className="flex items-center justify-between gap-3">
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs underline underline-offset-2 opacity-80 hover:opacity-100"
            >
              Tutup
            </button>
          </div>
        </Alert>
      )}

      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div className="flex w-full flex-col gap-1 sm:w-44">
            <Label htmlFor="status-undangan-user">Status</Label>
            <Select
              id="status-undangan-user"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value)
                setPage(1)
              }}
            >
              <option value="">Semua</option>
              <option value="aktif">Aktif</option>
              <option value="habis">Habis</option>
              <option value="kedaluwarsa">Kedaluwarsa</option>
              <option value="dicabut">Dicabut</option>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">
            Total {totalInvites} tautan dibuat dari akun ini
          </p>
        </div>

        {isLoading ? (
          <Skeleton className="h-40 w-full rounded-xl" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="Belum ada tautan undangan"
            description="Buat tautan pertama untuk mengundang anggota baru langsung ke dashboard."
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Kode &amp; Catatan</TableHead>
                  <TableHead>Paket &amp; Durasi</TableHead>
                  <TableHead>Pemakaian</TableHead>
                  <TableHead>Berlaku sampai</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const redemptions = row.redemptions ?? []
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="text-xs">
                        <div className="font-mono font-medium text-foreground">{row.prefix}…</div>
                        {row.email && (
                          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                            Khusus: {row.email}
                          </div>
                        )}
                        {row.note && (
                          <div className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                            {row.note}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        <span className="font-medium uppercase">{tierLabelAdmin(row.tier)}</span>
                        {row.tier !== 'free' && row.tier !== 'pioneer' && (
                          <span className="ml-1.5 text-[11px] text-muted-foreground">
                            ·{' '}
                            {row.tier_duration_days && row.tier_duration_days > 0
                              ? `${row.tier_duration_days} hari`
                              : 'Permanen'}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">
                        <div className="flex items-center gap-2">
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
                              Lihat pemakai
                            </Button>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {formatDate(row.expires_at)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_VARIANT[row.status] ?? 'muted'}>
                          {STATUS_TEXT[row.status] ?? row.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {row.status !== 'dicabut' ? (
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
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Nonaktif</span>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <div className="border-t border-border px-3 py-2">
              <Pagination
                page={meta?.current_page ?? meta?.page ?? page}
                totalPages={totalPages}
                shown={rows.length}
                total={totalInvites}
                unit="undangan"
                pageSize={perPage}
                onPageChange={setPage}
                onPageSizeChange={(next) => {
                  setPerPage(next)
                  setPage(1)
                }}
              />
            </div>
          </>
        )}
      </Card>

      <BuatUndanganUserModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(result) => {
          setCreating(false)
          setCreated(result)
          void queryClient.invalidateQueries({ queryKey: ['me', 'invites'] })
        }}
        onError={(msg) => setNotice({ kind: 'error', text: msg })}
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
        description="Tautan yang dicabut langsung tidak dapat dipakai untuk mendaftar. Akun yang sudah terdaftar sebelumnya tetap aman."
        reasonLabel="Alasan pencabutan minimal 3 karakter"
        reasonPlaceholder="Contoh: tautan sudah tidak diperlukan"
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

      <Modal
        open={Boolean(created)}
        onClose={() => setCreated(null)}
        title="Salin tautan sekarang"
      >
        {created && (
          <div className="flex flex-col gap-3.5">
            <p className="text-xs text-muted-foreground">
              Simpan sekarang. Tautan ini tidak dapat ditampilkan ulang setelah jendela ditutup.
            </p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="user-tautan-undangan">Tautan undangan</Label>
              <div className="flex gap-2">
                <Input
                  id="user-tautan-undangan"
                  readOnly
                  value={fullInviteUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="font-mono text-xs"
                />
                <CopyButton text={fullInviteUrl} label="Salin" />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="user-template-pesan">
                Template pesan untuk Telegram, Discord, atau email
              </Label>
              <textarea
                id="user-template-pesan"
                readOnly
                rows={6}
                value={chatTemplate}
                className="w-full resize-none rounded-md border border-input bg-secondary/30 px-3 py-2 text-xs leading-relaxed text-foreground"
              />
              <div className="flex justify-end">
                <CopyButton text={chatTemplate} label="Salin Pesan" />
              </div>
            </div>
            <p className="border-t border-border/60 pt-2.5 text-[12px] tabular-nums text-muted-foreground">
              Kuota {created.max_uses} akun · Paket {tierLabelAdmin(created.tier)}
              {created.tier !== 'free' && created.tier !== 'pioneer'
                ? ` · ${created.tier_duration_days && created.tier_duration_days > 0 ? `Aktif ${created.tier_duration_days} hari` : 'Tanpa batas durasi'}`
                : ''}{' '}
              · Berlaku sampai {formatDate(created.expires_at)}
            </p>
          </div>
        )}
      </Modal>
    </div>
  )
}

function CopyButton({ text, label = 'Salin' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Abaikan bila clipboard diblokir peramban.
    }
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => void handleCopy()}
      className="gap-1.5 transition-transform active:scale-[0.97]"
    >
      {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      {copied ? 'Tersalin' : label}
    </Button>
  )
}

function BuatUndanganUserModal({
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

  const createMutation = useMutation({
    mutationFn: () => {
      const kuota = Number.parseInt(maxUses, 10)
      const masaHari = Math.max(1, Math.min(365, Number.parseInt(hari, 10) || 7))
      const parsedDuration = durationDisabled
        ? 0
        : Math.max(0, Math.min(365, Number.parseInt(tierDurationDays, 10) || 0))
      const expires = new Date(Date.now() + masaHari * 24 * 60 * 60 * 1000).toISOString()
      return userInviteApi.create({
        tier,
        tier_duration_days: parsedDuration,
        max_uses: Number.isFinite(kuota) && kuota > 0 ? kuota : 1,
        expires_at: expires,
        email: email.trim() || undefined,
        note: note.trim() || undefined,
      })
    },
    onSuccess: (res) => {
      setEmail('')
      setNote('')
      onCreated(res)
    },
    onError: (err) => {
      onError(err instanceof Error ? err.message : 'Gagal membuat undangan.')
    },
  })

  return (
    <Modal open={open} onClose={onClose} title="Buat undangan">
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="user-tier-undangan">Tier akun</Label>
            <Select
              id="user-tier-undangan"
              value={tier}
              onChange={(e) => setTier(e.target.value)}
            >
              {ALL_TIERS.map((t) => (
                <option key={t} value={t}>
                  {tierLabelAdmin(t)}
                  {t === 'pioneer' ? ' · Undangan Khusus' : ''}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="user-durasi-tier">Durasi aktif tier dalam hari</Label>
            <Input
              id="user-durasi-tier"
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
            <Label htmlFor="user-kuota-undangan">Kuota akun</Label>
            <Input
              id="user-kuota-undangan"
              type="number"
              min={1}
              max={10000}
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="user-hari-undangan">Masa berlaku tautan dalam hari</Label>
            <Input
              id="user-hari-undangan"
              type="number"
              min={1}
              max={365}
              value={hari}
              onChange={(e) => setHari(e.target.value)}
            />
          </div>
          <div className="col-span-2 flex flex-col gap-1">
            <Label htmlFor="user-email-undangan">Khusus email, opsional</Label>
            <Input
              id="user-email-undangan"
              type="email"
              placeholder="Kosongkan agar berlaku untuk siapa saja"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {durationDisabled
            ? 'Tier Free dan Pioneer tidak memakai batas durasi.'
            : 'Isi 30 untuk 30 hari aktif lalu otomatis turun ke Free saat habis. Isi 0 untuk permanen tanpa masa berakhir.'}
        </p>
        <div className="flex flex-col gap-1">
          <Label htmlFor="user-catatan-undangan">Catatan, opsional</Label>
          <Input
            id="user-catatan-undangan"
            placeholder="Contoh: undangan relasi batch Januari"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" type="button" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            isLoading={createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            Buat Tautan
          </Button>
        </div>
      </div>
    </Modal>
  )
}
