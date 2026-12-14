import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Alert,
  Button,
  Drawer,
  EmptyState,
  PageHeader,
  Section,
  Skeleton,
  StatusDot,
} from '@/components/ui'
import { AccountCard } from '@/features/accounts/components/AccountCard'
import { AccountForm } from '@/features/accounts/components/AccountForm'
import { AndroidConnectorBanner } from '@/features/accounts/components/AndroidConnectorBanner'
import { ConnectorDownloadsCard } from '@/features/accounts/components/ConnectorDownloadsCard'
import { DesktopConnectorBanner } from '@/features/accounts/components/DesktopConnectorBanner'
import { isNativeConnectorApp } from '@/lib/platform'
import { useAccounts, useCTraderCallback } from '@/lib/queries'
import { tierLabel, tierMaxAccounts } from '@/lib/tier'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { ApiError } from '@/lib/api-error'

export default function AccountsPage() {
  const { user } = useAuthContext()
  const { data, isLoading, isError, error } = useAccounts()
  const [menambah, setMenambah] = useState(false)
  const [selectedPlatformTitle, setSelectedPlatformTitle] = useState<string | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const [callbackNotice, setCallbackNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const ctraderCallback = useCTraderCallback()

  // Tangkap query param '?code=...' bila baru dialihkan dari Spotware cTrader OAuth
  useEffect(() => {
    const code = searchParams.get('code')
    if (!code) return

    // Bersihkan parameter URL agar tidak diproses berulang kali
    searchParams.delete('code')
    setSearchParams(searchParams, { replace: true })

    // Ambil preferensi mode/risk yang disimpan sebelum diarahkan ke cTrader
    let settings = { mode: 'manual', risk_percent: 0.5 }
    try {
      const stored = sessionStorage.getItem('ctrader_pending_settings')
      if (stored) {
        settings = JSON.parse(stored)
        sessionStorage.removeItem('ctrader_pending_settings')
      }
    } catch {
      // gunakan default
    }

    ctraderCallback
      .mutateAsync({
        code,
        mode: settings.mode,
        risk_percent: settings.risk_percent,
      })
      .then((res) => {
        setCallbackNotice({
          type: 'success',
          message: `Berhasil menghubungkan ${res.total_connected || 'semua'} akun dari cTrader ID Anda.`,
        })
      })
      .catch((err) => {
        setCallbackNotice({
          type: 'error',
          message: err instanceof ApiError ? err.message : 'Gagal menghubungkan akun cTrader.',
        })
      })
  }, [searchParams, setSearchParams, ctraderCallback])

  const tier = user?.tier ?? 'free'
  const limit = tierMaxAccounts(tier)
  const jumlah = data?.length ?? 0
  const activeCount = (data ?? []).filter((a) => a.is_active).length
  const isOverLimit = activeCount > limit
  const bisaTambah = jumlah < limit

  return (
    <>
      <div data-tour="accounts-hub">
        <PageHeader
          title="Akun Broker"
          description={
            limit === 0
              ? 'Upgrade ke paket Basic atau lebih tinggi untuk mulai menghubungkan akun broker.'
              : `Terhubung ${jumlah} dari ${limit} akun pada paket ${tierLabel(tier)}.`
          }
          actions={
            bisaTambah && !menambah ? (
              <Button size="sm" onClick={() => setMenambah(true)}>
                + Hubungkan Akun
              </Button>
            ) : null
          }
        />
      </div>

      <DesktopConnectorBanner />
      <AndroidConnectorBanner />
      {limit > 0 && !isNativeConnectorApp() && <ConnectorDownloadsCard tier={tier} />}

      {isOverLimit && (
        <Alert variant="warning" className="text-xs">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="leading-relaxed">
              {limit === 0
                ? `Anda memiliki ${activeCount} akun broker aktif, sedangkan paket ${tierLabel(tier)} hanya mendukung mode pantau sinyal. Perpanjang paket berbayar atau nonaktifkan akun broker Anda.`
                : `Anda memiliki ${activeCount} akun broker aktif, melebihi batas paket ${tierLabel(tier)} (${limit} akun). Nonaktifkan ${activeCount - limit} akun agar hanya akun pilihan Anda yang menerima eksekusi, atau tingkatkan paket.`}
            </p>
            {!isNativeConnectorApp() && (
              <Button size="sm" variant="outline" asChild className="shrink-0 text-xs">
                <Link to="/langganan">Kelola Paket</Link>
              </Button>
            )}
          </div>
        </Alert>
      )}

      {isLoading && <Skeleton className="h-40 w-full" />}
      {isError && <Alert variant="destructive">{(error as Error).message}</Alert>}

      {ctraderCallback.isPending && (
        <Alert variant="default" className="border-border bg-secondary/50">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 animate-ping rounded-full bg-emerald-500" />
            <span className="text-xs font-semibold">Menghubungkan akun cTrader Anda...</span>
          </div>
        </Alert>
      )}

      {callbackNotice && (
        <Alert
          variant={callbackNotice.type === 'success' ? 'success' : 'destructive'}
          className="text-xs"
        >
          {callbackNotice.message}
        </Alert>
      )}

      {data?.length === 0 && !isLoading && (
        <div data-tour="accounts-list">
          <EmptyState
            title="Belum ada akun terhubung"
            description={
              limit === 0
                ? 'Upgrade paket terlebih dahulu untuk menghubungkan akun broker.'
                : 'Hubungkan akun cTrader, Match-Trader, MetaTrader 5, Binance, Bybit, atau OKX untuk mulai menerima eksekusi sinyal.'
            }
          />
        </div>
      )}

      {data && data.length > 0 && (
        <div data-tour="accounts-list">
          <Section title="Akun Terhubung" description="Kredensial broker disimpan terenkripsi.">
            <div className="flex flex-col gap-3">
              {data.map((account) => (
                <AccountCard key={account.id} account={account} />
              ))}
            </div>
          </Section>
        </div>
      )}

      {/* Drawer Tambah Akun Broker */}
      <Drawer
        open={menambah}
        onClose={() => {
          setMenambah(false)
          setSelectedPlatformTitle(null)
        }}
        size="lg"
        title={selectedPlatformTitle ?? 'Hubungkan Akun Broker'}
        description={
          selectedPlatformTitle ? undefined : 'Pilih platform broker yang ingin Anda hubungkan.'
        }
      >
        <div className="py-1">
          <AccountForm
            tier={tier}
            onPlatformChange={setSelectedPlatformTitle}
            onDone={() => {
              setMenambah(false)
              setSelectedPlatformTitle(null)
            }}
          />
        </div>
      </Drawer>

      {!bisaTambah && limit > 0 && (
        <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
          <StatusDot state="idle" label="batas tercapai" />
          Batas akun untuk paket {tierLabel(tier)} sudah tercapai.
        </p>
      )}
    </>
  )
}
