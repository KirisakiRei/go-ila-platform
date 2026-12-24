import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type InlineRenderOptions = {
  tone?: 'public' | 'adaptive'
  renderLink?: (href: string, label: string, key: string) => ReactNode
}

function isSafeHref(href: string): boolean {
  const trimmed = href.trim()
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('mailto:')
  )
}

/**
 * renderInlineBlock merender penekanan teks, kode inline, dan tautan aman
 * tanpa mengizinkan HTML mentah.
 */
export function renderInlineBlock(
  text: string,
  keyPrefix: string,
  options: InlineRenderOptions = {},
): ReactNode[] {
  const { tone = 'public', renderLink } = options
  const nodes: ReactNode[] = []
  const pattern = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g
  let cursor = 0
  let match: RegExpExecArray | null

  const codeClass =
    tone === 'adaptive'
      ? 'rounded-md border border-border bg-secondary px-1.5 py-0.5 font-mono text-[0.86em] text-foreground'
      : 'rounded-md border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono text-[0.86em] text-[#09090b]'

  const linkClass =
    tone === 'adaptive'
      ? 'font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground'
      : 'font-medium text-[#09090b] underline decoration-zinc-400 underline-offset-4 transition-colors hover:decoration-[#09090b]'

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index))

    const key = `${keyPrefix}-${match.index}`
    if (match[1] !== undefined && match[2] !== undefined) {
      const label = match[1]
      const href = match[2].trim()
      if (!isSafeHref(href)) {
        nodes.push(label)
      } else if (renderLink) {
        nodes.push(renderLink(href, label, key))
      } else {
        const external = href.startsWith('http://') || href.startsWith('https://')
        nodes.push(
          <a
            key={key}
            href={href}
            className={linkClass}
            target={external ? '_blank' : undefined}
            rel={external ? 'noopener noreferrer' : undefined}
          >
            {label}
          </a>,
        )
      }
    } else if (match[3] !== undefined) {
      nodes.push(
        <strong
          key={`${key}-b`}
          className={cn('font-semibold', tone === 'adaptive' && 'text-foreground')}
        >
          {match[3]}
        </strong>,
      )
    } else if (match[4] !== undefined) {
      nodes.push(<em key={`${key}-i`}>{match[4]}</em>)
    } else if (match[5] !== undefined) {
      nodes.push(
        <code key={`${key}-c`} className={codeClass}>
          {match[5]}
        </code>,
      )
    }

    cursor = match.index + match[0].length
  }

  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes
}
