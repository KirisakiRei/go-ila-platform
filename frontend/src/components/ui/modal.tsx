import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

const openModalClosers: Array<() => void> = []
let savedBodyOverflow = ''

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

type ModalProps = {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '4xl'
  className?: string
  bodyClassName?: string
}

const SIZE_CLASSES = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '4xl': 'max-w-4xl',
}

/**
 * Modal seragam untuk seluruh dialog aksi (tambah, edit, konfirmasi hapus).
 * Mendukung penutupan ESC, klik backdrop, focus trap, focus restoration, dan ARIA dialog.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  className,
  bodyClassName,
}: ModalProps) {
  const titleId = useId()
  const descId = useId()
  const contentRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return

    const previouslyFocused = document.activeElement as HTMLElement | null
    const closeHandler = () => onCloseRef.current()
    if (openModalClosers.length === 0) {
      savedBodyOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    openModalClosers.push(closeHandler)

    // Pindahkan fokus ke elemen interaktif pertama di dalam panel saat modal dibuka.
    const raf = window.requestAnimationFrame(() => {
      const container = contentRef.current
      if (!container) return
      const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      const firstNonClose = Array.from(focusables).find(
        (el) => el.getAttribute('data-modal-close') !== 'true',
      )
      ;(firstNonClose ?? focusables[0] ?? container).focus()
    })

    const onKeyDown = (event: KeyboardEvent) => {
      if (openModalClosers[openModalClosers.length - 1] !== closeHandler) return

      if (event.key === 'Escape') {
        closeHandler()
        return
      }

      if (event.key === 'Tab') {
        const container = contentRef.current
        if (!container) return
        const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        if (focusables.length === 0) {
          event.preventDefault()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (!first || !last) return
        if (event.shiftKey) {
          if (document.activeElement === first || !container.contains(document.activeElement)) {
            event.preventDefault()
            last.focus()
          }
        } else if (document.activeElement === last || !container.contains(document.activeElement)) {
          event.preventDefault()
          first.focus()
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(raf)
      const idx = openModalClosers.lastIndexOf(closeHandler)
      if (idx !== -1) openModalClosers.splice(idx, 1)
      if (openModalClosers.length === 0) {
        document.body.style.overflow = savedBodyOverflow
      }
      window.removeEventListener('keydown', onKeyDown)
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus()
      }
    }
  }, [open])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      className="ui-modal-backdrop fixed inset-0 z-50 m-0 flex items-end justify-center overflow-hidden bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:overflow-y-auto sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      aria-describedby={description ? descId : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={contentRef}
        tabIndex={-1}
        className={cn(
          'ui-modal-panel relative max-h-[90dvh] w-full overflow-y-auto rounded-t-2xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl focus:outline-none sm:max-h-[90vh] sm:rounded-xl sm:p-6',
          SIZE_CLASSES[size],
          className,
        )}
      >
        <button
          type="button"
          data-modal-close="true"
          onClick={onClose}
          className="absolute top-2.5 right-2.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:top-3 sm:right-3 sm:min-h-[36px] sm:min-w-[36px]"
          aria-label="Tutup dialog"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        {(title || description) && (
          <header className="mb-4 shrink-0 pr-10 sm:mb-5">
            {title &&
              (typeof title === 'string' ? (
                <h2 id={titleId} className="text-base font-semibold tracking-tight">
                  {title}
                </h2>
              ) : (
                <div id={titleId} className="text-base font-semibold tracking-tight">
                  {title}
                </div>
              ))}
            {description &&
              (typeof description === 'string' ? (
                <p id={descId} className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {description}
                </p>
              ) : (
                <div id={descId} className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {description}
                </div>
              ))}
          </header>
        )}

        <div className={cn('min-w-0 space-y-4', bodyClassName)}>{children}</div>

        {footer && (
          <footer className="mt-5 flex flex-wrap justify-end gap-2 border-t border-border pt-4 sm:mt-6">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  )
}
