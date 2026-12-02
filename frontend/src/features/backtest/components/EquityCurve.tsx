import { useMemo, useState } from 'react'
import { Maximize2 } from 'lucide-react'
import { SmoothEquityCurve } from '@/features/charts/SmoothEquityCurve'
import { cn } from '@/lib/utils'
import type { BacktestEquityPoint } from '@/types/api'
import { formatWaktu } from '../lib/tanggal'

/**
 * EquityCurve menggambar kurva ekuitas backtest memakai komponen grafik
 * SmoothEquityCurve yang sama dengan Dashboard: garis halus bergradasi hijau
 * di atas modal awal dan merah di bawah modal awal, hover interaktif per titik,
 * serta mode layar penuh.
 */
export function EquityCurve({
  titik,
  ekuitasAwal,
}: {
  titik: BacktestEquityPoint[]
  ekuitasAwal: number
}) {
  const [fullscreen, setFullscreen] = useState(false)

  const ringkasan = useMemo(() => {
    let nilaiMin = ekuitasAwal
    let nilaiMaks = ekuitasAwal
    let drawdownTerburuk = 0
    let titikDrawdownMaks: BacktestEquityPoint | null = null

    for (const satu of titik) {
      if (satu.ekuitas < nilaiMin) nilaiMin = satu.ekuitas
      if (satu.ekuitas > nilaiMaks) nilaiMaks = satu.ekuitas
      if (satu.drawdown > drawdownTerburuk) {
        drawdownTerburuk = satu.drawdown
        titikDrawdownMaks = satu
      }
    }

    const akhir = titik[titik.length - 1]?.ekuitas ?? ekuitasAwal
    const selisih = akhir - ekuitasAwal
    const persen = ekuitasAwal > 0 ? (selisih / ekuitasAwal) * 100 : 0
    return { nilaiMin, nilaiMaks, drawdownTerburuk, titikDrawdownMaks, akhir, selisih, persen }
  }, [titik, ekuitasAwal])

  const points = useMemo(
    () =>
      titik.map((satu, idx) => ({
        key: `${satu.waktu}-${idx}`,
        value: satu.ekuitas,
      })),
    [titik],
  )

  if (titik.length < 2) {
    return (
      <div className="flex h-[180px] items-center justify-center rounded-xl border border-dashed border-border bg-secondary/20 text-[13px] text-muted-foreground">
        Kurva ekuitas muncul setelah ada minimal dua trade.
      </div>
    )
  }

  const isPositive = ringkasan.selisih > 0
  const isNegative = ringkasan.selisih < 0
  const deltaTone = isPositive
    ? 'text-emerald-600 dark:text-emerald-400'
    : isNegative
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-foreground'

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card/95 p-3.5 sm:p-5">
      {/* Header ringkas selaras dengan kartu Kurva Performa Dashboard */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span
              className={cn(
                'font-mono text-xl font-bold tabular-nums tracking-tight sm:text-2xl',
                deltaTone,
              )}
            >
              {formatUang(ringkasan.akhir)}
            </span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {ringkasan.selisih >= 0 ? '+' : ''}
              {formatUang(ringkasan.selisih)} ({ringkasan.persen >= 0 ? '+' : ''}
              {ringkasan.persen.toFixed(1)}%)
              {ringkasan.drawdownTerburuk > 0
                ? ` · Max DD -${ringkasan.drawdownTerburuk.toFixed(1)}%`
                : ''}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
            Modal awal {formatUang(ekuitasAwal)} · {titik.length} titik ekuitas
          </p>
        </div>

        <button
          type="button"
          onClick={() => setFullscreen(true)}
          aria-label="Perbesar kurva ekuitas ke layar penuh"
          title="Layar penuh"
          className="press inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-secondary/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
        >
          <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <SmoothEquityCurve
        points={points}
        baseline={ekuitasAwal}
        animationKey={`bt-${titik.length}-${ekuitasAwal}-${ringkasan.akhir.toFixed(0)}`}
        ariaLabel={`Kurva ekuitas dari ${formatUang(ringkasan.nilaiMin)} ke ${formatUang(ringkasan.nilaiMaks)}`}
        formatAxis={(v) => formatSumbu(v)}
        baselineLabel={formatSumbu(ekuitasAwal)}
        fullscreenOpen={fullscreen}
        onFullscreenChange={setFullscreen}
        fullscreenAriaLabel="Tampilan layar penuh kurva ekuitas backtest"
        fullscreenTitle={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>Kurva Ekuitas Backtest</span>
            <span className={cn('font-mono text-xs font-bold tabular-nums sm:text-sm', deltaTone)}>
              {formatUang(ringkasan.akhir)} ({ringkasan.persen >= 0 ? '+' : ''}
              {ringkasan.persen.toFixed(1)}%)
            </span>
          </span>
        }
        fullscreenFooter={
          <div className="flex flex-wrap items-center justify-between gap-2 tabular">
            <span>
              Rentang {formatUang(ringkasan.nilaiMin)} — {formatUang(ringkasan.nilaiMaks)}
            </span>
            {ringkasan.titikDrawdownMaks && (
              <span>
                Drawdown terdalam -{ringkasan.drawdownTerburuk.toFixed(1)}% pada{' '}
                {formatWaktu(ringkasan.titikDrawdownMaks.waktu)}
              </span>
            )}
          </div>
        }
        renderHoverDetail={(idx) => {
          const pt = titik[idx]
          if (!pt) return null
          const diff = pt.ekuitas - ekuitasAwal
          const tone =
            diff > 0
              ? 'text-emerald-600 dark:text-emerald-400'
              : diff < 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-foreground'
          return (
            <>
              <span className="font-medium text-foreground">
                Titik #{idx + 1} ·{' '}
                <span className="font-mono text-[11px] text-muted-foreground">
                  {formatWaktu(pt.waktu)}
                </span>
              </span>
              <span className="flex items-center gap-2 font-mono tabular-nums">
                <span className={cn('font-semibold', tone)}>
                  {formatUang(pt.ekuitas)} ({diff >= 0 ? '+' : ''}
                  {formatUang(diff)})
                </span>
                {pt.drawdown > 0 && (
                  <span className="text-[11px] text-muted-foreground">
                    DD -{pt.drawdown.toFixed(1)}%
                  </span>
                )}
              </span>
            </>
          )
        }}
        renderIdleDetail={() => (
          <>
            <span className="truncate">
              Pilih titik kurva untuk melihat detail ekuitas &amp; drawdown
            </span>
            <span className="font-mono text-[11px] tabular-nums">
              {formatUang(ringkasan.nilaiMin)} — {formatUang(ringkasan.nilaiMaks)}
            </span>
          </>
        )}
      />
    </div>
  )
}

function formatUang(nilai: number): string {
  const abs = Math.abs(nilai)
  const formatted = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(abs)
  return nilai < 0 ? `−$${formatted}` : `$${formatted}`
}

function formatSumbu(nilai: number): string {
  const abs = Math.abs(nilai)
  if (abs >= 1_000_000) return `${(nilai / 1_000_000).toFixed(1)}M`
  if (abs >= 10_000) return `${(nilai / 1_000).toFixed(1)}k`
  return Math.round(nilai).toString()
}
