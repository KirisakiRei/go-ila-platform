import { useMemo, type ReactNode } from 'react'
import { AlertCircle, AlertTriangle, Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  buildHeadingIds,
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
    wrapper: 'bg-[#18181b] text-zinc-100',
    label: 'text-zinc-300',
    icon: AlertCircle,
  },
  perhatian: {
    wrapper: 'bg-amber-500/[0.08] text-amber-950 dark:text-amber-200',
    label: 'text-amber-800 dark:text-amber-300',
    icon: AlertTriangle,
  },
  catatan: {
    wrapper: 'bg-[#f4f4f5] text-[#3f3f46]',
    label: 'text-[#09090b]',
    icon: Info,
  },
}

const CALLOUT_CONFIG_ADAPTIVE: Record<
  CalloutTone,
  { wrapper: string; label: string; icon: typeof Info }
> = {
  penting: {
    wrapper: 'bg-secondary/85 text-foreground',
    label: 'text-foreground',
    icon: AlertCircle,
  },
  perhatian: {
    wrapper:
      'bg-amber-500/[0.09] text-amber-950 dark:bg-amber-400/[0.1] dark:text-amber-100',
    label: 'text-amber-900 dark:text-amber-300',
    icon: AlertTriangle,
  },
  catatan: {
    wrapper: 'bg-secondary/55 text-foreground/90',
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
  headingScrollOffset = 'default',
  renderLink,
  renderPreview,
}: {
  source: string
  blocks?: Block[]
  className?: string
  lang?: 'id' | 'en'
  tone?: 'public' | 'adaptive'
  proseWidth?: 'full' | 'reading'
  headingScrollOffset?: 'default' | 'sticky-tabs'
  renderLink?: (href: string, label: string, key: string) => ReactNode
  renderPreview?: (id: string, key: string) => ReactNode
}) {
  const blocks = useMemo(
    () => preParsedBlocks ?? parseMarkdown(source),
    [preParsedBlocks, source],
  )
  const headingIds = useMemo(() => buildHeadingIds(blocks), [blocks])
  const calloutLabels = lang === 'en' ? CALLOUT_LABEL_EN : CALLOUT_LABEL
  const calloutConfig = tone === 'adaptive' ? CALLOUT_CONFIG_ADAPTIVE : CALLOUT_CONFIG_PUBLIC
  const inlineOptions = useMemo(() => ({ tone, renderLink }), [tone, renderLink])
  const measureClass = proseWidth === 'reading' ? 'max-w-[68ch]' : ''
  const scrollMarginClass = headingScrollOffset === 'sticky-tabs' ? 'scroll-mt-44' : 'scroll-mt-24'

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
                  id={headingIds.get(index) ?? slugHeading(block.text)}
                  className={cn(
                    'mt-11 border-t pt-8 text-[19px] font-semibold tracking-[-0.015em] first:mt-0 first:border-0 first:pt-0 sm:text-[20px]',
                    scrollMarginClass,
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
                  'mt-7 text-[15.5px] font-semibold tracking-[-0.01em]',
                  scrollMarginClass,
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
              <p key={key} className={cn('mt-3.5 text-pretty', measureClass)}>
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
                  <li key={`${key}-${itemIndex}`} className="pl-1 text-pretty">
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
                  'mt-5 rounded-xl px-4 py-3.5 text-[14.5px]',
                  tone === 'adaptive'
                    ? 'bg-secondary/55 text-foreground'
                    : 'bg-[#f4f4f5] text-[#27272a]',
                  measureClass,
                )}
              >
                {block.lines.map((line, lineIndex) => (
                  <p key={`${key}-${lineIndex}`} className={cn('text-pretty', lineIndex > 0 && 'mt-2')}>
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
                  'mt-6 rounded-xl px-4 py-3.5 sm:px-5 sm:py-4',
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
                <div className="mt-1.5 max-w-[62ch] space-y-2 text-[14px] leading-relaxed">
                  {block.lines.map((line, lineIndex) => (
                    <p key={`${key}-${lineIndex}`} className="text-pretty">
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
                  'mt-6 overflow-x-auto border-y',
                  tone === 'adaptive' ? 'border-border' : 'border-zinc-200/90',
                )}
              >
                <table className="w-full min-w-[480px] border-collapse text-left text-[13.5px]">
                  <thead>
                    <tr
                      className={cn(
                        'border-b',
                        tone === 'adaptive'
                          ? 'border-border bg-secondary/60'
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
