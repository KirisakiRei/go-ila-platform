'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, Check, MessageSquareText, Radio, ShieldCheck, Sparkles, Zap } from 'lucide-react'
import { pickLang, type PublicLang } from '@/lib/public-lang'
import { cn } from '@/lib/utils'

type SimStepId = 'signal' | 'autotrade' | 'ai'
type SimPhase = 'idle' | 'aim' | 'tap'

const STEPS: readonly {
  id: SimStepId
  labelEn: string
  labelId: string
  durationMs: number
  aimMs: number
  tapMs: number
}[] = [
  {
    id: 'signal',
    labelEn: 'ILA Signal',
    labelId: 'ILA Signal',
    durationMs: 4400,
    aimMs: 2850,
    tapMs: 3600,
  },
  {
    id: 'autotrade',
    labelEn: 'Auto Trade',
    labelId: 'Auto Trade',
    durationMs: 4400,
    aimMs: 2850,
    tapMs: 3600,
  },
  {
    id: 'ai',
    labelEn: 'ILA AI',
    labelId: 'ILA AI',
    durationMs: 5800,
    aimMs: 4300,
    tapMs: 5050,
  },
]

const POINTER_REST = { left: '76%', top: '58%' }
const POINTER_TARGETS: Record<SimStepId, { left: string; top: string }> = {
  signal: { left: '50%', top: '79%' },
  autotrade: { left: '83%', top: '94%' },
  ai: { left: '17%', top: '94%' },
}

const EASE_OUT_EXPO = [0.22, 1, 0.36, 1] as const

/**
 * HeroPhoneSimulation menampilkan simulasi layar ponsel berproporsi ramping
 * khusus desktop: ILA Signal -> ILA Auto Trade -> ILA AI.
 *
 * Dilengkapi animasi touch pointer + efek klik dan progress bar tiap langkah.
 * Otomatis berhenti sementara saat diarahkan kursor atau fokus.
 */
export function HeroPhoneSimulation({
  lang,
  reducedMotion = false,
}: {
  lang: PublicLang
  reducedMotion?: boolean
}) {
  const [activeIdx, setActiveIdx] = useState(0)
  const [phase, setPhase] = useState<SimPhase>('idle')
  const [paused, setPaused] = useState(false)

  const activeStep = STEPS[activeIdx] ?? STEPS[0]!
  const activeStepId: SimStepId = activeStep.id

  useEffect(() => {
    if (reducedMotion || paused) return

    const aimTimer = window.setTimeout(() => setPhase('aim'), activeStep.aimMs)
    const tapTimer = window.setTimeout(() => setPhase('tap'), activeStep.tapMs)
    const nextTimer = window.setTimeout(() => {
      setActiveIdx((prev) => (prev + 1) % STEPS.length)
      setPhase('idle')
    }, activeStep.durationMs)

    return () => {
      window.clearTimeout(aimTimer)
      window.clearTimeout(tapTimer)
      window.clearTimeout(nextTimer)
    }
  }, [activeIdx, activeStep.aimMs, activeStep.tapMs, activeStep.durationMs, reducedMotion, paused])

  const effectivePhase: SimPhase = reducedMotion || paused ? 'idle' : phase
  const pointerPos = effectivePhase === 'idle' ? POINTER_REST : POINTER_TARGETS[activeStepId]

  const handleSelectStep = (idx: number) => {
    setActiveIdx(idx)
    setPhase('idle')
  }

  return (
    <div
      className="mx-auto w-[304px] select-none"
      onMouseEnter={() => {
        setPaused(true)
        setPhase('idle')
      }}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => {
        setPaused(true)
        setPhase('idle')
      }}
      onBlurCapture={() => setPaused(false)}
    >
      {/* Bingkai ponsel proporsional */}
      <div className="relative rounded-[42px] border border-white/[0.16] bg-[#09090d] p-2.5 shadow-[0_32px_80px_-24px_rgba(0,0,0,0.9)]">
        {/* Aksen tombol samping halus */}
        <span
          aria-hidden="true"
          className="absolute -right-[2px] top-28 h-14 w-[2px] rounded-r bg-white/15"
        />
        <span
          aria-hidden="true"
          className="absolute -left-[2px] top-24 h-8 w-[2px] rounded-l bg-white/15"
        />
        <span
          aria-hidden="true"
          className="absolute -left-[2px] top-36 h-11 w-[2px] rounded-l bg-white/15"
        />

        {/* Layar dalam */}
        <div className="relative flex h-[516px] flex-col overflow-hidden rounded-[33px] border border-white/[0.08] bg-[#101015]">
          {/* Status bar & dynamic pill */}
          <div className="flex shrink-0 items-center justify-between px-5 pb-2 pt-3 text-[11px] font-medium tabular-nums text-zinc-400">
            <span>09:41</span>
            <span
              aria-hidden="true"
              className="h-[18px] w-[72px] rounded-full bg-black ring-1 ring-white/[0.08]"
            />
            <span className="text-[10px] font-semibold tracking-tight text-zinc-400">NY</span>
          </div>

          {/* Konten layar dengan transisi halus */}
          <div aria-live="polite" className="relative flex-1 overflow-hidden px-4 pb-3 pt-1">
            <AnimatePresence mode="wait" initial={false}>
              {activeStepId === 'signal' && (
                <motion.div
                  key="signal"
                  initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                  className="flex h-full flex-col justify-between"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-200">
                        <Radio className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        ILA Signal
                      </span>
                      <span className="rounded-md border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                        ILA 2.0 · Daily Cycle
                      </span>
                    </div>

                    {/* Kartu sinyal utama */}
                    <div className="rounded-2xl border border-white/[0.1] bg-white/[0.035] p-3.5">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-[16px] font-semibold tracking-tight text-white">
                            XAUUSD
                          </p>
                          <p className="text-[11px] text-zinc-400">
                            {pickLang(lang, 'Gold vs US Dollar', 'Emas vs Dolar AS')}
                          </p>
                        </div>
                        <span className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                          BUY
                        </span>
                      </div>

                      <dl className="mt-3 grid grid-cols-2 gap-2.5 border-t border-white/[0.08] pt-3 text-[11.5px] tabular-nums">
                        <div>
                          <dt className="text-[10px] text-zinc-500">Entry</dt>
                          <dd className="mt-0.5 font-semibold text-white">2,642.50</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] text-zinc-500">Stop Loss</dt>
                          <dd className="mt-0.5 font-medium text-zinc-300">2,635.00</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] text-zinc-500">Take Profit</dt>
                          <dd className="mt-0.5 font-medium text-emerald-300">2,661.25</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] text-zinc-500">Risk / Reward</dt>
                          <dd className="mt-0.5 font-semibold text-white">1 : 2.5</dd>
                        </div>
                      </dl>
                    </div>

                    {/* Daftar singkat pair lain */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px]">
                        <div>
                          <span className="font-semibold text-zinc-200">EURUSD</span>
                          <span className="ml-2 text-zinc-500">Daily Cycle</span>
                        </div>
                        <span className="font-medium text-rose-300">SELL</span>
                      </div>
                      <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px]">
                        <div>
                          <span className="font-semibold text-zinc-200">NAS100</span>
                          <span className="ml-2 text-zinc-500">Daily Cycle</span>
                        </div>
                        <span className="text-zinc-400">
                          {pickLang(lang, 'Watching', 'Dipantau')}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Tombol aksi yang disentuh pointer sebelum masuk ke Auto Trade */}
                  <div className="space-y-2 pt-2">
                    <div
                      className={cn(
                        'flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[11.5px] font-semibold transition-all duration-150',
                        effectivePhase === 'tap'
                          ? 'scale-[0.97] bg-emerald-400 text-[#09090b]'
                          : 'bg-white text-[#09090b]',
                      )}
                    >
                      <span>{pickLang(lang, 'Execute Trade', 'Eksekusi Trade')}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </div>
                    <p className="flex items-center justify-center gap-1.5 text-[10.5px] text-zinc-500">
                      <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                      {pickLang(
                        lang,
                        'Confirmed on closed candle',
                        'Terkonfirmasi saat candle close',
                      )}
                    </p>
                  </div>
                </motion.div>
              )}

              {activeStepId === 'autotrade' && (
                <motion.div
                  key="autotrade"
                  initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                  className="flex h-full flex-col justify-between"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-200">
                        <Zap className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        ILA Auto Trade
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                        {pickLang(lang, 'Active session', 'Sesi aktif')}
                      </span>
                    </div>

                    {/* Kartu Akun Trading (selaras dengan AccountCard di dashboard) */}
                    <div className="rounded-2xl border border-white/[0.09] bg-white/[0.03] p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[12.5px] font-semibold tracking-tight text-white">
                            {pickLang(lang, 'MT5 · Main Account', 'MT5 · Akun Utama')}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-zinc-400">
                            #804219 · MT5 EA
                          </p>
                        </div>
                        <span className="rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          Auto: ON
                        </span>
                      </div>

                      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.08] pt-2.5 tabular-nums">
                        <div>
                          <dt className="text-[9.5px] text-zinc-500">Balance</dt>
                          <dd className="mt-0.5 text-[11.5px] font-semibold text-white">$5,000</dd>
                        </div>
                        <div>
                          <dt className="text-[9.5px] text-zinc-500">Equity</dt>
                          <dd className="mt-0.5 text-[11.5px] font-semibold text-emerald-300">
                            $5,142
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[9.5px] text-zinc-500">Risk/Trade</dt>
                          <dd className="mt-0.5 text-[11.5px] font-semibold text-white">1.0%</dd>
                        </div>
                      </dl>
                    </div>

                    {/* Kartu Posisi Aktif (selaras dengan PositionsPage di dashboard) */}
                    <motion.div
                      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: reducedMotion ? 0 : 0.2, duration: 0.26 }}
                      className="rounded-2xl border border-emerald-400/20 bg-emerald-500/[0.05] p-3.5"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-medium text-zinc-300">
                          {pickLang(lang, 'Active Position', 'Posisi Aktif')}
                        </span>
                        <span className="text-zinc-400">Daily Cycle</span>
                      </div>

                      <div className="mt-2 flex items-baseline justify-between tabular-nums">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[14px] font-semibold tracking-tight text-white">
                            XAUUSD
                          </span>
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-300">
                            BUY
                          </span>
                          <span className="font-mono text-[11px] text-zinc-300">0.25 lot</span>
                        </div>
                        <span className="font-mono text-[12.5px] font-semibold text-emerald-300">
                          +$142.00
                        </span>
                      </div>

                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums text-zinc-400">
                        <span>Entry 2,642.50 · SL BE</span>
                        <span className="font-semibold text-emerald-300">+1.4R</span>
                      </div>

                      <div className="mt-3 space-y-2 border-t border-white/[0.08] pt-2.5 text-[11px]">
                        <motion.div
                          initial={reducedMotion ? false : { opacity: 0.45 }}
                          animate={{ opacity: 1 }}
                          transition={{ delay: reducedMotion ? 0 : 0.55, duration: 0.3 }}
                          className="flex items-center justify-between"
                        >
                          <span className="inline-flex items-center gap-1.5 text-zinc-200">
                            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                            Break Even +1.0R
                          </span>
                          <span className="font-medium text-emerald-300">
                            {pickLang(lang, 'Active', 'Aktif')}
                          </span>
                        </motion.div>
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-zinc-400">
                            <ShieldCheck className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
                            Partial Close +1.5R
                          </span>
                          <span className="text-zinc-400">
                            {pickLang(lang, 'Armed', 'Siaga')}
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  </div>

                  <p className="px-1 text-center text-[10.5px] text-zinc-500">
                    {pickLang(
                      lang,
                      'Synced via MT5 EA, Desktop Windows, or Android',
                      'Tersambung lewat MT5 EA, Desktop Windows, atau Android',
                    )}
                  </p>
                </motion.div>
              )}

              {activeStepId === 'ai' && (
                <motion.div
                  key="ai"
                  initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                  className="flex h-full flex-col justify-between"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-200">
                        <MessageSquareText className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        ILA AI
                      </span>
                      <span className="rounded-md border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                        Private & Discord
                      </span>
                    </div>

                    <div className="space-y-2 pt-0.5">
                      {/* Pertanyaan 1: hitung lot */}
                      <div className="ml-8 rounded-2xl rounded-tr-sm bg-white px-3 py-2 text-[11px] leading-snug text-[#09090b]">
                        {pickLang(
                          lang,
                          'Safe XAUUSD lot for $2,000 balance at 1% risk?',
                          'Lot aman XAUUSD buat saldo $2,000 risiko 1%?',
                        )}
                      </div>

                      {/* Balasan 1 */}
                      <motion.div
                        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: reducedMotion ? 0 : 0.35, duration: 0.26 }}
                        className="mr-4 rounded-2xl rounded-tl-sm border border-white/[0.1] bg-white/[0.04] px-3 py-2.5 text-[11px] leading-snug text-zinc-200"
                      >
                        <div className="mb-1 inline-flex items-center gap-1 text-[9.5px] font-medium text-emerald-300">
                          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                          ILA AI
                        </div>
                        <p>
                          {pickLang(
                            lang,
                            'Max risk is $20. With a 25-pip SL, use 0.08 lot.',
                            'Batas risikomu $20. Dengan SL 25 pips, pakai 0.08 lot.',
                          )}
                        </p>
                        <div className="mt-1.5 flex gap-1.5 text-[9.5px] font-medium tabular-nums">
                          <span className="rounded bg-white/[0.09] px-1.5 py-0.5 text-white">
                            0.08 lot
                          </span>
                          <span className="rounded bg-white/[0.09] px-1.5 py-0.5 text-zinc-300">
                            Max $20
                          </span>
                        </div>
                      </motion.div>

                      {/* Pertanyaan 2: rekap trade mingguan */}
                      <motion.div
                        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: reducedMotion ? 0 : 1.5, duration: 0.26 }}
                        className="ml-10 rounded-2xl rounded-tr-sm bg-white px-3 py-2 text-[11px] leading-snug text-[#09090b]"
                      >
                        {pickLang(lang, 'Recap my trades this week', 'Rekap trade minggu ini dong')}
                      </motion.div>

                      {/* Balasan 2: gaya rekap real ILA AI per pair & Daily Cycle */}
                      <motion.div
                        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: reducedMotion ? 0 : 2.15, duration: 0.28 }}
                        className="mr-3 rounded-2xl rounded-tl-sm border border-white/[0.1] bg-white/[0.04] px-3 py-2.5 text-[11px] leading-snug text-zinc-200"
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 text-[9.5px] font-medium text-emerald-300">
                            <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                            ILA AI
                          </span>
                          <span className="font-mono text-[10px] font-semibold tabular-nums text-emerald-300">
                            +3.4R
                          </span>
                        </div>
                        <p className="mt-1 text-zinc-200">
                          {pickLang(
                            lang,
                            '4 trades this week (3 TP, 1 SL) on ILA 2.0:',
                            'Minggu ini ada 4 trade (3 TP, 1 SL) di ILA 2.0:',
                          )}
                        </p>
                        <div className="mt-1.5 space-y-1 border-t border-white/[0.07] pt-1.5 font-mono text-[10px] tabular-nums">
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-300">XAUUSD · Daily Cycle</span>
                            <span className="text-emerald-300">+2.5R</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-300">EURUSD · Daily Cycle</span>
                            <span className="text-emerald-300">+1.9R</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-zinc-400">NAS100 · Daily Cycle</span>
                            <span className="text-rose-300">-1.0R</span>
                          </div>
                        </div>
                      </motion.div>
                    </div>
                  </div>

                  {/* Bar input statis */}
                  <div className="rounded-xl border border-white/[0.09] bg-black/40 px-3 py-2 text-[10.5px] text-zinc-500">
                    {pickLang(lang, 'Ask about a chart or recap...', 'Tanya chart atau rekap trade...')}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Kontrol 3 tab langkah + progress bar tipis di tab aktif */}
          <div
            role="tablist"
            aria-label={pickLang(lang, 'ILA product flow preview', 'Simulasi alur produk ILA')}
            className="grid shrink-0 grid-cols-3 gap-1 border-t border-white/[0.08] bg-black/45 p-1.5"
          >
            {STEPS.map((step, idx) => {
              const isActive = idx === activeIdx
              const isTargetedTap =
                effectivePhase === 'tap' &&
                ((activeStepId === 'autotrade' && step.id === 'ai') ||
                  (activeStepId === 'ai' && step.id === 'signal'))
              return (
                <button
                  key={step.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => handleSelectStep(idx)}
                  className={cn(
                    'relative overflow-hidden rounded-xl px-2 py-2 text-center text-[11px] font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
                    isActive
                      ? 'bg-white text-[#09090b]'
                      : isTargetedTap
                        ? 'scale-[0.96] bg-white/15 text-white'
                        : 'text-zinc-400 hover:text-white',
                  )}
                >
                  {isActive && !reducedMotion && !paused && (
                    <motion.span
                      key={`progress-${activeIdx}`}
                      aria-hidden="true"
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: activeStep.durationMs / 1000, ease: 'linear' }}
                      className="absolute inset-x-0 bottom-0 h-[2px] origin-left bg-[#09090b]/25"
                    />
                  )}
                  {pickLang(lang, step.labelEn, step.labelId)}
                </button>
              )
            })}
          </div>

          {/* Touch dot pointer animasi (gaya screen recording) */}
          {!reducedMotion && !paused && (
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute z-30 -ml-3 -mt-3 h-6 w-6"
              animate={{
                left: pointerPos.left,
                top: pointerPos.top,
                opacity: effectivePhase === 'idle' ? 0.35 : 0.95,
              }}
              transition={{ duration: 0.65, ease: EASE_OUT_EXPO }}
            >
              {/* Ring ripple saat menyentuh tombol/tab */}
              <motion.span
                key={`ripple-${activeIdx}-${effectivePhase}`}
                className="absolute inset-0 rounded-full border border-white/80"
                initial={{ scale: 0.6, opacity: 0 }}
                animate={
                  effectivePhase === 'tap'
                    ? { scale: [0.8, 1.9], opacity: [0.85, 0] }
                    : { scale: 0.8, opacity: 0 }
                }
                transition={{ duration: 0.45, ease: 'easeOut' }}
              />
              {/* Lingkaran touch dot */}
              <motion.span
                className="absolute inset-[5px] rounded-full border border-white/90 bg-white/35 shadow-[0_0_12px_rgba(255,255,255,0.45)] backdrop-blur-[1px]"
                animate={{ scale: effectivePhase === 'tap' ? 0.78 : 1 }}
                transition={{ duration: 0.14 }}
              />
            </motion.div>
          )}
        </div>
      </div>
    </div>
  )
}
