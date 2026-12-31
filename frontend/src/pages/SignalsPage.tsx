import { useCallback, useEffect, useState, useMemo } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  Info,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Settings,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { buildUpgradeHref, TierLockPanel } from '@/components/ui/tier-lock'
import { isNativeConnectorApp } from '@/lib/platform'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Section,
  Skeleton,
  TradeStatusGroup,
} from '@/components/ui'
import {
  useAccounts,
  usePositions,
  useSignalHistory,
  useSignals,
  useStrategies,
  useStrategySwitchMatrix,
  useSubscriptions,
  useTimeframeSwitchMatrix,
} from '@/lib/queries'
import { brokerDisplayName } from '@/features/accounts/components/ConnectorHealthBadge'
import { formatDateTime, formatMoney, formatNumber, formatPrice, formatR } from '@/lib/format'
import { priceDigits } from '@/lib/pricePrecision'
import { cn } from '@/lib/utils'
import {
  OUTCOME_BADGE_CLASS,
  dedupeSetupSignals,
  describeSignalOutcome,
  isRadarProgressSignal,
} from '@/features/signals/lib/outcome'
import type { Signal } from '@/types/api'
import {
  setTimeframeDipantau,
  mapSignalsToSlots,
  pilihSlotAwal,
  ringkasanSlot,
  signalMatchesSlot,
  timeframeSlotDipantau,
  type TimeframeSlot,
} from '@/features/signals/lib/signal-slots'
import { slotPalingDekat, stageOf, type SlotStage } from '@/features/signals/lib/slot-stage'
import { buildCycleFilterMap } from '@/features/signals/lib/cycle-filter'
import { CallEntryAlertBanner } from '@/features/signals/components/CallEntryAlertBanner'
import { CycleSelectorStrip } from '@/features/signals/components/CycleSelectorStrip'
import { Ila3UnderDevState } from '@/features/signals/components/Ila3UnderDevState'
import { PengaturanPairModal } from '@/features/signals/components/PengaturanPairModal'
import {
  MethodGuideModal,
  WatchlistManagerModal,
} from '@/features/signals/components/WatchlistManagerModal'
import { formatFeedLabel, getFeedLogo } from '@/features/signals/lib/feed-label'
import { TimeframeRadarMatrix } from '@/features/signals/components/TimeframeRadarMatrix'
import { TradingRadarChart } from '@/features/charts/TradingRadarChart'
import { TimeframeBadge } from '@/features/signals/components/TimeframeBadge'
import { SignalsMobileView } from './components/SignalsMobileView'

function useIsDesktopViewport(): boolean {
  const read = () => {
    if (typeof window === 'undefined') return true
    if (typeof window.matchMedia === 'function') {
      const mql = window.matchMedia('(min-width: 1024px)')
      // Di lingkungan uji (JSDOM) innerWidth bawaan 1024 walau matchMedia palsu.
      if (!mql.matches && window.innerWidth >= 1024) return true
      if (window.innerWidth < 1024) return false
      return mql.matches
    }
    return window.innerWidth >= 1024
  }

  const [isDesktop, setIsDesktop] = useState<boolean>(read)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const update = () => setIsDesktop(read())
    window.addEventListener('resize', update)
    const mql =
      typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1024px)') : null
    mql?.addEventListener?.('change', update)
    return () => {
      window.removeEventListener('resize', update)
      mql?.removeEventListener?.('change', update)
    }
  }, [])

  return isDesktop
}

export default function SignalsPage() {
  const { user } = useAuthContext()
  const navigate = useNavigate()
  const isFreeTier = (user?.tier ?? 'free') === 'free'
  const isDesktop = useIsDesktopViewport()
  const [params, setParams] = useSearchParams()
  const pairParam = params.get('pair')
  const feedParam = params.get('feed')?.trim().toUpperCase() || null
  const strategyParam = params.get('strategy')
  const slotParam = params.get('slot')
  const { data: signals, isLoading: loadingSignals, isFetching, refetch } = useSignals(100)
  const { data: positions, isLoading: loadingPositions } = usePositions(100)
  const { data: accounts } = useAccounts()
  const { data: subscriptions, isLoading: loadingSubs } = useSubscriptions()

  const accountLabelById = useMemo(() => {
    const map = new Map<string, string>()
    for (const acc of accounts ?? []) {
      map.set(acc.id, acc.label?.trim() || brokerDisplayName(acc.broker_type))
    }
    return map
  }, [accounts])
  const { data: strategies } = useStrategies()
  const ila3Strategy = useMemo(
    () => (strategies ?? []).find((s) => s.version === 'ila-3.0'),
    [strategies],
  )
  const ila3UnderDev = ila3Strategy?.status === 'under_development'
  const adaIla3 = useMemo(
    () => Boolean(ila3Strategy?.allowed && ila3Strategy?.available && !ila3UnderDev),
    [ila3Strategy, ila3UnderDev],
  )
  const ila3TierLocked = Boolean(ila3Strategy && !ila3UnderDev && !adaIla3)
  const showIla3Tab = Boolean(ila3UnderDev || adaIla3 || ila3TierLocked)
  const [activeStrategyFilter, setActiveStrategyFilter] = useState<'ila-2.0' | 'ila-3.0'>(() =>
    strategyParam === 'ila-3.0' ? 'ila-3.0' : 'ila-2.0',
  )
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(() => slotParam || null)

  // Sinkronkan tab strategi & cycle saat user membuka tautan langsung dari notifikasi header.
  const navQueryKey = `${pairParam ?? ''}|${strategyParam ?? ''}|${slotParam ?? ''}`
  const [prevNavQueryKey, setPrevNavQueryKey] = useState(navQueryKey)
  if (navQueryKey !== prevNavQueryKey) {
    setPrevNavQueryKey(navQueryKey)
    if (strategyParam === 'ila-3.0' || strategyParam === 'ila-2.0') {
      setActiveStrategyFilter(strategyParam)
    }
    if (slotParam) {
      setSelectedSlotKey(slotParam)
    }
  }
  const [historyOpen, setHistoryOpen] = useState(true)
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false)
  const [drawerInitialCycle, setDrawerInitialCycle] = useState<{ htf: string; ltf: string } | null>(null)
  const [watchlistOpenState, setWatchlistOpenState] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const promoPairRestriction = user?.promo_pair_restriction ?? null
  const watchlistLocked = Boolean(promoPairRestriction && promoPairRestriction.allowed_pairs.length > 0)
  const promoUnlockLabel = useMemo(() => {
    if (!promoPairRestriction?.locked_until) return null
    const dt = new Date(promoPairRestriction.locked_until)
    if (Number.isNaN(dt.getTime())) return null
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    }).format(dt)
  }, [promoPairRestriction?.locked_until])
  const watchlistLockedTooltip = promoPairRestriction
    ? `Promo ${promoPairRestriction.coupon_code}: watchlist dibatasi ke ${promoPairRestriction.allowed_pairs.join(', ')}${promoUnlockLabel ? ` hingga ${promoUnlockLabel}` : ''}.`
    : undefined
  const watchlistParamActive = params.get('watchlist') === '1'
  const watchlistOpen = isDesktop && !watchlistLocked && (watchlistOpenState || watchlistParamActive)
  const closeWatchlist = () => {
    setWatchlistOpenState(false)
    if (params.has('watchlist')) {
      const next = new URLSearchParams(params)
      next.delete('watchlist')
      setParams(next, { replace: true })
    }
  }

  const cleanSignals = useMemo(() => dedupeSetupSignals(signals ?? []), [signals])

  // Tab ILA 3.0 tetap tampil saat under development agar user melihat status pengembangan.
  const strategiTersedia = useMemo(
    () => (showIla3Tab ? (['ila-2.0', 'ila-3.0'] as const) : (['ila-2.0'] as const)).slice(),
    [showIla3Tab],
  )
  const showIla3UnderDevPanel = activeStrategyFilter === 'ila-3.0' && ila3UnderDev
  const showIla3TierLockPanel = activeStrategyFilter === 'ila-3.0' && ila3TierLocked
  const hideIla3Content = showIla3UnderDevPanel || showIla3TierLockPanel

  // Hanya ambil pair dari subscription aktif di watchlist agar sinkron dengan watchlist
  const allPairs = useMemo(() => {
    const set = new Set<string>()
    for (const sub of subscriptions ?? []) {
      if (sub.symbol && sub.is_active) {
        set.add(sub.symbol.toUpperCase())
      }
    }
    return Array.from(set).sort()
  }, [subscriptions])

  // Peta simbol -> daftar server aktif user agar kartu & chart sinkron dengan server pilihan.
  const feedsByPair = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const sub of subscriptions ?? []) {
      if (!sub.symbol || !sub.is_active) continue
      const sym = sub.symbol.toUpperCase()
      const feed = (sub.feed_source ?? '').trim().toUpperCase()
      if (!feed) continue
      const list = map.get(sym) ?? []
      if (!list.includes(feed)) {
        list.push(feed)
        map.set(sym, list)
      }
    }
    return map
  }, [subscriptions])

  // Hanya izinkan pairParam jika pair tersebut ada dalam watchlist aktif
  const activePair = useMemo(() => {
    if (!pairParam) return null
    const upper = pairParam.toUpperCase()
    return allPairs.includes(upper) ? upper : null
  }, [pairParam, allPairs])

  const activePairFeeds = useMemo(
    () => (activePair ? (feedsByPair.get(activePair) ?? []) : []),
    [activePair, feedsByPair],
  )
  const activeFeed = useMemo(() => {
    if (!activePair) return null
    if (feedParam && activePairFeeds.includes(feedParam)) return feedParam
    return activePairFeeds[0] ?? null
  }, [activePair, activePairFeeds, feedParam])

  // Matriks switch dipakai hanya untuk membedakan "sedang memindai" dari
  // "tidak ada timeframe yang dipindai". Tidak memengaruhi eksekusi.
  const { data: timeframeMatrix } = useTimeframeSwitchMatrix(activePair)

  // Sinyal dan posisi untuk pair (+ server bila multi-server) yang sedang aktif
  const pairSignals = useMemo(() => {
    if (!activePair) return []
    return cleanSignals.filter((s) => {
      if (s.symbol.toUpperCase() !== activePair) return false
      if (activeFeed && s.feed_source && s.feed_source.toUpperCase() !== activeFeed) {
        return false
      }
      return true
    })
  }, [cleanSignals, activePair, activeFeed])

  const pairPositions = useMemo(() => {
    if (!activePair) return []
    return (positions ?? []).filter((p) => p.symbol.toUpperCase() === activePair)
  }, [positions, activePair])

  // Filter berdasarkan metode (ILA 2.0 / ILA 3.0). Tidak ada mode campuran
  // supaya chart dan matriks timeframe tidak pernah tercampur antar metode.
  const filteredSignals = useMemo(() => {
    return pairSignals.filter((s) => s.strategy_version === activeStrategyFilter)
  }, [pairSignals, activeStrategyFilter])

  const timeframeAktif = useMemo(
    () => setTimeframeDipantau(timeframeMatrix, activeStrategyFilter),
    [timeframeMatrix, activeStrategyFilter],
  )
  const cycleFilters = useMemo(
    () => buildCycleFilterMap(timeframeMatrix, activeStrategyFilter),
    [timeframeMatrix, activeStrategyFilter],
  )

  const slotsMetode = useMemo(
    () => mapSignalsToSlots(filteredSignals, activeStrategyFilter),
    [filteredSignals, activeStrategyFilter],
  )

  const effectiveSlotKey = useMemo(() => {
    if (selectedSlotKey && slotsMetode.some((s) => s.key === selectedSlotKey)) {
      return selectedSlotKey
    }
    return pilihSlotAwal(slotsMetode, timeframeAktif)
  }, [selectedSlotKey, slotsMetode, timeframeAktif])

  const activeSlot = useMemo(
    () => slotsMetode.find((s) => s.key === effectiveSlotKey) ?? null,
    [slotsMetode, effectiveSlotKey],
  )
  const activeSlotName = activeSlot?.cycle ?? activeSlot?.label ?? ''

  // Riwayat setup khusus untuk pair + feed + metode + Time Cycle yang sedang dibuka,
  // diambil langsung dari server agar cycle swing (W/H4, D1/H1) tidak tergeser limit global.
  const historyQuery = useMemo(() => {
    if (!activePair || !activeSlot || hideIla3Content) return null
    return {
      symbol: activePair,
      feedSource: activeFeed ?? undefined,
      strategy: activeStrategyFilter,
      htf: activeSlot.htf,
      ltf: activeSlot.ltf,
      limit: 24,
    }
  }, [activePair, activeFeed, activeStrategyFilter, activeSlot, hideIla3Content])

  const {
    data: cycleHistoryRaw,
    isFetching: fetchingCycleHistory,
    refetch: refetchCycleHistory,
  } = useSignalHistory(historyQuery)

  const cycleHistorySignals = useMemo(
    () => (cycleHistoryRaw ? dedupeSetupSignals(cycleHistoryRaw) : undefined),
    [cycleHistoryRaw],
  )

  // Daftar riwayat hanya berisi setup sungguhan sesuai tab Time Cycle yang aktif,
  // bukan baris pantauan radar (`status-*` / `WAIT_*` berharga 0).
  const signalsRiwayat = useMemo(() => {
    if (hideIla3Content) return []
    const source = cycleHistorySignals ?? filteredSignals
    return source
      .filter((s) => !isRadarProgressSignal(s) && (!activeSlot || signalMatchesSlot(s, activeSlot)))
      .sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime())
  }, [cycleHistorySignals, filteredSignals, activeSlot, hideIla3Content])

  const filteredPositions = useMemo(() => {
    if (hideIla3Content) return []
    return pairPositions.filter((p) => p.strategy_version === activeStrategyFilter)
  }, [pairPositions, activeStrategyFilter, hideIla3Content])

  // Pagination untuk riwayat setup sinyal agar tidak melar panjang ke bawah
  const [historyPage, setHistoryPage] = useState(1)
  // 4 per halaman agar chart di atasnya tetap lega dibaca.
  const historyPerPage = 4
  const totalHistoryPages = Math.ceil(signalsRiwayat.length / historyPerPage) || 1
  const safeHistoryPage = Math.min(historyPage, totalHistoryPages)
  const paginatedSignals = useMemo(() => {
    const start = (safeHistoryPage - 1) * historyPerPage
    return signalsRiwayat.slice(start, start + historyPerPage)
  }, [signalsRiwayat, safeHistoryPage])

  const handleSelectPair = (symbol: string, strategy?: 'ila-2.0' | 'ila-3.0', feed?: string) => {
    if (strategy) setActiveStrategyFilter(strategy)
    setSelectedSlotKey(null)
    setHistoryPage(1)
    const next: Record<string, string> = { pair: symbol }
    if (feed) next.feed = feed
    setParams(next)
  }

  const handleSelectFeed = (feed: string) => {
    if (!activePair) return
    setSelectedSlotKey(null)
    setHistoryPage(1)
    setParams({ pair: activePair, feed })
  }

  const handleBackToPairs = () => {
    setSelectedSlotKey(null)
    params.delete('pair')
    params.delete('feed')
    params.delete('strategy')
    params.delete('slot')
    setParams(params)
  }

  // URL kembali dari halaman detail sinyal agar user mendarat tepat di pair & cycle sebelumnya.
  const signalBackUrl = useMemo(() => {
    const qs = new URLSearchParams()
    if (activePair) qs.set('pair', activePair)
    if (activeFeed) qs.set('feed', activeFeed)
    if (activeStrategyFilter !== 'ila-2.0') qs.set('strategy', activeStrategyFilter)
    if (effectiveSlotKey) qs.set('slot', effectiveSlotKey)
    const q = qs.toString()
    return q ? `/sinyal?${q}` : '/sinyal'
  }, [activePair, activeFeed, activeStrategyFilter, effectiveSlotKey])

  const isLoading = loadingSignals || loadingSubs

  // Putaran pada tombol "Muat Ulang" hanya mewakili permintaan yang diminta
  // pengguna. Penyegaran berkala berjalan di latar belakang, dan menampilkan
  // spinner tiap 15 detik membuat halaman tampak terus dimuat ulang.
  const [memuatManual, setMemuatManual] = useState(false)
  const muatUlang = async () => {
    setMemuatManual(true)
    try {
      if (historyQuery) {
        await Promise.all([refetch(), refetchCycleHistory()])
      } else {
        await refetch()
      }
    } finally {
      setMemuatManual(false)
    }
  }

  // Deep-link `/sinyal?watchlist=1` pada mobile/tablet langsung dialihkan ke halaman Kelola Watchlist.
  useEffect(() => {
    if (isDesktop || watchlistLocked || !watchlistParamActive) return
    navigate(`/sinyal/watchlist?from=${encodeURIComponent(signalBackUrl)}`, {
      replace: true,
      state: { from: signalBackUrl },
    })
  }, [isDesktop, watchlistLocked, watchlistParamActive, navigate, signalBackUrl])

  const handleOpenWatchlist = useCallback(() => {
    if (watchlistLocked) return
    if (!isDesktop) {
      navigate(`/sinyal/watchlist?from=${encodeURIComponent(signalBackUrl)}`, {
        state: { from: signalBackUrl },
      })
      return
    }
    setWatchlistOpenState(true)
  }, [watchlistLocked, isDesktop, navigate, signalBackUrl])

  const handleOpenSettings = useCallback(() => {
    if (!activePair) return
    if (!isDesktop) {
      const qs = new URLSearchParams({ from: signalBackUrl })
      if (activeStrategyFilter !== 'ila-2.0') qs.set('strategy', activeStrategyFilter)
      navigate(`/sinyal/atur/${encodeURIComponent(activePair)}?${qs.toString()}`, {
        state: { from: signalBackUrl },
      })
      return
    }
    setDrawerInitialCycle(null)
    setSettingsDrawerOpen(true)
  }, [activePair, isDesktop, activeStrategyFilter, signalBackUrl, navigate])

  const handleOpenCycleSettings = useCallback(
    (slot: { htf: string; ltf: string }) => {
      if (!activePair) return
      if (!isDesktop) {
        const qs = new URLSearchParams({
          htf: slot.htf,
          ltf: slot.ltf,
          from: signalBackUrl,
        })
        if (activeStrategyFilter !== 'ila-2.0') qs.set('strategy', activeStrategyFilter)
        navigate(`/sinyal/atur/${encodeURIComponent(activePair)}?${qs.toString()}`, {
          state: { from: signalBackUrl },
        })
        return
      }
      setDrawerInitialCycle(slot)
      setSettingsDrawerOpen(true)
    },
    [activePair, isDesktop, activeStrategyFilter, signalBackUrl, navigate],
  )

  // Buka Drawer pengaturan saat tombol "Aktifkan pemantauan" / "Atur Filter" di radar diklik.
  useEffect(() => {
    if (!activePair) return
    const onOpenSettings = () => handleOpenSettings()
    window.addEventListener('ila:open-timeframe-settings', onOpenSettings)
    return () => window.removeEventListener('ila:open-timeframe-settings', onOpenSettings)
  }, [activePair, handleOpenSettings])

  const sharedModals = (
    <>
      {activePair && isDesktop && (
        <PengaturanPairModal
          open={settingsDrawerOpen}
          onClose={() => {
            setSettingsDrawerOpen(false)
            setDrawerInitialCycle(null)
          }}
          symbol={activePair}
          initialStrategy={activeStrategyFilter}
          adaIla3={adaIla3}
          ila3UnderDev={ila3UnderDev}
          ila3TierLocked={ila3TierLocked}
          initialCycle={drawerInitialCycle}
        />
      )}
      {watchlistOpen && <WatchlistManagerModal open={watchlistOpen} onClose={closeWatchlist} />}
      {guideOpen && <MethodGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />}
    </>
  )

  if (!isDesktop) {
    return (
      <>
        <SignalsMobileView
          signals={cleanSignals}
          allPairs={allPairs}
          activePair={activePair}
          onSelectPair={(symbol, slotKey) => {
            handleSelectPair(symbol)
            if (slotKey) setSelectedSlotKey(slotKey)
          }}
          onBackToPairs={handleBackToPairs}
          isLoading={isLoading}
          isFetching={isFetching || fetchingCycleHistory}
          refetch={() =>
            historyQuery ? Promise.all([refetch(), refetchCycleHistory()]) : refetch()
          }
          adaIla3={adaIla3}
          ila3UnderDev={ila3UnderDev}
          ila3TierLocked={ila3TierLocked}
          activeStrategyFilter={activeStrategyFilter}
          onSelectStrategy={(strat) => {
            setActiveStrategyFilter(strat)
            setSelectedSlotKey(null)
            setHistoryPage(1)
          }}
          filteredSignals={filteredSignals}
          cycleHistorySignals={cycleHistorySignals}
          filteredPositions={filteredPositions}
          accountLabelById={accountLabelById}
          timeframeAktif={timeframeAktif}
          cycleFilters={cycleFilters}
          selectedSlotKey={effectiveSlotKey}
          onSelectSlot={(key) => {
            setSelectedSlotKey(key)
          }}
          backUrl={signalBackUrl}
          activeFeed={activeFeed}
          activePairFeeds={activePairFeeds}
          onSelectFeed={handleSelectFeed}
          onOpenSettings={handleOpenSettings}
          onOpenCycleSettings={handleOpenCycleSettings}
          onOpenWatchlist={handleOpenWatchlist}
          watchlistLocked={watchlistLocked}
          watchlistLockedTooltip={watchlistLockedTooltip}
          onOpenGuide={() => setGuideOpen(true)}
        />
        {sharedModals}
      </>
    )
  }
  return (
    <div className="space-y-6">
        <PageHeader
          title={activePair ? `Radar & Sinyal — ${activePair}` : 'Radar & Sinyal'}
          description={
            activePair
              ? `Sinyal aktif dan riwayat eksekusi ${activePair}`
              : 'Watchlist pair dan sinyal aktif'
          }
          actions={
            <div data-tour="signals-watchlist" className="flex flex-wrap items-center gap-2">
              {activePair && (
                <Button variant="outline" size="sm" onClick={handleBackToPairs} className="gap-1.5 text-xs">
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Semua Pair
                </Button>
              )}
              {!activePair && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setGuideOpen(true)}
                    className="gap-1.5 text-xs"
                  >
                    <Info className="h-3.5 w-3.5" />
                    Alur Metode
                  </Button>
                  <Button
                    size="sm"
                    disabled={watchlistLocked}
                    title={watchlistLockedTooltip}
                    onClick={() => setWatchlistOpenState(true)}
                    className="gap-1.5 text-xs"
                  >
                    {watchlistLocked ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Kelola Watchlist
                  </Button>
                </>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void muatUlang()}
                isLoading={memuatManual}
                className="text-xs"
              >
                Muat Ulang
              </Button>
              {activePair && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleOpenSettings}
                  className="gap-1.5 text-xs"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Pengaturan
                </Button>
              )}
            </div>
          }
        />

      {watchlistLocked && promoPairRestriction && !activePair && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-secondary/40 px-3.5 py-2.5 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Lock className="h-3.5 w-3.5 shrink-0 text-foreground/70" />
            <span>
              <strong className="font-semibold text-foreground">Akses Promo {promoPairRestriction.coupon_code}:</strong>{' '}
              Watchlist aktif untuk{' '}
              <span className="font-mono font-medium text-foreground">
                {promoPairRestriction.allowed_pairs.join(', ')}
              </span>
              . Anda tetap dapat mengatur centang pair per akun &amp; saklar time cycle seperti biasa.
              {promoUnlockLabel
                ? ` Kelola seluruh pair paket Plus terbuka otomatis mulai ${promoUnlockLabel}.`
                : ' Kelola seluruh pair terbuka otomatis setelah masa promo berakhir.'}
            </span>
          </div>
        </div>
      )}

      {/* Skeleton hanya untuk pemuatan pertama. Saat data sudah pernah ada,
          perpindahan pair atau penyegaran berkala tidak mengosongkan layar. */}
      {isLoading && !signals ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-56 w-full rounded-xl" />
          ))}
        </div>
      ) : activePair ? (
        /* DETAIL VIEW PER PAIR */
        <div className="space-y-6">
          {/* Tab Utama Pemisah Metode: ILA 2.0 vs ILA 3.0 */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border">
            <div
              role="tablist"
              aria-label={`Metode analisis untuk ${activePair}`}
              className="flex items-center gap-1"
            >
              {strategiTersedia.map((strat, index) => {
                const isSelected = activeStrategyFilter === strat
                const selectStrategy = (nextStrat: 'ila-2.0' | 'ila-3.0') => {
                  setActiveStrategyFilter(nextStrat)
                  setSelectedSlotKey(null)
                  setHistoryPage(1)
                }
                return (
                  <button
                    key={strat}
                    id={`strategy-tab-${strat}`}
                    type="button"
                    role="tab"
                    tabIndex={isSelected ? 0 : -1}
                    aria-selected={isSelected}
                    aria-controls={`strategy-panel-${strat}`}
                    onClick={() => selectStrategy(strat)}
                    onKeyDown={(e) => {
                      if (strategiTersedia.length < 2) return
                      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                        e.preventDefault()
                        const nextIdx =
                          (index + (e.key === 'ArrowRight' ? 1 : -1) + strategiTersedia.length) %
                          strategiTersedia.length
                        const nextStrat = strategiTersedia[nextIdx]
                        if (nextStrat) {
                          selectStrategy(nextStrat)
                          document.getElementById(`strategy-tab-${nextStrat}`)?.focus()
                        }
                      }
                    }}
                    className={cn(
                      'relative shrink-0 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isSelected
                        ? 'border-foreground text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {strat === 'ila-3.0' && ila3TierLocked && (
                        <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      )}
                      <span>{strat === 'ila-2.0' ? 'ILA 2.0' : 'ILA 3.0'}</span>
                      {strat === 'ila-3.0' && ila3UnderDev && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-medium">
                          Dev
                        </Badge>
                      )}
                      {strat === 'ila-3.0' && ila3TierLocked && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[10.5px] font-medium">
                          Plus
                        </Badge>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
            {!hideIla3Content && (
              <div className="flex flex-wrap items-center gap-2 pb-2 text-xs text-muted-foreground">
                <span>
                  {activeStrategyFilter === 'ila-2.0' ? 'New ILA 2.0 · Time Cycle' : 'ILA 3.0'} ·{' '}
                  {signalsRiwayat.length} setup · {filteredPositions.length} posisi
                </span>
                {isFreeTier && activeStrategyFilter === 'ila-2.0' && (
                  <Badge variant="outline" className="text-[11px] font-normal">
                    Free · maks. 2 sinyal entry / cycle / hari
                  </Badge>
                )}
              </div>
            )}
          </div>

          {showIla3UnderDevPanel ? (
            <Ila3UnderDevState
              id="strategy-panel-ila-3.0"
              labelledBy="strategy-tab-ila-3.0"
              onBackToIla2={() => {
                setActiveStrategyFilter('ila-2.0')
                setSelectedSlotKey(null)
                setHistoryPage(1)
              }}
            />
          ) : showIla3TierLockPanel ? (
            <div
              id="strategy-panel-ila-3.0"
              role="tabpanel"
              aria-labelledby="strategy-tab-ila-3.0"
            >
              <TierLockPanel
                title="Strategi ILA 3.0 tersedia mulai paket Plus"
                description="Akses radar New ILA 3.0 berbasis Quarterly Theory (HTF Key Level → SSMT → CISD) dengan pemantauan pair unlimited dan dukungan multi-akun."
                ctaLabel="Upgrade ke Plus"
                targetPlan="plus"
                from="ila3"
              />
            </div>
          ) : (
          <div
            id={`strategy-panel-${activeStrategyFilter}`}
            role="tabpanel"
            aria-labelledby={`strategy-tab-${activeStrategyFilter}`}
            className="space-y-6"
          >
          {/* Call Entry Alert Banner (Pinned di Paling Atas saat Ada Sinyal Siap Eksekusi) */}
          <CallEntryAlertBanner signals={filteredSignals} />

          {/* Kartu Pemilih Time Cycle dengan Status Overview */}
          <CycleSelectorStrip
            signals={filteredSignals}
            strategy={activeStrategyFilter}
            timeframeAktif={timeframeAktif}
            cycleFilters={cycleFilters}
            activeSlotKey={effectiveSlotKey}
            onSelectSlot={(key) => {
              setSelectedSlotKey(key)
              setHistoryPage(1)
            }}
          />

          {/* Sinyal Aktif / Terakhir & Histori Setup (Histori collapse/expand halus) */}
          <div
            className={cn(
              'grid grid-cols-1 transition-[grid-template-columns,column-gap,row-gap] duration-200 [transition-timing-function:var(--ease-out)] motion-reduce:transition-none lg:items-start',
              historyOpen
                ? 'gap-y-6 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px] lg:gap-x-6'
                : 'gap-y-0 lg:grid-cols-[minmax(0,1fr)_0px] xl:grid-cols-[minmax(0,1fr)_0px] lg:gap-x-0',
            )}
          >
            <div className="min-w-0">
              <Section
                title={
                  activeStrategyFilter === 'ila-2.0'
                    ? 'Radar Time Cycle'
                    : 'Radar Analisis Timeframe'
                }
                description={
                  activeStrategyFilter === 'ila-2.0'
                    ? `Pantauan progres time cycle New ILA 2.0 untuk ${activePair} (HTF C2 → LTF CISD → Entry).`
                    : `Pemantauan matriks timeframe multi-tier untuk ${activePair}.`
                }
                actions={
                  !historyOpen ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setHistoryOpen(true)}
                      className="press h-7 gap-1.5 px-2.5 text-xs"
                    >
                      <PanelRightOpen className="h-3.5 w-3.5" />
                      Tampilkan Histori ({signalsRiwayat.length})
                    </Button>
                  ) : undefined
                }
              >
                <TimeframeRadarMatrix
                  signals={filteredSignals}
                  strategy={activeStrategyFilter}
                  symbol={activePair}
                  timeframeAktif={timeframeAktif}
                  cycleFilters={cycleFilters}
                  activeSlotKey={effectiveSlotKey}
                  hideSlotTabs
                  onOpenCycleSettings={handleOpenCycleSettings}
                  onSelectSlot={(key) => {
                    setSelectedSlotKey(key)
                    setHistoryPage(1)
                  }}
                />
              </Section>
            </div>

            {/* Riwayat Setup Sinyal Pair Ini dengan Pagination (Collapsible Smooth) */}
            <div
              aria-hidden={!historyOpen}
              inert={!historyOpen ? true : undefined}
              className={cn(
                'grid min-w-0 overflow-hidden transition-[grid-template-rows] duration-200 [transition-timing-function:var(--ease-out)] motion-reduce:transition-none',
                historyOpen ? 'grid-rows-[1fr]' : 'pointer-events-none grid-rows-[0fr]',
              )}
            >
              <div className="min-h-0 overflow-hidden">
                <div
                  className={cn(
                    'min-w-0 lg:w-[320px] xl:w-[360px] transition-[opacity,transform] [transition-timing-function:var(--ease-out)] motion-reduce:transition-none',
                    historyOpen
                      ? 'translate-x-0 opacity-100 duration-200 [transition-delay:40ms]'
                      : 'translate-x-2 opacity-0 duration-100 [transition-delay:0ms]',
                  )}
                >
                  <Section
                  title="Histori Setup Sinyal"
                  description={`${signalsRiwayat.length} setup ${activeSlotName ? `${activeSlotName} ` : ''}pada ${activePair} · klik untuk lihat detail`}
                  actions={
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setHistoryOpen(false)}
                      className="press h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                      title="Sembunyikan Histori Setup Sinyal"
                    >
                      <PanelRightClose className="h-3.5 w-3.5" />
                      Sembunyikan
                    </Button>
                  }
                >
                {signalsRiwayat.length === 0 ? (
                  <Card>
                    <CardContent className="py-6 text-center text-xs text-muted-foreground">
                      Belum ada riwayat setup {activeSlotName ? `${activeSlotName} ` : ''}pada pair{' '}
                      {activePair} untuk metode {activeStrategyFilter === 'ila-3.0' ? 'ILA 3.0' : 'ILA 2.0'}.
                      <span className="mt-1 block text-[11px] text-muted-foreground/80">
                        Sinyal hanya dikirim untuk pasangan timeframe yang dipantau.
                        Nyalakan minimal satu switch metode{' '}
                        {activeStrategyFilter === 'ila-3.0' ? 'ILA 3.0' : 'ILA 2.0'} pada
                        pair ini di pengaturan switch timeframe.
                      </span>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-2.5">
                    {paginatedSignals.map((signal) => {
                      if (signal.locked) {
                        const nativeApp = isNativeConnectorApp()
                        return (
                          <div
                            key={signal.signal_id}
                            className="relative overflow-hidden rounded-xl border border-border bg-card p-3.5 text-left"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
                                  <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                  <span>Setup baru terdeteksi</span>
                                </span>
                                <TimeframeBadge htf={signal.htf} ltf={signal.ltf} />
                              </div>
                              <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                                {formatDateTime(signal.published_at)}
                              </span>
                            </div>

                            {/* Placeholder blur aman: angka asli diredaksi server sebelum dikirim */}
                            <div
                              aria-hidden="true"
                              className="mt-2.5 grid select-none grid-cols-3 gap-2 border-t border-border pt-2 text-[11.5px] opacity-55 blur-[4px]"
                            >
                              <div>
                                <p className="text-[10px] uppercase text-muted-foreground">Entry</p>
                                <p className="font-mono font-semibold text-foreground">•••••</p>
                              </div>
                              <div>
                                <p className="text-[10px] uppercase text-muted-foreground">SL</p>
                                <p className="font-mono font-semibold text-foreground">•••••</p>
                              </div>
                              <div>
                                <p className="text-[10px] uppercase text-muted-foreground">TP</p>
                                <p className="font-mono font-semibold text-foreground">•••••</p>
                              </div>
                            </div>

                            <div className="mt-3 flex flex-col items-start justify-between gap-2 rounded-lg border border-border/80 bg-secondary/40 px-3 py-2 sm:flex-row sm:items-center">
                              <p className="text-[11.5px] leading-snug text-muted-foreground">
                                {signal.lock_reason ||
                                  'Kuota 2 sinyal Free di cycle ini hari ini sudah terpakai (reset 00:00 WIB).'}
                              </p>
                              {!nativeApp && (
                                <Button
                                  asChild
                                  size="sm"
                                  className="press h-7 shrink-0 gap-1 px-2.5 text-[11px] font-semibold"
                                >
                                  <Link to={buildUpgradeHref('basic', 'sinyal')}>
                                    Upgrade ke Basic
                                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                                  </Link>
                                </Button>
                              )}
                            </div>
                          </div>
                        )
                      }

                      const outcome = describeSignalOutcome(signal)
                      const decimals = priceDigits(signal.symbol, signal.entry_price)

                      return (
                        <Link
                          key={signal.signal_id}
                          to={`/sinyal/${encodeURIComponent(signal.signal_id)}`}
                          state={{ from: signalBackUrl }}
                          className="block w-full rounded-xl border border-border bg-card p-3.5 text-left transition-[border-color,box-shadow,transform] duration-150 [transition-timing-function:var(--ease-out)] hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.985]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 text-xs font-bold',
                                  signal.direction === 'BUY'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : signal.direction === 'SELL'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-muted-foreground',
                                )}
                              >
                                {signal.direction === 'BUY' ? (
                                  <TrendingUp className="h-3.5 w-3.5" />
                                ) : signal.direction === 'SELL' ? (
                                  <TrendingDown className="h-3.5 w-3.5" />
                                ) : null}
                                {signal.direction}
                              </span>
                              <TimeframeBadge htf={signal.htf} ltf={signal.ltf} />
                              {signal.feed_source && (
                                <span className="inline-flex items-center gap-1 rounded border border-border/80 bg-secondary/40 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-muted-foreground">
                                  {getFeedLogo(signal.feed_source) && (
                                    <img
                                      src={getFeedLogo(signal.feed_source) ?? undefined}
                                      alt=""
                                      aria-hidden="true"
                                      draggable={false}
                                      className="h-3 w-3 shrink-0 rounded-full object-contain"
                                    />
                                  )}
                                  <span>{formatFeedLabel(signal.feed_source)}</span>
                                </span>
                              )}
                              {outcome.executedBadge && (
                                <Badge variant="outline" className="px-1.5 py-0 text-[11px]">
                                  Dieksekusi
                                </Badge>
                              )}
                            </div>
                            <span
                              className={cn(
                                'inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold',
                                OUTCOME_BADGE_CLASS[outcome.tone],
                              )}
                            >
                              {outcome.label}
                            </span>
                          </div>

                          {signal.entry_price > 0 && (
                            <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-border pt-2 text-[11.5px]">
                              <div className="min-w-0">
                                <p className="text-[10px] uppercase text-muted-foreground">Entry</p>
                                <p className="truncate font-mono font-semibold tabular-nums">
                                  {formatNumber(signal.entry_price, decimals)}
                                </p>
                              </div>
                              <div className="min-w-0">
                                <p className="text-[10px] uppercase text-muted-foreground">SL / TP</p>
                                <p className="truncate font-mono text-[10.5px] tabular-nums text-muted-foreground">
                                  {formatNumber(signal.stop_loss, decimals)} /{' '}
                                  {formatNumber(signal.take_profit, decimals)}
                                </p>
                              </div>
                              <div className="min-w-0 text-right">
                                <p className="text-[10px] uppercase text-muted-foreground">R:R</p>
                                <p className="truncate font-mono font-semibold tabular-nums text-foreground">
                                  {signal.risk_reward > 0
                                    ? `1:${formatNumber(signal.risk_reward, 2)}`
                                    : '—'}
                                </p>
                              </div>
                            </div>
                          )}

                          {outcome.executedBadge && outcome.subtext && (
                            <div className="mt-2 flex items-center justify-between rounded-lg bg-secondary/50 px-2.5 py-1 text-[11px]">
                              <span className="text-muted-foreground">PnL Eksekusi</span>
                              <span
                                className={cn(
                                  'font-mono font-semibold tabular-nums',
                                  outcome.tone === 'tp'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : outcome.tone === 'sl'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-foreground',
                                )}
                              >
                                {outcome.subtext}
                              </span>
                            </div>
                          )}

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-muted-foreground">
                            <span>Terbit: {formatDateTime(signal.published_at)}</span>
                            {outcome.resolvedAt ? (
                              <span>Selesai: {formatDateTime(outcome.resolvedAt)}</span>
                            ) : signal.delayed ? (
                              <span className="font-semibold uppercase text-amber-600 dark:text-amber-400">Delayed 15m</span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-foreground/70">
                                <span>Lihat detail</span>
                                <ArrowRight className="h-2.5 w-2.5" aria-hidden="true" />
                              </span>
                            )}
                          </div>
                        </Link>
                      )
                    })}

                    {/* Pagination Controls */}
                    {totalHistoryPages > 1 && (
                      <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5 text-xs">
                        <span className="text-[11px] text-muted-foreground">
                          Halaman {safeHistoryPage} dari {totalHistoryPages}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            disabled={safeHistoryPage <= 1}
                            onClick={() => setHistoryPage((p) => Math.max(1, Math.min(p, totalHistoryPages) - 1))}
                          >
                            Sebelumnya
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            disabled={safeHistoryPage >= totalHistoryPages}
                            onClick={() => setHistoryPage((p) => Math.min(totalHistoryPages, p + 1))}
                          >
                            Selanjutnya
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                  </Section>
                </div>
              </div>
            </div>
          </div>

          {/* Chart Setup Full-Width (sejajar penuh seperti tabel Riwayat Eksekusi Order) */}
          {isDesktop && (
            <div className="scroll-mt-20 rounded-2xl">
            <Section
              title="Chart Setup"
              description={`Lilin ${activePair}${activeFeed ? ` (${formatFeedLabel(activeFeed)})` : ''} dari feed yang sama dengan evaluasi engine.`}
              actions={
                activePairFeeds.length > 1 ? (
                  <div className="flex items-center gap-1 rounded-lg bg-secondary/60 p-1">
                    {activePairFeeds.map((feed) => (
                      <button
                        key={feed}
                        type="button"
                        onClick={() => handleSelectFeed(feed)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[10.5px] font-semibold uppercase transition-colors',
                          activeFeed === feed
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {getFeedLogo(feed) && (
                          <img
                            src={getFeedLogo(feed) ?? undefined}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                            className="h-3 w-3 shrink-0 rounded-full object-contain"
                          />
                        )}
                        <span>{formatFeedLabel(feed)}</span>
                      </button>
                    ))}
                  </div>
                ) : activeFeed ? (
                  <Badge variant="outline" className="gap-1 font-mono text-[10px] uppercase">
                    {getFeedLogo(activeFeed) && (
                      <img
                        src={getFeedLogo(activeFeed) ?? undefined}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        className="h-3 w-3 shrink-0 rounded-full object-contain"
                      />
                    )}
                    <span>{formatFeedLabel(activeFeed)}</span>
                  </Badge>
                ) : undefined
              }
            >
              <TradingRadarChart
                symbol={activePair}
                feedSource={activeFeed ?? undefined}
                signals={filteredSignals}
                strategy={activeStrategyFilter}
                selectedSlotKey={effectiveSlotKey}
              />
            </Section>
            </div>
          )}

          {/* Riwayat Posisi / Eksekusi Order */}
          <Section
            title="Riwayat Eksekusi Order"
            description={`Eksekusi broker untuk ${activePair}`}
          >
            {loadingPositions ? (
              <Skeleton className="h-32 w-full" />
            ) : filteredPositions.length === 0 ? (
              <EmptyState
                title="Belum ada riwayat posisi"
                description={`Belum ada eksekusi transaksi yang tercatat pada instrumen ${activePair}.`}
              />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border bg-card">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-secondary/50 text-muted-foreground">
                    <tr>
                      <th className="px-3.5 py-2.5 font-medium">Akun / Waktu</th>
                      <th className="px-3.5 py-2.5 font-medium">Arah</th>
                      <th className="px-3.5 py-2.5 font-medium">Metode</th>
                      <th className="px-3.5 py-2.5 font-medium">Lot</th>
                      <th className="px-3.5 py-2.5 font-medium">Open Price</th>
                      <th className="px-3.5 py-2.5 font-medium">Status / PnL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredPositions.map((pos) => {
                      const accountName =
                        (pos.broker_account_id
                          ? accountLabelById.get(pos.broker_account_id)
                          : undefined) || `#${pos.ticket_number || pos.id.slice(0, 8)}`
                      return (
                        <tr
                          key={pos.id}
                          onClick={() =>
                            navigate(`/posisi/order/${encodeURIComponent(pos.id)}`, {
                              state: { from: signalBackUrl },
                            })
                          }
                          className="cursor-pointer transition-colors hover:bg-secondary/30"
                        >
                          <td className="px-3.5 py-2.5">
                            <Link
                              to={`/posisi/order/${encodeURIComponent(pos.id)}`}
                              state={{ from: signalBackUrl }}
                              onClick={(e) => e.stopPropagation()}
                              className="block font-semibold text-foreground hover:underline"
                            >
                              {accountName}
                            </Link>
                            <p className="text-[10.5px] text-muted-foreground">
                              {formatDateTime(pos.opened_at)}
                            </p>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 font-semibold',
                                pos.direction === 'BUY'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400',
                              )}
                            >
                              {pos.direction === 'BUY' ? (
                                <TrendingUp className="h-3 w-3" />
                              ) : (
                                <TrendingDown className="h-3 w-3" />
                              )}
                              {pos.direction}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <Badge variant="outline" className="text-[10px]">
                              {pos.strategy_version === 'ila-2.0' ? 'ILA 2.0' : 'ILA 3.0'}
                            </Badge>
                          </td>
                          <td className="px-3.5 py-2.5 tabular-nums font-medium">{pos.lot_size}</td>
                          <td className="px-3.5 py-2.5 tabular-nums">
                            {formatNumber(pos.open_price, 5)}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="space-y-1">
                              <TradeStatusGroup
                                status={pos.status}
                                breakeven={Boolean(pos.breakeven_moved_at)}
                                partial={Boolean(pos.partial_closed_at)}
                              />
                              {pos.pnl_known && (
                                <p
                                  className={cn(
                                    'text-[11px] font-semibold tabular-nums',
                                    pos.profit_loss >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400',
                                  )}
                                >
                                  {formatMoney(pos.profit_loss, pos.currency)} (
                                  {formatR(pos.outcome_r)})
                                </p>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          </div>
          )}
        </div>
      ) : (
        /* OVERVIEW GRID VIEW PER PAIR */
        <div data-tour="signals-grid" className="space-y-6">
          {allPairs.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center">
                <Bot className="mx-auto h-10 w-10 text-muted-foreground/60" />
                <h3 className="mt-3 text-base font-semibold">Watchlist Pair Kosong</h3>
                <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
                  Tambahkan simbol instrumen (misal XAUUSD, EURUSD) ke Watchlist agar radar dan
                  sinyal trading otomatis muncul di sini.
                </p>
                <div className="mt-5">
                  <Button
                    size="sm"
                    disabled={watchlistLocked}
                    title={watchlistLockedTooltip}
                    onClick={() => setWatchlistOpenState(true)}
                  >
                    {watchlistLocked ? (
                      <Lock className="mr-1.5 h-3.5 w-3.5" />
                    ) : (
                      <Plus className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Kelola Watchlist Pair
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div
              className={cn(
                'grid items-stretch gap-4',
                allPairs.length === 2 || allPairs.length === 4
                  ? 'sm:grid-cols-2'
                  : 'sm:grid-cols-2 lg:grid-cols-3',
              )}
            >
              {allPairs.map((symbol) => {
                const pairSigs = cleanSignals.filter((s) => s.symbol.toUpperCase() === symbol)
                const pairSetupCount = pairSigs.filter((s) => !isRadarProgressSignal(s)).length
                const pairPos = (positions ?? []).filter((p) => p.symbol.toUpperCase() === symbol)
                const hasActiveSub = (subscriptions ?? []).some(
                  (sub) => sub.symbol.toUpperCase() === symbol && sub.is_active,
                )
                const pairFeeds = feedsByPair.get(symbol) ?? []

                return (
                  <PairOverviewCard
                    key={symbol}
                    symbol={symbol}
                    feeds={pairFeeds}
                    pairSignals={pairSigs}
                    setupCount={pairSetupCount}
                    orderCount={pairPos.length}
                    hasActiveSub={hasActiveSub}
                    adaIla3={adaIla3}
                    onOpenDetail={(strat) => handleSelectPair(symbol, strat, pairFeeds[0])}
                  />
                )
              })}
            </div>
          )}
        </div>
      )}
      {sharedModals}
    </div>
  )
}

type OverviewMethodTab = {
  strategy: 'ila-2.0' | 'ila-3.0'
  slots: TimeframeSlot[]
  ringkas: ReturnType<typeof ringkasanSlot>
}

function PairOverviewCard({
  symbol,
  feeds,
  pairSignals,
  setupCount,
  orderCount,
  hasActiveSub,
  adaIla3,
  onOpenDetail,
}: {
  symbol: string
  feeds: string[]
  pairSignals: Signal[]
  setupCount: number
  orderCount: number
  hasActiveSub: boolean
  adaIla3: boolean
  onOpenDetail: (strategy?: 'ila-2.0' | 'ila-3.0') => void
}) {
  const { data: stratMatrix, isLoading: loadingStrat } = useStrategySwitchMatrix(symbol)
  const { data: tfMatrix, isLoading: loadingTf } = useTimeframeSwitchMatrix(symbol)

  const metodeTampil = useMemo<OverviewMethodTab[]>(() => {
    const kandidat: Array<'ila-2.0' | 'ila-3.0'> = adaIla3 ? ['ila-2.0', 'ila-3.0'] : ['ila-2.0']
    const hasAccountConfig = Boolean(stratMatrix && stratMatrix.accounts.length > 0)
    const hasil: OverviewMethodTab[] = []

    for (const strategy of kandidat) {
      // Bila akun sudah terkonfigurasi, metode hanya tampil jika aktif di minimal 1 akun.
      if (hasAccountConfig) {
        const nyala = stratMatrix!.accounts.some((a) => Boolean(a.strategies[strategy]))
        if (!nyala) continue
      }

      const semuaSlot = mapSignalsToSlots(
        pairSignals.filter((s) => s.strategy_version === strategy),
        strategy,
      )
      const aktifSet = setTimeframeDipantau(tfMatrix, strategy)
      const slotDipantau =
        aktifSet !== null
          ? semuaSlot.filter((slot) => timeframeSlotDipantau(aktifSet, slot))
          : semuaSlot

      // Jika semua cycle metode ini dimatikan, sembunyikan metode dari kartu.
      if (slotDipantau.length === 0) continue

      hasil.push({
        strategy,
        slots: slotDipantau,
        ringkas: ringkasanSlot(slotDipantau),
      })
    }

    return hasil
  }, [adaIla3, pairSignals, stratMatrix, tfMatrix])

  const [tabPilihan, setTabPilihan] = useState<'ila-2.0' | 'ila-3.0'>('ila-2.0')
  const tabAktif =
    metodeTampil.find((m) => m.strategy === tabPilihan) ?? metodeTampil[0] ?? null
  const terdekat = tabAktif ? slotPalingDekat(tabAktif.slots, tabAktif.strategy) : null
  const pantauBelumAktif = hasActiveSub && !loadingStrat && !loadingTf && !tabAktif

  return (
    <Card className="flex h-full flex-col overflow-hidden border-border bg-card transition-colors duration-150 hover:border-foreground/30">
      <CardHeader className="border-b border-border/80 pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-background font-bold text-xs">
              {symbol.slice(0, 3)}
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <CardTitle className="text-base font-bold tracking-tight">{symbol}</CardTitle>
                {feeds.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded border border-border/80 bg-secondary/40 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase text-muted-foreground">
                    {getFeedLogo(feeds[0]) && (
                      <img
                        src={getFeedLogo(feeds[0]) ?? undefined}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        className="h-3 w-3 shrink-0 rounded-full object-contain"
                      />
                    )}
                    <span>
                      {feeds.length === 1
                        ? formatFeedLabel(feeds[0])
                        : `${formatFeedLabel(feeds[0])} +${feeds.length - 1}`}
                    </span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {!hasActiveSub
                  ? 'Riwayat arsip'
                  : pantauBelumAktif
                    ? 'Pantau belum aktif'
                    : 'Dipantau aktif'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {hasActiveSub && (
              <span
                className={cn(
                  'flex h-2 w-2 rounded-full',
                  pantauBelumAktif ? 'bg-amber-500/80' : 'bg-emerald-500',
                )}
                title={pantauBelumAktif ? 'Pantau belum aktif' : 'Aktif dipantau'}
              />
            )}
            <Badge variant="outline" className="text-[10px]">
              {setupCount} Setup
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3 pt-3.5">
        {loadingStrat || loadingTf ? (
          <Skeleton className="h-24 w-full rounded-lg" />
        ) : !tabAktif ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-secondary/20 px-4 py-6 text-center">
            <p className="text-xs font-semibold text-foreground">Pantau belum aktif</p>
            <p className="mt-1 max-w-[240px] text-[11px] leading-relaxed text-muted-foreground">
              Buka detail pair lalu aktifkan time cycle di Pengaturan.
            </p>
          </div>
        ) : (
          <div className="flex-1 space-y-2.5">
            {/* Mini-tab di dalam kartu (hanya muncul bila kedua metode aktif & punya cycle dipantau) */}
            {metodeTampil.length > 1 ? (
              <div
                role="tablist"
                aria-label={`Metode aktif ${symbol}`}
                className="grid grid-cols-2 gap-1 rounded-lg bg-secondary/60 p-1"
              >
                {metodeTampil.map((m) => {
                  const selected = m.strategy === tabAktif.strategy
                  return (
                    <button
                      key={m.strategy}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setTabPilihan(m.strategy)}
                      className={cn(
                        'flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold transition-all',
                        selected
                          ? 'bg-card text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span>{m.strategy === 'ila-2.0' ? 'ILA 2.0' : 'ILA 3.0'}</span>
                      {m.ringkas.siap > 0 ? (
                        <span className="rounded bg-emerald-600 px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-white">
                          {m.ringkas.siap}
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {m.slots.length}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  {tabAktif.strategy === 'ila-2.0' ? 'ILA 2.0' : 'ILA 3.0'}
                </span>
                <span className="text-[10.5px] tabular-nums text-muted-foreground">
                  {tabAktif.ringkas.siap > 0
                    ? `${tabAktif.ringkas.siap} ready`
                    : `${tabAktif.slots.length} cycle dipantau`}
                </span>
              </div>
            )}

            {/* Daftar baris khusus cycle yang diaktifkan pantauannya */}
            <div className="space-y-1.5">
              {tabAktif.slots.map((slot) => (
                <CycleOverviewRow
                  key={slot.key}
                  slot={slot}
                  stage={stageOf(tabAktif.strategy, slot.latestSignal?.status ?? '')}
                  tersorot={slot.key === terdekat}
                />
              ))}
            </div>
          </div>
        )}

        <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2.5 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <BarChart3 className="h-3.5 w-3.5" />
            {orderCount} Eksekusi Order
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs font-semibold hover:text-foreground"
            onClick={() => onOpenDetail(tabAktif?.strategy)}
          >
            Rincian
            <ArrowUpRight className="h-3 w-3" />
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function CycleOverviewRow({
  slot,
  stage,
  tersorot,
}: {
  slot: TimeframeSlot
  stage: SlotStage
  tersorot: boolean
}) {
  const signal = slot.latestSignal
  const arah = signal?.direction
  const punyaArah = arah === 'BUY' || arah === 'SELL'

  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs',
        stage.ready
          ? 'border-emerald-500/60 bg-emerald-500/[0.04]'
          : tersorot
            ? 'border-foreground/40 bg-secondary/60'
            : 'border-border/60 bg-secondary/25',
      )}
    >
      <div className="min-w-0">
        <p className="truncate text-[11.5px] font-semibold text-foreground leading-tight">
          {slot.cycle ?? slot.label}
        </p>
        <p className="font-mono text-[10px] text-muted-foreground leading-tight mt-0.5">
          {slot.label}
        </p>
      </div>

      <div className="shrink-0 text-right">
        <div className="flex items-center justify-end gap-1.5">
          {punyaArah && (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 font-mono text-[10.5px] font-bold',
                arah === 'BUY'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400',
              )}
            >
              {arah === 'BUY' ? (
                <TrendingUp className="h-3 w-3" />
              ) : (
                <TrendingDown className="h-3 w-3" />
              )}
              {arah}
            </span>
          )}
          <span
            className={cn(
              'text-[10.5px]',
              stage.ready ? 'font-bold text-foreground' : 'text-muted-foreground',
            )}
          >
            {stage.label}
          </span>
        </div>
        {stage.ready && signal && signal.entry_price > 0 && (
          <p className="font-mono text-[10px] tabular-nums text-muted-foreground mt-0.5">
            @ {formatPrice(signal.entry_price, priceDigits(signal.symbol, signal.entry_price))}
          </p>
        )}
      </div>
    </div>
  )
}
