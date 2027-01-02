import { useEffect, useRef, useState } from 'react'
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
import { TierLockPanel, TierLockSlotCard } from '@/components/ui/tier-lock'
import { useIsBillingHidden } from '@/lib/billing-visibility'
import { isNativeConnectorApp } from '@/lib/platform'
import { useAccounts, useCTraderCallback } from '@/lib/queries'
import { isPlusTier, tierLabel, tierMaxAccounts } from '@/lib/tier'
import { useAuthContext } from '@/features/auth/hooks/use-auth'
import { ApiError } from '@/lib/api-error'

export default function AccountsPage() {
  const { user } = useAuthContext()
  const { data, isLoading, isError, error } = useAccounts()
  const [menambah, setMenambah] = useState(false)
  const [selectedPlatformTitle, setSelectedPlatformTitle] = useState<string | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const [callbackNotice, setCallbackNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const processedCodeRef = useRef<string | null>(null)

  const ctraderCallback = useCTraderCallback()

  // Tangkap query param '?code=...' bila baru dialihkan dari Spotware cTrader OAuth
  useEffect(() => {
    const code = searchParams.get('code')
    if (!code || processedCodeRef.current === code) return
    processedCodeRef.current = code

    // Bersihkan parameter URL agar tidak diproses berulang kali
    searchParams.delete('code')
    setSearchParams(searchParams, { replace: true })

    // Ambil preferensi mode/risk (dan kredensial BYO opsional) yang disimpan sebelum diarahkan ke cTrader
    let settings: {
      mode?: string
      risk_percent?: number
      client_id?: string
      client_secret?: string
    } = { mode: 'manual', risk_percent: 0.5 }
    try {
      const stored = sessionStorage.getItem('ctrader_pending_settings')
      if (stored) {
        settings = JSON.parse(stored)
      }
    } catch {
      // gunakan default
    } finally {
      sessionStorage.removeItem('ctrader_pending_settings')
    }

    ctraderCallback
      .mutateAsync({
        code,
        mode: settings.mode,
        risk_percent: settings.risk_percent,
        ...(settings.client_id && settings.client_secret
          ? { client_id: settings.client_id, client_secret: settings.client_secret }
          : {}),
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
  const hideBilling = useIsBillingHidden(user)
  const limit = tierMaxAccounts(tier)
  const jumlah = data?.length ?? 0
  const activeCount = (data ?? []).filter((a) => a.is_active).length
  const isOverLimit = activeCount > limit
  const bisaTambah = jumlah < limit

  return (
    <>
      <div data-tour="accounts-hub">
        <PageHeader
          title="Akun Trading"
          description={
            limit === 0
              ? 'Aktifkan paket Plus atau lebih tinggi untuk mulai menghubungkan Akun Trading.'
              : `Terhubung ${jumlah} dari ${limit} Akun Trading pada paket ${tierLabel(tier)}.`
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
                ? `Anda memiliki ${activeCount} Akun Trading aktif, sedangkan paket ${tierLabel(tier)} hanya mendukung mode pantau sinyal. Perpanjang paket berbayar atau nonaktifkan Akun Trading Anda.`
                : `Anda memiliki ${activeCount} Akun Trading aktif, melebihi batas paket ${tierLabel(tier)} (${limit} akun). Nonaktifkan ${activeCount - limit} akun agar hanya akun pilihan Anda yang menerima eksekusi, atau tingkatkan paket.`}
            </p>
            {!hideBilling && (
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
          {limit === 0 ? (
            <TierLockPanel
              title="Hubungkan Akun Trading mulai paket Plus"
              description="Jalankan eksekusi 1-tap lewat Telegram atau otomatis penuh lewat MT5 EA, Windows Desktop, dan Android dengan aturan risiko per akun."
              ctaLabel="Upgrade ke Plus"
              targetPlan="basic"
              from="akun"
            />
          ) : (
            <EmptyState
              title="Belum ada akun terhubung"
              description="Hubungkan akun cTrader, Match-Trader, MetaTrader 5, Binance, Bybit, atau OKX untuk mulai menerima eksekusi sinyal."
            />
          )}
        </div>
      )}

      {data && data.length > 0 && (
        <div data-tour="accounts-list">
          <Section title="Akun Terhubung" description="Kredensial broker disimpan terenkripsi.">
            <div className="flex flex-col gap-3">
              {data.map((account) => (
                <AccountCard key={account.id} account={account} />
              ))}
              {!bisaTambah && limit < 10 && (
                <TierLockSlotCard
                  title={
                    limit === 0
                      ? 'Akun Trading terkunci di paket Free'
                      : `Slot Akun Trading penuh (${jumlah}/${limit} pada paket ${tierLabel(tier)})`
                  }
                  description={
                    limit === 0
                      ? 'Aktifkan paket Plus atau Pro untuk menjalankan eksekusi sinyal di Akun Trading Anda.'
                      : isPlusTier(tier)
                        ? 'Tingkatkan kapasitas paket Pro Anda hingga 10 Akun Trading aktif sekaligus.'
                        : 'Upgrade ke paket Pro untuk menghubungkan 2 hingga 10 Akun Trading sekaligus.'
                  }
                  ctaLabel={limit === 0 ? 'Upgrade ke Plus' : isPlusTier(tier) ? 'Tambah Slot Akun' : 'Upgrade ke Pro'}
                  targetPlan={limit === 0 ? 'basic' : isPlusTier(tier) ? 'plus_3' : 'plus'}
                  from="akun"
                />
              )}
            </div>
          </Section>
        </div>
      )}

      {/* Drawer Tambah Akun Trading */}
      <Drawer
        open={menambah}
        onClose={() => {
          setMenambah(false)
          setSelectedPlatformTitle(null)
        }}
        size="lg"
        title={selectedPlatformTitle ?? 'Hubungkan Akun Trading'}
        description={
          selectedPlatformTitle ? undefined : 'Pilih platform trading yang ingin Anda hubungkan.'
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
