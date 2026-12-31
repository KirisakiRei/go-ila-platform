import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion, useDragControls, useReducedMotion } from 'framer-motion'
import { Bell, BellRing, CheckCheck, Settings, TrendingDown, TrendingUp, X } from 'lucide-react'
import {
  formatRelativeTime,
  useTradeNotifications,
  type TradeNotifItem,
} from '@/features/notifications/useTradeNotifications'
import { cn } from '@/lib/utils'

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]

export function NotificationBell({
  className,
  presentation = 'popover',
}: {
  className?: string
  presentation?: 'popover' | 'sheet' | 'page'
}) {
  const navigate = useNavigate()
  const reduceMotion = useReducedMotion()
  const dragControls = useDragControls()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const isSheet = presentation === 'sheet'
  const isPage = presentation === 'page'

  const { items, readySignalCount, hasUnread, dismissKeys, clearAll } = useTradeNotifications()

  useEffect(() => {
    if (!open || isPage) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)

    if (isSheet) {
      const prevOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => {
        window.removeEventListener('keydown', onKeyDown)
        document.body.style.overflow = prevOverflow
      }
    }

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, isSheet, isPage])

  const handleOpenItem = (item: TradeNotifItem) => {
    dismissKeys([item.eventKey])
    setOpen(false)
    navigate(item.targetUrl)
  }

  const handleDismissOne = (event: React.MouseEvent, eventKey: string) => {
    event.stopPropagation()
    dismissKeys([eventKey])
  }

  const handleClearAll = () => {
    clearAll()
  }

  const renderListBody = (sheetMode: boolean) =>
    items.length === 0 ? (
      <div
        className={cn(
          'flex flex-col items-center justify-center gap-1.5 px-4 text-center',
          sheetMode ? 'py-10 pb-[calc(2.5rem+env(safe-area-inset-bottom))]' : 'py-8',
        )}
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary/70 text-muted-foreground">
          <Bell className="h-4 w-4" aria-hidden="true" />
        </span>
        <p className={cn('font-medium text-foreground', sheetMode ? 'text-sm' : 'text-xs')}>
          Tidak ada notifikasi baru
        </p>
        <p className={cn('max-w-[26ch] text-muted-foreground', sheetMode ? 'text-xs' : 'text-[11px]')}>
          Sinyal siap entry, eksekusi order, TP, dan SL terbaru akan muncul di sini.
        </p>
      </div>
    ) : (
      <ul
        className={cn(
          'divide-y divide-border/70 overflow-y-auto overscroll-contain',
          sheetMode ? 'flex-1 pb-[calc(1rem+env(safe-area-inset-bottom))]' : 'max-h-80',
        )}
      >
        <AnimatePresence initial={false}>
          {items.map((item) => {
            const isSignal = item.kind === 'SIGNAL_READY'
            const tone = isSignal
              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
              : item.kind === 'CLOSED_TP'
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                : item.kind === 'CLOSED_SL'
                  ? 'bg-rose-500/12 text-rose-700 dark:text-rose-400'
                  : 'bg-sky-500/12 text-sky-700 dark:text-sky-400'
            const Icon = isSignal ? BellRing : item.direction === 'BUY' ? TrendingUp : TrendingDown
            const strategyLabel =
              item.strategyVersion === 'ila-3.0'
                ? 'ILA 3.0'
                : item.strategyVersion === 'ila-2.0'
                  ? 'ILA 2.0'
                  : null

            return (
              <motion.li
                key={item.eventKey}
                layout={!reduceMotion}
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.15, ease: EASE_OUT }}
                className={cn(
                  'group relative flex items-start gap-2.5 transition-colors hover:bg-secondary/45 active:bg-secondary/60',
                  isSignal && 'bg-amber-500/[0.04]',
                  sheetMode ? 'px-4 py-3.5' : 'px-3.5 py-2.5',
                )}
              >
                <button
                  type="button"
                  onClick={() => handleOpenItem(item)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 text-left focus-visible:outline-none"
                >
                  <span
                    className={cn(
                      'mt-0.5 flex shrink-0 items-center justify-center rounded-lg',
                      sheetMode ? 'h-8 w-8' : 'h-7 w-7',
                      tone,
                    )}
                  >
                    <Icon className={sheetMode ? 'h-4 w-4' : 'h-3.5 w-3.5'} aria-hidden="true" />
                  </span>
                  <div className={cn('min-w-0 flex-1', sheetMode ? 'pr-9' : 'pr-5')}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'truncate font-semibold text-foreground',
                          sheetMode ? 'text-[13px]' : 'text-xs',
                        )}
                      >
                        {item.symbol}
                      </span>
                      {isSignal && strategyLabel && (
                        <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                          {strategyLabel}
                        </span>
                      )}
                      {!isSignal && item.cycle && (
                        <span
                          className={cn(
                            'shrink-0 text-muted-foreground',
                            sheetMode ? 'text-[11px]' : 'text-[10.5px]',
                          )}
                        >
                          ({item.cycle})
                        </span>
                      )}
                    </div>
                    <p
                      className={cn(
                        'font-medium text-foreground/90',
                        sheetMode ? 'text-xs' : 'text-[11px]',
                      )}
                    >
                      {item.title}
                    </p>
                    <div
                      className={cn(
                        'mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted-foreground',
                        sheetMode ? 'text-[11px]' : 'text-[10.5px]',
                      )}
                    >
                      <span className="tabular-nums">{item.detail}</span>
                      <span>·</span>
                      <span>{formatRelativeTime(item.occurredAt)}</span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => handleDismissOne(e, item.eventKey)}
                  aria-label={`Tutup notifikasi ${item.symbol}`}
                  title="Tutup"
                  className={cn(
                    'absolute flex items-center justify-center rounded-lg text-muted-foreground/80 transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    sheetMode ? 'right-2 top-2 h-10 w-10' : 'right-2.5 top-2.5 h-6 w-6 rounded-md',
                  )}
                >
                  <X className={sheetMode ? 'h-4 w-4' : 'h-3.5 w-3.5'} aria-hidden="true" />
                </button>
              </motion.li>
            )
          })}
        </AnimatePresence>
      </ul>
    )

  const sheetPortal =
    isSheet && typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                key="notif-mobile-sheet"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: EASE_OUT }}
                className="fixed inset-0 z-50 flex items-end justify-center lg:hidden"
              >
                <div
                  aria-hidden="true"
                  onClick={() => setOpen(false)}
                  className="fixed inset-0 bg-black/50 backdrop-blur-sm"
                />

                <motion.div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Daftar notifikasi posisi"
                  drag={reduceMotion ? false : 'y'}
                  dragControls={dragControls}
                  dragListener={false}
                  dragConstraints={{ top: 0 }}
                  dragElastic={{ top: 0.05, bottom: 0.35 }}
                  onDragEnd={(_, info) => {
                    if (info.offset.y > 90 || info.velocity.y > 500) {
                      setOpen(false)
                    }
                  }}
                  initial={reduceMotion ? { opacity: 0 } : { y: '100%' }}
                  animate={reduceMotion ? { opacity: 1 } : { y: 0 }}
                  exit={reduceMotion ? { opacity: 0 } : { y: '100%' }}
                  transition={{ duration: 0.2, ease: EASE_OUT }}
                  className="relative z-10 flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-border bg-card shadow-2xl"
                >
                  <div
                    onPointerDown={(e) => {
                      if (!reduceMotion) dragControls.start(e)
                    }}
                    className="flex w-full cursor-grab touch-none justify-center pt-3 pb-2 active:cursor-grabbing"
                  >
                    <div className="h-1.5 w-10 rounded-full bg-muted-foreground/30" />
                  </div>
                  <div className="flex items-center justify-between gap-2 border-b border-border px-4 pb-3 pt-0.5">
                    <div
                      onPointerDown={(e) => {
                        if (!reduceMotion) dragControls.start(e)
                      }}
                      className="flex min-w-0 flex-1 touch-none select-none items-center gap-2"
                    >
                      <span className="text-sm font-bold tracking-tight text-foreground">
                        Notifikasi
                      </span>
                      {hasUnread && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {items.length}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {hasUnread && (
                        <button
                          type="button"
                          onClick={handleClearAll}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.97]"
                        >
                          <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          Bersihkan
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Tutup notifikasi"
                        onClick={() => setOpen(false)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground transition-colors hover:bg-secondary/80 hover:text-foreground active:scale-[0.96]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {renderListBody(true)}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )
      : null

  return (
    <div ref={containerRef} data-tour="header-notifications" className="relative">
      <button
        type="button"
        onClick={() => {
          if (isPage) {
            navigate('/notifikasi')
            return
          }
          setOpen((prev) => !prev)
        }}
        aria-label={
          readySignalCount > 0
            ? `Notifikasi (${readySignalCount} sinyal siap entry, ${items.length} total)`
            : hasUnread
              ? `Notifikasi (${items.length} belum dibaca)`
              : 'Notifikasi'
        }
        aria-expanded={isPage ? undefined : open}
        aria-haspopup={isPage ? undefined : 'dialog'}
        title={readySignalCount > 0 ? `${readySignalCount} sinyal siap entry` : 'Notifikasi'}
        className={cn(
          'relative flex h-8 w-8 items-center justify-center rounded-md border border-border/80 bg-card/60 text-muted-foreground transition-[transform,background-color,color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          readySignalCount > 0 && 'border-amber-500/50 text-amber-600 dark:text-amber-400',
          !isPage && open && 'bg-secondary text-foreground',
          className,
        )}
      >
        {readySignalCount > 0 ? (
          <BellRing className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Bell className="h-4 w-4" aria-hidden="true" />
        )}
        {readySignalCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[10px] font-bold leading-none text-white tabular-nums ring-2 ring-card"
          >
            {readySignalCount > 9 ? '9+' : readySignalCount}
          </span>
        ) : (
          hasUnread && (
            <span
              aria-hidden="true"
              className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-card"
            />
          )
        )}
      </button>

      {!isSheet && !isPage && (
        <AnimatePresence>
          {open && (
            <motion.div
              role="dialog"
              aria-label="Daftar notifikasi posisi"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -2 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              style={{ transformOrigin: 'top right' }}
              className="absolute right-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-card shadow-xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-foreground">Notifikasi</span>
                  {hasUnread && (
                    <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                      {items.length}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {hasUnread && (
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.97]"
                    >
                      <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Bersihkan
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Pengaturan notifikasi"
                    title="Pengaturan notifikasi"
                    onClick={() => {
                      setOpen(false)
                      navigate('/pengaturan/notifikasi')
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.97]"
                  >
                    <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {renderListBody(false)}
            </motion.div>
          )}
        </AnimatePresence>
      )}

      {sheetPortal}
    </div>
  )
}
