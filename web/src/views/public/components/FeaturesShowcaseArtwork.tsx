'use client'

import { useId, useState } from 'react'
import { motion } from 'framer-motion'
import { Link } from '@/lib/router-compat'
import {
  Check,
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

/**
 * HeroExecutionPipeline memperlihatkan perjalanan satu setup ilustratif
 * dari deteksi radar hingga proteksi Auto Break Even di MT5.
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
            title: 'Setup Confirmed',
            detail: 'ERL Sweep -> CISD Close',
            meta: '2642.50',
          },
          {
            step: '02',
            title: 'Risk Checked',
            detail: '1.0% account risk · NY session',
            meta: '0.25 lot',
          },
          {
            step: '03',
            title: 'MT5 Filled',
            detail: 'Executed via ILAConnector',
            meta: '2642.62',
          },
          {
            step: '04',
            title: 'Auto BE Active',
            detail: '+1.0R reached · SL locked at fill',
            meta: 'Protected',
          },
        ]
      : [
          {
            step: '01',
            title: 'Setup Terkonfirmasi',
            detail: 'ERL Sweep -> CISD Close',
            meta: '2642.50',
          },
          {
            step: '02',
            title: 'Risk Diperiksa',
            detail: '1.0% risiko akun · Sesi NY',
            meta: '0.25 lot',
          },
          {
            step: '03',
            title: 'Order Terisi di MT5',
            detail: 'Dieksekusi via ILAConnector',
            meta: '2642.62',
          },
          {
            step: '04',
            title: 'Auto BE Aktif',
            detail: '+1.0R tercapai · SL dikunci di fill',
            meta: 'Terproteksi',
          },
        ]

  return (
    <div className="rounded-2xl border border-zinc-200/90 bg-white p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3 border-b border-zinc-200 pb-4">
        <div className="flex items-center gap-2.5">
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
        <span className="text-[11.5px] text-[#71717a]">
          {pickLang(lang, 'Illustrative flow', 'Contoh alur')}
        </span>
      </div>

      <ol className="relative mt-5 space-y-4">
        <span
          aria-hidden="true"
          className="absolute bottom-3 left-[11px] top-3 w-px bg-zinc-200"
        />
        {steps.map((item, idx) => (
          <motion.li
            key={item.step}
            className="relative flex items-start justify-between gap-4 pl-8"
            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              reducedMotion
                ? { duration: 0 }
                : { duration: 0.3, delay: 0.05 + idx * 0.06, ease: [0.23, 1, 0.32, 1] }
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
          </motion.li>
        ))}
      </ol>
    </div>
  )
}

type StyleTab = 'scalping' | 'intraday' | 'swing'

/**
 * RadarMatrixShowcase menampilkan cakupan cycle multi-timeframe ILA secara
 * interaktif tanpa menumpuk banyak kartu teks.
 */
export function RadarMatrixShowcase({ lang, active, reducedMotion }: MotionProps) {
  const [tab, setTab] = useState<StyleTab>('intraday')
  const visible = active || reducedMotion

  const tabs: { key: StyleTab; label: string }[] = [
    { key: 'scalping', label: 'Scalping' },
    { key: 'intraday', label: 'Intraday' },
    { key: 'swing', label: 'Swing' },
  ]

  const rowsByTab: Record<
    StyleTab,
    { cycle: string; htf: string; ltf: string; window: string }[]
  > = {
    scalping: [
      {
        cycle: 'Micro',
        htf: 'M15',
        ltf: 'M1',
        window: pickLang(lang, 'London & NY open', 'Bukaan London & NY'),
      },
    ],
    intraday: [
      {
        cycle: 'Intraday A',
        htf: 'H1',
        ltf: 'M5',
        window: pickLang(lang, 'London & NY sessions', 'Sesi London & NY'),
      },
      {
        cycle: 'Intraday B',
        htf: 'H4',
        ltf: 'M15',
        window: pickLang(lang, 'Full active session', 'Sepanjang sesi aktif'),
      },
    ],
    swing: [
      {
        cycle: 'Daily',
        htf: 'D1',
        ltf: 'H1',
        window: pickLang(lang, 'Multi-session structure', 'Struktur lintas sesi'),
      },
      {
        cycle: 'Weekly',
        htf: 'W1',
        ltf: 'H4',
        window: pickLang(lang, 'Weekly delivery cycle', 'Siklus mingguan'),
      },
    ],
  }

  const assets = [
    { group: 'Forex', pairs: 'EURUSD · GBPUSD · USDJPY' },
    { group: pickLang(lang, 'Gold', 'Emas'), pairs: 'XAUUSD' },
    { group: pickLang(lang, 'Indices', 'Indeks'), pairs: 'NAS100 · US30' },
    { group: pickLang(lang, 'Crypto', 'Kripto'), pairs: 'BTCUSD · ETHUSD' },
  ]

  const activeRows = rowsByTab[tab]

  return (
    <div
      className="rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6"
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(14px)',
        transition: reducedMotion
          ? 'none'
          : 'opacity 340ms var(--ease-out) 80ms, transform 340ms var(--ease-out) 80ms',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={pickLang(lang, 'Trading style cycles', 'Pilihan gaya trading')}
          className="inline-flex rounded-lg bg-zinc-100 p-1"
        >
          {tabs.map((item) => {
            const selected = tab === item.key
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setTab(item.key)}
                className={cn(
                  'rounded-md px-3.5 py-1.5 text-[12.5px] font-medium transition-colors press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b] focus-visible:ring-offset-1',
                  selected
                    ? 'bg-[#09090b] text-white'
                    : 'text-[#52525b] hover:text-[#09090b]',
                )}
              >
                {item.label}
              </button>
            )
          })}
        </div>
        <span className="inline-flex items-center gap-1.5 text-[12px] text-[#52525b]">
          <Radio className="h-3.5 w-3.5 text-[#09090b]" aria-hidden="true" />
          {pickLang(lang, 'Closed-candle trigger', 'Trigger candle close')}
        </span>
      </div>

      <div className="mt-5 overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-zinc-200 text-[12px] font-medium text-[#71717a]">
              <th className="pb-2.5 pr-4 font-medium">Cycle</th>
              <th className="pb-2.5 pr-4 font-medium">HTF Bias</th>
              <th className="pb-2.5 pr-4 font-medium">LTF Entry</th>
              <th className="pb-2.5 font-medium">{pickLang(lang, 'Window', 'Jendela')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {activeRows.map((row) => (
              <tr key={row.cycle}>
                <td className="py-3 pr-4 font-semibold text-[#09090b]">{row.cycle}</td>
                <td className="py-3 pr-4 font-mono text-[12.5px] font-medium text-[#18181b] tabular-nums">
                  {row.htf}
                </td>
                <td className="py-3 pr-4 font-mono text-[12.5px] font-medium text-[#18181b] tabular-nums">
                  {row.ltf}
                </td>
                <td className="py-3 text-[#52525b]">{row.window}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-zinc-200 pt-4 sm:grid-cols-4">
        {assets.map((asset) => (
          <div key={asset.group}>
            <p className="text-[12px] font-semibold text-[#09090b]">{asset.group}</p>
            <p className="mt-0.5 font-mono text-[11px] text-[#71717a]">{asset.pairs}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * TelegramExecutionCard adalah simulasi kartu sinyal Telegram ILA agar
 * pengunjung bisa langsung mencoba alur persetujuan 1-tap.
 */
export function TelegramExecutionCard({ lang, active, reducedMotion }: MotionProps) {
  const [decision, setDecision] = useState<'idle' | 'executed' | 'skipped'>('idle')
  const visible = active || reducedMotion

  return (
    <div
      className="flex flex-col justify-between rounded-2xl border border-white/12 bg-[#0d0d10] p-6"
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(14px)',
        transition: reducedMotion
          ? 'none'
          : 'opacity 340ms var(--ease-out) 60ms, transform 340ms var(--ease-out) 60ms',
      }}
    >
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[15px] font-semibold text-white">
            {pickLang(lang, 'Manual 1-Tap via Telegram', 'Manual 1-Tap via Telegram')}
          </p>
          <span className="text-[11.5px] text-zinc-400">
            {pickLang(lang, 'Interactive preview', 'Simulasi interaktif')}
          </span>
        </div>
        <p className="mt-2 text-[13.5px] leading-relaxed text-zinc-400">
          {pickLang(
            lang,
            'Inspect Entry, SL, TP, and lot size right in Telegram before sending the order to MT5.',
            'Cek harga Entry, SL, TP, dan lot langsung di Telegram sebelum mengirim order ke MT5.',
          )}
        </p>

        <div className="mt-5 border-t border-white/10 pt-5">
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <span className="font-semibold text-white">ENTRY VALID · BUY XAUUSD</span>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">H1 / M5</span>
          </div>
          <p className="mt-1 text-[12px] text-zinc-400">Setup: ERL Sweep -&gt; CISD Close</p>

          <dl className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-2 border-y border-white/10 py-3 font-mono text-[12px] tabular-nums">
            <div className="flex justify-between gap-2">
              <dt className="text-zinc-500">Entry</dt>
              <dd className="text-zinc-100">2642.50</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-zinc-500">RR</dt>
              <dd className="text-emerald-400">1 : 3.0</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-zinc-500">SL</dt>
              <dd className="text-zinc-300">2634.50</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-zinc-500">TP</dt>
              <dd className="text-zinc-300">2666.50</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="mt-4">
        {decision === 'idle' ? (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setDecision('executed')}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-[12.5px] font-semibold text-[#09090b] transition-colors press hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0d10]"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {pickLang(lang, 'Execute 0.25 lot', 'Eksekusi 0.25 lot')}
            </button>
            <button
              type="button"
              onClick={() => setDecision('skipped')}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 px-3.5 py-2 text-[12.5px] font-medium text-zinc-200 transition-colors press hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0d10]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              {pickLang(lang, 'Skip', 'Lewati')}
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-white/12 bg-white/[0.04] px-3.5 py-2">
            <p className="text-[12.5px] text-zinc-200">
              {decision === 'executed'
                ? pickLang(
                    lang,
                    'Order sent to MT5 · 0.25 lot queued',
                    'Order dikirim ke MT5 · 0.25 lot diproses',
                  )
                : pickLang(
                    lang,
                    'Setup skipped · logged in journal',
                    'Setup dilewati · tercatat di jurnal',
                  )}
            </p>
            <button
              type="button"
              onClick={() => setDecision('idle')}
              className="inline-flex shrink-0 items-center gap-1 rounded text-[12px] font-medium text-zinc-400 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset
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
    { icon: Terminal, label: 'MT5 EA', note: pickLang(lang, 'Precompiled .ex5', 'EA siap pakai') },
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
          'Funds stay at your own MT5 broker at all times.',
          'Each account runs independent lot sizing and risk caps.',
          'Connection heartbeat is monitored live from your dashboard.',
        ]
      : [
          'Dana tetap berada penuh di akun broker MT5 atas nama Anda.',
          'Tiap akun berjalan dengan ukuran lot dan batas risiko terpisah.',
          'Status koneksi konektor terpantau real-time dari dashboard.',
        ]

  return (
    <div
      className="flex flex-col justify-between rounded-2xl border border-white/12 bg-[#0d0d10] p-6"
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(14px)',
        transition: reducedMotion
          ? 'none'
          : 'opacity 340ms var(--ease-out) 130ms, transform 340ms var(--ease-out) 130ms',
      }}
    >
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[15px] font-semibold text-white">
            {pickLang(lang, 'Full Auto via Local Connector', 'Auto Penuh via Konektor Lokal')}
          </p>
          <span className="font-mono text-[11px] text-emerald-400">MT5 Direct</span>
        </div>
        <p className="mt-2 text-[13.5px] leading-relaxed text-zinc-400">
          {pickLang(
            lang,
            'Connect your existing MetaTrader 5 terminal without moving brokers or sharing withdrawal access.',
            'Hubungkan akun MetaTrader 5 yang sudah Anda pakai tanpa pindah broker dan tanpa akses penarikan dana.',
          )}
        </p>

        <div className="mt-5 grid grid-cols-3 gap-2.5 border-y border-white/10 py-4">
          {channels.map((ch) => {
            const Icon = ch.icon
            return (
              <div key={ch.label} className="space-y-1">
                <Icon className="h-4 w-4 text-zinc-200" aria-hidden="true" />
                <p className="text-[12.5px] font-semibold text-white">{ch.label}</p>
                <p className="text-[11.5px] text-zinc-400">{ch.note}</p>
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
 * PositionProtectionDiagram menggambar alur Auto Position Management (proteksi BE dan profit bertahap)
 * dengan garis vektor halus yang tergambar sekali saat masuk viewport.
 */
export function PositionProtectionDiagram({ lang, active, reducedMotion }: MotionProps) {
  const uid = useId().replace(/:/g, '')
  const visible = active || reducedMotion

  const milestones = [
    {
      x: 110,
      y: 146,
      delay: 180,
      label: pickLang(lang, 'Entry Fill', 'Entry Fill'),
      sub: '2642.62',
    },
    {
      x: 410,
      y: 94,
      delay: 440,
      label: '+1R · Auto BE',
      sub: pickLang(lang, 'SL locked at fill', 'SL kunci di fill'),
    },
    {
      x: 720,
      y: 44,
      delay: 680,
      label: pickLang(lang, '+2R · Profit Lock', '+2R · Kunci Profit'),
      sub: pickLang(lang, 'SL steps up with price', 'SL ikut naik bertahap'),
    },
  ]

  return (
    <div
      className="rounded-2xl border border-white/12 bg-[#0d0d10] p-6"
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(14px)',
        transition: reducedMotion
          ? 'none'
          : 'opacity 340ms var(--ease-out) 160ms, transform 340ms var(--ease-out) 160ms',
      }}
    >
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h3 className="text-[17px] font-semibold tracking-tight text-white">
            {pickLang(lang, 'Auto Position Management', 'Auto Position Management')}
          </h3>
          <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-zinc-400">
            {pickLang(
              lang,
              'Once price reaches your RR milestone, SL shifts automatically to your broker fill price and steps up to protect profit.',
              'Begitu harga mencapai target RR, SL bergeser otomatis ke harga fill lalu mengawal profit secara bertahap.',
            )}
          </p>
        </div>
        <span className="font-mono text-[11.5px] text-zinc-500">
          {pickLang(lang, 'Anchored to broker fill', 'Mengacu ke harga fill')}
        </span>
      </div>

      <div className="mt-6">
        <svg
          viewBox="0 0 880 195"
          fill="none"
          className="h-auto w-full"
          role="img"
          aria-label={pickLang(
            lang,
            'Auto Position Management progression from Entry Fill to Auto Break Even and stepped profit protection',
            'Alur Auto Position Management dari Entry Fill ke Auto Break Even dan proteksi profit bertahap',
          )}
        >
          <defs>
            <linearGradient id={`${uid}-price`} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#a1a1aa" />
              <stop offset="55%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#34d399" />
            </linearGradient>
          </defs>

          {/* Garis SL awal */}
          <line
            x1="40"
            y1="176"
            x2="410"
            y2="176"
            stroke="#3f3f46"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
          <text x="40" y="190" fill="#71717a" fontSize="11" fontFamily="monospace">
            Initial SL
          </text>

          {/* Garis proteksi SL bergeser ke BE lalu Trailing */}
          <path
            d="M 410 146 L 600 146 L 600 116 L 720 116 L 720 88 L 835 88"
            stroke="#34d399"
            strokeOpacity="0.65"
            strokeWidth="1.5"
            strokeDasharray="5 4"
            pathLength={1}
            strokeDashoffset={visible ? 0 : 1}
            style={{
              transition: reducedMotion ? 'none' : 'stroke-dashoffset 820ms var(--ease-in-out) 220ms',
            }}
          />

          {/* Kurva pergerakan harga */}
          <path
            d="M 40 162 L 110 146 C 210 122 290 132 410 94 C 520 60 610 74 720 44 L 835 22"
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
              key={m.label}
              style={{
                opacity: visible ? 1 : 0,
                transition: reducedMotion
                  ? 'none'
                  : `opacity 280ms var(--ease-out) ${m.delay}ms`,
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
    </div>
  )
}

/**
 * RiskAndJournalShowcase memadukan pagar risiko per akun dan preview Jurnal
 * Signal vs Fill (termasuk catatan saat konektor offline).
 */
export function RiskAndJournalShowcase({ lang, active, reducedMotion }: MotionProps) {
  const [journalTab, setJournalTab] = useState<'filled' | 'offline'>('filled')
  const visible = active || reducedMotion

  const rules =
    lang === 'en'
      ? [
          { label: 'Risk per trade', value: '1.0% equity' },
          { label: 'Daily trade cap', value: 'Max 3 orders' },
          { label: 'Daily loss limit', value: 'Stop at -3.0%' },
          { label: 'Active session', value: 'London & NY' },
          { label: 'Same pair & cycle', value: 'Blocked automatically' },
        ]
      : [
          { label: 'Risiko per transaksi', value: '1.0% ekuitas' },
          { label: 'Kuota harian', value: 'Maks. 3 order' },
          { label: 'Batas rugi harian', value: 'Berhenti di -3.0%' },
          { label: 'Sesi aktif', value: 'London & NY' },
          { label: 'Pair & cycle sama', value: 'Ditolak otomatis' },
        ]

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Kiri: Pagar Risiko per Akun */}
      <div
        className="rounded-2xl border border-zinc-200 bg-white p-6 lg:col-span-5"
        style={{
          opacity: visible ? 1 : 0,
          transform: visible ? 'translateY(0)' : 'translateY(14px)',
          transition: reducedMotion
            ? 'none'
            : 'opacity 340ms var(--ease-out) 60ms, transform 340ms var(--ease-out) 60ms',
        }}
      >
        <h3 className="text-[18px] font-semibold tracking-tight text-[#09090b]">
          {pickLang(lang, 'Per-account risk guardrails', 'Aturan risiko per akun')}
        </h3>
        <p className="mt-2 text-[13.5px] leading-relaxed text-[#52525b]">
          {pickLang(
            lang,
            'Every connected MT5 account holds its own limits. New orders halt automatically once a daily boundary is hit.',
            'Setiap akun MT5 menyimpan batas masing-masing. Order baru langsung berhenti saat batas harian tercapai.',
          )}
        </p>

        <dl className="mt-5 divide-y divide-zinc-100 border-y border-zinc-200">
          {rules.map((rule, i) => (
            <div
              key={rule.label}
              className="flex items-center justify-between gap-4 py-3 text-[13px]"
              style={{
                opacity: visible ? 1 : 0,
                transform: visible ? 'translateY(0)' : 'translateY(6px)',
                transition: reducedMotion
                  ? 'none'
                  : `opacity 260ms var(--ease-out) ${110 + i * 45}ms, transform 260ms var(--ease-out) ${110 + i * 45}ms`,
              }}
            >
              <dt className="text-[#52525b]">{rule.label}</dt>
              <dd className="font-mono text-[12.5px] font-semibold text-[#09090b] tabular-nums">
                {rule.value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-[12.5px]">
          <Link
            to="/bantuan/risiko-proteksi"
            className="rounded-sm font-medium text-[#09090b] underline underline-offset-4 hover:text-[#52525b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b]"
          >
            {pickLang(lang, 'Risk & protection guide', 'Panduan risiko & proteksi')}
          </Link>
          <Link
            to="/bantuan/zona-waktu"
            className="rounded-sm font-medium text-[#52525b] underline underline-offset-4 hover:text-[#09090b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b]"
          >
            {pickLang(lang, 'Session & timezone guide', 'Panduan sesi & zona waktu')}
          </Link>
        </div>
      </div>

      {/* Kanan: Jurnal Signal vs Fill */}
      <div
        className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-6 lg:col-span-7"
        style={{
          opacity: visible ? 1 : 0,
          transform: visible ? 'translateY(0)' : 'translateY(14px)',
          transition: reducedMotion
            ? 'none'
            : 'opacity 340ms var(--ease-out) 130ms, transform 340ms var(--ease-out) 130ms',
        }}
      >
        <div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-[18px] font-semibold tracking-tight text-[#09090b]">
                {pickLang(lang, 'Execution journal & price proof', 'Jurnal eksekusi & bukti harga')}
              </h3>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'Compare signal levels against your actual broker fill, and inspect missed setups when a device was offline.',
                  'Bandingkan harga sinyal dengan fill aktual broker, sekaligus evaluasi sinyal yang terlewat saat perangkat offline.',
                )}
              </p>
            </div>
            <div
              role="tablist"
              aria-label={pickLang(lang, 'Journal view', 'Tampilan jurnal')}
              className="inline-flex rounded-lg bg-zinc-100 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={journalTab === 'filled'}
                onClick={() => setJournalTab('filled')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b]',
                  journalTab === 'filled'
                    ? 'bg-[#09090b] text-white'
                    : 'text-[#52525b] hover:text-[#09090b]',
                )}
              >
                Signal vs Fill
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={journalTab === 'offline'}
                onClick={() => setJournalTab('offline')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#09090b]',
                  journalTab === 'offline'
                    ? 'bg-[#09090b] text-white'
                    : 'text-[#52525b] hover:text-[#09090b]',
                )}
              >
                {pickLang(lang, 'Unexecuted', 'Tidak Tereksekusi')}
              </button>
            </div>
          </div>

          {journalTab === 'filled' ? (
            <div className="mt-5 border-t border-zinc-200 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[13px] font-semibold text-[#09090b]">XAUUSD</span>
                  <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                    BUY · +2.4R
                  </span>
                </div>
                <span className="font-mono text-[12px] text-[#71717a] tabular-nums">
                  {pickLang(lang, 'Closed via Auto Position Management', 'Tutup via Auto Position Management')}
                </span>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div>
                  <dt className="text-[11.5px] text-[#71717a]">Signal Entry</dt>
                  <dd className="mt-1 font-mono text-[14px] font-semibold text-[#09090b] tabular-nums">
                    2642.50
                  </dd>
                </div>
                <div>
                  <dt className="text-[11.5px] text-[#71717a]">Broker Fill</dt>
                  <dd className="mt-1 font-mono text-[14px] font-semibold text-[#09090b] tabular-nums">
                    2642.62
                  </dd>
                </div>
                <div>
                  <dt className="text-[11.5px] text-[#71717a]">
                    {pickLang(lang, 'Fill Delta', 'Selisih Fill')}
                  </dt>
                  <dd className="mt-1 font-mono text-[14px] font-semibold text-[#3f3f46] tabular-nums">
                    +0.12
                  </dd>
                </div>
                <div>
                  <dt className="text-[11.5px] text-[#71717a]">
                    {pickLang(lang, 'Exit Fill', 'Harga Tutup')}
                  </dt>
                  <dd className="mt-1 font-mono text-[14px] font-semibold text-emerald-700 tabular-nums">
                    2661.82
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="mt-5 border-t border-zinc-200 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[13px] font-semibold text-[#09090b]">EURUSD</span>
                  <span className="rounded bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold text-[#3f3f46]">
                    SELL · {pickLang(lang, 'Skipped', 'Tidak dieksekusi')}
                  </span>
                </div>
                <span className="font-mono text-[12px] text-[#71717a]">
                  {pickLang(lang, 'Connector offline', 'Konektor offline')}
                </span>
              </div>
              <p className="mt-3 text-[13px] leading-relaxed text-[#52525b]">
                {pickLang(
                  lang,
                  'When your device is offline at confirmation time, ILA never chases a late entry. The setup stays logged with price history so you can review what happened.',
                  'Jika perangkat sedang offline saat candle tutup, ILA tidak memaksa membuka order atau mengejar harga terlambat. Setup tetap tercatat lengkap dengan riwayat harga untuk evaluasi.',
                )}
              </p>
            </div>
          )}
        </div>

        <p className="mt-5 border-t border-zinc-100 pt-3.5 text-[12px] text-[#71717a]">
          {pickLang(
            lang,
            'Illustrative sample values. Actual fill prices depend on your broker spread and execution speed.',
            'Angka di atas adalah contoh ilustratif. Harga fill aktual bergantung pada spread dan eksekusi broker Anda.',
          )}
        </p>
      </div>
    </div>
  )
}
