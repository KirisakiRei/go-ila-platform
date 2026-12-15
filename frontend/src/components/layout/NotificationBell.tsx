import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Bell, CheckCheck, TrendingDown, TrendingUp, X } from 'lucide-react'
import { notificationApi } from '@/lib/auth-api'
import { usePositions } from '@/lib/queries'
import { formatMoney, formatNumber, formatPrice, formatR } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import { cn } from '@/lib/utils'
import type { Position } from '@/types/api'

const NOTIF_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const MAX_NOTIF_ITEMS = 15
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]
const DISMISSED_QUERY_KEY = ['me', 'notifications', 'dismissed'] as const

type TradeNotifItem = {
  eventKey: string
  positionId: string
  symbol: string
  cycle: string | null
  direction: Position['direction']
  kind: 'OPEN' | 'CLOSED_TP' | 'CLOSED_SL'
  title: string
  detail: string
  occurredAt: string
  occurredMs: number
}

function formatRelativeTime(iso: string): string {
  const ms = new Date(iso).getTime()
  if (!Number.isFinite(ms)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (diffSec < 60) return 'Baru saja'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} mnt lalu`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr} jam lalu`
  const diffDay = Math.floor(diffHr / 24)
  return `${diffDay} hari lalu`
}

function buildTradeNotifications(positions: Position[] | undefined, dismissed: Set<string>): TradeNotifItem[] {
  if (!positions || positions.length === 0) return []
  const cutoffMs = Date.now() - NOTIF_WINDOW_MS
  const items: TradeNotifItem[] = []

  for (const pos of positions) {
    if (pos.status !== 'OPEN' && pos.status !== 'CLOSED_TP' && pos.status !== 'CLOSED_SL') {
      continue
    }
    const occurredAt =
      pos.status === 'OPEN' ? pos.opened_at : (pos.closed_at ?? pos.opened_at)
    const occurredMs = new Date(occurredAt).getTime()
    if (!Number.isFinite(occurredMs) || occurredMs < cutoffMs) continue

    const eventKey = `${pos.id}:${pos.status}`
    if (dismissed.has(eventKey)) continue

    const digits = priceDigits(pos.symbol, pos.open_price)
    const cycle = resolveCycleShortName(pos.strategy_version, pos.htf, pos.ltf)

    let title = 'Posisi tereksekusi'
    let detail = `${pos.direction} ${formatNumber(pos.lot_size, 2)} lot @ ${formatPrice(pos.open_price, digits)}`
    if (pos.status === 'CLOSED_TP') {
      title = 'Take Profit tercapai'
      detail = pos.pnl_known
        ? `${pos.direction} · ${formatMoney(pos.profit_loss, pos.currency)} (${formatR(pos.outcome_r)})`
        : `${pos.direction} · Target tercapai`
    } else if (pos.status === 'CLOSED_SL') {
      title = 'Stop Loss tersentuh'
      detail = pos.pnl_known
        ? `${pos.direction} · ${formatMoney(pos.profit_loss, pos.currency)} (${formatR(pos.outcome_r)})`
        : `${pos.direction} · Ditutup di Stop Loss`
    }

    items.push({
      eventKey,
      positionId: pos.id,
      symbol: pos.symbol,
      cycle,
      direction: pos.direction,
      kind: pos.status,
      title,
      detail,
      occurredAt,
      occurredMs,
    })
  }

  items.sort((a, b) => b.occurredMs - a.occurredMs)
  return items.slice(0, MAX_NOTIF_ITEMS)
}

export function NotificationBell({ className }: { className?: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const reduceMotion = useReducedMotion()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const { data: positions } = usePositions(30)
  const { data: dismissedData, isError: dismissedError } = useQuery({
    queryKey: DISMISSED_QUERY_KEY,
    queryFn: notificationApi.listDismissed,
    staleTime: 30_000,
  })

  const dismissMutation = useMutation({
    mutationFn: (keys: string[]) => notificationApi.dismiss(keys),
    onMutate: async (keys) => {
      await queryClient.cancelQueries({ queryKey: DISMISSED_QUERY_KEY })
      const prev = queryClient.getQueryData<{ dismissed_keys: string[] }>(DISMISSED_QUERY_KEY)
      const merged = Array.from(new Set([...(prev?.dismissed_keys ?? []), ...keys]))
      queryClient.setQueryData(DISMISSED_QUERY_KEY, { dismissed_keys: merged })
      return { prev }
    },
    onError: (_err, _keys, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(DISMISSED_QUERY_KEY, ctx.prev)
      }
    },
    onSuccess: (res) => {
      queryClient.setQueryData<{ dismissed_keys: string[] }>(DISMISSED_QUERY_KEY, (curr) => ({
        dismissed_keys: Array.from(
          new Set([...(curr?.dismissed_keys ?? []), ...(res?.dismissed_keys ?? [])]),
        ),
      }))
    },
  })

  const dismissedSet = useMemo(
    () => new Set(dismissedData?.dismissed_keys ?? []),
    [dismissedData?.dismissed_keys],
  )

  // Tunggu daftar dismissal selesai dimuat agar dot hijau tidak berkedip muncul lalu hilang saat reload.
  const dismissedReady = dismissedData !== undefined || dismissedError
  const items = useMemo(
    () => (dismissedReady ? buildTradeNotifications(positions, dismissedSet) : []),
    [dismissedReady, positions, dismissedSet],
  )

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const handleOpenItem = (item: TradeNotifItem) => {
    dismissMutation.mutate([item.eventKey])
    setOpen(false)
    navigate(`/posisi?position=${encodeURIComponent(item.positionId)}`)
  }

  const handleDismissOne = (event: React.MouseEvent, eventKey: string) => {
    event.stopPropagation()
    dismissMutation.mutate([eventKey])
  }

  const handleClearAll = () => {
    if (items.length === 0) return
    dismissMutation.mutate(items.map((item) => item.eventKey))
  }

  const hasUnread = items.length > 0

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={hasUnread ? `Notifikasi (${items.length} belum dibaca)` : 'Notifikasi'}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Notifikasi eksekusi"
        className={cn(
          'relative flex h-8 w-8 items-center justify-center rounded-md border border-border/80 bg-card/60 text-muted-foreground transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          open && 'bg-secondary text-foreground',
          className,
        )}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {hasUnread && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-card"
          />
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Daftar notifikasi posisi"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -2 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-card shadow-xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-foreground">Notifikasi</span>
                {hasUnread && (
                  <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                    {items.length}
                  </span>
                )}
              </div>
              {hasUnread && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.97]"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Bersihkan
                </button>
              )}
            </div>

            {items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-8 text-center">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary/70 text-muted-foreground">
                  <Bell className="h-4 w-4" aria-hidden="true" />
                </span>
                <p className="text-xs font-medium text-foreground">Tidak ada notifikasi baru</p>
                <p className="text-[11px] text-muted-foreground">
                  Eksekusi order, TP, dan SL terbaru akan muncul di sini.
                </p>
              </div>
            ) : (
              <ul className="max-h-80 divide-y divide-border/70 overflow-y-auto">
                <AnimatePresence initial={false}>
                  {items.map((item) => {
                    const tone =
                      item.kind === 'CLOSED_TP'
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                        : item.kind === 'CLOSED_SL'
                          ? 'bg-rose-500/12 text-rose-700 dark:text-rose-400'
                          : 'bg-sky-500/12 text-sky-700 dark:text-sky-400'
                    const Icon = item.direction === 'BUY' ? TrendingUp : TrendingDown

                    return (
                      <motion.li
                        key={item.eventKey}
                        layout={!reduceMotion}
                        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
                        transition={{ duration: 0.15, ease: EASE_OUT }}
                        className="group relative flex items-start gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-secondary/45"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenItem(item)}
                          className="flex min-w-0 flex-1 items-start gap-2.5 text-left focus-visible:outline-none"
                        >
                          <span
                            className={cn(
                              'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
                              tone,
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1 pr-5">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-foreground">
                                {item.symbol}
                              </span>
                              {item.cycle && (
                                <span className="shrink-0 text-[10.5px] text-muted-foreground">
                                  ({item.cycle})
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] font-medium text-foreground/90">
                              {item.title}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
                              <span className="tabular-nums">{item.detail}</span>
                              <span>·</span>
                              <span>{formatRelativeTime(item.occurredAt)}</span>
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleDismissOne(e, item.eventKey)}
                          aria-label={`Tutup notifikasi ${item.symbol}`}
                          title="Tutup"
                          className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.94]"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </motion.li>
                    )
                  })}
                </AnimatePresence>
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
