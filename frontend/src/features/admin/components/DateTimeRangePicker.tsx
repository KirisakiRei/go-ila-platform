import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react'
import { Button } from '@/components/ui'

type DateTimeRangePickerProps = {
  id: string
  startValue: string // format "YYYY-MM-DDTHH:mm" atau ""
  endValue: string // format "YYYY-MM-DDTHH:mm" atau ""
  onChange: (next: { start: string; end: string }) => void
  placeholder?: string
  emptyStartLabel?: string
  emptyEndLabel?: string
  defaultStartTime?: string
  defaultEndTime?: string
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

function splitDateTime(val: string): { date: string; time: string } {
  if (!val || !val.includes('T')) return { date: '', time: '' }
  const [date, rawTime] = val.split('T')
  return { date: date ?? '', time: (rawTime ?? '').slice(0, 5) }
}

function combineDateTime(date: string, time: string, fallbackTime: string): string {
  if (!date) return ''
  const t = /^\d{2}:\d{2}$/.test(time) ? time : fallbackTime
  return `${date}T${t}`
}

function parseDateParts(dateStr: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return null
  return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) }
}

function formatReadable(val: string): string {
  const { date, time } = splitDateTime(val)
  const parts = parseDateParts(date)
  if (!parts) return ''
  return `${parts.d} ${MONTH_SHORT[parts.m]} ${parts.y}, ${time || '00:00'}`
}

function buildMonthGrid(year: number, month: number): Array<{ dateStr: string; day: number } | null> {
  const firstDow = (new Date(year, month, 1).getDay() + 6) % 7 // Senin = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cells: Array<{ dateStr: string; day: number } | null> = []
  for (let i = 0; i < firstDow; i++) cells.push(null)
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      dateStr: `${year}-${pad2(month + 1)}-${pad2(day)}`,
      day,
    })
  }
  return cells
}

/**
 * Pemilih rentang tanggal dan jam terpadu dalam satu kontrol.
 * Klik tanggal pertama untuk Mulai, klik tanggal kedua untuk Berakhir,
 * dengan penyesuaian jam langsung di bawah kalender.
 */
export function DateTimeRangePicker({
  id,
  startValue,
  endValue,
  onChange,
  placeholder = 'Pilih rentang tanggal dan jam',
  emptyStartLabel = 'Langsung aktif',
  emptyEndLabel = 'Durasi 1 bulan',
  defaultStartTime = '00:00',
  defaultEndTime = '23:59',
  clearable = false,
}: DateTimeRangePickerProps) {
  const [open, setOpen] = useState(false)
  const [pickingEnd, setPickingEnd] = useState(false)
  const [hoverDate, setHoverDate] = useState<string | null>(null)
  const [coords, setCoords] = useState({ top: 0, left: 0, placeAbove: false })

  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const dialogId = useId()

  const startParts = splitDateTime(startValue)
  const endParts = splitDateTime(endValue)

  const initialView = useMemo(() => {
    const parsed = parseDateParts(startParts.date) ?? parseDateParts(endParts.date)
    if (parsed) return { year: parsed.y, month: parsed.m }
    const now = new Date()
    return { year: now.getFullYear(), month: now.getMonth() }
  }, [startParts.date, endParts.date])

  const [viewYear, setViewYear] = useState(initialView.year)
  const [viewMonth, setViewMonth] = useState(initialView.month)

  const updateCoords = () => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const width = 324
    const estimatedHeight = 368
    const spaceBelow = window.innerHeight - rect.bottom
    const placeAbove = spaceBelow < estimatedHeight && rect.top > estimatedHeight
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
    const top = placeAbove ? rect.top - 6 : rect.bottom + 6
    setCoords({ top, left, placeAbove })
  }

  const toggleOpen = () => {
    if (open) {
      setOpen(false)
      return
    }
    setViewYear(initialView.year)
    setViewMonth(initialView.month)
    setPickingEnd(false)
    setHoverDate(null)
    updateCoords()
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const handleResize = () => updateCoords()

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleResize)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleResize)
    }
  }, [open])

  const grid = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth])

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth())
  }

  const handleDayClick = (dateStr: string) => {
    const startTime = startParts.time || defaultStartTime
    const endTime = endParts.time || defaultEndTime

    if (!pickingEnd || !startParts.date) {
      onChange({
        start: combineDateTime(dateStr, startTime, defaultStartTime),
        end: endParts.date && endParts.date >= dateStr ? endValue : '',
      })
      setPickingEnd(true)
      return
    }

    if (dateStr < startParts.date) {
      onChange({
        start: combineDateTime(dateStr, startTime, defaultStartTime),
        end: combineDateTime(startParts.date, endTime, defaultEndTime),
      })
    } else {
      onChange({
        start: combineDateTime(startParts.date, startTime, defaultStartTime),
        end: combineDateTime(dateStr, endTime, defaultEndTime),
      })
    }
    setPickingEnd(false)
    setHoverDate(null)
  }

  const handleStartTimeChange = (nextTime: string) => {
    if (!startParts.date) return
    onChange({
      start: combineDateTime(startParts.date, nextTime, defaultStartTime),
      end: endValue,
    })
  }

  const handleEndTimeChange = (nextTime: string) => {
    if (!endParts.date) return
    onChange({
      start: startValue,
      end: combineDateTime(endParts.date, nextTime, defaultEndTime),
    })
  }

  const hasValue = Boolean(startValue || endValue)
  const previewStart =
    pickingEnd && hoverDate && startParts.date && hoverDate < startParts.date
      ? hoverDate
      : startParts.date
  const previewEnd =
    pickingEnd && hoverDate && startParts.date
      ? hoverDate < startParts.date
        ? startParts.date
        : hoverDate
      : endParts.date

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={toggleOpen}
        className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 py-1.5 text-left text-xs transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {hasValue ? (
            <span className="flex min-w-0 flex-wrap items-center gap-1.5 tabular-nums">
              <span className={startValue ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                {startValue ? formatReadable(startValue) : emptyStartLabel}
              </span>
              <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className={endValue ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                {endValue ? formatReadable(endValue) : emptyEndLabel}
              </span>
            </span>
          ) : (
            <span className="truncate text-muted-foreground">{placeholder}</span>
          )}
        </span>

        {clearable && hasValue && (
          <span
            role="button"
            tabIndex={0}
            aria-label="Kosongkan rentang jadwal"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onChange({ start: '', end: '' })
              setPickingEnd(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                onChange({ start: '', end: '' })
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
            aria-label="Pilih rentang tanggal dan jam"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              transform: coords.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="ui-tooltip-enter z-[70] w-[324px] rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-xl"
          >
            {/* Navigasi bulan */}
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

            {/* Petunjuk status pilih */}
            <p className="mb-2 text-[11px] text-muted-foreground">
              {pickingEnd
                ? 'Pilih tanggal berakhir pada kalender.'
                : 'Klik tanggal mulai lalu klik tanggal berakhir.'}
            </p>

            {/* Header hari */}
            <div className="mb-1 grid grid-cols-7 text-center text-[10.5px] font-medium text-muted-foreground">
              {WEEKDAYS.map((day) => (
                <div key={day} className="py-1">
                  {day}
                </div>
              ))}
            </div>

            {/* Grid tanggal */}
            <div className="grid grid-cols-7 gap-y-0.5">
              {grid.map((cell, idx) => {
                if (!cell) return <div key={`empty-${idx}`} />
                const isStart = Boolean(previewStart && cell.dateStr === previewStart)
                const isEnd = Boolean(previewEnd && cell.dateStr === previewEnd)
                const inRange = Boolean(
                  previewStart &&
                    previewEnd &&
                    cell.dateStr > previewStart &&
                    cell.dateStr < previewEnd,
                )
                const isSingle = isStart && isEnd

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    aria-label={`${cell.day} ${MONTH_NAMES[viewMonth]} ${viewYear}`}
                    aria-pressed={isStart || isEnd}
                    onMouseEnter={() => {
                      if (pickingEnd) setHoverDate(cell.dateStr)
                    }}
                    onClick={() => handleDayClick(cell.dateStr)}
                    className={[
                      'relative flex h-8 w-full items-center justify-center text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isStart || isEnd
                        ? 'rounded-md bg-foreground font-semibold text-background'
                        : inRange
                          ? 'bg-secondary/80 text-foreground'
                          : 'rounded-md text-foreground hover:bg-secondary/60',
                      isStart && previewEnd && !isSingle ? 'rounded-r-none' : '',
                      isEnd && previewStart && !isSingle ? 'rounded-l-none' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {cell.day}
                  </button>
                )
              })}
            </div>

            {/* Waktu mulai & berakhir */}
            <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-border/70 pt-3">
              <div className="space-y-1">
                <label
                  htmlFor={`${id}-time-start`}
                  className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground"
                >
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Jam Mulai
                </label>
                <input
                  id={`${id}-time-start`}
                  type="time"
                  aria-label="Jam mulai"
                  disabled={!startParts.date}
                  value={startParts.time || (startParts.date ? defaultStartTime : '')}
                  onChange={(e) => handleStartTimeChange(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs tabular-nums disabled:opacity-50"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor={`${id}-time-end`}
                  className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground"
                >
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Jam Berakhir
                </label>
                <input
                  id={`${id}-time-end`}
                  type="time"
                  aria-label="Jam berakhir"
                  disabled={!endParts.date}
                  value={endParts.time || (endParts.date ? defaultEndTime : '')}
                  onChange={(e) => handleEndTimeChange(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs tabular-nums disabled:opacity-50"
                />
              </div>
            </div>

            {/* Footer aksi */}
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5">
              {clearable ? (
                <button
                  type="button"
                  onClick={() => {
                    onChange({ start: '', end: '' })
                    setPickingEnd(false)
                  }}
                  className="text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  Kosongkan
                </button>
              ) : (
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  Waktu lokal perangkat
                </span>
              )}
              <Button
                type="button"
                size="sm"
                onClick={() => setOpen(false)}
                className="h-7 px-3 text-xs transition-transform active:scale-[0.97]"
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
