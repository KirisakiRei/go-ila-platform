import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Camera,
  Check,
  ExternalLink,
  ImagePlus,
  Link2,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { Button, Input, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import { journalApi } from './api'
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
import type {
  JournalAccount,
  JournalOutcome,
  JournalReason,
  JournalTrade,
  TradeInput,
} from './types'

const POPULAR_PAIRS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'USTEC', 'US30', 'BTCUSD'] as const

const PRESS_FEEDBACK =
  'transition-transform duration-150 [transition-timing-function:var(--ease-out)] active:scale-[0.97]'

type RowSaveState = 'idle' | 'saving' | 'saved' | 'error'

interface RowDraft {
  localKey: string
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

interface RowQueueEntry {
  inFlight: boolean
  pending: RowDraft | null
  resolvedId?: string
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
  autoAddWhenEmpty?: boolean
  addSignal?: number
  onSaveRow: (input: TradeInput, id?: string) => Promise<JournalTrade>
  onOpenDetail: (trade: JournalTrade) => void
  onDeleteRow?: (id: string) => Promise<void>
}

function makeReasonId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `r-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function tradeToDraft(trade: JournalTrade): RowDraft {
  return {
    localKey: trade.id,
    serverId: trade.id,
    base: trade,
    day: tradeDay(trade),
    asset: trade.asset,
    side: trade.side === 'short' ? 'short' : 'long',
    outcome: trade.outcome ?? '',
    risk_amount: trade.risk_amount ?? '',
    entry_price: trade.entry_price ?? '',
    stop_loss: trade.stop_loss ?? '',
    take_profit: trade.take_profit ?? '',
    reasons: trade.reasons ?? [],
  }
}

function createEmptyDraft(localKey: string, day: string): RowDraft {
  return {
    localKey,
    base: null,
    day,
    asset: '',
    side: 'long',
    outcome: '',
    risk_amount: '',
    entry_price: '',
    stop_loss: '',
    take_profit: '',
    reasons: [],
  }
}

function isRowEmpty(draft: RowDraft): boolean {
  return (
    !draft.asset.trim() &&
    !draft.outcome &&
    !draft.risk_amount.trim() &&
    !draft.entry_price.trim() &&
    !draft.stop_loss.trim() &&
    !draft.take_profit.trim() &&
    draft.reasons.length === 0
  )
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

function buildRowPayload(
  draft: RowDraft,
  accountId: string,
  checklistTemplate: string[],
  options?: { allowEmptyDraft?: boolean },
): { input?: TradeInput; error?: string; skip?: boolean } {
  if (!draft.serverId && isRowEmpty(draft) && !options?.allowEmptyDraft) {
    return { skip: true }
  }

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
    const shot = (r.screenshot_id ?? '').trim()
    if (!desc && !url && !shot) continue
    if (url && !safeReasonUrl(url)) {
      return { error: 'URL pada Reason wajib diawali https:// yang valid.' }
    }
    cleanedReasons.push({
      id: r.id || makeReasonId(),
      description: desc,
      ...(url ? { url } : {}),
      ...(shot ? { screenshot_id: shot } : {}),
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
    // Preserve legacy closed entries that have persisted net_pnl without TP/SL outcome.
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

export function NotionJournalTable({
  trades,
  accounts,
  accountId,
  currency,
  archived = false,
  recentAssets = [],
  checklist = [],
  fixedDay,
  autoAddWhenEmpty = false,
  addSignal = 0,
  onSaveRow,
  onOpenDetail,
  onDeleteRow,
}: NotionJournalTableProps) {
  const today = fixedDay || wibDay(new Date().toISOString())
  const activeCurrency = currency || accounts.find((a) => a.id === accountId)?.currency || 'USD'
  const pairListId = useId()

  const pairSuggestions = useMemo(() => {
    const merged = new Set<string>([...recentAssets, ...POPULAR_PAIRS])
    return Array.from(merged).slice(0, 20)
  }, [recentAssets])

  const [rows, setRows] = useState<RowDraft[]>(() => {
    const initial = trades.map(tradeToDraft)
    if (autoAddWhenEmpty && !archived && initial.length === 0) {
      return [createEmptyDraft('new-initial', today)]
    }
    return initial
  })
  const [prevTrades, setPrevTrades] = useState(trades)
  const [saveStates, setSaveStates] = useState<Record<string, RowSaveState>>({})
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})
  const [reasonModalKey, setReasonModalKey] = useState<string | null>(null)
  const [mobileModalOpen, setMobileModalOpen] = useState(false)
  const [deletingKey, setDeletingKey] = useState<string | null>(null)
  const [lastAddSignal, setLastAddSignal] = useState(addSignal)

  const newRowCounterRef = useRef(0)
  const queueRef = useRef<Record<string, RowQueueEntry>>({})
  const pairInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const pendingFocusKeyRef = useRef<string | null>(
    autoAddWhenEmpty && !archived && trades.length === 0 ? 'new-initial' : null,
  )
  const savedTimerRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  // Render-phase reconciliation when server trades refresh without wiping unsaved local drafts.
  if (trades !== prevTrades) {
    setPrevTrades(trades)
    setRows((current) => {
      const serverById = new Map(trades.map((t) => [t.id, t]))
      const seen = new Set<string>()
      const merged: RowDraft[] = []

      for (const row of current) {
        if (row.serverId) {
          const fresh = serverById.get(row.serverId)
          if (fresh) {
            seen.add(fresh.id)
            const q = queueRef.current[row.localKey]
            merged.push(
              q?.inFlight || q?.pending ? row : { ...tradeToDraft(fresh), localKey: row.localKey },
            )
          }
        } else {
          merged.push(row)
        }
      }

      const added: RowDraft[] = []
      for (const t of trades) {
        if (!seen.has(t.id)) {
          added.push(tradeToDraft(t))
        }
      }

      const next = [...added, ...merged]
      if (autoAddWhenEmpty && !archived && next.length === 0) {
        return [createEmptyDraft('new-initial', today)]
      }
      return next
    })
  }

  useEffect(() => {
    const timers = savedTimerRef.current
    return () => {
      Object.values(timers).forEach(clearTimeout)
    }
  }, [])

  useEffect(() => {
    if (pendingFocusKeyRef.current) {
      const key = pendingFocusKeyRef.current
      pendingFocusKeyRef.current = null
      pairInputRefs.current[key]?.focus()
    }
  }, [rows])

  const addNewRow = useCallback(() => {
    if (archived) return
    const key = `new-${++newRowCounterRef.current}`
    pendingFocusKeyRef.current = key
    setRows((prev) => [...prev, createEmptyDraft(key, today)])
  }, [archived, today])

  if (addSignal !== lastAddSignal) {
    setLastAddSignal(addSignal)
    if (addSignal > 0 && !archived) {
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setMobileModalOpen(true)
      } else {
        const key = `new-sig-${addSignal}`
        pendingFocusKeyRef.current = key
        setRows((prev) => [...prev, createEmptyDraft(key, today)])
      }
    }
  }

  const flushRowQueue = useCallback(
    async (localKey: string): Promise<string | undefined> => {
      const entry = queueRef.current[localKey]
      if (!entry || entry.inFlight) return entry?.resolvedId

      while (entry.pending) {
        const draftToSave = entry.pending
        entry.pending = null
        const effectiveDraft: RowDraft = entry.resolvedId
          ? { ...draftToSave, serverId: entry.resolvedId }
          : draftToSave

        const built = buildRowPayload(effectiveDraft, accountId, checklist)
        if (built.skip) {
          setRowErrors((prev) => {
            if (!prev[localKey]) return prev
            const next = { ...prev }
            delete next[localKey]
            return next
          })
          setSaveStates((prev) => ({ ...prev, [localKey]: 'idle' }))
          continue
        }
        if (built.error || !built.input) {
          setRowErrors((prev) => ({ ...prev, [localKey]: built.error ?? 'Data tidak valid.' }))
          setSaveStates((prev) => ({ ...prev, [localKey]: 'error' }))
          continue
        }

        entry.inFlight = true
        setSaveStates((prev) => ({ ...prev, [localKey]: 'saving' }))
        setRowErrors((prev) => {
          if (!prev[localKey]) return prev
          const next = { ...prev }
          delete next[localKey]
          return next
        })

        try {
          const saved = await onSaveRow(built.input, effectiveDraft.serverId)
          entry.resolvedId = saved.id
          setRows((prev) =>
            prev.map((r) =>
              r.localKey === localKey ? { ...r, serverId: saved.id, base: saved } : r,
            ),
          )
          setSaveStates((prev) => ({ ...prev, [localKey]: 'saved' }))
          clearTimeout(savedTimerRef.current[localKey])
          savedTimerRef.current[localKey] = setTimeout(() => {
            setSaveStates((prev) =>
              prev[localKey] === 'saved' ? { ...prev, [localKey]: 'idle' } : prev,
            )
          }, 1600)
        } catch (err) {
          setRowErrors((prev) => ({
            ...prev,
            [localKey]: friendlyJournalError(err, 'Gagal menyimpan baris.'),
          }))
          setSaveStates((prev) => ({ ...prev, [localKey]: 'error' }))
        } finally {
          entry.inFlight = false
        }
      }

      return entry.resolvedId
    },
    [accountId, checklist, onSaveRow],
  )

  const enqueueSave = useCallback(
    (draft: RowDraft) => {
      if (archived) return
      let entry = queueRef.current[draft.localKey]
      if (!entry) {
        entry = { inFlight: false, pending: null, resolvedId: draft.serverId }
        queueRef.current[draft.localKey] = entry
      } else if (draft.serverId && !entry.resolvedId) {
        entry.resolvedId = draft.serverId
      }
      entry.pending = draft
      void flushRowQueue(draft.localKey)
    },
    [archived, flushRowQueue],
  )

  // Ensure an unsaved draft row has a persisted serverId before uploading a Reason photo.
  const ensureRowPersisted = useCallback(
    async (draft: RowDraft): Promise<string> => {
      const existing = draft.serverId ?? queueRef.current[draft.localKey]?.resolvedId
      if (existing) return existing

      const built = buildRowPayload(draft, accountId, checklist, { allowEmptyDraft: true })
      if (built.error || !built.input) {
        throw new Error(built.error ?? 'Perbaiki input baris sebelum upload foto.')
      }
      const saved = await onSaveRow(built.input)
      let entry = queueRef.current[draft.localKey]
      if (!entry) {
        entry = { inFlight: false, pending: null, resolvedId: saved.id }
        queueRef.current[draft.localKey] = entry
      } else {
        entry.resolvedId = saved.id
      }
      setRows((prev) =>
        prev.map((r) =>
          r.localKey === draft.localKey ? { ...r, serverId: saved.id, base: saved } : r,
        ),
      )
      return saved.id
    },
    [accountId, checklist, onSaveRow],
  )

  const updateRow = useCallback(
    (localKey: string, updater: (prev: RowDraft) => RowDraft, saveNow = false) => {
      setRows((prev) =>
        prev.map((row) => {
          if (row.localKey !== localKey) return row
          const next = updater(row)
          if (saveNow) enqueueSave(next)
          return next
        }),
      )
    },
    [enqueueSave],
  )

  const handleDelete = useCallback(
    async (row: RowDraft) => {
      if (archived) return
      if (!row.serverId) {
        setRows((prev) => prev.filter((r) => r.localKey !== row.localKey))
        return
      }
      if (!onDeleteRow) return
      setDeletingKey(row.localKey)
      try {
        await onDeleteRow(row.serverId)
        setRows((prev) => prev.filter((r) => r.localKey !== row.localKey))
      } catch (err) {
        setRowErrors((prev) => ({
          ...prev,
          [row.localKey]: friendlyJournalError(err, 'Gagal menghapus baris.'),
        }))
        setSaveStates((prev) => ({ ...prev, [row.localKey]: 'error' }))
      } finally {
        setDeletingKey(null)
      }
    },
    [archived, onDeleteRow],
  )

  const focusNextOrAdd = useCallback(
    (rowIndex: number) => {
      const nextRow = rows[rowIndex + 1]
      if (nextRow) {
        pairInputRefs.current[nextRow.localKey]?.focus()
      } else if (!archived) {
        addNewRow()
      }
    },
    [rows, archived, addNewRow],
  )

  const activeReasonRow = useMemo(
    () => (reasonModalKey ? rows.find((r) => r.localKey === reasonModalKey) ?? null : null),
    [reasonModalKey, rows],
  )

  const currencySymbol = activeCurrency === 'USD' ? '$' : activeCurrency

  return (
    <div className="space-y-3">
      <datalist id={pairListId}>
        {pairSuggestions.map((pair) => (
          <option key={pair} value={pair} />
        ))}
      </datalist>

      {/* Desktop Notion Table — ZERO horizontal scroll (table-fixed w-full) */}
      <div className="hidden lg:block">
        <div className="overflow-hidden rounded-xl border border-border/80 bg-card">
          <table className="w-full table-fixed border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border/80 bg-secondary/35 text-[11px] font-medium text-muted-foreground">
                <th className="w-[17%] px-2.5 py-2.5">Pair & Posisi</th>
                <th className="w-[10%] px-1.5 py-2.5 text-center">Hasil</th>
                <th className="w-[11%] px-1.5 py-2.5 text-right">Risk ({currencySymbol})</th>
                <th className="w-[28%] px-1.5 py-2.5">
                  <div className="grid grid-cols-3 gap-1 text-right">
                    <span className="pr-1">Entry</span>
                    <span className="pr-1 text-rose-600/80 dark:text-rose-400/80">SL</span>
                    <span className="pr-1 text-emerald-600/80 dark:text-emerald-400/80">TP</span>
                  </div>
                </th>
                <th className="w-[13%] px-2 py-2.5 text-right">Kalkulasi</th>
                <th className="w-[16%] px-2 py-2.5">Reason</th>
                <th className="w-[5%] px-1.5 py-2.5 text-right" aria-label="Aksi" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-muted-foreground">
                    Belum ada catatan trade.{' '}
                    {!archived && (
                      <button
                        type="button"
                        onClick={addNewRow}
                        className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
                      >
                        Tambah baris pertama
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                rows.map((row, rowIndex) => {
                  const state = saveStates[row.localKey] ?? 'idle'
                  const errorMsg = rowErrors[row.localKey]
                  const calc = computeOutcomeMetrics({
                    side: row.side,
                    outcome: row.outcome,
                    risk_amount: row.risk_amount,
                    entry_price: row.entry_price,
                    stop_loss: row.stop_loss,
                    take_profit: row.take_profit,
                  })
                  const priceInvalid = Boolean(calc.directionError)
                  const legacyPnl = !row.outcome && row.base?.net_pnl ? row.base.net_pnl : null
                  const photoCount = row.reasons.filter((r) => r.screenshot_id).length
                  const linkCount = row.reasons.filter((r) => r.url).length
                  const firstDesc =
                    row.reasons.find((r) => r.description.trim())?.description.trim() ||
                    (row.reasons.length === 0 ? row.base?.setup?.trim() : '') ||
                    ''

                  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      enqueueSave(row)
                      focusNextOrAdd(rowIndex)
                    }
                  }

                  return (
                    <tr
                      key={row.localKey}
                      className={cn(
                        'group align-middle transition-colors duration-100 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-secondary/20',
                        errorMsg && 'bg-rose-500/[0.04]',
                      )}
                    >
                      {/* 1. Pair & Posisi */}
                      <td className="px-2 py-2 align-middle">
                        <div className="flex items-center gap-1">
                          <input
                            ref={(el) => {
                              pairInputRefs.current[row.localKey] = el
                            }}
                            type="text"
                            list={pairListId}
                            disabled={archived}
                            value={row.asset}
                            placeholder="XAUUSD"
                            aria-label={
                              row.serverId ? `Nama pair ${row.asset || 'baris'}` : 'Nama pair baris baru'
                            }
                            onChange={(e) =>
                              updateRow(row.localKey, (r) => ({
                                ...r,
                                asset: e.target.value.toUpperCase(),
                              }))
                            }
                            onBlur={() => enqueueSave(row)}
                            onKeyDown={handleKeyDown}
                            className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-xs font-semibold uppercase tracking-wide text-foreground placeholder:font-normal placeholder:normal-case placeholder:text-muted-foreground/50 focus:border-border focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
                          />
                          <button
                            type="button"
                            disabled={archived}
                            aria-label={`Posisi ${row.side === 'long' ? 'Buy' : 'Sell'}, klik untuk ganti`}
                            onClick={() =>
                              updateRow(
                                row.localKey,
                                (r) => ({ ...r, side: r.side === 'long' ? 'short' : 'long' }),
                                true,
                              )
                            }
                            className={cn(
                              'shrink-0 rounded-md border px-1.5 py-1 text-[10px] font-semibold',
                              PRESS_FEEDBACK,
                              row.side === 'long'
                                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
                            )}
                          >
                            {row.side === 'long' ? 'Buy' : 'Sell'}
                          </button>
                        </div>

                        <div className="mt-0.5 flex items-center justify-between gap-1 px-1.5">
                          {!fixedDay ? (
                            <input
                              type="date"
                              disabled={archived}
                              value={row.day}
                              aria-label="Tanggal trade"
                              onChange={(e) => {
                                const nextDay = e.target.value || today
                                updateRow(row.localKey, (r) => ({ ...r, day: nextDay }), true)
                              }}
                              className="w-[104px] bg-transparent text-[10px] tabular-nums text-muted-foreground/80 focus:text-foreground focus:outline-none"
                            />
                          ) : (
                            <span className="text-[10px] tabular-nums text-muted-foreground/70">
                              {row.day}
                            </span>
                          )}
                          {row.base && (
                            <button
                              type="button"
                              onClick={() => onOpenDetail(row.base!)}
                              aria-label={`Buka ${row.asset || 'trade'}`}
                              title="Buka detail trade"
                              className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground transition-opacity hover:text-foreground [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-focus-within:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:group-hover:opacity-100"
                            >
                              <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                              Buka
                            </button>
                          )}
                        </div>
                        {errorMsg && (
                          <p
                            role="alert"
                            className="mt-1 flex items-center gap-1 px-1.5 text-[10px] leading-tight text-rose-600 dark:text-rose-400"
                          >
                            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="truncate" title={errorMsg}>
                              {errorMsg}
                            </span>
                          </p>
                        )}
                      </td>

                      {/* 2. Hasil (TP / SL toggle) */}
                      <td className="px-1.5 py-2 align-middle">
                        <div
                          role="group"
                          aria-label="Hasil trade"
                          className="grid grid-cols-2 gap-0.5 rounded-lg border border-border/70 bg-secondary/40 p-0.5"
                        >
                          <button
                            type="button"
                            disabled={archived}
                            aria-pressed={row.outcome === 'tp'}
                            onClick={() =>
                              updateRow(
                                row.localKey,
                                (r) => ({ ...r, outcome: r.outcome === 'tp' ? '' : 'tp' }),
                                true,
                              )
                            }
                            className={cn(
                              'rounded-md py-1 text-[11px] font-semibold',
                              PRESS_FEEDBACK,
                              row.outcome === 'tp'
                                ? 'bg-emerald-500/20 text-emerald-700 ring-1 ring-emerald-500/40 dark:text-emerald-300'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            TP
                          </button>
                          <button
                            type="button"
                            disabled={archived}
                            aria-pressed={row.outcome === 'sl'}
                            onClick={() =>
                              updateRow(
                                row.localKey,
                                (r) => ({ ...r, outcome: r.outcome === 'sl' ? '' : 'sl' }),
                                true,
                              )
                            }
                            className={cn(
                              'rounded-md py-1 text-[11px] font-semibold',
                              PRESS_FEEDBACK,
                              row.outcome === 'sl'
                                ? 'bg-rose-500/20 text-rose-700 ring-1 ring-rose-500/40 dark:text-rose-300'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            SL
                          </button>
                        </div>
                      </td>

                      {/* 3. Amount Risk (USD) */}
                      <td className="px-1.5 py-2 align-middle">
                        <div className="relative">
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground/70"
                          >
                            {activeCurrency === 'USD' ? '$' : ''}
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={archived}
                            value={row.risk_amount}
                            placeholder="50"
                            aria-label="Amount risk USD"
                            onChange={(e) =>
                              updateRow(row.localKey, (r) => ({
                                ...r,
                                risk_amount: e.target.value,
                              }))
                            }
                            onBlur={() => enqueueSave(row)}
                            onKeyDown={handleKeyDown}
                            className={cn(
                              'w-full rounded-md border border-border/50 bg-background/60 py-1 pr-1.5 text-right text-xs font-medium tabular-nums text-foreground placeholder:text-muted-foreground/45 focus:border-border focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60',
                              activeCurrency === 'USD' ? 'pl-4' : 'pl-1.5',
                            )}
                          />
                        </div>
                      </td>

                      {/* 4. Harga Entry / SL / TP */}
                      <td className="px-1.5 py-2 align-middle">
                        <div className="grid grid-cols-3 gap-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={archived}
                            value={row.entry_price}
                            placeholder="Entry"
                            aria-label="Harga entry"
                            onChange={(e) =>
                              updateRow(row.localKey, (r) => ({
                                ...r,
                                entry_price: e.target.value,
                              }))
                            }
                            onBlur={() => enqueueSave(row)}
                            onKeyDown={handleKeyDown}
                            className="min-w-0 w-full rounded-md border border-border/50 bg-background/60 px-1.5 py-1 text-right text-xs tabular-nums text-foreground placeholder:text-muted-foreground/45 focus:border-border focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
                          />
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={archived}
                            value={row.stop_loss}
                            placeholder="SL"
                            aria-label="Harga SL"
                            onChange={(e) =>
                              updateRow(row.localKey, (r) => ({
                                ...r,
                                stop_loss: e.target.value,
                              }))
                            }
                            onBlur={() => enqueueSave(row)}
                            onKeyDown={handleKeyDown}
                            className={cn(
                              'min-w-0 w-full rounded-md border bg-background/60 px-1.5 py-1 text-right text-xs tabular-nums text-foreground placeholder:text-muted-foreground/45 focus:bg-background focus:outline-none focus:ring-1 disabled:opacity-60',
                              priceInvalid
                                ? 'border-rose-500/70 focus:border-rose-500 focus:ring-rose-500/40'
                                : 'border-border/50 focus:border-rose-500/50 focus:ring-rose-500/30',
                            )}
                          />
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={archived}
                            value={row.take_profit}
                            placeholder="TP"
                            aria-label="Harga TP"
                            onChange={(e) =>
                              updateRow(row.localKey, (r) => ({
                                ...r,
                                take_profit: e.target.value,
                              }))
                            }
                            onBlur={() => enqueueSave(row)}
                            onKeyDown={handleKeyDown}
                            className={cn(
                              'min-w-0 w-full rounded-md border bg-background/60 px-1.5 py-1 text-right text-xs tabular-nums text-foreground placeholder:text-muted-foreground/45 focus:bg-background focus:outline-none focus:ring-1 disabled:opacity-60',
                              priceInvalid
                                ? 'border-rose-500/70 focus:border-rose-500 focus:ring-rose-500/40'
                                : 'border-border/50 focus:border-emerald-500/50 focus:ring-emerald-500/30',
                            )}
                          />
                        </div>
                      </td>

                      {/* 5. Kalkulasi (Auto P/L & RR) */}
                      <td className="px-2 py-2 text-right align-middle tabular-nums">
                        {calc.pnl !== null && calc.rr !== null ? (
                          <div className="leading-tight">
                            <p className={cn('text-xs font-semibold', pnlTone(calc.pnl))}>
                              {formatSignedAmount(calc.pnl, activeCurrency)}
                            </p>
                            <p
                              className={cn(
                                'mt-0.5 text-[10px] font-medium',
                                calc.rr > 0
                                  ? 'text-emerald-600/90 dark:text-emerald-400/90'
                                  : 'text-rose-600/90 dark:text-rose-400/90',
                              )}
                            >
                              {formatRR(calc.rr)}
                            </p>
                          </div>
                        ) : calc.directionError ? (
                          <span
                            title={calc.directionError}
                            className="inline-block truncate text-[10px] font-medium text-rose-600 dark:text-rose-400"
                          >
                            Arah salah
                          </span>
                        ) : calc.missingHint ? (
                          <span className="inline-block truncate text-[10px] text-amber-600 dark:text-amber-400">
                            {calc.missingHint}
                          </span>
                        ) : calc.plannedRR !== null ? (
                          <span className="text-[11px] text-muted-foreground">
                            Plan 1:{calc.plannedRR.toFixed(2)}
                          </span>
                        ) : legacyPnl !== null ? (
                          <span className={cn('text-xs font-semibold', pnlTone(legacyPnl))}>
                            {formatSignedAmount(legacyPnl, activeCurrency)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground/45">—</span>
                        )}
                      </td>

                      {/* 6. Reason (Multi-item modal trigger) */}
                      <td className="px-2 py-2 align-middle">
                        <button
                          type="button"
                          onClick={() => setReasonModalKey(row.localKey)}
                          aria-label={`Reason untuk ${row.asset || 'baris baru'}`}
                          className={cn(
                            'flex w-full flex-col items-start rounded-md border border-transparent px-2 py-1 text-left transition-colors hover:border-border/70 hover:bg-secondary/45 focus-visible:border-border focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                            PRESS_FEEDBACK,
                          )}
                        >
                          {row.reasons.length > 0 || firstDesc ? (
                            <>
                              <span className="w-full truncate text-xs text-foreground">
                                {firstDesc || `${row.reasons.length} reason`}
                              </span>
                              <span className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground tabular-nums">
                                {row.reasons.length > 0 && (
                                  <span>{row.reasons.length} reason</span>
                                )}
                                {photoCount > 0 && (
                                  <span className="inline-flex items-center gap-0.5">
                                    <Camera className="h-2.5 w-2.5" aria-hidden="true" />
                                    {photoCount}
                                  </span>
                                )}
                                {linkCount > 0 && (
                                  <span className="inline-flex items-center gap-0.5">
                                    <Link2 className="h-2.5 w-2.5" aria-hidden="true" />
                                    {linkCount}
                                  </span>
                                )}
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/70">
                              <Plus className="h-3 w-3" aria-hidden="true" />
                              Tambah reason
                            </span>
                          )}
                        </button>
                      </td>

                      {/* 7. Status & Delete */}
                      <td className="px-1.5 py-2 text-right align-middle">
                        <div className="flex items-center justify-end gap-1">
                          {state === 'saving' && (
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin text-muted-foreground"
                              aria-label="Menyimpan"
                            />
                          )}
                          {state === 'saved' && (
                            <Check
                              className="h-3.5 w-3.5 text-emerald-500"
                              aria-label="Tersimpan"
                            />
                          )}
                          {state === 'error' && (
                            <AlertCircle
                              className="h-3.5 w-3.5 text-rose-500"
                              aria-label="Gagal menyimpan"
                            />
                          )}
                          {!archived && (
                            <button
                              type="button"
                              disabled={deletingKey === row.localKey}
                              aria-label={`Hapus baris ${row.asset || 'baru'}`}
                              onClick={() => void handleDelete(row)}
                              className="rounded p-1 text-muted-foreground/70 transition-opacity hover:bg-rose-500/10 hover:text-rose-600 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-focus-within:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:group-hover:opacity-100"
                            >
                              {deletingKey === row.localKey ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>

          {!archived && (
            <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-2">
              <button
                type="button"
                onClick={addNewRow}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                  PRESS_FEEDBACK,
                )}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Tambah baris
              </button>
              <span className="text-[11px] text-muted-foreground/65">
                TP otomatis hitung RR &amp; profit · SL otomatis −1R (−Risk)
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Mobile / Tablet Stacked Cards + Quick Entry Modal (zero horizontal scroll) */}
      <div className="space-y-2.5 lg:hidden">
        {!archived && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={cn('w-full justify-center', PRESS_FEEDBACK)}
            onClick={() => setMobileModalOpen(true)}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Tambah baris cepat
          </Button>
        )}

        {rows.filter((r) => r.serverId).length === 0 ? (
          <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
            Belum ada catatan trade.
          </div>
        ) : (
          rows
            .filter((r) => r.serverId)
            .map((row) => {
              const calc = computeOutcomeMetrics({
                side: row.side,
                outcome: row.outcome,
                risk_amount: row.risk_amount,
                entry_price: row.entry_price,
                stop_loss: row.stop_loss,
                take_profit: row.take_profit,
              })
              const displayPnl = calc.pnl ?? row.base?.net_pnl ?? null
              return (
                <div
                  key={row.localKey}
                  className="rounded-xl border border-border/80 bg-card p-3.5 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => row.base && onOpenDetail(row.base)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold">{row.asset || 'Draft'}</span>
                        <span
                          className={cn(
                            'rounded border px-1.5 py-0.5 text-[10px] font-semibold',
                            row.side === 'long'
                              ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
                          )}
                        >
                          {row.side === 'long' ? 'Buy' : 'Sell'}
                        </span>
                        {row.outcome && (
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                              row.outcome === 'tp'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                            )}
                          >
                            {row.outcome}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                        {row.day}
                        {row.risk_amount ? ` · Risk ${formatAmount(row.risk_amount, activeCurrency)}` : ''}
                        {row.entry_price ? ` · E ${row.entry_price}` : ''}
                        {row.stop_loss ? ` / SL ${row.stop_loss}` : ''}
                        {row.take_profit ? ` / TP ${row.take_profit}` : ''}
                      </p>
                    </button>
                    <div className="text-right tabular-nums">
                      <p
                        className={cn(
                          'text-sm font-semibold',
                          displayPnl !== null ? pnlTone(displayPnl) : 'text-muted-foreground',
                        )}
                      >
                        {displayPnl !== null ? formatSignedAmount(displayPnl, activeCurrency) : '—'}
                      </p>
                      {calc.rr !== null && (
                        <p className="text-[11px] text-muted-foreground">{formatRR(calc.rr)}</p>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between border-t border-border/50 pt-2">
                    <button
                      type="button"
                      onClick={() => setReasonModalKey(row.localKey)}
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      {row.reasons.length > 0
                        ? `${row.reasons.length} reason${row.reasons[0]?.description ? ` · ${row.reasons[0].description.slice(0, 36)}` : ''}`
                        : '+ Tambah reason'}
                    </button>
                    {!archived && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(row)}
                        aria-label={`Hapus baris ${row.asset || 'trade'}`}
                        className="rounded p-1 text-muted-foreground hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })
        )}
      </div>

      {/* Reason Multi-Item Modal */}
      {activeReasonRow && (
        <ReasonEditorModal
          key={activeReasonRow.localKey}
          open
          row={activeReasonRow}
          readOnly={archived}
          onClose={() => setReasonModalKey(null)}
          onEnsureRowId={() => ensureRowPersisted(activeReasonRow)}
          onSaveReasons={(nextReasons) => {
            updateRow(activeReasonRow.localKey, (r) => ({ ...r, reasons: nextReasons }), true)
            setReasonModalKey(null)
          }}
        />
      )}

      {/* Mobile Quick-Entry Modal */}
      <MobileQuickEntryModal
        open={mobileModalOpen}
        onClose={() => setMobileModalOpen(false)}
        defaultDay={today}
        fixedDay={fixedDay}
        currency={activeCurrency}
        pairListId={pairListId}
        accountId={accountId}
        checklist={checklist}
        onSave={async (draft, pendingFiles) => {
          const built = buildRowPayload(draft, accountId, checklist, { allowEmptyDraft: true })
          if (built.error || !built.input) {
            throw new Error(built.error ?? 'Lengkapi data trade.')
          }
          let saved = await onSaveRow(built.input)
          if (Object.keys(pendingFiles).length > 0) {
            const updatedReasons = [...(saved.reasons ?? [])]
            let uploadedAny = false
            for (const [reasonId, file] of Object.entries(pendingFiles)) {
              const shot = await journalApi.uploadScreenshot(saved.id, file)
              const idx = updatedReasons.findIndex((r) => r.id === reasonId)
              if (idx >= 0) {
                updatedReasons[idx] = { ...updatedReasons[idx]!, screenshot_id: shot.id }
              } else {
                updatedReasons.push({ id: reasonId, description: '', screenshot_id: shot.id })
              }
              uploadedAny = true
            }
            if (uploadedAny) {
              saved = await onSaveRow({ ...built.input, reasons: updatedReasons }, saved.id)
            }
          }
          setRows((prev) => [tradeToDraft(saved), ...prev.filter((r) => r.serverId !== saved.id)])
          setMobileModalOpen(false)
        }}
      />
    </div>
  )
}

function ReasonEditorModal({
  open,
  row,
  readOnly,
  onClose,
  onEnsureRowId,
  onSaveReasons,
}: {
  open: boolean
  row: RowDraft
  readOnly: boolean
  onClose: () => void
  onEnsureRowId: () => Promise<string>
  onSaveReasons: (reasons: JournalReason[]) => void
}) {
  const [items, setItems] = useState<JournalReason[]>(() =>
    row.reasons.length > 0
      ? row.reasons
      : readOnly
        ? []
        : [{ id: makeReasonId(), description: '' }],
  )
  const [resolvedEntryId, setResolvedEntryId] = useState<string | undefined>(row.serverId)
  const [uploadingId, setUploadingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const updateItem = (id: string, patch: Partial<JournalReason>) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
    setError('')
  }

  const addItem = () => {
    if (items.length >= 20) return
    setItems((prev) => [...prev, { id: makeReasonId(), description: '' }])
  }

  const removeItem = async (item: JournalReason) => {
    if (item.screenshot_id && resolvedEntryId) {
      try {
        await journalApi.deleteScreenshot(resolvedEntryId, item.screenshot_id)
      } catch {
        // Ignore deletion failure for already removed screenshot.
      }
    }
    setItems((prev) => prev.filter((r) => r.id !== item.id))
  }

  const handlePhotoUpload = async (itemId: string, file: File) => {
    setUploadingId(itemId)
    setError('')
    try {
      const entryId = resolvedEntryId ?? (await onEnsureRowId())
      setResolvedEntryId(entryId)
      const shot = await journalApi.uploadScreenshot(entryId, file)
      setItems((prev) =>
        prev.map((item) => (item.id === itemId ? { ...item, screenshot_id: shot.id } : item)),
      )
    } catch (err) {
      setError(friendlyJournalError(err, 'Gagal mengunggah foto reason.'))
    } finally {
      setUploadingId(null)
    }
  }

  const handlePhotoDelete = async (item: JournalReason) => {
    if (!item.screenshot_id || !resolvedEntryId) return
    setUploadingId(item.id)
    setError('')
    try {
      await journalApi.deleteScreenshot(resolvedEntryId, item.screenshot_id)
      updateItem(item.id, { screenshot_id: undefined })
    } catch (err) {
      setError(friendlyJournalError(err, 'Gagal menghapus foto.'))
    } finally {
      setUploadingId(null)
    }
  }

  const handleSave = () => {
    const cleaned: JournalReason[] = []
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!
      const description = item.description.trim()
      const url = (item.url ?? '').trim()
      const screenshot_id = (item.screenshot_id ?? '').trim()
      if (!description && !url && !screenshot_id) continue
      if (url && !safeReasonUrl(url)) {
        setError(`Reason #${i + 1}: URL wajib diawali https:// yang valid.`)
        return
      }
      cleaned.push({
        id: item.id || makeReasonId(),
        description,
        ...(url ? { url } : {}),
        ...(screenshot_id ? { screenshot_id } : {}),
      })
    }
    onSaveReasons(cleaned)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Reason${row.asset ? ` · ${row.asset}` : ''}`}
      description="Tambahkan satu atau beberapa alasan entry lengkap dengan foto chart atau URL referensi."
      size="lg"
    >
      <div className="space-y-3">
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400"
          >
            {error}
          </p>
        )}

        {items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
            Belum ada reason tercatat.
          </p>
        ) : (
          <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1">
            {items.map((item, idx) => {
              const hasValidUrl = Boolean(item.url && safeReasonUrl(item.url.trim()))
              const isUploading = uploadingId === item.id
              return (
                <div
                  key={item.id}
                  className="space-y-2.5 rounded-xl border border-border/80 bg-secondary/20 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      Reason #{idx + 1}
                    </span>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => void removeItem(item)}
                        aria-label={`Hapus reason ${idx + 1}`}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Hapus
                      </button>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor={`reason-desc-${item.id}`}
                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                    >
                      Deskripsi
                    </label>
                    <textarea
                      id={`reason-desc-${item.id}`}
                      rows={2}
                      disabled={readOnly}
                      value={item.description}
                      placeholder="Contoh: Sweep liquidity H1 + BOS M15 + Order Block fresh"
                      onChange={(e) => updateItem(item.id, { description: e.target.value })}
                      className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/55 focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`reason-url-${item.id}`}
                        className="mb-1 block text-[11px] font-medium text-muted-foreground"
                      >
                        URL Referensi (opsional)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          id={`reason-url-${item.id}`}
                          type="url"
                          disabled={readOnly}
                          value={item.url ?? ''}
                          placeholder="https://www.tradingview.com/x/..."
                          onChange={(e) => updateItem(item.id, { url: e.target.value })}
                          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
                        />
                        {hasValidUrl && (
                          <a
                            href={item.url!.trim()}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Buka URL"
                            className="rounded-lg border border-border bg-background p-1.5 text-muted-foreground hover:text-foreground"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Foto Chart (opsional)
                      </span>
                      {item.screenshot_id && resolvedEntryId ? (
                        <div className="flex items-center gap-2 rounded-lg border border-border bg-background p-1.5">
                          <a
                            href={journalApi.screenshotUrl(resolvedEntryId, item.screenshot_id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-10 w-14 shrink-0 overflow-hidden rounded border border-border/70 bg-secondary"
                          >
                            <img
                              src={journalApi.screenshotUrl(resolvedEntryId, item.screenshot_id)}
                              alt={`Foto reason ${idx + 1}`}
                              className="h-full w-full object-cover"
                            />
                          </a>
                          <a
                            href={journalApi.screenshotUrl(resolvedEntryId, item.screenshot_id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-w-0 flex-1 truncate text-[11px] font-medium text-foreground hover:underline"
                          >
                            Lihat foto
                          </a>
                          {!readOnly && (
                            <button
                              type="button"
                              disabled={isUploading}
                              onClick={() => void handlePhotoDelete(item)}
                              aria-label={`Hapus foto reason ${idx + 1}`}
                              className="rounded p-1 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      ) : (
                        <label
                          className={cn(
                            'flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-background/70 px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground',
                            (readOnly || isUploading) && 'pointer-events-none opacity-60',
                          )}
                        >
                          {isUploading ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              Mengunggah…
                            </>
                          ) : (
                            <>
                              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                              Upload foto
                            </>
                          )}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={readOnly || isUploading}
                            aria-label={`Upload foto reason ${idx + 1}`}
                            className="sr-only"
                            onChange={(e) => {
                              const file = e.target.files?.[0]
                              e.target.value = ''
                              if (file) void handlePhotoUpload(item.id, file)
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {!readOnly && items.length < 20 && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={addItem}
            className={cn('w-full justify-center', PRESS_FEEDBACK)}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Tambah reason
          </Button>
        )}

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {readOnly ? 'Tutup' : 'Batal'}
          </Button>
          {!readOnly && (
            <Button
              type="button"
              size="sm"
              disabled={uploadingId !== null}
              onClick={handleSave}
              className={PRESS_FEEDBACK}
            >
              Simpan reason
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}

function MobileQuickEntryModal({
  open,
  onClose,
  defaultDay,
  fixedDay,
  currency,
  pairListId,
  onSave,
}: {
  open: boolean
  onClose: () => void
  defaultDay: string
  fixedDay?: string
  currency: string
  pairListId: string
  accountId: string
  checklist: string[]
  onSave: (draft: RowDraft, pendingFiles: Record<string, File>) => Promise<void>
}) {
  const [draft, setDraft] = useState<RowDraft>(() => ({
    ...createEmptyDraft('mobile-new', defaultDay),
    reasons: [{ id: makeReasonId(), description: '' }],
  }))
  const [pendingFiles, setPendingFiles] = useState<Record<string, File>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const calc = computeOutcomeMetrics({
    side: draft.side,
    outcome: draft.outcome,
    risk_amount: draft.risk_amount,
    entry_price: draft.entry_price,
    stop_loss: draft.stop_loss,
    take_profit: draft.take_profit,
  })

  const reset = () => {
    setDraft({
      ...createEmptyDraft('mobile-new', defaultDay),
      reasons: [{ id: makeReasonId(), description: '' }],
    })
    setPendingFiles({})
    setError('')
  }

  const handleClose = () => {
    if (saving) return
    reset()
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSaving(true)
    try {
      await onSave(draft, pendingFiles)
      reset()
    } catch (err) {
      setError(friendlyJournalError(err, 'Gagal menyimpan trade.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={handleClose} title="Catat trade cepat" size="md">
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400"
          >
            {error}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="m-pair" className="mb-1 block text-xs font-medium text-muted-foreground">
              Pair
            </label>
            <Input
              id="m-pair"
              list={pairListId}
              placeholder="XAUUSD"
              value={draft.asset}
              onChange={(e) => setDraft((d) => ({ ...d, asset: e.target.value.toUpperCase() }))}
            />
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Posisi</span>
            <div className="grid grid-cols-2 gap-1">
              {(['long', 'short'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, side }))}
                  className={cn(
                    'h-9 rounded-lg border text-xs font-semibold',
                    PRESS_FEEDBACK,
                    draft.side === side
                      ? side === 'long'
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'border-border bg-card text-muted-foreground',
                  )}
                >
                  {side === 'long' ? 'Buy' : 'Sell'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Hasil</span>
            <div className="grid grid-cols-2 gap-1">
              {(['tp', 'sl'] as const).map((outcome) => (
                <button
                  key={outcome}
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({ ...d, outcome: d.outcome === outcome ? '' : outcome }))
                  }
                  className={cn(
                    'h-9 rounded-lg border text-xs font-semibold uppercase',
                    PRESS_FEEDBACK,
                    draft.outcome === outcome
                      ? outcome === 'tp'
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'border-border bg-card text-muted-foreground',
                  )}
                >
                  {outcome}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="m-risk" className="mb-1 block text-xs font-medium text-muted-foreground">
              Amount Risk ({currency})
            </label>
            <Input
              id="m-risk"
              inputMode="decimal"
              placeholder="50"
              value={draft.risk_amount}
              onChange={(e) => setDraft((d) => ({ ...d, risk_amount: e.target.value }))}
              className="tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor="m-entry" className="mb-1 block text-xs font-medium text-muted-foreground">
              Entry
            </label>
            <Input
              id="m-entry"
              inputMode="decimal"
              placeholder="2650"
              value={draft.entry_price}
              onChange={(e) => setDraft((d) => ({ ...d, entry_price: e.target.value }))}
              className="tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="m-sl" className="mb-1 block text-xs font-medium text-muted-foreground">
              SL
            </label>
            <Input
              id="m-sl"
              inputMode="decimal"
              placeholder="2640"
              value={draft.stop_loss}
              onChange={(e) => setDraft((d) => ({ ...d, stop_loss: e.target.value }))}
              className="tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="m-tp" className="mb-1 block text-xs font-medium text-muted-foreground">
              TP
            </label>
            <Input
              id="m-tp"
              inputMode="decimal"
              placeholder="2680"
              value={draft.take_profit}
              onChange={(e) => setDraft((d) => ({ ...d, take_profit: e.target.value }))}
              className="tabular-nums"
            />
          </div>
        </div>

        {/* Live Kalkulasi Banner */}
        <div className="flex items-center justify-between rounded-lg border border-border/80 bg-secondary/30 px-3 py-2 text-xs tabular-nums">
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
            <span className="text-muted-foreground">Pilih TP atau SL</span>
          )}
        </div>

        {!fixedDay && (
          <div>
            <label htmlFor="m-day" className="mb-1 block text-xs font-medium text-muted-foreground">
              Tanggal (WIB)
            </label>
            <Input
              id="m-day"
              type="date"
              value={draft.day}
              onChange={(e) => setDraft((d) => ({ ...d, day: e.target.value || defaultDay }))}
            />
          </div>
        )}

        {/* Multi-Reason inline */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Reason</span>
            {draft.reasons.length < 20 && (
              <button
                type="button"
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    reasons: [...d.reasons, { id: makeReasonId(), description: '' }],
                  }))
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:text-primary"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Tambah reason
              </button>
            )}
          </div>
          <div className="max-h-48 space-y-2 overflow-y-auto pr-0.5">
            {draft.reasons.map((item, idx) => (
              <div
                key={item.id}
                className="space-y-1.5 rounded-lg border border-border/70 bg-secondary/20 p-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Reason #{idx + 1}
                  </span>
                  {draft.reasons.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((d) => ({
                          ...d,
                          reasons: d.reasons.filter((r) => r.id !== item.id),
                        }))
                        setPendingFiles((prev) => {
                          const next = { ...prev }
                          delete next[item.id]
                          return next
                        })
                      }}
                      className="text-[11px] text-muted-foreground hover:text-rose-600"
                    >
                      Hapus
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  placeholder="Deskripsi alasan entry..."
                  value={item.description}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      reasons: d.reasons.map((r) =>
                        r.id === item.id ? { ...r, description: e.target.value } : r,
                      ),
                    }))
                  }
                  className="w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    placeholder="https://... (opsional)"
                    value={item.url ?? ''}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        reasons: d.reasons.map((r) =>
                          r.id === item.id ? { ...r, url: e.target.value } : r,
                        ),
                      }))
                    }
                    className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground">
                    <ImagePlus className="h-3 w-3" aria-hidden="true" />
                    {pendingFiles[item.id] ? 'Ganti foto' : 'Foto'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        e.target.value = ''
                        if (file) setPendingFiles((prev) => ({ ...prev, [item.id]: file }))
                      }}
                    />
                  </label>
                </div>
                {pendingFiles[item.id] && (
                  <p className="truncate text-[10px] text-emerald-600 dark:text-emerald-400">
                    Foto siap diunggah: {pendingFiles[item.id]!.name}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" size="sm" onClick={handleClose} disabled={saving}>
            Batal
          </Button>
          <Button type="submit" size="sm" isLoading={saving} className={PRESS_FEEDBACK}>
            Simpan
          </Button>
        </div>
      </form>
    </Modal>
  )
}
