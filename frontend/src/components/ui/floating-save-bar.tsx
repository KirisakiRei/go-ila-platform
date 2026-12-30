import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Save } from 'lucide-react'
import { Button } from './button'
import { cn } from '@/lib/utils'

export type FloatingSaveBarProps = {
  /** Tampilkan bar hanya saat ada perubahan yang belum disimpan. */
  open: boolean
  /** Pesan status utama di sisi kiri. Default: "Perubahan belum disimpan". */
  message?: string
  /** Bila diisi, mengganti indikator kuning menjadi pesan galat merah. */
  errorText?: string | null
  /** Label tombol simpan. Default: "Simpan". */
  saveLabel?: string
  /** Label tombol batal (hanya muncul bila `onCancel` diberikan). Default: "Batal". */
  cancelLabel?: string
  /** Handler opsional untuk membatalkan/reset perubahan. */
  onCancel?: () => void
  /** Handler opsional bila dipakai di luar `<form>` (bila kosong, tombol memakai `type="submit"`). */
  onSave?: () => void
  isSaving?: boolean
  saveDisabled?: boolean
  className?: string
}

/**
 * FloatingSaveBar menampilkan bilah aksi mengambang di bagian bawah viewport
 * saat pengguna memiliki draft perubahan yang belum disimpan.
 */
export function FloatingSaveBar({
  open,
  message = 'Perubahan belum disimpan',
  errorText = null,
  saveLabel = 'Simpan',
  cancelLabel = 'Batal',
  onCancel,
  onSave,
  isSaving = false,
  saveDisabled = false,
  className,
}: FloatingSaveBarProps) {
  const reduceMotion = useReducedMotion()
  const hasError = Boolean(errorText)

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="floating-save-bar"
          initial={reduceMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
          transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
          className={cn(
            'sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 mt-5 lg:bottom-4',
            className,
          )}
        >
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/95 px-3 py-2.5 shadow-lg backdrop-blur">
            <div
              className={cn(
                'flex min-w-0 items-center gap-2 text-xs',
                hasError ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              <span
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full',
                  hasError ? 'bg-destructive' : 'bg-amber-500',
                )}
                aria-hidden="true"
              />
              <span className="truncate">{hasError ? errorText : message}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {onCancel && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isSaving}
                  onClick={onCancel}
                  className="text-xs"
                >
                  {cancelLabel}
                </Button>
              )}
              <Button
                type={onSave ? 'button' : 'submit'}
                size="sm"
                isLoading={isSaving}
                disabled={saveDisabled}
                onClick={onSave}
                className="shrink-0 gap-1.5"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {saveLabel}
              </Button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
