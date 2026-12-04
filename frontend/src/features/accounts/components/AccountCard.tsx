import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Check, Copy, Download, PlugZap, Settings } from 'lucide-react'
import { Badge, Button, Input, Label, Modal, StatusDot } from '@/components/ui'
import {
  brokerDisplayName,
  ConnectorHealthBadge,
  effectiveExecutionVia,
  isRunningCloudWithoutConnector,
  PropFirmCloudWarning,
} from '@/features/accounts/components/ConnectorHealthBadge'
import { accountApi } from '@/lib/api'
import { formatDateTime, formatMoney, formatNumber } from '@/lib/format'
import {
  useDeleteAccount,
  useRotateConnectorToken,
  useUpdateAccount,
  useUpdateExecutionMode,
} from '@/lib/queries'
import type { BrokerAccount, ConnectorTokenResult, ExecutionVia } from '@/types/api'

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="truncate text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="truncate tabular text-[13px] font-medium">{value}</dd>
    </div>
  )
}

/** AccountCard menampilkan satu akun broker beserta aksi yang tersedia. */
export function AccountCard({ account }: { account: BrokerAccount }) {
  const update = useUpdateAccount()
  const updateExecMode = useUpdateExecutionMode()
  const rotateConnector = useRotateConnectorToken()
  const remove = useDeleteAccount()
  const [konfirmasiHapus, setKonfirmasiHapus] = useState(false)
  const [gantiToken, setGantiToken] = useState(false)
  const [token, setToken] = useState('')
  const [modalKonektor, setModalKonektor] = useState(false)
  const [connectorTokenRes, setConnectorTokenRes] = useState<ConnectorTokenResult | null>(null)
  const [copiedConnToken, setCopiedConnToken] = useState(false)

  const execVia = effectiveExecutionVia(account)
  const showCloudWarning = account.is_active && isRunningCloudWithoutConnector(account)

  const simpanToken = () => {
    if (!token.trim()) return
    update.mutate(
      { id: account.id, payload: { token: token.trim() } },
      {
        onSuccess: () => {
          // Token hanya dikirim sekali; jangan disimpan di state lebih lama.
          setToken('')
          setGantiToken(false)
        },
      },
    )
  }

  const status = account.connected ? 'online' : account.last_error ? 'offline' : 'idle'
  const statusText = account.connected
    ? 'Sesi aktif'
    : account.last_error
      ? 'Bermasalah'
      : 'Belum tersambung'

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-3.5 py-2.5 sm:px-4 sm:py-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <StatusDot state={status} label={statusText} />
            <h3 className="truncate text-[13.5px] font-semibold sm:text-[14px]">{account.label}</h3>
          </div>
          <p className="text-[11.5px] text-muted-foreground sm:text-[12px]">
            {brokerDisplayName(account.broker_type)} · {account.external_account_id || 'nomor belum terbaca'} ·{' '}
            {statusText}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <ConnectorHealthBadge account={account} />
          <Badge variant="outline">{account.mode === 'auto' ? 'Auto' : 'Manual'}</Badge>
          {account.is_prop_firm && <Badge variant="muted">Prop Firm</Badge>}
          {!account.is_active && <Badge variant="muted">Nonaktif</Badge>}
        </div>
      </header>

      <div className="flex flex-col gap-2.5 px-3.5 py-3 sm:gap-3 sm:px-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:max-w-xl sm:grid-cols-4 sm:gap-x-6 sm:gap-y-3">
          <Field label="Balance" value={formatMoney(account.balance)} />
          <Field label="Equity" value={formatMoney(account.equity)} />
          <Field label="Free Margin" value={formatMoney(account.free_margin)} />
          <Field
            label="Risk / Trade"
            value={
              account.risk_mode === 'lot'
                ? `${formatNumber(account.lot_size ?? 0.01, 2)} lot`
                : `${formatNumber(account.risk_percent, 2)}%`
            }
          />
        </dl>

        {account.last_error && (
          <p className="break-words border-l-2 border-foreground pl-2.5 text-[12px]">
            {account.last_error}
          </p>
        )}

        {showCloudWarning && <PropFirmCloudWarning isPropFirm={Boolean(account.is_prop_firm)} />}

        {account.broker_type !== 'mt5' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-[11.5px]">
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 rounded border-border accent-foreground"
                checked={Boolean(account.is_prop_firm)}
                disabled={updateExecMode.isPending}
                onChange={(e) =>
                  updateExecMode.mutate({
                    id: account.id,
                    payload: { is_prop_firm: e.target.checked },
                  })
                }
              />
              <span>Tandai sebagai akun Prop Firm</span>
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Jalur eksekusi:</span>
              <select
                aria-label="Jalur eksekusi"
                className="h-7 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground"
                value={execVia}
                disabled={updateExecMode.isPending}
                onChange={(e) =>
                  updateExecMode.mutate({
                    id: account.id,
                    payload: { execution_via: e.target.value as ExecutionVia },
                  })
                }
              >
                <option value="cloud">Server Cloud</option>
                <option value="connector_fallback_cloud">Konektor (Fallback Cloud)</option>
                <option value="connector">Wajib Konektor (Tolak jika Offline)</option>
              </select>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 sm:pt-3">
          <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:gap-2">
            <Link
              to={`/akun/${account.id}`}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-foreground px-3 py-1.5 text-xs font-semibold text-background transition-colors duration-150 hover:bg-foreground/90 active:scale-[0.98] sm:w-auto"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>Detail &amp; Pengaturan</span>
              <ArrowRight className="h-3 w-3" />
            </Link>

            {account.broker_type === 'matchtrader' && (
              <Button size="sm" variant="outline" className="h-8 flex-1 text-xs sm:flex-none" onClick={() => setGantiToken(true)}>
                Ganti token
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-8 flex-1 text-xs sm:flex-none"
              onClick={() => {
                setConnectorTokenRes(null)
                setModalKonektor(true)
              }}
            >
              <PlugZap className="mr-1 h-3.5 w-3.5" />
              <span>Konektor</span>
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="h-8 flex-1 text-xs sm:flex-none"
              isLoading={update.isPending}
              onClick={() =>
                update.mutate({ id: account.id, payload: { is_active: !account.is_active } })
              }
            >
              {account.is_active ? 'Nonaktifkan' : 'Aktifkan'}
            </Button>

            <Button
              size="sm"
              variant="ghost"
              className="h-8 px-2.5 text-xs text-destructive hover:bg-destructive/10 sm:hidden"
              onClick={() => setKonfirmasiHapus(true)}
            >
              Hapus
            </Button>
          </div>

          <Button
            size="sm"
            variant="ghost"
            className="hidden text-destructive hover:bg-destructive/10 sm:inline-flex"
            onClick={() => setKonfirmasiHapus(true)}
          >
            Hapus Akun
          </Button>
        </div>

        {/* Modal Token & Pengaturan Konektor Lokal */}
        <Modal
          open={modalKonektor}
          onClose={() => {
            setModalKonektor(false)
            setConnectorTokenRes(null)
          }}
          title={`Konektor Lokal — ${account.label}`}
          description="Terbitkan token baru untuk menyambungkan akun ini ke MT5 EA, Aplikasi Desktop Windows, atau Android APK."
          footer={
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setModalKonektor(false)
                  setConnectorTokenRes(null)
                }}
              >
                Tutup
              </Button>
              <Button
                size="sm"
                isLoading={rotateConnector.isPending}
                onClick={() =>
                  rotateConnector.mutate(account.id, {
                    onSuccess: (res) => setConnectorTokenRes(res),
                  })
                }
              >
                {account.connector_health?.has_token ? 'Buat Ulang Token' : 'Buat Token Konektor'}
              </Button>
            </div>
          }
        >
          <div className="space-y-3 py-2 text-xs">
            {connectorTokenRes ? (
              <div className="space-y-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3">
                <p className="font-semibold text-foreground">
                  Token Konektor Baru (simpan sekarang, tampil sekali):
                </p>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-[11px]">
                  <span className="truncate">{connectorTokenRes.connector_token}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(connectorTokenRes.connector_token)
                      setCopiedConnToken(true)
                      setTimeout(() => setCopiedConnToken(false), 1800)
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-2 py-1 text-[11px] font-medium hover:bg-secondary"
                  >
                    {copiedConnToken ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedConnToken ? 'Tersalin' : 'Salin'}</span>
                  </button>
                </div>
                {account.broker_type === 'mt5' && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <a
                      href="/api/v1/connectors/downloads/mt5-ea"
                      className="inline-flex items-center gap-1 rounded-lg bg-foreground px-2.5 py-1.5 text-[11px] font-semibold text-background"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download EA</span>
                    </a>
                    <a
                      href={accountApi.mt5SetDownloadUrl(account.id, connectorTokenRes.connector_token)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download .set</span>
                    </a>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground leading-relaxed">
                Membuat ulang token akan otomatis memutus perangkat konektor lama agar tidak terjadi
                order ganda. Tempel token yang muncul ke{' '}
                <strong>
                  {account.broker_type === 'mt5'
                    ? 'EA RekaviaConnector di MT5'
                    : 'Aplikasi Desktop Windows / Android APK Rekavia'}
                </strong>
                .
              </p>
            )}
            {account.broker_type !== 'mt5' && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
                <a
                  href="/api/v1/connectors/downloads/desktop-win"
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[11px] font-medium text-foreground hover:bg-secondary"
                >
                  <Download className="h-3 w-3" />
                  <span>Download Desktop Windows (.exe)</span>
                </a>
                <a
                  href="/api/v1/connectors/downloads/android-apk"
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[11px] font-medium text-foreground hover:bg-secondary"
                >
                  <Download className="h-3 w-3" />
                  <span>Download Android (.apk)</span>
                </a>
              </div>
            )}
          </div>
        </Modal>

        {/* Modal Ganti Token */}
        <Modal
          open={gantiToken}
          onClose={() => {
            setToken('')
            setGantiToken(false)
          }}
          title="Ganti Token Akses Match-Trader"
          description={`Perbarui access token untuk akun ${account.label}. Token lama langsung digantikan seketika.`}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setToken('')
                  setGantiToken(false)
                }}
              >
                Batal
              </Button>
              <Button size="sm" isLoading={update.isPending} onClick={simpanToken} disabled={!token.trim()}>
                Simpan Token Baru
              </Button>
            </div>
          }
        >
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label htmlFor={`token-${account.id}`}>Access Token Baru</Label>
              <Input
                id={`token-${account.id}`}
                type="password"
                autoComplete="off"
                placeholder="Tempel token Match-Trader di sini"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <p className="text-[12px] text-muted-foreground leading-relaxed">
              Token ini dienkripsi di server dan hanya digunakan untuk eksekusi sinyal atas nama Anda.
              Jangan bagikan token ini kepada siapa pun.
            </p>
          </div>
        </Modal>

        {/* Modal Konfirmasi Hapus Akun */}
        <Modal
          open={konfirmasiHapus}
          onClose={() => setKonfirmasiHapus(false)}
          title="Hapus Akun Broker?"
          description={`Anda akan menghapus akun ${account.label} (${account.external_account_id || account.broker_type}) secara permanen.`}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setKonfirmasiHapus(false)}>
                Batal
              </Button>
              <Button
                variant="destructive"
                size="sm"
                isLoading={remove.isPending}
                onClick={() => {
                  remove.mutate(account.id, {
                    onSuccess: () => setKonfirmasiHapus(false),
                  })
                }}
              >
                Hapus Permanen
              </Button>
            </div>
          }
        >
          <div className="space-y-2 py-2 text-[13px] text-muted-foreground leading-relaxed">
            <p>
              Seluruh kredensial token broker yang tersimpan di sistem akan langsung dihapus. Sinyal trading
              tidak lagi dapat diteruskan ke akun ini.
            </p>
          </div>
        </Modal>

        <div className="flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted-foreground">
          <span>Sinkron terakhir {formatDateTime(account.last_synced_at)}</span>
        </div>
      </div>
    </article>
  )
}
