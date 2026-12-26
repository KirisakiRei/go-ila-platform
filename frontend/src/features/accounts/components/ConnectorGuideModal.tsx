import { useState } from 'react'
import { Check, ChevronDown, Copy, Download, Laptop, ShieldCheck, Smartphone, Terminal } from 'lucide-react'
import { Button, Modal } from '@/components/ui'

export type ConnectorGuideKind = 'desktop-win' | 'android-apk' | 'mt5-ea'

const WEBREQUEST_URL = 'https://ilatrading.com'

function CopyUrlChip({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(value)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1800)
      }}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary active:scale-[0.97]"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? 'Tersalin' : 'Salin URL'}</span>
    </button>
  )
}

interface GuideStep {
  title: string
  body: React.ReactNode
}

function getGuideContent(kind: ConnectorGuideKind): {
  title: string
  description: string
  icon: typeof Laptop
  downloadUrl: string
  downloadLabel: string
  steps: GuideStep[]
  extraTitle?: string
  extraItems?: string[]
} {
  if (kind === 'desktop-win') {
    return {
      title: 'Panduan Pasang ILA Platform Desktop',
      description:
        'Jalankan akun cTrader dan Match-Trader langsung dari PC atau VPS Windows Anda tanpa membuka tab browser.',
      icon: Laptop,
      downloadUrl: '/api/v1/connectors/downloads/desktop-win',
      downloadLabel: 'Unduh ILA Platform Desktop (.exe)',
      steps: [
        {
          title: 'Buka file yang baru diunduh',
          body: (
            <>
              Jalankan file <code>.exe</code> ILA Platform Desktop yang baru diunduh. Jendela aplikasi ILA Platform langsung
              terbuka, ikon ILA muncul di pojok kanan bawah taskbar, dan shortcut dibuat di
              Desktop serta Start Menu.
            </>
          ),
        },
        {
          title: 'Login ke akun ILA Platform Anda',
          body: 'Masuk memakai email dan kata sandi seperti biasa. Sesi login akan tersimpan rapi di aplikasi.',
        },
        {
          title: 'Aktifkan akun broker dalam 1 klik',
          body: 'Buka halaman Broker Accounts di dalam aplikasi, lalu klik Aktifkan di PC Ini pada kartu akun cTrader atau Match-Trader Anda. Tidak perlu menyalin token secara manual.',
        },
        {
          title: 'Kontrol cepat dari taskbar',
          body: 'Menutup jendela (X) tetap menjaga konektor aktif di latar belakang. Klik kanan ikon ILA di pojok taskbar untuk menjeda eksekusi, mengatur startup otomatis, atau menutup aplikasi.',
        },
      ],
      extraTitle: 'Jika Windows atau Chrome menampilkan peringatan file baru',
      extraItems: [
        'Di Chrome, klik tombol Download suspicious file karena file rilis baru belum memiliki reputasi unduhan global.',
        'Di jendela Windows SmartScreen, klik More info lalu klik Run anyway. Aplikasi berjalan tanpa hak Administrator.',
      ],
    }
  }

  if (kind === 'android-apk') {
    return {
      title: 'Panduan Pasang Aplikasi Android',
      description:
        'Eksekusi sinyal cTrader dan Match-Trader langsung dari IP HP Android Anda, tetap aktif saat layar mati.',
      icon: Smartphone,
      downloadUrl: '/api/v1/connectors/downloads/android-apk',
      downloadLabel: 'Unduh ILA Platform Android (.apk)',
      steps: [
        {
          title: 'Pasang file APK di HP Android',
          body: 'Buka file APK ILA Platform yang diunduh. Jika Android meminta izin, aktifkan Install unknown apps untuk browser Anda.',
        },
        {
          title: 'Login dan nyalakan konektor',
          body: 'Masuk ke akun ILA Platform di dalam aplikasi, buka halaman Broker Accounts, lalu nyalakan konektor dan pilih akun yang ingin dijalankan dari HP ini.',
        },
        {
          title: 'Izinkan berjalan di latar belakang',
          body: 'Tekan tombol Izinkan Background agar sistem penghemat baterai tidak memutus koneksi saat layar terkunci.',
        },
      ],
      extraTitle: 'Pengaturan baterai khusus merek HP',
      extraItems: [
        'Xiaomi, Redmi, POCO: Info Aplikasi, Penghemat Baterai, pilih Tanpa pembatasan dan aktifkan Mulai otomatis.',
        'OPPO dan Realme: Baterai, Optimalkan penggunaan baterai, pilih ILA Platform lalu Jangan optimalkan.',
        'Vivo: Baterai, Konsumsi daya latar belakang, aktifkan untuk ILA Platform.',
        'Samsung: Aplikasi, ILA Platform, Baterai, pilih Tidak dibatasi.',
      ],
    }
  }

  return {
    title: 'Panduan Pasang MT5 Expert Advisor',
    description:
      'Satu file EA cukup dipasang sekali di MetaTrader 5 PC atau VPS Anda untuk mengeksekusi semua pair.',
    icon: Terminal,
    downloadUrl: '/api/v1/connectors/downloads/mt5-ea',
    downloadLabel: 'Unduh File EA',
    steps: [
      {
        title: 'Salin file EA ke folder MetaTrader 5',
        body: 'Di MT5 buka File, Open Data Folder, MQL5, lalu Experts. Tempel file EA di sana, kemudian klik kanan Expert Advisors pada panel Navigator dan pilih Refresh.',
      },
      {
        title: 'Aktifkan izin Algo Trading dan WebRequest',
        body: (
          <div className="space-y-1.5">
            <p>
              Buka Tools, Options, lalu tab Expert Advisors. Centang Allow Algorithmic Trading dan
              Allow WebRequest, lalu tambahkan alamat berikut:
            </p>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-2.5 py-1.5 font-mono text-[11px] text-foreground">
              <span className="truncate">{WEBREQUEST_URL}</span>
              <CopyUrlChip value={WEBREQUEST_URL} />
            </div>
          </div>
        ),
      },
      {
        title: 'Pasang ke 1 chart dan muat file .set',
        body: 'Buat akun MT5 lewat tombol + Hubungkan Akun atau klik Token MT5 EA pada kartu akun untuk mengunduh file .set. Tarik ILAConnector ke satu chart mana saja, buka tab Inputs, klik Load pilih file .set, lalu klik OK.',
      },
    ],
    extraTitle: 'Jika status MT5 belum berubah hijau',
    extraItems: [
      'Pastikan tombol Algo Trading di toolbar atas MT5 menyala hijau.',
      'Jika di tab Experts muncul kode 4014, cek kembali alamat https://ilatrading.com di daftar Allow WebRequest.',
      'Pastikan pair yang Anda pakai tampil pada jendela Market Watch MT5.',
    ],
  }
}

export function ConnectorGuideModal({
  kind,
  available,
  triggeredByDownload,
  onClose,
}: {
  kind: ConnectorGuideKind | null
  available?: boolean
  triggeredByDownload?: boolean
  onClose: () => void
}) {
  const [showExtra, setShowExtra] = useState(false)

  if (!kind) return null
  const guide = getGuideContent(kind)
  const Icon = guide.icon

  return (
    <Modal
      open={Boolean(kind)}
      onClose={() => {
        setShowExtra(false)
        onClose()
      }}
      size="lg"
      title={guide.title}
      description={guide.description}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          {available ? (
            <a
              href={guide.downloadUrl}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-secondary/40 px-3 text-xs font-medium text-foreground transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary active:scale-[0.97]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{triggeredByDownload ? 'Unduh ulang jika belum mulai' : guide.downloadLabel}</span>
            </a>
          ) : (
            <span className="text-[11px] text-muted-foreground">
              File unduhan sedang disiapkan dan segera tersedia.
            </span>
          )}
          <Button
            size="sm"
            className="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            onClick={() => {
              setShowExtra(false)
              onClose()
            }}
          >
            Mengerti
          </Button>
        </div>
      }
    >
      <div className="space-y-3.5 py-1 text-xs">
        {triggeredByDownload && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-emerald-800 dark:text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>Unduhan dimulai. Ikuti langkah di bawah ini untuk menyelesaikan pemasangan.</span>
          </div>
        )}

        <ol className="space-y-2.5">
          {guide.steps.map((step, idx) => (
            <li
              key={step.title}
              className="flex gap-2.5 rounded-xl border border-border/80 bg-secondary/15 p-3"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-bold text-background">
                {idx + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-semibold text-foreground">{step.title}</p>
                <div className="text-[11.5px] leading-relaxed text-muted-foreground">
                  {step.body}
                </div>
              </div>
            </li>
          ))}
        </ol>

        {guide.extraTitle && guide.extraItems && (
          <div className="rounded-xl border border-border/70 bg-card px-3 py-2.5">
            <button
              type="button"
              onClick={() => setShowExtra((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left text-[11.5px] font-semibold text-foreground"
            >
              <span className="flex items-center gap-1.5">
                <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                <span>{guide.extraTitle}</span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                  showExtra ? 'rotate-180' : ''
                }`}
              />
            </button>
            {showExtra && (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed text-muted-foreground">
                {guide.extraItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
