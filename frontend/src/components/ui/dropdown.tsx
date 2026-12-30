import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { StatusDot, type StatusState } from './status-dot'

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]

export type DropdownOption<T extends string = string> = {
  value: T
  label: string
  description?: string
  badge?: string
  statusDot?: StatusState
  disabled?: boolean
}

export type DropdownProps<T extends string = string> = {
  value: T
  onChange: (value: T) => void
  options: readonly DropdownOption<T>[]
  placeholder?: string
  ariaLabel?: string
  ariaInvalid?: boolean
  id?: string
  disabled?: boolean
  size?: 'sm' | 'md' | 'lg'
  align?: 'left' | 'right'
  minMenuWidth?: number
  className?: string
  menuClassName?: string
  leading?: ReactNode
}

type MenuCoords = {
  top?: number
  bottom?: number
  left: number
  minWidth: number
  maxWidth: number
  flipUp: boolean
  maxHeight: number
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-8 px-2.5 text-xs rounded-lg',
  md: 'h-10 px-3 text-sm rounded-xl sm:text-xs',
  lg: 'h-11 px-3 text-sm rounded-xl',
}

/**
 * Dropdown global yang rapi, aksesibel, dan adaptif tema terang/gelap.
 *
 * Merender daftar opsi melalui portal agar bebas terpotong oleh kontainer
 * `overflow-hidden`, otomatis membalik arah bila ruang di bawah viewport sempit,
 * serta mendukung navigasi keyboard penuh (ArrowUp/Down/Home/End/Enter/Escape).
 */
export function Dropdown<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = 'Pilih opsi',
  ariaLabel,
  ariaInvalid,
  id,
  disabled = false,
  size = 'md',
  align = 'left',
  minMenuWidth = 160,
  className,
  menuClassName,
  leading,
}: DropdownProps<T>) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [coords, setCoords] = useState<MenuCoords | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()
  const reduceMotion = useReducedMotion()

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value],
  )
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined

  const computeCoords = useCallback(() => {
    const el = triggerRef.current
    if (!el || typeof window === 'undefined') return
    const rect = el.getBoundingClientRect()
    const viewportH = window.innerHeight || 800
    const viewportW = window.innerWidth || 390
    const gutter = 12
    const gap = 6
    const spaceBelow = viewportH - rect.bottom - gutter
    const spaceAbove = rect.top - gutter
    const estimatedHeight = Math.min(options.length * 46 + 12, 280)
    const flipUp = spaceBelow < Math.min(estimatedHeight, 180) && spaceAbove > spaceBelow
    const maxHeight = Math.max(120, Math.min(288, (flipUp ? spaceAbove : spaceBelow) - gap))
    const maxWidth = Math.max(160, viewportW - gutter * 2)
    const minWidth = Math.min(Math.max(rect.width, minMenuWidth), maxWidth)
    const measuredW = menuRef.current ? Math.min(menuRef.current.getBoundingClientRect().width, maxWidth) : 0
    const effectiveW = Math.max(minWidth, measuredW)
    let left = align === 'right' ? rect.right - effectiveW : rect.left
    left = Math.max(gutter, Math.min(left, viewportW - effectiveW - gutter))

    setCoords(
      flipUp
        ? { bottom: viewportH - rect.top + gap, left, minWidth, maxWidth, flipUp, maxHeight }
        : { top: rect.bottom + gap, left, minWidth, maxWidth, flipUp, maxHeight },
    )
  }, [align, minMenuWidth, options.length])

  useLayoutEffect(() => {
    if (!open) return
    computeCoords()
    const raf = window.requestAnimationFrame(() => computeCoords())
    return () => window.cancelAnimationFrame(raf)
  }, [open, computeCoords])

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target)) return
      if (menuRef.current?.contains(target)) return
      setOpen(false)
    }

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }

    const onViewportChange = () => computeCoords()

    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)

    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [open, computeCoords])

  const findNextEnabledIndex = useCallback(
    (start: number, delta: 1 | -1) => {
      if (options.length === 0) return -1
      for (let step = 0; step < options.length; step++) {
        const idx = (start + delta * step + options.length) % options.length
        if (!options[idx]?.disabled) return idx
      }
      return -1
    },
    [options],
  )

  const openMenu = () => {
    if (disabled || options.length === 0) return
    const initial =
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : findNextEnabledIndex(0, 1)
    setActiveIndex(initial)
    setOpen(true)
  }

  const commitOption = (opt: DropdownOption<T>) => {
    if (opt.disabled) return
    onChange(opt.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        openMenu()
        return
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1
      const start = activeIndex >= 0 ? activeIndex + delta : selectedIndex >= 0 ? selectedIndex + delta : 0
      setActiveIndex(findNextEnabledIndex(start, delta))
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      setActiveIndex(findNextEnabledIndex(0, 1))
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      setActiveIndex(findNextEnabledIndex(options.length - 1, -1))
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (open && activeIndex >= 0) {
        event.preventDefault()
        const opt = options[activeIndex]
        if (opt) commitOption(opt)
      } else if (!open) {
        event.preventDefault()
        openMenu()
      }
    } else if (event.key === 'Tab' && open) {
      setOpen(false)
    }
  }

  const menuPortal =
    typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
            {open && coords && (
              <motion.div
                ref={menuRef}
                id={listboxId}
                role="listbox"
                aria-label={ariaLabel}
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={(e) => e.preventDefault()}
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, scale: 0.96, y: coords.flipUp ? 4 : -4 }
                }
                animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                exit={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, scale: 0.97, y: coords.flipUp ? 2 : -2 }
                }
                transition={{ duration: 0.16, ease: EASE_OUT }}
                style={{
                  position: 'fixed',
                  ...(coords.top !== undefined ? { top: coords.top } : {}),
                  ...(coords.bottom !== undefined ? { bottom: coords.bottom } : {}),
                  left: coords.left,
                  minWidth: coords.minWidth,
                  maxWidth: coords.maxWidth,
                  width: 'max-content',
                  maxHeight: coords.maxHeight,
                  transformOrigin: coords.flipUp ? 'bottom center' : 'top center',
                }}
                className={cn(
                  'z-[70] overflow-y-auto overscroll-contain rounded-xl border border-border bg-card/95 p-1 shadow-xl backdrop-blur-md',
                  menuClassName,
                )}
              >
                {options.map((opt, idx) => {
                  const isSelected = opt.value === value
                  const isActive = idx === activeIndex
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => {
                        if (!opt.disabled) setActiveIndex(idx)
                      }}
                      onClick={() => commitOption(opt)}
                      className={cn(
                        'flex min-h-[40px] w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-100 focus-visible:outline-none',
                        isSelected
                          ? 'bg-secondary/90 text-foreground'
                          : isActive
                            ? 'bg-secondary/55 text-foreground'
                            : 'text-foreground/90 hover:bg-secondary/55',
                        opt.disabled && 'cursor-not-allowed opacity-45',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {opt.statusDot && (
                          <StatusDot state={opt.statusDot} label={opt.label} className="shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <span
                            className={cn(
                              'block whitespace-nowrap text-xs leading-snug',
                              isSelected ? 'font-semibold text-foreground' : 'font-medium',
                            )}
                          >
                            {opt.label}
                          </span>
                          {opt.description && (
                            <span className="mt-0.5 block text-[11px] text-muted-foreground">
                              {opt.description}
                            </span>
                          )}
                        </div>
                      </div>

                      {opt.badge && (
                        <span className="shrink-0 rounded-md border border-border/80 bg-background/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-muted-foreground">
                          {opt.badge}
                        </span>
                      )}
                    </button>
                  )
                })}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )
      : null

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid || undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        data-value={value}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          'flex w-full items-center justify-between gap-2 border border-border bg-background font-semibold text-foreground transition-[border-color,background-color,transform] duration-150 ease-out hover:border-foreground/30 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
          open && 'border-foreground/40 ring-2 ring-ring/20',
          SIZE_CLASSES[size],
          className,
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {leading ??
            (selectedOption?.statusDot ? (
              <StatusDot
                state={selectedOption.statusDot}
                label={selectedOption.label}
                className="shrink-0"
              />
            ) : null)}
          <span
            className={cn(
              'truncate',
              !selectedOption && 'font-normal text-muted-foreground',
            )}
          >
            {selectedOption?.label ?? placeholder}
          </span>
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out',
            open && 'rotate-180 text-foreground',
          )}
          aria-hidden="true"
        />
      </button>
      {menuPortal}
    </>
  )
}
