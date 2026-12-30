import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Button } from './button'
import { cn } from '@/lib/utils'

export type DateRangePickerProps = {
  id: string
  from: string // "YYYY-MM-DD" atau ""
  to: string // "YYYY-MM-DD" atau ""
  onChange: (next: { from: string; to: string }) => void
  placeholder?: string
  ariaLabel?: string
  className?: string
  clearable?: boolean
}

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'] as const

const MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function parseDateParts(dateStr: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return null
  return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) }
}

function formatReadable(dateStr: string): string {
  const parts = parseDateParts(dateStr)
  if (!parts) return ''
  return `${parts.d} ${MONTH_SHORT[parts.m]} ${parts.y}`
}

function buildMonthGrid(year: number, month: number): Array<{ dateStr: string; day: number } | null> {
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7 // Senin = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cells: Array<{ dateStr: string; day: number } | null> = []
  for (let i = 0; i < firstWeekday; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      dateStr: `${year}-${pad2(month + 1)}-${pad2(d)}`,
      day: d,
    })
  }
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

/**
 * DateRangePicker memilih rentang tanggal (YYYY-MM-DD) melalui kalender portal
 * yang responsif di desktop maupun mobile, selaras dengan tema terang/gelap.
 */
export function DateRangePicker({
  id,
  from,
  to,
  onChange,
  placeholder = 'Pilih rentang tanggal',
  ariaLabel,
  className,
  clearable = true,
}: DateRangePickerProps) {
  const dialogId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<{ top: number; left: number; placeAbove: boolean }>({
    top: 0,
    left: 0,
    placeAbove: false,
  })
  const [pickingEnd, setPickingEnd] = useState(false)
  const [hoverDate, setHoverDate] = useState<string | null>(null)

  const anchorParts = parseDateParts(from) ?? parseDateParts(to)
  const now = new Date()
  const [viewYear, setViewYear] = useState(anchorParts?.y ?? now.getFullYear())
  const [viewMonth, setViewMonth] = useState(anchorParts?.m ?? now.getMonth())

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth])

  const todayStr = useMemo(() => {
    const t = new Date()
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`
  }, [])

  const updateCoords = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger || typeof window === 'undefined') return
    const rect = trigger.getBoundingClientRect()
    const viewportW = window.innerWidth || 390
    const viewportH = window.innerHeight || 800
    const popW = Math.min(316, viewportW - 24)
    const popH = 340
    const placeAbove = rect.bottom + popH > viewportH - 12 && rect.top > popH + 12
    const top = placeAbove ? rect.top - 6 : rect.bottom + 6
    const left = Math.max(12, Math.min(rect.left, viewportW - popW - 12))
    setCoords({ top, left, placeAbove })
  }, [])

  useEffect(() => {
    if (!open) return
    updateCoords()
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target)) return
      if (popoverRef.current?.contains(target)) return
      setOpen(false)
      setPickingEnd(false)
      setHoverDate(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        setPickingEnd(false)
        setHoverDate(null)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', updateCoords)
    window.addEventListener('scroll', updateCoords, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', updateCoords)
      window.removeEventListener('scroll', updateCoords, true)
    }
  }, [open, updateCoords])

  const toggleOpen = () => {
    if (!open) {
      const parts = parseDateParts(from) ?? parseDateParts(to)
      if (parts) {
        setViewYear(parts.y)
        setViewMonth(parts.m)
      }
      setPickingEnd(false)
      setHoverDate(null)
      updateCoords()
    }
    setOpen((v) => !v)
  }

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth())
  }

  const handleDayClick = (dateStr: string) => {
    if (!pickingEnd || !from) {
      onChange({ from: dateStr, to: '' })
      setPickingEnd(true)
      return
    }
    if (dateStr < from) {
      onChange({ from: dateStr, to: from })
    } else {
      onChange({ from, to: dateStr })
    }
    setPickingEnd(false)
    setHoverDate(null)
  }

  const hasValue = Boolean(from || to)
  const previewStart = pickingEnd && hoverDate && from && hoverDate < from ? hoverDate : from
  const previewEnd =
    pickingEnd && hoverDate && from ? (hoverDate < from ? from : hoverDate) : to

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={toggleOpen}
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 text-left text-xs font-medium text-foreground transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          open && 'border-foreground/40 ring-2 ring-ring/20',
          className,
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {hasValue ? (
            <span className="flex min-w-0 items-center gap-1.5 truncate tabular-nums">
              <span className={from ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                {from ? formatReadable(from) : 'Awal'}
              </span>
              <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className={to ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                {to ? formatReadable(to) : 'Sekarang'}
              </span>
            </span>
          ) : (
            <span className="truncate font-normal text-muted-foreground">{placeholder}</span>
          )}
        </span>

        {clearable && hasValue && (
          <span
            role="button"
            tabIndex={0}
            aria-label="Kosongkan rentang tanggal"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onChange({ from: '', to: '' })
              setPickingEnd(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                onChange({ from: '', to: '' })
                setPickingEnd(false)
              }
            }}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </span>
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            id={dialogId}
            role="dialog"
            aria-label="Pilih rentang tanggal"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              transform: coords.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="ui-tooltip-enter z-[70] w-[min(316px,calc(100vw-24px))] rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <button
                type="button"
                aria-label="Bulan sebelumnya"
                onClick={() => shiftMonth(-1)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border/70 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.97]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="text-xs font-semibold text-foreground">
                {MONTH_NAMES[viewMonth]} {viewYear}
              </span>
              <button
                type="button"
                aria-label="Bulan berikutnya"
                onClick={() => shiftMonth(1)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border/70 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.97]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mb-2 text-[11px] text-muted-foreground">
              {pickingEnd
                ? 'Pilih tanggal akhir pada kalender.'
                : 'Klik tanggal mulai lalu klik tanggal akhir.'}
            </p>

            <div className="mb-1 grid grid-cols-7 text-center text-[10.5px] font-medium text-muted-foreground">
              {WEEKDAYS.map((day) => (
                <div key={day} className="py-1">
                  {day}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5">
              {cells.map((cell, idx) => {
                if (!cell) return <div key={`e-${idx}`} className="h-8" />
                const isStart = Boolean(previewStart && cell.dateStr === previewStart)
                const isEnd = Boolean(previewEnd && cell.dateStr === previewEnd)
                const isSingle = isStart && isEnd
                const inRange = Boolean(
                  previewStart &&
                    previewEnd &&
                    cell.dateStr > previewStart &&
                    cell.dateStr < previewEnd,
                )
                const isToday = cell.dateStr === todayStr

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    data-date={cell.dateStr}
                    aria-label={formatReadable(cell.dateStr)}
                    aria-pressed={isStart || isEnd}
                    onMouseEnter={() => {
                      if (pickingEnd) setHoverDate(cell.dateStr)
                    }}
                    onClick={() => handleDayClick(cell.dateStr)}
                    className={cn(
                      'relative flex h-8 items-center justify-center text-xs tabular-nums transition-colors focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isStart || isEnd
                        ? 'bg-foreground font-semibold text-background'
                        : inRange
                          ? 'bg-secondary text-foreground'
                          : 'text-foreground hover:bg-secondary/70',
                      isSingle && 'rounded-md',
                      !isSingle && isStart && (previewEnd ? 'rounded-l-md' : 'rounded-md'),
                      !isSingle && isEnd && 'rounded-r-md',
                      !isStart && !isEnd && !inRange && 'rounded-md',
                      isToday && !isStart && !isEnd && 'font-semibold underline decoration-foreground/50 underline-offset-2',
                    )}
                  >
                    {cell.day}
                  </button>
                )
              })}
            </div>

            <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                disabled={!hasValue}
                onClick={() => {
                  onChange({ from: '', to: '' })
                  setPickingEnd(false)
                }}
              >
                Hapus
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                className="h-7 px-3 text-[11px]"
                onClick={() => {
                  setOpen(false)
                  setPickingEnd(false)
                  setHoverDate(null)
                }}
              >
                Selesai
              </Button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
