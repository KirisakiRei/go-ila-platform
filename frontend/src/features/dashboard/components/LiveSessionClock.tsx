import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Clock } from 'lucide-react'
import { cn } from '@/lib/utils'

const SWITCH_INTERVAL_MS = 75_000
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]

type ClockZone = 'WIB' | 'NY'

const TIMEZONE_IANA: Record<ClockZone, string> = {
  WIB: 'Asia/Jakarta',
  NY: 'America/New_York',
}

function formatClockParts(date: Date, zone: ClockZone): { time: string; dateText: string } {
  const tz = TIMEZONE_IANA[zone]
  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)

  const get = (t: string) => timeParts.find((p) => p.type === t)?.value ?? '00'
  const time = `${get('hour')}:${get('minute')}:${get('second')}`

  const dateText = new Intl.DateTimeFormat('id-ID', {
    timeZone: tz,
    day: 'numeric',
    month: 'short',
  }).format(date)

  return { time, dateText }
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
          initial={
            reduceMotion
              ? { opacity: 0 }
              : { opacity: 0, y: 7, filter: 'blur(1.5px)' }
          }
          animate={
            reduceMotion
              ? { opacity: 1 }
              : { opacity: 1, y: 0, filter: 'blur(0px)' }
          }
          exit={
            reduceMotion
              ? { opacity: 0 }
              : { opacity: 0, y: -7, filter: 'blur(1.5px)' }
          }
          transition={{ duration: 0.2, delay: reduceMotion ? 0 : delay, ease: EASE_OUT }}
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
 * setiap 75 detik dengan animasi transisi per karakter, serta dapat diklik
 * kapan saja untuk berpindah zona secara manual.
 */
export function LiveSessionClock({ className }: { className?: string }) {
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
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])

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

  const { time, dateText } = useMemo(() => formatClockParts(now, zone), [now, zone])
  const zoneChars = zone.split('')
  const timeChars = time.split('')
  // Hanya beri stagger per karakter saat transisi WIB <-> NY; tick 1 detik tetap instan (0ms).
  const isZoneFlip = zoneFlipping

  return (
    <button
      type="button"
      onClick={flipZone}
      title="Klik untuk ganti tampilan jam WIB / NY"
      aria-label={`Jam ${zone} saat ini ${time}. Klik untuk ganti ke ${zone === 'WIB' ? 'NY' : 'WIB'}`}
      className={cn(
        'group inline-flex shrink-0 items-center gap-2 rounded-xl border border-border/80 bg-card/90 px-3 py-1.5 text-left shadow-xs transition-[transform,border-color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-foreground/30 hover:bg-secondary/40 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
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
