import { X } from 'lucide-react'
import { Alert } from '@/components/ui'
import { cn } from '@/lib/utils'

export type AdminNotice = {
  kind: 'success' | 'error' | 'info'
  text: string
}

type AdminNoticeBannerProps = {
  notice: AdminNotice | null
  onDismiss?: () => void
  className?: string
}

/**
 * AdminNoticeBanner menyeragamkan umpan balik status mutasi di seluruh halaman
 * admin dengan semantic variant, live region aksesibel, dan tombol tutup.
 */
export function AdminNoticeBanner({ notice, onDismiss, className }: AdminNoticeBannerProps) {
  if (!notice) return null

  const variant =
    notice.kind === 'error' ? 'destructive' : notice.kind === 'success' ? 'success' : 'info'

  return (
    <div
      role={notice.kind === 'error' ? 'alert' : 'status'}
      aria-live={notice.kind === 'error' ? 'assertive' : 'polite'}
      className={cn('relative', className)}
    >
      <Alert variant={variant} className={onDismiss ? 'pr-10' : undefined}>
        {notice.text}
      </Alert>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup pemberitahuan"
          className="absolute top-1.5 right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-md text-current/70 transition-colors hover:bg-black/5 hover:text-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/10"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
