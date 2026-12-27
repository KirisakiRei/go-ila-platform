import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  Lock,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Ticket,
  Wrench,
} from 'lucide-react'
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  Modal,
  PageHeader,
  Select,
  Skeleton,
} from '@/components/ui'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { adminCouponApi } from '@/lib/admin-api'
import { formatDateTime } from '@/lib/format'
import { adminSystemApi } from '@/lib/system-api'
import { cn } from '@/lib/utils'
import type { SettingRow } from '@/types/system'

const ILA3_FLAG_KEY = 'ILA3_UNDER_DEVELOPMENT'
const INVITE_ONLY_FLAG_KEY = 'INVITE_ONLY'
const ACCESS_MODE_FLAG_KEY = 'ACCESS_MODE'
const LAUNCH_AT_FLAG_KEY = 'LAUNCH_AT'
const PRE_REGISTER_COUPON_KEY = 'PRE_REGISTER_COUPON_CODE'
const AUTO_EXECUTE_FLAG_KEY = 'AUTO_EXECUTE'

const MIN_REASON_LENGTH = 10

type AccessModeValue = 'invite_only' | 'pre_register' | 'open'

const ACCESS_MODE_OPTIONS: {
  value: AccessModeValue
  label: string
  shortDesc: string
  detailDesc: string
}[] = [
  {
    value: 'invite_only',
    label: 'Invite-Only',
    shortDesc: 'Tertutup untuk umum',
    detailDesc:
      'Pendaftaran mandiri dan halaman harga publik ditutup. Akun baru hanya dapat mendaftar lewat tautan undangan.',
  },
  {
    value: 'pre_register',
    label: 'Pre-Register',
    shortDesc: 'Lobby pra-peluncuran',
    detailDesc:
      'Pengguna dapat mendaftar dan masuk Pre-Launch Lobby untuk mengunci slot gratis 1 bulan. Berubah otomatis ke Open saat jadwal peluncuran tiba.',
  },
  {
    value: 'open',
    label: 'Open (Publik)',
    shortDesc: 'Terbuka penuh',
    detailDesc:
      'Pendaftaran mandiri, dashboard penuh, dan halaman harga publik terbuka untuk seluruh pengunjung.',
  },
]

type ActiveModalState =
  | { kind: 'access-mode' }
  | { kind: 'launch-schedule' }
  | { kind: 'ila3-release' }
  | { kind: 'flag'; key: string }
  | null

/**
 * AdminSettingsPage mengatur konfigurasi operasional sensitif (read-only by default).
 *
 * Tidak ada toggle atau input langsung di permukaan kartu agar mencegah salah klik.
 * Seluruh perubahan wajib melalui modal konfirmasi dengan pratinjau Sebelum -> Sesudah,
 * alasan audit manual minimal 10 karakter, dan pengetikan ulang nama flag untuk kontrol kritis.
 */
export default function AdminSettingsPage() {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [activeModal, setActiveModal] = useState<ActiveModalState>(null)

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
      adminSystemApi.updateSetting(payload.key, {
        value: payload.value,
        reason: payload.reason,
        confirm: payload.confirm,
      }),
    onSuccess: () => {
      setNotice({ kind: 'success', text: 'Pengaturan diperbarui. Nilai aktif paling lama dalam 10 detik.' })
      setActiveModal(null)
      invalidate()
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal menyimpan pengaturan.',
      }),
  })

  const saveBatch = useMutation({
    mutationFn: async (
      updates: Array<{ key: string; value: string; reason: string; confirm: string }>,
    ) => {
      for (const item of updates) {
        await adminSystemApi.updateSetting(item.key, {
          value: item.value,
          reason: item.reason,
          confirm: item.confirm,
        })
      }
    },
    onSuccess: () => {
      setNotice({
        kind: 'success',
        text: 'Jadwal peluncuran dan voucher diperbarui. Nilai aktif paling lama dalam 10 detik.',
      })
      setActiveModal(null)
      invalidate()
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal memperbarui jadwal peluncuran.',
      }),
  })

  const reset = useMutation({
    mutationFn: (payload: { key: string; reason: string; confirm: string }) =>
      adminSystemApi.resetSetting(payload.key, {
        reason: payload.reason,
        confirm: payload.confirm,
      }),
    onSuccess: () => {
      setNotice({ kind: 'success', text: 'Pengaturan dikembalikan ke nilai bawaan server.' })
      setActiveModal(null)
      invalidate()
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal mengembalikan pengaturan.',
      }),
  })

  const busy = save.isPending || saveBatch.isPending || reset.isPending

  const rows: SettingRow[] = data ?? []
  const inviteOnlyRow = rows.find((row) => row.key === INVITE_ONLY_FLAG_KEY) ?? null
  const accessModeRow = rows.find((row) => row.key === ACCESS_MODE_FLAG_KEY) ?? null
  const launchAtRow = rows.find((row) => row.key === LAUNCH_AT_FLAG_KEY) ?? null
  const preRegisterCouponRow = rows.find((row) => row.key === PRE_REGISTER_COUPON_KEY) ?? null
  const ila3Row = rows.find((row) => row.key === ILA3_FLAG_KEY) ?? null

  const handledKeys = useMemo(
    () =>
      new Set([
        ILA3_FLAG_KEY,
        INVITE_ONLY_FLAG_KEY,
        ACCESS_MODE_FLAG_KEY,
        LAUNCH_AT_FLAG_KEY,
        PRE_REGISTER_COUPON_KEY,
      ]),
    [],
  )
  const executionRows = useMemo(
    () => rows.filter((row) => !handledKeys.has(row.key)),
    [rows, handledKeys],
  )
  const overrideCount = useMemo(
    () => rows.filter((row) => row.source === 'database').length,
    [rows],
  )

  const currentAccessMode: AccessModeValue =
    accessModeRow?.value === 'pre_register' ||
    accessModeRow?.value === 'open' ||
    accessModeRow?.value === 'invite_only'
      ? accessModeRow.value
      : inviteOnlyRow?.value === 'false'
        ? 'open'
        : 'invite_only'

  const activeFlagRow =
    activeModal?.kind === 'flag'
      ? executionRows.find((r) => r.key === activeModal.key) ?? null
      : null

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pengaturan Sistem"
        description="Perubahan berlaku global paling lama 10 detik tanpa restart server. Setiap perubahan dikonfirmasi lewat dialog dan dicatat di jejak audit."
        actions={
          !isLoading && rows.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/40 px-3 py-1 text-xs font-medium text-muted-foreground tabular-nums">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  overrideCount > 0 ? 'bg-amber-500' : 'bg-emerald-500',
                )}
                aria-hidden="true"
              />
              {overrideCount > 0 ? `${overrideCount} override aktif` : 'Semua bawaan server'}
            </span>
          ) : undefined
        }
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      {isLoading && (
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </div>
      )}

      {!isLoading && rows.length === 0 && (
        <EmptyState
          title="Belum ada konfigurasi"
          description="Katalog pengaturan sistem belum tersedia pada build ini."
        />
      )}

      {/* Bagian 1: Akses Platform & Rilis Fitur */}
      {!isLoading && (accessModeRow || inviteOnlyRow || ila3Row) && (
        <section aria-labelledby="section-access-release" className="space-y-3">
          <div>
            <h2 id="section-access-release" className="text-sm font-semibold text-foreground">
              Akses Platform &amp; Rilis Fitur
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Mengontrol gerbang pendaftaran pengunjung, jadwal peluncuran otomatis, dan ketersediaan strategi ILA 3.0.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {(accessModeRow || inviteOnlyRow) && (
              <AccessModeSummaryCard
                currentMode={currentAccessMode}
                accessModeRow={accessModeRow}
                launchAtRow={launchAtRow}
                couponRow={preRegisterCouponRow}
                disabled={busy}
                onOpenModeModal={() => setActiveModal({ kind: 'access-mode' })}
                onOpenScheduleModal={() => setActiveModal({ kind: 'launch-schedule' })}
              />
            )}

            {ila3Row && (
              <Ila3ReleaseSummaryCard
                row={ila3Row}
                disabled={busy}
                onOpenModal={() => setActiveModal({ kind: 'ila3-release' })}
                onNotice={setNotice}
              />
            )}
          </div>
        </section>
      )}

      {/* Bagian 2: Eksekusi & Batas Risiko Global */}
      {!isLoading && executionRows.length > 0 && (
        <section aria-labelledby="section-execution-flags" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="section-execution-flags" className="text-sm font-semibold text-foreground">
                Eksekusi &amp; Batas Risiko Global
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Berlaku untuk sinyal berikutnya saat pasar berjalan. Posisi yang sudah terbuka tidak ditutup atau diubah.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {executionRows.map((row) => (
              <ExecutionFlagCard
                key={row.key}
                row={row}
                disabled={busy}
                onEdit={() => setActiveModal({ kind: 'flag', key: row.key })}
              />
            ))}
          </div>
        </section>
      )}

      {/* Modal 1: Ubah Mode Akses */}
      {activeModal?.kind === 'access-mode' && (
        <AccessModeModal
          key={`access-${currentAccessMode}`}
          open
          currentMode={currentAccessMode}
          busy={busy}
          onClose={() => !busy && setActiveModal(null)}
          onSubmit={(nextMode, reason, confirm) =>
            save.mutate({
              key: ACCESS_MODE_FLAG_KEY,
              value: nextMode,
              reason,
              confirm,
            })
          }
        />
      )}

      {/* Modal 2: Ubah Jadwal Auto-Launch & Voucher Pre-Register */}
      {activeModal?.kind === 'launch-schedule' && (launchAtRow || preRegisterCouponRow) && (
        <LaunchScheduleModal
          key={`schedule-${launchAtRow?.value ?? ''}-${preRegisterCouponRow?.value ?? ''}`}
          open
          launchAtRow={launchAtRow}
          couponRow={preRegisterCouponRow}
          busy={busy}
          onClose={() => !busy && setActiveModal(null)}
          onSubmit={(updates) => saveBatch.mutate(updates)}
        />
      )}

      {/* Modal 3: Ubah Status Rilis ILA 3.0 */}
      {activeModal?.kind === 'ila3-release' && ila3Row && (
        <Ila3ReleaseModal
          key={`ila3-${ila3Row.value}`}
          open
          row={ila3Row}
          busy={busy}
          onClose={() => !busy && setActiveModal(null)}
          onSubmit={(nextUnderDev, reason, confirm) =>
            save.mutate({
              key: ILA3_FLAG_KEY,
              value: nextUnderDev ? 'true' : 'false',
              reason,
              confirm,
            })
          }
        />
      )}

      {/* Modal 4: Ubah Flag Eksekusi / Risiko */}
      {activeFlagRow && (
        <FlagEditModal
          key={`flag-${activeFlagRow.key}-${activeFlagRow.value}`}
          open
          row={activeFlagRow}
          busy={busy}
          onClose={() => !busy && setActiveModal(null)}
          onSubmit={(value, reason, confirm) =>
            save.mutate({ key: activeFlagRow.key, value, reason, confirm })
          }
          onReset={(reason, confirm) =>
            reset.mutate({ key: activeFlagRow.key, reason, confirm })
          }
        />
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Helpers tampilan & waktu                                                   */
/* -------------------------------------------------------------------------- */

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

function flagUnitLabel(key: string): string {
  switch (key) {
    case 'MAX_DAILY_TRADES':
      return 'trade / hari'
    case 'MAX_DAILY_LOSSES':
      return 'loss / hari'
    default:
      return ''
  }
}

function formatFlagDisplayValue(row: Pick<SettingRow, 'key' | 'kind'>, raw: string): string {
  if (row.kind === 'bool') {
    return raw === 'true' ? 'Aktif' : 'Nonaktif'
  }
  const unit = flagUnitLabel(row.key)
  return unit ? `${raw} ${unit}` : raw
}

function SourcePill({ source }: { source: SettingRow['source'] }) {
  const isOverride = source === 'database'
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium',
        isOverride
          ? 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400'
          : 'border-border bg-secondary/40 text-muted-foreground',
      )}
    >
      {isOverride ? 'Override' : 'Bawaan'}
    </span>
  )
}

function SensitivePill() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
      Sensitif
    </span>
  )
}

/* -------------------------------------------------------------------------- */
/* Kartu Read-Only di Halaman Utama                                           */
/* -------------------------------------------------------------------------- */

function AccessModeSummaryCard({
  currentMode,
  accessModeRow,
  launchAtRow,
  couponRow,
  disabled,
  onOpenModeModal,
  onOpenScheduleModal,
}: {
  currentMode: AccessModeValue
  accessModeRow: SettingRow | null
  launchAtRow: SettingRow | null
  couponRow: SettingRow | null
  disabled: boolean
  onOpenModeModal: () => void
  onOpenScheduleModal: () => void
}) {
  const activeMeta =
    ACCESS_MODE_OPTIONS.find((item) => item.value === currentMode) ?? ACCESS_MODE_OPTIONS[0]!

  const modeBadgeClass =
    currentMode === 'open'
      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
      : currentMode === 'pre_register'
        ? 'border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400'
        : 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400'

  const formattedLaunch = launchAtRow?.value ? formatDateTime(launchAtRow.value) : '—'

  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/50 text-foreground">
              <Lock className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <CardTitle className="text-sm font-semibold">Mode Akses &amp; Peluncuran</CardTitle>
              <CardDescription className="mt-1 text-xs leading-relaxed">
                {activeMeta.detailDesc}
              </CardDescription>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            <span
              className={cn(
                'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold',
                modeBadgeClass,
              )}
            >
              {activeMeta.label}
            </span>
            {accessModeRow && <SourcePill source={accessModeRow.source} />}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {(launchAtRow || couponRow) && (
          <div className="grid grid-cols-1 gap-2 rounded-lg border border-border/70 bg-secondary/20 p-3 text-xs sm:grid-cols-2">
            {launchAtRow && (
              <div className="flex items-start gap-2">
                <CalendarClock
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[11px] text-muted-foreground">Auto-Launch (WIB)</p>
                  <p className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                    {formattedLaunch}
                  </p>
                </div>
              </div>
            )}
            {couponRow && (
              <div className="flex items-start gap-2">
                <Ticket
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[11px] text-muted-foreground">Voucher Pre-Register</p>
                  <p className="mt-0.5 truncate font-mono font-semibold text-foreground">
                    {couponRow.value || '—'}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <code className="text-[11px] uppercase tracking-wider text-muted-foreground">
            {ACCESS_MODE_FLAG_KEY}
          </code>
          <div className="flex flex-wrap items-center gap-2">
            {(launchAtRow || couponRow) && (
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={onOpenScheduleModal}
                className="transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
              >
                Jadwal &amp; Voucher
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={onOpenModeModal}
              className="transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            >
              Ubah Mode Akses
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function Ila3ReleaseSummaryCard({
  row,
  disabled,
  onOpenModal,
  onNotice,
}: {
  row: SettingRow
  disabled: boolean
  onOpenModal: () => void
  onNotice: (notice: AdminNotice) => void
}) {
  const isUnderDev = row.value === 'true'
  const queryClient = useQueryClient()
  const [betaEmail, setBetaEmail] = useState('')

  const betaUsersQuery = useQuery({
    queryKey: ['admin', 'system', 'ila3-beta-users'],
    queryFn: adminSystemApi.ila3BetaUsers,
    retry: false,
  })
  const betaUsers = betaUsersQuery.data ?? []

  const setBetaMut = useMutation({
    mutationFn: (payload: { email: string; allowed: boolean }) =>
      adminSystemApi.setIla3BetaUser(payload),
    onSuccess: (res) => {
      setBetaEmail('')
      onNotice({
        kind: 'success',
        text: res.allowed
          ? `Akses beta ILA 3.0 dibuka untuk ${res.email}.`
          : `Akses beta ILA 3.0 dicabut untuk ${res.email}.`,
      })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'system', 'ila3-beta-users'] })
      void queryClient.invalidateQueries({ queryKey: ['strategies'] })
    },
    onError: (err: unknown) => {
      onNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gagal memperbarui allowlist beta ILA 3.0.',
      })
    },
  })

  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/50 text-foreground">
              <Wrench className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <CardTitle className="text-sm font-semibold">Rilis Strategi ILA 3.0</CardTitle>
              <CardDescription className="mt-1 text-xs leading-relaxed">
                {isUnderDev
                  ? 'Hanya Admin, Superadmin, dan pengguna allowlist beta yang dapat mengakses ILA 3.0. Semua paket lain (termasuk Pioneer & Plus) melihat status Dalam Pengembangan.'
                  : 'ILA 3.0 terbuka di Radar & Sinyal, saklar metode, serta eksekusi otomatis Runner untuk seluruh pelanggan Plus ke atas.'}
              </CardDescription>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold',
                isUnderDev
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  isUnderDev ? 'bg-amber-500' : 'bg-emerald-500',
                )}
                aria-hidden="true"
              />
              {isUnderDev ? 'Mode Dev' : 'Rilis Publik'}
            </span>
            <SourcePill source={row.source} />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Akses Pioneer &amp; Plus publik</span>
            <span className="font-medium text-foreground">
              {isUnderDev ? 'Dikunci (hanya allowlist)' : 'Terbuka penuh'}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Admin &amp; pengguna allowlist</span>
            <span className="font-medium text-emerald-600 dark:text-emerald-400">
              Aktif ({betaUsers.length} allowlist)
            </span>
          </div>
        </div>

        {/* Allowlist beta per pengguna */}
        <div className="space-y-2.5 rounded-lg border border-border/70 bg-background/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-foreground">Allowlist Beta ILA 3.0</p>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {betaUsers.length} akun diizinkan
            </span>
          </div>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              const email = betaEmail.trim()
              if (!email) return
              setBetaMut.mutate({ email, allowed: true })
            }}
          >
            <Label htmlFor="ila3-beta-email" className="sr-only">
              Email pengguna allowlist ILA 3.0
            </Label>
            <Input
              id="ila3-beta-email"
              type="email"
              value={betaEmail}
              onChange={(e) => setBetaEmail(e.target.value)}
              placeholder="email.pengguna@domain.com"
              className="h-8 min-w-[190px] flex-1 text-xs"
              disabled={disabled || setBetaMut.isPending}
              required
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={disabled || !betaEmail.trim()}
              isLoading={setBetaMut.isPending}
            >
              Buka Akses
            </Button>
          </form>

          {betaUsers.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              Belum ada pengguna di allowlist beta ILA 3.0.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {betaUsers.map((u) => (
                <div
                  key={u.user_id}
                  className="inline-flex items-center gap-2 rounded-md border border-border bg-secondary/35 px-2 py-1 text-[11px]"
                >
                  <span className="font-medium text-foreground">{u.email}</span>
                  <span className="rounded bg-background px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                    {u.tier}
                  </span>
                  <button
                    type="button"
                    disabled={disabled || setBetaMut.isPending}
                    onClick={() => setBetaMut.mutate({ email: u.email, allowed: false })}
                    className="text-[11px] font-medium text-muted-foreground transition-colors hover:text-destructive disabled:opacity-50"
                  >
                    Cabut
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <code className="text-[11px] uppercase tracking-wider text-muted-foreground">
            {row.key}
          </code>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={onOpenModal}
            className="transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
          >
            Ubah Status Rilis
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function ExecutionFlagCard({
  row,
  disabled,
  onEdit,
}: {
  row: SettingRow
  disabled: boolean
  onEdit: () => void
}) {
  const isBool = row.kind === 'bool'
  const boolOn = row.value === 'true'
  const isAutoExecutePaused = row.key === AUTO_EXECUTE_FLAG_KEY && !boolOn
  const unit = flagUnitLabel(row.key)

  return (
    <Card
      className={cn(
        'flex flex-col justify-between transition-colors',
        isAutoExecutePaused && 'border-amber-500/45 bg-amber-500/[0.03]',
      )}
    >
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-sm font-semibold text-foreground">{row.label}</CardTitle>
            <CardDescription className="mt-1 text-xs leading-relaxed">{row.help}</CardDescription>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {row.danger && <SensitivePill />}
            <SourcePill source={row.source} />
          </div>
        </div>
      </CardHeader>

      <CardContent>
        <div className="flex items-end justify-between gap-3 border-t border-border/70 pt-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-baseline gap-2">
              {isBool ? (
                <span className="inline-flex items-center gap-2 text-base font-semibold text-foreground">
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      boolOn
                        ? 'bg-emerald-500'
                        : isAutoExecutePaused
                          ? 'bg-amber-500'
                          : 'bg-muted-foreground/60',
                    )}
                    aria-hidden="true"
                  />
                  {boolOn ? 'Aktif' : 'Nonaktif'}
                </span>
              ) : (
                <span className="text-xl font-semibold tracking-tight text-foreground tabular-nums">
                  {row.value}
                  {unit && (
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">{unit}</span>
                  )}
                </span>
              )}
            </div>
            <code className="block truncate text-[11px] uppercase tracking-wider text-muted-foreground">
              {row.key}
            </code>
          </div>

          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={onEdit}
            className="shrink-0 gap-1.5 transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Ubah
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/* -------------------------------------------------------------------------- */
/* Modal Konfirmasi Perubahan                                                 */
/* -------------------------------------------------------------------------- */

function ChangePreviewRow({ before, after }: { before: string; after: string }) {
  const changed = before !== after
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/25 px-3 py-2.5 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">Saat ini:</span>
        <span className="font-semibold text-foreground tabular-nums">{before}</span>
      </div>
      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">Menjadi:</span>
        <span
          className={cn(
            'font-semibold tabular-nums',
            changed ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
          )}
        >
          {after}
        </span>
      </div>
    </div>
  )
}

function AuditReasonField({
  id,
  value,
  onChange,
  placeholder,
}: {
  id: string
  value: string
  onChange: (next: string) => void
  placeholder: string
}) {
  const len = value.trim().length
  const ok = len >= MIN_REASON_LENGTH
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} className="text-xs">
          Alasan perubahan <span className="text-destructive">*</span>
        </Label>
        <span
          className={cn(
            'text-[11px] tabular-nums',
            ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground',
          )}
        >
          {len}/{MIN_REASON_LENGTH} karakter min.
        </span>
      </div>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="text-xs"
      />
      <p className="text-[11px] text-muted-foreground">
        Wajib diisi manual dan akan tercatat permanen di Jejak Audit.
      </p>
    </div>
  )
}

function FlagConfirmField({
  id,
  flagKey,
  value,
  onChange,
}: {
  id: string
  flagKey: string
  value: string
  onChange: (next: string) => void
}) {
  const matched = value.trim() === flagKey
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id} className="text-xs">
          Ketik ulang <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-foreground">{flagKey}</code>
        </Label>
        {matched && (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="h-3 w-3" aria-hidden="true" />
            Cocok
          </span>
        )}
      </div>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={flagKey}
        autoComplete="off"
        spellCheck={false}
        className="font-mono text-xs"
      />
    </div>
  )
}

function FlagEditModal({
  open,
  row,
  busy,
  onClose,
  onSubmit,
  onReset,
}: {
  open: boolean
  row: SettingRow
  busy: boolean
  onClose: () => void
  onSubmit: (value: string, reason: string, confirm: string) => void
  onReset: (reason: string, confirm: string) => void
}) {
  const [value, setValue] = useState(row.value)
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState('')

  const trimmedValue = value.trim()
  const numericValue = Number(trimmedValue)
  const intValid =
    row.kind !== 'int' ||
    (trimmedValue !== '' &&
      Number.isInteger(numericValue) &&
      (row.min === undefined || numericValue >= row.min) &&
      (row.max === undefined || numericValue <= row.max))

  const valueChanged = trimmedValue !== row.value
  const auditReady = reason.trim().length >= MIN_REASON_LENGTH && confirm.trim() === row.key
  const canSave = auditReady && valueChanged && intValid && !busy
  const canReset = auditReady && row.source === 'database' && !busy

  const beforeLabel = formatFlagDisplayValue(row, row.value)
  const afterLabel = formatFlagDisplayValue(row, trimmedValue || row.value)
  const isCriticalTurnOff = row.key === AUTO_EXECUTE_FLAG_KEY && trimmedValue === 'false'

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={
        <div className="flex flex-wrap items-center gap-2">
          <span>Ubah {row.label}</span>
          {row.danger && <SensitivePill />}
        </div>
      }
      description={row.help}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div>
            {row.source === 'database' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canReset}
                onClick={() => onReset(reason.trim(), confirm.trim())}
                className="gap-1.5"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Kembalikan Bawaan
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>
              Batal
            </Button>
            <Button
              type="button"
              size="sm"
              variant={isCriticalTurnOff ? 'destructive' : 'default'}
              disabled={!canSave}
              isLoading={busy}
              onClick={() => onSubmit(trimmedValue, reason.trim(), confirm.trim())}
            >
              {isCriticalTurnOff ? 'Matikan Eksekusi Otomatis' : 'Terapkan Perubahan'}
            </Button>
          </div>
        </div>
      }
    >
      <div
        className={cn(
          'flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-relaxed',
          row.danger
            ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200'
            : 'border-border bg-secondary/25 text-muted-foreground',
        )}
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {row.key === AUTO_EXECUTE_FLAG_KEY
            ? 'Mematikan Eksekusi Otomatis langsung menahan seluruh eksekusi akun auto paling lama 10 detik. Posisi terbuka tidak ditutup.'
            : 'Perubahan berlaku global untuk sinyal berikutnya dalam ≤10 detik. Posisi yang sudah terbuka tidak tersentuh.'}
        </span>
      </div>

      <ChangePreviewRow before={beforeLabel} after={afterLabel} />

      <div className="space-y-1.5">
        <Label htmlFor={`modal-value-${row.key}`} className="text-xs">
          Nilai baru
        </Label>
        {row.kind === 'bool' ? (
          <div
            role="radiogroup"
            aria-label={`Nilai baru untuk ${row.label}`}
            className="grid grid-cols-2 gap-2.5"
          >
            {(
              [
                { val: 'true', label: 'Aktif', desc: 'Mengizinkan perilaku flag ini berjalan.' },
                { val: 'false', label: 'Nonaktif', desc: 'Menahan atau menonaktifkan flag ini.' },
              ] as const
            ).map((opt) => {
              const selected = value === opt.val
              return (
                <button
                  key={opt.val}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setValue(opt.val)}
                  className={cn(
                    'flex flex-col items-start rounded-lg border p-3 text-left transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98]',
                    selected
                      ? 'border-foreground bg-secondary/50 ring-1 ring-foreground/20'
                      : 'border-border bg-card hover:bg-secondary/25',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                      <span
                        className={cn(
                          'h-2 w-2 rounded-full',
                          opt.val === 'true' ? 'bg-emerald-500' : 'bg-amber-500',
                        )}
                        aria-hidden="true"
                      />
                      {opt.label}
                    </span>
                    <code className="text-[10px] text-muted-foreground">{opt.val}</code>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {opt.desc}
                  </p>
                </button>
              )
            })}
          </div>
        ) : row.kind === 'int' ? (
          <div>
            <Input
              id={`modal-value-${row.key}`}
              type="number"
              min={row.min ?? 1}
              max={row.max ?? 20}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="font-mono text-sm tabular-nums"
            />
            <p
              className={cn(
                'mt-1 text-[11px]',
                intValid ? 'text-muted-foreground' : 'text-destructive',
              )}
            >
              Rentang yang diizinkan: {row.min ?? 1} sampai {row.max ?? 20}.
            </p>
          </div>
        ) : (
          <Input
            id={`modal-value-${row.key}`}
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="font-mono text-xs"
          />
        )}
      </div>

      <AuditReasonField
        id={`modal-reason-${row.key}`}
        value={reason}
        onChange={setReason}
        placeholder="Contoh: menahan entry sementara karena jadwal rilis berita besar"
      />

      <FlagConfirmField
        id={`modal-confirm-${row.key}`}
        flagKey={row.key}
        value={confirm}
        onChange={setConfirm}
      />
    </Modal>
  )
}

function AccessModeModal({
  open,
  currentMode,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean
  currentMode: AccessModeValue
  busy: boolean
  onClose: () => void
  onSubmit: (nextMode: AccessModeValue, reason: string, confirm: string) => void
}) {
  const [selectedMode, setSelectedMode] = useState<AccessModeValue>(currentMode)
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState('')

  const currentMeta =
    ACCESS_MODE_OPTIONS.find((item) => item.value === currentMode) ?? ACCESS_MODE_OPTIONS[0]!
  const targetMeta =
    ACCESS_MODE_OPTIONS.find((item) => item.value === selectedMode) ?? ACCESS_MODE_OPTIONS[0]!

  const changed = selectedMode !== currentMode
  const canSubmit =
    changed &&
    reason.trim().length >= MIN_REASON_LENGTH &&
    confirm.trim() === ACCESS_MODE_FLAG_KEY &&
    !busy

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={
        <div className="flex flex-wrap items-center gap-2">
          <span>Ubah Mode Akses Platform</span>
          <SensitivePill />
        </div>
      }
      description="Menentukan siapa yang boleh mendaftar, melihat halaman harga, dan masuk ke dashboard."
      footer={
        <>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit}
            isLoading={busy}
            onClick={() => onSubmit(selectedMode, reason.trim(), confirm.trim())}
          >
            Terapkan Mode {targetMeta.label}
          </Button>
        </>
      }
    >
      <ChangePreviewRow before={currentMeta.label} after={targetMeta.label} />

      <div role="radiogroup" aria-label="Pilih mode akses baru" className="space-y-2">
        {ACCESS_MODE_OPTIONS.map((opt) => {
          const selected = selectedMode === opt.value
          const isCurrent = currentMode === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setSelectedMode(opt.value)}
              className={cn(
                'flex w-full items-start justify-between gap-3 rounded-lg border p-3 text-left transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.99]',
                selected
                  ? 'border-foreground bg-secondary/50 ring-1 ring-foreground/20'
                  : 'border-border bg-card hover:bg-secondary/25',
              )}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-foreground">{opt.label}</span>
                  {isCurrent && (
                    <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      Aktif saat ini
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  {opt.detailDesc}
                </p>
              </div>
              <span
                className={cn(
                  'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                  selected
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-muted-foreground/40',
                )}
              >
                {selected && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
              </span>
            </button>
          )
        })}
      </div>

      <AuditReasonField
        id="modal-access-mode-reason"
        value={reason}
        onChange={setReason}
        placeholder="Contoh: membuka fase Pre-Register menjelang peluncuran 1 Januari"
      />

      <FlagConfirmField
        id="modal-access-mode-confirm"
        flagKey={ACCESS_MODE_FLAG_KEY}
        value={confirm}
        onChange={setConfirm}
      />
    </Modal>
  )
}

function LaunchScheduleModal({
  open,
  launchAtRow,
  couponRow,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean
  launchAtRow: SettingRow | null
  couponRow: SettingRow | null
  busy: boolean
  onClose: () => void
  onSubmit: (
    updates: Array<{ key: string; value: string; reason: string; confirm: string }>,
  ) => void
}) {
  const initialLaunchLocal = toWibDatetimeLocal(launchAtRow?.value ?? '2027-01-01T00:00:00+07:00')
  const initialCoupon = (couponRow?.value ?? '').trim().toUpperCase()

  const [launchValue, setLaunchValue] = useState(initialLaunchLocal)
  const [couponValue, setCouponValue] = useState(initialCoupon || 'LAUNCH2027')
  const [reason, setReason] = useState('')

  const couponsQuery = useQuery({
    queryKey: ['admin', 'coupons', 'pre-register-picker'],
    queryFn: () => adminCouponApi.list({ per_page: 100 }),
    enabled: open && Boolean(couponRow),
    retry: false,
    staleTime: 60_000,
  })
  const eligibleCoupons = (couponsQuery.data?.data ?? []).filter(
    (c) => c.allow_free_checkout && (c.status === 'active' || c.status === 'scheduled'),
  )
  const normalizedCoupon = couponValue.trim().toUpperCase()
  const hasCurrentInOptions = eligibleCoupons.some((c) => c.code === normalizedCoupon)

  const launchChanged = Boolean(launchAtRow && launchValue && launchValue !== initialLaunchLocal)
  const couponChanged = Boolean(couponRow && normalizedCoupon && normalizedCoupon !== initialCoupon)
  const hasAnyChange = launchChanged || couponChanged
  const canSubmit = hasAnyChange && reason.trim().length >= MIN_REASON_LENGTH && !busy

  const handleSave = () => {
    const updates: Array<{ key: string; value: string; reason: string; confirm: string }> = []
    const trimmedReason = reason.trim()
    if (launchChanged) {
      updates.push({
        key: LAUNCH_AT_FLAG_KEY,
        value: wibDatetimeLocalToRFC3339(launchValue),
        reason: trimmedReason,
        confirm: LAUNCH_AT_FLAG_KEY,
      })
    }
    if (couponChanged) {
      updates.push({
        key: PRE_REGISTER_COUPON_KEY,
        value: normalizedCoupon,
        reason: trimmedReason,
        confirm: PRE_REGISTER_COUPON_KEY,
      })
    }
    if (updates.length > 0) {
      onSubmit(updates)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Ubah Jadwal Peluncuran & Voucher"
      description="Menentukan kapan fase Pre-Register otomatis berpindah ke Open dan kode voucher gratis yang diklaim di Lobby."
      footer={
        <>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit}
            isLoading={busy}
            onClick={handleSave}
          >
            Simpan Jadwal &amp; Voucher
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {launchAtRow && (
          <div className="space-y-1.5">
            <Label htmlFor="modal-launch-at" className="text-xs">
              Jadwal Auto-Launch (WIB)
            </Label>
            <Input
              id="modal-launch-at"
              type="datetime-local"
              value={launchValue}
              onChange={(e) => setLaunchValue(e.target.value)}
              className="text-xs tabular-nums"
            />
            <p className="text-[11px] text-muted-foreground">
              Waktu saat ini: {launchAtRow.value ? formatDateTime(launchAtRow.value) : '—'}
            </p>
          </div>
        )}

        {couponRow && (
          <div className="space-y-1.5">
            <Label htmlFor="modal-prereg-coupon" className="text-xs">
              Voucher Pre-Register
            </Label>
            {couponsQuery.isError ? (
              <Input
                id="modal-prereg-coupon"
                value={couponValue}
                onChange={(e) => setCouponValue(e.target.value.toUpperCase())}
                placeholder="LAUNCH2027"
                className="font-mono text-xs uppercase"
              />
            ) : (
              <Select
                id="modal-prereg-coupon"
                value={normalizedCoupon}
                onChange={(e) => setCouponValue(e.target.value.toUpperCase())}
                className="font-mono text-xs"
              >
                {!hasCurrentInOptions && normalizedCoupon !== '' && (
                  <option value={normalizedCoupon}>
                    {normalizedCoupon} · Belum ada di Voucher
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
            <p className="text-[11px] text-muted-foreground">
              Saat ini: <code className="font-mono">{couponRow.value || '—'}</code>
            </p>
          </div>
        )}
      </div>

      <AuditReasonField
        id="modal-schedule-reason"
        value={reason}
        onChange={setReason}
        placeholder="Contoh: menyesuaikan jadwal peluncuran resmi menjadi 1 Jan 2027 00:00 WIB"
      />
    </Modal>
  )
}

function Ila3ReleaseModal({
  open,
  row,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean
  row: SettingRow
  busy: boolean
  onClose: () => void
  onSubmit: (nextUnderDev: boolean, reason: string, confirm: string) => void
}) {
  const currentUnderDev = row.value === 'true'
  const [nextUnderDev, setNextUnderDev] = useState(currentUnderDev)
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState('')

  const changed = nextUnderDev !== currentUnderDev
  const canSubmit =
    changed &&
    reason.trim().length >= MIN_REASON_LENGTH &&
    confirm.trim() === ILA3_FLAG_KEY &&
    !busy

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={
        <div className="flex flex-wrap items-center gap-2">
          <span>Ubah Status Rilis ILA 3.0</span>
          <SensitivePill />
        </div>
      }
      description="Mengatur apakah pelanggan Plus dapat mengakses strategi ILA 3.0 di Radar & Sinyal serta Runner."
      footer={
        <>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit}
            isLoading={busy}
            onClick={() => onSubmit(nextUnderDev, reason.trim(), confirm.trim())}
          >
            {nextUnderDev ? 'Kunci ke Mode Dev' : 'Buka Rilis Publik'}
          </Button>
        </>
      }
    >
      <ChangePreviewRow
        before={currentUnderDev ? 'Mode Dev (Terbatas)' : 'Rilis Publik (Plus+)'}
        after={nextUnderDev ? 'Mode Dev (Terbatas)' : 'Rilis Publik (Plus+)'}
      />

      <div role="radiogroup" aria-label="Pilih status rilis ILA 3.0" className="grid gap-2.5 sm:grid-cols-2">
        {(
          [
            {
              underDev: true,
              label: 'Mode Dev (Terbatas)',
              desc: 'Hanya Admin, Superadmin, dan pengguna allowlist beta. Pioneer & Plus di luar allowlist melihat status Dalam Pengembangan.',
            },
            {
              underDev: false,
              label: 'Rilis Publik (Plus+)',
              desc: 'Terbuka di Radar & Sinyal, saklar metode, serta eksekusi otomatis untuk semua pelanggan Plus+.',
            },
          ] as const
        ).map((opt) => {
          const selected = nextUnderDev === opt.underDev
          return (
            <button
              key={String(opt.underDev)}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setNextUnderDev(opt.underDev)}
              className={cn(
                'flex flex-col items-start rounded-lg border p-3 text-left transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98]',
                selected
                  ? 'border-foreground bg-secondary/50 ring-1 ring-foreground/20'
                  : 'border-border bg-card hover:bg-secondary/25',
              )}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      opt.underDev ? 'bg-amber-500' : 'bg-emerald-500',
                    )}
                    aria-hidden="true"
                  />
                  {opt.label}
                </span>
                {currentUnderDev === opt.underDev && (
                  <span className="text-[10px] text-muted-foreground">Aktif</span>
                )}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">{opt.desc}</p>
            </button>
          )
        })}
      </div>

      <AuditReasonField
        id="modal-ila3-reason"
        value={reason}
        onChange={setReason}
        placeholder="Contoh: pengujian internal ILA 3.0 selesai, siap dibuka untuk pelanggan Plus"
      />

      <FlagConfirmField
        id="modal-ila3-confirm"
        flagKey={ILA3_FLAG_KEY}
        value={confirm}
        onChange={setConfirm}
      />
    </Modal>
  )
}
