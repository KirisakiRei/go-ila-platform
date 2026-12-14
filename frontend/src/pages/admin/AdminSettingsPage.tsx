import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Lock, Wrench } from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  Skeleton,
  Switch,
} from '@/components/ui'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { adminSystemApi } from '@/lib/system-api'
import type { SettingRow } from '@/types/system'

const ILA3_FLAG_KEY = 'ILA3_UNDER_DEVELOPMENT'
const INVITE_ONLY_FLAG_KEY = 'INVITE_ONLY'

/**
 * AdminSettingsPage mengatur flag operasional.
 *
 * Tabel ini murni override: baris yang dihapus membuat nilai environment
 * berlaku kembali. Setiap perubahan wajib menyebut alasan dan mengetik ulang
 * nama flag, karena flag di sini menyentuh jalur eksekusi (plans/11 I3–I4).
 */
export default function AdminSettingsPage() {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [editing, setEditing] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'system', 'settings'],
    queryFn: adminSystemApi.settings,
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'system'] })
    void queryClient.invalidateQueries({ queryKey: ['public', 'status'] })
    void queryClient.invalidateQueries({ queryKey: ['strategies'] })
    void queryClient.invalidateQueries({ queryKey: ['billing', 'plans'] })
    void queryClient.invalidateQueries({ queryKey: ['admin', 'plans'] })
  }

  const save = useMutation({
    mutationFn: (payload: { key: string; value: string; reason: string; confirm: string }) =>
      adminSystemApi.updateSetting(payload.key, payload),
    onSuccess: () => {
      setNotice({ kind: 'success', text: 'Flag diperbarui. Nilai berlaku paling lama 10 detik.' })
      setEditing(null)
      invalidate()
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal menyimpan flag.',
      }),
  })

  const reset = useMutation({
    mutationFn: (payload: { key: string; reason: string; confirm: string }) =>
      adminSystemApi.resetSetting(payload.key, payload),
    onSuccess: () => {
      setNotice({ kind: 'success', text: 'Flag dikembalikan ke nilai bawaan (environment).' })
      setEditing(null)
      invalidate()
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal mengembalikan flag.',
      }),
  })

  const rows: SettingRow[] = data ?? []
  const inviteOnlyRow = rows.find((row) => row.key === INVITE_ONLY_FLAG_KEY) ?? null
  const ila3Row = rows.find((row) => row.key === ILA3_FLAG_KEY) ?? null
  const otherRows = rows.filter((row) => row.key !== ILA3_FLAG_KEY && row.key !== INVITE_ONLY_FLAG_KEY)
  return (
    <>
      <PageHeader
        title="Pengaturan Sistem"
        description="Perubahan berlaku untuk seluruh pengguna platform. Nilai dari database menimpa konfigurasi bawaan."
      />
      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {inviteOnlyRow && (
        <InviteOnlyToggleCard
          row={inviteOnlyRow}
          busy={save.isPending || reset.isPending}
          onConfirm={(nextVal, reason) =>
            save.mutate({
              key: INVITE_ONLY_FLAG_KEY,
              value: nextVal ? 'true' : 'false',
              reason,
              confirm: INVITE_ONLY_FLAG_KEY,
            })
          }
        />
      )}
      {ila3Row && (
        <Ila3UnderDevToggleCard
          row={ila3Row}
          busy={save.isPending || reset.isPending}
          onConfirm={(nextVal, reason) =>
            save.mutate({
              key: ILA3_FLAG_KEY,
              value: nextVal ? 'true' : 'false',
              reason,
              confirm: ILA3_FLAG_KEY,
            })
          }
        />
      )}
      <Alert variant="warning">
        Mengubah flag saat pasar berjalan memengaruhi sinyal berikutnya. Posisi yang sudah terbuka tidak
        tersentuh: batas harian dan berhenti-setelah-menang hanya menahan entry baru.
      </Alert>
      {isLoading && (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      )}
      {!isLoading && rows.length === 0 && (
        <EmptyState title="Belum ada flag" description="Katalog flag kosong pada build ini." />
      )}
      <div className="space-y-3">
        {otherRows.map((row) => (
          <Card key={row.key}>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">{row.label}</CardTitle>
                  <CardDescription className="mt-1 text-xs">{row.help}</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {row.danger && <Badge variant="solid">Berisiko</Badge>}
                  <Badge variant={row.source === 'database' ? 'outline' : 'default'}>
                    {row.source === 'database' ? 'Dari database' : 'Bawaan env'}
                  </Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-baseline gap-2">
                  <code className="text-[11px] uppercase tracking-wider text-muted-foreground">{row.key}</code>
                  <span className="text-lg font-semibold tabular-nums">{row.value}</span>
                </div>
                <Button size="sm" variant="outline" onClick={() => setEditing(editing === row.key ? null : row.key)}>
                  {editing === row.key ? 'Tutup' : 'Ubah'}
                </Button>
              </div>

              {editing === row.key && (
                <FlagForm
                  row={row}
                  busy={save.isPending || reset.isPending}
                  onSubmit={(value, reason, confirm) => save.mutate({ key: row.key, value, reason, confirm })}
                  onReset={(reason, confirm) => reset.mutate({ key: row.key, reason, confirm })}
                />
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  )
}

function InviteOnlyToggleCard({
  row,
  busy,
  onConfirm,
}: {
  row: SettingRow
  busy: boolean
  onConfirm: (nextVal: boolean, reason: string) => void
}) {
  const isInviteOnly = row.value === 'true'
  const [pendingNext, setPendingNext] = useState<boolean | null>(null)
  const [reason, setReason] = useState('')

  const handleToggle = (checked: boolean) => {
    setPendingNext(checked)
    setReason(
      checked
        ? 'Mengaktifkan kembali mode Invite-Only untuk menutup pendaftaran dan pricing publik'
        : 'Membuka pendaftaran mandiri dan halaman pricing publik untuk umum',
    )
  }

  return (
    <Card className="mb-4 border-foreground/20">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/70 text-foreground">
              <Lock className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-sm">Mode Undangan &amp; Pricing Publik</CardTitle>
                <Badge variant={isInviteOnly ? 'solid' : 'outline'}>
                  {isInviteOnly ? 'Invite-Only Aktif' : 'Publik Terbuka'}
                </Badge>
                <Badge variant={row.source === 'database' ? 'outline' : 'muted'}>
                  {row.source === 'database' ? 'Dari database' : 'Bawaan env'}
                </Badge>
              </div>
              <CardDescription className="mt-1 text-xs leading-relaxed">
                {isInviteOnly
                  ? 'Landing page harga dan pendaftaran mandiri sedang ditutup. Akun baru hanya lewat Undangan Admin; user login (Free, Basic, Plus) tetap bisa membuka halaman Langganan.'
                  : 'Landing page harga, promo voucher publik, dan pendaftaran mandiri terbuka untuk umum (dilindungi Cloudflare Turnstile).'}
              </CardDescription>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-xs font-medium text-muted-foreground">
              {isInviteOnly ? 'Invite-Only' : 'Publik'}
            </span>
            <Switch
              checked={pendingNext ?? isInviteOnly}
              disabled={busy}
              aria-label="Toggle mode invite-only"
              onCheckedChange={handleToggle}
            />
          </div>
        </div>
      </CardHeader>

      {pendingNext !== null && pendingNext !== isInviteOnly && (
        <CardContent className="border-t border-border pt-3 space-y-3">
          <p className="text-xs text-foreground">
            {pendingNext
              ? 'Aktifkan Mode Invite-Only? Pendaftaran publik dan halaman harga di landing page akan segera disembunyikan.'
              : 'Buka Mode Publik? Pengunjung landing page dapat melihat harga/promo dan mendaftar mandiri lewat Turnstile.'}
          </p>
          <div className="space-y-1">
            <Label htmlFor="invite-only-reason" className="text-xs">
              Alasan perubahan (minimal 10 karakter, tercatat di audit log)
            </Label>
            <Input
              id="invite-only-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Contoh: Buka promo Januari dan pendaftaran publik"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || reason.trim().length < 10}
              isLoading={busy}
              onClick={() => {
                onConfirm(pendingNext, reason.trim())
                setPendingNext(null)
              }}
            >
              {pendingNext ? 'Aktifkan Invite-Only' : 'Buka Pricing & Daftar Publik'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setPendingNext(null)}
            >
              Batal
            </Button>
          </div>
        </CardContent>
      )}
    </Card>
  )
}

function Ila3UnderDevToggleCard({
  row,
  busy,
  onConfirm,
}: {
  row: SettingRow
  busy: boolean
  onConfirm: (nextUnderDev: boolean, reason: string) => void
}) {
  const isUnderDev = row.value === 'true'
  const [pendingNext, setPendingNext] = useState<boolean | null>(null)
  const [reason, setReason] = useState('')

  const handleToggle = (checked: boolean) => {
    if (checked === isUnderDev) {
      setPendingNext(null)
      return
    }
    setPendingNext(checked)
    setReason(
      checked
        ? 'Mengaktifkan mode Under Development ILA 3.0 dari panel admin'
        : 'Membuka akses strategi ILA 3.0 untuk pelanggan Plus dari panel admin',
    )
  }

  const displayedChecked = pendingNext ?? isUnderDev
  const canSubmit = pendingNext !== null && reason.trim().length >= 10 && !busy

  return (
    <Card className="border-foreground/20">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/70 text-foreground">
              <Wrench className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-sm">Strategi ILA 3.0 — Mode Under Development</CardTitle>
                <Badge variant={isUnderDev ? 'solid' : 'outline'}>
                  {isUnderDev ? 'Under Development' : 'Aktif'}
                </Badge>
              </div>
              <CardDescription className="mt-1 text-xs leading-relaxed">
                Saat aktif, tab ILA 3.0 di Radar &amp; Sinyal menampilkan halaman Dalam Pengembangan
                untuk seluruh pengguna &amp; admin, saklar ILA 3.0 dikunci, dan eksekusi Runner
                ditahan. Matikan untuk membuka ILA 3.0 ke paket Plus &amp; Pioneer.
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-medium text-muted-foreground">
              {displayedChecked ? 'Mode Dev Aktif' : 'Rilis Publik'}
            </span>
            <Switch
              aria-label="Aktifkan mode Under Development ILA 3.0"
              checked={displayedChecked}
              disabled={busy}
              onCheckedChange={handleToggle}
            />
          </div>
        </div>
      </CardHeader>
      {pendingNext !== null && (
        <CardContent className="border-t border-border pt-4">
          <div className="space-y-3">
            <p className="text-xs text-foreground">
              {pendingNext
                ? 'Konfirmasi: ILA 3.0 akan dikunci ke mode Under Development paling lama dalam 10 detik tanpa restart server.'
                : 'Konfirmasi: ILA 3.0 akan langsung dibuka di Radar & Sinyal, saklar metode, serta Runner untuk pelanggan Plus/Pioneer.'}
            </p>
            <div>
              <Label htmlFor="ila3-toggle-reason">Alasan perubahan (tercatat di audit log)</Label>
              <Input
                id="ila3-toggle-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="mt-1 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={!canSubmit}
                onClick={() => {
                  const target = pendingNext
                  setPendingNext(null)
                  onConfirm(target, reason.trim())
                }}
              >
                {pendingNext ? 'Aktifkan Under Development' : 'Buka ILA 3.0 Sekarang'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setPendingNext(null)}
              >
                Batal
              </Button>
            </div>
          </div>
        </CardContent>
      )}
    </Card>
  )
}

type FlagFormProps = {
  row: SettingRow
  busy: boolean
  onSubmit: (value: string, reason: string, confirm: string) => void
  onReset: (reason: string, confirm: string) => void
}

/** FlagForm memaksa alasan dan pengetikan ulang nama flag sebelum menyimpan. */
function FlagForm({ row, busy, onSubmit, onReset }: FlagFormProps) {
  const [value, setValue] = useState(row.value)
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState('')

  const valid = reason.trim().length >= 10 && confirm.trim() === row.key

  return (
    <div className="mt-4 space-y-3 border-t border-border pt-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`value-${row.key}`}>Nilai baru</Label>
          {row.kind === 'bool' ? (
            <Select
              id={`value-${row.key}`}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="mt-1"
            >
              <option value="true">true</option>
              <option value="false">false</option>
            </Select>
          ) : (
            <Input
              id={`value-${row.key}`}
              type="number"
              min={row.min ?? 1}
              max={row.max ?? 20}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="mt-1"
            />
          )}
          {row.kind === 'int' && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Rentang yang diizinkan {row.min}–{row.max}.
            </p>
          )}
        </div>

        <div>
          <Label htmlFor={`confirm-${row.key}`}>Ketik ulang nama flag</Label>
          <Input
            id={`confirm-${row.key}`}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            placeholder={row.key}
            className="mt-1 font-mono text-xs"
          />
        </div>
      </div>

      <div>
        <Label htmlFor={`reason-${row.key}`}>Alasan perubahan (minimal 10 karakter)</Label>
        <Input
          id={`reason-${row.key}`}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Contoh: menahan entry sementara karena broker gangguan"
          className="mt-1"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!valid || busy} onClick={() => onSubmit(value, reason, confirm)}>
          Simpan
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!valid || busy || row.source !== 'database'}
          onClick={() => onReset(reason, confirm)}
        >
          Kembalikan ke bawaan
        </Button>
      </div>
    </div>
  )
}
