import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'

type InfoTooltipProps = {
  content: string
  label: string
  delayMs?: number
}

/**
 * Ikon informasi ringkas yang menampilkan penjelasan di popover tooltip
 * setelah hover dengan jeda singkat (default 280ms) atau saat fokus keyboard.
 */
export function InfoTooltip({ content, label, delayMs = 280 }: InfoTooltipProps) {
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState({ top: 0, left: 0, placeAbove: true })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const openTimerRef = useRef<number | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const pointerDownRef = useRef(false)
  const tooltipId = useId()

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const updateCoords = () => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const width = 264
    const estimatedHeight = 96
    const placeAbove = rect.top > estimatedHeight + 16
    const idealLeft = rect.left + rect.width / 2 - width / 2
    const left = Math.max(12, Math.min(idealLeft, window.innerWidth - width - 12))
    const top = placeAbove ? rect.top - 8 : rect.bottom + 8
    setCoords({ top, left, placeAbove })
  }

  const openNow = () => {
    clearTimers()
    updateCoords()
    setOpen(true)
  }

  const scheduleOpen = () => {
    clearTimers()
    if (open) return
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null
      updateCoords()
      setOpen(true)
    }, delayMs)
  }

  const scheduleClose = () => {
    clearTimers()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setOpen(false)
    }, 120)
  }

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        (!tooltipRef.current || !tooltipRef.current.contains(target))
      ) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const handleScrollOrResize = () => setOpen(false)

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleScrollOrResize, true)
    window.addEventListener('resize', handleScrollOrResize)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleScrollOrResize, true)
      window.removeEventListener('resize', handleScrollOrResize)
    }
  }, [open])

  useEffect(() => () => clearTimers(), [])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Informasi ${label}`}
        aria-describedby={open ? tooltipId : undefined}
        aria-expanded={open}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onPointerDown={() => {
          pointerDownRef.current = true
        }}
        onFocus={() => {
          if (!pointerDownRef.current) openNow()
        }}
        onBlur={scheduleClose}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          pointerDownRef.current = false
          if (open) setOpen(false)
          else openNow()
        }}
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/80 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            onMouseEnter={clearTimers}
            onMouseLeave={scheduleClose}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              transform: coords.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="ui-tooltip-enter z-[70] w-[264px] rounded-lg border border-border bg-popover px-3 py-2 text-[11.5px] leading-relaxed text-popover-foreground shadow-lg"
          >
            {content}
          </div>,
          document.body,
        )}
    </>
  )
}
