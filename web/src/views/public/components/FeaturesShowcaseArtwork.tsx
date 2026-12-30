'use client'

import { type CSSProperties, type KeyboardEvent, useId, useRef, useState } from 'react'
import { Link } from '@/lib/router-compat'
import {
  ArrowUpRight,
  Check,
  MessageSquareText,
  Monitor,
  Radio,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Terminal,
  X,
} from 'lucide-react'
import { pickLang, type PublicLang } from '@/lib/public-lang'
import { cn } from '@/lib/utils'

type MotionProps = {
  lang: PublicLang
  active: boolean
  reducedMotion: boolean
}

function revealTransition(visible: boolean, reducedMotion: boolean, delayMs = 0): CSSProperties {
  if (reducedMotion) {
    return {
      opacity: visible ? 1 : 0,
      transform: 'translateY(0)',
      transition: 'opacity 180ms ease',
    }
  }
  return {
    opacity: visible ? 1 : 0,
    transform: visible ? 'translateY(0)' : 'translateY(8px)',
    transition: `opacity var(--motion-enter) var(--ease-out) ${delayMs}ms, transform var(--motion-enter) var(--ease-out) ${delayMs}ms`,
  }
}

function handleTabListKeyDown<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  keys: readonly T[],
  currentKey: T,
  onSelect: (next: T) => void,
  idPrefix: string,
) {
  const index = keys.indexOf(currentKey)
  if (index === -1) return

  let nextIndex: number | null = null
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % keys.length
  else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + keys.length) % keys.length
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = keys.length - 1

  if (nextIndex === null) return
  const nextKey = keys[nextIndex]
  if (!nextKey) return
  event.preventDefault()
  onSelect(nextKey)
  const target = document.getElementById(`${idPrefix}-tab-${nextKey}`)
  target?.focus()
}

/**
 * HeroExecutionPipeline memperlihatkan perjalanan satu contoh setup
 * dari ILA Signal hingga proteksi otomatis di MT5 memakai CSS stagger ringan.
 */
export function HeroExecutionPipeline({
  lang,
  reducedMotion,
}: {
  lang: PublicLang
  reducedMotion: boolean
}) {
  const steps =
    lang === 'en'
      ? [
          {
            step: '01',
            title: 'Signal confirmed',
            detail: 'Liquidity sweep and closed candle',
            meta: '2642.50',
          },
          {
            step: '02',
            title: 'Risk checked',
            detail: '1.0% account risk, NY session',
            meta: '0.25 lot',
          },
          {
            step: '03',
            title: 'Sent to MT5',
            detail: 'Direct via MT5 Local Connector',
            meta: '2642.62',
          },
          {
            step: '04',
            title: 'Profit protected',
            detail: 'Break Even and Partial Close active',
            meta: 'Protected',
          },
        ]
      : [
          {
            step: '01',
            title: 'Sinyal terkonfirmasi',
            detail: 'Sweep likuiditas dan candle tutup',
            meta: '2642.50',
          },
          {
            step: '02',
            title: 'Risiko diperiksa',
            detail: 'Risiko 1.0% akun, sesi NY',
            meta: '0.25 lot',
          },
          {
            step: '03',
            title: 'Masuk ke MT5',
            detail: 'Langsung lewat Konektor Lokal MT5',
            meta: '2642.62',
          },
          {
            step: '04',
            title: 'Profit ikut dijaga',
            detail: 'Break Even dan Partial Close aktif',
            meta: 'Terjaga',
          },
        ]

  return (
    <div className="rounded-2xl border border-zinc-200/90 bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[13px] font-semibold text-[#09090b] tabular-nums">
            XAUUSD
          </span>
          <span className="rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-[11px] font-medium text-[#3f3f46]">
            H1 / M5
          </span>
          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
            BUY
          </span>
        </div>
        <span className="text-[11.5px] text-[#52525b]">
          {pickLang(lang, 'Sample flow', 'Contoh alur')}
        </span>
      </div>

      <ol className="relative mt-5 space-y-4">
        <span
          aria-hidden="true"
          className="absolute bottom-3 left-[11px] top-3 w-px bg-zinc-200"
        />
        {steps.map((item, idx) => (
          <li
            key={item.step}
            className={cn(
              'relative flex items-start justify-between gap-4 pl-8',
              !reducedMotion && 'ui-stagger-item',
            )}
            style={
              reducedMotion
                ? undefined
                : ({ '--stagger-index': idx } as CSSProperties)
            }
          >
            <span
              aria-hidden="true"
              className={cn(
                'absolute left-0 top-0.5 flex h-6 w-6 items-center justify-center rounded-full border font-mono text-[10px] font-semibold tabular-nums',
                idx === steps.length - 1
                  ? 'border-[#09090b] bg-[#09090b] text-white'
                  : 'border-zinc-300 bg-white text-[#3f3f46]',
              )}
            >
              {item.step}
            </span>
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold text-[#09090b]">{item.title}</p>
              <p className="mt-0.5 text-[12.5px] text-[#52525b]">{item.detail}</p>
            </div>
            <span
              className={cn(
                'shrink-0 font-mono text-[12px] font-medium tabular-nums',
                idx === steps.length - 1 ? 'text-emerald-700' : 'text-[#18181b]',
              )}
            >
              {item.meta}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

type StyleTab = 'scalping' | 'intraday' | 'swing'
const STYLE_TAB_KEYS: readonly StyleTab[] = ['scalping', 'intraday', 'swing']

/**
 * RadarMatrixShowcase menampilkan pilihan gaya trading dan cakupan pair ILA Signal
 * secara interaktif dengan tinggi panel stabil dan WAI-ARIA tab lengkap.
 */
export function RadarMatrixShowcase({ lang, active, reducedMotion }: MotionProps) {
  const uid = useId().replace(/:/g, '')
  const [tab, setTab] = useState<StyleTab>('intraday')
  const visible = active || reducedMotion

  const tabs: { key: StyleTab; label: string }[] = [
    { key: 'scalping', label: 'Scalping' },
    { key: 'intraday', label: 'Intraday' },
    { key: 'swing', label: 'Swing' },
  ]

  const rowsByTab: Record<
    StyleTab,
    { cycle: string; pairFlow: string; session: string }[]
  > = {
    scalping: [
      {
        cycle: 'Micro',
        pairFlow: pickLang(lang, 'M15 bias to M1 entry', 'Arah M15 ke entry M1'),
        session: pickLang(lang, 'Asia, London, and NY open', 'Bukaan Asia, London, dan NY'),
      },
    ],
    intraday: [
      {
        cycle: 'Intraday A',
        pairFlow: pickLang(lang, 'H1 bias to M5 entry', 'Arah H1 ke entry M5'),
        session: pickLang(lang, 'Asia, London, and NY', 'Sesi Asia, London, dan NY'),
      },
      {
        cycle: 'Intraday B',
        pairFlow: pickLang(lang, 'H4 bias to M15 entry', 'Arah H4 ke entry M15'),
        session: pickLang(lang, 'All active sessions', 'Sepanjang sesi aktif'),
      },
    ],
    swing: [
      {
        cycle: 'Daily',
        pairFlow: pickLang(lang, 'D1 bias to H1 entry', 'Arah D1 ke entry H1'),
        session: pickLang(lang, 'Multi-session flow', 'Struktur lintas sesi'),
      },
      {
        cycle: 'Weekly',
        pairFlow: pickLang(lang, 'W1 bias to H4 entry', 'Arah W1 ke entry H4'),
        session: pickLang(lang, 'Weekly range', 'Pergerakan mingguan'),
      },
    ],
  }

  const strategies = [
    {
      name: 'ILA 2.0',
      detail: pickLang(
        lang,
        'Daily market structure on your chosen pairs',
        'Struktur pasar harian di pair pilihanmu',
      ),
    },
    {
      name: 'ILA 3.0',
      detail: pickLang(
        lang,
        'Stricter liquidity filtering across all pairs',
        'Penyaringan likuiditas lanjutan di semua pair',
      ),
    },
  ]

  const assets = [
    { group: 'Forex', pairs: 'EURUSD, GBPUSD, USDJPY' },
    { group: pickLang(lang, 'Gold', 'Emas'), pairs: 'XAUUSD' },
    { group: pickLang(lang, 'Indices', 'Indeks'), pairs: 'NAS100, US30' },
    { group: pickLang(lang, 'Crypto', 'Kripto'), pairs: 'BTCUSD, ETHUSD' },
  ]

  const activeRows = rowsByTab[tab]

  return (
    <div style={revealTransition(visible, reducedMotion, 60)}>
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-300/80">
        <div
          role="tablist"
          aria-label={pickLang(lang, 'Trading styles', 'Pilihan gaya trading')}
          className="flex items-center gap-6"
        >
          {tabs.map((item) => {
            const selected = tab === item.key
            return (
              <button
                key={item.key}
                id={`${uid}-tab-${item.key}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`${uid}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setTab(item.key)}
                onKeyDown={(e) =>
                  handleTabListKeyDown(e, STYLE_TAB_KEYS, item.key, setTab, uid)
                }
                className={cn(
                  'relative min-h-[40px] pb-3 pt-1 text-[14px] press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2 sm:min-h-0',
                  selected
                    ? 'font-semibold text-[#09090b]'
                    : 'font-medium text-[#52525b] hover:text-[#09090b]',
                )}
              >
                {item.label}
                {selected ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#09090b]"
                  />
                ) : null}
              </button>
            )
          })}
        </div>
        <span className="inline-flex items-center gap-1.5 pb-3 text-[12.5px] text-[#52525b]">
          <Radio className="h-3.5 w-3.5 text-[#09090b]" aria-hidden="true" />
          {pickLang(lang, 'Confirmed on candle close', 'Konfirmasi setelah candle tutup')}
        </span>
      </div>

      <div
        id={`${uid}-panel`}
        role="tabpanel"
        aria-labelledby={`${uid}-tab-${tab}`}
        className="min-h-[164px]"
      >
        <ul key={tab} className="divide-y divide-zinc-200/90 animate-fade-in">
          {activeRows.map((row) => (
            <li
              key={row.cycle}
              className="flex flex-col gap-1.5 py-5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6"
            >
              <div>
                <p className="text-[16px] font-semibold tracking-tight text-[#09090b]">
                  {row.cycle}
                </p>
                <p className="mt-0.5 font-mono text-[12.5px] text-[#52525b] tabular-nums">
                  {row.pairFlow}
                </p>
              </div>
              <p className="text-[13.5px] font-medium text-[#18181b] sm:text-right">
                {row.session}
              </p>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-8 border-t border-zinc-300/80 pt-6 sm:grid-cols-2">
        <div>
          <p className="text-[12.5px] font-semibold text-[#09090b]">
            {pickLang(lang, 'Strategies', 'Pilihan strategi')}
          </p>
          <dl className="mt-3 space-y-2.5 text-[13px]">
            {strategies.map((s) => (
              <div key={s.name} className="flex items-baseline gap-3">
                <dt className="shrink-0 font-mono text-[12px] font-semibold text-[#09090b]">
                  {s.name}
                </dt>
                <dd className="text-[#52525b]">{s.detail}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div>
          <p className="text-[12.5px] font-semibold text-[#09090b]">
            {pickLang(lang, 'Markets covered', 'Cakupan aset')}
          </p>
          <dl className="mt-3 space-y-2 text-[13px]">
            {assets.map((asset) => (
              <div key={asset.group} className="flex items-baseline justify-between gap-4">
                <dt className="font-medium text-[#18181b]">{asset.group}</dt>
                <dd className="text-right font-mono text-[12px] text-[#52525b] tabular-nums">
                  {asset.pairs}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  )
}

/**
 * TelegramExecutionCard adalah simulasi kartu sinyal Telegram ILA agar
 * pengunjung bisa langsung mencoba alur konfirmasi 1-tap.
 */
export function TelegramExecutionCard({ lang, active, reducedMotion }: MotionProps) {
  const [decision, setDecision] = useState<'idle' | 'executed' | 'skipped'>('idle')
  const executeBtnRef = useRef<HTMLButtonElement>(null)
  const resetBtnRef = useRef<HTMLButtonElement>(null)
  const visible = active || reducedMotion

  const handleChoose = (next: 'executed' | 'skipped') => {
    setDecision(next)
    requestAnimationFrame(() => resetBtnRef.current?.focus())
  }

  const handleReset = () => {
    setDecision('idle')
    requestAnimationFrame(() => executeBtnRef.current?.focus())
  }

  return (
    <div
      className="flex flex-col justify-between rounded-2xl border border-white/[0.12] bg-[#0d0d10] p-6"
      style={revealTransition(visible, reducedMotion, 50)}
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15.5px] font-semibold text-white">
            {pickLang(lang, '1-Tap Confirmation in Telegram', 'Konfirmasi 1-tap di Telegram')}
          </h3>
          <span className="text-[11.5px] text-zinc-400">
            {pickLang(lang, 'Interactive preview', 'Coba langsung')}
          </span>
        </div>
        <p className="mt-2 text-[13.5px] leading-relaxed text-zinc-400">
          {pickLang(
            lang,
            'When a setup arrives in Telegram, tap once to execute or skip. Lot size is already calculated from your risk rules.',
            'Begitu sinyal keluar di Telegram, tombol eksekusi atau lewati langsung muncul. Ukuran lot sudah dihitung dari batas risikomu.',
          )}
        </p>

        <div className="mt-5 border-t border-white/10 pt-5">
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <span className="font-semibold text-white">BUY XAUUSD</span>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">H1 / M5</span>
          </div>
          <p className="mt-1 text-[12px] text-zinc-400">
            {pickLang(
              lang,
              'Liquidity sweep and closed M5 candle',
              'Sweep likuiditas dan candle tutup M5',
            )}
          </p>

          <dl className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-2 border-y border-white/10 py-3 font-mono text-[12px] tabular-nums">
            <div className="flex justify-between gap-2">
              <dt className="text-zinc-400">Entry</dt>
              <dd className="text-zinc-100">2642.50</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-zinc-400">RR</dt>
              <dd className="text-emerald-400">1 : 3.0</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-zinc-400">SL</dt>
              <dd className="text-zinc-200">2634.50</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-zinc-400">TP</dt>
              <dd className="text-zinc-200">2666.50</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="mt-4 min-h-[44px]">
        {decision === 'idle' ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 animate-fade-in">
            <button
              ref={executeBtnRef}
              type="button"
              onClick={() => handleChoose('executed')}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-[12.5px] font-semibold text-[#09090b] press hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0d10]"
            >
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {pickLang(lang, 'Execute 0.25 lot', 'Eksekusi 0.25 lot')}
            </button>
            <button
              type="button"
              onClick={() => handleChoose('skipped')}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-white/15 px-3.5 py-2 text-[12.5px] font-medium text-zinc-200 press hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0d10]"
            >
              <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {pickLang(lang, 'Skip', 'Lewati')}
            </button>
          </div>
        ) : (
          <div
            role="status"
            aria-live="polite"
            className="flex min-h-[42px] items-center justify-between gap-3 rounded-lg border border-white/[0.12] bg-white/[0.05] px-3.5 py-1.5 animate-fade-in"
          >
            <p className="text-[12.5px] text-zinc-200">
              {decision === 'executed'
                ? pickLang(
                    lang,
                    'Order sent to MT5, 0.25 lot queued',
                    'Order dikirim ke MT5, 0.25 lot diproses',
                  )
                : pickLang(
                    lang,
                    'Setup skipped and logged in journal',
                    'Setup dilewati dan dicatat di jurnal',
                  )}
            </p>
            <button
              ref={resetBtnRef}
              type="button"
              onClick={handleReset}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium text-zinc-300 press hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0d10]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              {pickLang(lang, 'Reset', 'Ulangi')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * ConnectorFlowPanel menunjukkan jalur eksekusi otomatis melalui konektor lokal
 * langsung ke akun broker MT5 milik pengguna.
 */
export function ConnectorFlowPanel({ lang, active, reducedMotion }: MotionProps) {
  const visible = active || reducedMotion
  const channels = [
    { icon: Terminal, label: 'MT5 EA', note: pickLang(lang, 'Ready-to-run .ex5', 'EA siap pakai') },
    {
      icon: Monitor,
      label: 'Windows Desktop',
      note: pickLang(lang, 'Auto-update EA', 'Update EA otomatis'),
    },
    { icon: Smartphone, label: 'Android', note: pickLang(lang, 'Mobile bridge', 'Konektor mobile') },
  ]

  const notes =
    lang === 'en'
      ? [
          'Your funds stay in your own MT5 broker account.',
          'Each connected account keeps its own lot size and risk cap.',
          'Connector heartbeat stays visible live in your dashboard.',
        ]
      : [
          'Dana tetap ada di akun trading MT5 atas namamu sendiri.',
          'Tiap akun punya ukuran lot dan batas risiko masing-masing.',
          'Status koneksi konektor selalu terpantau langsung di dashboard.',
        ]

  return (
    <div
      className="flex flex-col justify-between rounded-2xl border border-white/[0.12] bg-[#0d0d10] p-6"
      style={revealTransition(visible, reducedMotion, 110)}
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15.5px] font-semibold text-white">
            {pickLang(lang, 'Full Auto via Local Connector', 'Jalan otomatis lewat perangkatmu')}
          </h3>
          <span className="font-mono text-[11px] text-emerald-400">MT5 Direct</span>
        </div>
        <p className="mt-2 text-[13.5px] leading-relaxed text-zinc-400">
          {pickLang(
            lang,
            'Install the Local Connector on MT5 EA, Windows, or Android so orders go straight to your account without storing broker logins on our servers.',
            'Pasang Konektor Lokal di MT5 EA, Windows, atau Android supaya order masuk langsung ke akun trading tanpa simpan login broker di server kami.',
          )}
        </p>

        <div className="mt-5 grid grid-cols-1 gap-3 border-y border-white/10 py-4 sm:grid-cols-3 sm:gap-2.5">
          {channels.map((ch) => {
            const Icon = ch.icon
            return (
              <div key={ch.label} className="flex items-start gap-2.5 sm:block sm:space-y-1">
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-zinc-200 sm:mt-0" aria-hidden="true" />
                <div>
                  <p className="text-[12.5px] font-semibold text-white">{ch.label}</p>
                  <p className="text-[11.5px] text-zinc-400">{ch.note}</p>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <ul className="mt-4 space-y-2 text-[13px] text-zinc-300">
        {notes.map((line) => (
          <li key={line} className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
            <span>{line}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * PositionProtectionDiagram menampilkan alur Auto Position Management
 * (Break Even, Partial Close, dan kunci profit bertahap) dengan kurva SVG
 * untuk layar sedang/lebar dan kartu step HTML yang terbaca jelas di mobile.
 */
export function PositionProtectionDiagram({ lang, active, reducedMotion }: MotionProps) {
  const uid = useId().replace(/:/g, '')
  const visible = active || reducedMotion

  const milestones = [
    {
      step: '01',
      x: 110,
      y: 146,
      delay: 140,
      label: pickLang(lang, 'Entry Fill', 'Harga Masuk'),
      sub: '2642.62',
      mobileDetail: pickLang(
        lang,
        'Initial SL placed at 2634.50',
        'SL awal terpasang di 2634.50',
      ),
    },
    {
      step: '02',
      x: 345,
      y: 98,
      delay: 300,
      label: '+1R · Break Even',
      sub: pickLang(lang, 'SL moves to entry', 'SL geser ke entry'),
      mobileDetail: pickLang(
        lang,
        'Stop Loss shifts to broker entry fill',
        'Stop Loss pindah ke titik impas',
      ),
    },
    {
      step: '03',
      x: 565,
      y: 62,
      delay: 460,
      label: '+1.5R · Partial Close',
      sub: pickLang(lang, 'Close 50% lot', 'Tutup 50% lot'),
      mobileDetail: pickLang(
        lang,
        'Locks part of the profit while the rest runs',
        'Ambil sebagian profit, sisanya lanjut jalan',
      ),
    },
    {
      step: '04',
      x: 760,
      y: 38,
      delay: 600,
      label: pickLang(lang, '+2R · Profit Lock', '+2R · Kunci Profit'),
      sub: pickLang(lang, 'SL steps up', 'SL ikut naik'),
      mobileDetail: pickLang(
        lang,
        'Trailing SL protects open gains step by step',
        'SL naik bertahap mengawal profit yang sudah didapat',
      ),
    },
  ]

  const slPath = 'M 345 146 L 565 146 L 565 118 L 760 118 L 760 90 L 845 90'
  const pricePath =
    'M 40 162 L 110 146 C 190 126 255 130 345 98 C 430 68 490 80 565 62 C 640 44 695 50 760 38 L 845 20'

  return (
    <div
      className="rounded-2xl border border-white/[0.12] bg-[#0d0d10] p-6"
      style={revealTransition(visible, reducedMotion, 140)}
    >
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h3 className="text-[17px] font-semibold tracking-tight text-white">
            {pickLang(lang, 'Auto Position Management', 'Posisi berjalan ikut dijaga otomatis')}
          </h3>
          <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-zinc-400">
            {pickLang(
              lang,
              'Once your order is open, ILA shifts SL to Break Even, takes Partial Close at your target, and steps SL up as price keeps moving.',
              'Setelah order masuk, sistem bantu geser SL ke titik impas (Break Even), ambil sebagian profit (Partial Close), lalu kunci profit bertahap saat harga lanjut jalan.',
            )}
          </p>
        </div>
        <span className="font-mono text-[11.5px] text-zinc-400">
          {pickLang(lang, 'Anchored to broker fill', 'Mengacu ke harga fill broker')}
        </span>
      </div>

      {/* Desktop & tablet: diagram vektor kurva harga + mask reveal garis SL putus-putus */}
      <div className="mt-6 hidden sm:block">
        <svg
          viewBox="0 0 880 202"
          fill="none"
          className="h-auto w-full"
          role="img"
          aria-label={pickLang(
            lang,
            'Auto Position Management flow from Entry Fill to Break Even, Partial Close, and stepped Profit Lock',
            'Alur Auto Position Management dari Harga Masuk ke Break Even, Partial Close, dan Kunci Profit bertahap',
          )}
        >
          <defs>
            <linearGradient id={`${uid}-price`} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#a1a1aa" />
              <stop offset="50%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#34d399" />
            </linearGradient>
            {/* Mask solid agar strokeDasharray="5 4" pada garis SL tetap utuh saat digambar */}
            <mask id={`${uid}-sl-mask`}>
              <path
                d={slPath}
                stroke="#ffffff"
                strokeWidth="8"
                fill="none"
                pathLength={1}
                strokeDasharray={1}
                strokeDashoffset={visible ? 0 : 1}
                style={{
                  transition: reducedMotion
                    ? 'none'
                    : 'stroke-dashoffset 820ms var(--ease-in-out) 220ms',
                }}
              />
            </mask>
          </defs>

          {/* Garis SL awal */}
          <line
            x1="40"
            y1="178"
            x2="345"
            y2="178"
            stroke="#52525b"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
          <text x="40" y="194" fill="#a1a1aa" fontSize="11" fontFamily="monospace">
            {pickLang(lang, 'Initial SL', 'SL Awal')}
          </text>

          {/* Garis proteksi SL putus-putus yang ter-reveal lewat mask */}
          <path
            d={slPath}
            stroke="#34d399"
            strokeOpacity="0.8"
            strokeWidth="1.6"
            strokeDasharray="5 4"
            mask={`url(#${uid}-sl-mask)`}
          />

          {/* Kurva pergerakan harga */}
          <path
            d={pricePath}
            stroke={`url(#${uid}-price)`}
            strokeWidth="2.2"
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={visible ? 0 : 1}
            style={{
              transition: reducedMotion ? 'none' : 'stroke-dashoffset 850ms var(--ease-in-out)',
            }}
          />

          {milestones.map((m) => (
            <g
              key={m.step}
              style={{
                opacity: visible ? 1 : 0,
                transform: visible ? 'scale(1)' : 'scale(0.94)',
                transformBox: 'fill-box',
                transformOrigin: 'center',
                transition: reducedMotion
                  ? 'opacity 180ms ease'
                  : `opacity 240ms var(--ease-out) ${m.delay}ms, transform 240ms var(--ease-out) ${m.delay}ms`,
              }}
            >
              <circle cx={m.x} cy={m.y} r="5" fill="#0d0d10" stroke="#ffffff" strokeWidth="2" />
              <text
                x={m.x}
                y={m.y - 16}
                textAnchor="middle"
                fill="#ffffff"
                fontSize="12"
                fontWeight="600"
              >
                {m.label}
              </text>
              <text
                x={m.x}
                y={m.y + 22}
                textAnchor="middle"
                fill="#a1a1aa"
                fontSize="11"
                fontFamily="monospace"
              >
                {m.sub}
              </text>
            </g>
          ))}
        </svg>
      </div>

      {/* Mobile: visual kurva kompak khusus layar kecil + timeline tahap terhubung */}
      <div className="mt-5 sm:hidden">
        <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3">
          <svg
            viewBox="0 0 360 156"
            fill="none"
            className="h-auto w-full"
            role="img"
            aria-label={pickLang(
              lang,
              'Auto Position Management chart from Entry to Break Even, Partial Close, and Profit Lock',
              'Grafik Auto Position Management dari Harga Masuk ke Break Even, Partial Close, dan Kunci Profit',
            )}
          >
            <defs>
              <linearGradient id={`${uid}-price-mobile`} x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#a1a1aa" />
                <stop offset="50%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#34d399" />
              </linearGradient>
              <linearGradient id={`${uid}-area-mobile`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#34d399" stopOpacity="0.14" />
                <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Garis bantu halus */}
            <line x1="16" y1="48" x2="344" y2="48" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1" />
            <line x1="16" y1="96" x2="344" y2="96" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1" />

            {/* Area lembut di bawah kurva harga */}
            <path
              d="M 16 120 L 48 108 C 80 96 104 98 136 76 C 168 54 196 62 228 48 C 260 36 284 40 310 28 L 344 16 L 344 132 L 16 132 Z"
              fill={`url(#${uid}-area-mobile)`}
            />

            {/* Garis SL Awal */}
            <line
              x1="16"
              y1="132"
              x2="136"
              y2="132"
              stroke="#71717a"
              strokeWidth="1.2"
              strokeDasharray="4 4"
            />
            <text x="16" y="148" fill="#a1a1aa" fontSize="10" fontFamily="monospace">
              {pickLang(lang, 'Initial SL', 'SL Awal')}
            </text>

            {/* Tangga garis proteksi SL yang ikut naik */}
            <path
              d="M 136 108 L 228 108 L 228 86 L 310 86 L 310 64 L 344 64"
              stroke="#34d399"
              strokeOpacity="0.85"
              strokeWidth="1.6"
              strokeDasharray="4 3"
            />
            <text
              x="344"
              y="148"
              textAnchor="end"
              fill="#34d399"
              fontSize="10"
              fontFamily="monospace"
            >
              {pickLang(lang, 'Stepped SL', 'SL Proteksi')}
            </text>

            {/* Kurva pergerakan harga */}
            <path
              d="M 16 120 L 48 108 C 80 96 104 98 136 76 C 168 54 196 62 228 48 C 260 36 284 40 310 28 L 344 16"
              stroke={`url(#${uid}-price-mobile)`}
              strokeWidth="2.2"
              strokeLinecap="round"
            />

            {[
              { x: 48, y: 108, tag: pickLang(lang, '01 Entry', '01 Masuk') },
              { x: 136, y: 76, tag: '02 +1R BE' },
              { x: 228, y: 48, tag: '03 +1.5R' },
              { x: 310, y: 28, tag: '04 +2R' },
            ].map((pt, idx) => (
              <g key={pt.tag}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r="4.5"
                  fill="#0d0d10"
                  stroke={idx === 3 ? '#34d399' : '#ffffff'}
                  strokeWidth="2"
                />
                <text
                  x={pt.x}
                  y={pt.y - 11}
                  textAnchor="middle"
                  fill={idx === 3 ? '#34d399' : '#ffffff'}
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="monospace"
                >
                  {pt.tag}
                </text>
              </g>
            ))}
          </svg>
        </div>

        <ol className="relative mt-4 space-y-3 pl-1">
          <span
            aria-hidden="true"
            className="absolute bottom-4 left-[15px] top-4 w-px bg-white/15"
          />
          {milestones.map((m, idx) => (
            <li key={m.step} className="relative flex items-start gap-3 pl-8">
              <span
                className={cn(
                  'absolute left-0 top-0.5 flex h-6 w-6 items-center justify-center rounded-full border font-mono text-[10px] font-semibold tabular-nums',
                  idx === milestones.length - 1
                    ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/20 bg-[#0d0d10] text-white',
                )}
              >
                {m.step}
              </span>
              <div
                className={cn(
                  'min-w-0 flex-1',
                  idx < milestones.length - 1 && 'border-b border-white/[0.07] pb-3',
                )}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-[13px] font-semibold text-white">{m.label}</p>
                  <span className="shrink-0 font-mono text-[10.5px] text-emerald-300/90">
                    {m.sub}
                  </span>
                </div>
                <p className="mt-0.5 text-[12px] leading-relaxed text-zinc-400">
                  {m.mobileDetail}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

type AiChannelTab = 'private' | 'discord'
const AI_CHANNEL_KEYS: readonly AiChannelTab[] = ['private', 'discord']

type AiPromptSample = {
  id: string
  prompt: string
  reply: string
  metrics: { label: string; value: string; tone?: 'emerald' }[]
}

/**
 * IlaAiAssistantShowcase memperlihatkan cara kerja ILA AI secara langsung
 * untuk mode Private ILA AI (dashboard) maupun Discord ILA AI (komunitas).
 */
export function IlaAiAssistantShowcase({
  lang,
  active,
  reducedMotion,
  discordUrl,
}: MotionProps & { discordUrl?: string }) {
  const uid = useId().replace(/:/g, '')
  const [channel, setChannel] = useState<AiChannelTab>('private')
  const [promptIdx, setPromptIdx] = useState(0)
  const visible = active || reducedMotion

  const samples: [AiPromptSample, ...AiPromptSample[]] =
    lang === 'en'
      ? [
          {
            id: 'xau-setup',
            prompt: 'Why is XAUUSD a valid BUY in NY?',
            reply:
              'H1 structure is still bullish. Price swept London session liquidity and closed an M5 confirmation candle. The setup maps Entry at 2642.50, SL at 2634.50, and TP at 2666.50.',
            metrics: [
              { label: 'Entry', value: '2642.50' },
              { label: 'SL', value: '2634.50' },
              { label: 'RR', value: '1 : 3.0', tone: 'emerald' },
            ],
          },
          {
            id: 'eur-news',
            prompt: 'Is EURUSD safe before USD news?',
            reply:
              'High-impact USD release is 18 minutes away. Spreads usually widen right before release, so waiting for the post-news candle close keeps your stop loss safer.',
            metrics: [
              { label: 'Window', value: 'Pre-news' },
              { label: 'Bias', value: 'Wait close' },
              { label: 'Risk rule', value: 'Max 1.0%' },
            ],
          },
          {
            id: 'lot-calc',
            prompt: 'Lot size for $2,000 at 1% risk?',
            reply:
              'With $2,000 equity and 1% risk, your maximum loss is $20. Against an 80-pip Stop Loss on XAUUSD, keep position size at 0.02 lot so drawdown stays inside your cap.',
            metrics: [
              { label: 'Max risk', value: '$20' },
              { label: 'SL distance', value: '80 pip' },
              { label: 'Lot size', value: '0.02 lot', tone: 'emerald' },
            ],
          },
        ]
      : [
          {
            id: 'xau-setup',
            prompt: 'Kenapa XAUUSD valid BUY di sesi NY?',
            reply:
              'Struktur H1 masih naik. Harga baru menyapu likuiditas sesi London lalu menutup candle konfirmasi di M5. Rencana utamanya entry di 2642.50, SL di 2634.50, dan target di 2666.50.',
            metrics: [
              { label: 'Entry', value: '2642.50' },
              { label: 'SL', value: '2634.50' },
              { label: 'RR', value: '1 : 3.0', tone: 'emerald' },
            ],
          },
          {
            id: 'eur-news',
            prompt: 'Aman masuk EURUSD menjelang news USD?',
            reply:
              'Rilis berita USD berdampak tinggi tinggal 18 menit lagi. Spread biasanya melebar sebelum rilis, jadi menunggu candle tutup setelah berita bikin batas risikomu jauh lebih terjaga.',
            metrics: [
              { label: 'Kondisi', value: 'Jelang news' },
              { label: 'Saran', value: 'Tunggu tutup' },
              { label: 'Aturan', value: 'Maks. 1.0%' },
            ],
          },
          {
            id: 'lot-calc',
            prompt: 'Hitung lot modal $2.000 risiko 1%',
            reply:
              'Dengan modal $2.000 dan risiko 1%, batas rugi per transaksi adalah $20. Untuk jarak SL 80 pip di XAUUSD, ukuran aman yang dipakai adalah 0.02 lot supaya tetap di dalam batas.',
            metrics: [
              { label: 'Batas rugi', value: '$20' },
              { label: 'Jarak SL', value: '80 pip' },
              { label: 'Ukuran lot', value: '0.02 lot', tone: 'emerald' },
            ],
          },
        ]

  const current = samples[promptIdx] ?? samples[0]
  const cleanDiscord = discordUrl?.trim()

  return (
    <div style={revealTransition(visible, reducedMotion, 60)}>
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-300/80">
        <div
          role="tablist"
          aria-label={pickLang(lang, 'ILA AI access mode', 'Mode akses ILA AI')}
          className="flex items-center gap-6"
        >
          <button
            id={`${uid}-tab-private`}
            type="button"
            role="tab"
            aria-selected={channel === 'private'}
            aria-controls={`${uid}-panel`}
            tabIndex={channel === 'private' ? 0 : -1}
            onClick={() => setChannel('private')}
            onKeyDown={(e) =>
              handleTabListKeyDown(e, AI_CHANNEL_KEYS, 'private', setChannel, uid)
            }
            className={cn(
              'relative min-h-[40px] pb-3 pt-1 text-[14px] press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2 sm:min-h-0',
              channel === 'private'
                ? 'font-semibold text-[#09090b]'
                : 'font-medium text-[#52525b] hover:text-[#09090b]',
            )}
          >
            Private ILA AI
            {channel === 'private' ? (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[2px] bg-[#09090b]"
              />
            ) : null}
          </button>
          <button
            id={`${uid}-tab-discord`}
            type="button"
            role="tab"
            aria-selected={channel === 'discord'}
            aria-controls={`${uid}-panel`}
            tabIndex={channel === 'discord' ? 0 : -1}
            onClick={() => setChannel('discord')}
            onKeyDown={(e) =>
              handleTabListKeyDown(e, AI_CHANNEL_KEYS, 'discord', setChannel, uid)
            }
            className={cn(
              'relative min-h-[40px] pb-3 pt-1 text-[14px] press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2 sm:min-h-0',
              channel === 'discord'
                ? 'font-semibold text-[#09090b]'
                : 'font-medium text-[#52525b] hover:text-[#09090b]',
            )}
          >
            Discord ILA AI
            {channel === 'discord' ? (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[2px] bg-[#09090b]"
              />
            ) : null}
          </button>
        </div>

        <span className="pb-3 font-mono text-[12px] text-[#52525b] tabular-nums">
          {channel === 'private'
            ? pickLang(lang, '15–35/day, reset 00:00 WIB', '15–35 tanya/hari, reset 00:00 WIB')
            : pickLang(lang, 'Shared community access', 'Akses bareng komunitas')}
        </span>
      </div>

      {/* Jendela percakapan chat */}
      <div className="mt-5 overflow-hidden rounded-2xl border border-zinc-200/90 bg-white">
        {/* Thread chat: bubble user di kanan + balasan ILA AI di kiri */}
        <div
          id={`${uid}-panel`}
          role="tabpanel"
          aria-labelledby={`${uid}-tab-${channel}`}
          aria-live="polite"
          className="min-h-[236px] p-5 sm:p-6"
        >
          <div key={`${channel}-${current.id}`} className="space-y-4 animate-fade-in">
            {/* Pesan pengguna */}
            <div className="flex justify-end">
              <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#09090b] px-4 py-2.5 text-[13.5px] leading-relaxed text-white">
                {current.prompt}
              </p>
            </div>

            {/* Balasan ILA AI */}
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-zinc-200 bg-[#f5f5f7] text-[#09090b]"
              >
                <MessageSquareText className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 max-w-[90%] space-y-1.5">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="font-semibold text-[#09090b]">
                    {channel === 'private' ? 'Private ILA AI' : 'Discord ILA AI'}
                  </span>
                  <span className="font-mono text-[11px] text-[#52525b]">
                    {channel === 'private'
                      ? pickLang(lang, 'Dashboard', 'Dashboard')
                      : '#ila-ai'}
                  </span>
                </div>
                <div className="rounded-2xl rounded-tl-sm bg-[#f5f5f7] px-4 py-3 text-[13.5px] leading-relaxed text-[#18181b]">
                  <p>{current.reply}</p>
                  <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 border-t border-zinc-200/80 pt-2.5 font-mono text-[12px] tabular-nums">
                    {current.metrics.map((m) => (
                      <div key={m.label} className="flex items-baseline gap-1.5">
                        <dt className="text-[#52525b]">{m.label}</dt>
                        <dd
                          className={cn(
                            'font-semibold',
                            m.tone === 'emerald' ? 'text-emerald-700' : 'text-[#09090b]',
                          )}
                        >
                          {m.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bar bawah chat: pilihan pertanyaan interaktif */}
        <div className="border-t border-zinc-100 bg-[#fafafa] px-4 py-3.5 sm:px-5">
          <p className="text-[11.5px] font-medium text-[#52525b]">
            {pickLang(lang, 'Try another question:', 'Coba pertanyaan lain:')}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {samples.map((item, idx) => {
              const isSelected = idx === promptIdx
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setPromptIdx(idx)}
                  className={cn(
                    'min-h-[34px] rounded-full border px-3 py-1 text-left text-[12px] font-medium press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-1',
                    isSelected
                      ? 'border-[#09090b] bg-[#09090b] text-white'
                      : 'border-zinc-200 bg-white text-[#3f3f46] hover:border-zinc-300 hover:text-[#09090b]',
                  )}
                >
                  {item.prompt}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#52525b]">
        <p>
          {pickLang(
            lang,
            'Sample response for preview. ILA AI helps read market context, not financial advice.',
            'Contoh respons untuk gambaran fitur. ILA AI membantu membaca konteks market, bukan saran investasi.',
          )}
        </p>
        {channel === 'discord' && cleanDiscord ? (
          <a
            href={cleanDiscord}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
          >
            {pickLang(lang, 'Join Discord', 'Gabung Discord')}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </div>
  )
}

type JournalTab = 'filled' | 'offline'
const JOURNAL_TAB_KEYS: readonly JournalTab[] = ['filled', 'offline']

/**
 * RiskAndJournalShowcase memadukan aturan risiko per akun dan catatan eksekusi
 * secara frameless editorial agar seragam dengan section ILA Signal dan ILA AI.
 */
export function RiskAndJournalShowcase({ lang, active, reducedMotion }: MotionProps) {
  const uid = useId().replace(/:/g, '')
  const [journalTab, setJournalTab] = useState<JournalTab>('filled')
  const visible = active || reducedMotion

  const rules =
    lang === 'en'
      ? [
          { label: 'Risk per trade', value: '1.0% equity' },
          { label: 'Daily order cap', value: 'Max 3 orders' },
          { label: 'Daily loss limit', value: 'Stop at -3.0%' },
          { label: 'Active sessions', value: 'Asia, London, NY' },
          { label: 'Duplicate setup', value: 'Blocked automatically' },
        ]
      : [
          { label: 'Risiko per transaksi', value: '1.0% ekuitas' },
          { label: 'Batas order harian', value: 'Maks. 3 order' },
          { label: 'Batas rugi harian', value: 'Berhenti di -3.0%' },
          { label: 'Sesi aktif', value: 'Asia, London, NY' },
          { label: 'Setup dobel di pair sama', value: 'Ditolak otomatis' },
        ]

  return (
    <div className="grid items-start gap-12 lg:grid-cols-12 lg:gap-16">
      {/* Kiri: Aturan Risiko per Akun (frameless editorial) */}
      <div
        className="lg:col-span-5"
        style={revealTransition(visible, reducedMotion, 50)}
      >
        <div className="border-b border-zinc-300/80 pb-3">
          <h3 className="text-[15px] font-semibold tracking-tight text-[#09090b]">
            {pickLang(lang, 'Per-account risk limits', 'Aturan risiko per akun')}
          </h3>
        </div>
        <p className="mt-4 text-[14px] leading-relaxed text-[#52525b]">
          {pickLang(
            lang,
            'Each trading account keeps its own rules. New orders stop automatically once your daily cap is hit.',
            'Tiap akun trading menyimpan batas masing-masing. Order baru langsung berhenti begitu batas harianmu tercapai.',
          )}
        </p>

        <dl className="mt-5 divide-y divide-zinc-200/90 border-y border-zinc-200/90">
          {rules.map((rule) => (
            <div
              key={rule.label}
              className="flex items-center justify-between gap-4 py-3.5 text-[13.5px]"
            >
              <dt className="text-[#52525b]">{rule.label}</dt>
              <dd className="font-mono text-[13px] font-semibold text-[#09090b] tabular-nums">
                {rule.value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
          <Link
            to="/bantuan/risiko-proteksi"
            className="rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#52525b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
          >
            {pickLang(lang, 'Risk & protection guide', 'Panduan risiko & proteksi')}
          </Link>
          <Link
            to="/bantuan/zona-waktu"
            className="rounded-sm font-medium text-[#52525b] underline underline-offset-4 hover:text-[#09090b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2"
          >
            {pickLang(lang, 'Session & timezone guide', 'Panduan sesi & zona waktu')}
          </Link>
        </div>
      </div>

      {/* Kanan: Catatan Eksekusi (frameless editorial dengan underline tabs) */}
      <div
        className="lg:col-span-7"
        style={revealTransition(visible, reducedMotion, 110)}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-300/80">
          <div
            role="tablist"
            aria-label={pickLang(lang, 'Execution record view', 'Tampilan catatan eksekusi')}
            className="flex items-center gap-6"
          >
            <button
              id={`${uid}-tab-filled`}
              type="button"
              role="tab"
              aria-selected={journalTab === 'filled'}
              aria-controls={`${uid}-panel`}
              tabIndex={journalTab === 'filled' ? 0 : -1}
              onClick={() => setJournalTab('filled')}
              onKeyDown={(e) =>
                handleTabListKeyDown(e, JOURNAL_TAB_KEYS, 'filled', setJournalTab, uid)
              }
              className={cn(
                'relative min-h-[40px] pb-3 pt-1 text-[14px] press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2 sm:min-h-0',
                journalTab === 'filled'
                  ? 'font-semibold text-[#09090b]'
                  : 'font-medium text-[#52525b] hover:text-[#09090b]',
              )}
            >
              {pickLang(lang, 'Filled order', 'Order masuk')}
              {journalTab === 'filled' ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-[#09090b]"
                />
              ) : null}
            </button>
            <button
              id={`${uid}-tab-offline`}
              type="button"
              role="tab"
              aria-selected={journalTab === 'offline'}
              aria-controls={`${uid}-panel`}
              tabIndex={journalTab === 'offline' ? 0 : -1}
              onClick={() => setJournalTab('offline')}
              onKeyDown={(e) =>
                handleTabListKeyDown(e, JOURNAL_TAB_KEYS, 'offline', setJournalTab, uid)
              }
              className={cn(
                'relative min-h-[40px] pb-3 pt-1 text-[14px] press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-2 sm:min-h-0',
                journalTab === 'offline'
                  ? 'font-semibold text-[#09090b]'
                  : 'font-medium text-[#52525b] hover:text-[#09090b]',
              )}
            >
              {pickLang(lang, 'When offline', 'Saat offline')}
              {journalTab === 'offline' ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-[#09090b]"
                />
              ) : null}
            </button>
          </div>

          <span className="pb-3 text-[12.5px] text-[#52525b]">
            {pickLang(lang, 'Execution journal', 'Catatan jurnal')}
          </span>
        </div>

        <div
          id={`${uid}-panel`}
          role="tabpanel"
          aria-labelledby={`${uid}-tab-${journalTab}`}
          className="min-h-[214px] py-6"
        >
          {journalTab === 'filled' ? (
            <div key="filled" className="animate-fade-in">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-[15px] font-semibold text-[#09090b]">XAUUSD</span>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-700">
                    BUY +2.4R
                  </span>
                </div>
                <span className="text-[12.5px] text-[#52525b]">
                  {pickLang(
                    lang,
                    'Closed by Auto Position Management',
                    'Ditutup oleh Auto Position Management',
                  )}
                </span>
              </div>

              <p className="mt-2.5 text-[14px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'Compare the original signal price against your actual broker fill so every cent of slippage stays transparent.',
                  'Bandingkan harga awal sinyal dengan harga masuk aktual di brokermu supaya selisih eksekusi selalu terlihat jelas.',
                )}
              </p>

              <dl className="mt-6 grid grid-cols-2 gap-6 border-t border-zinc-200/90 pt-5 sm:grid-cols-4">
                <div>
                  <dt className="text-[12px] text-[#52525b]">
                    {pickLang(lang, 'Signal price', 'Harga sinyal')}
                  </dt>
                  <dd className="mt-1 font-mono text-[16px] font-semibold text-[#09090b] tabular-nums">
                    2642.50
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-[#52525b]">
                    {pickLang(lang, 'Broker fill', 'Harga masuk')}
                  </dt>
                  <dd className="mt-1 font-mono text-[16px] font-semibold text-[#09090b] tabular-nums">
                    2642.62
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-[#52525b]">
                    {pickLang(lang, 'Slippage', 'Slippage')}
                  </dt>
                  <dd className="mt-1 font-mono text-[16px] font-semibold text-[#3f3f46] tabular-nums">
                    +0.12
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-[#52525b]">
                    {pickLang(lang, 'Exit price', 'Harga tutup')}
                  </dt>
                  <dd className="mt-1 font-mono text-[16px] font-semibold text-emerald-700 tabular-nums">
                    2661.82
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div key="offline" className="animate-fade-in">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-[15px] font-semibold text-[#09090b]">EURUSD</span>
                  <span className="rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 text-[11.5px] font-semibold text-[#3f3f46]">
                    {pickLang(lang, 'SELL skipped', 'SELL dilewati')}
                  </span>
                </div>
                <span className="font-mono text-[12px] text-[#52525b]">
                  {pickLang(lang, 'Connector offline', 'Perangkat offline')}
                </span>
              </div>

              <p className="mt-3 text-[14px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'Your device was offline when this setup confirmed. ILA let it pass instead of chasing late price, and saved the full price history here for review.',
                  'Perangkatmu sedang offline saat sinyal muncul. ILA membiarkannya lewat supaya kamu tidak masuk di harga yang sudah telat, lalu tetap menyimpannya di sini untuk bahan evaluasi.',
                )}
              </p>

              <dl className="mt-6 grid grid-cols-2 gap-6 border-t border-zinc-200/90 pt-5 sm:grid-cols-3">
                <div>
                  <dt className="text-[12px] text-[#52525b]">
                    {pickLang(lang, 'Signal price', 'Harga sinyal')}
                  </dt>
                  <dd className="mt-1 font-mono text-[16px] font-semibold text-[#09090b] tabular-nums">
                    1.08420
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-[#52525b]">
                    {pickLang(lang, 'Status', 'Status')}
                  </dt>
                  <dd className="mt-1 text-[14px] font-semibold text-[#18181b]">
                    {pickLang(lang, 'Not chased', 'Tidak dikejar')}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-[#52525b]">
                    {pickLang(lang, 'Reason', 'Penyebab')}
                  </dt>
                  <dd className="mt-1 text-[14px] font-semibold text-[#18181b]">
                    {pickLang(lang, 'MT5 offline', 'MT5 offline')}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>

        <p className="border-t border-zinc-300/80 pt-4 text-[12px] text-[#52525b]">
          {pickLang(
            lang,
            'Sample figures for preview. Actual fill prices depend on your broker spread and execution speed.',
            'Angka di atas hanya contoh gambaran. Harga masuk aktual bergantung pada spread dan kecepatan brokermu.',
          )}
        </p>
      </div>
    </div>
  )
}
