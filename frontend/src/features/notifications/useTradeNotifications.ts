import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { notificationApi } from '@/lib/auth-api'
import { usePositions } from '@/lib/queries'
import { formatMoney, formatNumber, formatPrice, formatR } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import type { Position } from '@/types/api'

const NOTIF_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const MAX_NOTIF_ITEMS = 15
export const DISMISSED_NOTIF_QUERY_KEY = ['me', 'notifications', 'dismissed'] as const

export type TradeNotifItem = {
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

export function formatRelativeTime(iso: string): string {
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

export function buildTradeNotifications(
  positions: Position[] | undefined,
  dismissed: Set<string>,
  limit = MAX_NOTIF_ITEMS,
): TradeNotifItem[] {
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
  return items.slice(0, limit)
}

export function useTradeNotifications(limit = MAX_NOTIF_ITEMS) {
  const queryClient = useQueryClient()
  const { data: positions, isLoading: loadingPositions } = usePositions(Math.max(30, limit))
  const {
    data: dismissedData,
    isLoading: loadingDismissed,
    isError: dismissedError,
  } = useQuery({
    queryKey: DISMISSED_NOTIF_QUERY_KEY,
    queryFn: notificationApi.listDismissed,
    staleTime: 30_000,
  })

  const dismissMutation = useMutation({
    mutationFn: (keys: string[]) => notificationApi.dismiss(keys),
    onMutate: async (keys) => {
      await queryClient.cancelQueries({ queryKey: DISMISSED_NOTIF_QUERY_KEY })
      const prev = queryClient.getQueryData<{ dismissed_keys: string[] }>(DISMISSED_NOTIF_QUERY_KEY)
      const merged = Array.from(new Set([...(prev?.dismissed_keys ?? []), ...keys]))
      queryClient.setQueryData(DISMISSED_NOTIF_QUERY_KEY, { dismissed_keys: merged })
      return { prev }
    },
    onError: (_err, _keys, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(DISMISSED_NOTIF_QUERY_KEY, ctx.prev)
      }
    },
    onSuccess: (res) => {
      queryClient.setQueryData<{ dismissed_keys: string[] }>(DISMISSED_NOTIF_QUERY_KEY, (curr) => ({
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

  const dismissedReady = dismissedData !== undefined || dismissedError
  const items = useMemo(
    () => (dismissedReady ? buildTradeNotifications(positions, dismissedSet, limit) : []),
    [dismissedReady, positions, dismissedSet, limit],
  )

  const dismissKeys = (keys: string[]) => {
    if (keys.length === 0) return
    dismissMutation.mutate(keys)
  }

  return {
    items,
    hasUnread: items.length > 0,
    isLoading: loadingPositions || loadingDismissed,
    dismissKeys,
    clearAll: () => dismissKeys(items.map((item) => item.eventKey)),
  }
}
