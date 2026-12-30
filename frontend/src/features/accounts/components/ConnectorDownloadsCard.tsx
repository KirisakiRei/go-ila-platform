import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, ChevronDown, Download, HelpCircle, Laptop, Lock, Smartphone, Terminal } from 'lucide-react'
import {
  ConnectorGuideModal,
  type ConnectorGuideKind,
} from '@/features/accounts/components/ConnectorGuideModal'
import { useSafeBillingHidden } from '@/lib/billing-visibility'
import { getDesktopBridge } from '@/lib/desktop-bridge'
import { useConnectorDownloads } from '@/lib/queries'
import { canUseLocalConnector } from '@/lib/tier'
import { cn } from '@/lib/utils'
import type { Tier } from '@/types/api'

const META: Record<
  string,
  { title: string; subtitle: string; icon: typeof Laptop; kind: ConnectorGuideKind }
> = {
  'desktop-win': {
    title: 'Windows Desktop',
    subtitle: 'cTrader & Match-Trader, multi-akun',
    icon: Laptop,
    kind: 'desktop-win',
  },
  'android-apk': {
    title: 'Android APK',
    subtitle: 'cTrader & Match-Trader, multi-akun',
    icon: Smartphone,
    kind: 'android-apk',
  },
  'mt5-ea': {
    title: 'MT5 Expert Advisor',
    subtitle: 'MetaTrader 5 PC atau VPS',
    icon: Terminal,
    kind: 'mt5-ea',
  },
}

/**
 * Panel unduhan global Local Connector (pasang 1x per perangkat untuk semua akun broker).
 * Dilengkapi tooltip panduan dan modal otomatis saat pengguna menekan tombol Unduh.
 */
export function ConnectorDownloadsCard({ tier }: { tier: Tier }) {
  const allowed = canUseLocalConnector(tier)
  const hideBilling = useSafeBillingHidden()
  const { data: downloads } = useConnectorDownloads(allowed)
  const isInsideDesktop = Boolean(getDesktopBridge())
  const isInsideAndroid =
    typeof window !== 'undefined' && Boolean(window.ILANative ?? window.RekaviaNative)
  const [expanded, setExpanded] = useState(false)
  const [guideState, setGuideState] = useState<{
    kind: ConnectorGuideKind
    available: boolean
    triggeredByDownload: boolean
  } | null>(null)

  if (!allowed) {
    return (
      <div className="mb-4 flex flex-col gap-3 rounded-xl border border-border bg-card px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-foreground">Aplikasi Local Connector</h2>
            <span className="rounded-md border border-border bg-secondary/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              Mulai paket Plus
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Unduh Windows Desktop, Android APK, dan MT5 Expert Advisor untuk eksekusi langsung dari IP perangkat Anda.
          </p>
        </div>
        {!hideBilling && (
          <Link
            to="/langganan"
            className="inline-flex h-8 shrink-0 items-center justify-center rounded-md bg-foreground px-3 text-xs font-semibold text-background transition-opacity hover:opacity-90"
          >
            Upgrade ke Plus
          </Link>
        )}
      </div>
    )
  }

  const items = downloads ?? [
    {
      id: 'desktop-win',
      available: false,
      filename: 'ILAConnector.exe',
      download_url: '/api/v1/connectors/downloads/desktop-win',
    },
    {
      id: 'android-apk',
      available: false,
      filename: 'ILAConnector.apk',
      download_url: '/api/v1/connectors/downloads/android-apk',
    },
    {
      id: 'mt5-ea',
      available: false,
      filename: 'ILAConnector.mq5',
      download_url: '/api/v1/connectors/downloads/mt5-ea',
    },
  ]

  return (
    <>
      <div className="mb-4 overflow-hidden rounded-xl border border-border bg-card">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-secondary/30 sm:px-4"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">Aplikasi Local Connector</h2>
              <span className="hidden rounded-md border border-border bg-secondary/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-block">
                {items.length} perangkat
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Jalankan eksekusi order langsung dari PC, VPS, atau HP Anda.
            </p>
          </div>
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary/40 text-muted-foreground">
            <ChevronDown
              className={cn(
                'h-4 w-4 transition-transform duration-200',
                expanded && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </span>
        </button>

        {expanded && (
          <div className="border-t border-border/70 px-3.5 pb-3.5 pt-3 sm:px-4 sm:pb-4">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {items.map((item) => {
                const info = META[item.id] ?? {
                  title: item.id,
                  subtitle: item.filename,
                  icon: Download,
                  kind: 'desktop-win' as ConnectorGuideKind,
                }
                const Icon = info.icon
                const alreadyInstalledHere =
                  (isInsideDesktop && item.id === 'desktop-win') ||
                  (isInsideAndroid && item.id === 'android-apk')

                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-secondary/20 px-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate">{info.title}</span>
                        {item.version && (
                          <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                            v{item.version}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">{info.subtitle}</p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {/* Tombol Panduan dengan tooltip origin-aware (hover desktop + klik semua perangkat) */}
                      <div className="group/tip relative">
                        <button
                          type="button"
                          aria-label={`Panduan ${info.title}`}
                          onClick={() =>
                            setGuideState({
                              kind: info.kind,
                              available: item.available,
                              triggeredByDownload: false,
                            })
                          }
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-secondary hover:text-foreground active:scale-[0.97]"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                        </button>
                        <span
                          role="tooltip"
                          className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 hidden -translate-x-1/2 origin-bottom scale-[0.97] whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-[10.5px] font-medium text-background opacity-0 shadow-md transition-[transform,opacity] duration-125 ease-[cubic-bezier(0.23,1,0.32,1)] sm:block group-hover/tip:scale-100 group-hover/tip:opacity-100 group-focus-within/tip:scale-100 group-focus-within/tip:opacity-100"
                        >
                          Lihat panduan pasang
                        </span>
                      </div>

                      {alreadyInstalledHere ? (
                        <span className="inline-flex h-8 items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Terpasang</span>
                        </span>
                      ) : item.available ? (
                        <a
                          href={item.download_url}
                          onClick={() =>
                            setGuideState({
                              kind: info.kind,
                              available: true,
                              triggeredByDownload: true,
                            })
                          }
                          className="inline-flex h-8 items-center gap-1 rounded-md bg-foreground px-3 text-[11.5px] font-semibold text-background transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:opacity-90 active:scale-[0.97]"
                          title={`Unduh ${item.filename}`}
                        >
                          <Download className="h-3 w-3" />
                          <span>Unduh</span>
                        </a>
                      ) : (
                        <span className="inline-flex h-8 items-center rounded-md border border-border px-2.5 text-[10.5px] font-medium text-muted-foreground">
                          Segera hadir
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      <ConnectorGuideModal
        kind={guideState?.kind ?? null}
        available={guideState?.available}
        triggeredByDownload={guideState?.triggeredByDownload}
        onClose={() => setGuideState(null)}
      />
    </>
  )
}
