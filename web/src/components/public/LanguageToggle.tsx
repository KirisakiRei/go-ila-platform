'use client'

import { cn } from '@/lib/utils'
import { usePublicLang, type PublicLang } from '@/lib/public-lang'

const OPTIONS: { code: PublicLang; label: string; aria: string }[] = [
  { code: 'en', label: 'EN', aria: 'Switch language to English' },
  { code: 'id', label: 'ID', aria: 'Ubah bahasa ke Bahasa Indonesia' },
]

export function LanguageToggle({
  tone = 'light',
  className,
}: {
  tone?: 'light' | 'dark' | 'auth'
  className?: string
}) {
  const [lang, setLang] = usePublicLang()

  const shellClass =
    tone === 'dark'
      ? 'border-white/20 bg-white/[0.06]'
      : tone === 'auth'
        ? 'border-zinc-200 bg-zinc-100/80 dark:border-white/15 dark:bg-white/[0.06]'
        : 'border-zinc-200 bg-zinc-100/80'

  const activeClass =
    tone === 'dark'
      ? 'bg-white text-[#09090b] shadow-xs'
      : tone === 'auth'
        ? 'bg-[#09090b] text-white dark:bg-white dark:text-[#09090b]'
        : 'bg-[#09090b] text-white'

  const idleClass =
    tone === 'dark'
      ? 'text-zinc-300 hover:text-white'
      : tone === 'auth'
        ? 'text-muted-foreground hover:text-foreground'
        : 'text-[#52525b] hover:text-[#09090b]'

  return (
    <div
      role="group"
      aria-label={lang === 'en' ? 'Language selector' : 'Pilihan bahasa'}
      className={cn(
        'inline-flex shrink-0 items-center rounded-md border p-0.5 text-[11px] font-semibold tracking-wide',
        shellClass,
        className,
      )}
    >
      {OPTIONS.map((opt) => {
        const active = lang === opt.code
        return (
          <button
            key={opt.code}
            type="button"
            aria-label={opt.aria}
            aria-pressed={active}
            onClick={() => setLang(opt.code)}
            className={cn(
              'min-w-[30px] rounded-[5px] px-2 py-1 leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400',
              active ? activeClass : idleClass,
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
