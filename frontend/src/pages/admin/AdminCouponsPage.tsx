import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { adminCouponApi } from '@/lib/admin-api'
import {
  dollarsToCents,
  formatDateWIB,
  formatInvoice,
  formatPercent,
  formatUSD,
} from '@/features/admin/lib/format'
import { useDebouncedValue } from '@/features/admin/hooks/use-debounce'
import { Can } from '@/features/admin/components/Can'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { DateTimeRangePicker } from '@/features/admin/components/DateTimeRangePicker'
import { InfoTooltip } from '@/features/admin/components/InfoTooltip'
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Input,
  Label,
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
import type { CouponItem } from '@/types/admin'

const STATUS_TEXT: Record<string, string> = {
  active: 'Berjalan',
  scheduled: 'Terjadwal',
  expired: 'Kedaluwarsa',
  exhausted: 'Habis',
  disabled: 'Dihentikan',
}

const PLAN_OPTIONS: { code: string; label: string }[] = [
  { code: 'basic', label: 'Plus (1 Akun)' },
  { code: 'plus', label: 'Pro 2 Akun' },
  { code: 'plus_3', label: 'Pro 3 Akun' },
  { code: 'plus_5', label: 'Pro 5 Akun' },
  { code: 'plus_10', label: 'Pro 10 Akun' },
]

const PLAN_LABEL: Record<string, string> = Object.fromEntries(
  PLAN_OPTIONS.map((p) => [p.code, p.label]),
)

type RequirementEntry = {
  short: string
  detail: string
}

function parsePlanCodes(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function centsToDollarString(cents?: number): string {
  if (!cents || cents <= 0) return ''
  return (cents / 100).toFixed(2)
}

function buildRequirements(row: CouponItem): RequirementEntry[] {
  const list: RequirementEntry[] = []
  if (row.first_purchase_only) {
    list.push({ short: 'Pembelian ke-1', detail: 'Khusus transaksi berbayar pertama' })
  }
  if (row.require_verified_email) {
    list.push({ short: 'Email terverifikasi', detail: 'Email akun harus sudah terverifikasi' })
  }
  if (row.require_discord_link) {
    list.push(
      row.min_discord_age_days > 0
        ? {
            short: `Discord ≥${row.min_discord_age_days} hari`,
            detail: `Akun Discord tertaut dengan usia minimal ${row.min_discord_age_days} hari`,
          }
        : {
            short: 'Akun Discord',
            detail: 'Wajib menautkan akun Discord',
          },
    )
  }
  if (row.require_discord_member) {
    list.push({ short: 'Member Discord', detail: 'Wajib menjadi anggota server Discord komunitas' })
  }
  if (row.prevent_repeat_free_promo) {
    list.push({
      short: 'Anti klaim ulang',
      detail: 'Akun atau Discord ID yang pernah klaim promo $0 tidak bisa mengulang',
    })
  }
  return list
}

function formatWIBParts(utcIso?: string): { dayMonth: string; year: string; time: string } | null {
  if (!utcIso) return null
  const date = new Date(utcIso)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  }).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return {
    dayMonth: `${get('day')} ${get('month')}`,
    year: get('year'),
    time: `${get('hour')}:${get('minute')}`,
  }
}

function formatValidityRange(row: CouponItem): { primary: string; secondary: string } {
  const start = formatWIBParts(row.starts_at.utc)
  const end = formatWIBParts(row.ends_at.utc)
  if (!start || !end) {
    return {
      primary: formatInvoice(row.starts_at.wib),
      secondary: `sampai ${formatInvoice(row.ends_at.wib)}`,
    }
  }
  const sameDay = start.dayMonth === end.dayMonth && start.year === end.year
  const sameYear = start.year === end.year
  const primary = sameDay
    ? `${start.dayMonth} ${start.year}`
    : sameYear
      ? `${start.dayMonth} – ${end.dayMonth} ${end.year}`
      : `${start.dayMonth} ${start.year} – ${end.dayMonth} ${end.year}`
  const secondary = `${start.time} – ${end.time} WIB`
  return { primary, secondary }
}

export default function AdminCouponsPage() {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(20)
  const debouncedSearch = useDebouncedValue(search, 300)
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<CouponItem | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'coupons', status, debouncedSearch, page, perPage],
    queryFn: () =>
      adminCouponApi.list({ status, q: debouncedSearch, page, per_page: perPage }),
  })

  const rows: CouponItem[] = data?.data ?? []
  const meta = data?.meta
  const totalItems = meta?.total_items ?? meta?.total ?? rows.length
  const totalPages = Math.max(1, meta?.total_pages ?? 1)

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['admin', 'coupons'] })

  const disable = useMutation({
    mutationFn: (id: string) => adminCouponApi.disable(id, 'Dihentikan dari panel admin'),
    onSuccess: () => {
      setNotice({ kind: 'success', text: 'Voucher dihentikan. Riwayat pemakaian tetap utuh.' })
      invalidate()
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal menghentikan voucher.',
      }),
  })

  const closeEditor = () => {
    setCreating(false)
    setEditing(null)
  }

  return (
    <>
      <PageHeader
        title="Kupon & Voucher Promo"
        description="Atur voucher diskon, promo gratis bersyarat Discord, batas stok, dan target paket. Perubahan tidak memengaruhi tagihan yang sudah terbit."
        actions={
          <Can permission="billing.voucher">
            <Button size="sm" onClick={() => setCreating(true)}>
              Buat Voucher Baru
            </Button>
          </Can>
        }
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      {(creating || editing !== null) && (
        <CouponEditorDrawer
          key={editing?.id ?? 'new'}
          initial={editing}
          onClose={closeEditor}
          onDone={(msg) => {
            closeEditor()
            setNotice({ kind: 'success', text: msg })
            invalidate()
          }}
          onError={(message) => setNotice({ kind: 'error', text: message })}
        />
      )}

      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Cari kode atau deskripsi voucher"
            value={search}
            aria-label="Cari kupon"
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
            className="min-w-[200px] flex-1"
          />
          <Select
            aria-label="Filter status kupon"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value)
              setPage(1)
            }}
            className="w-full sm:w-44"
          >
            <option value="">Semua status</option>
            <option value="active">Berjalan</option>
            <option value="scheduled">Terjadwal</option>
            <option value="expired">Kedaluwarsa</option>
            <option value="exhausted">Habis</option>
            <option value="disabled">Dihentikan</option>
          </Select>
        </div>
      </Card>

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Belum ada voucher"
          description="Buat voucher baru untuk mulai menjalankan promo potongan atau akses gratis bersyarat."
        />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Voucher</TableHead>
                <TableHead>Potongan</TableHead>
                <TableHead>Target Paket</TableHead>
                <TableHead>Syarat</TableHead>
                <TableHead className="text-right">Kuota</TableHead>
                <TableHead>Masa Berlaku</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const planCodes = parsePlanCodes(row.applies_to_plans)
                const reqs = buildRequirements(row)
                const visibleReqs = reqs.slice(0, 2)
                const hiddenCount = reqs.length - visibleReqs.length
                const validity = formatValidityRange(row)

                return (
                  <TableRow key={row.id}>
                    <TableCell className="max-w-[220px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-foreground">
                          {row.code}
                        </span>
                        {row.allow_free_checkout && (
                          <Badge
                            variant="outline"
                            className="border-emerald-500/40 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-400"
                          >
                            $0 Gratis
                          </Badge>
                        )}
                        {row.show_on_pricing && (
                          <Badge variant="outline" className="text-[10px]">
                            Tampil di Harga
                          </Badge>
                        )}
                      </div>
                      {row.description && (
                        <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                          {row.description}
                        </p>
                      )}
                    </TableCell>

                    <TableCell className="whitespace-nowrap font-medium tabular-nums">
                      {row.discount_type === 'percent'
                        ? formatPercent(row.discount_value)
                        : formatUSD(row.discount_value)}
                    </TableCell>

                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {planCodes.length === 0 ? (
                          <Badge variant="muted" className="text-[10.5px]">
                            Semua Paket
                          </Badge>
                        ) : (
                          planCodes.map((code) => (
                            <Badge key={code} variant="outline" className="text-[10.5px]">
                              {PLAN_LABEL[code] ?? code}
                            </Badge>
                          ))
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="whitespace-nowrap">
                      {reqs.length === 0 ? (
                        <span className="text-[11.5px] text-muted-foreground">Umum</span>
                      ) : (
                        <div className="flex items-center gap-1">
                          {visibleReqs.map((req) => (
                            <Badge key={req.short} variant="muted" className="text-[10.5px]">
                              {req.short}
                            </Badge>
                          ))}
                          {hiddenCount > 0 && (
                            <RequirementsOverflowBadge count={hiddenCount} items={reqs} />
                          )}
                        </div>
                      )}
                    </TableCell>

                    <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                      <span className="font-semibold text-foreground">{row.redeemed}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        / {row.max_redemptions > 0 ? row.max_redemptions : 'Tanpa batas'}
                      </span>
                    </TableCell>

                    <TableCell className="whitespace-nowrap tabular-nums">
                      <div className="text-xs font-medium text-foreground">{validity.primary}</div>
                      <div className="text-[11px] text-muted-foreground">{validity.secondary}</div>
                      {(row.activation_starts_at?.utc || row.activation_ends_at?.utc) && (
                        <div className="mt-0.5 text-[10.5px] text-muted-foreground">
                          {row.activation_starts_at?.utc && row.activation_ends_at?.utc
                            ? `Paket ${formatDateWIB(row.activation_starts_at.utc)} – ${formatDateWIB(row.activation_ends_at.utc)}`
                            : row.activation_starts_at?.utc
                              ? `Paket mulai ${formatDateWIB(row.activation_starts_at.utc)}`
                              : `Paket berakhir ${formatDateWIB(row.activation_ends_at!.utc)}`}
                        </div>
                      )}
                      {row.allowed_pairs && (
                        <div className="mt-0.5 font-mono text-[10px] text-amber-600 dark:text-amber-400">
                          Pair: {row.allowed_pairs}
                        </div>
                      )}
                    </TableCell>

                    <TableCell className="whitespace-nowrap">
                      <Badge variant={row.status === 'active' ? 'solid' : 'default'}>
                        {STATUS_TEXT[row.status] ?? row.status}
                      </Badge>
                    </TableCell>

                    <TableCell className="whitespace-nowrap text-right">
                      <Can permission="billing.voucher">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => setEditing(row)}>
                            Ubah
                          </Button>
                          {(row.status === 'active' || row.status === 'scheduled') && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive hover:text-destructive"
                              isLoading={disable.isPending}
                              onClick={() => disable.mutate(row.id)}
                            >
                              Hentikan
                            </Button>
                          )}
                        </div>
                      </Can>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          {totalItems > 0 && (
            <div className="border-t border-border px-4 py-3">
              <Pagination
                page={page}
                totalPages={totalPages}
                shown={rows.length}
                total={totalItems}
                unit="voucher"
                pageSize={perPage}
                onPageChange={setPage}
                onPageSizeChange={(next) => {
                  setPerPage(next)
                  setPage(1)
                }}
              />
            </div>
          )}
        </Card>
      )}
    </>
  )
}

function RequirementsOverflowBadge({
  count,
  items,
}: {
  count: number
  items: RequirementEntry[]
}) {
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<{ top: number; left: number; placeAbove: boolean }>({
    top: 0,
    left: 0,
    placeAbove: false,
  })
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const openTimerRef = useRef<number | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const popoverId = useId()

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const updateCoords = () => {
    const el = triggerRef.current
    if (!el || typeof window === 'undefined') return
    const rect = el.getBoundingClientRect()
    const popoverWidth = 272
    const placeAbove = window.innerHeight - rect.bottom < 200 && rect.top > 200
    const left = Math.min(
      Math.max(12, rect.left),
      Math.max(12, window.innerWidth - popoverWidth - 12),
    )
    const top = placeAbove ? rect.top - 8 : rect.bottom + 8
    setCoords({ top, left, placeAbove })
  }

  const openNow = () => {
    clearTimers()
    updateCoords()
    setOpen(true)
  }

  const scheduleOpen = () => {
    clearTimers()
    if (open) return
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null
      updateCoords()
      setOpen(true)
    }, 250)
  }

  const scheduleClose = () => {
    clearTimers()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setOpen(false)
    }, 140)
  }

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const handleScrollOrResize = () => setOpen(false)

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleScrollOrResize, true)
    window.addEventListener('resize', handleScrollOrResize)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleScrollOrResize, true)
      window.removeEventListener('resize', handleScrollOrResize)
    }
  }, [open])

  useEffect(() => () => clearTimers(), [])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={`Lihat semua ${items.length} syarat voucher`}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocus={openNow}
        onBlur={scheduleClose}
        onClick={() => (open ? setOpen(false) : openNow())}
        className="inline-flex h-5 items-center rounded-full border border-border bg-secondary/70 px-1.5 text-[10.5px] font-semibold text-foreground tabular-nums transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        +{count}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="tooltip"
            onMouseEnter={clearTimers}
            onMouseLeave={scheduleClose}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              transform: coords.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="ui-tooltip-enter z-[60] w-[272px] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Semua syarat klaim · {items.length}
            </p>
            <ul className="mt-2 space-y-1.5">
              {items.map((item) => (
                <li key={item.short} className="text-xs leading-snug">
                  <span className="font-medium text-foreground">{item.short}</span>
                  <span className="block text-[11px] text-muted-foreground">{item.detail}</span>
                </li>
              ))}
            </ul>
          </div>,
          document.body,
        )}
    </>
  )
}

function SectionHeading({ title }: { title: string }) {
  return (
    <div className="border-b border-border/70 pb-1.5">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
    </div>
  )
}

function FieldLabel({
  htmlFor,
  children,
  tooltip,
}: {
  htmlFor?: string
  children: string
  tooltip?: string
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor={htmlFor}>{children}</Label>
      {tooltip && <InfoTooltip content={tooltip} label={children} />}
    </div>
  )
}

function CheckboxRow({
  id,
  checked,
  onChange,
  label,
  hint,
}: {
  id: string
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  hint?: string
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-secondary/15 px-3 py-2.5 transition-colors hover:bg-secondary/35">
      <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4 shrink-0 rounded border-border accent-foreground"
        />
        <span className="truncate text-xs font-medium text-foreground">{label}</span>
      </label>
      {hint && <InfoTooltip content={hint} label={label} />}
    </div>
  )
}

function CouponEditorDrawer({
  initial,
  onClose,
  onDone,
  onError,
}: {
  initial: CouponItem | null
  onClose: () => void
  onDone: (message: string) => void
  onError: (message: string) => void
}) {
  const isEdit = Boolean(initial)

  // Identitas & Jadwal
  const [code, setCode] = useState(initial?.code ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [startsAt, setStartsAt] = useState(toDatetimeLocalValue(initial?.starts_at.utc))
  const [endsAt, setEndsAt] = useState(toDatetimeLocalValue(initial?.ends_at.utc))
  const [activationStartsAt, setActivationStartsAt] = useState(
    toDatetimeLocalValue(initial?.activation_starts_at?.utc),
  )
  const [activationEndsAt, setActivationEndsAt] = useState(
    toDatetimeLocalValue(initial?.activation_ends_at?.utc),
  )

  // Potongan & Target Paket
  const [type, setType] = useState<'percent' | 'fixed'>(initial?.discount_type ?? 'percent')
  const [value, setValue] = useState(() => {
    if (!initial) return ''
    return initial.discount_type === 'fixed'
      ? centsToDollarString(initial.discount_value)
      : String(initial.discount_value)
  })
  const [maxDiscount, setMaxDiscount] = useState(
    centsToDollarString(initial?.max_discount_usd_cents),
  )
  const [minAmount, setMinAmount] = useState(centsToDollarString(initial?.min_amount_usd_cents))
  const [allowFreeCheckout, setAllowFreeCheckout] = useState(initial?.allow_free_checkout ?? false)
  const [selectedPlans, setSelectedPlans] = useState<string[]>(() =>
    initial ? parsePlanCodes(initial.applies_to_plans) : [],
  )

  // Kuota & Pembatasan
  const [maxRedemptions, setMaxRedemptions] = useState(
    initial ? String(initial.max_redemptions) : '100',
  )
  const [maxPerUser, setMaxPerUser] = useState(initial ? String(initial.max_per_user) : '1')
  const [firstPurchaseOnly, setFirstPurchaseOnly] = useState(
    initial?.first_purchase_only ?? false,
  )
  const [preventRepeatFreePromo, setPreventRepeatFreePromo] = useState(
    initial?.prevent_repeat_free_promo ?? false,
  )

  // Syarat Verifikasi & Tampilan Harga
  const [requireVerifiedEmail, setRequireVerifiedEmail] = useState(
    initial?.require_verified_email ?? true,
  )
  const [requireDiscordLink, setRequireDiscordLink] = useState(
    initial?.require_discord_link ?? false,
  )
  const [requireDiscordMember, setRequireDiscordMember] = useState(
    initial?.require_discord_member ?? false,
  )
  const [minDiscordAgeDays, setMinDiscordAgeDays] = useState(
    initial ? String(initial.min_discord_age_days) : '30',
  )
  const [showOnPricing, setShowOnPricing] = useState(initial?.show_on_pricing ?? false)
  const [promoBadge, setPromoBadge] = useState(initial?.promo_badge ?? '')
  const [allowedPairs, setAllowedPairs] = useState(initial?.allowed_pairs ?? '')
  const [reason, setReason] = useState('')

  function togglePlan(planCode: string) {
    setSelectedPlans((prev) =>
      prev.includes(planCode) ? prev.filter((p) => p !== planCode) : [...prev, planCode],
    )
  }

  function handleToggleFreeCheckout(checked: boolean) {
    setAllowFreeCheckout(checked)
    if (checked) {
      if (type === 'percent' && !value) setValue('100')
      setPreventRepeatFreePromo(true)
    }
  }

  function handleToggleDiscordLink(checked: boolean) {
    setRequireDiscordLink(checked)
    if (!checked) {
      setRequireDiscordMember(false)
    }
  }

  const validityError =
    startsAt && endsAt && new Date(endsAt).getTime() <= new Date(startsAt).getTime()
      ? 'Waktu berakhir voucher harus lebih lambat dari waktu mulai.'
      : null

  const activationError = (() => {
    if (!activationEndsAt) return null
    const endMs = new Date(activationEndsAt).getTime()
    if (activationStartsAt && endMs <= new Date(activationStartsAt).getTime()) {
      return 'Batas akhir masa aktif paket harus setelah tanggal mulai aktivasi.'
    }
    if (endsAt && new Date(endsAt).getTime() > endMs) {
      return 'Batas klaim voucher tidak boleh melewati batas akhir masa aktif paket.'
    }
    return null
  })()

  const save = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        code: code.trim().toUpperCase(),
        description: description.trim(),
        discount_type: type,
        discount_value:
          type === 'fixed' ? dollarsToCents(value) : Number(value.replace(/[^\d]/g, '')),
        min_amount_usd_cents: minAmount.trim() ? dollarsToCents(minAmount) : 0,
        applies_to_plans: selectedPlans.join(','),
        first_purchase_only: firstPurchaseOnly,
        allow_free_checkout: allowFreeCheckout,
        require_verified_email: requireVerifiedEmail,
        require_discord_link: requireDiscordLink,
        require_discord_member: requireDiscordLink && requireDiscordMember,
        min_discord_age_days: requireDiscordLink ? Math.max(0, Number(minDiscordAgeDays) || 0) : 0,
        prevent_repeat_free_promo: preventRepeatFreePromo,
        show_on_pricing: showOnPricing,
        promo_badge: promoBadge.trim(),
        ...(allowedPairs.trim() || initial?.allowed_pairs
          ? { allowed_pairs: allowedPairs.trim() }
          : {}),
        ...(activationStartsAt.trim()
          ? { activation_starts_at: new Date(activationStartsAt).toISOString() }
          : {}),
        ...(activationEndsAt.trim()
          ? { activation_ends_at: new Date(activationEndsAt).toISOString() }
          : {}),
        starts_at: new Date(startsAt).toISOString(),
        ends_at: new Date(endsAt).toISOString(),
        max_redemptions: Math.max(0, Number(maxRedemptions) || 0),
        max_per_user: Math.max(1, Number(maxPerUser) || 1),
        reason: reason.trim(),
      }
      if (maxDiscount.trim()) {
        payload.max_discount_usd_cents = dollarsToCents(maxDiscount)
      }

      if (initial) {
        await adminCouponApi.update(initial.id, payload)
        return
      }
      await adminCouponApi.create(payload)
    },
    onSuccess: () =>
      onDone(
        isEdit
          ? `Perubahan voucher ${code.trim().toUpperCase()} disimpan.`
          : `Voucher ${code.trim().toUpperCase()} berhasil dibuat.`,
      ),
    onError: (error) =>
      onError(error instanceof Error ? error.message : 'Gagal menyimpan voucher.'),
  })

  const ready =
    code.trim() !== '' &&
    value.trim() !== '' &&
    startsAt !== '' &&
    endsAt !== '' &&
    !validityError &&
    !activationError &&
    (!isEdit || reason.trim().length > 0)

  return (
    <Drawer
      open
      onClose={save.isPending ? () => {} : onClose}
      size="xl"
      title={initial ? `Ubah Voucher ${initial.code}` : 'Buat Voucher Baru'}
      description="Perubahan hanya berlaku untuk klaim baru dan tidak mengubah tagihan yang sudah terbit."
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={save.isPending}
            className="transition-transform active:scale-[0.97]"
          >
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!ready}
            isLoading={save.isPending}
            onClick={() => save.mutate()}
            className="transition-transform active:scale-[0.97]"
          >
            {isEdit ? 'Simpan Perubahan' : 'Simpan Voucher'}
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Identitas & Jadwal */}
        <section className="space-y-3.5">
          <SectionHeading title="Identitas & Jadwal" />
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="coupon-code">Kode Voucher</FieldLabel>
              <Input
                id="coupon-code"
                placeholder="Contoh: LAUNCH2027"
                value={code}
                className="font-mono uppercase"
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="coupon-desc">Deskripsi Ringkas</FieldLabel>
              <Input
                id="coupon-desc"
                placeholder="Contoh: Promo Plus gratis 1 bulan"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <FieldLabel
                htmlFor="coupon-validity-range"
                tooltip="Rentang waktu voucher dapat diklaim oleh pengguna di halaman checkout atau Pre-Register."
              >
                Masa Berlaku Voucher
              </FieldLabel>
              <DateTimeRangePicker
                id="coupon-validity-range"
                startValue={startsAt}
                endValue={endsAt}
                onChange={({ start, end }) => {
                  setStartsAt(start)
                  setEndsAt(end)
                }}
                placeholder="Pilih tanggal mulai dan berakhir voucher"
                emptyStartLabel="Belum dipilih"
                emptyEndLabel="Pilih tanggal berakhir"
                defaultStartTime="00:00"
                defaultEndTime="23:59"
              />
              {validityError && <p className="text-[11px] text-destructive">{validityError}</p>}
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <FieldLabel
                htmlFor="coupon-activation-range"
                tooltip="Kosongkan agar paket langsung aktif 1 bulan sejak diklaim. Isi tanggal mulai untuk menunda aktivasi Pre-Register, dan isi batas akhir agar semua klaim berakhir serentak di tanggal yang sama."
              >
                Masa Aktif Paket · Opsional
              </FieldLabel>
              <DateTimeRangePicker
                id="coupon-activation-range"
                startValue={activationStartsAt}
                endValue={activationEndsAt}
                onChange={({ start, end }) => {
                  setActivationStartsAt(start)
                  setActivationEndsAt(end)
                }}
                placeholder="Langsung aktif saat diklaim · durasi 1 bulan"
                emptyStartLabel="Langsung aktif"
                emptyEndLabel="Durasi 1 bulan"
                defaultStartTime="00:00"
                defaultEndTime="00:00"
                clearable
              />
              {activationError && (
                <p className="text-[11px] text-destructive">{activationError}</p>
              )}
            </div>
          </div>
        </section>

        {/* Potongan & Target Paket */}
        <section className="space-y-3.5">
          <SectionHeading title="Potongan & Target Paket" />
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="coupon-type">Jenis Potongan</FieldLabel>
              <Select
                id="coupon-type"
                value={type}
                onChange={(event) => setType(event.target.value as 'percent' | 'fixed')}
              >
                <option value="percent">Persentase %</option>
                <option value="fixed">Nominal Tetap USD</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="coupon-value">
                {type === 'fixed' ? 'Nilai Potongan USD' : 'Nilai Potongan Persen'}
              </FieldLabel>
              <Input
                id="coupon-value"
                placeholder={type === 'fixed' ? 'Contoh: 10.00' : 'Contoh: 100'}
                value={value}
                inputMode={type === 'fixed' ? 'decimal' : 'numeric'}
                className="tabular-nums"
                onChange={(event) => setValue(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor="coupon-max-disc"
                tooltip="Kosongkan bila tidak ada batas maksimal potongan untuk voucher persentase."
              >
                Batas Potongan Maksimal USD
              </FieldLabel>
              <Input
                id="coupon-max-disc"
                placeholder="Tanpa batas"
                value={maxDiscount}
                inputMode="decimal"
                className="tabular-nums"
                onChange={(event) => setMaxDiscount(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor="coupon-min-amt"
                tooltip="Minimum subtotal paket sebelum diskon agar voucher bisa dipakai."
              >
                Minimum Belanja USD
              </FieldLabel>
              <Input
                id="coupon-min-amt"
                placeholder="0.00"
                value={minAmount}
                inputMode="decimal"
                className="tabular-nums"
                onChange={(event) => setMinAmount(event.target.value)}
              />
            </div>
          </div>

          <CheckboxRow
            id="coupon-allow-free"
            checked={allowFreeCheckout}
            onChange={handleToggleFreeCheckout}
            label="Izinkan checkout gratis $0"
            hint="Langsung mengaktifkan paket tanpa payment gateway saat total tagihan mencapai $0."
          />

          <div className="space-y-2">
            <FieldLabel tooltip="Kosongkan semua pilihan agar voucher berlaku untuk seluruh paket berbayar.">
              Target Paket
            </FieldLabel>
            <div className="grid gap-2 sm:grid-cols-3">
              {PLAN_OPTIONS.map((plan) => {
                const checked = selectedPlans.includes(plan.code)
                return (
                  <label
                    key={plan.code}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/80 px-3 py-2 text-xs font-medium transition-colors hover:bg-secondary/35"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePlan(plan.code)}
                      className="h-4 w-4 rounded border-border accent-foreground"
                    />
                    <span>{plan.label}</span>
                  </label>
                )
              })}
            </div>
          </div>
        </section>

        {/* Kuota & Pembatasan */}
        <section className="space-y-3.5">
          <SectionHeading title="Kuota & Pembatasan" />
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor="coupon-max-redemptions"
                tooltip="Jumlah klaim maksimal di seluruh platform. Isi 0 untuk kuota tanpa batas."
              >
                Kuota Global
              </FieldLabel>
              <Input
                id="coupon-max-redemptions"
                type="number"
                min={0}
                value={maxRedemptions}
                className="tabular-nums"
                onChange={(event) => setMaxRedemptions(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="coupon-max-user">Maksimal Klaim per Akun</FieldLabel>
              <Input
                id="coupon-max-user"
                type="number"
                min={1}
                value={maxPerUser}
                className="tabular-nums"
                onChange={(event) => setMaxPerUser(event.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <CheckboxRow
              id="coupon-first-only"
              checked={firstPurchaseOnly}
              onChange={setFirstPurchaseOnly}
              label="Hanya untuk pembelian pertama"
              hint="Berlaku hanya bagi pengguna yang belum pernah memiliki tagihan lunas."
            />
            <CheckboxRow
              id="coupon-prevent-repeat"
              checked={preventRepeatFreePromo}
              onChange={setPreventRepeatFreePromo}
              label="Cegah klaim ulang promo gratis"
              hint="Akun atau Discord ID yang pernah mengklaim promo $0 tidak dapat mengklaim promo $0 lain."
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <FieldLabel
              htmlFor="coupon-allowed-pairs"
              tooltip="Batasi daftar pair watchlist khusus selama masa promo kupon ini. Pisahkan dengan koma; tambahkan :FEED untuk mengunci server (mis. XAUUSD:FOREXCOM,BTCUSD,BTCUSDT). Kosongkan agar seluruh pair paket terbuka."
            >
              Batas Pair Watchlist · Opsional
            </FieldLabel>
            <Input
              id="coupon-allowed-pairs"
              placeholder="Contoh: XAUUSD:FOREXCOM,BTCUSD,BTCUSDT (kosongkan = bebas)"
              value={allowedPairs}
              className="font-mono text-xs"
              onChange={(event) => setAllowedPairs(event.target.value)}
            />
          </div>
        </section>

        {/* Syarat Verifikasi & Tampilan Harga */}
        <section className="space-y-3.5">
          <SectionHeading title="Syarat Verifikasi & Tampilan Harga" />
          <div className="grid gap-2 sm:grid-cols-2">
            <CheckboxRow
              id="coupon-req-email"
              checked={requireVerifiedEmail}
              onChange={setRequireVerifiedEmail}
              label="Wajib email terverifikasi"
              hint="Menolak klaim bila alamat email pengguna belum terverifikasi."
            />
            <CheckboxRow
              id="coupon-req-discord"
              checked={requireDiscordLink}
              onChange={handleToggleDiscordLink}
              label="Wajib tautkan akun Discord"
              hint="Pengguna wajib menautkan akun Discord via OAuth2. Satu Discord ID hanya berlaku satu kali."
            />
            {requireDiscordLink && (
              <CheckboxRow
                id="coupon-req-member"
                checked={requireDiscordMember}
                onChange={setRequireDiscordMember}
                label="Wajib anggota server Discord"
                hint="Bot memeriksa keanggotaan pengguna langsung di server komunitas sebelum klaim."
              />
            )}
            {requireDiscordLink && (
              <div className="flex flex-col justify-center gap-1.5 rounded-lg border border-border/80 bg-secondary/15 px-3 py-2.5">
                <FieldLabel
                  htmlFor="coupon-discord-age"
                  tooltip="Usia minimal akun Discord dihitung dari tanggal pembuatan akun. Isi 0 untuk menonaktifkan batas usia."
                >
                  Usia Minimum Discord · Hari
                </FieldLabel>
                <Input
                  id="coupon-discord-age"
                  type="number"
                  min={0}
                  max={3650}
                  value={minDiscordAgeDays}
                  className="tabular-nums"
                  onChange={(event) => setMinDiscordAgeDays(event.target.value)}
                />
              </div>
            )}
          </div>

          <div className="grid gap-3.5 pt-1 sm:grid-cols-2">
            <CheckboxRow
              id="coupon-show-pricing"
              checked={showOnPricing}
              onChange={setShowOnPricing}
              label="Tampilkan di halaman Paket & Harga"
              hint="Menampilkan harga coret dan tombol klaim langsung pada kartu paket yang cocok."
            />
            <div className="flex flex-col justify-center gap-1.5">
              <FieldLabel
                htmlFor="coupon-badge"
                tooltip="Teks singkat yang muncul sebagai badge di atas kartu paket saat voucher ditampilkan."
              >
                Label Badge Promo
              </FieldLabel>
              <Input
                id="coupon-badge"
                placeholder="Contoh: Gratis Bulan Pertama"
                value={promoBadge}
                onChange={(event) => setPromoBadge(event.target.value)}
              />
            </div>
          </div>
        </section>

        {isEdit && (
          <div className="flex flex-col gap-1.5 border-t border-border pt-3.5">
            <FieldLabel
              htmlFor="coupon-reason"
              tooltip="Dicatat pada log audit perubahan pengaturan voucher."
            >
              Alasan Perubahan
            </FieldLabel>
            <Input
              id="coupon-reason"
              placeholder="Contoh: Tambah kuota jadi 150"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        )}
      </div>
    </Drawer>
  )
}
