import { cn } from '@/lib/utils'
import { CHART_TIMEZONES, useChartTimezone } from './lib/chartTimezone'

/**
 * ChartTimezoneSwitcher menampilkan pemilih zona waktu ringkas (NY / WIB / UTC)
 * yang tersinkron di seluruh chart platform. Default NY (America/New_York)
 * mengikuti acuan Time Cycle & CISD pada engine ILA.
 */
export function ChartTimezoneSwitcher({ className }: { className?: string }) {
  const [tz, setTz] = useChartTimezone()

  return (
    <div
      role="group"
      aria-label="Zona waktu chart"
      className={cn(
        'inline-flex items-center rounded-lg border border-border bg-secondary/40 p-0.5',
        className,
      )}
    >
      {CHART_TIMEZONES.map((opt) => {
        const active = tz === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            title={opt.title}
            aria-pressed={active}
            onClick={() => setTz(opt.id)}
            className={cn(
              'min-h-[26px] rounded-md px-2 py-0.5 font-mono text-[10.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {opt.shortLabel}
          </button>
        )
      })}
    </div>
  )
}
