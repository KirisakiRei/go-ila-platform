import { useId, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type AdminTabItem<T extends string = string> = {
  id: T
  label: string
  badge?: ReactNode
}

type AdminTabsProps<T extends string> = {
  tabs: AdminTabItem<T>[]
  activeTab: T
  onChange: (id: T) => void
  ariaLabel?: string
  children: ReactNode
  className?: string
}

/**
 * AdminTabs menyediakan kontrol tab WAI-ARIA tunggal yang konsisten untuk halaman
 * admin (AdminPairsPage, AdminInvitesPage, dll.) lengkap dengan navigasi keyboard
 * ArrowLeft/ArrowRight/Home/End, roving tabIndex, dan touch target >= 44px.
 */
export function AdminTabs<T extends string>({
  tabs,
  activeTab,
  onChange,
  ariaLabel = 'Tab halaman',
  children,
  className,
}: AdminTabsProps<T>) {
  const baseId = useId()
  const refs = useRef<Array<HTMLButtonElement | null>>([])

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (tabs.length <= 1) return
    let nextIdx: number | null = null
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') nextIdx = 0
    else if (event.key === 'End') nextIdx = tabs.length - 1
    if (nextIdx === null) return
    event.preventDefault()
    const target = tabs[nextIdx]
    if (!target) return
    onChange(target.id)
    refs.current[nextIdx]?.focus()
  }

  return (
    <div className={cn('space-y-4', className)}>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="flex flex-wrap items-center gap-1 overflow-y-hidden scrollbar-none shadow-[inset_0_-1px_0_hsl(var(--border))]"
      >
        {tabs.map((tab, idx) => {
          const active = tab.id === activeTab
          const tabId = `${baseId}-tab-${tab.id}`
          const panelId = `${baseId}-panel-${tab.id}`
          return (
            <button
              key={tab.id}
              ref={(el) => {
                refs.current[idx] = el
              }}
              id={tabId}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={panelId}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(e) => onKeyDown(e, idx)}
              className={cn(
                'inline-flex min-h-[44px] items-center gap-2 border-b-2 px-3.5 py-2.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
              )}
            >
              <span>{tab.label}</span>
              {tab.badge}
            </button>
          )
        })}
      </div>

      <div
        id={`${baseId}-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeTab}`}
        className="space-y-4 focus:outline-none"
      >
        {children}
      </div>
    </div>
  )
}
