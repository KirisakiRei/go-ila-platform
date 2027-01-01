import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

const openDrawerClosers: Array<() => void> = []
let savedBodyOverflow = ''

type DrawerProps = {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  /** Opsional: tombol kembali atau kontrol kiri di header (mis. sub-view). */
  headerLeading?: ReactNode
  /** Opsional: slot sticky tepat di bawah header (mis. tab metode). */
  headerExtra?: ReactNode
  children: ReactNode
  footer?: ReactNode
  size?: 'md' | 'lg' | 'xl' | '2xl'
  className?: string
  bodyClassName?: string
}

const SIZE_CLASSES = {
  md: 'md:max-w-[460px]',
  lg: 'md:max-w-[540px]',
  xl: 'md:max-w-[620px]',
  '2xl': 'md:max-w-[780px]',
}

/**
 * Drawer responsif: tampil sebagai slide-over kanan pada desktop (`md+`)
 * dan bottom sheet dengan handle bar pada mobile (`< md`).
 */
export function Drawer({
  open,
  onClose,
  title,
  description,
  headerLeading,
  headerExtra,
  children,
  footer,
  size = 'lg',
  className,
  bodyClassName,
}: DrawerProps) {
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const closeHandler = () => onCloseRef.current()
    if (openDrawerClosers.length === 0) {
      savedBodyOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    openDrawerClosers.push(closeHandler)

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && openDrawerClosers[openDrawerClosers.length - 1] === closeHandler) {
        closeHandler()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      const idx = openDrawerClosers.lastIndexOf(closeHandler)
      if (idx !== -1) openDrawerClosers.splice(idx, 1)
      if (openDrawerClosers.length === 0) {
        document.body.style.overflow = savedBodyOverflow
      }
      window.removeEventListener('keydown', onKeyDown)
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus()
      }
    }
  }, [open])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      className="ui-modal-backdrop fixed inset-0 z-50 m-0 flex items-end justify-center bg-black/55 backdrop-blur-[2px] md:items-stretch md:justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        className={cn(
          'ui-drawer-panel relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-card shadow-2xl md:h-full md:max-h-none md:rounded-none md:border-t-0 md:border-l',
          SIZE_CLASSES[size],
          className,
        )}
      >
        {/* Handle bar khusus mobile bottom sheet */}
        <div className="flex w-full shrink-0 justify-center pt-2.5 pb-1 md:hidden" aria-hidden="true">
          <div className="h-1 w-10 rounded-full bg-muted-foreground/30" />
        </div>

        {/* Sticky Header */}
        {(title || description || headerLeading) && (
          <header className="shrink-0 border-b border-border px-4 pt-2 pb-3.5 md:px-6 md:pt-5 md:pb-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                {headerLeading && <div className="mt-0.5 shrink-0">{headerLeading}</div>}
                <div className="min-w-0 flex-1">
                  {title &&
                    (typeof title === 'string' ? (
                      <h2 id={titleId} className="truncate text-base font-semibold tracking-tight text-foreground">
                        {title}
                      </h2>
                    ) : (
                      <div id={titleId} className="text-base font-semibold tracking-tight text-foreground">
                        {title}
                      </div>
                    ))}
                  {description &&
                    (typeof description === 'string' ? (
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {description}
                      </p>
                    ) : (
                      <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {description}
                      </div>
                    ))}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Tutup panel"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {headerExtra && <div className="mt-3">{headerExtra}</div>}
          </header>
        )}

        {/* Scrollable Body */}
        <div
          className={cn(
            'min-h-0 flex-1 overflow-y-auto px-4 py-4 scrollbar-thin md:px-6 md:py-5',
            !footer && 'pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:pb-6',
            bodyClassName,
          )}
        >
          {children}
        </div>

        {/* Sticky Footer */}
        {footer && (
          <footer className="shrink-0 border-t border-border bg-card/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-xs md:px-6 md:py-3.5">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  )
}
