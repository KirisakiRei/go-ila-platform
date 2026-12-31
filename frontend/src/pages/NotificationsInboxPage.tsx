import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Bell, BellRing, CheckCheck, Settings, TrendingDown, TrendingUp, X } from 'lucide-react'
import { Button, Skeleton } from '@/components/ui'
import {
  formatRelativeTime,
  useTradeNotifications,
  type TradeNotifItem,
} from '@/features/notifications/useTradeNotifications'
import { useApplyUserDashboardTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]

type NotifFilter = 'all' | 'SIGNAL_READY' | 'OPEN' | 'CLOSED_TP' | 'CLOSED_SL'

const FILTER_OPTIONS: ReadonlyArray<{ id: NotifFilter; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'SIGNAL_READY', label: 'Siap Entry' },
  { id: 'CLOSED_TP', label: 'Profit' },
  { id: 'CLOSED_SL', label: 'Stop Loss' },
  { id: 'OPEN', label: 'Eksekusi' },
]

/**
 * NotificationsInboxPage adalah halaman penuh bergaya editorial untuk seluruh
 * notifikasi aktivitas trading: tombol tutup di kiri atas dan tombol pengaturan
 * notifikasi (gear) di kanan atas.
 */
export default function NotificationsInboxPage() {
  useApplyUserDashboardTheme()
  const navigate = useNavigate()
  const reduceMotion = useReducedMotion()
  const [filter, setFilter] = useState<NotifFilter>('all')
  const { items, hasUnread, isLoading, dismissKeys, clearAll } = useTradeNotifications(50)

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items
    return items.filter((item) => item.kind === filter)
  }, [items, filter])

  const handleClose = () => {
    if (window.history.length > 1) {
      navigate(-1)
      return
    }
    navigate('/dashboard', { replace: true })
  }

  const handleOpenItem = (item: TradeNotifItem) => {
    dismissKeys([item.eventKey])
    navigate(item.targetUrl)
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {/* Sticky Editorial Top Bar: Kiri Close (X), Tengah Judul, Kanan Gear Pengaturan */}
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2 px-3.5 sm:px-6">
          <button
            type="button"
            onClick={handleClose}
            aria-label="Tutup halaman notifikasi"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-foreground transition-[transform,background-color] duration-150 ease-out hover:bg-secondary/70 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[15px] font-bold tracking-tight text-foreground">
              Notifikasi
            </h1>
            {hasUnread && (
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {items.length}
              </span>
            )}
          </div>

          <Link
            to="/pengaturan/notifikasi"
            aria-label="Pengaturan notifikasi"
            title="Pengaturan notifikasi"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-foreground transition-[transform,background-color] duration-150 ease-out hover:bg-secondary/70 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Settings className="h-5 w-5" aria-hidden="true" />
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-5 sm:px-6">
        {/* Sub-header editorial + Filter & Bersihkan */}
        <div className="flex flex-wrap items-end justify-between gap-3 pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
              Aktivitas 7 Hari Terakhir
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {hasUnread
                ? `${items.length} pembaruan sinyal & posisi menunggu dilihat.`
                : 'Semua pembaruan sinyal & posisi sudah terbaca.'}
            </p>
          </div>

          {hasUnread && (
            <button
              type="button"
              onClick={clearAll}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border/80 bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 hover:bg-secondary active:scale-[0.97]"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Bersihkan semua
            </button>
          )}
        </div>

        {/* Filter Chips Ringkas */}
        {hasUnread && (
          <div className="mb-4 flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.id
              const count =
                opt.id === 'all' ? items.length : items.filter((i) => i.kind === opt.id).length
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  className={cn(
                    'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97]',
                    active
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>{opt.label}</span>
                  <span
                    className={cn(
                      'font-mono text-[10.5px] tabular-nums',
                      active ? 'opacity-80' : 'opacity-65',
                    )}
                  >
                    {count}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        {/* Daftar Notifikasi Editorial */}
        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <Skeleton key={n} className="h-20 w-full rounded-2xl" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/50 px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-secondary/70 text-muted-foreground">
              <Bell className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-base font-bold tracking-tight text-foreground">
              {hasUnread ? 'Tidak ada notifikasi di kategori ini' : 'Semua sudah rapi'}
            </h2>
            <p className="mt-1 max-w-[30ch] text-xs leading-relaxed text-muted-foreground">
              {hasUnread
                ? 'Coba pilih kategori lain untuk melihat pembaruan aktivitas trading Anda.'
                : 'Sinyal siap entry, eksekusi order, pencapaian Take Profit, dan Stop Loss terbaru akan tampil di halaman ini.'}
            </p>
            {hasUnread ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setFilter('all')}
                className="mt-4 h-10 px-4 text-xs"
              >
                Lihat semua notifikasi
              </Button>
            ) : (
              <Button asChild size="sm" variant="outline" className="mt-4 h-10 gap-1.5 px-4 text-xs">
                <Link to="/pengaturan/notifikasi">
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  Atur Saluran Notifikasi
                </Link>
              </Button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border bg-card">
            <AnimatePresence initial={false}>
              {filteredItems.map((item) => {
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
                    transition={{ duration: 0.16, ease: EASE_OUT }}
                    className={cn(
                      'relative flex items-start gap-3 px-4 py-4 transition-colors hover:bg-secondary/35 active:bg-secondary/50',
                      isSignal && 'bg-amber-500/[0.04]',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenItem(item)}
                      className="flex min-w-0 flex-1 items-start gap-3 pr-10 text-left focus-visible:outline-none"
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                          tone,
                        )}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold tracking-tight text-foreground">
                            {item.symbol}
                          </span>
                          {isSignal && strategyLabel && (
                            <span className="rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-muted-foreground">
                              {strategyLabel}
                            </span>
                          )}
                          {!isSignal && item.cycle && (
                            <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                              {item.cycle}
                            </span>
                          )}
                          <span className="text-[11px] text-muted-foreground">
                            · {formatRelativeTime(item.occurredAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-semibold text-foreground/95">
                          {item.title}
                        </p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                          {item.detail}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        dismissKeys([item.eventKey])
                      }}
                      aria-label={`Tutup notifikasi ${item.symbol}`}
                      title="Tutup"
                      className="absolute right-2.5 top-3 flex h-9 w-9 items-center justify-center rounded-xl text-muted-foreground/80 transition-colors hover:bg-secondary hover:text-foreground active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </motion.li>
                )
              })}
            </AnimatePresence>
          </ul>
        )}
      </main>
    </div>
  )
}
