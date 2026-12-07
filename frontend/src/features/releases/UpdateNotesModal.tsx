import { Link } from 'react-router-dom'
import { ArrowRight, Sparkles } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import { LATEST_RELEASE, RELEASES, type ReleaseTag } from './releases'

const TAG_META: Record<ReleaseTag, { label: string; className: string }> = {
  new: {
    label: 'New',
    className:
      'border-emerald-500/25 bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
  },
  improved: {
    label: 'Improved',
    className: 'border-sky-500/25 bg-sky-500/12 text-sky-700 dark:text-sky-400',
  },
  fixed: {
    label: 'Fixed',
    className: 'border-amber-500/25 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
}

type UpdateNotesModalProps = {
  open: boolean
  onClose: () => void
}

/**
 * UpdateNotesModal menampilkan riwayat pembaruan produk yang ditulis
 * ringkas untuk trader. Header dan footer terkunci agar hanya area catatan
 * yang bergulir di desktop, tablet, maupun mobile.
 */
export function UpdateNotesModal({ open, onClose }: UpdateNotesModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="2xl"
      className="flex h-[88dvh] flex-col overflow-hidden p-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:h-[600px] sm:max-h-[84vh] sm:p-6"
      bodyClassName="flex min-h-0 flex-1 flex-col space-y-0"
      title={
        <span className="inline-flex items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-foreground">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span>Update Notes</span>
        </span>
      }
      description="Ringkasan fitur baru dan peningkatan terbaru di Rekavia."
    >
      {/* Area scroll utama: hanya daftar rilis yang ikut scroll */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
        <ol className="space-y-6 pb-2">
          {RELEASES.map((release, index) => {
            const isLatest = index === 0
            return (
              <li
                key={release.version}
                className={cn(
                  index > 0 && 'border-t border-border/70 pt-6',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md border border-border bg-secondary/70 px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-foreground">
                      v{release.version}
                    </span>
                    <span className="text-xs text-muted-foreground">{release.date}</span>
                  </div>
                  {isLatest && (
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Latest
                    </span>
                  )}
                </div>

                <p className="mt-2.5 text-[13.5px] font-semibold leading-snug text-foreground sm:text-sm">
                  {release.headline}
                </p>

                <ul className="mt-3.5 space-y-2.5">
                  {release.items.map((item) => {
                    const meta = TAG_META[item.tag]
                    return (
                      <li
                        key={`${release.version}-${item.title}`}
                        className="rounded-xl border border-border/75 bg-secondary/25 px-3.5 py-3 sm:px-4"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide',
                              meta.className,
                            )}
                          >
                            {meta.label}
                          </span>
                          <h3 className="text-[13px] font-semibold leading-snug text-foreground">
                            {item.title}
                          </h3>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground sm:text-[12.5px]">
                          {item.detail}
                        </p>
                      </li>
                    )
                  })}
                </ul>

                {release.cta && (
                  <div className="mt-3.5">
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
          {LATEST_RELEASE ? `Rekavia v${LATEST_RELEASE.version}` : 'Rekavia'}
        </span>
        <Button type="button" size="sm" onClick={onClose} className="h-9 px-4 text-xs sm:h-8">
          Mengerti
        </Button>
      </div>
    </Modal>
  )
}
