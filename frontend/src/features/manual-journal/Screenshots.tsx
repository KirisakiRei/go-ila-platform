import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, ExternalLink, Maximize2, X } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert } from '@/components/ui'
import { journalApi } from './api'
import { journalKey } from './hooks'
import { ConfirmButton, ImageDropzone } from './ui'

export function Screenshots({
  entryId,
  readOnly = false,
  compact = false,
}: {
  entryId: string
  readOnly?: boolean
  compact?: boolean
}) {
  const client = useQueryClient()
  const inputId = useId()
  const key = [...journalKey, 'screenshots', entryId]
  const query = useQuery({ queryKey: key, queryFn: () => journalApi.screenshots(entryId) })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)

  const shots = query.data ?? []
  const activeShot = previewIndex !== null ? shots[previewIndex] ?? null : null

  useEffect(() => {
    if (previewIndex === null) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.stopImmediatePropagation()
        setPreviewIndex(null)
      } else if (e.key === 'ArrowLeft' && shots.length > 1) {
        setPreviewIndex((i) => (i === null ? null : (i - 1 + shots.length) % shots.length))
      } else if (e.key === 'ArrowRight' && shots.length > 1) {
        setPreviewIndex((i) => (i === null ? null : (i + 1) % shots.length))
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [previewIndex, shots.length])

  async function handleFiles(files: File[]) {
    if (!files.length || busy || readOnly) return
    setBusy(true)
    setError('')
    const failed: string[] = []
    try {
      for (const file of files) {
        try {
          await journalApi.uploadScreenshot(entryId, file)
        } catch (err) {
          failed.push(err instanceof Error ? `${file.name}: ${err.message}` : file.name)
        }
      }
      await client.invalidateQueries({ queryKey: journalKey })
      if (failed.length) {
        setError(failed[0]!)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={compact ? 'space-y-2.5' : 'space-y-3 border-t border-border pt-4'}>
      <div className="flex items-center justify-between gap-2">
        <h3 className={compact ? 'text-xs font-medium text-muted-foreground' : 'text-sm font-semibold'}>
          Screenshot chart{shots.length > 0 ? ` (${shots.length})` : ''}
        </h3>
      </div>

      {!readOnly && (
        <ImageDropzone
          id={inputId}
          multiple
          busy={busy}
          disabled={readOnly}
          ariaLabel="Unggah gambar chart"
          hint="Privat · otomatis dikompres · PNG, JPG, WebP, GIF"
          onFiles={(files) => void handleFiles(files)}
        />
      )}

      {(error || query.error) && (
        <Alert variant="destructive">{error || query.error?.message}</Alert>
      )}

      {query.isLoading && (
        <p role="status" className="text-xs text-muted-foreground">
          Memuat screenshot…
        </p>
      )}

      {!query.isLoading && !query.error && !shots.length && (
        <p className="rounded-lg border border-dashed border-border py-5 text-center text-xs text-muted-foreground">
          Belum ada screenshot terlampir
        </p>
      )}

      {!!shots.length && (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {shots.map((shot, i) => {
            const url = journalApi.screenshotUrl(entryId, shot.id)
            const name = shot.file_name || `Screenshot ${i + 1}`
            return (
              <li
                key={shot.id}
                className="overflow-hidden rounded-lg border border-border bg-secondary/20"
              >
                <button
                  type="button"
                  onClick={() => setPreviewIndex(i)}
                  aria-label={`Lihat fullscreen ${name}`}
                  className="group relative block aspect-video w-full cursor-zoom-in overflow-hidden bg-secondary/40 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <img
                    src={url}
                    alt={name}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-200 [transition-timing-function:var(--ease-out)] group-hover:scale-[1.02]"
                  />
                  <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-background/85 px-2 py-0.5 text-[10px] font-medium text-foreground backdrop-blur-xs">
                    <Maximize2 className="h-2.5 w-2.5" aria-hidden="true" />
                    Perbesar
                  </span>
                </button>
                <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                  <span className="min-w-0 truncate text-xs text-muted-foreground">{name}</span>
                  {!readOnly && (
                    <ConfirmButton
                      label="Hapus"
                      confirmLabel="Yakin?"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      className="h-7 px-2 text-xs"
                      onConfirm={async () => {
                        setBusy(true)
                        setError('')
                        try {
                          await journalApi.deleteScreenshot(entryId, shot.id)
                          setPreviewIndex(null)
                          await client.invalidateQueries({ queryKey: journalKey })
                        } catch (err) {
                          setError(
                            err instanceof Error ? err.message : 'Gagal menghapus screenshot.',
                          )
                        } finally {
                          setBusy(false)
                        }
                      }}
                    />
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {/* Lightbox Fullscreen Preview */}
      {activeShot &&
        previewIndex !== null &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Pratinjau ${activeShot.file_name || `Screenshot ${previewIndex + 1}`}`}
            className="fixed inset-0 z-[70] m-0 flex flex-col bg-black/90 backdrop-blur-xs"
            onClick={() => setPreviewIndex(null)}
          >
          <div
            className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex min-w-0 items-center gap-2.5 text-xs">
              <span className="truncate font-medium">
                {activeShot.file_name || `Screenshot ${previewIndex + 1}`}
              </span>
              {shots.length > 1 && (
                <span className="shrink-0 tabular-nums text-white/60">
                  {previewIndex + 1} / {shots.length}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <a
                href={journalApi.screenshotUrl(entryId, activeShot.id)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/20 bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/20"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Tab baru
              </a>
              <button
                type="button"
                onClick={() => setPreviewIndex(null)}
                aria-label="Tutup pratinjau"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 items-center justify-center p-4 sm:p-8">
            {shots.length > 1 && (
              <button
                type="button"
                aria-label="Screenshot sebelumnya"
                onClick={(e) => {
                  e.stopPropagation()
                  setPreviewIndex((previewIndex - 1 + shots.length) % shots.length)
                }}
                className="absolute left-3 top-1/2 z-10 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white transition-colors hover:bg-black/80"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}

            <img
              src={journalApi.screenshotUrl(entryId, activeShot.id)}
              alt={activeShot.file_name || `Screenshot ${previewIndex + 1}`}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[82vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
            />

            {shots.length > 1 && (
              <button
                type="button"
                aria-label="Screenshot berikutnya"
                onClick={(e) => {
                  e.stopPropagation()
                  setPreviewIndex((previewIndex + 1) % shots.length)
                }}
                className="absolute right-3 top-1/2 z-10 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white transition-colors hover:bg-black/80"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>,
          document.body,
        )}
    </section>
  )
}
