import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  ExternalLink,
  Loader2,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { Button, Input, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import {
  emptyTrade,
  formatSignedAmount,
  friendlyJournalError,
  normalizeDecimalInput,
  pnlTone,
  tradeDay,
  validateDecimal,
  wibDay,
  wibDayTimestamp,
} from './model'
import type { JournalAccount, JournalTrade, TradeInput } from './types'

const POPULAR_PAIRS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'USTEC', 'US30', 'BTCUSD'] as const

const PSYCHOLOGY_PRESETS = [
  'Tenang',
  'Disiplin',
  'Percaya diri',
  'FOMO',
  'Revenge',
  'Overtrade',
  'Ragu',
] as const

type RowSaveState = 'idle' | 'saving' | 'saved' | 'error'

interface RowDraft {
  localKey: string
  serverId?: string
  base: JournalTrade | null
  day: string
  asset: string
  side: 'long' | 'short'
  size: string
  net_pnl: string
  setup: string
  setup_rating: number | null
  emotions: string[]
  notes: string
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

function tradeToDraft(trade: JournalTrade): RowDraft {
  return {
    localKey: trade.id,
    serverId: trade.id,
    base: trade,
    day: tradeDay(trade),
    asset: trade.asset,
    side: trade.side === 'short' ? 'short' : 'long',
    size: trade.size ?? '',
    net_pnl: trade.net_pnl ?? '',
    setup: trade.setup,
    setup_rating: trade.setup_rating ?? null,
    emotions: trade.emotions ?? [],
    notes: trade.notes,
  }
}

function createEmptyDraft(localKey: string, day: string): RowDraft {
  return {
    localKey,
    base: null,
    day,
    asset: '',
    side: 'long',
    size: '',
    net_pnl: '',
    setup: '',
    setup_rating: null,
    emotions: [],
    notes: '',
  }
}

function isRowEmpty(draft: RowDraft): boolean {
  return (
    !draft.asset.trim() &&
    !draft.size.trim() &&
    !draft.net_pnl.trim() &&
    !draft.setup.trim() &&
    draft.setup_rating === null &&
    draft.emotions.length === 0 &&
    !draft.notes.trim()
  )
}

function buildRowPayload(
  draft: RowDraft,
  accountId: string,
  checklistTemplate: string[],
): { input?: TradeInput; error?: string; skip?: boolean } {
  if (!draft.serverId && isRowEmpty(draft)) {
    return { skip: true }
  }

  const asset = draft.asset.trim().toUpperCase()
  const rawSize = draft.size.trim()
  const rawPnl = draft.net_pnl.trim()
  const normSize = normalizeDecimalInput(rawSize || null, false)
  const normPnl = normalizeDecimalInput(rawPnl || null, true)

  if (normSize !== null) {
    if (!validateDecimal(normSize, 8, false) || Number(normSize) <= 0) {
      return { error: 'Lot harus angka lebih dari 0 (contoh: 0.10).' }
    }
  }
  if (normPnl !== null) {
    if (!validateDecimal(normPnl, 4, true)) {
      return { error: 'Profit / Loss harus angka valid (contoh: 120 atau -45).' }
    }
  }

  const base = draft.base
  const baseDay = base ? tradeDay(base) : ''
  const dayChanged = !base || baseDay !== draft.day
  const fallbackTs = wibDayTimestamp(draft.day)

  let status: TradeInput['status']
  let openedAt: string | null = base?.opened_at ?? null
  let closedAt: string | null = base?.closed_at ?? null
  let netPnl: string | null = normPnl

  if (normPnl !== null) {
    if (!asset || normSize === null) {
      return { error: 'Isi Pair dan Lot Size agar Profit / Loss dapat disimpan.' }
    }
    status = 'closed'
    openedAt = dayChanged || !openedAt ? fallbackTs : openedAt
    closedAt = dayChanged || !closedAt ? openedAt : closedAt
    if (Date.parse(closedAt) < Date.parse(openedAt)) {
      closedAt = openedAt
    }
  } else if (base?.status === 'open' && asset && normSize !== null) {
    status = 'open'
    openedAt = dayChanged || !openedAt ? fallbackTs : openedAt
    closedAt = null
    netPnl = null
  } else {
    status = 'draft'
    openedAt = dayChanged ? fallbackTs : openedAt ?? fallbackTs
    closedAt = null
    netPnl = null
  }

  const template: TradeInput = base
    ? {
        account_id: base.account_id,
        status: base.status,
        asset: base.asset,
        side: base.side,
        opened_at: base.opened_at,
        closed_at: base.closed_at,
        entry_price: base.entry_price,
        exit_price: base.exit_price,
        stop_loss: base.stop_loss,
        take_profit: base.take_profit,
        size: base.size,
        size_unit: base.size_unit,
        net_pnl: base.net_pnl,
        risk_amount: base.risk_amount,
        capital_snapshot: base.capital_snapshot,
        setup: base.setup,
        setup_rating: base.setup_rating ?? null,
        tags: base.tags,
        emotions: base.emotions,
        mistakes: base.mistakes,
        session: base.session,
        checklist: base.checklist,
        notes: base.notes,
        tradingview_urls: base.tradingview_urls,
      }
    : {
        ...emptyTrade(accountId),
        checklist: checklistTemplate.map((label) => ({ label, checked: false })),
      }

  return {
    input: {
      ...template,
      account_id: base?.account_id ?? accountId,
      status,
      asset,
      side: draft.side,
      opened_at: openedAt,
      closed_at: closedAt,
      size: normSize,
      size_unit: template.size_unit || 'lot',
      net_pnl: netPnl,
      setup: draft.setup.trim(),
      setup_rating: draft.setup_rating,
      emotions: draft.emotions,
      notes: draft.notes.trim(),
    },
  }
}

function formatCompactDay(day: string): string {
  const parsed = new Date(`${day}T12:00:00+07:00`)
  if (!Number.isFinite(parsed.getTime())) return day
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(parsed)
}

function PsychologyPopover({
  value,
  disabled,
  onChange,
}: {
  value: string[]
  disabled?: boolean
  onChange: (next: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (
        triggerRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return
      }
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onScroll = () => setOpen(false)
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  function toggleOpen() {
    if (open) {
      setOpen(false)
      return
    }
    const rect = triggerRef.current?.getBoundingClientRect()
    if (rect) {
      const panelWidth = 240
      const maxLeft = Math.max(8, window.innerWidth - panelWidth - 8)
      setPos({
        top: Math.min(rect.bottom + 4, window.innerHeight - 220),
        left: Math.min(rect.left, maxLeft),
      })
    }
    setOpen(true)
    setTimeout(() => inputRef.current?.focus(), 0)
  }

  function toggle(tag: string) {
    const exists = value.includes(tag)
    onChange(exists ? value.filter((item) => item !== tag) : [...value, tag])
  }

  function addCustom() {
    const clean = custom.trim()
    if (!clean) return
    if (!value.includes(clean)) {
      onChange([...value, clean])
    }
    setCustom('')
  }

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-label="Pilih psikologi"
        onClick={toggleOpen}
        className={cn(
          'flex min-h-[30px] w-full flex-wrap items-center gap-1 rounded-md px-1.5 py-1 text-left text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          !disabled && 'hover-surface cursor-pointer',
          open && 'bg-secondary/60 ring-1 ring-border',
        )}
      >
        {value.length > 0 ? (
          value.slice(0, 2).map((tag) => (
            <span
              key={tag}
              className="inline-flex max-w-[96px] truncate rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-foreground"
            >
              {tag}
            </span>
          ))
        ) : (
          <span className="text-[11px] text-muted-foreground/65">Pilih…</span>
        )}
        {value.length > 2 && (
          <span className="text-[10px] font-medium tabular-nums text-muted-foreground">
            +{value.length - 2}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Pilihan psikologi"
          style={
            pos
              ? { position: 'fixed', top: pos.top, left: pos.left }
              : undefined
          }
          className={cn(
            'ui-tooltip-enter z-50 w-60 origin-top-left rounded-xl border border-border bg-card p-2.5 shadow-lg',
            !pos && 'absolute left-0 top-full mt-1',
          )}
        >
          {value.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1 border-b border-border/70 pb-2">
              {value.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground"
                >
                  {tag}
                  <button
                    type="button"
                    aria-label={`Hapus psikologi ${tag}`}
                    onClick={() => toggle(tag)}
                    className="rounded text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-1">
            {PSYCHOLOGY_PRESETS.map((preset) => {
              const active = value.includes(preset)
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => toggle(preset)}
                  className={cn(
                    'rounded-md border px-2 py-1 text-[11px] font-medium transition-transform duration-150 active:scale-[0.97]',
                    active
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-background text-foreground hover-surface',
                  )}
                >
                  {preset}
                </button>
              )
            })}
          </div>

          <div className="mt-2 flex items-center gap-1.5 border-t border-border/70 pt-2">
            <input
              ref={inputRef}
              type="text"
              value={custom}
              maxLength={40}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addCustom()
                }
              }}
              placeholder="Tambah lainnya…"
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            <button
              type="button"
              onClick={addCustom}
              className="inline-flex h-7 items-center rounded-md border border-border bg-secondary px-2 text-[11px] font-medium text-foreground transition-transform duration-150 active:scale-[0.97]"
            >
              Tambah
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function StarRatingCell({
  value,
  disabled,
  onChange,
}: {
  value: number | null
  disabled?: boolean
  onChange: (next: number | null) => void
}) {
  const [hover, setHover] = useState<number | null>(null)
  const shown = hover ?? value ?? 0

  return (
    <div
      className="inline-flex items-center gap-0.5"
      role="group"
      aria-label="Setup rating 1 sampai 5"
      onMouseLeave={() => setHover(null)}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = n <= shown
        return (
          <button
            key={n}
            type="button"
            disabled={disabled}
            aria-label={`Rating ${n} dari 5`}
            aria-pressed={value === n}
            onMouseEnter={() => {
              if (!disabled) setHover(n)
            }}
            onClick={() => onChange(value === n ? null : n)}
            className={cn(
              'rounded p-0.5 transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              !disabled && 'cursor-pointer active:scale-[0.95]',
            )}
          >
            <Star
              className={cn(
                'h-3.5 w-3.5',
                filled
                  ? 'fill-amber-400 text-amber-400'
                  : 'text-muted-foreground/35',
              )}
              aria-hidden="true"
            />
          </button>
        )
      })}
    </div>
  )
}

function MobileQuickEntryModal({
  open,
  accountId,
  day,
  currency,
  recentAssets,
  checklist,
  onClose,
  onSave,
}: {
  open: boolean
  accountId: string
  day: string
  currency: string
  recentAssets: string[]
  checklist: string[]
  onClose: () => void
  onSave: (input: TradeInput) => Promise<void>
}) {
  const [draft, setDraft] = useState<RowDraft>(() => createEmptyDraft('mobile', day))
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    const built = buildRowPayload(draft, accountId, checklist)
    if (built.skip) {
      setErr('Isi minimal nama pair terlebih dahulu.')
      return
    }
    if (built.error || !built.input) {
      setErr(built.error ?? 'Periksa kembali isian trade.')
      return
    }
    setSaving(true)
    try {
      await onSave(built.input)
      onClose()
    } catch (error) {
      setErr(friendlyJournalError(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose()
      }}
      title="Catat trade cepat"
      description={`Tanggal ${formatCompactDay(draft.day)} · WIB`}
      size="md"
    >
      <form onSubmit={submit} className="space-y-3.5">
        <div className="grid grid-cols-2 gap-2.5">
          <label className="space-y-1 text-xs text-muted-foreground">
            Nama Pair *
            <Input
              autoFocus
              value={draft.asset}
              onChange={(e) => setDraft((d) => ({ ...d, asset: e.target.value }))}
              placeholder="XAUUSD"
              className="uppercase"
            />
          </label>
          <div className="space-y-1 text-xs text-muted-foreground">
            <span>Posisi *</span>
            <div className="grid h-9 grid-cols-2 gap-1 rounded-lg border border-border bg-secondary/40 p-0.5">
              {(['long', 'short'] as const).map((side) => {
                const active = draft.side === side
                return (
                  <button
                    key={side}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, side }))}
                    className={cn(
                      'rounded-md text-xs font-semibold transition-transform duration-150 active:scale-[0.97]',
                      active
                        ? side === 'long'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-rose-600 text-white'
                        : 'text-muted-foreground',
                    )}
                  >
                    {side === 'long' ? 'Buy' : 'Sell'}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {recentAssets.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {recentAssets.slice(0, 5).map((pair) => (
              <button
                key={pair}
                type="button"
                onClick={() => setDraft((d) => ({ ...d, asset: pair }))}
                className="rounded-md border border-border bg-secondary/40 px-2 py-0.5 text-[11px] font-medium text-foreground active:scale-[0.97]"
              >
                {pair}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <label className="space-y-1 text-xs text-muted-foreground">
            Lot Size *
            <Input
              inputMode="decimal"
              value={draft.size}
              onChange={(e) => setDraft((d) => ({ ...d, size: e.target.value }))}
              placeholder="0.10"
              className="tabular-nums"
            />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            Profit / Loss ({currency || 'USD'})
            <Input
              inputMode="decimal"
              value={draft.net_pnl}
              onChange={(e) => setDraft((d) => ({ ...d, net_pnl: e.target.value }))}
              placeholder="+120 atau -45"
              className="tabular-nums"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs text-muted-foreground">
          Confluence (alasan entry)
          <Input
            value={draft.setup}
            onChange={(e) => setDraft((d) => ({ ...d, setup: e.target.value }))}
            placeholder="Mis. Sweep H1 + OB M15"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2">
          <span className="text-xs text-muted-foreground">Setup Rating (opsional)</span>
          <StarRatingCell
            value={draft.setup_rating}
            onChange={(next) => setDraft((d) => ({ ...d, setup_rating: next }))}
          />
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-muted-foreground">Psikologi (opsional)</span>
          <div className="flex flex-wrap gap-1.5">
            {PSYCHOLOGY_PRESETS.map((preset) => {
              const selected = draft.emotions.includes(preset)
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      emotions: selected
                        ? d.emotions.filter((item) => item !== preset)
                        : [...d.emotions, preset],
                    }))
                  }
                  className={cn(
                    'rounded-md border px-2 py-1 text-xs font-medium transition-transform duration-150 active:scale-[0.97]',
                    selected
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-background text-foreground',
                  )}
                >
                  {preset}
                </button>
              )
            })}
          </div>
        </div>

        <label className="block space-y-1 text-xs text-muted-foreground">
          Evaluasi (opsional)
          <textarea
            rows={2}
            value={draft.notes}
            onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
            placeholder="Catatan singkat setelah trade…"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>

        {err && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{err}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" disabled={saving} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" size="sm" isLoading={saving}>
            Simpan trade
          </Button>
        </div>
      </form>
    </Modal>
  )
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
  const datalistId = useId()
  const today = wibDay(new Date().toISOString())
  const defaultDay = fixedDay ?? today
  const resolvedCurrency =
    currency ?? accounts.find((a) => a.id === accountId)?.currency ?? 'USD'

  const [newRows, setNewRows] = useState<RowDraft[]>(() =>
    autoAddWhenEmpty && !archived && trades.length === 0
      ? [createEmptyDraft('new-initial', defaultDay)]
      : [],
  )
  const [edits, setEdits] = useState<Record<string, RowDraft>>({})
  const [rowStatus, setRowStatus] = useState<Record<string, { state: RowSaveState; msg?: string }>>(
    {},
  )
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [mobileAddOpen, setMobileAddOpen] = useState(false)

  const queueRef = useRef<Record<string, RowQueueEntry>>({})
  const pairInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const nextRowSeq = useRef(1)
  const [lastAddSignal, setLastAddSignal] = useState(addSignal)
  const [pendingFocusKey, setPendingFocusKey] = useState<string | null>(
    autoAddWhenEmpty && !archived && trades.length === 0 ? 'new-initial' : null,
  )

  const pairSuggestions = useMemo(() => {
    const merged = [...recentAssets, ...POPULAR_PAIRS]
    return [...new Set(merged.map((p) => p.trim().toUpperCase()).filter(Boolean))]
  }, [recentAssets])

  if (addSignal !== lastAddSignal) {
    setLastAddSignal(addSignal)
    if (!archived) {
      if (typeof window !== 'undefined' && window.innerWidth < 640) {
        setMobileAddOpen(true)
      } else {
        const localKey = `new-sig-${addSignal}`
        setNewRows((prev) => [...prev, createEmptyDraft(localKey, defaultDay)])
        setPendingFocusKey(localKey)
      }
    }
  }

  useEffect(() => {
    if (!pendingFocusKey) return
    pairInputRefs.current[pendingFocusKey]?.focus()
  }, [pendingFocusKey, newRows.length])

  const appendNewRow = useCallback(
    (focus = true) => {
      if (archived) return
      const localKey = `new-${Date.now()}-${nextRowSeq.current++}`
      setNewRows((prev) => [...prev, createEmptyDraft(localKey, defaultDay)])
      if (focus) {
        setPendingFocusKey(localKey)
      }
    },
    [archived, defaultDay],
  )

  const pages = Math.max(1, Math.ceil(trades.length / 20))
  const currentPage = Math.min(page, pages)
  const pagedTrades = fixedDay
    ? trades
    : trades.slice((currentPage - 1) * 20, currentPage * 20)

  const visibleRows: RowDraft[] = useMemo(() => {
    const savedIds = new Set(trades.map((t) => t.id))
    const serverRows = pagedTrades.map((t) => edits[t.id] ?? tradeToDraft(t))
    const unsyncedNew = newRows.filter((r) => !r.serverId || !savedIds.has(r.serverId))
    return [...serverRows, ...unsyncedNew]
  }, [pagedTrades, edits, newRows, trades])

  const setDraft = useCallback(
    (localKey: string, isNew: boolean, updater: (prev: RowDraft) => RowDraft) => {
      if (isNew) {
        setNewRows((prev) => prev.map((r) => (r.localKey === localKey ? updater(r) : r)))
      } else {
        setEdits((prev) => {
          const baseTrade = trades.find((t) => t.id === localKey)
          if (!baseTrade) return prev
          const current = prev[localKey] ?? tradeToDraft(baseTrade)
          return { ...prev, [localKey]: updater(current) }
        })
      }
    },
    [trades],
  )

  const flushSave = useCallback(
    async (draft: RowDraft, isNew: boolean) => {
      if (archived) return
      const key = draft.localKey
      const built = buildRowPayload(draft, accountId, checklist)
      if (built.skip) {
        setRowStatus((prev) => ({ ...prev, [key]: { state: 'idle' } }))
        return
      }
      if (built.error || !built.input) {
        setRowStatus((prev) => ({
          ...prev,
          [key]: { state: 'error', msg: built.error },
        }))
        return
      }

      const entry = (queueRef.current[key] ??= {
        inFlight: false,
        pending: null,
        resolvedId: draft.serverId,
      })

      if (entry.inFlight) {
        entry.pending = draft
        return
      }

      entry.inFlight = true
      setRowStatus((prev) => ({ ...prev, [key]: { state: 'saving' } }))

      let currentDraft: RowDraft | null = draft
      let currentInput: TradeInput | undefined = built.input

      try {
        while (currentDraft && currentInput) {
          const targetId = currentDraft.serverId ?? entry.resolvedId
          const saved = await onSaveRow(currentInput, targetId)
          entry.resolvedId = saved.id

          if (isNew) {
            setNewRows((prev) =>
              prev.map((r) =>
                r.localKey === key ? { ...r, serverId: saved.id, base: saved } : r,
              ),
            )
          } else {
            setEdits((prev) => {
              const next = { ...prev }
              // Jika tidak ada edit lain yang menunggu, biarkan sumber kebenaran kembali ke server.
              if (!entry.pending) {
                delete next[key]
              } else {
                next[key] = { ...entry.pending, base: saved, serverId: saved.id }
              }
              return next
            })
          }

          if (entry.pending) {
            const nextDraft: RowDraft = {
              ...entry.pending,
              serverId: saved.id,
              base: saved,
            }
            entry.pending = null
            const nextBuilt = buildRowPayload(nextDraft, accountId, checklist)
            if (nextBuilt.error || !nextBuilt.input) {
              setRowStatus((prev) => ({
                ...prev,
                [key]: nextBuilt.skip
                  ? { state: 'idle' }
                  : { state: 'error', msg: nextBuilt.error },
              }))
              currentDraft = null
              currentInput = undefined
            } else {
              currentDraft = nextDraft
              currentInput = nextBuilt.input
            }
          } else {
            setRowStatus((prev) => ({ ...prev, [key]: { state: 'saved' } }))
            setTimeout(() => {
              setRowStatus((prev) =>
                prev[key]?.state === 'saved' ? { ...prev, [key]: { state: 'idle' } } : prev,
              )
            }, 1800)
            currentDraft = null
            currentInput = undefined
          }
        }
      } catch (err) {
        setRowStatus((prev) => ({
          ...prev,
          [key]: { state: 'error', msg: friendlyJournalError(err) },
        }))
      } finally {
        entry.inFlight = false
      }
    },
    [accountId, archived, checklist, onSaveRow],
  )

  const commitField = useCallback(
    (row: RowDraft, isNew: boolean, patch: Partial<RowDraft>, saveImmediately = false) => {
      const next = { ...row, ...patch }
      setDraft(row.localKey, isNew, () => next)
      if (saveImmediately) {
        void flushSave(next, isNew)
      }
    },
    [flushSave, setDraft],
  )

  const handleRowKeyDown = (
    e: React.KeyboardEvent,
    row: RowDraft,
    isNew: boolean,
    isLastColumn = false,
  ) => {
    if (e.key === 'Escape' && isNew && !row.serverId && isRowEmpty(row)) {
      e.preventDefault()
      setNewRows((prev) => prev.filter((r) => r.localKey !== row.localKey))
      return
    }
    if (e.key === 'Enter' && (isLastColumn || e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void flushSave(row, isNew)
      if (!archived) appendNewRow(true)
    }
  }

  return (
    <div className="space-y-3">
      <datalist id={datalistId}>
        {pairSuggestions.map((pair) => (
          <option key={pair} value={pair} />
        ))}
      </datalist>

      {/* Tampilan Mobile: Kartu ringkas + Quick Entry 1 layar (8 field) */}
      <div className="space-y-2 sm:hidden">
        {!archived && (
          <Button
            size="sm"
            variant="outline"
            className="w-full justify-center gap-1.5 border-dashed"
            onClick={() => setMobileAddOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Tambah trade{fixedDay ? ` (${formatCompactDay(fixedDay)})` : ''}
          </Button>
        )}

        {pagedTrades.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
            Belum ada trade{fixedDay ? ` pada ${formatCompactDay(fixedDay)}` : ''}.
          </p>
        ) : (
          <div className="space-y-2">
            {pagedTrades.map((t) => {
              const hasPnl = t.status === 'closed' && t.net_pnl !== null
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onOpenDetail(t)}
                  className="hover-surface flex w-full items-center justify-between gap-3 rounded-xl border border-border/80 bg-card p-3.5 text-left transition-transform duration-150 active:scale-[0.99]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">
                        {t.asset || 'Draft'}
                      </span>
                      <span
                        className={cn(
                          'rounded border px-1.5 py-0.5 text-[10px] font-semibold',
                          t.side === 'short'
                            ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                        )}
                      >
                        {t.side === 'short' ? 'Sell' : 'Buy'}
                      </span>
                      {t.size && (
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          {t.size} lot
                        </span>
                      )}
                      {t.setup_rating ? (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums text-amber-500">
                          <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                          {t.setup_rating}
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {[t.setup, t.emotions.join(', '), t.notes].filter(Boolean).join(' · ') ||
                        formatCompactDay(tradeDay(t))}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 text-sm font-semibold tabular-nums',
                      hasPnl ? pnlTone(t.net_pnl) : 'text-muted-foreground',
                    )}
                  >
                    {hasPnl ? formatSignedAmount(t.net_pnl!, resolvedCurrency) : 'Draft'}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Tampilan Desktop: Notion-style Inline Database Table */}
      <div className="hidden overflow-x-auto rounded-xl border border-border/80 bg-card sm:block">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="sr-only">
            Tabel jurnal manual gaya Notion; ketik langsung di sel untuk menyimpan otomatis
          </caption>
          <thead>
            <tr className="border-b border-border bg-secondary/35 text-[11px] font-medium text-muted-foreground">
              {!fixedDay && (
                <th scope="col" className="w-[82px] whitespace-nowrap px-3 py-2.5">
                  Tanggal
                </th>
              )}
              <th scope="col" className="min-w-[155px] whitespace-nowrap px-3 py-2.5">
                Pair
              </th>
              <th scope="col" className="w-[104px] whitespace-nowrap px-2 py-2.5">
                Posisi
              </th>
              <th scope="col" className="w-[86px] whitespace-nowrap px-2 py-2.5 text-right">
                Lot Size
              </th>
              <th scope="col" className="w-[116px] whitespace-nowrap px-2 py-2.5 text-right">
                Profit / Loss
              </th>
              <th scope="col" className="min-w-[165px] whitespace-nowrap px-2 py-2.5">
                Confluence
              </th>
              <th scope="col" className="w-[114px] whitespace-nowrap px-2 py-2.5">
                Rating
              </th>
              <th scope="col" className="min-w-[140px] whitespace-nowrap px-2 py-2.5">
                Psikologi
              </th>
              <th scope="col" className="min-w-[180px] whitespace-nowrap px-2 py-2.5">
                Evaluasi
              </th>
              <th scope="col" className="w-[56px] px-2 py-2.5 text-right">
                <span className="sr-only">Status</span>
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border/60">
            {visibleRows.map((row) => {
              const isNew = row.localKey.startsWith('new-')
              const statusInfo = rowStatus[row.localKey]
              const pnlNumber = Number(normalizeDecimalInput(row.net_pnl || null, true))
              const pnlColorClass =
                row.net_pnl.trim() && Number.isFinite(pnlNumber)
                  ? pnlTone(pnlNumber)
                  : 'text-foreground'

              return (
                <tr
                  key={row.localKey}
                  className={cn(
                    'group align-middle transition-colors duration-100',
                    statusInfo?.state === 'error'
                      ? 'bg-rose-500/[0.04]'
                      : 'focus-within:bg-secondary/25',
                  )}
                >
                  {/* Tanggal (tampil di tab Tabel semua riwayat) */}
                  {!fixedDay && (
                    <td className="whitespace-nowrap px-3 py-1.5 text-[11px] tabular-nums text-muted-foreground">
                      {formatCompactDay(row.day)}
                    </td>
                  )}

                  {/* 1. Nama Pair + tombol Buka (Side Peek ala Notion) */}
                  <td className="px-2 py-1">
                    <div className="flex items-center gap-1">
                      <input
                        ref={(el) => {
                          pairInputRefs.current[row.localKey] = el
                        }}
                        type="text"
                        list={datalistId}
                        disabled={archived}
                        aria-label={`Nama pair ${row.asset || 'baris baru'}`}
                        value={row.asset}
                        placeholder="XAUUSD"
                        onChange={(e) =>
                          commitField(row, isNew, { asset: e.target.value })
                        }
                        onBlur={() => void flushSave(row, isNew)}
                        onKeyDown={(e) => handleRowKeyDown(e, row, isNew)}
                        className="h-7 min-w-0 flex-1 rounded-md bg-transparent px-1.5 text-xs font-semibold uppercase tracking-wide text-foreground placeholder:font-normal placeholder:normal-case placeholder:text-muted-foreground/55 focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                      {row.base && (
                        <button
                          type="button"
                          aria-label={`Buka ${row.base.asset || 'trade'}`}
                          onClick={() => onOpenDetail(row.base!)}
                          className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-border/80 bg-background px-1.5 text-[10px] font-medium text-muted-foreground transition-[opacity,transform,color] duration-150 hover:text-foreground active:scale-[0.97] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:group-focus-within:opacity-100"
                        >
                          <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          Buka
                        </button>
                      )}
                    </div>
                  </td>

                  {/* 2. Posisi (Buy / Sell 1-klik) */}
                  <td className="px-2 py-1">
                    <div
                      className="inline-flex rounded-md border border-border/70 bg-secondary/35 p-0.5"
                      onKeyDown={(e) => {
                        if (archived) return
                        const k = e.key.toLowerCase()
                        if (k === 'b') {
                          e.preventDefault()
                          commitField(row, isNew, { side: 'long' }, true)
                        } else if (k === 's') {
                          e.preventDefault()
                          commitField(row, isNew, { side: 'short' }, true)
                        }
                      }}
                    >
                      {(['long', 'short'] as const).map((side) => {
                        const active = row.side === side
                        return (
                          <button
                            key={side}
                            type="button"
                            disabled={archived}
                            aria-pressed={active}
                            onClick={() => commitField(row, isNew, { side }, true)}
                            className={cn(
                              'rounded px-2 py-0.5 text-[11px] font-semibold transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              !archived && 'cursor-pointer active:scale-[0.97]',
                              active
                                ? side === 'long'
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-rose-600 text-white'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {side === 'long' ? 'Buy' : 'Sell'}
                          </button>
                        )
                      })}
                    </div>
                  </td>

                  {/* 3. Lot Size */}
                  <td className="px-2 py-1">
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={archived}
                      aria-label="Lot size"
                      value={row.size}
                      placeholder="0.10"
                      onChange={(e) => commitField(row, isNew, { size: e.target.value })}
                      onBlur={() => void flushSave(row, isNew)}
                      onKeyDown={(e) => handleRowKeyDown(e, row, isNew)}
                      className="h-7 w-full rounded-md bg-transparent px-1.5 text-right text-xs font-medium tabular-nums text-foreground placeholder:text-muted-foreground/55 focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </td>

                  {/* 4. Profit / Loss */}
                  <td className="px-2 py-1">
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={archived}
                      aria-label={`Profit atau Loss (${resolvedCurrency})`}
                      value={row.net_pnl}
                      placeholder="+0 / -0"
                      onChange={(e) => commitField(row, isNew, { net_pnl: e.target.value })}
                      onBlur={() => void flushSave(row, isNew)}
                      onKeyDown={(e) => handleRowKeyDown(e, row, isNew)}
                      className={cn(
                        'h-7 w-full rounded-md bg-transparent px-1.5 text-right text-xs font-semibold tabular-nums placeholder:font-normal placeholder:text-muted-foreground/55 focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring',
                        pnlColorClass,
                      )}
                    />
                  </td>

                  {/* 5. Confluence (Alasan entry -> setup) */}
                  <td className="px-2 py-1">
                    <input
                      type="text"
                      disabled={archived}
                      maxLength={100}
                      aria-label="Confluence alasan entry"
                      value={row.setup}
                      placeholder="Alasan entry…"
                      onChange={(e) => commitField(row, isNew, { setup: e.target.value })}
                      onBlur={() => void flushSave(row, isNew)}
                      onKeyDown={(e) => handleRowKeyDown(e, row, isNew)}
                      className="h-7 w-full rounded-md bg-transparent px-1.5 text-xs text-foreground placeholder:text-muted-foreground/55 focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </td>

                  {/* 6. Setup Rating (1-5 opsional) */}
                  <td className="px-2 py-1">
                    <StarRatingCell
                      value={row.setup_rating}
                      disabled={archived}
                      onChange={(next) =>
                        commitField(row, isNew, { setup_rating: next }, true)
                      }
                    />
                  </td>

                  {/* 7. Psikologi (opsional, popover origin-aware) */}
                  <td className="px-2 py-1">
                    <PsychologyPopover
                      value={row.emotions}
                      disabled={archived}
                      onChange={(next) => commitField(row, isNew, { emotions: next }, true)}
                    />
                  </td>

                  {/* 8. Evaluasi (opsional -> notes) */}
                  <td className="px-2 py-1">
                    <input
                      type="text"
                      disabled={archived}
                      aria-label="Evaluasi trade"
                      value={row.notes}
                      placeholder="Evaluasi singkat…"
                      onChange={(e) => commitField(row, isNew, { notes: e.target.value })}
                      onBlur={() => void flushSave(row, isNew)}
                      onKeyDown={(e) => handleRowKeyDown(e, row, isNew, true)}
                      className="h-7 w-full rounded-md bg-transparent px-1.5 text-xs text-foreground placeholder:text-muted-foreground/55 focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </td>

                  {/* Indikator simpan tenang + hapus */}
                  <td className="px-2 py-1 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      {statusInfo?.state === 'saving' && (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin text-muted-foreground"
                          aria-label="Menyimpan"
                        />
                      )}
                      {statusInfo?.state === 'saved' && (
                        <Check
                          className="h-3.5 w-3.5 text-emerald-500"
                          aria-label="Tersimpan"
                        />
                      )}
                      {statusInfo?.state === 'error' && (
                        <span
                          title={statusInfo.msg}
                          aria-label={statusInfo.msg ?? 'Gagal menyimpan'}
                          className="inline-flex text-rose-500"
                        >
                          <AlertCircle className="h-3.5 w-3.5" />
                        </span>
                      )}
                      {!archived && (isNew && !row.serverId ? (
                        <button
                          type="button"
                          aria-label="Batalkan baris baru"
                          onClick={() =>
                            setNewRows((prev) =>
                              prev.filter((r) => r.localKey !== row.localKey),
                            )
                          }
                          className="rounded p-1 text-muted-foreground/60 hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      ) : row.serverId && onDeleteRow ? (
                        <button
                          type="button"
                          disabled={deletingId === row.serverId}
                          aria-label={`Hapus ${row.asset || 'trade'}`}
                          onClick={async () => {
                            const id = row.serverId
                            if (!id) return
                            setDeletingId(id)
                            try {
                              await onDeleteRow(id)
                              setNewRows((prev) =>
                                prev.filter((r) => r.localKey !== row.localKey),
                              )
                            } finally {
                              setDeletingId(null)
                            }
                          }}
                          className="rounded p-1 text-muted-foreground/60 transition-[opacity,color] duration-150 hover:text-rose-500 focus-visible:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null)}
                    </div>
                  </td>
                </tr>
              )
            })}

            {visibleRows.length === 0 && (
              <tr>
                <td
                  colSpan={fixedDay ? 9 : 10}
                  className="px-4 py-6 text-center text-xs text-muted-foreground"
                >
                  Belum ada catatan trade. Klik <strong>+ Tambah baris</strong> di bawah untuk mulai mengisi.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Baris + Tambah baris ala Notion di bawah tabel */}
        {!archived && (
          <div className="flex items-center justify-between border-t border-border/70 bg-secondary/15 px-3 py-1.5">
            <button
              type="button"
              onClick={() => appendNewRow(true)}
              className="hover-surface inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-[color,transform] duration-150 hover:text-foreground active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Tambah baris
            </button>
            <span className="text-[11px] text-muted-foreground">
              Auto-simpan saat pindah sel · <kbd className="rounded border border-border px-1 py-0.5 font-mono text-[10px]">Tab</kbd> pindah kolom · <kbd className="rounded border border-border px-1 py-0.5 font-mono text-[10px]">Enter</kbd> baris baru
            </span>
          </div>
        )}
      </div>

      {/* Pesan error baris aktif (jika ada) */}
      {Object.values(rowStatus).some((s) => s.state === 'error' && s.msg) && (
        <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
          {Object.values(rowStatus).find((s) => s.state === 'error' && s.msg)?.msg}
        </p>
      )}

      {/* Pagination (khusus tampilan riwayat penuh, bukan modal 1 tanggal) */}
      {!fixedDay && pages > 1 && (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {trades.length} trade · halaman {currentPage}/{pages}
          </span>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
            >
              Sebelumnya
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={currentPage === pages}
              onClick={() => setPage(currentPage + 1)}
            >
              Berikutnya
            </Button>
          </div>
        </div>
      )}

      <MobileQuickEntryModal
        key={mobileAddOpen ? `open-${defaultDay}` : 'closed'}
        open={mobileAddOpen}
        accountId={accountId}
        day={defaultDay}
        currency={resolvedCurrency}
        recentAssets={recentAssets}
        checklist={checklist}
        onClose={() => setMobileAddOpen(false)}
        onSave={async (input) => {
          await onSaveRow(input)
        }}
      />
    </div>
  )
}
