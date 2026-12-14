import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CornerDownLeft, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export type CommandPaletteEntry = {
  id: string
  group: string
  label: string
  keywords: string
  to: string
  permissions?: string[]
}

/**
 * AdminCommandPalette menyediakan pintasan keyboard Ctrl/Cmd+K untuk melompat
 * cepat ke seluruh menu dan tab panel admin sesuai izin akses staf.
 */
export function AdminCommandPalette({
  open,
  onClose,
  entries,
}: {
  open: boolean
  onClose: () => void
  entries: CommandPaletteEntry[]
}) {
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return entries
    return entries.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    )
  }, [entries, query])

  const safeIndex = filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [open])

  if (!open) return null

  const choose = (entry: CommandPaletteEntry) => {
    onClose()
    navigate(entry.to)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Navigasi cepat panel admin"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-[12vh] backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActiveIndex((prev) =>
                  filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0,
                )
              } else if (e.key === 'Enter' && filtered[safeIndex]) {
                e.preventDefault()
                choose(filtered[safeIndex])
              }
            }}
            placeholder="Cari menu, tab, atau pengaturan admin…"
            aria-label="Cari menu admin"
            className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pencarian cepat"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5" role="listbox" aria-label="Hasil navigasi">
          {filtered.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-muted-foreground">
              Tidak ada menu yang cocok dengan &ldquo;{query}&rdquo;.
            </p>
          ) : (
            filtered.map((entry, idx) => {
              const active = idx === safeIndex
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => choose(entry)}
                  className={cn(
                    'flex min-h-[42px] w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors',
                    active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{entry.label}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {entry.group}
                    </span>
                  </span>
                  {active && (
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                </button>
              )
            })
          )}
        </div>
        <div className="flex items-center justify-between border-t border-border bg-secondary/30 px-3.5 py-2 text-[11px] text-muted-foreground">
          <span>↑↓ pindah · Enter buka · Esc tutup</span>
          <span className="font-mono">Ctrl+K</span>
        </div>
      </div>
    </div>
  )
}
