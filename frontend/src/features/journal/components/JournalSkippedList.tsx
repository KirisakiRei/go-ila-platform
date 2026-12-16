import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { EmptyState } from '@/components/ui'
import { SkippedEvidenceChart } from '@/features/charts/SkippedEvidenceChart'
import { resolveCycleShortName } from '@/features/signals/lib/signal-slots'
import { formatDateTime, formatPrice, formatR } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { useIsMobile } from '@/lib/use-mobile-viewport'
import type { JournalSkipped } from '@/types/api'

function labelStatus(status: string): string {
  switch (status) {
    case 'REJECTED':
      return 'Tidak tereksekusi'
    case 'SKIPPED':
      return 'Dilewati'
    case 'EXPIRED':
      return 'Kedaluwarsa'
    case 'OPPORTUNITY':
      return 'Menunggu keputusan'
    case 'READY_TO_ENTRY':
      return 'Siap entry'
    default:
      return 'Tidak tereksekusi'
  }
}

function alasanTerbaca(item: JournalSkipped): string {
  if (item.reason) return item.reason
  switch (item.status) {
    case 'OPPORTUNITY':
      return 'Eksekusi otomatis tidak aktif untuk pasangan timeframe ini.'
    case 'READY_TO_ENTRY':
      return 'Menunggu konfirmasi sebelum masa berlaku habis.'
    case 'EXPIRED':
      return 'Masa berlaku sinyal habis sebelum dieksekusi.'
    default:
      return ''
  }
}

function hasilSinyal(item: JournalSkipped): {
  label: string
  tone: 'positif' | 'negatif' | 'berlangsung'
} {
  switch (item.eval_status) {
    case 'TP':
      return {
        label:
          item.eval_r_lower != null && Number.isFinite(item.eval_r_lower)
            ? `Take Profit (${formatR(item.eval_r_lower)})`
            : 'Take Profit',
        tone: 'positif',
      }
    case 'SL':
      return { label: 'Stop Loss (-1R)', tone: 'negatif' }
    default:
      return { label: 'Sedang Berjalan', tone: 'berlangsung' }
  }
}

function durasiRingkas(mulai: string, akhir: string): string {
  const ms = new Date(akhir).getTime() - new Date(mulai).getTime()
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 60_000) return '<1 menit'
  const menit = Math.floor(ms / 60_000)
  if (menit < 60) return `${menit} menit`
  const jam = Math.floor(menit / 60)
  if (jam < 24) return `${jam} jam ${menit % 60} menit`
  const hari = Math.floor(jam / 24)
  return `${hari} hari ${jam % 24} jam`
}

const TONE_CLASS: Record<'positif' | 'negatif' | 'berlangsung', string> = {
  positif: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  negatif: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400',
  berlangsung: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400',
}

/**
 * JournalSkippedList menampilkan daftar sinyal entry yang tidak tereksekusi oleh akun,
 * dengan 3 kategori status hasil: Sedang Berjalan, Take Profit, dan Stop Loss.
 */
export function JournalSkippedList({ items }: { items: JournalSkipped[] }) {
  const isMobile = useIsMobile()
  const [terbuka, setTerbuka] = useState<string | null>(null)

  const entryItems = items.filter((item) => item.entry_price > 0)

  if (entryItems.length === 0) {
    return (
      <EmptyState
        title="Tidak ada sinyal terlewat"
        description="Tidak ada sinyal entry yang tidak tereksekusi untuk filter ini."
      />
    )
  }

  return (
    <section aria-label="Sinyal tidak tereksekusi" className="space-y-3">
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {entryItems.map((item) => {
          const kunci = `${item.signal_id}-${item.occurred_at}`
          const pasangan = item.htf && item.ltf ? `${item.htf} → ${item.ltf}` : ''
          const hasil = hasilSinyal(item)
          const alasan = alasanTerbaca(item)
          const digits = priceDigits(item.symbol, item.entry_price)
          const selesai = item.eval_status === 'TP' || item.eval_status === 'SL'
          const hargaExit = item.eval_exit_price ?? item.eval_price
          const akhirDurasi = selesai ? item.eval_at : item.eval_checked_at
          const mulaiDurasi = item.eval_entry_at || item.occurred_at
          const durasi =
            mulaiDurasi && akhirDurasi ? durasiRingkas(mulaiDurasi, akhirDurasi) : ''

          return (
            <li key={kunci} className="flex min-w-0 flex-col gap-2 break-words p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    {item.symbol || '—'}
                    {(() => {
                      const cycle = resolveCycleShortName(item.strategy_version, item.htf, item.ltf)
                      return cycle ? (
                        <span
                          className="text-[11px] font-normal text-muted-foreground"
                          title={item.htf && item.ltf ? `${item.htf} · ${item.ltf}` : undefined}
                        >
                          ({cycle})
                        </span>
                      ) : null
                    })()}
                  </span>
                  {item.direction && (
                    <span className="text-[11px] font-medium uppercase text-muted-foreground">
                      {item.direction}
                    </span>
                  )}
                  {pasangan && (
                    <span className="text-[11px] text-muted-foreground">{pasangan}</span>
                  )}
                  {item.strategy_version && (
                    <span className="text-[11px] text-muted-foreground">
                      {item.strategy_version}
                    </span>
                  )}
                </div>
                <span
                  className={`rounded border px-2 py-0.5 text-[10.5px] font-medium ${TONE_CLASS[hasil.tone]}`}
                >
                  {hasil.label}
                </span>
              </div>

              <p className="tabular text-xs text-foreground/85">
                Entry {formatPrice(item.entry_price, digits)} · SL{' '}
                {formatPrice(item.stop_loss, digits)} · TP {formatPrice(item.take_profit, digits)}
                {item.risk_reward > 0 ? ` · RR ${formatR(item.risk_reward)}` : ''}
              </p>

              <p className="text-xs text-muted-foreground">
                <span>{labelStatus(item.status)}</span>
                {alasan && (
                  <>
                    {' '}
                    · <span>{alasan}</span>
                  </>
                )}
              </p>

              {(!isMobile || kunci === terbuka) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="tabular">Waktu sinyal: {formatDateTime(item.occurred_at)}</span>
                  {selesai && item.eval_at && (
                    <span className="tabular">
                      Selesai: {formatDateTime(item.eval_at)}
                      {hargaExit != null && hargaExit > 0
                        ? ` · ${formatPrice(hargaExit, digits)}`
                        : ''}
                    </span>
                  )}
                  {durasi && <span className="tabular">Durasi: {durasi}</span>}
                </div>
              )}

              <button
                type="button"
                onClick={() => setTerbuka(kunci === terbuka ? null : kunci)}
                aria-expanded={terbuka === kunci}
                aria-controls={`chart-${kunci}`}
                className="inline-flex w-fit items-center gap-1 rounded-md border border-border px-2.5 py-1 text-[11px] font-semibold text-foreground transition-colors duration-150 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.98] motion-reduce:transition-none"
              >
                <ChevronDown
                  aria-hidden="true"
                  className={`h-3 w-3 motion-reduce:transition-none transition-transform duration-150 ${terbuka === kunci ? 'rotate-180' : ''}`}
                />
                {terbuka === kunci ? 'Tutup chart' : 'Lihat chart'}
              </button>

              {terbuka === kunci && (
                <div id={`chart-${kunci}`} className="min-w-0">
                  <SkippedEvidenceChart item={item} enabled height={280} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
