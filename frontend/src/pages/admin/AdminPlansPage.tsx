import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Eye, ShieldCheck } from 'lucide-react'
import { computeDiscountPercent, PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { adminPlanApi } from '@/lib/admin-api'
import { dollarsToCents, formatIDR, formatUSD } from '@/features/admin/lib/format'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import {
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
  Modal,
  PageHeader,
  Skeleton,
} from '@/components/ui'

/**
 * AdminPlansPage mengubah harga jual, harga coret (compare-at), dan batas bawah
 * harga paket, sekaligus menampilkan pratinjau langsung tampilan kartu user.
 */
export default function AdminPlansPage() {
  const queryClient = useQueryClient()
  const { can } = usePermissions()
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'plans'], queryFn: adminPlanApi.list })

  const [editing, setEditing] = useState<string | null>(null)
  const [price, setPrice] = useState('')
  const [compareAt, setCompareAt] = useState('')
  const [reason, setReason] = useState('')
  const [guard, setGuard] = useState('')
  const [guardOpen, setGuardOpen] = useState(false)
  const [notice, setNotice] = useState<AdminNotice | null>(null)

  const editingPlan = useMemo(
    () => (editing ? data?.find((plan) => plan.code === editing) ?? null : null),
    [data, editing],
  )

  const parsedPriceCents = useMemo(() => (price.trim() ? dollarsToCents(price) : 0), [price])
  const parsedCompareAtCents = useMemo(
    () => (compareAt.trim() ? dollarsToCents(compareAt) : 0),
    [compareAt],
  )
  const previewDiscount = computeDiscountPercent(parsedPriceCents, parsedCompareAtCents)
  const compareAtInvalid =
    parsedCompareAtCents > 0 && parsedCompareAtCents <= parsedPriceCents

  const save = useMutation({
    mutationFn: async (code: string) => {
      const target = data?.find((plan) => plan.code === code)
      await adminPlanApi.update(code, {
        name: target?.name ?? code,
        price_usd_cents: parsedPriceCents,
        compare_at_usd_cents: compareAtInvalid ? 0 : parsedCompareAtCents,
        description: target?.description ?? '',
        features: target?.features ?? {},
        reason: reason.trim(),
      })
      if (guard.trim()) {
        await adminPlanApi.setGuard(code, {
          min_price_usd_cents: dollarsToCents(guard),
          reason: reason.trim(),
        })
      }
    },
    onSuccess: () => {
      const withGuard = guard.trim().length > 0
      setNotice({
        kind: 'success',
        text: withGuard
          ? 'Harga, diskon, dan batas bawah harga diperbarui. Invoice lama tidak berubah.'
          : 'Harga dan diskon paket diperbarui. Invoice lama tidak berubah.',
      })
      setEditing(null)
      setPrice('')
      setCompareAt('')
      setGuard('')
      setGuardOpen(false)
      setReason('')
      void queryClient.invalidateQueries({ queryKey: ['admin', 'plans'] })
      void queryClient.invalidateQueries({ queryKey: ['public', 'plans'] })
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal menyimpan perubahan paket.',
      }),
  })

  const publicPreviewPlans = useMemo(
    () => (data ?? []).filter((p) => p.active && p.is_public !== false && p.code !== 'pioneer' && p.code !== 'ultimate'),
    [data],
  )

  if (isLoading) return <Skeleton className="h-64 w-full" />
  if (!data || data.length === 0) {
    return <EmptyState title="Belum ada paket" description="Jalankan migrasi untuk mengisi paket bawaan." />
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Paket & Harga"
        description="Harga jual dan harga coret di sini langsung menjadi acuan katalog publik dan invoice berikutnya."
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      {/* Pratinjau Langsung Kartu Pricing Tampilan User */}
      {publicPreviewPlans.length > 0 && (
        <Card>
          <CardHeader className="pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <CardTitle className="text-sm">Pratinjau Kartu Harga · Tampilan Pengguna</CardTitle>
              </div>
              <Badge variant="outline" className="text-[11px]">
                Interaktif · klik 2 / 3 / 5 / 10 Akun
              </Badge>
            </div>
            <CardDescription>
              Tampilan ini memakai komponen yang sama persis dengan halaman Harga publik dan Langganan.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PricingCardGrid plans={publicPreviewPlans} mode="preview" />
          </CardContent>
        </Card>
      )}

      {/* Katalog Semua Plan (termasuk varian Plus, Pioneer privat, dan Ultimate legacy) */}
      <div className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Daftar Semua Varian Paket
          </h2>
          <p className="text-xs text-muted-foreground">
            Kelola harga jual, harga coret, dan batas bawah untuk setiap varian.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((plan) => {
            const isPrivate = plan.is_public === false || plan.code === 'pioneer'
            const isLegacy = plan.code === 'ultimate'
            const discountPct =
              plan.discount_percent && plan.discount_percent > 0
                ? plan.discount_percent
                : computeDiscountPercent(plan.price_usd_cents, plan.compare_at_usd_cents)
            const maxSymbolsNum = Number(plan.features.max_symbols ?? 0)
            const maxIla3Num = Number(plan.features.max_symbols_ila3 ?? 0)
            const maxDailyNum = Number(plan.features.max_daily_trades ?? 0)

            return (
              <Card key={plan.code} className={isLegacy ? 'opacity-75' : undefined}>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base">{plan.name}</CardTitle>
                    <div className="flex items-center gap-1.5">
                      {isLegacy && (
                        <Badge variant="outline" className="text-[10px]">
                          Legacy
                        </Badge>
                      )}
                      {isPrivate && !isLegacy && (
                        <Badge variant="outline" className="text-[10px]">
                          Privat
                        </Badge>
                      )}
                      <Badge variant={plan.active ? 'solid' : 'default'}>
                        {plan.active ? 'Aktif' : 'Nonaktif'}
                      </Badge>
                    </div>
                  </div>
                  <CardDescription>{plan.description}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div>
                    {plan.code !== 'pioneer' &&
                    plan.compare_at_usd_cents &&
                    plan.compare_at_usd_cents > plan.price_usd_cents &&
                    discountPct > 0 ? (
                      <div className="mb-1 flex items-center gap-2">
                        <span className="text-xs text-muted-foreground line-through tabular-nums">
                          {formatUSD(plan.compare_at_usd_cents)}
                        </span>
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                          Hemat {discountPct}%
                        </span>
                      </div>
                    ) : null}

                    <p className="text-lg font-semibold tabular-nums">
                      {plan.code === 'pioneer' ? 'Undangan Khusus' : formatUSD(plan.price_usd_cents)}
                    </p>
                    {plan.code !== 'pioneer' && plan.estimated_idr ? (
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        ≈ {formatIDR(plan.estimated_idr)}
                      </p>
                    ) : null}
                  </div>

                  <dl className="flex flex-col gap-1 text-[12px] text-muted-foreground tabular-nums">
                    <div className="flex justify-between">
                      <dt>Batas akun</dt>
                      <dd>{plan.features.account_limit ?? '—'}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Pair ILA 2.0</dt>
                      <dd>
                        {maxSymbolsNum < 0 ? 'Tanpa batas' : `${plan.features.max_symbols ?? '—'} pair`}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Limit trade / hari</dt>
                      <dd>
                        {maxDailyNum < 0
                          ? 'Tanpa batas'
                          : maxDailyNum === 0
                            ? 'Nonaktif'
                            : `${maxDailyNum}`}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Eksekusi otomatis</dt>
                      <dd>{plan.features.auto_execute === 'true' ? 'Ya' : 'Tidak'}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Local Connector</dt>
                      <dd>{plan.features.local_connector === 'true' ? 'Ya' : 'Tidak'}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>ILA AI / hari</dt>
                      <dd>
                        {Number(plan.features.ai_daily_quota ?? 0) > 0
                          ? `${plan.features.ai_daily_quota} chat`
                          : 'Tidak'}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>ILA 3.0</dt>
                      <dd>
                        {maxIla3Num < 0
                          ? plan.ila3_coming_soon
                            ? 'Semua pair · Segera'
                            : 'Tanpa batas'
                          : maxIla3Num > 0
                            ? `${maxIla3Num} pair`
                            : 'Tidak'}
                      </dd>
                    </div>
                  </dl>

                  {can('billing.plan') && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2"
                      onClick={() => {
                        setEditing(plan.code)
                        setPrice(String(plan.price_usd_cents / 100))
                        setCompareAt(
                          plan.compare_at_usd_cents && plan.compare_at_usd_cents > 0
                            ? String(plan.compare_at_usd_cents / 100)
                            : '',
                        )
                        setGuard('')
                        setGuardOpen(false)
                        setReason('')
                      }}
                    >
                      Ubah harga
                    </Button>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>

      <Modal
        open={Boolean(editing)}
        onClose={() => {
          setEditing(null)
          setGuardOpen(false)
        }}
        title={
          editing
            ? `Ubah Harga Paket ${editingPlan?.name ?? editing}`
            : 'Ubah Harga'
        }
        description="Harga baru langsung berlaku di katalog publik dan tagihan berikutnya. Tagihan lama tidak berubah."
        size="md"
      >
        {editing && (
          <div className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`price-${editing}`}>Harga jual USD</Label>
              <Input
                id={`price-${editing}`}
                value={price}
                inputMode="decimal"
                placeholder="Contoh: 3 atau 5.50"
                onChange={(event) => setPrice(event.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`compare-${editing}`}>Harga coret sebelum diskon USD</Label>
              <Input
                id={`compare-${editing}`}
                value={compareAt}
                inputMode="decimal"
                placeholder="Opsional · kosongkan atau isi 0 untuk nonaktif"
                onChange={(event) => setCompareAt(event.target.value)}
              />
              {compareAtInvalid ? (
                <p className="text-xs text-destructive" role="alert">
                  Harga coret harus lebih besar dari harga jual agar badge diskon tampil.
                </p>
              ) : previewDiscount > 0 ? (
                <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/50 px-3 py-2 text-xs">
                  <span className="text-muted-foreground">Pratinjau badge:</span>
                  <span className="text-muted-foreground line-through tabular-nums">
                    {formatUSD(parsedCompareAtCents)}
                  </span>
                  <span className="font-semibold text-foreground tabular-nums">
                    → {formatUSD(parsedPriceCents)}
                  </span>
                  <Badge variant="solid" className="tabular-nums">
                    Hemat {previewDiscount}%
                  </Badge>
                </div>
              ) : null}
            </div>

            <div className="rounded-lg border border-border bg-secondary/25">
              <button
                type="button"
                aria-expanded={guardOpen}
                onClick={() => setGuardOpen((prev) => !prev)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-secondary/50"
              >
                <span className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Pengaman harga minimum</span>
                  {editingPlan?.min_price_usd_cents ? (
                    <Badge variant="outline" className="text-[10.5px] font-normal tabular-nums">
                      Aktif {formatUSD(editingPlan.min_price_usd_cents)}
                    </Badge>
                  ) : null}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-muted-foreground transition-transform ${guardOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {guardOpen && (
                <div className="space-y-2 border-t border-border px-3 py-3">
                  <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                    Menahan harga jual dan total setelah diskon agar tidak turun di bawah nominal ini. Voucher dengan izin checkout gratis tetap dapat melewati batas ini.
                  </p>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`guard-${editing}`} className="text-xs">
                      Batas bawah baru USD
                    </Label>
                    <Input
                      id={`guard-${editing}`}
                      value={guard}
                      inputMode="decimal"
                      placeholder={
                        editingPlan?.min_price_usd_cents
                          ? `Biarkan kosong untuk tetap ${formatUSD(editingPlan.min_price_usd_cents)}`
                          : 'Contoh: 1.50 · biarkan kosong bila tidak diubah'
                      }
                      onChange={(event) => setGuard(event.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`reason-${editing}`}>Alasan perubahan</Label>
              <Input
                id={`reason-${editing}`}
                value={reason}
                placeholder="Minimal 10 karakter untuk catatan audit"
                onChange={(event) => setReason(event.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => {
                  setEditing(null)
                  setGuardOpen(false)
                }}
              >
                Batal
              </Button>
              <Button
                size="sm"
                disabled={reason.trim().length < 10 || compareAtInvalid || save.isPending}
                onClick={() => save.mutate(editing)}
              >
                {save.isPending ? 'Menyimpan…' : 'Simpan perubahan'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
