import { useEffect, useId, useState } from 'react'
import { Alert, Button, Input, Label, Modal } from '@/components/ui'

export type ConfirmModalMode = 'simple' | 'reason' | 'typed'

type ConfirmReasonModalProps = {
  open: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
  title: string
  description?: string
  mode?: ConfirmModalMode
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  minReasonLength?: number
  reasonLabel?: string
  reasonPlaceholder?: string
  /** Kata/email yang wajib diketik ulang pada mode `typed`. Tanpa auto-fill. */
  confirmToken?: string
  confirmTokenLabel?: string
  /** Pada mode `typed`, izinkan meminta alasan tambahan bila diperlukan. */
  requireReasonWithTyped?: boolean
  pending?: boolean
  error?: string | null
}

/**
 * ConfirmReasonModal menggantikan seluruh window.prompt() dan konfirmasi ad-hoc
 * di panel admin dengan 3 level guardrail:
 * - simple: konfirmasi Ya/Batal
 * - reason: wajib mengisi alasan dengan panjang minimum + penghitung karakter
 * - typed: wajib mengetik token konfirmasi secara manual (tanpa auto-fill)
 */
export function ConfirmReasonModal({
  open,
  onClose,
  onConfirm,
  title,
  description,
  mode = 'reason',
  confirmLabel = 'Konfirmasi',
  cancelLabel = 'Batal',
  destructive = false,
  minReasonLength = 5,
  reasonLabel = 'Alasan (dicatat di jejak audit)',
  reasonPlaceholder = 'Jelaskan alasan tindakan ini...',
  confirmToken = '',
  confirmTokenLabel,
  requireReasonWithTyped = false,
  pending = false,
  error = null,
}: ConfirmReasonModalProps) {
  const reasonId = useId()
  const tokenId = useId()
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (open) {
      setReason('')
      setTyped('')
      setTouched(false)
    }
  }, [open])

  const needsReason = mode === 'reason' || (mode === 'typed' && requireReasonWithTyped)
  const trimmedReason = reason.trim()
  const reasonValid = !needsReason || trimmedReason.length >= minReasonLength
  const tokenValid =
    mode !== 'typed' ||
    (confirmToken.length > 0 && typed.trim().toLowerCase() === confirmToken.trim().toLowerCase())
  const canSubmit = !pending && reasonValid && tokenValid

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!canSubmit) return
    onConfirm(trimmedReason)
  }

  return (
    <Modal open={open} onClose={pending ? () => {} : onClose} title={title} description={description}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Alert variant="destructive">{error}</Alert>}

        {needsReason && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={reasonId}>{reasonLabel}</Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {trimmedReason.length}/{minReasonLength} min
              </span>
            </div>
            <textarea
              id={reasonId}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              onBlur={() => setTouched(true)}
              placeholder={reasonPlaceholder}
              aria-invalid={touched && !reasonValid}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px] text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {touched && !reasonValid && (
              <p className="text-xs text-destructive" role="alert">
                Alasan wajib diisi minimal {minReasonLength} karakter.
              </p>
            )}
          </div>
        )}

        {mode === 'typed' && confirmToken && (
          <div className="space-y-1.5">
            <Label htmlFor={tokenId}>
              {confirmTokenLabel ?? (
                <>
                  Ketik <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{confirmToken}</code> untuk melanjutkan
                </>
              )}
            </Label>
            <Input
              id={tokenId}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onBlur={() => setTouched(true)}
              placeholder={confirmToken}
              autoComplete="off"
              aria-invalid={touched && !tokenValid}
            />
            {touched && !tokenValid && (
              <p className="text-xs text-destructive" role="alert">
                Teks konfirmasi harus sama persis dengan {confirmToken}.
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button
            type="submit"
            variant={destructive ? 'destructive' : 'default'}
            size="sm"
            disabled={!canSubmit}
          >
            {pending ? 'Memproses...' : confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
