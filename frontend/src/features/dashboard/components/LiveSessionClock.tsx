import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowLeftRight, Clock } from 'lucide-react'
import { cn } from '@/lib/utils'

const SWITCH_INTERVAL_MS = 75_000
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]

type ClockZone = 'WIB' | 'NY'

const TIME_FORMATTERS: Record<ClockZone, Intl.DateTimeFormat> = {
  WIB: new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }),
  NY: new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }),
}

const DATE_FORMATTERS: Record<ClockZone, Intl.DateTimeFormat> = {
  WIB: new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
  }),
  NY: new Intl.DateTimeFormat('id-ID', {
    timeZone: 'America/New_York',
    day: 'numeric',
    month: 'short',
  }),
}

function formatClockParts(
  date: Date,
  zone: ClockZone,
): { time: string; shortTime: string; dateText: string } {
  const timeParts = TIME_FORMATTERS[zone].formatToParts(date)

  const get = (t: string) => timeParts.find((p) => p.type === t)?.value ?? '00'
  const hour = get('hour')
  const minute = get('minute')
  const time = `${hour}:${minute}:${get('second')}`
  const shortTime = `${hour}:${minute}`

  const dateText = DATE_FORMATTERS[zone].format(date)

  return { time, shortTime, dateText }
}

function AnimatedChar({
  char,
  charKey,
  delay,
  reduceMotion,
  className,
}: {
  char: string
  charKey: string
  delay: number
  reduceMotion: boolean
  className?: string
}) {
  return (
    <span className={cn('relative inline-flex justify-center overflow-hidden align-baseline', className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={charKey}
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: 0.18, delay: reduceMotion ? 0 : delay, ease: EASE_OUT }}
          className="inline-block"
        >
          {char}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

/**
 * LiveSessionClock menampilkan jam realtime WIB dan New York secara bergantian
 * setiap 75 detik, serta dapat diklik kapan saja untuk berpindah zona.
 * Mode `compact` di mobile menampilkan `HH:mm` tanpa animasi per-detik agar hemat baterai.
 */
export function LiveSessionClock({
  className,
  compact = false,
}: {
  className?: string
  compact?: boolean
}) {
  const reduceMotion = useReducedMotion() ?? false
  const [now, setNow] = useState(() => new Date())
  const [zone, setZone] = useState<ClockZone>('WIB')
  // flipSeq memicu stagger seluruh karakter hanya saat pergantian zona WIB <-> NY.
  const [flipSeq, setFlipSeq] = useState(0)
  const [zoneFlipping, setZoneFlipping] = useState(false)

  const flipZone = () => {
    setNow(new Date())
    setZoneFlipping(true)
    setZone((prev) => (prev === 'WIB' ? 'NY' : 'WIB'))
    setFlipSeq((n) => n + 1)
  }

  useEffect(() => {
    const intervalMs = compact ? 15_000 : 1000
    const id = window.setInterval(() => setNow(new Date()), intervalMs)
    return () => window.clearInterval(id)
  }, [compact])

  // Reset siklus 75 detik setiap kali zona berpindah (baik otomatis maupun manual).
  useEffect(() => {
    const timer = window.setTimeout(flipZone, SWITCH_INTERVAL_MS)
    return () => window.clearTimeout(timer)
  }, [zone, flipSeq])

  useEffect(() => {
    if (!zoneFlipping) return
    const timer = window.setTimeout(() => setZoneFlipping(false), 380)
    return () => window.clearTimeout(timer)
  }, [zoneFlipping, flipSeq])

  const { time, shortTime, dateText } = useMemo(() => formatClockParts(now, zone), [now, zone])
  const zoneChars = zone.split('')
  const timeChars = time.split('')
  // Hanya beri stagger per karakter saat transisi WIB <-> NY; tick 1 detik tetap instan (0ms).
  const isZoneFlip = zoneFlipping

  if (compact) {
    return (
      <button
        type="button"
        onClick={flipZone}
        aria-label={`Jam ${zone} saat ini ${shortTime}. Ketuk untuk ganti ke ${zone === 'WIB' ? 'NY' : 'WIB'}`}
        className={cn(
          'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-border/80 bg-card px-2.5 py-1.5 text-left transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:bg-secondary/40 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-bold text-foreground">
          {zone}
        </span>
        <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
          {shortTime}
        </span>
        <ArrowLeftRight className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={flipZone}
      title="Klik untuk ganti tampilan jam WIB / NY"
      aria-label={`Jam ${zone} saat ini ${time}. Klik untuk ganti ke ${zone === 'WIB' ? 'NY' : 'WIB'}`}
      className={cn(
        'group inline-flex shrink-0 items-center gap-2 rounded-xl border border-border/80 bg-card/90 px-3 py-1.5 text-left shadow-sm transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:bg-secondary/40 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="inline-flex min-w-[2.1rem] justify-center rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-foreground">
        {zoneChars.map((ch, idx) => (
          <AnimatedChar
            key={`z-${idx}`}
            char={ch}
            charKey={`${flipSeq}-${idx}-${ch}`}
            delay={isZoneFlip ? idx * 0.022 : 0}
            reduceMotion={reduceMotion}
          />
        ))}
      </span>
      <span className="inline-flex items-baseline font-mono text-[13px] font-semibold tracking-tight text-foreground tabular-nums">
        {timeChars.map((ch, idx) =>
          ch === ':' ? (
            <span key={`t-${idx}`} className="px-[0.5px] text-muted-foreground">
              :
            </span>
          ) : (
            <AnimatedChar
              key={`t-${idx}`}
              char={ch}
              charKey={`${flipSeq}-${ch}`}
              delay={isZoneFlip ? (idx + 2) * 0.022 : 0}
              reduceMotion={reduceMotion}
              className="w-[0.62em]"
            />
          ),
        )}
      </span>
      <span className="hidden text-[11px] text-muted-foreground sm:inline-block">{dateText}</span>
    </button>
  )
}
