import { Suspense, useId, useMemo, type KeyboardEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  EmptyState,
  PageHeader,
  PageHeaderCompactProvider,
  Skeleton,
} from '@/components/ui'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import { cn } from '@/lib/utils'

export type AdminHubTab = {
  id: string
  label: string
  /** Permission minimum untuk membuka tab; kosong berarti selalu tampil. */
  permission?: string
  render: () => ReactNode
}

type AdminTabbedHubProps = {
  title: string
  description: string
  tabs: AdminHubTab[]
}

/**
 * AdminTabbedHub menyatukan beberapa halaman admin serumpun ke dalam satu
 * permukaan bertab WAI-ARIA yang konsisten (URL `?tab=` sinkron + filter RBAC per tab).
 *
 * Halaman anak dibungkus PageHeaderCompactProvider agar tidak muncul dua judul H1
 * sekaligus, sementara tombol aksi tab tetap tampil rapi di bawah tab strip.
 */
export function AdminTabbedHub({ title, description, tabs }: AdminTabbedHubProps) {
  const baseId = useId()
  const { can } = usePermissions()
  const [searchParams, setSearchParams] = useSearchParams()

  const allowedTabs = useMemo(
    () => tabs.filter((tab) => can(tab.permission)),
    [can, tabs],
  )

  const requested = searchParams.get('tab')
  const defaultTab = allowedTabs[0]
  const activeTab =
    allowedTabs.find((tab) => tab.id === requested) ?? defaultTab ?? null

  const selectTab = (tabId: string) => {
    const next = new URLSearchParams(searchParams)
    if (defaultTab && tabId === defaultTab.id) {
      next.delete('tab')
    } else {
      next.set('tab', tabId)
    }
    setSearchParams(next, { replace: true })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (allowedTabs.length < 2) return
    let nextIndex = -1
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % allowedTabs.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + allowedTabs.length) % allowedTabs.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = allowedTabs.length - 1
    if (nextIndex === -1) return
    event.preventDefault()
    const target = allowedTabs[nextIndex]
    if (!target) return
    selectTab(target.id)
    document.getElementById(`${baseId}-tab-${target.id}`)?.focus()
  }

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <PageHeader title={title} description={description} />
      {!activeTab ? (
        <EmptyState
          title="Akses tidak tersedia"
          description="Peran Anda belum memiliki izin untuk membuka bagian ini."
        />
      ) : (
        <>
          {allowedTabs.length > 1 && (
            <div
              role="tablist"
              aria-label={`Bagian ${title}`}
              className="-mx-1 flex items-center gap-1 overflow-x-auto overflow-y-hidden scrollbar-none px-1 shadow-[inset_0_-1px_0_hsl(var(--border))]"
            >
              {allowedTabs.map((tab, index) => {
                const selected = tab.id === activeTab.id
                return (
                  <button
                    key={tab.id}
                    id={`${baseId}-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    tabIndex={selected ? 0 : -1}
                    aria-selected={selected}
                    aria-controls={`${baseId}-panel-${tab.id}`}
                    onClick={() => selectTab(tab.id)}
                    onKeyDown={(e) => handleKeyDown(e, index)}
                    className={cn(
                      'relative inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap border-b-2 px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-[13px]',
                      selected
                        ? 'border-foreground text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>
          )}
          <div
            id={`${baseId}-panel-${activeTab.id}`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-${activeTab.id}`}
          >
            <PageHeaderCompactProvider>
              <Suspense fallback={<Skeleton className="h-48 w-full rounded-xl" />}>
                <div className="flex flex-col gap-4 sm:gap-5">{activeTab.render()}</div>
              </Suspense>
            </PageHeaderCompactProvider>
          </div>
        </>
      )}
    </div>
  )
}
