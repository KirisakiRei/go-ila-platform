import { createContext, useContext, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

const PageHeaderCompactContext = createContext(false)

/**
 * PageHeaderCompactProvider mengubah PageHeader di dalamnya menjadi sub-header
 * ringkas (tanpa judul H1 duplikat), sambil tetap mempertahankan description
 * dan tombol actions saat halaman di-embed ke dalam tab hub admin.
 */
export function PageHeaderCompactProvider({ children }: { children: ReactNode }) {
  return (
    <PageHeaderCompactContext.Provider value={true}>
      {children}
    </PageHeaderCompactContext.Provider>
  )
}

/**
 * PageHeader menyeragamkan judul halaman: judul, keterangan, dan aksi.
 * Dipakai di semua halaman agar ritme vertikal konsisten.
 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string
  description?: string
  actions?: ReactNode
  className?: string
}) {
  const compact = useContext(PageHeaderCompactContext)

  if (compact) {
    if (!description && !actions) return null
    return (
      <div
        className={cn(
          'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3',
          className,
        )}
      >
        {description ? (
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">{description}</p>
        ) : (
          <span />
        )}
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    )
  }

  return (
    <header
      className={cn(
        'flex flex-col gap-2 border-b border-border pb-3 sm:flex-row sm:items-start sm:justify-between sm:gap-3 sm:pb-4',
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5 sm:gap-1">
        <h1 className="text-base font-semibold tracking-tight sm:text-lg">{title}</h1>
        {description && (
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** Section memisahkan kelompok konten dengan judul kecil yang tenang. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('flex flex-col gap-3', className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
            {title}
          </h2>
          {description && <p className="text-[12px] text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  )
}
