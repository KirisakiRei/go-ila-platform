import { Download, KeyRound, Laptop, Smartphone, Terminal } from 'lucide-react'
import { useConnectorDownloads } from '@/lib/queries'

const META: Record<
  string,
  { title: string; subtitle: string; icon: typeof Laptop }
> = {
  'desktop-win': {
    title: 'Windows Desktop',
    subtitle: 'cTrader & Match-Trader, multi-akun',
    icon: Laptop,
  },
  'android-apk': {
    title: 'Android APK',
    subtitle: 'cTrader & Match-Trader, multi-akun',
    icon: Smartphone,
  },
  'mt5-ea': {
    title: 'MT5 Expert Advisor',
    subtitle: 'MetaTrader 5 PC atau VPS',
    icon: Terminal,
  },
}

/**
 * Panel unduhan global Local Connector (pasang 1x per perangkat untuk semua akun broker).
 */
export function ConnectorDownloadsCard() {
  const { data: downloads } = useConnectorDownloads(true)

  const items = downloads ?? [
    { id: 'desktop-win', available: false, filename: 'RekaviaConnector.exe', download_url: '/api/v1/connectors/downloads/desktop-win' },
    { id: 'android-apk', available: false, filename: 'RekaviaConnector.apk', download_url: '/api/v1/connectors/downloads/android-apk' },
    { id: 'mt5-ea', available: false, filename: 'RekaviaConnector.mq5', download_url: '/api/v1/connectors/downloads/mt5-ea' },
  ]

  return (
    <div className="mb-4 rounded-xl border border-border bg-card p-3.5 sm:p-4">
      <h2 className="text-sm font-semibold text-foreground">Aplikasi Local Connector</h2>
      <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">
        Pasang sekali di PC atau HP Anda untuk menjalankan semua akun broker dari IP sendiri. Untuk
        menyambungkan akun, klik{' '}
        <span className="inline-flex items-center gap-0.5 font-medium text-foreground">
          <KeyRound className="h-3 w-3" /> Token Konektor
        </span>{' '}
        pada kartu akun di bawah.
      </p>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {items.map((item) => {
          const info = META[item.id] ?? {
            title: item.id,
            subtitle: item.filename,
            icon: Download,
          }
          const Icon = info.icon
          return (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2.5 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{info.title}</span>
                </div>
                <p className="truncate text-[11px] text-muted-foreground">{info.subtitle}</p>
              </div>
              {item.available ? (
                <a
                  href={item.download_url}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-foreground px-3 text-[11.5px] font-semibold text-background hover:opacity-90"
                  title={`Unduh ${item.filename}`}
                >
                  <Download className="h-3 w-3" />
                  <span>Unduh</span>
                </a>
              ) : (
                <span className="inline-flex h-8 shrink-0 items-center rounded-md border border-border px-2.5 text-[10.5px] font-medium text-muted-foreground">
                  Segera hadir
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
