import { useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Alert, Badge, Modal, Skeleton, Switch } from '@/components/ui'
import { CycleTradeManagementModal } from '@/features/signals/components/CycleTradeManagementModal'
import { getCycleBadge, getIla3Mtf } from '@/features/signals/lib/status'
import {
  useSetStrategySwitch,
  useSetTimeframeSwitch,
  useStrategySwitchMatrix,
  useTimeframeSwitchMatrix,
} from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { StrategyVersion, TimeframeSwitchItem } from '@/types/api'

type Metode = 'ila-2.0' | 'ila-3.0'

const METODE_LABEL: Record<Metode, string> = {
  'ila-2.0': 'ILA 2.0',
  'ila-3.0': 'ILA 3.0',
}

/**
 * PengaturanPairModal menyatukan saklar aktif/nonaktif metode dan toggle
 * Pantau/Eksekusi tiap Time Cycle dalam satu modal bersih.
 * Jika `accountId` diberikan, modal hanya menampilkan konfigurasi khusus untuk
 * satu akun broker tersebut (dipakai dari Tab Pengaturan Pair di Detail Akun).
 */
export function PengaturanPairModal({
  open,
  onClose,
  symbol,
  initialStrategy,
  adaIla3,
  accountId,
  accountLabel,
}: {
  open: boolean
  onClose: () => void
  symbol: string
  initialStrategy: Metode
  adaIla3: boolean
  accountId?: string
  accountLabel?: string
}) {
  const [selectedTab, setSelectedTab] = useState<Metode | null>(null)
  const [editingCycle, setEditingCycle] = useState<{
    accountId: string
    accountLabel: string
    strategy: Metode
    pair: TimeframeSwitchItem
    cycleLabel: string
  } | null>(null)
  const tab: Metode = !adaIla3 ? 'ila-2.0' : (selectedTab ?? initialStrategy)

  const handleClose = () => {
    setSelectedTab(null)
    setEditingCycle(null)
    onClose()
  }

  const {
    data: stratMatrix,
    isLoading: loadingStrat,
    isError: errorStrat,
  } = useStrategySwitchMatrix(open ? symbol : null)
  const {
    data: tfMatrix,
    isLoading: loadingTf,
    isError: errorTf,
  } = useTimeframeSwitchMatrix(open ? symbol : null)

  const ubahMetode = useSetStrategySwitch(symbol)
  const ubahTf = useSetTimeframeSwitch(symbol)
  const mutasiError = ubahTf.error ?? ubahMetode.error

  const tabs: Metode[] = adaIla3 ? ['ila-2.0', 'ila-3.0'] : ['ila-2.0']
  const allAccounts = stratMatrix?.accounts ?? []
  const accounts = accountId
    ? allAccounts.filter((a) => a.account_id === accountId)
    : allAccounts
  const tfGroup = tfMatrix?.groups?.find((g) => g.strategy === tab)
  const autoAllowed = Boolean(tfMatrix?.auto_allowed)
  const isSingleAccount = Boolean(accountId)
  const isWatchOnlyScope =
    !isSingleAccount && accounts.length === 1 && accounts[0]?.broker_type === 'watch'

  const toggleTf = (
    account: { account_id: string; pairs: TimeframeSwitchItem[] },
    strategy: StrategyVersion,
    target: TimeframeSwitchItem,
    perubahan: { watch: boolean; auto: boolean },
  ) => {
    const pairs = account.pairs.map((pair) =>
      pair.htf === target.htf && pair.ltf === target.ltf
        ? { ...pair, ...perubahan }
        : pair,
    )
    ubahTf.mutate({ accountID: account.account_id, strategy, pairs })
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="xl"
      title={accountLabel ? `Konfigurasi ${symbol} — ${accountLabel}` : `Pengaturan ${symbol}`}
      description={
        isSingleAccount
          ? 'Atur metode analisis serta toggle pantau dan eksekusi otomatis per time cycle khusus akun ini.'
          : isWatchOnlyScope
            ? 'Aktifkan metode analisis dan pilih time cycle yang ingin dipantau. Hubungkan akun broker untuk eksekusi otomatis.'
            : 'Aktifkan metode analisis dan atur toggle pantau serta eksekusi otomatis per time cycle untuk tiap akun.'
      }
    >
      {/* Tab Metode: ILA 2.0 vs ILA 3.0 */}
      <div
        role="tablist"
        aria-label={`Metode pengaturan ${symbol}`}
        className="flex items-center gap-1 border-b border-border"
      >
        {tabs.map((m) => {
          const aktif = tab === m
          return (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={aktif}
              onClick={() => setSelectedTab(m)}
              className={cn(
                '-mb-px border-b-2 px-4 py-2 text-xs font-semibold transition-colors',
                aktif
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {METODE_LABEL[m]}
            </button>
          )
        })}
      </div>

      {mutasiError && (
        <Alert variant="destructive" className="text-xs">
          {mutasiError instanceof Error
            ? mutasiError.message
            : 'Gagal menyimpan pengaturan. Coba lagi sesaat.'}
        </Alert>
      )}

      {/* Konten per Akun */}
      {loadingStrat || loadingTf ? (
        <div className="space-y-3">
          <Skeleton className="h-36 w-full rounded-xl" />
        </div>
      ) : errorStrat || errorTf ? (
        <div className="rounded-xl border border-border bg-secondary/20 px-4 py-6 text-center text-xs text-muted-foreground">
          Gagal memuat pengaturan akun untuk {symbol}. Tutup lalu coba buka kembali.
        </div>
      ) : accounts.length === 0 ? (
        <div className="rounded-xl border border-border bg-secondary/20 px-4 py-6 text-center text-xs text-muted-foreground">
          {isSingleAccount
            ? `Data pengaturan ${symbol} untuk akun ini belum tersedia. Muat ulang halaman atau coba sesaat lagi.`
            : `Belum ada akun broker terhubung. Hubungkan akun terlebih dahulu untuk mengatur ${symbol}.`}
        </div>
      ) : (
        <div className="space-y-3.5">
          {accounts.map((account) => {
            const metodeNyala = Boolean(account.strategies[tab])
            const sibukMetode =
              ubahMetode.isPending && ubahMetode.variables?.accountID === account.account_id
            const tfAccount = tfGroup?.accounts.find((a) => a.account_id === account.account_id)
            const pairDiizinkan = tfAccount?.pair_allowed !== false
            const sibukTf =
              ubahTf.isPending &&
              ubahTf.variables?.accountID === account.account_id &&
              ubahTf.variables?.strategy === tab
            const namaAkun = account.label || accountLabel || 'Akun Broker'
            const isVirtualWatch = account.broker_type === 'watch'

            return (
              <div
                key={account.account_id}
                className="overflow-hidden rounded-xl border border-border bg-card"
              >
                {/* Header Akun + Toggle Aktifkan Metode */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/35 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-bold text-foreground">
                        {namaAkun}
                      </span>
                      {isVirtualWatch ? (
                        <Badge variant="outline" className="text-[9.5px]">
                          Mode Pantau
                        </Badge>
                      ) : (
                        <span className="text-[10px] uppercase text-muted-foreground">
                          {account.broker_type}
                        </span>
                      )}
                      {account.is_dry_run && (
                        <Badge variant="muted" className="text-[9.5px]">
                          Simulasi
                        </Badge>
                      )}
                      {!account.is_active && (
                        <Badge variant="outline" className="text-[9.5px]">
                          Nonaktif
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-2.5">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {metodeNyala ? `${METODE_LABEL[tab]} Aktif` : `${METODE_LABEL[tab]} Nonaktif`}
                    </span>
                    <Switch
                      aria-label={`Aktifkan ${METODE_LABEL[tab]} untuk ${namaAkun}`}
                      checked={metodeNyala}
                      loading={sibukMetode}
                      onCheckedChange={(nilai) =>
                        ubahMetode.mutate({
                          accountID: account.account_id,
                          strategies: { ...account.strategies, [tab]: nilai },
                        })
                      }
                    />
                  </div>
                </div>

                {/* Daftar Time Cycle (Toggle Pantau & Eksekusi) */}
                {!metodeNyala ? (
                  <div className="px-3.5 py-4 text-xs text-muted-foreground">
                    Aktifkan saklar{' '}
                    <span className="font-semibold text-foreground">{METODE_LABEL[tab]}</span> di
                    atas untuk memilih time cycle yang dipantau dan dieksekusi pada akun ini.
                  </div>
                ) : !tfAccount || tfAccount.pairs.length === 0 ? (
                  <div className="px-3.5 py-4 text-xs text-muted-foreground">
                    Daftar time cycle {METODE_LABEL[tab]} sedang diselaraskan dengan engine. Coba
                    muat ulang sesaat lagi.
                  </div>
                ) : (
                  <div className="divide-y divide-border/60">
                    <div className="flex items-center justify-between gap-3 bg-secondary/15 px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <span className="sm:w-[116px] sm:shrink-0">
                        {tab === 'ila-2.0' ? 'Time Cycle' : 'Siklus Timeframe'}
                      </span>
                      {!isVirtualWatch && (
                        <span className="hidden min-w-0 flex-1 sm:block">Manajemen Trade</span>
                      )}
                      <div className="flex shrink-0 items-center gap-3 sm:gap-4">
                        <span className="w-14 text-center">Pantau</span>
                        {autoAllowed && <span className="w-14 text-center">Eksekusi</span>}
                      </div>
                    </div>

                    {tfAccount.pairs.map((pair) => {
                      const cycle = getCycleBadge(tab, pair.htf, pair.ltf)
                      const tfLabel =
                        tab === 'ila-3.0'
                          ? `${pair.htf} · ${getIla3Mtf(pair.htf, pair.ltf)} · ${pair.ltf}`
                          : `${pair.htf} · ${pair.ltf}`
                      const hasOverride = Boolean(pair.has_trade_management_override)
                      return (
                        <div
                          key={`${account.account_id}-${pair.htf}-${pair.ltf}`}
                          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 py-2.5 sm:flex-nowrap"
                        >
                          <div className="order-1 min-w-0 flex-1 sm:w-[116px] sm:flex-none">
                            <p className="truncate text-xs font-semibold text-foreground">
                              {cycle ?? tfLabel}
                            </p>
                            {cycle && (
                              <p className="font-mono text-[10.5px] text-muted-foreground">
                                {tfLabel}
                              </p>
                            )}
                          </div>

                          <div className="order-2 flex shrink-0 items-center gap-3 sm:order-3 sm:gap-4">
                            <div className="flex w-14 justify-center">
                              <Switch
                                aria-label={`Pantau ${cycle ?? tfLabel} untuk ${namaAkun}`}
                                checked={pair.watch}
                                loading={sibukTf}
                                onCheckedChange={(nilai) =>
                                  toggleTf(tfAccount, tab, pair, {
                                    watch: nilai,
                                    auto: nilai ? pair.auto : false,
                                  })
                                }
                              />
                            </div>
                            {autoAllowed && (
                              <div className="flex w-14 justify-center">
                                <Switch
                                  aria-label={`Eksekusi ${cycle ?? tfLabel} untuk ${namaAkun}`}
                                  checked={pairDiizinkan ? pair.auto : false}
                                  loading={sibukTf}
                                  disabled={!pair.watch || !pairDiizinkan}
                                  title={
                                    !pairDiizinkan
                                      ? `${symbol} tidak dicentang di Pengaturan Pair akun ini`
                                      : !pair.watch
                                        ? 'Nyalakan Pantau lebih dulu'
                                        : undefined
                                  }
                                  onCheckedChange={(nilai) =>
                                    toggleTf(tfAccount, tab, pair, {
                                      watch: pair.watch,
                                      auto: nilai,
                                    })
                                  }
                                />
                              </div>
                            )}
                          </div>

                          {!isVirtualWatch && (
                            <div className="order-3 w-full sm:order-2 sm:w-auto sm:min-w-0 sm:flex-1 sm:overflow-hidden">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingCycle({
                                    accountId: account.account_id,
                                    accountLabel: namaAkun,
                                    strategy: tab,
                                    pair,
                                    cycleLabel: cycle ? `${cycle} (${tfLabel})` : tfLabel,
                                  })
                                }
                                title={
                                  hasOverride
                                    ? `Setelan khusus: ${pair.trade_management_summary || 'Kustom'}`
                                    : 'Ikuti Default Akun — klik untuk mengatur khusus cycle ini'
                                }
                                className={cn(
                                  'flex min-h-[34px] w-full max-w-full items-center justify-between gap-2 overflow-hidden rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-[transform,border-color,background-color,color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                                  'sm:inline-flex sm:min-h-0 sm:w-auto sm:max-w-full sm:justify-start sm:rounded-md sm:px-2.5 sm:py-1 sm:text-[11px]',
                                  hasOverride
                                    ? 'border-foreground/35 bg-secondary/65 text-foreground hover:border-foreground/60'
                                    : 'border-border/75 bg-secondary/20 text-muted-foreground hover:border-foreground/30 hover:text-foreground sm:bg-background',
                                )}
                              >
                                <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                                  <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span className="truncate">
                                    {hasOverride
                                      ? `Khusus: ${pair.trade_management_summary || 'Kustom'}`
                                      : 'Default Akun'}
                                  </span>
                                </span>
                                <span className="shrink-0 text-[10px] font-semibold text-foreground sm:hidden">
                                  Atur
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}

                    {autoAllowed && !pairDiizinkan && (
                      <div className="bg-secondary/20 px-3.5 py-2 text-[11px] text-muted-foreground">
                        Eksekusi otomatis nonaktif karena {symbol} belum dicentang di Pengaturan Pair
                        akun ini. Setelan pantau tetap mengikuti pilihan Anda.
                      </div>
                    )}

                    {!autoAllowed && (
                      <div className="bg-secondary/10 px-3.5 py-2 text-[11px] text-muted-foreground">
                        {isVirtualWatch
                          ? 'Mode pantau tanpa broker — hubungkan akun broker di menu Akun Broker untuk mengaktifkan eksekusi otomatis.'
                          : 'Eksekusi otomatis tidak tersedia pada paket saat ini.'}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {editingCycle && (
        <CycleTradeManagementModal
          open
          onClose={() => setEditingCycle(null)}
          accountId={editingCycle.accountId}
          accountLabel={editingCycle.accountLabel}
          symbol={symbol}
          strategy={editingCycle.strategy}
          pair={editingCycle.pair}
          cycleLabel={editingCycle.cycleLabel}
        />
      )}
    </Modal>
  )
}
