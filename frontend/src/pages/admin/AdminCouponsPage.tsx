import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { adminCouponApi } from '@/lib/admin-api'
import { dollarsToCents, formatInvoice, formatPercent, formatUSD } from '@/features/admin/lib/format'
import { useDebouncedValue } from '@/features/admin/hooks/use-debounce'
import { Can } from '@/features/admin/components/Can'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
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
import type { CouponItem } from '@/types/admin'

const STATUS_TEXT: Record<string, string> = {
  active: 'Berjalan',
  scheduled: 'Terjadwal',
  expired: 'Kedaluwarsa',
  exhausted: 'Habis',
  disabled: 'Dihentikan',
}

const PLAN_OPTIONS: { code: string; label: string }[] = [
  { code: 'plus', label: 'Plus 2 Akun' },
  { code: 'plus_3', label: 'Plus 3 Akun' },
  { code: 'plus_5', label: 'Plus 5 Akun' },
  { code: 'plus_10', label: 'Plus 10 Akun' },
  { code: 'pro', label: 'Pro' },
]

const PLAN_LABEL: Record<string, string> = Object.fromEntries(
  PLAN_OPTIONS.map((p) => [p.code, p.label]),
)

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

  return (
    <>
      <PageHeader
        title="Kupon & Voucher Promo"
        description="Atur voucher diskon, promo gratis bersyarat Discord, batas stok, dan target paket. Perubahan tidak memengaruhi invoice yang sudah terbit."
        actions={
          <Can permission="billing.voucher">
            <Button size="sm" onClick={() => setCreating(true)}>
              Buat Voucher Baru
            </Button>
          </Can>
        }
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      <Modal
        open={creating || editing !== null}
        onClose={() => {
          setCreating(false)
          setEditing(null)
        }}
        title={editing ? `Ubah Voucher ${editing.code}` : 'Buat Voucher Baru'}
        description="Atur potongan, target paket, kuota, dan syarat verifikasi akun secara terpisah."
        size="xl"
      >
        <CouponForm
          key={editing?.id ?? 'new'}
          initial={editing}
          onDone={(msg) => {
            setCreating(false)
            setEditing(null)
            setNotice({ kind: 'success', text: msg })
            invalidate()
          }}
          onCancel={() => {
            setCreating(false)
            setEditing(null)
          }}
          onError={(message) => setNotice({ kind: 'error', text: message })}
        />
      </Modal>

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
          <div className="overflow-x-auto">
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
                  const reqChips: string[] = []
                  if (row.first_purchase_only) reqChips.push('Pembelian ke-1')
                  if (row.require_verified_email) reqChips.push('Email')
                  if (row.require_discord_link) {
                    reqChips.push(
                      row.min_discord_age_days > 0
                        ? `Discord >=${row.min_discord_age_days}h`
                        : 'Discord',
                    )
                  }
                  if (row.require_discord_member) reqChips.push('Member Server')
                  if (row.prevent_repeat_free_promo) reqChips.push('Anti Klaim Ulang')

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
                              Tampil di Pricing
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

                      <TableCell>
                        {reqChips.length === 0 ? (
                          <span className="text-[11.5px] text-muted-foreground">Umum</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {reqChips.map((chip) => (
                              <Badge key={chip} variant="muted" className="text-[10px]">
                                {chip}
                              </Badge>
                            ))}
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

                      <TableCell className="whitespace-nowrap text-[11.5px] text-muted-foreground">
                        <div>{formatInvoice(row.starts_at.wib)}</div>
                        <div>s/d {formatInvoice(row.ends_at.wib)}</div>
                      </TableCell>

                      <TableCell>
                        <Badge variant={row.status === 'active' ? 'solid' : 'default'}>
                          {STATUS_TEXT[row.status] ?? row.status}
                        </Badge>
                      </TableCell>

                      <TableCell className="whitespace-nowrap text-right">
                        <Can permission="billing.voucher">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setEditing(row)}
                            >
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
          </div>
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

function SectionHeading({ step, title, desc }: { step: string; title: string; desc: string }) {
  return (
    <div className="border-b border-border pb-2">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Bagian {step}
      </p>
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <p className="text-[12px] text-muted-foreground">{desc}</p>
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
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/80 bg-secondary/15 px-3 py-2.5 transition-colors hover:bg-secondary/35"
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-border accent-foreground"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-foreground">{label}</span>
        {hint && <span className="mt-0.5 block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
    </label>
  )
}

function CouponForm({
  initial,
  onDone,
  onCancel,
  onError,
}: {
  initial: CouponItem | null
  onDone: (message: string) => void
  onCancel?: () => void
  onError: (message: string) => void
}) {
  const isEdit = Boolean(initial)

  // 1. Identitas & Jadwal
  const [code, setCode] = useState(initial?.code ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [startsAt, setStartsAt] = useState(toDatetimeLocalValue(initial?.starts_at.utc))
  const [endsAt, setEndsAt] = useState(toDatetimeLocalValue(initial?.ends_at.utc))
  const [activationStartsAt, setActivationStartsAt] = useState(
    toDatetimeLocalValue(initial?.activation_starts_at?.utc),
  )

  // 2. Potongan & Target Paket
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

  // 3. Kuota & Pembatasan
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

  // 4. Syarat Verifikasi Discord & Tampilan Publik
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
        ...(activationStartsAt.trim()
          ? { activation_starts_at: new Date(activationStartsAt).toISOString() }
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
    (!isEdit || reason.trim().length > 0)

  return (
    <div className="space-y-6">
      {/* Bagian 1: Identitas & Masa Berlaku */}
      <section className="space-y-3">
        <SectionHeading
          step="1"
          title="Identitas & Masa Berlaku"
          desc="Kode voucher dan rentang waktu aktifnya promo."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-code">Kode Voucher</Label>
            <Input
              id="coupon-code"
              placeholder="Contoh: JANUARIPLUS"
              value={code}
              className="font-mono uppercase"
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-desc">Deskripsi Internal / Ringkas</Label>
            <Input
              id="coupon-desc"
              placeholder="Contoh: Promo Plus gratis 1 bulan pertama"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-start">Mulai Berlaku</Label>
            <Input
              id="coupon-start"
              type="datetime-local"
              value={startsAt}
              onChange={(event) => setStartsAt(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-end">Berakhir Pada</Label>
            <Input
              id="coupon-end"
              type="datetime-local"
              value={endsAt}
              onChange={(event) => setEndsAt(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <Label htmlFor="coupon-activation-start">
              Jadwal Mulai Aktif Paket (opsional · Pre-Register)
            </Label>
            <Input
              id="coupon-activation-start"
              type="datetime-local"
              value={activationStartsAt}
              onChange={(event) => setActivationStartsAt(event.target.value)}
            />
            <p className="text-[11px] text-muted-foreground">
              Kosongkan untuk aktif langsung saat klaim. Isi mis. 1 Jan 2027 00:00 agar paket gratis 1 bulan dari Pre-Register mulai aktif tepat pada tanggal peluncuran.
            </p>
          </div>
        </div>
      </section>

      {/* Bagian 2: Potongan & Target Paket */}
      <section className="space-y-3">
        <SectionHeading
          step="2"
          title="Potongan & Target Paket"
          desc="Atur besaran diskon, izin checkout gratis $0, serta paket mana saja yang boleh memakai voucher ini."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-type">Jenis Potongan</Label>
            <Select
              id="coupon-type"
              value={type}
              onChange={(event) => setType(event.target.value as 'percent' | 'fixed')}
            >
              <option value="percent">Persen (%)</option>
              <option value="fixed">Nominal Tetap (USD)</option>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-value">
              {type === 'fixed' ? 'Nilai Potongan (USD, mis. 15.00)' : 'Nilai Potongan (%)'}
            </Label>
            <Input
              id="coupon-value"
              placeholder={type === 'fixed' ? '10.00' : '100'}
              value={value}
              inputMode={type === 'fixed' ? 'decimal' : 'numeric'}
              onChange={(event) => setValue(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-max-disc">Batas Potongan Maksimal (USD, opsional)</Label>
            <Input
              id="coupon-max-disc"
              placeholder="Kosongkan bila tanpa batas"
              value={maxDiscount}
              inputMode="decimal"
              onChange={(event) => setMaxDiscount(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-min-amt">Minimum Belanja (USD, opsional)</Label>
            <Input
              id="coupon-min-amt"
              placeholder="0.00"
              value={minAmount}
              inputMode="decimal"
              onChange={(event) => setMinAmount(event.target.value)}
            />
          </div>
        </div>

        <CheckboxRow
          id="coupon-allow-free"
          checked={allowFreeCheckout}
          onChange={handleToggleFreeCheckout}
          label="Izinkan Checkout Gratis ($0)"
          hint="Melewati batas harga minimum (pricing guard) dan langsung mengaktifkan paket tanpa payment gateway saat total menjadi $0."
        />

        <div className="space-y-1.5">
          <Label>Target Paket (kosongkan semua untuk berlaku di seluruh paket berbayar)</Label>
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

      {/* Bagian 3: Kuota & Pembatasan */}
      <section className="space-y-3">
        <SectionHeading
          step="3"
          title="Kuota & Pembatasan"
          desc="Kendalikan jumlah klaim global dan aturan kelayakan transaksi."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-max-redemptions">Kuota Global (0 = tanpa batas)</Label>
            <Input
              id="coupon-max-redemptions"
              type="number"
              min={0}
              value={maxRedemptions}
              onChange={(event) => setMaxRedemptions(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="coupon-max-user">Maksimal Klaim per Akun</Label>
            <Input
              id="coupon-max-user"
              type="number"
              min={1}
              value={maxPerUser}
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
            hint="Hanya pengguna yang belum pernah memiliki tagihan lunas."
          />
          <CheckboxRow
            id="coupon-prevent-repeat"
            checked={preventRepeatFreePromo}
            onChange={setPreventRepeatFreePromo}
            label="Cegah klaim ulang promo gratis"
            hint="Akun atau Discord ID yang pernah klaim promo $0 tidak bisa mengklaim promo $0 lain."
          />
        </div>
      </section>

      {/* Bagian 4: Syarat Verifikasi Discord & Tampilan Publik */}
      <section className="space-y-3">
        <SectionHeading
          step="4"
          title="Syarat Verifikasi & Tampilan Pricing"
          desc="Syarat anti-abuse yang divalidasi langsung oleh backend saat pengguna cek harga dan checkout."
        />
        <div className="grid gap-2 sm:grid-cols-2">
          <CheckboxRow
            id="coupon-req-email"
            checked={requireVerifiedEmail}
            onChange={setRequireVerifiedEmail}
            label="Wajib email terverifikasi"
            hint="Menolak klaim bila email pengguna belum diverifikasi."
          />
          <CheckboxRow
            id="coupon-req-discord"
            checked={requireDiscordLink}
            onChange={handleToggleDiscordLink}
            label="Wajib tautkan akun Discord"
            hint="Pengguna harus menautkan akun Discord via OAuth2. Satu Discord ID hanya bisa dipakai sekali."
          />
          {requireDiscordLink && (
            <CheckboxRow
              id="coupon-req-member"
              checked={requireDiscordMember}
              onChange={setRequireDiscordMember}
              label="Wajib anggota server Discord"
              hint="Bot memeriksa keanggotaan pengguna secara langsung di server komunitas."
            />
          )}
          {requireDiscordLink && (
            <div className="flex flex-col justify-center gap-1 rounded-lg border border-border/80 bg-secondary/15 px-3 py-2.5">
              <Label htmlFor="coupon-discord-age" className="text-xs">
                Usia Minimum Akun Discord (hari)
              </Label>
              <Input
                id="coupon-discord-age"
                type="number"
                min={0}
                max={3650}
                value={minDiscordAgeDays}
                onChange={(event) => setMinDiscordAgeDays(event.target.value)}
              />
            </div>
          )}
        </div>

        <div className="grid gap-3 pt-1 sm:grid-cols-2">
          <CheckboxRow
            id="coupon-show-pricing"
            checked={showOnPricing}
            onChange={setShowOnPricing}
            label="Tampilkan otomatis di halaman Paket & Harga"
            hint="Menampilkan harga coret dan tombol klaim voucher langsung pada kartu paket yang cocok."
          />
          <div className="flex flex-col justify-center gap-1">
            <Label htmlFor="coupon-badge">Label Badge Promo (opsional)</Label>
            <Input
              id="coupon-badge"
              placeholder="Contoh: Promo Bulan Pertama Gratis"
              value={promoBadge}
              onChange={(event) => setPromoBadge(event.target.value)}
            />
          </div>
        </div>
      </section>

      {isEdit && (
        <div className="flex flex-col gap-1 border-t border-border pt-3">
          <Label htmlFor="coupon-reason">Alasan Perubahan (wajib untuk jejak audit)</Label>
          <Input
            id="coupon-reason"
            placeholder="Contoh: Tambah kuota menjadi 150 pengguna"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-border pt-3">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Batal
          </Button>
        )}
        <Button type="button" disabled={!ready} isLoading={save.isPending} onClick={() => save.mutate()}>
          {isEdit ? 'Simpan Perubahan' : 'Simpan Voucher'}
        </Button>
      </div>
    </div>
  )
}
