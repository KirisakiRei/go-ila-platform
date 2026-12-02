import { useMemo, useState } from 'react'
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
import { cn } from '@/lib/utils'
import { journalApi } from '@/features/manual-journal/api'
import {
  useJournalAccounts,
  useJournalEntries,
  useJournalEntry,
  useJournalMutation,
} from '@/features/manual-journal/hooks'
import {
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
      label: 'BUY',
      className:
        'border-emerald-500/25 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    }
  }
  if (side === 'short') {
    return {
      label: 'SELL',
      className: 'border-rose-500/25 bg-rose-500/12 text-rose-700 dark:text-rose-300',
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
  const daftar = useMemo(() => entriesQuery.data?.data ?? [], [entriesQuery.data])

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

  if (entryQuery.isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[360px] w-full rounded-xl" />
        <Skeleton className="h-[280px] w-full rounded-xl" />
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
  const currency = account?.currency || 'USD'
  const hasPnl = trade.net_pnl !== null
  const checkedCount = trade.checklist.filter((c) => c.checked).length
  const visibleReasons = trade.reasons.filter(
    (item) => item.description?.trim() || (item.url && safeReasonUrl(item.url)),
  )
  const tvLinks = trade.tradingview_urls.filter(safeLink)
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

  return (
    <div className="flex flex-col gap-5">
      {/* Header navigasi & ringkasan mirip halaman detail backtest */}
      <div className="flex flex-col gap-3">
        <Link
          to="/jurnal"
          className="inline-flex w-fit items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Kembali ke Jurnal{account?.name ? ` · ${account.name}` : ''}
        </Link>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-foreground">
                {trade.asset || 'Draft'}
              </h1>
              <span
                className={cn(
                  'rounded border px-2 py-0.5 text-[11px] font-semibold',
                  side.className,
                )}
              >
                {side.label}
              </span>
              <TradeStatusBadge status={trade.outcome || trade.status} />
            </div>
            <p className="text-[12.5px] text-muted-foreground tabular-nums">
              {[
                tradeDay(trade) ? `${tradeDay(trade)} WIB` : null,
                trade.setup || null,
                trade.session ? `Sesi ${trade.session}` : null,
                posisi >= 0 ? `Catatan ${posisi + 1} dari ${daftar.length}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Detail catatan trade jurnal manual'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-1 text-right tabular-nums">
              <p
                className={cn(
                  'text-base font-semibold leading-tight',
                  hasPnl ? pnlTone(trade.net_pnl) : 'text-muted-foreground',
                )}
              >
                {hasPnl ? formatSignedAmount(trade.net_pnl!, currency) : '—'}
              </p>
              {(calc.realizedR || calc.gainPercent) && (
                <p className="text-[11px] text-muted-foreground">
                  {[calc.realizedR, calc.gainPercent].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>

            {daftar.length > 1 && (
              <>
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
              </>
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

      {/* Wadah screenshot chart penuh lebar (menggantikan area chart pada detail backtest) */}
      <div className="w-full min-w-0">
        <Screenshots entryId={trade.id} readOnly variant="hero" />
      </div>

      {/* Bagian deskripsi, angka posisi, alasan, dan refleksi di bawah screenshot */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {/* Parameter Eksekusi & Harga */}
          <section className="rounded-xl border border-border/80 bg-card p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Parameter posisi
            </h2>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-xs sm:grid-cols-4">
              {[
                ['Entry', trade.entry_price ?? '—'],
                ['Stop Loss', trade.stop_loss ?? '—'],
                ['Take Profit', trade.take_profit ?? '—'],
                ['Exit', trade.exit_price ?? '—'],
                ['Size', trade.size ? `${trade.size} ${trade.size_unit}`.trim() : '—'],
                ['Plan RR', calc.plannedRR ?? '—'],
                ['Risiko', trade.risk_amount ? formatAmount(trade.risk_amount, currency) : '—'],
                ['Risiko / modal', calc.riskPercent ?? '—'],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-[11px] text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-foreground">{value}</dd>
                </div>
              ))}
            </dl>

            {(trade.opened_at || trade.closed_at || calc.holdDuration) && (
              <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t border-border/70 pt-3 text-xs text-muted-foreground tabular-nums">
                {trade.opened_at && (
                  <span>
                    Masuk:{' '}
                    <strong className="font-medium text-foreground">
                      {wibTime(trade.opened_at)} WIB
                    </strong>
                  </span>
                )}
                {trade.closed_at && (
                  <span>
                    Keluar:{' '}
                    <strong className="font-medium text-foreground">
                      {wibTime(trade.closed_at)} WIB
                    </strong>
                  </span>
                )}
                {calc.holdDuration && (
                  <span>
                    Durasi:{' '}
                    <strong className="font-medium text-foreground">{calc.holdDuration}</strong>
                  </span>
                )}
              </div>
            )}
          </section>

          {/* Deskripsi / Reason & Catatan */}
          <section className="space-y-4 rounded-xl border border-border/80 bg-card p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Deskripsi & alasan entry
            </h2>

            {visibleReasons.length > 0 ? (
              <ul className="space-y-2.5">
                {visibleReasons.map((item, idx) => {
                  const validUrl = item.url && safeReasonUrl(item.url) ? item.url : null
                  return (
                    <li
                      key={item.id || idx}
                      className="space-y-2 rounded-lg border border-border/70 bg-secondary/20 p-3"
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
                            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                            Buka URL
                          </a>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : !trade.notes ? (
              <p className="text-xs text-muted-foreground">
                Belum ada deskripsi alasan atau catatan untuk trade ini.
              </p>
            ) : null}

            {trade.notes && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-medium text-muted-foreground">Catatan refleksi</h3>
                <p className="whitespace-pre-wrap break-words rounded-lg border border-border/70 bg-secondary/20 p-3 text-sm leading-relaxed text-foreground">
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
                        className="inline-flex max-w-full items-center gap-1.5 break-all text-xs text-foreground underline underline-offset-4 hover:text-muted-foreground"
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
        </div>

        {/* Kolom meta: Checklist, Emosi, Mistake, Tag */}
        <aside className="flex flex-col gap-4">
          {trade.checklist.length > 0 && (
            <section className="rounded-xl border border-border/80 bg-card p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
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

          <section className="space-y-3 rounded-xl border border-border/80 bg-card p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Psikologi & label
            </h2>
            {trade.emotions.length === 0 &&
            trade.mistakes.length === 0 &&
            trade.tags.length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada label psikologi atau tag.</p>
            ) : (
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
            )}
          </section>
        </aside>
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
