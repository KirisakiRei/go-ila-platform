import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui'
import type { TourStep } from './tourSteps'

type SpotlightRect = {
  x: number
  y: number
  width: number
  height: number
}

const SPOTLIGHT_PAD = 8
const VIEWPORT_MARGIN = 16

function findVisibleTarget(selector: string | null): HTMLElement | null {
  if (!selector || typeof document === 'undefined') return null
  const nodes = document.querySelectorAll<HTMLElement>(selector)
  for (const el of nodes) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) {
      return el
    }
  }
  return null
}

function measureRect(el: HTMLElement): SpotlightRect {
  const r = el.getBoundingClientRect()
  return {
    x: Math.max(4, r.left - SPOTLIGHT_PAD),
    y: Math.max(4, r.top - SPOTLIGHT_PAD),
    width: Math.min(window.innerWidth - 8, r.width + SPOTLIGHT_PAD * 2),
    height: Math.min(window.innerHeight - 8, r.height + SPOTLIGHT_PAD * 2),
  }
}

type TourOverlayProps = {
  open: boolean
  step: TourStep
  stepIndex: number
  totalSteps: number
  onNext: () => void
  onPrev: () => void
  onSkip: () => void
}

export function TourOverlay({
  open,
  step,
  stepIndex,
  totalSteps,
  onNext,
  onPrev,
  onSkip,
}: TourOverlayProps) {
  const prefersReducedMotion = useReducedMotion()
  const [rect, setRect] = useState<SpotlightRect | null>(null)
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }))

  const isFirst = stepIndex === 0
  const isLast = stepIndex === totalSteps - 1

  const syncTarget = useCallback(
    (shouldScroll: boolean) => {
      if (!open) return
      setViewport({ w: window.innerWidth, h: window.innerHeight })
      if (!step.target) {
        setRect(null)
        return
      }
      const el = findVisibleTarget(step.target)
      if (!el) {
        setRect(null)
        return
      }
      if (shouldScroll) {
        const r = el.getBoundingClientRect()
        const outOfView = r.top < 72 || r.bottom > window.innerHeight - 120
        if (outOfView) {
          el.scrollIntoView({
            behavior: prefersReducedMotion ? 'auto' : 'smooth',
            block: 'center',
            inline: 'nearest',
          })
        }
      }
      setRect(measureRect(el))
    },
    [open, prefersReducedMotion, step.target],
  )

  // Cari elemen target setelah route/DOM ter-render, dengan retry singkat hingga 1.2 detik.
  useLayoutEffect(() => {
    if (!open) return
    let cancelled = false
    let attempts = 0
    let timerId: number | undefined

    const locate = () => {
      if (cancelled) return
      const el = findVisibleTarget(step.target)
      if (el || !step.target || attempts >= 18) {
        syncTarget(true)
        if (el) {
          timerId = window.setTimeout(() => {
            if (!cancelled) syncTarget(false)
          }, 320)
        }
        return
      }
      attempts += 1
      timerId = window.setTimeout(locate, 70)
    }

    locate()

    const onViewportChange = () => syncTarget(false)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)

    return () => {
      cancelled = true
      if (timerId !== undefined) window.clearTimeout(timerId)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [open, step.id, step.target, syncTarget])

  // Navigasi keyboard (Esc, panah kiri/kanan)
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onSkip()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        onNext()
      } else if (e.key === 'ArrowLeft' && !isFirst) {
        e.preventDefault()
        onPrev()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, isFirst, onNext, onPrev, onSkip])

  if (typeof document === 'undefined') return null

  const isMobile = viewport.w < 640
  const cardWidth = Math.min(410, viewport.w - VIEWPORT_MARGIN * 2)
  const estimatedCardHeight = step.points && step.points.length > 0 ? 310 : 235

  // Hitung koordinat kartu tooltip secara adaptif (desktop, tablet, mobile)
  let cardStyle: React.CSSProperties
  if (!rect) {
    cardStyle = {
      width: cardWidth,
      left: Math.max(VIEWPORT_MARGIN, (viewport.w - cardWidth) / 2),
      top: Math.max(VIEWPORT_MARGIN, (viewport.h - estimatedCardHeight) / 2),
    }
  } else if (isMobile) {
    const targetNearBottom = rect.y + rect.height > viewport.h * 0.58
    cardStyle = targetNearBottom
      ? {
          width: cardWidth,
          left: (viewport.w - cardWidth) / 2,
          top: 68,
        }
      : {
          width: cardWidth,
          left: (viewport.w - cardWidth) / 2,
          bottom: 'calc(1rem + env(safe-area-inset-bottom))',
        }
  } else {
    const spaceBelow = viewport.h - (rect.y + rect.height)
    const spaceAbove = rect.y
    const idealLeft = rect.x + rect.width / 2 - cardWidth / 2
    const clampedLeft = Math.min(
      viewport.w - cardWidth - VIEWPORT_MARGIN,
      Math.max(VIEWPORT_MARGIN, idealLeft),
    )

    if (spaceBelow >= estimatedCardHeight + 20) {
      cardStyle = {
        width: cardWidth,
        left: clampedLeft,
        top: rect.y + rect.height + 14,
      }
    } else if (spaceAbove >= estimatedCardHeight + 20) {
      cardStyle = {
        width: cardWidth,
        left: clampedLeft,
        top: Math.max(VIEWPORT_MARGIN, rect.y - estimatedCardHeight - 14),
      }
    } else {
      cardStyle = {
        width: cardWidth,
        left: Math.max(VIEWPORT_MARGIN, (viewport.w - cardWidth) / 2),
        bottom: VIEWPORT_MARGIN + 8,
      }
    }
  }

  const springTransition = prefersReducedMotion
    ? { duration: 0.12 }
    : { type: 'spring' as const, stiffness: 320, damping: 32, mass: 0.85 }

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="ila-guided-tour"
          role="dialog"
          aria-modal="true"
          aria-label={`Panduan ILA Platform: ${step.title}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[80]"
        >
          {/* Lapisan backdrop gelap dengan lubang spotlight (tidak menutup saat tap luar agar aman di HP) */}
          <svg
            aria-hidden="true"
            className="pointer-events-auto fixed inset-0 h-full w-full"
          >
            <defs>
              <mask id="ila-tour-spotlight-mask">
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                {rect && (
                  <motion.rect
                    rx={14}
                    ry={14}
                    fill="black"
                    initial={false}
                    animate={{
                      x: rect.x,
                      y: rect.y,
                      width: rect.width,
                      height: rect.height,
                    }}
                    transition={springTransition}
                  />
                )}
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100%"
              height="100%"
              fill="rgba(9, 9, 11, 0.62)"
              mask="url(#ila-tour-spotlight-mask)"
            />
          </svg>

          {/* Ring sorotan halus di sekeliling target */}
          {rect && (
            <motion.div
              aria-hidden="true"
              initial={false}
              animate={{
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
              }}
              transition={springTransition}
              className="pointer-events-none fixed left-0 top-0 rounded-[14px] ring-2 ring-foreground/80 shadow-[0_0_0_4px_rgba(255,255,255,0.16)] dark:ring-white/85"
            />
          )}

          {/* Kartu Tooltip Tour */}
          <motion.div
            key={step.id}
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 10, scale: 0.97 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, y: 0, scale: 1 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 6, scale: 0.98 }
            }
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            style={cardStyle}
            className="fixed z-10 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-border bg-card text-card-foreground shadow-2xl"
          >
            {/* Header langkah & tombol tutup */}
            <div className="flex items-center justify-between gap-2 border-b border-border/80 bg-secondary/35 px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="truncate rounded-md border border-border bg-background/80 px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                  {step.section}
                </span>
                <span className="shrink-0 text-[11px] font-semibold tabular-nums tracking-wide text-muted-foreground">
                  {stepIndex + 1} / {totalSteps}
                </span>
              </div>
              <button
                type="button"
                onClick={onSkip}
                aria-label="Lewati panduan"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Konten langkah */}
            <div className="space-y-2.5 px-4 py-3.5">
              <h3 className="text-[15px] font-bold tracking-tight text-foreground">
                {step.title}
              </h3>
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                {step.description}
              </p>
              {step.points && step.points.length > 0 && (
                <ul className="space-y-1.5 rounded-xl border border-border/70 bg-secondary/25 px-3 py-2.5">
                  {step.points.map((point) => (
                    <li
                      key={point}
                      className="flex items-start gap-2 text-[11.5px] leading-relaxed text-foreground/90"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full bg-foreground/70"
                      />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              )}
              {step.hint && (
                <p className="text-[11px] font-medium text-muted-foreground/85">{step.hint}</p>
              )}
            </div>

            {/* Indikator progres titik + tombol navigasi */}
            <div className="flex items-center justify-between gap-2 border-t border-border/80 bg-secondary/20 px-4 py-3">
              <div className="flex items-center gap-1" aria-hidden="true">
                {Array.from({ length: totalSteps }).map((_, idx) => (
                  <span
                    key={idx}
                    className={
                      idx === stepIndex
                        ? 'h-1.5 w-4 rounded-full bg-foreground transition-all duration-200'
                        : idx < stepIndex
                          ? 'h-1.5 w-1.5 rounded-full bg-foreground/50 transition-all duration-200'
                          : 'h-1.5 w-1.5 rounded-full bg-muted-foreground/30 transition-all duration-200'
                    }
                  />
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                {!isLast && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onSkip}
                    className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    Lewati
                  </Button>
                )}
                {!isFirst && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onPrev}
                    className="h-8 gap-1 px-2.5 text-xs"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Kembali
                  </Button>
                )}

                <Button
                  type="button"
                  size="sm"
                  onClick={onNext}
                  className="h-8 gap-1 px-3 text-xs font-semibold"
                >
                  {isLast ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Selesai
                    </>
                  ) : isFirst ? (
                    <>
                      Mulai Tour
                      <ArrowRight className="h-3.5 w-3.5" />
                    </>
                  ) : (
                    <>
                      Lanjut
                      <ArrowRight className="h-3.5 w-3.5" />
                    </>
                  )}
                </Button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
