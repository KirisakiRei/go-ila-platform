import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  ExternalLink,
  Pencil,
  Trash2,
} from 'lucide-react'
import { Alert, Button, EmptyState, Modal, Skeleton, TradeStatusBadge } from '@/components/ui'
import { useIsMobile } from '@/lib/use-mobile-viewport'
import { cn } from '@/lib/utils'
import { journalApi } from '@/features/manual-journal/api'
import {
  useJournalAccounts,
  useJournalEntries,
  useJournalEntry,
  useJournalMutation,
} from '@/features/manual-journal/hooks'
import {
  computeOutcomeMetrics,
  computeTradePreview,
  formatAmount,
  formatSignedAmount,
  pnlTone,
  safeLink,
  safeReasonUrl,
  tradeDay,
  wibDay,
  wibTime,
} from '@/features/manual-journal/model'
import { TradeEntryModal } from '@/features/manual-journal/NotionJournalTable'
import { Screenshots } from '@/features/manual-journal/Screenshots'
import type { JournalTrade, TradeInput } from '@/features/manual-journal/types'

function sideMeta(side: JournalTrade['side']) {
  if (side === 'long') {
    return {
      label: 'Buy',
      className:
        'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    }
  }
  if (side === 'short') {
    return {
      label: 'Sell',
      className: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300',
    }
  }
  return {
    label: '—',
    className: 'border-border bg-secondary text-muted-foreground',
  }
}

export default function ManualJournalDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const isMobile = useIsMobile()

  const entryQuery = useJournalEntry(id || null)
  const accountsQuery = useJournalAccounts()
  const trade = entryQuery.data ?? null

  const account = useMemo(
    () => accountsQuery.data?.data.find((a) => a.id === trade?.account_id),
    [accountsQuery.data, trade?.account_id],
  )

  const siblingFilters = useMemo(
    () => ({
      account_id: trade?.account_id ?? '',
      search: '',
      from: '',
      to: '',
      status: '' as const,
      asset: '',
      setup: '',
      tag: '',
      emotion: '',
      mistake: '',
    }),
    [trade?.account_id],
  )
  const entriesQuery = useJournalEntries(siblingFilters, Boolean(trade?.account_id))
  // Urutkan kronologis (lama -> baru) supaya tombol "Sebelumnya" menuju trade
  // lebih awal dan "Berikutnya" menuju tanggal/trade berikutnya.
  const daftar = useMemo(() => {
    const items = [...(entriesQuery.data?.data ?? [])]
    const timeKey = (item: JournalTrade) =>
      tradeDay(item) ||
      item.closed_at ||
      item.opened_at ||
      item.created_at ||
      ''
    items.sort((a, b) => {
      const cmp = timeKey(a).localeCompare(timeKey(b))
      if (cmp !== 0) return cmp
      return (a.created_at || '').localeCompare(b.created_at || '')
    })
    return items
  }, [entriesQuery.data])

  const recentAssets = useMemo(() => {
    const seen = new Set<string>()
    for (const item of daftar) {
      if (item.asset) seen.add(item.asset)
      if (seen.size >= 6) break
    }
    return [...seen]
  }, [daftar])

  const [editOpen, setEditOpen] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const save = useJournalMutation(({ input, tradeId }: { input: TradeInput; tradeId?: string }) =>
    journalApi.saveEntry(input, tradeId),
  )
  const remove = useJournalMutation(journalApi.deleteEntry)

  useEffect(() => {
    if (isMobile && editOpen) {
      window.scrollTo?.({ top: 0 })
    }
  }, [isMobile, editOpen])

  if (entryQuery.isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
        <Skeleton className="h-44 w-full rounded-xl" />
        <Skeleton className="h-[320px] w-full rounded-xl" />
      </div>
    )
  }

  if (!trade) {
    return (
      <EmptyState
        title="Catatan jurnal tidak ditemukan"
        description="Trade ini mungkin sudah dihapus atau bukan milik akun ini."
        action={
          <Button asChild size="sm" variant="outline">
            <Link to="/jurnal">Kembali ke Jurnal</Link>
          </Button>
        }
      />
    )
  }

  const posisi = daftar.findIndex((item) => item.id === trade.id)
  const sebelumnya = posisi > 0 ? daftar[posisi - 1] : undefined
  const berikutnya = posisi >= 0 && posisi < daftar.length - 1 ? daftar[posisi + 1] : undefined

  const side = sideMeta(trade.side)
  const calc = computeTradePreview(trade)
  const outcomeCalc = computeOutcomeMetrics({
    side: trade.side === 'short' ? 'short' : 'long',
    outcome: trade.outcome ?? '',
    risk_amount: trade.risk_amount,
    entry_price: trade.entry_price,
    stop_loss: trade.stop_loss,
    take_profit: trade.take_profit,
  })
  const currency = account?.currency || 'USD'
  const displayPnl = outcomeCalc.pnl ?? trade.net_pnl ?? null
  const displayRR =
    outcomeCalc.rr !== null
      ? `${outcomeCalc.rr > 0 ? '+' : ''}${outcomeCalc.rr.toFixed(2)}R`
      : calc.realizedR ??
        (outcomeCalc.plannedRR !== null
          ? `1:${outcomeCalc.plannedRR.toFixed(1)}`
          : calc.plannedRR)

  const checkedCount = trade.checklist.filter((c) => c.checked).length
  const visibleReasons = trade.reasons.filter(
    (item) => item.description?.trim() || (item.url && safeReasonUrl(item.url)),
  )
  const tvLinks = trade.tradingview_urls.filter(safeLink)
  const hasAside =
    trade.checklist.length > 0 ||
    trade.emotions.length > 0 ||
    trade.mistakes.length > 0 ||
    trade.tags.length > 0
  const today = wibDay(new Date().toISOString())

  async function handleSave(input: TradeInput, tradeId?: string) {
    setError('')
    const saved = await save.mutateAsync({ input, tradeId })
    setMessage('Data trade diperbarui.')
    return saved
  }

  async function handleDelete() {
    if (!trade) return
    setError('')
    try {
      await remove.mutateAsync(trade.id)
      navigate('/jurnal', { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus trade.')
    } finally {
      setConfirmDeleteOpen(false)
    }
  }

  if (isMobile && editOpen) {
    return (
      <TradeEntryModal
        key={trade.id}
        open
        asPage
        backLabel="Kembali ke Detail Trade"
        trade={trade}
        defaultDay={today}
        currency={currency}
        accountId={trade.account_id}
        recentAssets={recentAssets}
        checklist={account?.checklist ?? []}
        onClose={() => setEditOpen(false)}
        onSave={handleSave}
      />
    )
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header navigasi & aksi */}
      <div className="flex flex-col gap-3">
        <Link
          to="/jurnal"
          className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground transition-colors duration-150 hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Kembali ke Jurnal{account?.name ? ` · ${account.name}` : ''}
        </Link>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                {trade.asset || 'Draft'}
              </h1>
              <span
                className={cn(
                  'rounded-md border px-2 py-0.5 text-[11px] font-semibold',
                  side.className,
                )}
              >
                {side.label}
              </span>
              <TradeStatusBadge status={trade.outcome || trade.status} />
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {[
                tradeDay(trade) ? `${tradeDay(trade)} WIB` : null,
                trade.session ? `Sesi ${trade.session}` : null,
                posisi >= 0 ? `Trade ${posisi + 1} dari ${daftar.length}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Detail catatan trade'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {daftar.length > 1 && (
              <div className="flex items-center gap-1.5">
                <Button asChild variant="outline" size="sm" disabled={!sebelumnya}>
                  <Link
                    to={sebelumnya ? `/jurnal/${encodeURIComponent(sebelumnya.id)}` : '#'}
                    aria-disabled={!sebelumnya}
                    tabIndex={sebelumnya ? undefined : -1}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Sebelumnya
                  </Link>
                </Button>
                <Button asChild variant="outline" size="sm" disabled={!berikutnya}>
                  <Link
                    to={berikutnya ? `/jurnal/${encodeURIComponent(berikutnya.id)}` : '#'}
                    aria-disabled={!berikutnya}
                    tabIndex={berikutnya ? undefined : -1}
                  >
                    Berikutnya
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            )}

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={account?.archived}
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Edit
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={account?.archived || remove.isPending}
              onClick={() => setConfirmDeleteOpen(true)}
              className="text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Hapus
            </Button>
          </div>
        </div>
      </div>

      {error && <Alert variant="destructive">{error}</Alert>}
      {message && <Alert variant="success">{message}</Alert>}

      {/* Bagian Atas: Ringkasan data jurnal dalam bentuk 4 card terstruktur (2x2 di mobile, 4 kolom di desktop) */}
      <section
        aria-label="Ringkasan data trade"
        className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4"
      >
        {/* Card 1: P&L & Hasil */}
        <div className="flex min-w-0 flex-col justify-between rounded-xl border border-border/80 bg-card p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground sm:text-xs">
              P&amp;L
            </span>
            <TradeStatusBadge status={trade.outcome || trade.status} compact />
          </div>
          <div className="mt-2 min-w-0 tabular-nums sm:mt-2.5">
            <p
              className={cn(
                'truncate text-lg font-semibold tracking-tight sm:text-2xl',
                displayPnl !== null ? pnlTone(displayPnl) : 'text-muted-foreground',
              )}
            >
              {displayPnl !== null ? formatSignedAmount(displayPnl, currency) : '—'}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground sm:mt-1 sm:text-xs">
              {[
                calc.gainPercent ? `Return ${calc.gainPercent}` : null,
                trade.exit_price ? `Exit ${trade.exit_price}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Hasil akhir'}
            </p>
          </div>
        </div>

        {/* Card 2: Risiko & R:R */}
        <div className="flex min-w-0 flex-col justify-between rounded-xl border border-border/80 bg-card p-3 sm:p-4">
          <span className="text-[11px] font-medium text-muted-foreground sm:text-xs">
            Risiko &amp; R:R
          </span>
          <div className="mt-2 space-y-1.5 tabular-nums sm:mt-2.5">
            <div className="flex items-baseline justify-between gap-1.5">
              <span className="text-[11px] text-muted-foreground sm:text-xs">Risiko</span>
              <span className="truncate text-sm font-semibold text-foreground sm:text-lg">
                {trade.risk_amount ? formatAmount(trade.risk_amount, currency) : '—'}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-1.5 border-t border-border/60 pt-1.5">
              <span className="text-[11px] text-muted-foreground sm:text-xs">R:R</span>
              <span
                className={cn(
                  'truncate text-xs font-semibold sm:text-sm',
                  outcomeCalc.rr !== null ? pnlTone(outcomeCalc.rr) : 'text-foreground',
                )}
              >
                {displayRR ?? '—'}
              </span>
            </div>
            {calc.riskPercent && (
              <p className="truncate text-[10px] text-muted-foreground sm:text-[11px]">
                Risiko: {calc.riskPercent}
              </p>
            )}
          </div>
        </div>

        {/* Card 3: Entry · SL · TP */}
        <div className="flex min-w-0 flex-col justify-between rounded-xl border border-border/80 bg-card p-3 sm:p-4">
          <span className="text-[11px] font-medium text-muted-foreground sm:text-xs">
            Level harga
          </span>
          <dl className="mt-2 space-y-1.5 text-[11px] tabular-nums sm:mt-2.5 sm:text-xs">
            <div className="flex items-center justify-between gap-1.5">
              <dt className="shrink-0 text-muted-foreground">Entry</dt>
              <dd className="truncate font-semibold text-foreground">{trade.entry_price ?? '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-1.5">
              <dt className="shrink-0 text-rose-600/85 dark:text-rose-400/85">
                <span className="sm:hidden">SL</span>
                <span className="hidden sm:inline">Stop Loss</span>
              </dt>
              <dd className="truncate font-semibold text-foreground">{trade.stop_loss ?? '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-1.5">
              <dt className="shrink-0 text-emerald-600/85 dark:text-emerald-400/85">
                <span className="sm:hidden">TP</span>
                <span className="hidden sm:inline">Take Profit</span>
              </dt>
              <dd className="truncate font-semibold text-foreground">{trade.take_profit ?? '—'}</dd>
            </div>
          </dl>
        </div>

        {/* Card 4: Detail Eksekusi & Waktu */}
        <div className="flex min-w-0 flex-col justify-between rounded-xl border border-border/80 bg-card p-3 sm:p-4">
          <span className="text-[11px] font-medium text-muted-foreground sm:text-xs">
            Info trade
          </span>
          <dl className="mt-2 space-y-1.5 text-[11px] tabular-nums sm:mt-2.5 sm:text-xs">
            <div className="flex items-center justify-between gap-1.5">
              <dt className="shrink-0 text-muted-foreground">Tanggal</dt>
              <dd className="truncate font-medium text-foreground">{tradeDay(trade) || '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-1.5">
              <dt className="shrink-0 text-muted-foreground">Jurnal</dt>
              <dd className="truncate font-medium text-foreground">{account?.name ?? '—'}</dd>
            </div>
            {trade.size ? (
              <div className="flex items-center justify-between gap-1.5">
                <dt className="shrink-0 text-muted-foreground">Ukuran</dt>
                <dd className="truncate font-medium text-foreground">
                  {`${trade.size} ${trade.size_unit}`.trim()}
                </dd>
              </div>
            ) : calc.holdDuration ? (
              <div className="flex items-center justify-between gap-1.5">
                <dt className="shrink-0 text-muted-foreground">Durasi</dt>
                <dd className="truncate font-medium text-foreground">{calc.holdDuration}</dd>
              </div>
            ) : null}
          </dl>
        </div>
      </section>

      {/* Bagian Tengah: Reason, Catatan, Tautan & (jika ada) Checklist / Psikologi */}
      <div className={cn('grid gap-4', hasAside ? 'lg:grid-cols-3' : 'grid-cols-1')}>
        <section
          className={cn(
            'space-y-4 rounded-xl border border-border/80 bg-card p-4 sm:p-5',
            hasAside && 'lg:col-span-2',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-muted-foreground">
              Alasan &amp; catatan
            </h2>
            {(trade.opened_at || trade.closed_at) && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
                {trade.opened_at && <span>Masuk {wibTime(trade.opened_at)} WIB</span>}
                {trade.closed_at && <span>Keluar {wibTime(trade.closed_at)} WIB</span>}
              </div>
            )}
          </div>

          {visibleReasons.length > 0 ? (
            <ul className="space-y-2.5">
              {visibleReasons.map((item, idx) => {
                const validUrl = item.url && safeReasonUrl(item.url) ? item.url : null
                return (
                  <li
                    key={item.id || idx}
                    className="space-y-2 rounded-lg bg-secondary/35 p-3.5"
                  >
                    {item.description && (
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                        {item.description}
                      </p>
                    )}
                    {validUrl && (
                      <div>
                        <a
                          href={validUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-[background-color,transform] duration-150 [transition-timing-function:var(--ease-out)] active:scale-[0.97] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-secondary"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                          Buka link chart
                        </a>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : !trade.notes && tvLinks.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Belum ada catatan alasan untuk trade ini.
            </p>
          ) : null}

          {trade.notes && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">Catatan refleksi</h3>
              <p className="whitespace-pre-wrap break-words rounded-lg bg-secondary/35 p-3.5 text-sm leading-relaxed text-foreground">
                {trade.notes}
              </p>
            </div>
          )}

          {tvLinks.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">Tautan TradingView</h3>
              <ul className="space-y-1.5">
                {tvLinks.map((url) => (
                  <li key={url}>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-full items-center gap-1.5 break-all text-xs text-foreground underline underline-offset-4 transition-colors duration-150 hover:text-muted-foreground"
                    >
                      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      {url}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {hasAside && (
          <aside className="flex flex-col gap-4">
            {trade.checklist.length > 0 && (
              <section className="rounded-xl border border-border/80 bg-card p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-muted-foreground">
                    Checklist
                  </h2>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {checkedCount}/{trade.checklist.length}
                  </span>
                </div>
                <ul className="mt-3 space-y-2">
                  {trade.checklist.map((item) => (
                    <li key={item.label} className="flex items-center gap-2 text-xs text-foreground">
                      {item.checked ? (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      )}
                      <span className={cn(!item.checked && 'text-muted-foreground')}>
                        {item.label}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {(trade.emotions.length > 0 || trade.mistakes.length > 0 || trade.tags.length > 0) && (
              <section className="space-y-3 rounded-xl border border-border/80 bg-card p-4">
                <h2 className="text-xs font-semibold text-muted-foreground">
                  Psikologi &amp; label
                </h2>
                <div className="space-y-2.5">
                  {trade.emotions.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Emosi</span>
                      <div className="flex flex-wrap gap-1.5">
                        {trade.emotions.map((item) => (
                          <span
                            key={item}
                            className="rounded-md border border-border bg-secondary/60 px-2 py-0.5 text-xs"
                          >
                            {item}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {trade.mistakes.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Mistake</span>
                      <div className="flex flex-wrap gap-1.5">
                        {trade.mistakes.map((item) => (
                          <span
                            key={item}
                            className="rounded-md border border-rose-500/30 bg-rose-500/[0.08] px-2 py-0.5 text-xs text-rose-700 dark:text-rose-300"
                          >
                            {item}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {trade.tags.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">Tag</span>
                      <div className="flex flex-wrap gap-1.5">
                        {trade.tags.map((item) => (
                          <span
                            key={item}
                            className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground"
                          >
                            #{item}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}
          </aside>
        )}
      </div>

      {/* Bagian Bawah: Screenshot chart di bawah data & deskripsi */}
      <div className="w-full min-w-0">
        <Screenshots entryId={trade.id} readOnly variant="hero" />
      </div>

      {/* Modal Edit Trade */}
      {editOpen && (
        <TradeEntryModal
          key={trade.id}
          open
          trade={trade}
          defaultDay={today}
          currency={currency}
          accountId={trade.account_id}
          recentAssets={recentAssets}
          checklist={account?.checklist ?? []}
          onClose={() => setEditOpen(false)}
          onSave={handleSave}
        />
      )}

      {/* Modal Konfirmasi Hapus */}
      <Modal
        open={confirmDeleteOpen}
        onClose={() => {
          if (!remove.isPending) setConfirmDeleteOpen(false)
        }}
        title="Hapus data trade?"
        description={`${trade.asset || 'Draft'} · ${side.label} · ${tradeDay(trade)}`}
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() => setConfirmDeleteOpen(false)}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              isLoading={remove.isPending}
              onClick={handleDelete}
            >
              Ya, hapus
            </Button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-muted-foreground">
          Data trade beserta seluruh screenshot chart terkait akan dihapus permanen dan tidak bisa
          dikembalikan.
        </p>
      </Modal>
    </div>
  )
}
