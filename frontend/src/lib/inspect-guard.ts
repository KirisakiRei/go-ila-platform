function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest('input, textarea, [contenteditable=""], [contenteditable="true"]') !== null
}

function isBlockedInspectShortcut(e: KeyboardEvent): boolean {
  const key = e.key.toLowerCase()
  if (key === 'f12') return true
  if (e.ctrlKey && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) return true
  if (e.metaKey && e.altKey && (key === 'i' || key === 'j' || key === 'c')) return true
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === 'u') return true
  return false
}

// Menahan klik kanan dan shortcut DevTools di production; kolom input tetap
// diizinkan klik kanan agar user bisa copy-paste token/kredensial dengan normal.
export function installInspectGuard(enabled: boolean = import.meta.env.PROD): () => void {
  if (!enabled || typeof document === 'undefined') {
    return () => {}
  }

  const onContextMenu = (e: MouseEvent) => {
    if (isEditableTarget(e.target)) return
    e.preventDefault()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (isBlockedInspectShortcut(e)) {
      e.preventDefault()
    }
  }

  document.addEventListener('contextmenu', onContextMenu)
  document.addEventListener('keydown', onKeyDown)

  return () => {
    document.removeEventListener('contextmenu', onContextMenu)
    document.removeEventListener('keydown', onKeyDown)
  }
}
