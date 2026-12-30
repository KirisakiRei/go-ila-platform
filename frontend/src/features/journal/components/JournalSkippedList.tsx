import { useNavigate } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import {
  Badge,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import { resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import { formatDateTime, formatPrice } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { cn } from '@/lib/utils'
import type { JournalSkipped } from '@/types/api'
import {
  JournalEntryCard,
  describeSkippedOutcome,
  describeSkippedReason,
} from './JournalEntryCard'

/**
 * JournalSkippedList menampilkan daftar sinyal entry yang tidak tereksekusi oleh akun.
 * - Desktop: tabel konsisten dengan tab Posisi Aktif & Riwayat; klik baris membuka halaman detail.
 * - Mobile: memakai JournalEntryCard yang sama persis dengan tab Posisi Aktif & Riwayat.
 */
export function JournalSkippedList({ items }: { items: JournalSkipped[] }) {
  const navigate = useNavigate()
  const entryItems = items.filter((item) => item.entry_price > 0)

  if (entryItems.length === 0) {
    return (
      <EmptyState
        title="Tidak ada sinyal terlewat"
        description="Tidak ada sinyal entry yang tidak tereksekusi untuk filter ini."
      />
    )
  }

  return (
    <section aria-label="Sinyal tidak tereksekusi" className="space-y-3">
      {/* Desktop: tabel seragam (klik baris -> halaman detail) */}
      <div className="hidden lg:block [container-type:inline-size]">
        <Table className="[&_th]:px-2 [&_td]:px-2 xl:[&_th]:px-2.5 xl:[&_td]:px-2.5">
          <TableHeader>
            <TableRow>
              <TableHead>Simbol</TableHead>
              <TableHead>Arah</TableHead>
              <TableHead>Metode</TableHead>
              <TableHead className="text-right">Entry</TableHead>
              <TableHead className="text-right">SL</TableHead>
              <TableHead className="text-right">TP</TableHead>
              <TableHead>Hasil Sinyal</TableHead>
              <TableHead>Alasan</TableHead>
              <TableHead className="text-right">Waktu Sinyal</TableHead>
              <TableHead className="w-8" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {entryItems.map((item) => {
              const digits = priceDigits(item.symbol, item.entry_price)
              const outcome = describeSkippedOutcome(item)
              const reason = describeSkippedReason(item)
              const cycle = resolveCycleShortName(item.strategy_version, item.htf, item.ltf)
              const href = `/posisi/terlewat/${encodeURIComponent(item.signal_id)}`

              return (
                <TableRow
                  key={`${item.signal_id}-${item.occurred_at}`}
                  data-skipped-id={item.signal_id}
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
                    <span className="inline-flex items-center gap-1.5">
                      {item.symbol || '—'}
                      {cycle && (
                        <Badge
                          variant="outline"
                          className="px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
                          title={item.htf && item.ltf ? `${item.htf} · ${item.ltf}` : undefined}
                        >
                          {cycle}
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs font-semibold">
                    <span
                      className={cn(
                        item.direction === 'BUY'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400',
                      )}
                    >
                      {item.direction || '—'}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Badge variant="outline" className="px-1.5 py-0 text-[10.5px]">
                      {item.strategy_version === 'ila-3.0'
                        ? 'ILA 3.0'
                        : item.strategy_version === 'ila-2.0'
                          ? 'ILA 2.0'
                          : item.strategy_version || '—'}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular whitespace-nowrap text-right font-mono">
                    {formatPrice(item.entry_price, digits)}
                  </TableCell>
                  <TableCell className="tabular whitespace-nowrap text-right font-mono text-muted-foreground">
                    {formatPrice(item.stop_loss, digits)}
                  </TableCell>
                  <TableCell className="tabular whitespace-nowrap text-right font-mono text-muted-foreground">
                    {formatPrice(item.take_profit, digits)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span
                      className={cn(
                        'inline-flex rounded border px-2 py-0.5 text-[10.5px] font-semibold',
                        outcome.toneClass,
                      )}
                    >
                      {outcome.label}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[220px] truncate text-xs text-muted-foreground" title={reason}>
                    {reason}
                  </TableCell>
                  <TableCell className="tabular whitespace-nowrap text-right text-muted-foreground">
                    {formatDateTime(item.occurred_at)}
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

      {/* Mobile: kartu tunggal seragam dengan Posisi Aktif & Riwayat */}
      <div className="space-y-2.5 lg:hidden">
        {entryItems.map((item) => (
          <JournalEntryCard key={`${item.signal_id}-${item.occurred_at}`} kind="skipped" item={item} />
        ))}
      </div>
    </section>
  )
}
