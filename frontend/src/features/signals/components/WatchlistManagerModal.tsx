import { useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Info, Plus, Search, Trash2 } from 'lucide-react'
import { Alert, Badge, Button, Input, Modal, Skeleton } from '@/components/ui'
import { Ila2FlowGuide } from '@/features/strategies/components/Ila2FlowGuide'
import { ApiError } from '@/lib/api-error'
import {
  useCreateSubscription,
  useDeleteSubscription,
  usePairCatalog,
  useStrategies,
  useSubscriptions,
} from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { PairCatalogResponse, StrategyVersion } from '@/types/api'
import { formatFeedLabel, getFeedLogo } from '../lib/feed-label'

type OpsiPair = {
  symbol: string
  feedSource: string
  name: string
  description?: string
  aliases?: string
  categoryKey: string
  categoryLabel: string
  groupKey: string
  groupLabel: string
}

type GrupSimbol = {
  symbol: string
  name: string
  aliases?: string
  categoryKey: string
  categoryLabel: string
  groupKey: string
  groupLabel: string
  variants: OpsiPair[]
}

function pairKey(symbol: string, feedSource?: string): string {
  return `${symbol.trim().toUpperCase()}|${(feedSource ?? '').trim().toUpperCase()}`
}

function ServerLabel({ feed }: { feed?: string }) {
  const key = (feed ?? '').trim().toUpperCase()
  const label = formatFeedLabel(key)
  if (!label) return null
  const logo = getFeedLogo(key)
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-border/80 bg-secondary/40 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-foreground/85">
      {logo && (
        <img
          src={logo}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="h-3.5 w-3.5 shrink-0 rounded-full object-contain"
        />
      )}
      <span>{label}</span>
    </span>
  )
}

function ratakanKatalog(catalog?: PairCatalogResponse): OpsiPair[] {
  if (!catalog) return []
  const out: OpsiPair[] = []
  for (const category of catalog.categories) {
    for (const group of category.groups) {
      for (const pair of group.pairs) {
        out.push({
          symbol: pair.symbol,
          feedSource: (pair.feed_source ?? '').trim().toUpperCase(),
          name: pair.name,
          description: pair.description,
          aliases: pair.aliases,
          categoryKey: category.key,
          categoryLabel: category.label,
          groupKey: group.key,
          groupLabel: group.label,
        })
      }
    }
  }
  return out
}

const METODE_INFO: Record<
  StrategyVersion,
  { judul: string; tagline: string; poin: string[]; cocok: string }
> = {
  'ila-2.0': {
    judul: 'ILA 2.0',
    tagline: 'Time Cycle · HTF C2 → LTF CISD → Entry RR 1:2',
    poin: [
      'Menyaring setup berbasis Time Cycle baku (Monthly s.d. Micro) dengan konfirmasi C2 HTF dan trigger CISD di LTF.',
      'Entry pada close konfirmasi CISD, SL di puncak/dasar rangkaian, dan target tetap RR 1:2.',
    ],
    cocok: 'Monthly s.d. Micro Cycle · Pemula sampai menengah',
  },
  'ila-3.0': {
    judul: 'ILA 3.0',
    tagline: 'Multi-konsep lanjutan',
    poin: [
      'Menggabungkan multi-frame confluence dalam satu penilaian.',
      'Mengintegrasikan kerangka Quotational Thinking (QT) untuk validasi setup.',
      'Filter ketat dengan akurasi terarah untuk setup berkualitas tinggi.',
    ],
    cocok: 'Trader berpengalaman · Timeframe H1–H4 · Tersedia untuk tier Plus',
  },
}

/**
 * WatchlistManagerModal menyatukan daftar Watchlist Pair aktif (hapus) dan
 * katalog penambahan pair (maksimal 8 simbol) ke dalam satu modal ringkas,
 * menggantikan halaman terpisah `/strategi`.
 */
export function WatchlistManagerModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { data: catalog, isLoading: loadingCatalog } = usePairCatalog()
  const { data: subs, isLoading: loadingSubs } = useSubscriptions()
  const create = useCreateSubscription()
  const remove = useDeleteSubscription()

  const [cari, setCari] = useState('')
  const [kategori, setKategori] = useState('all')
  const [grup, setGrup] = useState('all')
  const [galat, setGalat] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [expandedSymbols, setExpandedSymbols] = useState<Record<string, boolean>>({})

  const displaySubs = useMemo(() => {
    const seen = new Set<string>()
    return (subs ?? []).filter((s) => {
      if (!s.is_active) return false
      const key = pairKey(s.symbol, s.feed_source)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [subs])

  const semua = useMemo(() => ratakanKatalog(catalog), [catalog])
  const sudahDipantau = useMemo(
    () => new Set(displaySubs.map((s) => pairKey(s.symbol, s.feed_source))),
    [displaySubs],
  )
  const canAdd = displaySubs.length < 8

  const daftarKategori = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of semua) {
      if (!map.has(item.categoryKey)) map.set(item.categoryKey, item.categoryLabel)
    }
    return Array.from(map, ([key, label]) => ({ key, label }))
  }, [semua])

  const daftarGrup = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of semua) {
      if (kategori !== 'all' && item.categoryKey !== kategori) continue
      if (!map.has(item.groupKey)) map.set(item.groupKey, item.groupLabel)
    }
    return Array.from(map, ([key, label]) => ({ key, label }))
  }, [semua, kategori])

  const hasilGrup = useMemo<GrupSimbol[]>(() => {
    const kata = cari.trim().toLowerCase()
    const filtered = semua.filter((item) => {
      if (kategori !== 'all' && item.categoryKey !== kategori) return false
      if (grup !== 'all' && item.groupKey !== grup) return false
      if (!kata) return true
      const feedLabel = formatFeedLabel(item.feedSource).toLowerCase()
      return (
        item.symbol.toLowerCase().includes(kata) ||
        item.name.toLowerCase().includes(kata) ||
        (item.aliases?.toLowerCase().includes(kata) ?? false) ||
        item.feedSource.toLowerCase().includes(kata) ||
        feedLabel.includes(kata)
      )
    })

    const map = new Map<string, GrupSimbol>()
    for (const item of filtered) {
      const sym = item.symbol.toUpperCase()
      const existing = map.get(sym)
      if (existing) {
        existing.variants.push(item)
      } else {
        map.set(sym, {
          symbol: item.symbol,
          name: item.name,
          aliases: item.aliases,
          categoryKey: item.categoryKey,
          categoryLabel: item.categoryLabel,
          groupKey: item.groupKey,
          groupLabel: item.groupLabel,
          variants: [item],
        })
      }
    }
    return Array.from(map.values())
  }, [semua, cari, kategori, grup])

  const toggleExpand = (symbol: string) => {
    setExpandedSymbols((prev) => ({ ...prev, [symbol]: !prev[symbol] }))
  }

  const isSubscribed = (symbol: string, feedSource: string) => {
    if (sudahDipantau.has(pairKey(symbol, feedSource))) return true
    // Kompatibilitas langganan legacy tanpa feed_source.
    if (feedSource && sudahDipantau.has(pairKey(symbol, ''))) return true
    return false
  }

  const tambahPair = async (symbol: string, feedSource: string) => {
    if (!canAdd) return
    setGalat(null)
    const key = pairKey(symbol, feedSource)
    setBusyKey(key)
    try {
      await create.mutateAsync(
        feedSource ? { symbol, feed_source: feedSource } : { symbol },
      )
    } catch (err) {
      setGalat(err instanceof ApiError ? err.message : 'Gagal menambahkan pair ke watchlist.')
    } finally {
      setBusyKey(null)
    }
  }

  const hapusPair = async (id: string, symbol: string, feedSource?: string) => {
    setGalat(null)
    const key = pairKey(symbol, feedSource)
    setBusyKey(key)
    try {
      await remove.mutateAsync(id)
    } catch (err) {
      setGalat(err instanceof ApiError ? err.message : 'Gagal menghapus pair dari watchlist.')
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Kelola Watchlist Pair"
      description={`Pilih hingga 8 instrumen & server data untuk dipantau radar (${displaySubs.length}/8 aktif). Eksekusi & time cycle diatur per akun broker.`}
    >
      <div className="space-y-4">
        {galat && (
          <Alert variant="destructive" className="text-xs">
            {galat}
          </Alert>
        )}

        {/* Watchlist Aktif Saat Ini */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Aktif di Watchlist ({displaySubs.length}/8)
            </span>
          </div>
          {loadingSubs ? (
            <Skeleton className="h-10 w-full rounded-xl" />
          ) : displaySubs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-secondary/20 px-3 py-3 text-xs text-muted-foreground">
              Belum ada pair aktif. Pilih instrumen &amp; server dari katalog di bawah ini.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {displaySubs.map((sub) => {
                const key = pairKey(sub.symbol, sub.feed_source)
                const isBusy = busyKey === key
                const serverLabel = formatFeedLabel(sub.feed_source)
                const serverLogo = getFeedLogo(sub.feed_source)
                return (
                  <span
                    key={sub.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary/50 py-1 pl-2.5 pr-1.5 text-xs font-semibold text-foreground"
                  >
                    {serverLogo && (
                      <img
                        src={serverLogo}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        className="h-3.5 w-3.5 shrink-0 rounded-full object-contain"
                      />
                    )}
                    <span>{sub.symbol}</span>
                    {serverLabel && (
                      <span className="font-mono text-[10px] font-medium text-muted-foreground">
                        · {serverLabel}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={isBusy || remove.isPending}
                      onClick={() => void hapusPair(sub.id, sub.symbol, sub.feed_source)}
                      aria-label={`Hapus ${sub.symbol}${serverLabel ? ` ${serverLabel}` : ''} dari watchlist`}
                      className="flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive disabled:opacity-40"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                )
              })}
            </div>
          )}
        </div>

        {/* Pencarian & Filter Katalog */}
        <div className="space-y-2.5 border-t border-border pt-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={cari}
              onChange={(e) => setCari(e.target.value)}
              placeholder="Cari simbol, alias, atau server (mis. NZDUSD, NASDAQ, OANDA, BTCUSDT)..."
              className="pl-9 text-xs"
            />
          </div>

          {daftarKategori.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
              <Button
                type="button"
                size="sm"
                variant={kategori === 'all' ? 'default' : 'outline'}
                className="h-7 shrink-0 text-[11px]"
                onClick={() => {
                  setKategori('all')
                  setGrup('all')
                }}
              >
                Semua
              </Button>
              {daftarKategori.map((c) => (
                <Button
                  key={c.key}
                  type="button"
                  size="sm"
                  variant={kategori === c.key ? 'default' : 'outline'}
                  className="h-7 shrink-0 text-[11px]"
                  onClick={() => {
                    setKategori(c.key)
                    setGrup('all')
                  }}
                >
                  {c.label}
                </Button>
              ))}
            </div>
          )}

          {kategori !== 'all' && daftarGrup.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
              <Button
                type="button"
                size="sm"
                variant={grup === 'all' ? 'default' : 'outline'}
                className="h-7 shrink-0 text-[11px]"
                onClick={() => setGrup('all')}
              >
                Semua Sub-grup
              </Button>
              {daftarGrup.map((entry) => (
                <Button
                  key={entry.key}
                  type="button"
                  size="sm"
                  variant={grup === entry.key ? 'default' : 'outline'}
                  className="h-7 shrink-0 text-[11px]"
                  onClick={() => setGrup(entry.key)}
                >
                  {entry.label}
                </Button>
              ))}
            </div>
          )}

          {/* Daftar Pair Katalog (TradingView-style multi-server dropdown) */}
          <div className="max-h-[42dvh] overflow-y-auto rounded-xl border border-border sm:max-h-[21rem]">
            {loadingCatalog ? (
              <div className="space-y-2 p-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : hasilGrup.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-xs font-medium text-foreground">Tidak ada pair yang cocok</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Coba kata kunci lain atau reset penyaringan.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-3 text-xs"
                  onClick={() => {
                    setCari('')
                    setKategori('all')
                    setGrup('all')
                  }}
                >
                  Reset Penyaringan
                </Button>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {hasilGrup.map((group) => {
                  const primary = group.variants[0]
                  if (!primary) return null
                  const multiServer = group.variants.length > 1
                  const autoExpandSingleHit =
                    multiServer &&
                    cari.trim().length >= 3 &&
                    hasilGrup.length === 1 &&
                    expandedSymbols[group.symbol] === undefined
                  const isExpanded = Boolean(expandedSymbols[group.symbol] ?? autoExpandSingleHit)
                  const activeVariantCount = group.variants.filter((v) =>
                    isSubscribed(v.symbol, v.feedSource),
                  ).length
                  const primaryUsed = isSubscribed(primary.symbol, primary.feedSource)
                  const primaryBusy = busyKey === pairKey(primary.symbol, primary.feedSource)

                  return (
                    <li key={group.symbol}>
                      <div className="flex items-center justify-between gap-2 px-3 py-2.5 transition-colors hover:bg-secondary/30">
                        {multiServer ? (
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? 'Tutup' : 'Buka'} daftar server untuk ${group.symbol}`}
                            onClick={() => toggleExpand(group.symbol)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground">
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-foreground">
                                  {group.symbol}
                                </span>
                                <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                  +{group.variants.length - 1} server
                                </span>
                                {activeVariantCount > 0 && (
                                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                    {activeVariantCount} aktif
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-[11px] text-muted-foreground">
                                {group.name
                                  ? `${group.name} · ${group.categoryLabel}`
                                  : `${group.categoryLabel} · ${group.groupLabel}`}
                              </p>
                            </div>
                          </button>
                        ) : (
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold text-foreground">
                                {group.symbol}
                              </span>
                              {group.name && (
                                <span className="truncate text-[11.5px] text-muted-foreground">
                                  {group.name}
                                </span>
                              )}
                            </div>
                            <p className="truncate text-[10.5px] text-muted-foreground">
                              {group.categoryLabel} · {group.groupLabel}
                            </p>
                          </div>
                        )}

                        <div className="flex shrink-0 items-center gap-2">
                          <ServerLabel feed={primary.feedSource} />
                          {primaryUsed ? (
                            <Badge variant="muted" className="shrink-0 gap-1 text-[10px]">
                              <Check className="h-3 w-3" />
                              Aktif
                            </Badge>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!canAdd || primaryBusy || create.isPending}
                              isLoading={primaryBusy}
                              onClick={() => void tambahPair(primary.symbol, primary.feedSource)}
                              aria-label={`Tambah ${primary.symbol} ${formatFeedLabel(primary.feedSource)}`}
                              className="h-7 shrink-0 gap-1 px-2 text-[11px]"
                            >
                              <Plus className="h-3 w-3" />
                              <span className="hidden sm:inline">Tambah</span>
                            </Button>
                          )}
                        </div>
                      </div>

                      {multiServer && isExpanded && (
                        <ul className="border-t border-border/60 bg-secondary/20 py-1">
                          {group.variants.map((variant) => {
                            const vKey = pairKey(variant.symbol, variant.feedSource)
                            const vUsed = isSubscribed(variant.symbol, variant.feedSource)
                            const vBusy = busyKey === vKey
                            return (
                              <li
                                key={vKey}
                                className="ml-5 flex items-center justify-between gap-2 border-l-2 border-border/70 py-1.5 pl-3 pr-3 text-xs"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="font-semibold text-foreground/90">
                                    {variant.symbol}
                                  </span>
                                  <ServerLabel feed={variant.feedSource} />
                                </div>
                                {vUsed ? (
                                  <Badge variant="muted" className="shrink-0 gap-1 text-[10px]">
                                    <Check className="h-3 w-3" />
                                    Aktif
                                  </Badge>
                                ) : (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={!canAdd || vBusy || create.isPending}
                                    isLoading={vBusy}
                                    onClick={() =>
                                      void tambahPair(variant.symbol, variant.feedSource)
                                    }
                                    aria-label={`Tambah ${variant.symbol} ${formatFeedLabel(variant.feedSource)}`}
                                    className="h-7 shrink-0 gap-1 px-2 text-[11px]"
                                  >
                                    <Plus className="h-3 w-3" />
                                    Tambah
                                  </Button>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}

/**
 * MethodGuideModal menampilkan ringkasan metode analisis (ILA 2.0 / ILA 3.0)
 * beserta panduan alur entry ILA 2.0 langsung dari header Radar & Sinyal.
 */
export function MethodGuideModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { data: strategies, isLoading } = useStrategies()
  const metodeTampil = useMemo(() => (strategies ?? []).filter((s) => s.allowed), [strategies])
  const [selected, setSelected] = useState<StrategyVersion>('ila-2.0')
  const activeVersion: StrategyVersion =
    metodeTampil.some((s) => s.version === selected)
      ? selected
      : (metodeTampil[0]?.version ?? 'ila-2.0')
  const info = METODE_INFO[activeVersion]

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="2xl"
      className="sm:max-w-3xl"
      title="Alur Metode Analisis ILA"
      description="Panduan alur setup yang digunakan radar untuk menyaring peluang entry."
    >
      {isLoading ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : (
        <div className="space-y-4">
          {metodeTampil.length > 1 && (
            <div className="flex items-center gap-1 border-b border-border">
              {metodeTampil.map((s) => {
                const aktif = activeVersion === s.version
                return (
                  <button
                    key={s.version}
                    type="button"
                    onClick={() => setSelected(s.version)}
                    className={cn(
                      '-mb-px border-b-2 px-4 py-2 text-xs font-semibold transition-colors',
                      aktif
                        ? 'border-foreground text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {METODE_INFO[s.version]?.judul ?? s.name}
                  </button>
                )
              })}
            </div>
          )}

          {activeVersion === 'ila-2.0' ? (
            <Ila2FlowGuide />
          ) : (
            info && (
              <div className="rounded-xl border border-border bg-secondary/30 p-3.5">
                <div className="flex items-center gap-2">
                  <Info className="h-4 w-4 text-foreground" />
                  <p className="text-xs font-semibold text-foreground">{info.tagline}</p>
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
                  {info.poin.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
                <p className="mt-2.5 text-[11px] font-medium text-foreground/80">
                  Cocok untuk: {info.cocok}
                </p>
              </div>
            )
          )}
        </div>
      )}
    </Modal>
  )
}
