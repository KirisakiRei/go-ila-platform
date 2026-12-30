import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronRight, Filter, RotateCcw } from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Card,
  DateRangePicker,
  EmptyState,
  Label,
  MobileSegmentedTabs,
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
  TradeStatusGroup,
  usePaginasiLokal,
} from '@/components/ui'
import { useAccounts, useJournal } from '@/lib/queries'
import { formatDateTime, formatMoney, formatNumber, formatPrice, formatR } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { useIsMobile, useIsTabletOrMobile } from '@/lib/use-mobile-viewport'
import { cn } from '@/lib/utils'
import type { BrokerAccount, JournalEvalStatus, JournalResponse } from '@/types/api'
import { ILA2_SLOTS, ILA3_SLOTS, resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import { JournalSummary } from '@/features/journal/components/JournalSummary'
import { JournalSkippedList } from '@/features/journal/components/JournalSkippedList'
import { JournalEntryCard } from '@/features/journal/components/JournalEntryCard'

function formatAccountOption(account: BrokerAccount): string {
  const nama = account.label?.trim() || account.broker_type.toUpperCase()
  return account.external_account_id ? `${nama} · ${account.external_account_id}` : nama
}

/** Tab memisahkan posisi berjalan, riwayat, dan peluang yang terlewat. */
type Tab = 'aktif' | 'riwayat' | 'terlewat'

const TABS: { id: Tab; label: string; keterangan: string }[] = [
  { id: 'aktif', label: 'Posisi Aktif', keterangan: 'Order yang masih hidup di broker.' },
  { id: 'riwayat', label: 'Riwayat', keterangan: 'Posisi yang sudah ditutup beserta hasilnya.' },
  {
    id: 'terlewat',
    label: 'Tidak Tereksekusi',
    keterangan: 'Sinyal entry yang tidak dieksekusi oleh akun. Tidak memengaruhi PnL akun.',
  },
]

/** Periode jurnal yang bisa dipilih pengguna. */
const PERIODE = [
  { hari: 7, label: '7 hari terakhir' },
  { hari: 30, label: '30 hari terakhir' },
  { hari: 90, label: '90 hari terakhir' },
  { hari: 365, label: '1 tahun terakhir' },
]

/**
 * PositionsPage adalah Jurnal Eksekusi.
 *
 * Halaman ini menjawab tiga pertanyaan yang berbeda, karena itu dipecah per
 * tab alih-alih dicampur dalam satu daftar:
 *  1. Apa yang sedang berjalan?          -> Posisi Aktif
 *  2. Bagaimana hasil yang sudah selesai? -> Riwayat
 *  3. Peluang mana yang terlewat?         -> Tidak Tereksekusi
 *
 * Ringkasan performa selalu terlihat di atas agar pengguna membaca angka
 * sebelum detailnya. Angka ringkasan hanya memakai posisi yang sudah ditutup;
 * posisi berjalan dipisahkan supaya winrate tidak berubah tanpa sebab.
 *
 * Setiap posisi dapat dibuka sebagai accordion berisi chart eksekusi: titik
 * entry, level SL/TP broker, dan garis penghubung ke titik exit.
 */
export default function PositionsPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const targetPositionId = searchParams.get('position')
  const [tab, setTab] = useState<Tab>('aktif')
  const [hari, setHari] = useState(30)
  const [accountId, setAccountId] = useState('')
  const [strategi, setStrategi] = useState('')
  const [cycleKey, setCycleKey] = useState('')
  const [symbol, setSymbol] = useState('')
  const [evalStatus, setEvalStatus] = useState<JournalEvalStatus | ''>('')
  // Rentang tanggal khusus. Dideklarasikan sebelum useJournal karena dipakai
  // sebagai bagian kunci permintaan.
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  /** Halaman dan ukuran daftar peluang terlewat; ikut dikirim ke server. */
  const [peluang, setPeluang] = useState({ page: 1, limit: 20 })

  const cycleSlots = useMemo(() => {
    if (strategi === 'ila-2.0') return ILA2_SLOTS
    if (strategi === 'ila-3.0') return ILA3_SLOTS
    return []
  }, [strategi])

  const selectedCycleSlot = useMemo(
    () => cycleSlots.find((s) => `${s.htf}|${s.ltf}` === cycleKey),
    [cycleSlots, cycleKey],
  )

  const { data: accounts } = useAccounts()
  const accountList = useMemo(() => accounts ?? [], [accounts])
  const accountById = useMemo(
    () => new Map(accountList.map((acc) => [acc.id, acc])),
    [accountList],
  )

  const { data, isLoading, isError, error, isFetching } = useJournal({
    // Rentang tanggal khusus menang atas periode hari: bila pengguna memilih
    // tanggal, itulah yang diminta. Mengirim keduanya membuat server harus
    // memilih, dan hasilnya tidak lagi jelas bagi pengguna.
    ...(from || to ? { from, to } : { days: hari }),
    accountId: accountId || undefined,
    strategy: strategi,
    symbol: symbol,
    htf: selectedCycleSlot?.htf,
    ltf: selectedCycleSlot?.ltf,
    skippedPage: peluang.page,
    skippedLimit: peluang.limit,
    evalStatus,
  })

  const [filterOpen, setFilterOpen] = useState(false)
  const isMobile = useIsMobile()
  const isTabletOrMobile = useIsTabletOrMobile()

  // positions di-memo agar identitasnya stabil: tanpa itu, setiap render
  // menghasilkan array baru dan seluruh useMemo di bawahnya dihitung ulang.
  const positions = useMemo(() => data?.positions ?? [], [data?.positions])
  const skipped = useMemo(() => data?.skipped ?? [], [data?.skipped])
  const skipped_meta = data?.skipped_meta
  const aktif = useMemo(() => positions.filter((pos) => pos.status === 'OPEN'), [positions])
  const riwayat = useMemo(() => positions.filter((pos) => pos.status !== 'OPEN'), [positions])

  /** daftarSimbol menyusun pilihan pair dari posisi dan peluang yang ada. */
  const daftarSimbol = useMemo(() => {
    const unik = new Set<string>()
    for (const pos of positions) unik.add(pos.symbol)
    for (const item of skipped) if (item.symbol) unik.add(item.symbol)
    return [...unik].sort()
  }, [positions, skipped])

  /** jumlahFilter menghitung filter aktif di dalam panel Filter (di luar dropdown akun). */
  const panelFilterAktif = [
    hari !== 30 && !from && !to,
    strategi !== '',
    cycleKey !== '',
    symbol !== '',
    from !== '',
    to !== '',
    evalStatus !== '',
  ].filter(Boolean).length

  const filterAktif = panelFilterAktif + (accountId !== '' ? 1 : 0)

  /** resetFilter mengembalikan filter ke keadaan awal tanpa menyentuh tab. */
  const resetFilter = () => {
    setAccountId('')
    setStrategi('')
    setCycleKey('')
    setSymbol('')
    setEvalStatus('')
    setFrom('')
    setTo('')
    setHari(30)
    setPeluang({ page: 1, limit: peluang.limit })
  }

  const pnlToneClass = (value: number) =>
    value > 0
      ? 'text-emerald-600 dark:text-emerald-400'
      : value < 0
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-foreground'

  const tampil = tab === 'aktif' ? aktif : riwayat
  const paginasiMobile = usePaginasiLokal(tampil, 10)
  const kosong = data && positions.length === 0

  // Kompatibilitas deep-link lama (/posisi?position=<id>) dari Telegram/notifikasi:
  // arahkan langsung ke halaman detail baru tanpa mematahkan tautan lama.
  useEffect(() => {
    if (!targetPositionId) return
    navigate(`/posisi/order/${encodeURIComponent(targetPositionId)}`, { replace: true })
  }, [targetPositionId, navigate])

  return (
    <>
      <PageHeader
        title="Jurnal Eksekusi"
        description="Posisi berjalan, riwayat transaksi, dan sinyal terlewat"
      />

      {/* --- Toolbar Akun Trading & Panel Filter (collapsible) ------------- */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-xs">
            <Label htmlFor="jurnal-akun" className="sr-only">
              Akun Trading
            </Label>
            <Select
              id="jurnal-akun"
              aria-label="Akun Trading"
              className="h-9 py-1.5 text-sm leading-normal"
              value={accountId}
              onChange={(event) => {
                setAccountId(event.target.value)
                setPeluang({ page: 1, limit: peluang.limit })
                paginasiMobile.setPage(1)
              }}
            >
              <option value="">Semua akun trading</option>
              {accountList.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {formatAccountOption(acc)}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {filterAktif > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Reset filter (${filterAktif})`}
                title="Reset filter"
                onClick={() => {
                  resetFilter()
                  paginasiMobile.setPage(1)
                }}
                className="h-9 w-9 gap-1.5 px-0 text-xs text-muted-foreground hover:text-foreground sm:w-auto sm:px-2.5"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Reset</span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={panelFilterAktif > 0 ? `Filter (${panelFilterAktif})` : 'Filter'}
              aria-expanded={filterOpen}
              onClick={() => setFilterOpen((v) => !v)}
              className={cn(
                'relative h-9 w-9 gap-1.5 px-0 text-xs transition-colors sm:w-auto sm:px-3',
                filterOpen || panelFilterAktif > 0
                  ? 'border-foreground bg-foreground text-background hover:bg-foreground/90 hover:text-background'
                  : 'border-border bg-background text-foreground hover:bg-secondary/60 hover:text-foreground',
              )}
            >
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">
                Filter{panelFilterAktif > 0 ? ` (${panelFilterAktif})` : ''}
              </span>
              {panelFilterAktif > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-background px-1 text-[10px] font-bold text-foreground ring-1 ring-foreground sm:hidden"
                >
                  {panelFilterAktif}
                </span>
              )}
            </Button>
          </div>
        </div>

        {filterOpen && (
          <div className="mt-3 border-t border-border/70 pt-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="flex flex-col gap-1">
                <Label htmlFor="jurnal-periode" className="text-xs text-muted-foreground">
                  Periode
                </Label>
                <Select
                  id="jurnal-periode"
                  className="h-9 py-1.5 text-sm leading-normal"
                  value={from || to ? 'custom' : String(hari)}
                  onChange={(event) => {
                    const nilai = event.target.value
                    if (nilai === 'custom') return
                    setFrom('')
                    setTo('')
                    setHari(Number(nilai))
                    setPeluang({ page: 1, limit: peluang.limit })
                    paginasiMobile.setPage(1)
                  }}
                >
                  {PERIODE.map((item) => (
                    <option key={item.hari} value={item.hari}>
                      {item.label}
                    </option>
                  ))}
                  {(from || to) && <option value="custom">Rentang tanggal</option>}
                </Select>
              </div>

              <div className="flex flex-col gap-1">
                <Label htmlFor="jurnal-metode" className="text-xs text-muted-foreground">
                  Metode
                </Label>
                <Select
                  id="jurnal-metode"
                  className="h-9 py-1.5 text-sm leading-normal"
                  value={strategi}
                  onChange={(event) => {
                    setStrategi(event.target.value)
                    setCycleKey('')
                    setPeluang({ page: 1, limit: peluang.limit })
                    paginasiMobile.setPage(1)
                  }}
                >
                  <option value="">Semua metode</option>
                  <option value="ila-2.0">ILA 2.0</option>
                  <option value="ila-3.0">ILA 3.0</option>
                </Select>
              </div>

              <div className="flex flex-col gap-1">
                <Label htmlFor="jurnal-cycle" className="text-xs text-muted-foreground">
                  Cycle
                </Label>
                <Select
                  id="jurnal-cycle"
                  className="h-9 py-1.5 text-sm leading-normal"
                  disabled={strategi === ''}
                  value={strategi === '' ? '' : cycleKey}
                  onChange={(event) => {
                    setCycleKey(event.target.value)
                    setPeluang({ page: 1, limit: peluang.limit })
                    paginasiMobile.setPage(1)
                  }}
                >
                  {strategi === '' ? (
                    <option value="">Pilih metode</option>
                  ) : (
                    <>
                      <option value="">Semua cycle</option>
                      {cycleSlots.map((slot) => {
                        const shortName = slot.cycle.replace(/\s+Cycle$/i, '')
                        return (
                          <option key={`${slot.htf}|${slot.ltf}`} value={`${slot.htf}|${slot.ltf}`}>
                            {shortName} ({slot.htf} → {slot.ltf})
                          </option>
                        )
                      })}
                    </>
                  )}
                </Select>
              </div>

              <div className="flex flex-col gap-1">
                <Label htmlFor="jurnal-pair" className="text-xs text-muted-foreground">
                  Pair
                </Label>
                <Select
                  id="jurnal-pair"
                  className="h-9 py-1.5 text-sm leading-normal"
                  value={symbol}
                  onChange={(event) => {
                    setSymbol(event.target.value)
                    setPeluang({ page: 1, limit: peluang.limit })
                    paginasiMobile.setPage(1)
                  }}
                >
                  <option value="">Semua pair</option>
                  {daftarSimbol.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
                <Label htmlFor="jurnal-tanggal" className="text-xs text-muted-foreground">
                  Rentang tanggal
                </Label>
                <DateRangePicker
                  id="jurnal-tanggal"
                  ariaLabel="Rentang tanggal"
                  from={from}
                  to={to}
                  onChange={(next) => {
                    setFrom(next.from)
                    setTo(next.to)
                    setPeluang({ page: 1, limit: peluang.limit })
                    paginasiMobile.setPage(1)
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* --- Ringkasan performa ------------------------------------------- */}
      {data ? (
        <JournalSummary stats={data.stats} />
      ) : isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : null}

      {/* --- Tab ----------------------------------------------------------- */}
      <div data-tour="positions-tabs">
        {isMobile ? (
          <MobileSegmentedTabs<Tab>
            ariaLabel="Kategori jurnal eksekusi"
            value={tab}
            onChange={(next) => {
              setTab(next)
              paginasiMobile.setPage(1)
            }}
            options={[
              { id: 'aktif', label: 'Aktif', count: aktif.length },
              { id: 'riwayat', label: 'Riwayat', count: riwayat.length },
              { id: 'terlewat', label: 'Terlewat', count: skipped_meta?.total ?? skipped.length },
            ]}
          />
        ) : (
          <div className="flex flex-wrap gap-1 border-b border-border">
            {TABS.map((item) => {
              const jumlah =
                item.id === 'aktif'
                  ? aktif.length
                  : item.id === 'riwayat'
                    ? riwayat.length
                    : (skipped_meta?.total ?? skipped.length)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-selected={tab === item.id}
                  role="tab"
                  className={cn(
                    'shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-[12.5px] font-medium transition-colors',
                    tab === item.id
                      ? 'border-foreground text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                  <span className="ml-1.5 tabular text-[11px] text-muted-foreground">{jumlah}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground">
        {TABS.find((item) => item.id === tab)?.keterangan}
      </p>

      {isLoading && <Skeleton className="h-56 w-full" />}
      {isError && <Alert variant="destructive">{(error as Error).message}</Alert>}

      {/* --- Tab: peluang terlewat ----------------------------------------- */}
      {tab === 'terlewat' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="journal-eval-status" className="text-xs font-medium">
              Status
            </label>
            <Select
              id="journal-eval-status"
              value={evalStatus}
              onChange={(event) => {
                setEvalStatus(event.target.value as JournalEvalStatus | '')
                setPeluang((current) => ({ ...current, page: 1 }))
              }}
              className="h-9 w-auto min-w-[160px] py-1.5 text-sm leading-normal"
            >
              <option value="">Semua status</option>
              <option value="RUNNING">Sedang berjalan</option>
              <option value="TP">Take Profit</option>
              <option value="SL">Stop Loss</option>
            </Select>
            {isFetching && (
              <span role="status" className="text-xs text-muted-foreground">
                Memuat hasil…
              </span>
            )}
          </div>
          {data && (
            <div aria-busy={isFetching}>
              <JournalSkippedTab data={data} isFetching={isFetching} onUbah={setPeluang} />
            </div>
          )}
        </div>
      )}

      {/* --- Tab: posisi --------------------------------------------------- */}
      {tab !== 'terlewat' && kosong && (
        <EmptyState
          title={tab === 'aktif' ? 'Belum ada posisi berjalan' : 'Belum ada riwayat posisi'}
          description={
            tab === 'aktif'
              ? 'Posisi muncul setelah sinyal dieksekusi pada akun trading Anda.'
              : 'Riwayat terisi begitu posisi ditutup oleh broker.'
          }
        />
      )}

      {tab !== 'terlewat' && !kosong && tampil.length === 0 && (
        <EmptyState
          title={tab === 'aktif' ? 'Tidak ada posisi berjalan' : 'Tidak ada posisi tertutup'}
          description="Coba ubah periode atau filter di atas."
        />
      )}

      {/* --- Desktop: tabel bersih (klik baris -> halaman detail) ---------- */}
      {tab !== 'terlewat' && tampil.length > 0 && !isTabletOrMobile && (
        <div className="hidden lg:block [container-type:inline-size]">
          <Table className="[&_th]:px-2 [&_td]:px-2 xl:[&_th]:px-2.5 xl:[&_td]:px-2.5">
            <TableHeader>
              <TableRow>
                <TableHead>Simbol</TableHead>
                <TableHead>Arah</TableHead>
                <TableHead className="text-right">Lot</TableHead>
                <TableHead className="text-right">Open Price</TableHead>
                <TableHead className="text-right">SL</TableHead>
                <TableHead className="text-right">TP</TableHead>
                <TableHead className="text-right">PnL</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Waktu Buka</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {tampil.map((position) => {
                const href = `/posisi/order/${encodeURIComponent(position.id)}`
                return (
                  <TableRow
                    key={position.id}
                    data-position-id={position.id}
                    tabIndex={0}
                    role="link"
                    className="cursor-pointer transition-colors hover:bg-secondary/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => navigate(href)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        navigate(href)
                      }
                    }}
                  >
                    <TableCell className="whitespace-nowrap font-semibold">
                      <div className="flex flex-col gap-0.5">
                        <span className="flex items-center gap-1.5">
                          {position.symbol}
                          {(() => {
                            const cycle = resolveCycleShortName(
                              position.strategy_version,
                              position.htf,
                              position.ltf,
                            )
                            return cycle ? (
                              <Badge
                                variant="outline"
                                className="px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
                                title={
                                  position.htf && position.ltf
                                    ? `${position.htf} · ${position.ltf}`
                                    : undefined
                                }
                              >
                                {cycle}
                              </Badge>
                            ) : null
                          })()}
                        </span>
                        {!accountId &&
                          position.broker_account_id &&
                          accountById.has(position.broker_account_id) && (
                            <span className="text-[10.5px] font-normal text-muted-foreground">
                              {formatAccountOption(accountById.get(position.broker_account_id)!)}
                            </span>
                          )}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs font-semibold">
                      <span
                        className={cn(
                          position.direction === 'BUY'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400',
                        )}
                      >
                        {position.direction}
                      </span>
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap text-right">
                      {formatNumber(position.lot_size, 2)}
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap text-right">
                      {formatPrice(
                        position.open_price,
                        priceDigits(position.symbol, position.open_price),
                      )}
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap text-right text-muted-foreground">
                      {formatPrice(
                        position.stop_loss,
                        priceDigits(position.symbol, position.open_price),
                      )}
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap text-right text-muted-foreground">
                      {formatPrice(
                        position.take_profit,
                        priceDigits(position.symbol, position.open_price),
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right font-semibold">
                      {position.pnl_known ? (
                        <span className={pnlToneClass(position.profit_loss)}>
                          <span className="tabular">
                            {formatMoney(position.profit_loss, position.currency)}
                          </span>
                          <span className="ml-1 tabular">({formatR(position.outcome_r)})</span>
                        </span>
                      ) : (
                        <span
                          className="text-muted-foreground"
                          title="Hasil belum dilaporkan broker"
                        >
                          —
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <TradeStatusGroup
                        status={position.status}
                        breakeven={Boolean(position.breakeven_moved_at)}
                        partial={Boolean(position.partial_closed_at)}
                      />
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap text-right text-muted-foreground">
                      {formatDateTime(position.opened_at)}
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      <ChevronRight className="ml-auto h-4 w-4" aria-hidden="true" />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* --- Mobile: kartu tunggal seragam (tap -> halaman detail) --------- */}
      {tab !== 'terlewat' && tampil.length > 0 && (
        <div className="space-y-2.5 lg:hidden">
          {paginasiMobile.baris.map((position) => {
            const acc =
              !accountId && position.broker_account_id
                ? accountById.get(position.broker_account_id)
                : undefined
            return (
              <JournalEntryCard
                key={position.id}
                kind="position"
                position={position}
                accountLabel={acc ? formatAccountOption(acc) : undefined}
              />
            )
          })}

          {paginasiMobile.totalPages > 1 && (
            <Pagination
              page={paginasiMobile.page}
              totalPages={paginasiMobile.totalPages}
              shown={paginasiMobile.baris.length}
              total={paginasiMobile.total}
              unit="posisi"
              onPageChange={paginasiMobile.setPage}
            />
          )}
        </div>
      )}

      {/* Ekspor CSV dipindahkan ke bagian filter di atas agar tanggal yang
          menyaring daftar dan tanggal yang diekspor adalah hal yang sama. */}
    </>
  )
}

/**
 * JournalSkippedTab menampilkan peluang yang tidak tereksekusi beserta
 * paginasinya.
 *
 * Dipisah menjadi komponen sendiri karena memegang state halaman dan ukuran
 * halaman. Penyaringan tab yang lain (aktif/riwayat) tetap memakai state
 * halaman di induk agar mengganti tab tidak mereset pilihan pengguna.
 */
function JournalSkippedTab({
  data,
  isFetching,
  onUbah,
}: {
  data: JournalResponse
  isFetching: boolean
  /** Meneruskan pilihan halaman ke induk, yang memegang permintaan server. */
  onUbah: (next: { page: number; limit: number }) => void
}) {
  // Sumber kebenaran halaman adalah `meta` dari server: setelah permintaan
  // selesai, server dapat menjepit nomor halaman (mis. melewati batas), dan
  // tampilan harus mengikuti angka itu, bukan tebakan lokal.
  const [ukuran, setUkuran] = useState(data.skipped_meta?.per_page ?? 20)

  // Meta bisa tidak ada bila server yang menjawab masih versi lama (mis. saat
  // deploy bertahap atau respons dari cache). Tanpa penjagaan ini halaman
  // gagal render total; dengan penjagaan, daftar tetap tampil tanpa pager.
  const meta = data.skipped_meta
  if (!meta) {
    return <JournalSkippedList items={data.skipped} />
  }

  return (
    <>
      <JournalSkippedList items={data.skipped} />
      <Pagination
        page={meta.page}
        totalPages={meta.total_pages}
        shown={data.skipped.length}
        total={meta.total}
        unit="peluang"
        disabled={isFetching}
        onPageChange={(nilai) => {
          onUbah({ page: nilai, limit: ukuran })
        }}
        pageSize={ukuran}
        onPageSizeChange={(nilai) => {
          setUkuran(nilai)
          // Ukuran berubah berarti pembagian halaman berubah; kembali ke
          // halaman pertama agar tidak mendarat di halaman kosong.
          onUbah({ page: 1, limit: nilai })
        }}
      />
      {/* Halaman bisa kosong bila jumlah peluang menyusut (mis. filter
          dipersempit dari perangkat lain) sementara nomor halaman tetap.
          Kembalikan pengguna ke halaman terakhir yang benar-benar ada. */}
      {data.skipped.length === 0 && meta.total > 0 && meta.page > 1 && (
        <Alert>
          Halaman ini sudah tidak berisi data.{' '}
          <button
            type="button"
            className="font-semibold underline underline-offset-2"
            onClick={() => {
              const akhir = Math.max(1, meta.total_pages)
              onUbah({ page: akhir, limit: ukuran })
            }}
          >
            Buka halaman terakhir
          </button>
        </Alert>
      )}
    </>
  )
}
