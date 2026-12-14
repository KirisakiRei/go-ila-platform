import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, CalendarClock, Crown, Sparkles, Tag, X } from 'lucide-react'
import { PricingCardGrid } from '@/components/pricing/PricingCardGrid'
import { request } from '@/lib/http'
import { publicPlanApi } from '@/lib/admin-api'
import { tierLabel, TIER_SUMMARY } from '@/lib/tier'
import { formatIDR, formatInvoice, formatUSD } from '@/features/admin/lib/format'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Input,
  Label,
  Modal,
  PageHeader,
  Pagination,
  Skeleton,
  usePaginasiLokal,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import { BillingMobileView } from '@/pages/components/BillingMobileView'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import type { BillingSubscription, PublicPlan } from '@/types/admin'
import type { TimePair } from '@/types/api'

type Invoice = {
  id: string
  number: string
  plan_code: string
  rail?: string
  total_usd_cents: number
  total_idr?: number
  status: string
  created_at: TimePair
  paid_at?: TimePair
}

const STATUS_TEXT: Record<string, string> = {
  pending: 'Menunggu pembayaran',
  paid: 'Lunas',
  expired: 'Kedaluwarsa',
  cancelled: 'Dibatalkan',
  refunded: 'Dikembalikan',
}

export default function BillingPage() {
  const navigate = useNavigate()
  const { user } = useAuthContext()
  const queryClient = useQueryClient()

  const [modalRedeem, setModalRedeem] = useState(false)
  const [creditCode, setCreditCode] = useState('')
  const [redeemNotice, setRedeemNotice] = useState<string | null>(null)
  const [downgradeTarget, setDowngradeTarget] = useState<PublicPlan | null>(null)
  const [billingNotice, setBillingNotice] = useState<string | null>(null)

  const plans = useQuery({ queryKey: ['billing', 'my-plans'], queryFn: publicPlanApi.listMine })
  const invoices = useQuery({
    queryKey: ['billing', 'invoices'],
    queryFn: () => request<Invoice[]>('/billing/invoices'),
  })
  const paginasiInvoice = usePaginasiLokal(invoices.data)
  const subscription = useQuery({
    queryKey: ['billing', 'subscription'],
    queryFn: () => request<BillingSubscription | null>('/billing/subscription'),
  })

  const redeem = useMutation({
    mutationFn: () =>
      request<{ balance_usd_cents: number }>('/billing/credit/redeem', {
        method: 'POST',
        body: { code: creditCode.trim().toUpperCase() },
      }),
    onSuccess: (data) => {
      setRedeemNotice(`Kode berhasil ditukar! Saldo kredit Anda: ${formatUSD(data.balance_usd_cents)}.`)
      setCreditCode('')
      void queryClient.invalidateQueries({ queryKey: ['billing'] })
    },
    onError: (err) =>
      setRedeemNotice(err instanceof Error ? err.message : 'Kode kredit tidak valid atau sudah kedaluwarsa.'),
  })

  const scheduleDowngrade = useMutation({
    mutationFn: (planCode: string) =>
      request<BillingSubscription>('/billing/downgrade/schedule', {
        method: 'POST',
        body: { plan_code: planCode },
      }),
    onSuccess: (data) => {
      setDowngradeTarget(null)
      setBillingNotice(
        `Perubahan ke paket ${tierLabel(data.scheduled_plan_code)} dijadwalkan aktif di akhir periode berjalan.`,
      )
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] })
    },
    onError: (err) => {
      setBillingNotice(err instanceof Error ? err.message : 'Gagal menjadwalkan perubahan paket.')
      setDowngradeTarget(null)
    },
  })

  const cancelDowngrade = useMutation({
    mutationFn: () =>
      request<BillingSubscription>('/billing/downgrade/schedule', {
        method: 'DELETE',
      }),
    onSuccess: () => {
      setBillingNotice('Jadwal perubahan paket dibatalkan. Paket aktif Anda tetap berjalan normal.')
      void queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] })
    },
    onError: (err) =>
      setBillingNotice(err instanceof Error ? err.message : 'Gagal membatalkan jadwal perubahan paket.'),
  })

  const currentTier = user?.tier ?? 'free'
  const isPioneer = currentTier === 'pioneer'
  const isFreeTier = currentTier === 'free'
  const visiblePlans = (plans.data ?? []).filter((p) => p.code !== 'pioneer' && p.code !== 'ultimate')
  const hasActivePaidSub = Boolean(
    subscription.data &&
      subscription.data.status === 'active' &&
      subscription.data.plan_code !== 'free',
  )

  const handleSelectPlan = (
    plan: PublicPlan,
    action: 'checkout' | 'renew' | 'upgrade' | 'downgrade',
  ) => {
    setBillingNotice(null)
    if (action === 'downgrade') {
      setDowngradeTarget(plan)
      return
    }
    const qs = new URLSearchParams({ paket: plan.code })
    if (isFreeTier && action === 'checkout' && plan.active_promo?.code) {
      qs.set('voucher', plan.active_promo.code)
    }
    navigate(`/langganan/bayar?${qs.toString()}`)
  }

  const featuredPromo = isFreeTier ? (visiblePlans.find((p) => p.active_promo)?.active_promo ?? null) : null

  return (
    <>
      {/* Tampilan Mobile (< lg) */}
      <BillingMobileView
        userName={user?.name ?? 'Pengguna ILA'}
        userEmail={user?.email ?? ''}
        currentTier={currentTier}
        plans={visiblePlans}
        plansLoading={plans.isLoading}
        subscription={subscription.data ?? null}
        hasActivePaidSub={hasActivePaidSub}
        invoices={invoices.data ?? []}
        invoicesLoading={invoices.isLoading}
        onOpenRedeem={() => setModalRedeem(true)}
        onSelectPlan={handleSelectPlan}
        onCancelScheduledDowngrade={() => cancelDowngrade.mutate()}
        cancellingDowngrade={cancelDowngrade.isPending}
      />

      {/* Tampilan Desktop (>= lg) */}
      <div className="hidden flex-col gap-6 lg:flex">
        <PageHeader
          title="Subscription & Billing"
          description="Kelola paket langganan aktif, bandingkan benefit secara transparan, dan riwayat tagihan resmi."
          actions={
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => navigate('/dashboard')} className="gap-1.5 text-xs">
                <ArrowLeft className="h-3.5 w-3.5" />
                Kembali ke Dashboard
              </Button>
              <Button variant="outline" size="sm" onClick={() => setModalRedeem(true)} className="gap-1.5 text-xs">
                <Tag className="h-3.5 w-3.5" />
                Tukar Kode Kredit
              </Button>
            </div>
          }
        />

        {billingNotice && <Alert>{billingNotice}</Alert>}

        {featuredPromo && !isPioneer && (
          <Card className="border-emerald-500/30 bg-emerald-500/[0.06]">
            <CardContent className="flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-500/15 text-[10.5px] text-emerald-700 dark:text-emerald-400"
                  >
                    {featuredPromo.badge || 'Promo Aktif'}
                  </Badge>
                  <span className="font-mono text-xs font-semibold text-foreground">
                    Kode: {featuredPromo.code}
                  </span>
                  {featuredPromo.max_redemptions > 0 && (
                    <span className="text-[11.5px] text-muted-foreground tabular-nums">
                      Sisa {featuredPromo.remaining_quota} dari {featuredPromo.max_redemptions} kuota
                    </span>
                  )}
                </div>
                <p className="text-[12.5px] text-muted-foreground">
                  {featuredPromo.description ||
                    'Pilih paket yang bertanda promo untuk otomatis menerapkan kode voucher saat checkout.'}
                  {featuredPromo.require_discord_link
                    ? ` Memerlukan akun Discord tertaut${featuredPromo.min_discord_age_days > 0 ? ` (usia minimal ${featuredPromo.min_discord_age_days} hari)` : ''}${featuredPromo.require_discord_member ? ' dan bergabung di server komunitas' : ''}.`
                    : ''}
                </p>
              </div>
              <Button size="sm" variant="outline" asChild className="shrink-0 text-xs">
                <Link to="/pengaturan?tab=profil">Cek Tautan Discord</Link>
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Status Khusus Pioneer (Inner Circle / Invite Only) */}
        {isPioneer && (
          <Card className="border-foreground/30 bg-gradient-to-r from-card to-secondary/40">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-foreground text-background">
                  <Crown className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold tracking-tight text-foreground">
                      Paket Pioneer (Undangan Khusus)
                    </h3>
                    <Badge variant="solid" className="text-[10px]">
                      Inner Circle
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {TIER_SUMMARY.pioneer.description}
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-lg border border-border bg-background/80 px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                Akses penuh aktif · tidak perlu checkout
              </span>
            </CardContent>
          </Card>
        )}

        {/* Langganan Aktif */}
        {!isPioneer && subscription.data && (
          <Card className="border-border bg-gradient-to-r from-card to-secondary/30">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-foreground text-background">
                  <Sparkles className="h-5 w-5" />
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold tracking-tight">
                      Langganan Aktif: Paket {tierLabel(subscription.data.plan_code)}
                    </h3>
                    <Badge variant="solid" className="text-[10px]">
                      {subscription.data.status === 'active' ? 'Aktif' : subscription.data.status}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Berlaku hingga {formatInvoice(subscription.data.period_end?.wib)} WIB
                  </p>
                </div>
              </div>

              {subscription.data.scheduled_plan_code ? (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs">
                  <CalendarClock className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <span className="text-foreground">
                    Terjadwal ganti ke <strong>{tierLabel(subscription.data.scheduled_plan_code)}</strong> di akhir periode
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-[11px]"
                    disabled={cancelDowngrade.isPending}
                    onClick={() => cancelDowngrade.mutate()}
                  >
                    <X className="h-3 w-3" />
                    Batalkan
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}

        {/* Katalog Paket 3 Kartu (Free, Basic, Plus 2/3/5/10 Akun) */}
        <div className="space-y-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Pilih Paket Langganan</h2>
            <p className="text-xs text-muted-foreground">
              Upgrade di tengah periode otomatis dipotong prorata dari sisa masa aktif paket Anda.
            </p>
          </div>

          {plans.isLoading ? (
            <div className="grid gap-5 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-[440px] w-full rounded-2xl" />
              ))}
            </div>
          ) : (
            <PricingCardGrid
              plans={visiblePlans}
              mode="billing"
              currentTier={currentTier}
              hasActivePaidSub={hasActivePaidSub}
              scheduledPlanCode={subscription.data?.scheduled_plan_code}
              onSelectPlan={handleSelectPlan}
            />
          )}
        </div>

        {/* Riwayat Tagihan */}
        <div className="space-y-3 pt-4">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Riwayat Tagihan &amp; Invoice</h2>
            <p className="text-xs text-muted-foreground">
              Daftar seluruh invoice transaksi langganan akun Anda.
            </p>
          </div>

          <Card>
            <CardContent className="p-0">
              {invoices.isLoading && <Skeleton className="h-32 w-full" />}
              {invoices.data && invoices.data.length === 0 && (
                <div className="p-6">
                  <EmptyState
                    title="Belum ada tagihan"
                    description="Riwayat tagihan akan otomatis muncul setelah Anda menyelesaikan checkout paket."
                  />
                </div>
              )}
              {invoices.data && invoices.data.length > 0 && (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Nomor Tagihan</TableHead>
                        <TableHead>Paket</TableHead>
                        <TableHead className="text-right">Total Biaya</TableHead>
                        <TableHead>Status Pembayaran</TableHead>
                        <TableHead>Waktu Terbit (WIB)</TableHead>
                        <TableHead className="text-right">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginasiInvoice.baris.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="font-mono text-xs font-semibold">{row.number}</TableCell>
                          <TableCell className="text-xs font-medium">{tierLabel(row.plan_code)}</TableCell>
                          <TableCell className="text-right text-xs font-semibold tabular-nums">
                            <span>{formatUSD(row.total_usd_cents)}</span>
                            {row.rail === 'fiat' && row.total_idr ? (
                              <span className="block text-[10.5px] font-normal text-muted-foreground">
                                {formatIDR(row.total_idr)}
                              </span>
                            ) : row.rail === 'crypto' ? (
                              <span className="block text-[10.5px] font-normal text-muted-foreground">USDT</span>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-xs">
                            <Badge
                              variant={row.status === 'paid' ? 'solid' : row.status === 'pending' ? 'outline' : 'muted'}
                              className="text-[10.5px]"
                            >
                              {STATUS_TEXT[row.status] ?? row.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {formatInvoice(row.created_at.wib)}
                          </TableCell>
                          <TableCell className="text-right text-xs">
                            {row.status === 'pending' ? (
                              <Button size="sm" variant="outline" asChild className="h-7 px-2.5 text-[11px]">
                                <Link to={`/langganan/bayar?invoice=${encodeURIComponent(row.number)}`}>
                                  Lanjutkan Bayar
                                </Link>
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {invoices.data && invoices.data.length > 0 && (
                <div className="border-t border-border px-3 py-2">
                  <Pagination
                    page={paginasiInvoice.page}
                    totalPages={paginasiInvoice.totalPages}
                    shown={paginasiInvoice.baris.length}
                    total={paginasiInvoice.total}
                    unit="tagihan"
                    pageSize={paginasiInvoice.pageSize}
                    onPageChange={paginasiInvoice.setPage}
                    onPageSizeChange={paginasiInvoice.setPageSize}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Modal Konfirmasi Jadwalkan Downgrade Akhir Periode */}
      <Modal
        open={Boolean(downgradeTarget)}
        onClose={() => setDowngradeTarget(null)}
        title={downgradeTarget ? `Jadwalkan Ganti ke ${tierLabel(downgradeTarget.code)}` : 'Jadwalkan Ganti Paket'}
        description="Perubahan ke paket yang lebih rendah berlaku mulai akhir periode aktif Anda."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setDowngradeTarget(null)}>
              Batal
            </Button>
            <Button
              size="sm"
              disabled={!downgradeTarget || scheduleDowngrade.isPending}
              onClick={() => downgradeTarget && scheduleDowngrade.mutate(downgradeTarget.code)}
            >
              {scheduleDowngrade.isPending ? 'Menjadwalkan…' : 'Jadwalkan Ganti Paket'}
            </Button>
          </div>
        }
      >
        {downgradeTarget && (
          <div className="space-y-3 py-1 text-xs leading-relaxed text-muted-foreground">
            <p>
              Paket <strong className="text-foreground">{tierLabel(currentTier)}</strong> Anda tetap aktif penuh sampai{' '}
              <strong className="text-foreground">
                {subscription.data?.period_end?.wib
                  ? `${formatInvoice(subscription.data.period_end.wib)} WIB`
                  : 'akhir masa aktif'}
              </strong>
              .
            </p>
            <ul className="list-disc space-y-1.5 pl-4">
              <li>
                Saat periode baru dimulai, tagihan paket{' '}
                <strong className="text-foreground">{tierLabel(downgradeTarget.code)}</strong> (
                {formatUSD(downgradeTarget.price_usd_cents)}/bulan) dibayar penuh tanpa kupon atau voucher.
              </li>
              <li>
                Akun broker Anda yang sudah terhubung tidak akan dihapus. Jika jumlah akun aktif melebihi slot paket
                baru, eksekusi pada akun berlebih akan dijeda sampai Anda memilih akun aktif yang sesuai.
              </li>
            </ul>
          </div>
        )}
      </Modal>

      {/* Modal Redeem Kode Kredit */}
      <Modal
        open={modalRedeem}
        onClose={() => {
          setModalRedeem(false)
          setRedeemNotice(null)
          setCreditCode('')
        }}
        title="Tukar Kode Kredit"
        description="Punya voucher atau kode kredit promosi? Masukkan di bawah untuk menambah saldo pemotong tagihan Anda."
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setModalRedeem(false)
                setRedeemNotice(null)
                setCreditCode('')
              }}
            >
              Tutup
            </Button>
            <Button
              size="sm"
              disabled={creditCode.trim() === '' || redeem.isPending}
              onClick={() => redeem.mutate()}
            >
              {redeem.isPending ? 'Menukar...' : 'Tukar Sekarang'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 py-2">
          {redeemNotice && <Alert>{redeemNotice}</Alert>}
          <div className="space-y-1.5">
            <Label htmlFor="modal-credit-code">Kode Kredit Promosi</Label>
            <Input
              id="modal-credit-code"
              value={creditCode}
              placeholder="Contoh: ILA-KREDIT-2026"
              onChange={(e) => setCreditCode(e.target.value.toUpperCase())}
              className="font-mono text-xs"
            />
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            Saldo kredit yang Anda peroleh dapat digunakan untuk memotong total tagihan saat melakukan checkout paket.
          </p>
        </div>
      </Modal>
    </>
  )
}
