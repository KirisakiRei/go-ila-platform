import type { ReactNode } from 'react'
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Monitor,
  RefreshCw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Terminal,
  Wifi,
  X,
} from 'lucide-react'
import { BrokerLogoTile } from '@/features/accounts/components/BrokerLogo'
import type { PublicLang } from '@/lib/public-lang'
import { cn } from '@/lib/utils'

type PreviewShellProps = {
  location: string
  caption: string
  lang: PublicLang
  children: ReactNode
}

/**
 * PreviewShell membungkus potongan ilustrasi antarmuka dashboard agar selalu
 * jelas sebagai contoh visual, bukan kontrol aktif, serta konsisten di tema terang dan gelap.
 */
function PreviewShell({ location, caption, lang, children }: PreviewShellProps) {
  const isEN = lang === 'en'
  return (
    <figure className="my-6 max-w-[68ch] overflow-hidden rounded-2xl border border-border bg-secondary/35">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-secondary/60 px-4 py-2.5 text-[12px]">
        <span className="font-medium text-foreground/90">{location}</span>
        <span className="rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          {isEN ? 'Dashboard preview' : 'Contoh tampilan'}
        </span>
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none select-none bg-card p-4 text-[12.5px] text-foreground sm:p-5"
      >
        {children}
      </div>
      <figcaption className="border-t border-border/70 bg-secondary/25 px-4 py-2.5 text-[12.5px] leading-relaxed text-muted-foreground">
        {caption}
      </figcaption>
    </figure>
  )
}

function MockPillToggle({ active, label }: { active: boolean; label: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium',
        active
          ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
          : 'border-border bg-secondary/50 text-muted-foreground',
      )}
    >
      <span
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          active ? 'bg-emerald-500' : 'bg-muted-foreground/50',
        )}
      />
      {label}
    </span>
  )
}

function OnboardingPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  const steps = isEN
    ? [
        { label: 'Verify Email', done: true },
        { label: 'Connect Broker Account', done: true },
        { label: 'Select Pair Watchlist', done: true },
        { label: 'Enable Telegram Alerts', done: false, cta: 'Open notifications' },
      ]
    : [
        { label: 'Verifikasi Email', done: true },
        { label: 'Hubungkan Akun Broker', done: true },
        { label: 'Pilih Watchlist Pair', done: true },
        { label: 'Aktifkan Notifikasi & Telegram', done: false, cta: 'Buka notifikasi' },
      ]

  return (
    <PreviewShell
      location={isEN ? 'Main → Onboarding' : 'Utama → Onboarding'}
      caption={
        isEN
          ? 'Completed steps automatically turn green as you finish each setup task.'
          : 'Setiap langkah yang selesai otomatis ditandai centang hijau oleh sistem.'
      }
      lang={lang}
    >
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-foreground text-background">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <div>
              <p className="text-[13px] font-semibold text-foreground">
                {isEN ? 'Account Setup Progress' : 'Progres Penyiapan Akun'}
              </p>
              <p className="text-[11.5px] text-muted-foreground">
                {isEN ? '3 of 5 steps completed' : '3 dari 5 langkah selesai'}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300 tabular">
            <CheckCircle2 className="h-3 w-3" />
            60%
          </span>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
          <div className="h-full w-3/5 rounded-full bg-emerald-500" />
        </div>

        <div className="divide-y divide-border/70 rounded-xl border border-border">
          {steps.map((step, index) => (
            <div key={step.label} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                    step.done
                      ? 'bg-emerald-500 text-white'
                      : 'border border-border bg-secondary text-foreground',
                  )}
                >
                  {step.done ? <Check className="h-3 w-3 stroke-[2.5]" /> : index + 1}
                </span>
                <span className="font-medium text-foreground">{step.label}</span>
              </div>
              {step.done ? (
                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  {isEN ? 'Done' : 'Selesai'}
                </span>
              ) : (
                <span className="rounded-md bg-foreground px-2.5 py-1 text-[11px] font-semibold text-background">
                  {step.cta}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </PreviewShell>
  )
}

function RadarWatchlistPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  return (
    <PreviewShell
      location={isEN ? 'Trading → Radar & Signals' : 'Trading → Radar & Sinyal'}
      caption={
        isEN
          ? 'Add pairs according to your plan quota via Watchlist, then click any pair card to open its chart and Setup History.'
          : 'Tambahkan pair sesuai kuota paket lewat tombol Watchlist, lalu klik kartu pair untuk membuka chart dan Riwayat Setup.'
      }
      lang={lang}
    >
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-2.5 py-1 text-[11.5px] font-semibold text-background tabular">
              + Watchlist · 3/8
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-secondary/50 px-2.5 py-1 text-[11.5px] font-medium text-foreground">
              {isEN ? 'Method Flow' : 'Alur Metode'}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11.5px] text-muted-foreground">
            <RefreshCw className="h-3 w-3" />
            Refresh
          </span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-secondary/25 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold text-foreground">XAUUSD</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                RUNNING
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-muted-foreground">Monthly · W / H4</p>
            <div className="mt-2.5 flex items-center gap-1.5 text-[11px]">
              <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                Sweep HTF ✓
              </span>
              <span className="text-muted-foreground">→</span>
              <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                CISD LTF ✓
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-secondary/25 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold text-foreground">EURUSD</span>
              <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                {isEN ? 'Monitoring' : 'Memantau'}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-muted-foreground">Weekly · D / H1</p>
            <div className="mt-2.5 flex items-center gap-1.5 text-[11px]">
              <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                Sweep HTF ✓
              </span>
              <span className="text-muted-foreground">→</span>
              <span className="rounded bg-secondary px-1.5 py-0.5 text-muted-foreground">
                {isEN ? 'Waiting CISD' : 'Menunggu CISD'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </PreviewShell>
  )
}

function BrokerAccountCardPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  const tabs = isEN
    ? ['Pair Settings', 'Risk & Mode', 'Order History']
    : ['Pengaturan Pair', 'Risiko & Mode', 'Riwayat Order']

  return (
    <PreviewShell
      location={isEN ? 'Trading → Broker Accounts → Account Detail' : 'Trading → Akun Broker → Detail Akun'}
      caption={
        isEN
          ? 'Once connected, click any broker card to manage pairs, risk rules, and order history from three dedicated tabs.'
          : 'Setelah terhubung, klik kartu akun untuk membuka tiga tab pengaturan utama di halaman detail akun.'
      }
      lang={lang}
    >
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrokerLogoTile brokerType="mt5" size="md" />
            <div>
              <div className="flex items-center gap-2">
                <p className="text-[13.5px] font-semibold text-foreground">FTMO 100K Phase 1</p>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <Wifi className="h-3 w-3" />
                  Online
                </span>
              </div>
              <p className="text-[11.5px] text-muted-foreground tabular">
                {isEN ? 'Equity $100,450.00 · Latency 18 ms' : 'Ekuitas $100.450,00 · Latensi 18 ms'}
              </p>
            </div>
          </div>
          <span className="rounded-md border border-border bg-secondary/50 px-2.5 py-1 text-[11px] font-medium text-foreground">
            Mode Manual
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
          {tabs.map((tab, idx) => (
            <span
              key={tab}
              className={cn(
                'rounded-lg px-3 py-1.5 text-[12px] font-medium',
                idx === 1
                  ? 'bg-foreground text-background'
                  : 'border border-border bg-secondary/40 text-muted-foreground',
              )}
            >
              {tab}
            </span>
          ))}
        </div>
      </div>
    </PreviewShell>
  )
}

function RiskBasisPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  return (
    <PreviewShell
      location={
        isEN
          ? 'Broker Accounts → Account Detail → Risk & Mode'
          : 'Akun Broker → Detail Akun → Risiko & Mode'
      }
      caption={
        isEN
          ? 'Switch between Dynamic and Initial Equity anytime, and click Risk Simulation to preview lot sizes before saving.'
          : 'Pilih basis Dinamis atau Equity Awal sesuai gaya akun Anda, lalu klik Simulasi Risiko untuk melihat ukuran lot sebelum menyimpan.'
      }
      lang={lang}
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-[11.5px] font-medium text-muted-foreground">
              {isEN ? 'Execution Mode' : 'Mode Eksekusi'}
            </p>
            <div className="grid grid-cols-2 rounded-lg border border-border bg-secondary/40 p-1 text-center text-[12px] font-semibold">
              <span className="rounded-md bg-foreground py-1 text-background">Manual</span>
              <span className="py-1 text-muted-foreground">Auto</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11.5px] font-medium text-muted-foreground">
              {isEN ? 'Risk Basis' : 'Basis Risiko'}
            </p>
            <div className="grid grid-cols-2 rounded-lg border border-border bg-secondary/40 p-1 text-center text-[12px] font-semibold">
              <span className="py-1 text-muted-foreground">{isEN ? 'Dynamic' : 'Dinamis'}</span>
              <span className="rounded-md bg-foreground py-1 text-background">
                {isEN ? 'Initial Equity' : 'Equity Awal'}
              </span>
            </div>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2">
            <p className="text-[11px] text-muted-foreground">
              {isEN ? 'Risk per Trade' : 'Risiko per Trade'}
            </p>
            <p className="mt-0.5 font-mono text-[13.5px] font-semibold text-foreground tabular">
              1.00 %
            </p>
          </div>
          <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2">
            <p className="text-[11px] text-muted-foreground">
              {isEN ? 'Base Equity Reference' : 'Acuan Equity Awal'}
            </p>
            <p className="mt-0.5 font-mono text-[13.5px] font-semibold text-foreground tabular">
              $10,000.00
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
          <span className="text-[11.5px] text-muted-foreground tabular">
            {isEN ? 'Estimated risk per setup: $100.00' : 'Perkiraan risiko per transaksi: $100,00'}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary/60 px-3 py-1.5 text-[11.5px] font-semibold text-foreground">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {isEN ? 'Risk Simulation' : 'Simulasi Risiko'}
          </span>
        </div>
      </div>
    </PreviewShell>
  )
}

function PairCycleTogglesPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  const cycles = [
    { name: 'Monthly Cycle', tf: 'W / H4', watch: true, exec: true },
    { name: 'Weekly Cycle', tf: 'D / H1', watch: true, exec: false },
    { name: 'Daily Cycle', tf: 'H4 / M15', watch: false, exec: false },
  ]

  return (
    <PreviewShell
      location={
        isEN
          ? 'Account Detail → Pair Settings → Gear Icon'
          : 'Detail Akun → Pengaturan Pair → Ikon Gear'
      }
      caption={
        isEN
          ? 'Click the gear icon next to any checked pair to configure Watch and Execute independently per Time Cycle.'
          : 'Klik ikon gear di sebelah kanan pair untuk mengatur saklar Pantau dan Eksekusi secara terpisah pada tiap Time Cycle.'
      }
      lang={lang}
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/25 px-3 py-2.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-4 w-4 items-center justify-center rounded bg-foreground text-background">
              <Check className="h-3 w-3 stroke-[2.5]" />
            </span>
            <span className="font-semibold text-foreground">XAUUSD</span>
            <span className="text-[11.5px] text-muted-foreground">Gold</span>
          </div>
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-foreground bg-foreground text-background">
            <Settings className="h-4 w-4" />
          </span>
        </div>

        <div className="divide-y divide-border/70 rounded-xl border border-border">
          {cycles.map((row) => (
            <div
              key={row.name}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
            >
              <div>
                <p className="font-medium text-foreground">{row.name}</p>
                <p className="text-[11px] text-muted-foreground tabular">{row.tf}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <MockPillToggle active={row.watch} label={isEN ? 'Watch' : 'Pantau'} />
                <MockPillToggle active={row.exec} label={isEN ? 'Execute' : 'Eksekusi'} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </PreviewShell>
  )
}

function PositionsJournalPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  const tabs = isEN
    ? ['Active Positions', 'History', 'Not Executed']
    : ['Posisi Aktif', 'Riwayat', 'Tidak Tereksekusi']
  const days = [
    { d: 'Sen', en: 'Mon', val: '+$140', tone: 'pos' },
    { d: 'Sel', en: 'Tue', val: '-$50', tone: 'neg' },
    { d: 'Rab', en: 'Wed', val: '+$210', tone: 'pos' },
    { d: 'Kam', en: 'Thu', val: '—', tone: 'flat' },
    { d: 'Jum', en: 'Fri', val: '+$95', tone: 'pos' },
  ] as const

  return (
    <PreviewShell
      location={
        isEN
          ? 'Positions & Execution · Journal Calendar'
          : 'Posisi & Eksekusi · Kalender Jurnal'
      }
      caption={
        isEN
          ? 'Switch between Active, History, and Not Executed tabs on Positions, then track daily results in the Journal calendar.'
          : 'Pindah antar tab Posisi Aktif, Riwayat, dan Tidak Tereksekusi, lalu pantau konsistensi harian di kalender Jurnal.'
      }
      lang={lang}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((tab, idx) => (
            <span
              key={tab}
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-[12px] font-medium',
                idx === 1
                  ? 'bg-foreground text-background'
                  : 'border border-border bg-secondary/40 text-muted-foreground',
              )}
            >
              {tab}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-5 gap-1.5">
          {days.map((item) => (
            <div
              key={item.d}
              className={cn(
                'rounded-lg border px-2 py-2 text-center',
                item.tone === 'pos' &&
                  'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-700 dark:text-emerald-300',
                item.tone === 'neg' &&
                  'border-rose-500/30 bg-rose-500/[0.08] text-rose-700 dark:text-rose-300',
                item.tone === 'flat' && 'border-border bg-secondary/30 text-muted-foreground',
              )}
            >
              <p className="text-[10.5px] opacity-80">{isEN ? item.en : item.d}</p>
              <p className="mt-1 font-mono text-[11.5px] font-semibold tabular">{item.val}</p>
            </div>
          ))}
        </div>
      </div>
    </PreviewShell>
  )
}

function SkippedLogPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  const items = isEN
    ? [
        { pair: 'XAUUSD · W / H4', reason: 'Daily trade quota reached', time: '19:00 WIB' },
        { pair: 'EURUSD · D / H1', reason: 'Connector offline', time: '14:00 WIB' },
      ]
    : [
        { pair: 'XAUUSD · W / H4', reason: 'Kuota transaksi harian habis', time: '19.00 WIB' },
        { pair: 'EURUSD · D / H1', reason: 'Konektor MT5 sedang offline', time: '14.00 WIB' },
      ]

  return (
    <PreviewShell
      location={
        isEN
          ? 'Positions & Execution → Not Executed'
          : 'Posisi & Eksekusi → Tab Tidak Tereksekusi'
      }
      caption={
        isEN
          ? 'Every skipped signal records the exact reason here without affecting your account P&L.'
          : 'Setiap sinyal yang tidak dijalankan selalu tercatat beserta alasan pastinya di tab ini.'
      }
      lang={lang}
    >
      <div className="divide-y divide-border/70 rounded-xl border border-border">
        {items.map((item) => (
          <div
            key={item.pair}
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
          >
            <div>
              <p className="font-semibold text-foreground">{item.pair}</p>
              <p className="text-[11px] text-muted-foreground tabular">{item.time}</p>
            </div>
            <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
              {item.reason}
            </span>
          </div>
        ))}
      </div>
    </PreviewShell>
  )
}

function Security2faPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  return (
    <PreviewShell
      location={isEN ? 'Settings → Security · Devices & Sessions' : 'Pengaturan → Keamanan · Perangkat & Sesi'}
      caption={
        isEN
          ? 'Keep two-factor authentication active and revoke any unfamiliar signed-in device with one click.'
          : 'Pastikan autentikasi dua faktor berstatus Aktif dan cabut segera perangkat yang tidak dikenali.'
      }
      lang={lang}
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] px-3.5 py-2.5">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="font-semibold text-foreground">
                {isEN ? 'Two-Factor Authentication' : 'Autentikasi Dua Faktor'}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {isEN ? '6-digit authenticator code enabled' : 'Kode 6 digit aplikasi authenticator aktif'}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
            {isEN ? 'Active' : 'Aktif'}
          </span>
        </div>

        <div className="divide-y divide-border/70 rounded-xl border border-border">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <Monitor className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="font-medium text-foreground">Chrome · Windows</p>
                <p className="text-[11px] text-muted-foreground">
                  {isEN ? 'Current session' : 'Sesi saat ini'}
                </p>
              </div>
            </div>
            <span className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground">
              {isEN ? 'This device' : 'Perangkat ini'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <Smartphone className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="font-medium text-foreground">Android App</p>
                <p className="text-[11px] text-muted-foreground">
                  {isEN ? 'Active 12 minutes ago' : 'Aktif 12 menit lalu'}
                </p>
              </div>
            </div>
            <span className="rounded-md border border-border px-2 py-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
              {isEN ? 'Revoke' : 'Cabut'}
            </span>
          </div>
        </div>
      </div>
    </PreviewShell>
  )
}

function Mt5WizardPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  const steps = isEN
    ? ['1. Create Connection', '2. Auto Install', '3. Connected']
    : ['1. Buat Koneksi', '2. Pasang 1 Klik', '3. Terhubung']

  return (
    <PreviewShell
      location={isEN ? 'Connect Account → MetaTrader 5 Wizard' : 'Hubungkan Akun → Wizard MetaTrader 5'}
      caption={
        isEN
          ? 'In the Desktop app, click Auto Install to MT5. EA, preset token, Algo Trading, and chart setup finish automatically.'
          : 'Di aplikasi Desktop, cukup klik Pasang Otomatis ke MT5. Status otomatis berubah hijau begitu EA tersambung.'
      }
      lang={lang}
    >
      <div className="space-y-3.5">
        <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] font-semibold">
          <span className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1.5 text-emerald-700 dark:text-emerald-300">
            ✓ {steps[0]}
          </span>
          <span className="rounded-lg bg-foreground px-2 py-1.5 text-background">{steps[1]}</span>
          <span className="rounded-lg border border-border bg-secondary/40 px-2 py-1.5 text-muted-foreground">
            {steps[2]}
          </span>
        </div>

        <div className="space-y-2.5 rounded-xl border border-border bg-secondary/30 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              {isEN ? '1-Click Auto Install via Desktop' : 'Pemasangan Otomatis 1 Klik'}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular">
              Magic #48291
            </span>
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {isEN
              ? 'Detects MetaTrader 5 on this PC, installs EA & preset token, and enables Algo Trading automatically.'
              : 'Mendeteksi MetaTrader 5 di PC ini, memasang EA & preset token, lalu menyalakan Algo Trading otomatis.'}
          </p>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-3 py-1.5 text-[11.5px] font-semibold text-background">
            <Terminal className="h-3.5 w-3.5" />
            {isEN ? 'Auto Install to MT5' : 'Pasang Otomatis ke MT5'}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[12px] font-medium text-emerald-800 dark:text-emerald-300">
          <span className="inline-flex items-center gap-1.5">
            <Wifi className="h-3.5 w-3.5" />
            {isEN ? 'MetaTrader 5 Connected' : 'MetaTrader 5 Terhubung'}
          </span>
          <span className="font-mono text-[11.5px] tabular">18 ms</span>
        </div>
      </div>
    </PreviewShell>
  )
}

function CtraderAuthPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  return (
    <PreviewShell
      location={isEN ? 'Connect Account → cTrader' : 'Hubungkan Akun → cTrader'}
      caption={
        isEN
          ? 'Set initial mode and risk, then approve access on cTrader official login page.'
          : 'Tentukan mode dan risiko awal, lalu lanjutkan persetujuan langsung di halaman resmi cTrader.'
      }
      lang={lang}
    >
      <div className="space-y-3.5">
        <div className="flex items-center gap-3">
          <BrokerLogoTile brokerType="ctrader" size="md" />
          <div>
            <p className="font-semibold text-foreground">
              {isEN ? 'Direct cTrader ID Authorization' : 'Otorisasi langsung via cTrader ID'}
            </p>
            <p className="text-[11.5px] text-muted-foreground">
              {isEN ? 'All accounts under your cTrader ID sync automatically' : 'Seluruh akun di bawah cTrader ID tersambung otomatis'}
            </p>
          </div>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <div className="rounded-lg border border-border bg-secondary/25 px-3 py-2">
            <p className="text-[11px] text-muted-foreground">
              {isEN ? 'Initial Mode' : 'Mode Eksekusi Awal'}
            </p>
            <p className="mt-0.5 font-medium text-foreground">Manual</p>
          </div>
          <div className="rounded-lg border border-border bg-secondary/25 px-3 py-2">
            <p className="text-[11px] text-muted-foreground">
              {isEN ? 'Risk per Trade' : 'Risiko per Trade'}
            </p>
            <p className="mt-0.5 font-mono font-semibold text-foreground tabular">0.50 %</p>
          </div>
        </div>
        <div className="rounded-lg bg-foreground py-2 text-center text-[12px] font-semibold text-background">
          {isEN ? 'Continue to cTrader' : 'Lanjutkan ke cTrader'}
        </div>
      </div>
    </PreviewShell>
  )
}

function MatchTraderTokenPreview({ lang }: { lang: PublicLang }) {
  const isEN = lang === 'en'
  return (
    <PreviewShell
      location={isEN ? 'Connect Account → Match-Trader' : 'Hubungkan Akun → Match-Trader'}
      caption={
        isEN
          ? 'Paste the Access Token copied from Match-Trader Profile → API Access.'
          : 'Tempel Access Token yang Anda salin dari menu Profil → API Access di Match-Trader.'
      }
      lang={lang}
    >
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <BrokerLogoTile brokerType="matchtrader" size="md" />
          <div>
            <p className="font-semibold text-foreground">Match-Trader</p>
            <p className="text-[11.5px] text-muted-foreground">
              {isEN ? 'Profile → Account Settings → API Access' : 'Profil → Pengaturan Akun → API Access'}
            </p>
          </div>
        </div>
        <div className="rounded-lg border border-border bg-secondary/25 px-3 py-2">
          <p className="text-[11px] text-muted-foreground">Access Token</p>
          <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[12px] text-foreground">
            <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
            ••••••••••••••••••••••••••••
          </p>
        </div>
      </div>
    </PreviewShell>
  )
}

function CryptoApiPreview({
  exchange,
  lang,
}: {
  exchange: 'binance_futures' | 'bybit_futures' | 'okx_futures'
  lang: PublicLang
}) {
  const isEN = lang === 'en'
  const meta = {
    binance_futures: {
      name: 'Binance Futures',
      perms: ['Enable Reading', 'Enable Futures'],
      passphrase: false,
    },
    bybit_futures: {
      name: 'Bybit Futures',
      perms: ['Read-Write', 'Contract Trade'],
      passphrase: false,
    },
    okx_futures: {
      name: 'OKX Futures',
      perms: ['Read', 'Trade'],
      passphrase: true,
    },
  }[exchange]

  return (
    <PreviewShell
      location={
        isEN ? `Connect Account → ${meta.name}` : `Hubungkan Akun → ${meta.name}`
      }
      caption={
        isEN
          ? 'Copy the Server IP into your exchange IP Whitelist, keep Withdraw disabled, and choose Leverage and Margin Mode.'
          : 'Salin IP Server ke daftar IP Whitelist exchange, biarkan Withdraw mati, lalu pilih Leverage dan Margin Mode.'
      }
      lang={lang}
    >
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <BrokerLogoTile brokerType={exchange} size="md" />
            <div>
              <p className="font-semibold text-foreground">{meta.name}</p>
              <p className="text-[11px] text-muted-foreground">
                {meta.passphrase
                  ? isEN
                    ? 'API Key · API Secret · Passphrase'
                    : 'API Key · API Secret · Passphrase'
                  : 'API Key · API Secret'}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary/40 px-2.5 py-1 font-mono text-[11.5px] text-foreground tabular">
            13.237.xxx.xxx
            <Copy className="h-3 w-3 text-muted-foreground" />
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {meta.perms.map((perm) => (
            <span
              key={perm}
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
            >
              <Check className="h-3 w-3" />
              {perm}
            </span>
          ))}
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
            <X className="h-3 w-3" />
            Withdraw OFF
          </span>
        </div>

        <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
          <div>
            <p className="text-[11px] text-muted-foreground">Leverage</p>
            <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[11px] font-semibold tabular">
              {['1x', '3x', '5x', '10x', '20x'].map((lev) => (
                <span
                  key={lev}
                  className={cn(
                    'rounded-md border px-2 py-0.5',
                    lev === '5x'
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-secondary/40 text-muted-foreground',
                  )}
                >
                  {lev}
                </span>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[11px] text-muted-foreground">Margin Mode</p>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-center text-[11.5px] font-semibold">
              <span className="rounded-md bg-foreground py-1 text-background">Isolated</span>
              <span className="rounded-md border border-border bg-secondary/40 py-1 text-muted-foreground">
                Cross
              </span>
            </div>
          </div>
        </div>
      </div>
    </PreviewShell>
  )
}

/** Merender potongan UI dashboard yang sesuai berdasarkan penanda `::preview[id]`. */
export function GuideUiPreview({ id, lang }: { id: string; lang: PublicLang }) {
  switch (id) {
    case 'onboarding-progress':
      return <OnboardingPreview lang={lang} />
    case 'radar-watchlist':
      return <RadarWatchlistPreview lang={lang} />
    case 'broker-account-card':
      return <BrokerAccountCardPreview lang={lang} />
    case 'risk-basis':
      return <RiskBasisPreview lang={lang} />
    case 'pair-cycle-toggles':
      return <PairCycleTogglesPreview lang={lang} />
    case 'positions-journal':
      return <PositionsJournalPreview lang={lang} />
    case 'skipped-log':
      return <SkippedLogPreview lang={lang} />
    case 'security-2fa':
      return <Security2faPreview lang={lang} />
    case 'mt5-wizard':
      return <Mt5WizardPreview lang={lang} />
    case 'ctrader-auth':
      return <CtraderAuthPreview lang={lang} />
    case 'matchtrader-token':
      return <MatchTraderTokenPreview lang={lang} />
    case 'crypto-binance':
      return <CryptoApiPreview exchange="binance_futures" lang={lang} />
    case 'crypto-bybit':
      return <CryptoApiPreview exchange="bybit_futures" lang={lang} />
    case 'crypto-okx':
      return <CryptoApiPreview exchange="okx_futures" lang={lang} />
    default:
      return null
  }
}
