import { Suspense, useMemo, type ReactNode } from 'react'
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
 * permukaan bertab yang konsisten (URL `?tab=` sinkron + filter RBAC per tab).
 *
 * Halaman anak tetap dibungkus PageHeaderCompactProvider agar tidak muncul
 * dua judul H1 sekaligus, sementara tombol aksi (seperti "+ Buat Kupon") tetap
 * tampil di sub-header konten tab.
 */
export function AdminTabbedHub({ title, description, tabs }: AdminTabbedHubProps) {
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
              className="-mx-1 flex items-center gap-1 overflow-x-auto border-b border-border px-1"
            >
              {allowedTabs.map((tab) => {
                const selected = tab.id === activeTab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => selectTab(tab.id)}
                    className={cn(
                      'relative -mb-px inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap border-b-2 px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-[13px]',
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

          <PageHeaderCompactProvider>
            <Suspense fallback={<Skeleton className="h-48 w-full rounded-xl" />}>
              <div className="flex flex-col gap-4 sm:gap-5">{activeTab.render()}</div>
            </Suspense>
          </PageHeaderCompactProvider>
        </>
      )}
    </div>
  )
}
