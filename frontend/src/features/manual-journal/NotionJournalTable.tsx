import { useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { ExternalLink, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Input, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import { journalApi } from './api'
import { journalKey } from './hooks'
import { validateChartImageInput } from './image'
import {
  computeOutcomeMetrics,
  emptyTrade,
  formatAmount,
  formatSignedAmount,
  friendlyJournalError,
  normalizeDecimalInput,
  pnlTone,
  safeReasonUrl,
  tradeDay,
  validateDecimal,
  wibDay,
  wibDayTimestamp,
} from './model'
import { Screenshots } from './Screenshots'
import type {
  JournalAccount,
  JournalOutcome,
  JournalReason,
  JournalTrade,
  TradeInput,
} from './types'
import { ImageDropzone } from './ui'

const POPULAR_PAIRS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'USTEC', 'US30', 'BTCUSD'] as const

const PRESS_FEEDBACK =
  'transition-[transform,background-color,color,border-color] duration-150 [transition-timing-function:var(--ease-out)] active:scale-[0.97]'

interface EntryDraft {
  serverId?: string
  base: JournalTrade | null
  day: string
  asset: string
  side: 'long' | 'short'
  outcome: JournalOutcome
  risk_amount: string
  entry_price: string
  stop_loss: string
  take_profit: string
  reasons: JournalReason[]
}

export interface NotionJournalTableProps {
  trades: JournalTrade[]
  accounts: JournalAccount[]
  accountId: string
  currency?: string
  archived?: boolean
  recentAssets?: string[]
  checklist?: string[]
  fixedDay?: string
  onSaveRow: (input: TradeInput, id?: string) => Promise<JournalTrade>
  onOpenDetail: (trade: JournalTrade) => void
  onEditTrade?: (trade: JournalTrade) => void
  onAddNew?: (day?: string) => void
  onDeleteRow?: (id: string) => Promise<void>
}

function makeReasonId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `r-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function tradeToDraft(trade: JournalTrade): EntryDraft {
  const textReasons = (trade.reasons ?? [])
    .filter((r) => r.description?.trim() || r.url?.trim())
    .map((r) => ({ id: r.id || makeReasonId(), description: r.description ?? '', url: r.url }))
  return {
    serverId: trade.id,
    base: trade,
    day: tradeDay(trade),
    asset: trade.asset ?? '',
    side: trade.side === 'short' ? 'short' : 'long',
    outcome: trade.outcome ?? '',
    risk_amount: trade.risk_amount ?? '',
    entry_price: trade.entry_price ?? '',
    stop_loss: trade.stop_loss ?? '',
    take_profit: trade.take_profit ?? '',
    reasons: textReasons.length > 0 ? textReasons : [{ id: makeReasonId(), description: '' }],
  }
}

function createEmptyDraft(day: string): EntryDraft {
  return {
    base: null,
    day,
    asset: '',
    side: 'long',
    outcome: '',
    risk_amount: '',
    entry_price: '',
    stop_loss: '',
    take_profit: '',
    reasons: [{ id: makeReasonId(), description: '' }],
  }
}

function validateOptionalPositive(
  raw: string,
  decimals: number,
  label: string,
): { value: string | null; error?: string } {
  const norm = normalizeDecimalInput(raw.trim() || null, false)
  if (norm === null) return { value: null }
  if (!validateDecimal(norm, decimals, false) || Number(norm) <= 0) {
    return { value: null, error: `${label} harus angka lebih dari 0.` }
  }
  return { value: norm }
}

function buildEntryPayload(
  draft: EntryDraft,
  accountId: string,
  checklistTemplate: string[],
): { input?: TradeInput; error?: string } {
  const asset = draft.asset.trim().toUpperCase()
  const riskCheck = validateOptionalPositive(draft.risk_amount, 4, 'Amount risk')
  if (riskCheck.error) return { error: riskCheck.error }
  const entryCheck = validateOptionalPositive(draft.entry_price, 8, 'Harga entry')
  if (entryCheck.error) return { error: entryCheck.error }
  const slCheck = validateOptionalPositive(draft.stop_loss, 8, 'Harga SL')
  if (slCheck.error) return { error: slCheck.error }
  const tpCheck = validateOptionalPositive(draft.take_profit, 8, 'Harga TP')
  if (tpCheck.error) return { error: tpCheck.error }

  const calc = computeOutcomeMetrics({
    side: draft.side,
    outcome: draft.outcome,
    risk_amount: riskCheck.value,
    entry_price: entryCheck.value,
    stop_loss: slCheck.value,
    take_profit: tpCheck.value,
  })
  if (calc.directionError) {
    return { error: calc.directionError }
  }

  const cleanedReasons: JournalReason[] = []
  for (const r of draft.reasons) {
    const desc = r.description.trim()
    const url = (r.url ?? '').trim()
    if (!desc && !url) continue
    if (url && !safeReasonUrl(url)) {
      return { error: 'URL pada Reason wajib diawali https:// yang valid.' }
    }
    cleanedReasons.push({
      id: r.id || makeReasonId(),
      description: desc,
      ...(url ? { url } : {}),
    })
  }

  const base = draft.base
  const baseDay = base ? tradeDay(base) : ''
  const dayChanged = !base || baseDay !== draft.day
  const fallbackTs = wibDayTimestamp(draft.day)

  let status: TradeInput['status']
  let openedAt: string | null = base?.opened_at ?? null
  let closedAt: string | null = base?.closed_at ?? null
  let netPnl: string | null
  let exitPrice: string | null = base?.exit_price ?? null

  if (draft.outcome && asset && calc.pnl !== null) {
    status = 'closed'
    openedAt = dayChanged || !openedAt ? fallbackTs : openedAt
    closedAt = dayChanged || !closedAt ? openedAt : closedAt
    if (Date.parse(closedAt) < Date.parse(openedAt)) {
      closedAt = openedAt
    }
    netPnl = calc.pnl
    exitPrice = calc.exitPrice
  } else if (!draft.outcome && base?.status === 'closed' && base.net_pnl !== null && asset) {
    status = 'closed'
    openedAt = dayChanged || !openedAt ? fallbackTs : openedAt
    closedAt = dayChanged || !closedAt ? openedAt : closedAt
    if (Date.parse(closedAt) < Date.parse(openedAt)) {
      closedAt = openedAt
    }
    netPnl = base.net_pnl
  } else {
    status = 'draft'
    openedAt = dayChanged ? fallbackTs : openedAt ?? fallbackTs
    closedAt = null
    netPnl = null
    exitPrice = null
  }

  const checklist = base
    ? base.checklist
    : checklistTemplate.map((label) => ({ label, checked: false }))

  const firstReasonText = cleanedReasons.find((r) => r.description)?.description ?? ''
  const setupSummary = firstReasonText
    ? firstReasonText.slice(0, 100)
    : cleanedReasons.length > 0
      ? ''
      : base?.setup ?? ''

  const template = emptyTrade(accountId)
  const input: TradeInput = {
    ...template,
    ...(base
      ? {
          size: base.size,
          size_unit: base.size_unit,
          capital_snapshot: base.capital_snapshot,
          setup_rating: base.setup_rating,
          tags: base.tags,
          emotions: base.emotions,
          mistakes: base.mistakes,
          session: base.session,
          notes: base.notes,
          tradingview_urls: base.tradingview_urls,
        }
      : {}),
    account_id: accountId,
    status,
    outcome: draft.outcome,
    asset,
    side: draft.side,
    opened_at: openedAt,
    closed_at: closedAt,
    entry_price: entryCheck.value,
    stop_loss: slCheck.value,
    take_profit: tpCheck.value,
    exit_price: exitPrice,
    risk_amount: riskCheck.value,
    net_pnl: netPnl,
    setup: setupSummary,
    reasons: cleanedReasons,
    checklist,
  }

  return { input }
}

function formatRR(rr: number): string {
  const sign = rr > 0 ? '+' : ''
  return `${sign}${rr.toFixed(2)}R`
}

function summarizeReason(trade: JournalTrade): string {
  const items = (trade.reasons ?? []).filter((r) => r.description?.trim() || r.url?.trim())
  if (items.length === 0) return trade.setup || ''
  const first = items[0]?.description?.trim() || items[0]?.url?.trim() || ''
  return items.length > 1 ? `${first} (+${items.length - 1})` : first
}

export function NotionJournalTable({
  trades,
  accounts,
  accountId,
  currency,
  archived = false,
  recentAssets = [],
  checklist = [],
  fixedDay,
  onSaveRow,
  onOpenDetail,
  onEditTrade,
  onAddNew,
  onDeleteRow,
}: NotionJournalTableProps) {
  const today = fixedDay || wibDay(new Date().toISOString())
  const activeCurrency = currency || accounts.find((a) => a.id === accountId)?.currency || 'USD'

  const [localModal, setLocalModal] = useState<{ open: boolean; trade: JournalTrade | null }>({
    open: false,
    trade: null,
  })
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<JournalTrade | null>(null)
  const [deleteError, setDeleteError] = useState('')

  const handleOpenAdd = () => {
    if (archived) return
    if (onAddNew) {
      onAddNew(fixedDay)
      return
    }
    setLocalModal({ open: true, trade: null })
  }

  const handleOpenEdit = (trade: JournalTrade) => {
    if (archived) return
    if (onEditTrade) {
      onEditTrade(trade)
      return
    }
    setLocalModal({ open: true, trade })
  }

  const handleDelete = async (trade: JournalTrade) => {
    if (!onDeleteRow) return
    setDeleteError('')
    setDeletingId(trade.id)
    try {
      await onDeleteRow(trade.id)
      setConfirmDelete(null)
    } catch (err) {
      setDeleteError(friendlyJournalError(err, 'Gagal menghapus data trade.'))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="space-y-3">
      {deleteError && <Alert variant="destructive">{deleteError}</Alert>}

      {/* Action Bar Ringkas */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground tabular-nums">
          {trades.length > 0
            ? `${trades.length} data trade · klik baris untuk detail`
            : 'Belum ada data trade tercatat'}
        </p>
        {!archived && (
          <Button
            type="button"
            size="sm"
            onClick={handleOpenAdd}
            className={cn('gap-1.5', PRESS_FEEDBACK)}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Tambah data
          </Button>
        )}
      </div>

      {trades.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card/40 px-4 py-10 text-center">
          <p className="text-sm font-medium text-foreground">Belum ada catatan trade</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {fixedDay
              ? `Tambahkan data trade untuk tanggal ${fixedDay} (WIB).`
              : 'Catat entry, SL/TP, alasan, dan screenshot chart secara rapi.'}
          </p>
          {!archived && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleOpenAdd}
              className={cn('mt-4 gap-1.5', PRESS_FEEDBACK)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Tambah data
            </Button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Clean Read-First Table */}
          <div className="hidden overflow-x-auto rounded-xl border border-border/80 bg-card md:block">
            <table
              className={cn(
                'w-full border-collapse text-left text-xs',
                fixedDay ? 'min-w-[680px]' : 'min-w-[780px]',
              )}
            >
              <caption className="sr-only">Daftar trade jurnal; klik baris untuk detail</caption>
              <thead className="border-b border-border/80 bg-secondary/35 text-[11px] font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className="whitespace-nowrap px-3 py-2.5">
                    Pair
                  </th>
                  {!fixedDay && (
                    <th scope="col" className="whitespace-nowrap px-2.5 py-2.5">
                      Tanggal
                    </th>
                  )}
                  <th scope="col" className="whitespace-nowrap px-2.5 py-2.5">
                    Hasil
                  </th>
                  <th scope="col" className="whitespace-nowrap px-2.5 py-2.5 text-right">
                    Risk
                  </th>
                  <th scope="col" className="whitespace-nowrap px-2.5 py-2.5">
                    Entry / SL / TP
                  </th>
                  <th scope="col" className="whitespace-nowrap px-2.5 py-2.5 text-right">
                    RR
                  </th>
                  <th scope="col" className="whitespace-nowrap px-2.5 py-2.5 text-right">
                    P&amp;L
                  </th>
                  <th scope="col" className="whitespace-nowrap px-2.5 py-2.5">
                    Reason
                  </th>
                  <th scope="col" className="w-[88px] whitespace-nowrap px-3 py-2.5 text-center">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {trades.map((trade) => {
                  const calc = computeOutcomeMetrics({
                    side: trade.side === 'short' ? 'short' : 'long',
                    outcome: trade.outcome ?? '',
                    risk_amount: trade.risk_amount,
                    entry_price: trade.entry_price,
                    stop_loss: trade.stop_loss,
                    take_profit: trade.take_profit,
                  })
                  const displayPnl = calc.pnl ?? trade.net_pnl ?? null
                  const reasonText = summarizeReason(trade)
                  const isLong = trade.side !== 'short'
                  const rowCurrency =
                    accounts.find((a) => a.id === trade.account_id)?.currency || activeCurrency

                  return (
                    <tr
                      key={trade.id}
                      onClick={() => onOpenDetail(trade)}
                      className="group cursor-pointer transition-colors hover:bg-secondary/30"
                    >
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Buka ${trade.asset || 'Draft'}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              onOpenDetail(trade)
                            }}
                            className="max-w-[120px] truncate font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {trade.asset || 'Draft'}
                          </button>
                          <span
                            className={cn(
                              'shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold',
                              isLong
                                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
                            )}
                          >
                            {isLong ? 'Buy' : 'Sell'}
                          </span>
                        </div>
                      </td>

                      {!fixedDay && (
                        <td className="whitespace-nowrap px-2.5 py-2.5 tabular-nums text-muted-foreground">
                          {tradeDay(trade)}
                        </td>
                      )}

                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        {trade.outcome ? (
                          <span
                            className={cn(
                              'inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                              trade.outcome === 'tp'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                            )}
                          >
                            {trade.outcome}
                          </span>
                        ) : (
                          <span className="text-[11px] capitalize text-muted-foreground">
                            {trade.status}
                          </span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums text-muted-foreground">
                        {trade.risk_amount ? formatAmount(trade.risk_amount, rowCurrency) : '—'}
                      </td>

                      <td className="whitespace-nowrap px-2.5 py-2">
                        {trade.entry_price || trade.stop_loss || trade.take_profit ? (
                          <div className="inline-grid grid-cols-[30px_auto] gap-x-1.5 gap-y-0.5 text-[11px] leading-snug tabular-nums">
                            <span className="text-[10px] font-medium text-muted-foreground/75">
                              Entry
                            </span>
                            <span className="font-medium text-foreground">
                              {trade.entry_price || '—'}
                            </span>
                            <span className="text-[10px] font-medium text-rose-600/80 dark:text-rose-400/80">
                              SL
                            </span>
                            <span className="text-muted-foreground">{trade.stop_loss || '—'}</span>
                            <span className="text-[10px] font-medium text-emerald-600/80 dark:text-emerald-400/80">
                              TP
                            </span>
                            <span className="text-muted-foreground">
                              {trade.take_profit || '—'}
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums font-medium">
                        {calc.rr !== null ? (
                          <span className={pnlTone(calc.rr)}>{formatRR(calc.rr)}</span>
                        ) : calc.plannedRR !== null ? (
                          <span className="text-muted-foreground">1:{calc.plannedRR.toFixed(1)}</span>
                        ) : (
                          <span className="text-muted-foreground/60">—</span>
                        )}
                      </td>

                      <td
                        className={cn(
                          'whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums',
                          displayPnl !== null ? pnlTone(displayPnl) : 'text-muted-foreground',
                        )}
                      >
                        {displayPnl !== null ? formatSignedAmount(displayPnl, rowCurrency) : '—'}
                      </td>

                      <td className="px-2.5 py-2.5">
                        <span className="block max-w-[180px] truncate text-muted-foreground">
                          {reasonText || '—'}
                        </span>
                      </td>

                      <td
                        className="w-[88px] whitespace-nowrap px-3 py-2.5 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {!archived && (
                          <div className="inline-flex items-center justify-center gap-1">
                            <button
                              type="button"
                              title="Edit trade"
                              aria-label={`Edit ${trade.asset || 'trade'}`}
                              onClick={() => handleOpenEdit(trade)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            {onDeleteRow && (
                              <button
                                type="button"
                                title="Hapus trade"
                                aria-label={`Hapus ${trade.asset || 'trade'}`}
                                disabled={deletingId === trade.id}
                                onClick={() => setConfirmDelete(trade)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 dark:hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards */}
          <div className="space-y-2.5 md:hidden">
            {trades.map((trade) => {
              const calc = computeOutcomeMetrics({
                side: trade.side === 'short' ? 'short' : 'long',
                outcome: trade.outcome ?? '',
                risk_amount: trade.risk_amount,
                entry_price: trade.entry_price,
                stop_loss: trade.stop_loss,
                take_profit: trade.take_profit,
              })
              const displayPnl = calc.pnl ?? trade.net_pnl ?? null
              const reasonText = summarizeReason(trade)
              const isLong = trade.side !== 'short'
              const rowCurrency =
                accounts.find((a) => a.id === trade.account_id)?.currency || activeCurrency

              return (
                <div
                  key={trade.id}
                  className="rounded-xl border border-border/80 bg-card p-3.5 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenDetail(trade)}
                      className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold">{trade.asset || 'Draft'}</span>
                        <span
                          className={cn(
                            'rounded border px-1.5 py-0.5 text-[10px] font-semibold',
                            isLong
                              ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
                          )}
                        >
                          {isLong ? 'Buy' : 'Sell'}
                        </span>
                        {trade.outcome && (
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                              trade.outcome === 'tp'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                            )}
                          >
                            {trade.outcome}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                        {tradeDay(trade)}
                        {trade.risk_amount ? ` · Risk ${formatAmount(trade.risk_amount, rowCurrency)}` : ''}
                        {trade.entry_price ? ` · E ${trade.entry_price}` : ''}
                        {trade.stop_loss ? ` / SL ${trade.stop_loss}` : ''}
                        {trade.take_profit ? ` / TP ${trade.take_profit}` : ''}
                      </p>
                    </button>

                    <div className="text-right tabular-nums">
                      <p
                        className={cn(
                          'text-sm font-semibold',
                          displayPnl !== null ? pnlTone(displayPnl) : 'text-muted-foreground',
                        )}
                      >
                        {displayPnl !== null ? formatSignedAmount(displayPnl, rowCurrency) : '—'}
                      </p>
                      {calc.rr !== null && (
                        <p className="text-[11px] text-muted-foreground">{formatRR(calc.rr)}</p>
                      )}
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                    <span className="min-w-0 truncate text-xs text-muted-foreground">
                      {reasonText || 'Tanpa reason'}
                    </span>
                    {!archived && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleOpenEdit(trade)}
                          className="h-7 gap-1 px-2 text-xs"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          Edit
                        </Button>
                        {onDeleteRow && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={deletingId === trade.id}
                            onClick={() => setConfirmDelete(trade)}
                            className="h-7 gap-1 px-2 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            Hapus
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* Modal Konfirmasi Hapus Trade */}
      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => {
          if (!deletingId) setConfirmDelete(null)
        }}
        title="Hapus data trade?"
        description={
          confirmDelete
            ? `${confirmDelete.asset || 'Draft'} · ${confirmDelete.side === 'short' ? 'Sell' : 'Buy'} · ${tradeDay(confirmDelete)}`
            : undefined
        }
        size="sm"
        footer={
          confirmDelete ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDelete(null)}
              >
                Batal
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                isLoading={deletingId === confirmDelete.id}
                onClick={() => void handleDelete(confirmDelete)}
              >
                Ya, hapus
              </Button>
            </>
          ) : undefined
        }
      >
        <p className="text-xs leading-relaxed text-muted-foreground">
          Data trade beserta seluruh screenshot chart terkait akan dihapus permanen dan tidak bisa
          dikembalikan.
        </p>
      </Modal>

      {/* Fallback local modal saat dipakai standalone tanpa handler parent */}
      {!onAddNew && !onEditTrade && (
        <TradeEntryModal
          open={localModal.open}
          trade={localModal.trade}
          defaultDay={today}
          fixedDay={fixedDay}
          currency={activeCurrency}
          accountId={accountId}
          recentAssets={recentAssets}
          checklist={checklist}
          onClose={() => setLocalModal({ open: false, trade: null })}
          onSave={onSaveRow}
        />
      )}
    </div>
  )
}

export function TradeEntryModal({
  open,
  trade,
  defaultDay,
  fixedDay,
  currency,
  accountId,
  recentAssets = [],
  checklist = [],
  onClose,
  onSave,
}: {
  open: boolean
  trade: JournalTrade | null
  defaultDay: string
  fixedDay?: string
  currency: string
  accountId: string
  recentAssets?: string[]
  checklist?: string[]
  onClose: () => void
  onSave: (input: TradeInput, id?: string) => Promise<JournalTrade>
}) {
  const client = useQueryClient()
  const pairListId = useId()
  const uploadInputId = useId()
  const editing = Boolean(trade)

  const [draft, setDraft] = useState<EntryDraft>(() =>
    trade ? tradeToDraft(trade) : createEmptyDraft(fixedDay || defaultDay),
  )
  const [queuedFiles, setQueuedFiles] = useState<File[]>([])
  const [fileError, setFileError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const previews = useMemo(
    () => queuedFiles.map((file) => ({ file, url: URL.createObjectURL(file) })),
    [queuedFiles],
  )

  useEffect(() => {
    return () => {
      for (const p of previews) URL.revokeObjectURL(p.url)
    }
  }, [previews])

  const pairSuggestions = useMemo(() => {
    const set = new Set<string>(POPULAR_PAIRS)
    for (const a of recentAssets) if (a) set.add(a.toUpperCase())
    return [...set]
  }, [recentAssets])

  const calc = computeOutcomeMetrics({
    side: draft.side,
    outcome: draft.outcome,
    risk_amount: draft.risk_amount,
    entry_price: draft.entry_price,
    stop_loss: draft.stop_loss,
    take_profit: draft.take_profit,
  })

  const handleClose = () => {
    if (saving) return
    onClose()
  }

  const handleAddFiles = (files: File[]) => {
    setFileError('')
    const accepted: File[] = []
    for (const file of files) {
      const check = validateChartImageInput(file)
      if (check) {
        setFileError(check)
        continue
      }
      accepted.push(file)
    }
    if (accepted.length > 0) {
      setQueuedFiles((prev) => [...prev, ...accepted])
    }
  }

  const updateReason = (id: string, patch: Partial<JournalReason>) => {
    setDraft((d) => ({
      ...d,
      reasons: d.reasons.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }))
    setError('')
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')

    const built = buildEntryPayload(draft, accountId, checklist)
    if (built.error || !built.input) {
      setError(built.error ?? 'Lengkapi data trade terlebih dahulu.')
      return
    }

    setSaving(true)
    try {
      const saved = await onSave(built.input, trade?.id)
      if (!trade && queuedFiles.length > 0) {
        const failed: string[] = []
        for (const file of queuedFiles) {
          try {
            await journalApi.uploadScreenshot(saved.id, file)
          } catch (err) {
            failed.push(err instanceof Error ? `${file.name}: ${err.message}` : file.name)
          }
        }
        await client.invalidateQueries({ queryKey: journalKey })
        if (failed.length > 0) {
          setError(`Data tersimpan, tetapi gagal unggah screenshot (${failed[0]}).`)
          return
        }
      }
      onClose()
    } catch (err) {
      setError(friendlyJournalError(err, 'Gagal menyimpan data trade.'))
    } finally {
      setSaving(false)
    }
  }

  const hasDirError = Boolean(calc.directionError)

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={editing ? 'Edit data trade' : 'Tambah data trade'}
      description={fixedDay ? `Tanggal ${fixedDay} · WIB` : 'Form ringkas pencatatan trade · WIB'}
      size="2xl"
      className="md:max-w-4xl"
    >
      <datalist id={pairListId}>
        {pairSuggestions.map((pair) => (
          <option key={pair} value={pair} />
        ))}
      </datalist>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <Alert variant="destructive" className="text-xs">
            {error}
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-start md:gap-6">
          {/* Kolom Kiri: Data Trade */}
          <div className="space-y-4 md:col-span-6">
            {/* Pair & Posisi */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="entry-pair" className="mb-1 block text-xs font-medium text-muted-foreground">
              Pair
            </label>
            <Input
              id="entry-pair"
              list={pairListId}
              placeholder="XAUUSD"
              disabled={saving}
              value={draft.asset}
              onChange={(e) => setDraft((d) => ({ ...d, asset: e.target.value.toUpperCase() }))}
            />
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Posisi</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(['long', 'short'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  disabled={saving}
                  aria-pressed={draft.side === side}
                  onClick={() => setDraft((d) => ({ ...d, side }))}
                  className={cn(
                    'h-10 rounded-lg border text-xs font-semibold',
                    PRESS_FEEDBACK,
                    draft.side === side
                      ? side === 'long'
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {side === 'long' ? 'Buy' : 'Sell'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Hasil & Amount Risk */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Hasil</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(['tp', 'sl'] as const).map((outcome) => (
                <button
                  key={outcome}
                  type="button"
                  disabled={saving}
                  aria-pressed={draft.outcome === outcome}
                  onClick={() =>
                    setDraft((d) => ({ ...d, outcome: d.outcome === outcome ? '' : outcome }))
                  }
                  className={cn(
                    'h-10 rounded-lg border text-xs font-semibold uppercase',
                    PRESS_FEEDBACK,
                    draft.outcome === outcome
                      ? outcome === 'tp'
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {outcome}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="entry-risk" className="mb-1 block text-xs font-medium text-muted-foreground">
              Amount Risk ({currency})
            </label>
            <Input
              id="entry-risk"
              inputMode="decimal"
              placeholder="50"
              disabled={saving}
              value={draft.risk_amount}
              onChange={(e) => setDraft((d) => ({ ...d, risk_amount: e.target.value }))}
              className="tabular-nums"
            />
          </div>
        </div>

        {/* Entry / SL / TP */}
        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label htmlFor="entry-price" className="mb-1 block text-xs font-medium text-muted-foreground">
              Entry
            </label>
            <Input
              id="entry-price"
              inputMode="decimal"
              placeholder="2650"
              disabled={saving}
              value={draft.entry_price}
              onChange={(e) => setDraft((d) => ({ ...d, entry_price: e.target.value }))}
              className="tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="entry-sl" className="mb-1 block text-xs font-medium text-muted-foreground">
              SL
            </label>
            <Input
              id="entry-sl"
              inputMode="decimal"
              placeholder="2640"
              disabled={saving}
              aria-invalid={hasDirError || undefined}
              value={draft.stop_loss}
              onChange={(e) => setDraft((d) => ({ ...d, stop_loss: e.target.value }))}
              className={cn('tabular-nums', hasDirError && 'border-rose-500 focus-visible:ring-rose-500')}
            />
          </div>
          <div>
            <label htmlFor="entry-tp" className="mb-1 block text-xs font-medium text-muted-foreground">
              TP
            </label>
            <Input
              id="entry-tp"
              inputMode="decimal"
              placeholder="2680"
              disabled={saving}
              aria-invalid={hasDirError || undefined}
              value={draft.take_profit}
              onChange={(e) => setDraft((d) => ({ ...d, take_profit: e.target.value }))}
              className={cn('tabular-nums', hasDirError && 'border-rose-500 focus-visible:ring-rose-500')}
            />
          </div>
        </div>

        {/* Live Kalkulasi Banner */}
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-secondary/30 px-3 py-2 text-xs tabular-nums">
          <span className="text-muted-foreground">Kalkulasi hasil</span>
          {calc.pnl !== null && calc.rr !== null ? (
            <span className={cn('font-semibold', pnlTone(calc.pnl))}>
              {formatSignedAmount(calc.pnl, currency)} ({formatRR(calc.rr)})
            </span>
          ) : calc.directionError ? (
            <span className="text-rose-600 dark:text-rose-400">{calc.directionError}</span>
          ) : calc.missingHint ? (
            <span className="text-amber-600 dark:text-amber-400">{calc.missingHint}</span>
          ) : calc.plannedRR !== null ? (
            <span className="text-muted-foreground">Plan 1:{calc.plannedRR.toFixed(2)}</span>
          ) : (
            <span className="text-muted-foreground">Pilih TP atau SL untuk hitung otomatis</span>
          )}
        </div>

            {/* Tanggal WIB */}
            {!fixedDay && (
              <div>
                <label htmlFor="entry-day" className="mb-1 block text-xs font-medium text-muted-foreground">
                  Tanggal (WIB)
                </label>
                <Input
                  id="entry-day"
                  type="date"
                  disabled={saving}
                  value={draft.day}
                  onChange={(e) => setDraft((d) => ({ ...d, day: e.target.value }))}
                  className="tabular-nums"
                />
              </div>
            )}
          </div>

          {/* Kolom Kanan (Desktop): Reason & Screenshot Chart */}
          <div className="space-y-4 border-t border-border/70 pt-4 md:col-span-6 md:border-t-0 md:border-l md:border-border/70 md:pt-0 md:pl-6">
            {/* Reason (Murni teks & URL, terpisah dari screenshot chart) */}
            <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">Reason (opsional)</span>
            {draft.reasons.length < 20 && (
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    reasons: [...d.reasons, { id: makeReasonId(), description: '' }],
                  }))
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline disabled:opacity-50"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Tambah reason
              </button>
            )}
          </div>

          <div className="space-y-2">
            {draft.reasons.map((item, idx) => {
              const hasValidUrl = Boolean(item.url?.trim() && safeReasonUrl(item.url.trim()))
              return (
                <div
                  key={item.id}
                  className="space-y-2 rounded-lg border border-border/75 bg-secondary/15 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`entry-reason-desc-${item.id}`}
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      Reason #{idx + 1}
                    </label>
                    {draft.reasons.length > 1 && (
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={`Hapus reason ${idx + 1}`}
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            reasons: d.reasons.filter((r) => r.id !== item.id),
                          }))
                        }
                        className="rounded p-0.5 text-muted-foreground hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <textarea
                    id={`entry-reason-desc-${item.id}`}
                    rows={2}
                    disabled={saving}
                    value={item.description}
                    placeholder="Contoh: Sweep liquidity H1 + BOS M15 + Order Block"
                    onChange={(e) => updateReason(item.id, { description: e.target.value })}
                    className="w-full resize-none rounded-lg border border-input bg-background px-2.5 py-1.5 text-base sm:text-xs text-foreground placeholder:text-muted-foreground/55 focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
                  />
                  <div className="flex items-center gap-1.5">
                    <Input
                      id={`entry-reason-url-${item.id}`}
                      type="url"
                      disabled={saving}
                      aria-label={`URL referensi reason ${idx + 1}`}
                      value={item.url ?? ''}
                      placeholder="URL referensi opsional (https://www.tradingview.com/x/...)"
                      onChange={(e) => updateReason(item.id, { url: e.target.value })}
                      className="h-8 text-xs"
                    />
                    {hasValidUrl && (
                      <a
                        href={item.url!.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Buka URL"
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Screenshot Chart (Section Khusus Terpisah) */}
        <div className="space-y-2.5 border-t border-border/70 pt-3.5">
          {editing && trade ? (
            <Screenshots entryId={trade.id} compact />
          ) : (
            <>
              <span className="block text-xs font-medium text-muted-foreground">
                Screenshot chart (opsional)
              </span>
              <ImageDropzone
                id={uploadInputId}
                multiple
                disabled={saving}
                ariaLabel="Unggah gambar chart"
                hint="Privat · otomatis dikompres · PNG, JPG, WebP, GIF"
                onFiles={handleAddFiles}
              />
              {fileError && <Alert variant="destructive">{fileError}</Alert>}
              {previews.length > 0 && (
                <ul className="grid grid-cols-2 gap-2">
                  {previews.map((item, idx) => (
                    <li
                      key={`${item.file.name}-${idx}`}
                      className="relative overflow-hidden rounded-lg border border-border bg-secondary/20"
                    >
                      <img
                        src={item.url}
                        alt={item.file.name}
                        className="aspect-video w-full object-cover"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={`Hapus ${item.file.name}`}
                        onClick={() =>
                          setQueuedFiles((prev) => prev.filter((_, fileIdx) => fileIdx !== idx))
                        }
                        className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/90"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <p className="truncate px-2 py-1 text-[11px] text-muted-foreground">
                        {item.file.name}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-border/70 pt-3.5">
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={handleClose}>
            Batal
          </Button>
          <Button type="submit" size="sm" isLoading={saving} className={PRESS_FEEDBACK}>
            {saving ? 'Memproses…' : 'Simpan data'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
