import { DiscordWordmark, TelegramLogo, XLogo } from '@/components/brand/SocialBrandLogos'
import { cn } from '@/lib/utils'
import type { SocialLinks } from '@/types/system'

function safeHttpsUrl(raw?: string): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

type SocialLinksRowProps = {
  links?: SocialLinks | null
  variant?: 'light' | 'dark'
  showLabel?: boolean
  className?: string
}

/**
 * SocialLinksRow menampilkan tautan komunitas publik (Discord, X, Telegram)
 * yang dikelola dari dashboard admin. Tautan kosong disembunyikan otomatis.
 * Logo Discord memakai wordmark resmi (sudah termasuk teks "Discord"),
 * sehingga tidak diberi teks label tambahan agar tidak ganda.
 */
export function SocialLinksRow({
  links,
  variant = 'light',
  showLabel = false,
  className,
}: SocialLinksRowProps) {
  const discordHref = safeHttpsUrl(links?.discord)
  const xHref = safeHttpsUrl(links?.x)
  const telegramHref = safeHttpsUrl(links?.telegram)

  if (!discordHref && !xHref && !telegramHref) return null

  const surfaceClass =
    variant === 'dark'
      ? 'border-white/15 bg-white/[0.06] text-zinc-100 hover:border-white/30 hover:bg-white/15 hover:text-white'
      : 'border-zinc-200/90 bg-white text-[#09090b] hover:border-zinc-300 hover:bg-zinc-100 hover:text-black'

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {discordHref && (
        <a
          href={discordHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Discord"
          title="Discord"
          className={cn(
            'inline-flex h-9 items-center justify-center rounded-lg border px-3.5 press',
            surfaceClass,
          )}
        >
          <DiscordWordmark className="h-[15px] w-auto shrink-0" />
        </a>
      )}
      {xHref && (
        <a
          href={xHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="X"
          title="X"
          className={cn(
            'inline-flex h-9 w-9 items-center justify-center rounded-lg border press',
            surfaceClass,
          )}
        >
          <XLogo className="h-[14px] w-auto shrink-0" />
        </a>
      )}
      {telegramHref && (
        <a
          href={telegramHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Telegram"
          title="Telegram"
          className={cn(
            'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border text-[12px] font-medium press',
            showLabel ? 'px-3' : 'w-9',
            surfaceClass,
          )}
        >
          <TelegramLogo className="h-4 w-4 shrink-0" />
          {showLabel && <span>Telegram</span>}
        </a>
      )}
    </div>
  )
}
