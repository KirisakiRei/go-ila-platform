import { useMemo, type ReactNode } from 'react'
import { AlertCircle, AlertTriangle, Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  CALLOUT_LABEL,
  parseMarkdown,
  slugHeading,
  type Block,
  type CalloutTone,
} from './markdown-parse'
import { renderInlineBlock } from './markdown-inline'

const CALLOUT_CONFIG_PUBLIC: Record<
  CalloutTone,
  { wrapper: string; label: string; icon: typeof Info }
> = {
  penting: {
    wrapper: 'border-zinc-800 bg-[#18181b] text-zinc-100 shadow-sm',
    label: 'text-zinc-300',
    icon: AlertCircle,
  },
  perhatian: {
    wrapper: 'border-amber-500/30 bg-amber-500/[0.06] text-amber-950 dark:text-amber-200',
    label: 'text-amber-800 dark:text-amber-300',
    icon: AlertTriangle,
  },
  catatan: {
    wrapper: 'border-zinc-200 bg-[#f7f7f8] text-[#3f3f46]',
    label: 'text-[#09090b]',
    icon: Info,
  },
}

const CALLOUT_CONFIG_ADAPTIVE: Record<
  CalloutTone,
  { wrapper: string; label: string; icon: typeof Info }
> = {
  penting: {
    wrapper: 'border-foreground/20 bg-secondary text-foreground',
    label: 'text-foreground',
    icon: AlertCircle,
  },
  perhatian: {
    wrapper:
      'border-amber-600/30 bg-amber-500/[0.08] text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/[0.08] dark:text-amber-100',
    label: 'text-amber-900 dark:text-amber-300',
    icon: AlertTriangle,
  },
  catatan: {
    wrapper: 'border-border bg-secondary/50 text-foreground/90',
    label: 'text-foreground',
    icon: Info,
  },
}

const CALLOUT_LABEL_EN: Record<CalloutTone, string> = {
  penting: 'Important',
  perhatian: 'Notice',
  catatan: 'Tip',
}

/**
 * MarkdownView merender blok dokumen dengan gaya editorial: judul bagian yang
 * bisa ditautkan, blok catatan atau peringatan, dan tabel yang mudah dipindai.
 */
export function MarkdownView({
  source,
  blocks: preParsedBlocks,
  className,
  lang = 'id',
  tone = 'public',
  proseWidth = 'full',
  renderLink,
  renderPreview,
}: {
  source: string
  blocks?: Block[]
  className?: string
  lang?: 'id' | 'en'
  tone?: 'public' | 'adaptive'
  proseWidth?: 'full' | 'reading'
  renderLink?: (href: string, label: string, key: string) => ReactNode
  renderPreview?: (id: string, key: string) => ReactNode
}) {
  const blocks = useMemo(
    () => preParsedBlocks ?? parseMarkdown(source),
    [preParsedBlocks, source],
  )
  const calloutLabels = lang === 'en' ? CALLOUT_LABEL_EN : CALLOUT_LABEL
  const calloutConfig = tone === 'adaptive' ? CALLOUT_CONFIG_ADAPTIVE : CALLOUT_CONFIG_PUBLIC
  const inlineOptions = useMemo(() => ({ tone, renderLink }), [tone, renderLink])
  const measureClass = proseWidth === 'reading' ? 'max-w-[68ch]' : ''

  return (
    <div
      className={cn(
        'text-[15px] leading-[1.78]',
        tone === 'adaptive' ? 'text-foreground/85' : 'text-[#3f3f46]',
        className,
      )}
    >
      {blocks.map((block, index) => {
        const key = `blok-${index}`

        switch (block.kind) {
          case 'heading': {
            if (block.level === 1) return null

            if (block.level === 2) {
              return (
                <h2
                  key={key}
                  id={slugHeading(block.text)}
                  className={cn(
                    'mt-11 scroll-mt-24 border-t pt-8 text-[19px] font-semibold tracking-[-0.015em] first:mt-0 first:border-0 first:pt-0 sm:text-[20px]',
                    tone === 'adaptive'
                      ? 'border-border text-foreground'
                      : 'border-zinc-200 text-[#09090b]',
                    measureClass,
                  )}
                >
                  {renderInlineBlock(block.text, key, inlineOptions)}
                </h2>
              )
            }

            return (
              <h3
                key={key}
                className={cn(
                  'mt-7 scroll-mt-24 text-[15.5px] font-semibold tracking-[-0.01em]',
                  tone === 'adaptive' ? 'text-foreground' : 'text-[#09090b]',
                  measureClass,
                )}
              >
                {renderInlineBlock(block.text, key, inlineOptions)}
              </h3>
            )
          }

          case 'paragraph':
            return (
              <p key={key} className={cn('mt-3.5', measureClass)}>
                {renderInlineBlock(block.text, key, inlineOptions)}
              </p>
            )

          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul'
            return (
              <ListTag
                key={key}
                className={cn(
                  'mt-3.5 space-y-2 pl-5',
                  tone === 'adaptive' ? 'marker:text-muted-foreground' : 'marker:text-zinc-500',
                  block.ordered ? 'list-decimal' : 'list-disc',
                  measureClass,
                )}
              >
                {block.items.map((item, itemIndex) => (
                  <li key={`${key}-${itemIndex}`} className="pl-1">
                    {renderInlineBlock(item, `${key}-${itemIndex}`, inlineOptions)}
                  </li>
                ))}
              </ListTag>
            )
          }

          case 'quote':
            return (
              <blockquote
                key={key}
                className={cn(
                  'mt-5 rounded-xl border px-4 py-3.5 text-[14.5px]',
                  tone === 'adaptive'
                    ? 'border-border bg-secondary/60 text-foreground'
                    : 'rounded-r-xl border-0 border-l-[3.5px] border-[#09090b] bg-[#f8f8fa] py-3 pr-4 pl-[1.125rem] text-[#27272a] shadow-xs',
                  measureClass,
                )}
              >
                {block.lines.map((line, lineIndex) => (
                  <p key={`${key}-${lineIndex}`} className={lineIndex === 0 ? '' : 'mt-2'}>
                    {renderInlineBlock(line, `${key}-${lineIndex}`, inlineOptions)}
                  </p>
                ))}
              </blockquote>
            )

          case 'callout': {
            const config = calloutConfig[block.tone]
            const Icon = config.icon
            const toneLabel = calloutLabels[block.tone]
            return (
              <aside
                key={key}
                aria-label={toneLabel}
                className={cn(
                  'mt-6 rounded-xl border p-4 sm:p-5',
                  config.wrapper,
                  measureClass,
                )}
              >
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <p
                    className={cn(
                      'text-[12px] font-semibold tracking-wide',
                      config.label,
                    )}
                  >
                    {toneLabel}
                  </p>
                </div>
                {block.title &&
                  block.title !== CALLOUT_LABEL[block.tone] &&
                  block.title !== toneLabel && (
                    <p className="mt-2 text-[14.5px] font-semibold leading-snug">
                      {renderInlineBlock(block.title, `${key}-judul`, inlineOptions)}
                    </p>
                  )}
                <div className="mt-1.5 space-y-2 text-[14px] leading-relaxed">
                  {block.lines.map((line, lineIndex) => (
                    <p key={`${key}-${lineIndex}`}>
                      {renderInlineBlock(line, `${key}-${lineIndex}`, inlineOptions)}
                    </p>
                  ))}
                </div>
              </aside>
            )
          }

          case 'table':
            return (
              <div
                key={key}
                className={cn(
                  'mt-6 overflow-x-auto rounded-xl border',
                  tone === 'adaptive'
                    ? 'border-border bg-card'
                    : 'border-zinc-200/90 bg-white shadow-xs',
                )}
              >
                <table className="w-full min-w-[480px] border-collapse text-left text-[13.5px]">
                  <thead>
                    <tr
                      className={cn(
                        'border-b',
                        tone === 'adaptive'
                          ? 'border-border bg-secondary/70'
                          : 'border-zinc-200/90 bg-[#f8f8fa]',
                      )}
                    >
                      {block.head.map((cell, cellIndex) => (
                        <th
                          key={`${key}-h-${cellIndex}`}
                          scope="col"
                          className={cn(
                            'px-4 py-3 text-[12px] font-semibold',
                            tone === 'adaptive' ? 'text-foreground' : 'text-[#3f3f46]',
                          )}
                        >
                          {renderInlineBlock(cell, `${key}-h-${cellIndex}`, inlineOptions)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody
                    className={cn(
                      'divide-y',
                      tone === 'adaptive' ? 'divide-border/70' : 'divide-zinc-100',
                    )}
                  >
                    {block.rows.map((row, rowIndex) => (
                      <tr
                        key={`${key}-r-${rowIndex}`}
                        className={cn(
                          'align-top transition-colors',
                          tone === 'adaptive' ? 'hover:bg-secondary/35' : 'hover:bg-zinc-50/60',
                        )}
                      >
                        {row.map((cell, cellIndex) => (
                          <td
                            key={`${key}-c-${rowIndex}-${cellIndex}`}
                            className={cn(
                              'px-4 py-3 leading-relaxed',
                              cellIndex === 0 &&
                                (tone === 'adaptive'
                                  ? 'font-medium text-foreground'
                                  : 'font-medium text-[#09090b]'),
                            )}
                          >
                            {renderInlineBlock(cell, `${key}-${rowIndex}-${cellIndex}`, inlineOptions)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )

          case 'preview':
            return renderPreview ? renderPreview(block.id, key) : null

          case 'rule':
            return (
              <hr
                key={key}
                className={cn('mt-10', tone === 'adaptive' ? 'border-border' : 'border-zinc-200')}
              />
            )

          default:
            return null
        }
      })}
    </div>
  )
}
