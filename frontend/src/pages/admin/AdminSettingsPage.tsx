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
import { adminCouponApi } from '@/lib/admin-api'
import { adminSystemApi } from '@/lib/system-api'
import type { SettingRow } from '@/types/system'

const ILA3_FLAG_KEY = 'ILA3_UNDER_DEVELOPMENT'
const INVITE_ONLY_FLAG_KEY = 'INVITE_ONLY'
const ACCESS_MODE_FLAG_KEY = 'ACCESS_MODE'
const LAUNCH_AT_FLAG_KEY = 'LAUNCH_AT'
const PRE_REGISTER_COUPON_KEY = 'PRE_REGISTER_COUPON_CODE'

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
  const accessModeRow = rows.find((row) => row.key === ACCESS_MODE_FLAG_KEY) ?? null
  const launchAtRow = rows.find((row) => row.key === LAUNCH_AT_FLAG_KEY) ?? null
  const preRegisterCouponRow = rows.find((row) => row.key === PRE_REGISTER_COUPON_KEY) ?? null
  const ila3Row = rows.find((row) => row.key === ILA3_FLAG_KEY) ?? null
  const handledKeys = new Set([
    ILA3_FLAG_KEY,
    INVITE_ONLY_FLAG_KEY,
    ACCESS_MODE_FLAG_KEY,
    LAUNCH_AT_FLAG_KEY,
    PRE_REGISTER_COUPON_KEY,
  ])
  const otherRows = rows.filter((row) => !handledKeys.has(row.key))
  return (
    <>
      <PageHeader
        title="Pengaturan Sistem"
        description="Perubahan berlaku untuk seluruh pengguna platform. Nilai dari database menimpa konfigurasi bawaan."
      />
      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {(accessModeRow || inviteOnlyRow) && (
        <AccessModeLaunchCard
          accessModeRow={accessModeRow}
          inviteOnlyRow={inviteOnlyRow}
          launchAtRow={launchAtRow}
          couponRow={preRegisterCouponRow}
          busy={save.isPending || reset.isPending}
          onSaveFlag={(key, value, reason) =>
            save.mutate({
              key,
              value,
              reason,
              confirm: key,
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

function toWibDatetimeLocal(rfc3339?: string): string {
  if (!rfc3339) return ''
  const d = new Date(rfc3339)
  if (Number.isNaN(d.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const hour = get('hour') === '24' ? '00' : get('hour')
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`
}

function wibDatetimeLocalToRFC3339(localVal: string): string {
  const trimmed = localVal.trim()
  if (!trimmed) return ''
  return trimmed.length === 16 ? `${trimmed}:00+07:00` : `${trimmed}+07:00`
}

const ACCESS_MODE_OPTIONS = [
  {
    value: 'invite_only',
    label: 'Invite-Only',
    desc: 'Pendaftaran mandiri & harga publik ditutup. Akun baru hanya dari Undangan Admin.',
  },
  {
    value: 'pre_register',
    label: 'Pre-Register',
    desc: 'User bisa daftar akun + masuk Pre-Launch Lobby untuk kunci slot gratis 1 bulan. Otomatis jadi Open saat waktu peluncuran tiba.',
  },
  {
    value: 'open',
    label: 'Open (Publik)',
    desc: 'Pendaftaran mandiri, dashboard penuh, dan halaman harga publik terbuka untuk umum.',
  },
] as const

function AccessModeLaunchCard({
  accessModeRow,
  inviteOnlyRow,
  launchAtRow,
  couponRow,
  busy,
  onSaveFlag,
}: {
  accessModeRow: SettingRow | null
  inviteOnlyRow: SettingRow | null
  launchAtRow: SettingRow | null
  couponRow: SettingRow | null
  busy: boolean
  onSaveFlag: (key: string, value: string, reason: string) => void
}) {
  const currentMode =
    accessModeRow?.value === 'pre_register' ||
    accessModeRow?.value === 'open' ||
    accessModeRow?.value === 'invite_only'
      ? accessModeRow.value
      : inviteOnlyRow?.value === 'false'
        ? 'open'
        : 'invite_only'

  const initialLaunchLocal = toWibDatetimeLocal(launchAtRow?.value ?? '2027-01-01T00:00:00+07:00')
  const [pendingMode, setPendingMode] = useState<string | null>(null)
  const [modeReason, setModeReason] = useState('')
  const [launchValue, setLaunchValue] = useState(initialLaunchLocal)
  const [couponValue, setCouponValue] = useState(couponRow?.value ?? 'LAUNCH2027')
  const [scheduleReason, setScheduleReason] = useState('')

  const couponsQuery = useQuery({
    queryKey: ['admin', 'coupons', 'pre-register-picker'],
    queryFn: () => adminCouponApi.list({ per_page: 100 }),
    enabled: Boolean(couponRow),
    retry: false,
    staleTime: 60_000,
  })
  const eligibleCoupons = (couponsQuery.data?.data ?? []).filter(
    (c) => c.allow_free_checkout && (c.status === 'active' || c.status === 'scheduled'),
  )
  const hasCurrentInOptions = eligibleCoupons.some((c) => c.code === couponValue.trim().toUpperCase())

  const activeMeta =
    ACCESS_MODE_OPTIONS.find((item) => item.value === currentMode) ?? ACCESS_MODE_OPTIONS[0]

  const selectMode = (next: string) => {
    if (next === currentMode) {
      setPendingMode(null)
      return
    }
    setPendingMode(next)
    if (next === 'invite_only') {
      setModeReason('Mengaktifkan kembali mode Invite-Only untuk menutup pendaftaran publik')
    } else if (next === 'pre_register') {
      setModeReason('Membuka fase Pre-Register dan Pre-Launch Lobby menjelang peluncuran 1 Januari')
    } else {
      setModeReason('Membuka akses publik (Open) untuk pendaftaran mandiri dan pricing')
    }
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
                <CardTitle className="text-sm">Mode Akses &amp; Jadwal Peluncuran</CardTitle>
                <Badge variant={currentMode === 'invite_only' ? 'solid' : 'outline'}>
                  {activeMeta.label}
                </Badge>
                {accessModeRow && (
                  <Badge variant={accessModeRow.source === 'database' ? 'outline' : 'muted'}>
                    {accessModeRow.source === 'database' ? 'Dari database' : 'Bawaan env'}
                  </Badge>
                )}
              </div>
              <CardDescription className="mt-1 text-xs leading-relaxed">
                {activeMeta.desc}
              </CardDescription>
            </div>
          </div>

          <div
            role="radiogroup"
            aria-label="Pilih mode akses platform"
            className="inline-flex rounded-lg border border-border bg-secondary/40 p-1"
          >
            {ACCESS_MODE_OPTIONS.map((opt) => {
              const selected = (pendingMode ?? currentMode) === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={busy}
                  onClick={() => selectMode(opt.value)}
                  className={
                    selected
                      ? 'rounded-md bg-background px-3 py-1.5 text-xs font-semibold text-foreground shadow-xs transition-colors'
                      : 'rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground'
                  }
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>
      </CardHeader>

      {pendingMode !== null && pendingMode !== currentMode && (
        <CardContent className="space-y-3 border-t border-border pt-3">
          <p className="text-xs text-foreground">
            Ubah mode akses menjadi <strong>{pendingMode}</strong>? Perubahan berlaku paling lama 10 detik untuk seluruh pengunjung dan pengguna.
          </p>
          <div className="space-y-1">
            <Label htmlFor="access-mode-reason" className="text-xs">
              Alasan perubahan (minimal 10 karakter, tercatat di audit log)
            </Label>
            <Input
              id="access-mode-reason"
              value={modeReason}
              onChange={(event) => setModeReason(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || modeReason.trim().length < 10}
              isLoading={busy}
              onClick={() => {
                onSaveFlag(ACCESS_MODE_FLAG_KEY, pendingMode, modeReason.trim())
                setPendingMode(null)
              }}
            >
              Simpan Mode {pendingMode}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setPendingMode(null)}
            >
              Batal
            </Button>
          </div>
        </CardContent>
      )}

      {/* Pengaturan jadwal auto-launch & kupon pre-register */}
      {(launchAtRow || couponRow) && (
        <CardContent className="space-y-3 border-t border-border/70 pt-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {launchAtRow && (
              <div className="space-y-1">
                <Label htmlFor="launch-at-input" className="text-xs">
                  Jadwal Auto-Launch (WIB)
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="launch-at-input"
                    type="datetime-local"
                    value={launchValue}
                    onChange={(event) => setLaunchValue(event.target.value)}
                    className="text-xs tabular-nums"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !launchValue || launchValue === initialLaunchLocal}
                    onClick={() =>
                      onSaveFlag(
                        LAUNCH_AT_FLAG_KEY,
                        wibDatetimeLocalToRFC3339(launchValue),
                        scheduleReason.trim().length >= 10
                          ? scheduleReason.trim()
                          : 'Memperbarui jadwal auto-launch platform dari panel admin',
                      )
                    }
                  >
                    Simpan
                  </Button>
                </div>
              </div>
            )}
            {couponRow && (
              <div className="space-y-1">
                <Label htmlFor="prereg-coupon-input" className="text-xs">
                  Voucher Pre-Register
                </Label>
                <div className="flex gap-2">
                  {couponsQuery.isError ? (
                    <Input
                      id="prereg-coupon-input"
                      value={couponValue}
                      onChange={(event) => setCouponValue(event.target.value.toUpperCase())}
                      placeholder="LAUNCH2027"
                      className="font-mono text-xs uppercase"
                    />
                  ) : (
                    <Select
                      id="prereg-coupon-input"
                      value={couponValue}
                      onChange={(event) => setCouponValue(event.target.value.toUpperCase())}
                      className="font-mono text-xs"
                    >
                      {!hasCurrentInOptions && couponValue.trim() !== '' && (
                        <option value={couponValue.trim().toUpperCase()}>
                          {couponValue.trim().toUpperCase()} · Belum ada di Voucher
                        </option>
                      )}
                      {eligibleCoupons.length === 0 ? (
                        <option value="">Belum ada voucher gratis $0 aktif</option>
                      ) : (
                        eligibleCoupons.map((c) => (
                          <option key={c.id} value={c.code}>
                            {c.code} · {c.description || 'Voucher gratis $0'}
                          </option>
                        ))
                      )}
                    </Select>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !couponValue.trim() || couponValue.trim() === couponRow.value}
                    onClick={() =>
                      onSaveFlag(
                        PRE_REGISTER_COUPON_KEY,
                        couponValue.trim().toUpperCase(),
                        scheduleReason.trim().length >= 10
                          ? scheduleReason.trim()
                          : 'Memperbarui kode kupon pra-peluncuran dari panel admin',
                      )
                    }
                  >
                    Simpan
                  </Button>
                </div>
              </div>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="launch-schedule-reason" className="text-[11px] text-muted-foreground">
              Catatan audit opsional (jika kosong, memakai alasan standar)
            </Label>
            <Input
              id="launch-schedule-reason"
              value={scheduleReason}
              onChange={(event) => setScheduleReason(event.target.value)}
              placeholder="Contoh: Set jadwal peluncuran resmi 1 Jan 2027 00:00 WIB"
              className="h-8 text-xs"
            />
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
                untuk pelanggan Plus ke bawah, saklar ILA 3.0 dikunci, dan eksekusi Runner ditahan.
                Akun Pioneer, Admin, dan Superadmin tetap dapat mengakses ILA 3.0. Matikan untuk
                membuka ILA 3.0 ke seluruh pelanggan Plus.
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
                ? 'Konfirmasi: ILA 3.0 akan dikunci ke mode Under Development untuk pelanggan Plus ke bawah paling lama dalam 10 detik tanpa restart server. Pioneer dan Admin tetap dapat mengaksesnya.'
                : 'Konfirmasi: ILA 3.0 akan langsung dibuka di Radar & Sinyal, saklar metode, serta Runner untuk seluruh pelanggan Plus.'}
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
          ) : row.kind === 'string' ? (
            <Input
              id={`value-${row.key}`}
              type="text"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="mt-1 font-mono text-xs"
            />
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
