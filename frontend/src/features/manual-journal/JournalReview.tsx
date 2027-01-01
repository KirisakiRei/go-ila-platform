import { Lightbulb, Sparkles } from 'lucide-react'
import { Button, Skeleton } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useJournalReview } from './hooks'
import { wibTime } from './model'
import { InfoTooltip } from './ui'

export function JournalReview({ accountId }: { accountId: string }) {
  const review = useJournalReview(accountId)
  const pending = review.data?.status === 'pending' || review.data?.status === 'running'
  const isAI = review.data?.source === 'ai'

  if (review.isLoading) {
    return (
      <div role="status" aria-label="Memuat ringkasan performa">
        <Skeleton className="h-10 w-full rounded-lg" />
      </div>
    )
  }

  if (review.error) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-3.5 py-2 text-xs text-muted-foreground">
        <span>Ringkasan performa belum termuat: {review.error.message}</span>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => void review.refetch()}>
          Coba lagi
        </Button>
      </div>
    )
  }

  const text =
    review.data?.text ||
    (pending
      ? 'Menyiapkan ringkasan performa jurnal…'
      : 'Catat trade pertamamu untuk melihat ringkasan performa.')

  const metaTip = review.data
    ? `Diperbarui ${wibTime(review.data.updated_at)} WIB`
    : 'Diperbarui otomatis setiap hari (WIB).'

  return (
    <div
      role="status"
      aria-label="Ringkasan performa jurnal"
      className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-secondary/35 px-3.5 py-2.5 text-xs"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <InfoTooltip
          label="Ringkasan performa AI"
          content="Ringkasan otomatis dari angka performa jurnal ini. Catatan dan screenshot tetap privat."
          align="start"
          triggerClassName={cn(
            'h-6 w-6 shrink-0 rounded-md border border-border/70 bg-background text-muted-foreground hover:text-foreground',
            isAI && 'text-foreground',
          )}
        >
          {isAI ? (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </InfoTooltip>
        <p className="min-w-0 flex-1 text-[13px] leading-snug text-foreground">
          {text}
        </p>
      </div>

      <InfoTooltip label="Info pembaruan" content={metaTip} align="end" className="shrink-0" />
    </div>
  )
}
