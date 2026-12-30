import { useMemo, useState } from 'react'
import { Clock, Radio, Settings, SlidersHorizontal, TrendingDown, TrendingUp } from 'lucide-react'
import { Button, Card, CardContent } from '@/components/ui'
import { cn } from '@/lib/utils'
import type { Signal } from '@/types/api'
import {
  BIAS_FILTER_META,
  HTF_TYPE_FILTER_META,
  getCycleFilterForSlot,
  type ActiveCycleFilterBadge,
} from '../lib/cycle-filter'
import {
  mapSignalsToSlots,
  pilihSlotAwal,
  semuaTimeframeMati,
  timeframeSlotDipantau,
  type TimeframeSlot,
} from '../lib/signal-slots'
import { SignalDetail } from './SignalDetail'

export function TimeframeRadarMatrix({
  signals,
  strategy,
  symbol,
  timeframeAktif,
  cycleFilters,
  activeSlotKey,
  onSelectSlot,
  onOpenCycleSettings,
  hideSlotTabs = false,
  mobileClean = false,
}: {
  signals: Signal[]
  strategy: 'ila-2.0' | 'ila-3.0'
  symbol: string
  /**
   * Pasangan timeframe yang sedang dipantau untuk metode ini.
   * `null` berarti belum diketahui, sehingga slot tidak ditandai mati.
   */
  timeframeAktif?: Set<string> | null
  /** Peta filter Bias & Tipe HTF aktif per cycle. */
  cycleFilters?: Map<string, ActiveCycleFilterBadge> | null
  /** Kunci slot aktif bila disinkronkan dengan komponen luar (mis. Chart Setup). */
  activeSlotKey?: string | null
  onSelectSlot?: (key: string) => void
  /** Membuka Drawer pengaturan langsung ke cycle yang sedang dilihat. */
  onOpenCycleSettings?: (slot: { htf: string; ltf: string }) => void
  /** Sembunyikan deretan pil slot internal bila pemilih sudah ditampilkan di luar. */
  hideSlotTabs?: boolean
  /** Mode ringkas ramah pemula untuk mobile (tanpa nested card, teknis dilipat default). */
  mobileClean?: boolean
}) {
  // Matriks dikunci ke satu metode. Penyaringan ini pengaman tambahan supaya
  // sinyal dari metode lain tidak pernah ikut membentuk slot di matriks ini.
  const slots = useMemo(() => {
    const signalMetode = signals.filter((s) => s.strategy_version === strategy)
    return mapSignalsToSlots(signalMetode, strategy)
  }, [signals, strategy])
  const aktif = timeframeAktif ?? null
  const matiSemua = semuaTimeframeMati(aktif)

  // Otomatis arahkan ke slot dipantau yang paling relevan (READY → WAIT_CISD → WAIT_SWEEP → aktif pertama)
  const initialKey = pilihSlotAwal(slots, aktif)
  const [internalKey, setInternalKey] = useState<string>(initialKey)

  const pickSlot = (key: string) => {
    setInternalKey(key)
    onSelectSlot?.(key)
  }

  const targetKey = activeSlotKey || internalKey
  const currentSlot =
    slots.find((s) => s.key === targetKey) ??
    slots.find((s) => s.key === initialKey) ??
    slots[0]
  const currentDipantau = currentSlot ? timeframeSlotDipantau(aktif, currentSlot) : true
  const currentFilter =
    !matiSemua && currentSlot && currentDipantau
      ? getCycleFilterForSlot(cycleFilters, currentSlot)
      : undefined
  const openCurrentSettings = () => {
    if (currentSlot && onOpenCycleSettings) {
      onOpenCycleSettings({ htf: currentSlot.htf, ltf: currentSlot.ltf })
      return
    }
    gulirKePengaturan()
  }

  return (
    <div className="space-y-4">
      {!hideSlotTabs && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-3">
          {slots.map((slot) => {
            const dipantau = timeframeSlotDipantau(aktif, slot)
            const isActive = slot.key === currentSlot?.key
            const isReady = dipantau && slot.status === 'READY'
            const isWaitCisd = dipantau && slot.status === 'WAIT_CISD'
            const isWaitSweep = dipantau && slot.status === 'WAIT_SWEEP'

            return (
              <button
                key={slot.key}
                type="button"
                onClick={() => pickSlot(slot.key)}
                className={cn(
                  'group flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]',
                  isActive
                    ? 'border-foreground bg-foreground text-background shadow-sm'
                    : 'border-border bg-card text-foreground hover:bg-secondary/60',
                )}
              >
                {strategy === 'ila-2.0' && slot.cycle ? (
                  <span className="inline-flex items-baseline gap-1.5">
                    <span className="font-semibold">{slot.cycle}</span>
                    <span
                      className={cn(
                        'font-mono text-[10px]',
                        isActive ? 'text-background/75' : 'text-muted-foreground',
                      )}
                    >
                      {slot.label}
                    </span>
                  </span>
                ) : (
                  <span className="font-mono">{slot.label}</span>
                )}

                {!dipantau ? (
                  <span
                    className={cn(
                      'text-[9.5px] font-mono',
                      isActive ? 'text-background/70' : 'text-muted-foreground',
                    )}
                  >
                    OFF
                  </span>
                ) : isReady ? (
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-bold font-mono',
                      isActive ? 'bg-background text-foreground' : 'bg-foreground text-background',
                    )}
                  >
                    READY
                  </span>
                ) : isWaitCisd ? (
                  <span
                    className={cn(
                      'inline-flex items-center rounded px-1.5 py-0.5 text-[9.5px] font-mono',
                      isActive ? 'bg-background/20 text-background' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    WAIT CISD
                  </span>
                ) : isWaitSweep ? (
                  <span
                    className={cn(
                      'inline-flex items-center rounded px-1.5 py-0.5 text-[9.5px] font-mono',
                      isActive ? 'bg-background/20 text-background' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {strategy === 'ila-2.0' ? 'WAIT C2' : 'WAIT SWEEP'}
                  </span>
                ) : (
                  <span
                    className={cn(
                      'text-[9.5px] font-mono',
                      isActive ? 'text-background/70' : 'text-muted-foreground',
                    )}
                  >
                    SCAN
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {currentFilter && (
        <ActiveCycleFilterBar filter={currentFilter} onOpenSettings={openCurrentSettings} />
      )}

      {matiSemua ? (
        <SemuaTimeframeMatiState symbol={symbol} strategy={strategy} compact={mobileClean} />
      ) : /*
       * Urutan pemeriksaan disengaja: "tidak dipantau" didahulukan atas sinyal
       * terakhir. Slot yang dimatikan masih menyimpan sinyal lama di database,
       * dan menampilkannya lebih dulu membuat radar terbaca sedang memindai
       * padahal engine sudah berhenti mengevaluasinya.
       */
      currentSlot && !currentDipantau ? (
        <SlotMatiState slot={currentSlot} symbol={symbol} compact={mobileClean} />
      ) : currentSlot?.latestSignal ? (
        <SignalDetail signal={currentSlot.latestSignal} mobileClean={mobileClean} />
      ) : (
        <SlotEmptyState
          slot={currentSlot}
          symbol={symbol}
          activeFilter={currentFilter}
          onOpenSettings={openCurrentSettings}
          compact={mobileClean}
        />
      )}
    </div>
  )
}

function SemuaTimeframeMatiState({
  symbol,
  strategy,
  compact = false,
}: {
  symbol: string
  strategy: 'ila-2.0' | 'ila-3.0'
  compact?: boolean
}) {
  return (
    <Card className="border-dashed border-border bg-card/60">
      <CardContent
        className={cn(
          'flex flex-col items-center justify-center gap-2 text-center',
          compact ? 'px-4 py-8' : 'py-12',
        )}
      >
        <Radio className="h-8 w-8 text-muted-foreground/60" />
        <h4 className="text-sm font-semibold text-foreground">
          Timeframe {strategy === 'ila-3.0' ? 'ILA 3.0' : 'ILA 2.0'} belum dipantau untuk {symbol}
        </h4>
        <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
          Seluruh pasangan timeframe metode ini sedang dimatikan, sehingga tidak ada
          yang dievaluasi. Aktifkan minimal satu pasangan timeframe agar pemantauan
          dimulai kembali.
        </p>
        <Button size="sm" variant="outline" className="mt-1 min-h-[40px]" onClick={gulirKePengaturan}>
          Aktifkan pemantauan
        </Button>
      </CardContent>
    </Card>
  )
}

/**
 * gulirKePengaturan membuka modal pengaturan pair (atau menggulir ke
 * #pengaturan-timeframe bila dipakai di halaman lain).
 */
function gulirKePengaturan() {
  window.dispatchEvent(new CustomEvent('ila:open-timeframe-settings'))
  window.requestAnimationFrame(() => {
    const semua = document.querySelectorAll<HTMLElement>('#pengaturan-timeframe')
    const terlihat = Array.from(semua).find((el) => el.offsetParent !== null) ?? semua[0]
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    terlihat?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' })
  })
}

function SlotMatiState({
  slot,
  compact = false,
}: {
  slot?: TimeframeSlot
  symbol: string
  compact?: boolean
}) {
  return (
    <Card className="border-dashed border-border bg-card/60">
      <CardContent
        className={cn(
          'flex flex-col items-center justify-center gap-2 text-center',
          compact ? 'px-4 py-8' : 'py-12',
        )}
      >
        <Radio className="h-8 w-8 text-muted-foreground/60" />
        <h4 className="text-sm font-semibold text-foreground">
          {slot?.cycle ? `${slot.cycle} (${slot.label})` : slot?.label || 'Timeframe'} tidak dipantau
        </h4>
        <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
          Pasangan timeframe ini dimatikan pada pengaturan timeframe akun, jadi engine
          tidak mengevaluasinya. Data terakhir yang tampil bisa berasal dari sebelum
          pemantauan dimatikan.
        </p>
        <Button size="sm" variant="outline" className="mt-1 min-h-[40px]" onClick={gulirKePengaturan}>
          Aktifkan pemantauan
        </Button>
      </CardContent>
    </Card>
  )
}

function ActiveCycleFilterBar({
  filter,
  onOpenSettings,
}: {
  filter: ActiveCycleFilterBadge
  onOpenSettings: () => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-secondary/30 px-3.5 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
          <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          Filter Aktif:
        </span>

        {filter.mixed ? (
          <span className="inline-flex items-center rounded-md border border-border bg-card px-2 py-0.5 text-[11px] font-semibold text-foreground">
            {filter.summaryText}
          </span>
        ) : (
          <>
            {filter.bias !== 'both' && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold leading-none',
                  BIAS_FILTER_META[filter.bias].chipClass,
                )}
              >
                {filter.bias === 'bullish' ? (
                  <TrendingUp className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <TrendingDown className="h-3 w-3" aria-hidden="true" />
                )}
                {BIAS_FILTER_META[filter.bias].onlyLabel}
              </span>
            )}
            {filter.htfType !== 'both' && (
              <span
                className={cn(
                  'inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold leading-none',
                  HTF_TYPE_FILTER_META[filter.htfType].chipClass,
                )}
              >
                {HTF_TYPE_FILTER_META[filter.htfType].onlyLabel}
              </span>
            )}
          </>
        )}

        <span className="hidden text-[11px] text-muted-foreground sm:inline">
          · Setup di luar filter tidak ditampilkan
        </span>
      </div>

      <button
        type="button"
        onClick={onOpenSettings}
        aria-label="Atur filter cycle ini"
        className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-[background-color,border-color,transform] duration-150 hover:border-foreground/40 hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
      >
        <Settings className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Atur</span>
      </button>
    </div>
  )
}

function SlotEmptyState({
  slot,
  symbol,
  activeFilter,
  onOpenSettings,
  compact = false,
}: {
  slot?: TimeframeSlot
  symbol: string
  activeFilter?: ActiveCycleFilterBadge
  onOpenSettings?: () => void
  compact?: boolean
}) {
  return (
    <Card className="border-dashed border-border bg-card/60">
      <CardContent
        className={cn(
          'flex flex-col items-center justify-center gap-2 text-center',
          compact ? 'px-4 py-8' : 'py-12',
        )}
      >
        <Clock className="h-7 w-7 text-muted-foreground/60" />
        <h4 className="text-sm font-semibold text-foreground">
          Radar Memantau {symbol} ·{' '}
          {slot?.cycle ? `${slot.cycle} (${slot.label})` : slot?.label || 'Timeframe'}
        </h4>
        <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
          {activeFilter
            ? `Belum ada setup yang cocok dengan filter aktif (${activeFilter.summaryText}). Setup di luar filter disembunyikan otomatis.`
            : compact
              ? 'Belum ada peluang baru pada cycle ini. Sistem terus memantau pergerakan harga secara otomatis.'
              : 'Belum ada setup struktur yang terbentuk pada cycle ini. Engine terus memindai C2 closure pada key level HTF & konfirmasi CISD secara otomatis.'}
        </p>
        {activeFilter && onOpenSettings && (
          <Button
            size="sm"
            variant="outline"
            className="mt-1 min-h-[40px] gap-1.5 text-xs"
            onClick={onOpenSettings}
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            Atur Filter Cycle
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
