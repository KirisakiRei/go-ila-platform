import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

export type FeatureInfoPopoverProps = {
  /** Label ringkas fitur yang tampil sebagai trigger bergaris bawah putus-putus. */
  label: string
  /** Judul penjelasan di dalam popover. */
  title: string
  /** Penjelasan cara kerja fitur (format ASD-STE100). */
  description: string
  /** Tautan opsional ke halaman dokumentasi/bantuan atau tautan eksternal (mis. Discord). */
  learnMoreHref?: string
  /** Label tautan opsional ("Pelajari lebih lanjut" / "Gabung Discord"). */
  learnMoreLabel?: string
  /** Buka tautan di tab baru sebagai anchor eksternal. */
  learnMoreExternal?: boolean
  /** Tampilkan tautan sebagai link teks atau tombol ringkas. */
  learnMoreVariant?: 'link' | 'button'
  /** Apakah fitur termasuk di paket ini (menentukan kontras teks trigger). */
  included?: boolean
  /** Menentukan kontras garis bawah & teks trigger pada permukaan gelap/terang. */
  isDark?: boolean
  /** Kelas tambahan untuk tombol trigger. */
  triggerClassName?: string
}

/**
 * FeatureInfoPopover menampilkan penjelasan singkat cara kerja fitur saat di-hover,
 * fokus keyboard, atau di-tap di perangkat sentuh tanpa menambah dependency eksternal.
 */
export function FeatureInfoPopover({
  label,
  title,
  description,
  learnMoreHref,
  learnMoreLabel = 'Pelajari lebih lanjut',
  learnMoreExternal = false,
  learnMoreVariant = 'link',
  included = true,
  isDark = false,
  triggerClassName,
}: FeatureInfoPopoverProps) {
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState<{ vertical: 'top' | 'bottom'; align: 'left' | 'right' }>({
    vertical: 'top',
    align: 'left',
  })
  const rootRef = useRef<HTMLSpanElement | null>(null)
  const openTimerRef = useRef<number | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const popoverId = useId()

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

  const updatePlacement = () => {
    const el = rootRef.current
    if (!el || typeof window === 'undefined') return
    const rect = el.getBoundingClientRect()
    const vertical: 'top' | 'bottom' = rect.top < 230 ? 'bottom' : 'top'
    const align: 'left' | 'right' = rect.left + 300 > window.innerWidth - 16 ? 'right' : 'left'
    setPlacement({ vertical, align })
  }

  const openNow = () => {
    clearTimers()
    updatePlacement()
    setOpen(true)
  }

  const scheduleOpen = () => {
    clearTimers()
    if (open) return
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null
      updatePlacement()
      setOpen(true)
    }, 260)
  }

  const scheduleClose = () => {
    clearTimers()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setOpen(false)
    }, 140)
  }

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  useEffect(() => () => clearTimers(), [])

  return (
    <span
      ref={rootRef}
      className="relative inline-block max-w-full text-left"
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => {
          clearTimers()
          if (open) {
            setOpen(false)
          } else {
            updatePlacement()
            setOpen(true)
          }
        }}
        onFocus={openNow}
        onBlur={(event) => {
          if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
            setOpen(false)
          }
        }}
        className={cn(
          'cursor-pointer text-left leading-snug underline decoration-dotted underline-offset-[4px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:rounded-sm motion-reduce:transition-none',
          included
            ? isDark
              ? 'text-zinc-200 decoration-zinc-500/80 hover:text-white hover:decoration-zinc-300'
              : 'text-foreground/90 decoration-muted-foreground/55 hover:text-foreground hover:decoration-foreground/70'
            : isDark
              ? 'text-zinc-500 decoration-zinc-700 hover:text-zinc-300 hover:decoration-zinc-500'
              : 'text-muted-foreground/65 decoration-muted-foreground/35 hover:text-muted-foreground hover:decoration-muted-foreground/65',
          triggerClassName,
        )}
      >
        {label}
      </button>

      {open ? (
        <div
          id={popoverId}
          role="region"
          aria-label={title}
          className={cn(
            'absolute z-50 w-[292px] max-w-[calc(100vw-2rem)]',
            placement.vertical === 'top' ? 'bottom-full pb-2.5' : 'top-full pt-2.5',
            placement.align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          <div className="rounded-xl border border-white/12 bg-[#141418] p-4 text-left text-white shadow-[0_18px_40px_-14px_rgba(0,0,0,0.65)]">
            <p className="text-[13px] font-semibold leading-snug text-white">{title}</p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-300">{description}</p>
            {learnMoreHref ? (
              learnMoreExternal ? (
                <a
                  href={learnMoreHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setOpen(false)}
                  className={cn(
                    learnMoreVariant === 'button'
                      ? 'mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-[12px] font-semibold text-emerald-300 ring-1 ring-inset ring-emerald-400/30 transition-colors hover:bg-emerald-500/25 hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70'
                      : 'mt-2.5 inline-flex items-center text-[12.5px] font-medium text-emerald-400 transition-colors hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:rounded-sm',
                  )}
                >
                  {learnMoreLabel}
                </a>
              ) : (
                <Link
                  to={learnMoreHref}
                  onClick={() => setOpen(false)}
                  className="mt-2.5 inline-flex items-center text-[12.5px] font-medium text-emerald-400 transition-colors hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:rounded-sm"
                >
                  {learnMoreLabel}
                </Link>
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </span>
  )
}
