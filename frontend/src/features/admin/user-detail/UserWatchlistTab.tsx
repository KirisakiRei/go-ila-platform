import { useMemo, useState } from 'react'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import type {
  AdminAccountItem,
  AdminAccountPairTimeframe,
  AdminUserWatchlist,
} from '@/types/admin'
import {
  Badge,
  Card,
  CardContent,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import { formatPartialRule, formatSLRule } from './formatters'

type GroupedRow = {
  key: string
  symbol: string
  feedSource: string
  accountID: string
  accountLabel: string
  strategy: string
  strategyEnabled: boolean
  slots: AdminAccountPairTimeframe[]
}

export function UserWatchlistTab({
  accounts,
  watchlist,
  isLoading,
}: {
  accounts: AdminAccountItem[]
  watchlist?: AdminUserWatchlist
  isLoading: boolean
}) {
  const { can } = usePermissions()
  const [accountFilter, setAccountFilter] = useState('')
  const [strategyFilter, setStrategyFilter] = useState('')
  const [modeFilter, setModeFilter] = useState<'all' | 'auto' | 'watch'>('all')
  const [symbolQuery, setSymbolQuery] = useState('')

  const accountLabelMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const acc of accounts) {
      map.set(acc.id, acc.label || acc.external_account_id || acc.broker_type)
    }
    return map
  }, [accounts])

  const rows = useMemo<GroupedRow[]>(() => {
    if (!watchlist) return []

    const feedBySymbol = new Map<string, string>()
    for (const sub of watchlist.subscriptions) {
      if (sub.feed_source && !feedBySymbol.has(sub.symbol)) {
        feedBySymbol.set(sub.symbol, sub.feed_source)
      }
    }

    const strategyState = new Map<string, boolean>()
    for (const st of watchlist.strategies) {
      strategyState.set(`${st.broker_account_id}|${st.symbol}|${st.strategy}`, st.is_enabled)
    }

    const grouped = new Map<string, GroupedRow>()
    for (const tf of watchlist.timeframes) {
      const key = `${tf.broker_account_id}|${tf.symbol}|${tf.strategy}`
      let row = grouped.get(key)
      if (!row) {
        const isVirtual = tf.broker_account_id.startsWith('u:')
        row = {
          key,
          symbol: tf.symbol,
          feedSource: feedBySymbol.get(tf.symbol) ?? '',
          accountID: tf.broker_account_id,
          accountLabel: isVirtual
            ? 'Pantau tanpa broker'
            : accountLabelMap.get(tf.broker_account_id) ?? tf.broker_account_id,
          strategy: tf.strategy,
          strategyEnabled: strategyState.get(key) ?? true,
          slots: [],
        }
        grouped.set(key, row)
      }
      row.slots.push(tf)
    }

    // Pastikan pair di subscription tetap tampil walau belum punya baris timeframe.
    for (const sub of watchlist.subscriptions) {
      if (!sub.is_active) continue
      const hasEntry = Array.from(grouped.values()).some((r) => r.symbol === sub.symbol)
      if (!hasEntry) {
        const key = `${sub.broker_account_id || 'global'}|${sub.symbol}|ila-2.0`
        grouped.set(key, {
          key,
          symbol: sub.symbol,
          feedSource: sub.feed_source ?? '',
          accountID: sub.broker_account_id || '',
          accountLabel: sub.broker_account_id
            ? accountLabelMap.get(sub.broker_account_id) ?? sub.broker_account_id
            : 'Watchlist umum',
          strategy: 'ila-2.0',
          strategyEnabled: true,
          slots: [],
        })
      }
    }

    const q = symbolQuery.trim().toLowerCase()
    return Array.from(grouped.values())
      .filter((row) => {
        if (accountFilter && row.accountID !== accountFilter) return false
        if (strategyFilter && row.strategy !== strategyFilter) return false
        if (q && !row.symbol.toLowerCase().includes(q)) return false
        if (modeFilter === 'auto' && !row.slots.some((s) => s.is_watch && s.is_auto)) return false
        if (modeFilter === 'watch' && !row.slots.some((s) => s.is_watch)) return false
        return true
      })
      .sort((a, b) => a.symbol.localeCompare(b.symbol) || a.accountLabel.localeCompare(b.accountLabel))
  }, [watchlist, accountLabelMap, accountFilter, strategyFilter, modeFilter, symbolQuery])

  const summary = useMemo(() => {
    const tfs = watchlist?.timeframes ?? []
    const watchCount = tfs.filter((t) => t.is_watch).length
    const autoCount = tfs.filter((t) => t.is_watch && t.is_auto).length
    const activePairs = new Set(
      (watchlist?.subscriptions ?? []).filter((s) => s.is_active).map((s) => s.symbol),
    ).size
    return { activePairs, watchCount, autoCount }
  }, [watchlist])

  if (!can('account.view')) {
    return (
      <EmptyState
        title="Akses terbatas"
        description="Role Anda tidak punya izin melihat daftar pantau pengguna."
      />
    )
  }

  if (isLoading) {
    return <Skeleton className="h-48 w-full" />
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryTile label="Pair di watchlist" value={String(summary.activePairs)} />
        <SummaryTile label="Slot dipantau" value={String(summary.watchCount)} />
        <SummaryTile label="Slot auto-eksekusi" value={String(summary.autoCount)} />
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-2 p-3">
          <Input
            value={symbolQuery}
            onChange={(event) => setSymbolQuery(event.target.value)}
            placeholder="Cari simbol (mis. XAUUSD)"
            aria-label="Cari simbol watchlist"
            className="h-8 w-44 text-xs"
          />
          <Select
            aria-label="Filter akun broker"
            value={accountFilter}
            onChange={(event) => setAccountFilter(event.target.value)}
            className="h-8 w-44 text-xs"
          >
            <option value="">Semua akun</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.label || acc.external_account_id || acc.broker_type}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter strategi"
            value={strategyFilter}
            onChange={(event) => setStrategyFilter(event.target.value)}
            className="h-8 w-36 text-xs"
          >
            <option value="">Semua strategi</option>
            <option value="ila-2.0">ILA 2.0</option>
            <option value="ila-3.0">ILA 3.0</option>
          </Select>
          <Select
            aria-label="Filter mode pantau"
            value={modeFilter}
            onChange={(event) => setModeFilter(event.target.value as 'all' | 'auto' | 'watch')}
            className="h-8 w-40 text-xs"
          >
            <option value="all">Semua slot</option>
            <option value="auto">Hanya auto-eksekusi</option>
            <option value="watch">Hanya yang dipantau</option>
          </Select>
        </CardContent>
      </Card>

      {rows.length === 0 ? (
        <EmptyState
          title="Tidak ada konfigurasi cocok"
          description="Belum ada pair yang dipantau atau filter terlalu sempit."
        />
      ) : (
        <Card className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pair</TableHead>
                <TableHead>Akun</TableHead>
                <TableHead>Strategi</TableHead>
                <TableHead>Time cycle (Pantau / Auto)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className="align-top">
                    <div className="font-medium text-[13px]">{row.symbol}</div>
                    {row.feedSource && (
                      <div className="text-[11px] text-muted-foreground">{row.feedSource}</div>
                    )}
                  </TableCell>
                  <TableCell className="align-top text-xs">{row.accountLabel}</TableCell>
                  <TableCell className="align-top">
                    <Badge variant={row.strategyEnabled ? 'solid' : 'default'}>
                      {row.strategy.toUpperCase()} {row.strategyEnabled ? 'ON' : 'OFF'}
                    </Badge>
                  </TableCell>
                  <TableCell className="align-top">
                    {row.slots.length === 0 ? (
                      <span className="text-xs text-muted-foreground">Belum ada slot diatur</span>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {row.slots.map((slot) => {
                          const state = !slot.is_watch
                            ? 'OFF'
                            : slot.is_auto
                              ? 'AUTO'
                              : 'PANTAU'
                          const extras: string[] = []
                          if (slot.bias_filter && slot.bias_filter !== 'both') {
                            extras.push(`Bias: ${slot.bias_filter}`)
                          }
                          if (slot.htf_type_filter && slot.htf_type_filter !== 'both') {
                            extras.push(`HTF: ${slot.htf_type_filter.toUpperCase()}`)
                          }
                          if (slot.target_rr && slot.target_rr > 0) {
                            extras.push(`RR ${slot.target_rr}R`)
                          }
                          if (slot.sl_rules && slot.sl_rules.length > 0) {
                            extras.push(slot.sl_rules.map(formatSLRule).join(', '))
                          }
                          if (slot.partial_rules && slot.partial_rules.length > 0) {
                            extras.push(slot.partial_rules.map(formatPartialRule).join(', '))
                          }
                          return (
                            <div
                              key={`${slot.htf}-${slot.ltf}`}
                              title={extras.length > 0 ? extras.join(' | ') : undefined}
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] ${
                                state === 'AUTO'
                                  ? 'border-foreground/40 bg-foreground text-background font-medium'
                                  : state === 'PANTAU'
                                    ? 'border-border bg-secondary/40 text-foreground'
                                    : 'border-border/60 bg-muted/30 text-muted-foreground'
                              }`}
                            >
                              <span className="font-mono">
                                {slot.htf}/{slot.ltf}
                              </span>
                              <span>{state}</span>
                              {extras.length > 0 && (
                                <span className="opacity-80">({extras.length} filter)</span>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  )
}

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3.5 py-2.5">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">{value}</p>
    </div>
  )
}
