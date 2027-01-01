import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, ExternalLink, Maximize2, X } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert } from '@/components/ui'
import { journalApi } from './api'
import { journalKey } from './hooks'
import { ConfirmButton, ImageDropzone } from './ui'

export interface LightboxImage {
  url: string
  name: string
  openInNewTab?: boolean
}

export function ScreenshotLightbox({
  items,
  index,
  onChangeIndex,
}: {
  items: LightboxImage[]
  index: number | null
  onChangeIndex: (next: number | null) => void
}) {
  const active = index !== null ? items[index] ?? null : null

  useEffect(() => {
    if (index === null || items.length === 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.stopImmediatePropagation()
        onChangeIndex(null)
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        onChangeIndex((index - 1 + items.length) % items.length)
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        onChangeIndex((index + 1) % items.length)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [index, items.length, onChangeIndex])

  if (!active || index === null || typeof document === 'undefined') return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau ${active.name}`}
      className="fixed inset-0 z-[70] m-0 flex flex-col bg-black/90 backdrop-blur-xs"
      onClick={() => onChangeIndex(null)}
    >
      <div
        className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2.5 text-xs">
          <span className="truncate font-medium">{active.name}</span>
          {items.length > 1 && (
            <span className="shrink-0 tabular-nums text-white/60">
              {index + 1} / {items.length}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {active.openInNewTab !== false && (
            <a
              href={active.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/20 bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/20"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Tab baru
            </a>
          )}
          <button
            type="button"
            onClick={() => onChangeIndex(null)}
            aria-label="Tutup pratinjau"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center p-4 sm:p-8">
        {items.length > 1 && (
          <button
            type="button"
            aria-label="Screenshot sebelumnya"
            onClick={(e) => {
              e.stopPropagation()
              onChangeIndex((index - 1 + items.length) % items.length)
            }}
            className="absolute left-3 top-1/2 z-10 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white transition-colors hover:bg-black/80"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        <img
          src={active.url}
          alt={active.name}
          onClick={(e) => e.stopPropagation()}
          className="max-h-[82vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
        />

        {items.length > 1 && (
          <button
            type="button"
            aria-label="Screenshot berikutnya"
            onClick={(e) => {
              e.stopPropagation()
              onChangeIndex((index + 1) % items.length)
            }}
            className="absolute right-3 top-1/2 z-10 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white transition-colors hover:bg-black/80"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}

export function Screenshots({
  entryId,
  readOnly = false,
  compact = false,
  variant = 'default',
}: {
  entryId: string
  readOnly?: boolean
  compact?: boolean
  variant?: 'default' | 'hero'
}) {
  const client = useQueryClient()
  const inputId = useId()
  const key = [...journalKey, 'screenshots', entryId]
  const query = useQuery({ queryKey: key, queryFn: () => journalApi.screenshots(entryId) })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)

  const shots = query.data ?? []
  const safeHeroIndex = shots.length > 0 ? Math.min(activeIndex, shots.length - 1) : 0
  const heroShot = shots[safeHeroIndex] ?? null

  const lightboxItems: LightboxImage[] = shots.map((shot, i) => ({
    url: journalApi.screenshotUrl(entryId, shot.id),
    name: shot.file_name || `Screenshot ${i + 1}`,
    openInNewTab: true,
  }))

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

  const handleFilesRef = useRef(handleFiles)
  useEffect(() => {
    handleFilesRef.current = handleFiles
  })

  useEffect(() => {
    if (readOnly || variant === 'hero') return
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith('image/'),
      )
      if (files.length > 0) {
        void handleFilesRef.current(files)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [readOnly, variant])

  if (variant === 'hero') {
    const heroUrl = heroShot ? journalApi.screenshotUrl(entryId, heroShot.id) : ''
    const heroName = heroShot ? heroShot.file_name || `Screenshot ${safeHeroIndex + 1}` : ''

    return (
      <section className="overflow-hidden rounded-xl border border-border/80 bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-xs font-semibold tracking-tight text-foreground">
              Screenshot chart{shots.length > 0 ? ` (${shots.length})` : ''}
            </h2>
            {heroShot && shots.length > 1 && (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                · {safeHeroIndex + 1}/{shots.length}
              </span>
            )}
          </div>
          {heroShot && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewIndex(safeHeroIndex)}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground transition-[background-color,transform] duration-150 [transition-timing-function:var(--ease-out)] active:scale-[0.97] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-secondary"
              >
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                Layar penuh
              </button>
              <a
                href={heroUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground transition-[background-color,transform] duration-150 [transition-timing-function:var(--ease-out)] active:scale-[0.97] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-secondary"
              >
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                Tab baru
              </a>
            </div>
          )}
        </div>

        {(error || query.error) && (
          <div className="p-4">
            <Alert variant="destructive">{error || query.error?.message}</Alert>
          </div>
        )}

        {query.isLoading && (
          <div
            role="status"
            className="flex h-[280px] items-center justify-center text-xs text-muted-foreground sm:h-[360px]"
          >
            Memuat screenshot…
          </div>
        )}

        {!query.isLoading && !query.error && !shots.length && (
          <div className="flex h-[220px] flex-col items-center justify-center gap-1.5 bg-secondary/15 px-4 text-center sm:h-[260px]">
            <p className="text-sm font-medium text-foreground">Belum ada screenshot chart</p>
            <p className="text-xs text-muted-foreground">
              Klik tombol Edit di atas untuk menambahkan tangkapan layar chart.
            </p>
          </div>
        )}

        {heroShot && (
          <div className="bg-secondary/20">
            <button
              type="button"
              onClick={() => setPreviewIndex(safeHeroIndex)}
              aria-label={`Lihat fullscreen ${heroName}`}
              className="group relative flex w-full cursor-zoom-in items-center justify-center overflow-hidden bg-black/[0.03] dark:bg-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={heroUrl}
                alt={heroName}
                className="max-h-[540px] w-full object-contain"
              />
            </button>

            {shots.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto border-t border-border/80 bg-card px-3 py-2.5">
                {shots.map((shot, i) => {
                  const thumbUrl = journalApi.screenshotUrl(entryId, shot.id)
                  const thumbName = shot.file_name || `Screenshot ${i + 1}`
                  const isCurrent = i === safeHeroIndex
                  return (
                    <button
                      key={shot.id}
                      type="button"
                      onClick={() => setActiveIndex(i)}
                      aria-label={`Pilih ${thumbName}`}
                      aria-pressed={isCurrent}
                      className={`relative h-14 w-24 shrink-0 overflow-hidden rounded-md border transition-[border-color,opacity,transform] duration-150 [transition-timing-function:var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        isCurrent
                          ? 'border-foreground ring-1 ring-foreground'
                          : 'border-border/80 opacity-70 [@media(hover:hover)_and_(pointer:fine)]:hover:opacity-100'
                      }`}
                    >
                      <img
                        src={thumbUrl}
                        alt={thumbName}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

        <ScreenshotLightbox
          items={lightboxItems}
          index={previewIndex}
          onChangeIndex={setPreviewIndex}
        />
      </section>
    )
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
          hint="Bisa pilih beberapa gambar sekaligus atau tempel (Ctrl+V) · otomatis dikompres"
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
        <p className="rounded-lg border border-dashed border-border py-4 text-center text-xs text-muted-foreground">
          Belum ada screenshot terlampir
        </p>
      )}

      {!!shots.length && (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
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
                    className="h-full w-full object-cover transition-transform duration-200 [transition-timing-function:var(--ease-out)] group-hover:scale-[1.03]"
                  />
                  <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
                    <Maximize2 className="h-2.5 w-2.5" aria-hidden="true" />
                    Perbesar
                  </span>
                </button>
                <div className="flex items-center justify-between gap-1.5 px-2 py-1.5">
                  <span className="min-w-0 truncate text-[11px] text-muted-foreground">{name}</span>
                  {!readOnly && (
                    <ConfirmButton
                      label="Hapus"
                      confirmLabel="Yakin?"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      className="h-6 px-1.5 text-[11px]"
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

      <ScreenshotLightbox
        items={lightboxItems}
        index={previewIndex}
        onChangeIndex={setPreviewIndex}
      />
    </section>
  )
}
