import { Link } from 'react-router-dom'
import { ArrowRight, Info } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import { LATEST_RELEASE, RELEASES, type ReleaseTag } from './releases'

const TAG_META: Record<ReleaseTag, { label: string; className: string }> = {
  new: {
    label: 'New',
    className:
      'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  },
  improved: {
    label: 'Improved',
    className: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400',
  },
  fixed: {
    label: 'Fixed',
    className: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
}

type UpdateNotesModalProps = {
  open: boolean
  onClose: () => void
}

/**
 * UpdateNotesModal menampilkan riwayat pembaruan produk dalam format editorial
 * datar tanpa kotak berlapis. Header dan footer terkunci agar hanya area catatan
 * yang bergulir di desktop, tablet, maupun mobile.
 */
export function UpdateNotesModal({ open, onClose }: UpdateNotesModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="2xl"
      className="flex h-[88dvh] flex-col overflow-hidden p-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:h-[580px] sm:max-h-[84vh] sm:p-6"
      bodyClassName="flex min-h-0 flex-1 flex-col space-y-0"
      title={
        <span className="inline-flex items-center gap-2">
          <Info className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>Update Notes</span>
        </span>
      }
      description="Ringkasan fitur baru dan peningkatan terbaru di ILA Platform."
    >
      {/* Area scroll utama: hanya daftar rilis yang ikut scroll */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
        <ol className="divide-y divide-border/70">
          {RELEASES.map((release, index) => {
            const isLatest = index === 0
            return (
              <li
                key={release.version}
                className={cn(index === 0 ? 'pb-6' : 'py-6')}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs font-bold tabular-nums text-foreground">
                      v{release.version}
                    </span>
                    <span className="text-border" aria-hidden="true">
                      /
                    </span>
                    <span className="text-xs text-muted-foreground">{release.date}</span>
                  </div>
                  {isLatest && (
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Latest
                    </span>
                  )}
                </div>

                <p className="mt-2 text-sm font-semibold leading-snug text-foreground">
                  {release.headline}
                </p>

                <ul className="mt-4 space-y-3.5">
                  {release.items.map((item) => {
                    const meta = TAG_META[item.tag]
                    return (
                      <li
                        key={`${release.version}-${item.title}`}
                        className="grid gap-1 sm:grid-cols-[72px_minmax(0,1fr)] sm:items-baseline sm:gap-3"
                      >
                        <div>
                          <span
                            className={cn(
                              'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide',
                              meta.className,
                            )}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-[13px] font-semibold leading-snug text-foreground">
                            {item.title}
                          </h3>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground sm:text-[12.5px]">
                            {item.detail}
                          </p>
                        </div>
                      </li>
                    )
                  })}
                </ul>

                {release.cta && (
                  <div className="mt-4 sm:pl-[84px]">
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="h-9 w-full justify-center gap-1.5 text-xs sm:h-8 sm:w-auto"
                    >
                      <Link to={release.cta.to} onClick={onClose}>
                        <span>{release.cta.label}</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      </div>

      {/* Footer terkunci di bawah */}
      <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-border pt-3">
        <span className="font-mono text-[11px] text-muted-foreground">
          {LATEST_RELEASE ? `ILA Platform v${LATEST_RELEASE.version}` : 'ILA Platform'}
        </span>
        <Button type="button" size="sm" onClick={onClose} className="h-9 px-4 text-xs sm:h-8">
          Mengerti
        </Button>
      </div>
    </Modal>
  )
}
