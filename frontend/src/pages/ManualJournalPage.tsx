import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Filter, Plus, RotateCcw, Search, Settings } from 'lucide-react'
import { Alert, Button, Card, Input, PageHeader, Select, Skeleton } from '@/components/ui'
import { MobileSegmentedTabs } from '@/components/ui/mobile-hub'
import { useIsMobile } from '@/lib/use-mobile-viewport'
import { journalApi } from '@/features/manual-journal/api'
import {
  useJournalAccounts,
  useJournalEntries,
  useJournalInsights,
  useJournalMutation,
  useJournalStats,
} from '@/features/manual-journal/hooks'
import { wibDay } from '@/features/manual-journal/model'
import { AccountBalance } from '@/features/manual-journal/AccountBalance'
import { JournalAccountFormDrawer } from '@/features/manual-journal/AccountManager'
import { JournalAnalytics, JournalKpiStrip } from '@/features/manual-journal/JournalAnalytics'
import { JournalReview } from '@/features/manual-journal/JournalReview'
import {
  JournalSettingsModal,
  type SettingsTab,
} from '@/features/manual-journal/JournalSettingsModal'
import { CalendarView } from '@/features/manual-journal/JournalViews'
import {
  NotionJournalTable,
  TradeEntryModal,
} from '@/features/manual-journal/NotionJournalTable'
import { SegmentedControl } from '@/features/manual-journal/ui'
import type { JournalFilters, JournalTrade, TradeInput } from '@/features/manual-journal/types'

type PeriodPreset = 'all' | 'month' | '30d' | 'custom'

const WORKSPACE_TABS = [
  { value: 'calendar', label: 'Kalender' },
  { value: 'table', label: 'Tabel' },
  { value: 'analytics', label: 'Analitik' },
] as const

const MOBILE_WORKSPACE_TABS = [
  { id: 'calendar' as const, label: 'Kalender' },
  { id: 'table' as const, label: 'Tabel' },
  { id: 'analytics' as const, label: 'Analitik' },
]

function shiftDaysWib(days: number) {
  return wibDay(new Date(Date.now() + days * 86400000).toISOString())
}

function monthBounds(ym: string) {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` }
}

const EMPTY_FILTERS: Omit<JournalFilters, 'account_id'> = {
  search: '',
  from: '',
  to: '',
  status: '',
  asset: '',
  setup: '',
  tag: '',
  emotion: '',
  mistake: '',
}

export default function ManualJournalPage() {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const accountsQuery = useJournalAccounts()
  const accounts = accountsQuery.data?.data ?? []
  const today = wibDay(new Date().toISOString())

  const [accountId, setAccountId] = useState<string | null>(null)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [period, setPeriod] = useState<PeriodPreset>('all')
  const [filters, setFilters] = useState<Omit<JournalFilters, 'account_id'>>(EMPTY_FILTERS)
  const [filtersOpen, setFiltersOpen] = useState(false)

  const active =
    accounts.find((a) => a.id === accountId) ??
    accounts.find((a) => !a.archived) ??
    accounts[0]
  const activeId = active?.id ?? ''
  const queryFilters: JournalFilters = { ...filters, account_id: activeId }
  const validRange = !filters.from || !filters.to || filters.from <= filters.to
  const enabled = !!activeId && validRange

  const entriesQuery = useJournalEntries(queryFilters, enabled)
  const statsQuery = useJournalStats(queryFilters, enabled)
  const insightsQuery = useJournalInsights(queryFilters, enabled)
  const entries = useMemo(() => entriesQuery.data?.data ?? [], [entriesQuery.data])

  const recentAssets = useMemo(() => {
    const seen = new Set<string>()
    for (const item of entries) {
      if (item.asset) seen.add(item.asset)
      if (seen.size >= 6) break
    }
    return [...seen]
  }, [entries])

  const [view, setView] = useState<'calendar' | 'table' | 'analytics'>('calendar')
  const [createJournalOpen, setCreateJournalOpen] = useState(false)
  const [settingsModal, setSettingsModal] = useState<{ open: boolean; tab: SettingsTab }>({
    open: false,
    tab: 'accounts',
  })
  const [entryModal, setEntryModal] = useState<{
    open: boolean
    trade: JournalTrade | null
    fixedDay?: string
    seq: number
  }>({ open: false, trade: null, seq: 0 })
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const save = useJournalMutation(({ input, id }: { input: TradeInput; id?: string }) =>
    journalApi.saveEntry(input, id),
  )
  const remove = useJournalMutation(journalApi.deleteEntry)
  const dataError =
    accountsQuery.error || entriesQuery.error || statsQuery.error || insightsQuery.error

  const activeFilterCount = [filters.status, filters.asset].filter(Boolean).length

  function applyPeriod(next: PeriodPreset) {
    setPeriod(next)
    if (next === 'all') {
      setFilters((f) => ({ ...f, from: '', to: '' }))
    } else if (next === 'month') {
      const b = monthBounds(month)
      setFilters((f) => ({ ...f, ...b }))
    } else if (next === '30d') {
      setFilters((f) => ({ ...f, from: shiftDaysWib(-29), to: today }))
    }
  }

  function handleCalendarMonth(nextMonth: string) {
    setMonth(nextMonth)
    if (period === 'month') {
      setFilters((f) => ({ ...f, ...monthBounds(nextMonth) }))
    }
  }

  function openAddModal(fixedDay?: string) {
    setEntryModal((prev) => ({
      open: true,
      trade: null,
      fixedDay,
      seq: prev.seq + 1,
    }))
  }

  function openEditModal(trade: JournalTrade) {
    setEntryModal((prev) => ({
      open: true,
      trade,
      fixedDay: undefined,
      seq: prev.seq + 1,
    }))
  }

  function openDetailPage(trade: JournalTrade) {
    navigate(`/jurnal/${encodeURIComponent(trade.id)}`)
  }

  async function quickSaveRow(input: TradeInput, id?: string) {
    setError('')
    const saved = await save.mutateAsync({ input, id })
    setMessage(id ? 'Perubahan trade berhasil disimpan.' : 'Catatan trade berhasil ditambahkan.')
    return saved
  }

  async function quickDeleteRow(id: string) {
    setError('')
    try {
      await remove.mutateAsync(id)
      setMessage('Catatan trade berhasil dihapus.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus catatan trade.')
      throw err
    }
  }

  function openSettings(tab: SettingsTab = 'accounts') {
    setSettingsModal({ open: true, tab })
  }

  const mobileSubpage = isMobile
    ? entryModal.open && active
      ? 'entry'
      : createJournalOpen
        ? 'create-journal'
        : settingsModal.open
          ? 'settings'
          : null
    : null

  useEffect(() => {
    if (mobileSubpage) {
      window.scrollTo?.({ top: 0 })
    }
  }, [mobileSubpage])

  if (mobileSubpage === 'entry' && active) {
    return (
      <TradeEntryModal
        key={`${entryModal.trade?.id ?? 'new'}-${entryModal.fixedDay ?? 'any'}-${entryModal.seq}`}
        open
        asPage
        trade={entryModal.trade}
        defaultDay={today}
        fixedDay={entryModal.fixedDay}
        currency={active.currency || 'USD'}
        accountId={activeId}
        recentAssets={recentAssets}
        checklist={active.checklist ?? []}
        onClose={() => setEntryModal((prev) => ({ ...prev, open: false, trade: null }))}
        onSave={quickSaveRow}
      />
    )
  }

  if (mobileSubpage === 'create-journal') {
    return (
      <JournalAccountFormDrawer
        open
        asPage
        onClose={() => setCreateJournalOpen(false)}
        onSaved={(created) => {
          setAccountId(created.id)
          setMessage(`Jurnal "${created.name}" siap dipakai.`)
        }}
      />
    )
  }

  if (mobileSubpage === 'settings') {
    return (
      <JournalSettingsModal
        key={settingsModal.tab}
        open
        asPage
        initialTab={settingsModal.tab}
        accounts={accounts}
        activeAccountId={activeId}
        exportFilters={queryFilters}
        onClose={() => setSettingsModal((s) => ({ ...s, open: false }))}
        onCreateJournal={() => setCreateJournalOpen(true)}
        onImportDone={() => {
          setSettingsModal((s) => ({ ...s, open: false }))
          setMessage('Impor CSV selesai. Data jurnal sudah diperbarui.')
        }}
        onExportSuccess={() => {
          setMessage('File CSV jurnal berhasil diunduh.')
        }}
      />
    )
  }

  return (
    <div className="space-y-4">
      <div data-tour="journal-header">
        <PageHeader
          title="Jurnal"
          description="Catat hasil trade harian dan pantau performa jurnalmu"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {accounts.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openSettings('accounts')}
                  aria-label="Pengaturan jurnal"
                >
                  <Settings className="h-4 w-4" aria-hidden="true" />
                  Pengaturan
                </Button>
              )}
              <Button size="sm" disabled={!active || active.archived} onClick={() => openAddModal()}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Catat trade
              </Button>
            </div>
          }
        />
      </div>
      {(error || dataError) && (
        <Alert variant="destructive">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error || dataError?.message}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setError('')
                void accountsQuery.refetch()
                if (enabled) {
                  void entriesQuery.refetch()
                  void statsQuery.refetch()
                  void insightsQuery.refetch()
                }
              }}
            >
              Coba lagi
            </Button>
          </div>
        </Alert>
      )}

      {message && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-3.5 py-2 text-xs text-foreground"
        >
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage('')}
            className="text-muted-foreground hover:text-foreground"
          >
            Tutup
          </button>
        </div>
      )}

      {accountsQuery.isLoading ? (
        <div role="status" aria-label="Memuat daftar jurnal" className="space-y-3">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : !accounts.length && !accountsQuery.isError ? (
        <Card className="px-6 py-12 text-center">
          <h2 className="text-base font-semibold">Buat jurnal pertamamu</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
            Tentukan nama jurnal, mata uang, dan modal awal untuk mulai mencatat trade.
          </p>
          <Button className="mt-5" onClick={() => setCreateJournalOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Buat jurnal
          </Button>
        </Card>
      ) : accounts.length > 0 ? (
        <>
          {/* Bar identitas jurnal ringkas */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <Select
                  aria-label="Pilih jurnal"
                  className="h-9 min-w-0 flex-1 py-1.5 text-xs font-medium leading-normal sm:w-auto sm:min-w-[180px] sm:flex-none sm:text-sm"
                  value={activeId}
                  onChange={(e) => {
                    setAccountId(e.target.value)
                    setMessage('')
                  }}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                      {a.archived ? ' · arsip' : ''}
                    </option>
                  ))}
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 shrink-0 gap-1 px-2.5 text-xs"
                  onClick={() => setCreateJournalOpen(true)}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Jurnal baru
                </Button>
              </div>
              {active && <AccountBalance account={active} compact />}
            </div>

            {active?.archived && (
              <span className="text-xs text-muted-foreground">
                Jurnal ini diarsipkan. Pulihkan lewat Pengaturan untuk mulai mencatat lagi.
              </span>
            )}
          </div>

          {/* 4 KPI inti dengan hover tooltip */}
          {enabled &&
            (statsQuery.isLoading ? (
              <div role="status" aria-label="Memuat statistik jurnal">
                <Skeleton className="h-24 w-full rounded-xl" />
              </div>
            ) : (
              statsQuery.data && (
                <JournalKpiStrip
                  stats={{
                    ...statsQuery.data,
                    currency: statsQuery.data.currency || active?.currency || '',
                  }}
                />
              )
            ))}

          {/* Insight AI ringkas 1 baris */}
          {!!activeId && <JournalReview key={activeId} accountId={activeId} />}

          {/* Toolbar ruang kerja: Tabs + Search + Periode + Filter */}
          <section className="space-y-3" aria-label="Ruang kerja jurnal">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
              {isMobile ? (
                <MobileSegmentedTabs
                  ariaLabel="Tampilan jurnal"
                  value={view}
                  onChange={setView}
                  options={MOBILE_WORKSPACE_TABS}
                />
              ) : (
                <SegmentedControl
                  ariaLabel="Tampilan jurnal"
                  value={view}
                  onChange={setView}
                  options={WORKSPACE_TABS}
                  className="w-full sm:w-auto"
                />
              )}

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[170px] flex-1 sm:w-52 sm:flex-none">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    aria-label="Cari trade"
                    value={filters.search ?? ''}
                    onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                    placeholder="Cari pair atau alasan"
                    className="h-10 pl-8 text-base sm:h-9 sm:text-sm"
                  />
                </div>

                <Select
                  aria-label="Periode jurnal"
                  value={period}
                  onChange={(e) => applyPeriod(e.target.value as PeriodPreset)}
                  className="h-9 w-auto py-1.5 text-xs leading-normal sm:text-sm"
                >
                  <option value="all">Semua waktu</option>
                  <option value="month">Bulan terpilih</option>
                  <option value="30d">30 hari terakhir</option>
                  <option value="custom">Rentang tanggal</option>
                </Select>

                <Button
                  variant={filtersOpen || activeFilterCount > 0 ? 'default' : 'outline'}
                  size="sm"
                  className="h-9 gap-1.5 px-3 text-xs"
                  aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen((v) => !v)}
                >
                  <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
                </Button>
              </div>
            </div>

            {/* Rentang tanggal kustom (muncul hanya saat dipilih) */}
            {period === 'custom' && (
              <div className="grid gap-3 rounded-xl border border-border/80 bg-secondary/20 p-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs text-muted-foreground">
                  Dari tanggal (WIB)
                  <Input
                    type="date"
                    value={filters.from}
                    onChange={(e) => setFilters({ ...filters, from: e.target.value })}
                  />
                </label>
                <label className="space-y-1 text-xs text-muted-foreground">
                  Sampai tanggal (WIB)
                  <Input
                    type="date"
                    value={filters.to}
                    onChange={(e) => setFilters({ ...filters, to: e.target.value })}
                  />
                </label>
              </div>
            )}

            {/* Panel filter ringkas (hanya field yang aktif digunakan) */}
            {filtersOpen && (
              <div className="space-y-3 rounded-xl border border-border/80 bg-secondary/20 p-3.5">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs text-muted-foreground">
                    Status
                    <Select
                      value={filters.status}
                      onChange={(e) =>
                        setFilters({
                          ...filters,
                          status: e.target.value as JournalFilters['status'],
                        })
                      }
                    >
                      <option value="">Semua status</option>
                      <option value="closed">Selesai</option>
                      <option value="open">Berjalan</option>
                      <option value="draft">Draft</option>
                    </Select>
                  </label>
                  <label className="space-y-1 text-xs text-muted-foreground">
                    Pair
                    <Input
                      maxLength={100}
                      value={filters.asset}
                      onChange={(e) => setFilters({ ...filters, asset: e.target.value })}
                      placeholder="Contoh: XAUUSD, EURUSD"
                    />
                  </label>
                </div>
                {activeFilterCount > 0 && (
                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setFilters((f) => ({
                          ...EMPTY_FILTERS,
                          from: f.from,
                          to: f.to,
                          search: f.search,
                        }))
                      }
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Reset filter
                    </Button>
                  </div>
                )}
              </div>
            )}

            {!validRange && (
              <Alert variant="warning">Tanggal akhir harus sama atau setelah tanggal awal.</Alert>
            )}

            {/* Isi Tab Aktif */}
            {enabled && (
              <>
                {view === 'analytics' ? (
                  statsQuery.isLoading ? (
                    <Skeleton className="h-72 w-full rounded-xl" />
                  ) : (
                    statsQuery.data && (
                      <JournalAnalytics
                        stats={{
                          ...statsQuery.data,
                          currency: statsQuery.data.currency || active?.currency || '',
                        }}
                        insights={insightsQuery.data ?? []}
                      />
                    )
                  )
                ) : entriesQuery.isLoading ? (
                  <div role="status" aria-label="Memuat trade">
                    <Skeleton className="h-72 w-full rounded-xl" />
                  </div>
                ) : (
                  !entriesQuery.isError && (
                    <>
                      {view === 'calendar' ? (
                        <CalendarView
                          key={activeId}
                          trades={entries}
                          month={month}
                          accounts={accounts}
                          currency={active?.currency}
                          accountId={activeId}
                          archived={active?.archived}
                          recentAssets={recentAssets}
                          checklist={active?.checklist ?? []}
                          calendar={statsQuery.data?.calendar ?? {}}
                          onMonth={handleCalendarMonth}
                          onSelect={openDetailPage}
                          onAddDay={(day) => openAddModal(day)}
                          onEditTrade={(trade) => openEditModal(trade)}
                          onQuickSave={quickSaveRow}
                          onDeleteRow={quickDeleteRow}
                        />
                      ) : (
                        <NotionJournalTable
                          key={`${activeId}-${JSON.stringify(queryFilters)}`}
                          trades={entries}
                          accounts={accounts}
                          accountId={activeId}
                          currency={active?.currency}
                          archived={active?.archived}
                          recentAssets={recentAssets}
                          checklist={active?.checklist ?? []}
                          hideTopAddButton
                          onSaveRow={quickSaveRow}
                          onDeleteRow={quickDeleteRow}
                          onAddNew={(day) => openAddModal(day)}
                          onEditTrade={(trade) => openEditModal(trade)}
                          onOpenDetail={openDetailPage}
                        />
                      )}
                    </>
                  )
                )}
              </>
            )}
          </section>
        </>
      ) : null}

      {/* Drawer 1 Halaman Fokus: Buat Jurnal Baru */}
      <JournalAccountFormDrawer
        open={createJournalOpen}
        onClose={() => setCreateJournalOpen(false)}
        onSaved={(created) => {
          setAccountId(created.id)
          setMessage(`Jurnal "${created.name}" siap dipakai.`)
        }}
      />

      {/* Drawer Pengaturan Jurnal (Jurnal, Modal, CSV) */}
      <JournalSettingsModal
        key={settingsModal.open ? settingsModal.tab : 'closed'}
        open={settingsModal.open}
        initialTab={settingsModal.tab}
        accounts={accounts}
        activeAccountId={activeId}
        exportFilters={queryFilters}
        onClose={() => setSettingsModal((s) => ({ ...s, open: false }))}
        onCreateJournal={() => setCreateJournalOpen(true)}
        onImportDone={() => {
          setSettingsModal((s) => ({ ...s, open: false }))
          setMessage('Impor CSV selesai. Data jurnal sudah diperbarui.')
        }}
        onExportSuccess={() => {
          setMessage('File CSV jurnal berhasil diunduh.')
        }}
      />

      {/* Modal Tambah / Edit Trade Ringkas (Layout seragam Desktop & Mobile) */}
      {active && entryModal.open && (
        <TradeEntryModal
          key={`${entryModal.trade?.id ?? 'new'}-${entryModal.fixedDay ?? 'any'}-${entryModal.seq}`}
          open
          trade={entryModal.trade}
          defaultDay={today}
          fixedDay={entryModal.fixedDay}
          currency={active.currency || 'USD'}
          accountId={activeId}
          recentAssets={recentAssets}
          checklist={active.checklist ?? []}
          onClose={() => setEntryModal((prev) => ({ ...prev, open: false, trade: null }))}
          onSave={quickSaveRow}
        />
      )}
    </div>
  )
}
