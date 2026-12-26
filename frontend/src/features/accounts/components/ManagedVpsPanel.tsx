import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Cloud, Loader2, RefreshCw, Server, Trash2 } from 'lucide-react'
import { Alert, Badge, Button, Input, Label } from '@/components/ui'
import { accountApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import type { BrokerAccount, VPSSlotStatus } from '@/types/api'

function slotBadgeMeta(status: VPSSlotStatus): {
  label: string
  className: string
} {
  switch (status) {
    case 'RUNNING':
      return {
        label: 'Aktif di VPS ILA',
        className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      }
    case 'PROVISIONING':
    case 'QUEUED':
      return {
        label: 'Menyiapkan Container...',
        className: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
      }
    case 'AUTH_FAILED':
      return {
        label: 'Login / Password Salah',
        className: 'border-destructive/40 bg-destructive/10 text-destructive',
      }
    case 'INVALID_SERVER':
      return {
        label: 'Server Tidak Ditemukan',
        className: 'border-destructive/40 bg-destructive/10 text-destructive',
      }
    case 'DESTROYING':
      return {
        label: 'Menghentikan...',
        className: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      }
    default:
      return {
        label: status,
        className: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      }
  }
}

type ManagedVpsAccountRef = Pick<BrokerAccount, 'id' | 'is_prop_firm' | 'connector_health'>

export function ManagedVpsPanel({
  account,
  defaultOpenForm = false,
}: {
  account: ManagedVpsAccountRef
  defaultOpenForm?: boolean
}) {
  const qc = useQueryClient()
  const [formOpen, setFormOpen] = useState(defaultOpenForm)
  const [confirmStop, setConfirmStop] = useState(false)
  const [server, setServer] = useState('')
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [consentCustody, setConsentCustody] = useState(false)
  const [confirmPropRisk, setConfirmPropRisk] = useState(false)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const healthQuery = useQuery({
    queryKey: ['account-connector-health', account.id],
    queryFn: () => accountApi.connectorHealth(account.id),
    refetchInterval: (q) => {
      const st = q.state.data?.managed_vps?.status
      return st === 'PROVISIONING' || st === 'QUEUED' || st === 'DESTROYING' ? 4000 : 30_000
    },
  })

  const quotaQuery = useQuery({
    queryKey: ['user-vps-quota'],
    queryFn: accountApi.vpsQuota,
    staleTime: 60_000,
  })

  const serversQuery = useQuery({
    queryKey: ['vps-broker-servers'],
    queryFn: () => accountApi.vpsServers(),
    enabled: formOpen,
    staleTime: 300_000,
  })

  const slot = healthQuery.data?.managed_vps ?? account.connector_health?.managed_vps ?? null
  const quota = quotaQuery.data
  const isUpdatingCreds = Boolean(slot)

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['account-connector-health', account.id] })
    void qc.invalidateQueries({ queryKey: ['connector-health', account.id] })
    void qc.invalidateQueries({ queryKey: ['accounts'] })
    void qc.invalidateQueries({ queryKey: ['user-vps-quota'] })
  }

  const provisionMut = useMutation({
    mutationFn: () =>
      isUpdatingCreds
        ? accountApi.updateVPSCredentials(account.id, {
            broker_server: server.trim(),
            broker_login: login.trim(),
            broker_password: password,
          })
        : accountApi.provisionVPS(account.id, {
            broker_server: server.trim(),
            broker_login: login.trim(),
            broker_password: password,
            consent_custody: consentCustody,
            confirm_prop_risk: confirmPropRisk,
          }),
    onSuccess: () => {
      setErrMsg(null)
      setPassword('')
      setFormOpen(false)
      invalidate()
    },
    onError: (e) => {
      setErrMsg(e instanceof ApiError ? e.message : 'Gagal mengirim permintaan Managed VPS.')
    },
  })

  const restartMut = useMutation({
    mutationFn: () => accountApi.restartVPS(account.id),
    onSuccess: () => {
      setErrMsg(null)
      invalidate()
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal me-restart VPS.'),
  })

  const destroyMut = useMutation({
    mutationFn: () => accountApi.destroyVPS(account.id),
    onSuccess: () => {
      setErrMsg(null)
      setConfirmStop(false)
      invalidate()
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal menghentikan VPS.'),
  })

  const openForm = () => {
    setErrMsg(null)
    setServer(slot?.broker_server ?? '')
    setLogin(slot?.broker_login ?? '')
    setPassword('')
    setFormOpen(true)
  }

  // Sembunyikan penuh (tanpa flash) selama belum ada slot aktif dan kuota/whitelist user masih 0.
  if (!slot && (!quota || quota.allowed_slots <= 0)) {
    return null
  }

  const badge = slot ? slotBadgeMeta(slot.status) : null
  const quotaFull = Boolean(!slot && quota && quota.used_slots >= quota.allowed_slots)
  const effectiveFormOpen = formOpen && (!quotaFull || isUpdatingCreds)
  const needsCredFix =
    slot?.status === 'AUTH_FAILED' || slot?.status === 'INVALID_SERVER' || slot?.status === 'ERROR'

  return (
    <div className="space-y-2.5 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cloud className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="font-medium text-foreground">Managed VPS ILA (24 Jam)</span>
          {badge && (
            <Badge variant="outline" className={badge.className}>
              {(slot?.status === 'PROVISIONING' || slot?.status === 'QUEUED') && (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              )}
              {slot?.status === 'RUNNING' && <CheckCircle2 className="mr-1 h-3 w-3" />}
              {badge.label}
            </Badge>
          )}
        </div>

        {!slot && !effectiveFormOpen && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            disabled={quotaFull}
            onClick={openForm}
          >
            <Server className="mr-1.5 h-3.5 w-3.5" />
            Jalankan di VPS ILA
          </Button>
        )}

        {slot && !effectiveFormOpen && (
          <div className="flex flex-wrap items-center gap-1.5">
            {slot.status !== 'DESTROYING' && (
              <Button
                size="sm"
                variant={needsCredFix ? 'default' : 'outline'}
                className="h-8 text-xs"
                onClick={openForm}
              >
                {needsCredFix ? 'Perbaiki Login' : 'Ubah Login'}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              isLoading={restartMut.isPending}
              onClick={() => restartMut.mutate()}
            >
              <RefreshCw className="mr-1 h-3 w-3" />
              Restart
            </Button>
            {!confirmStop ? (
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs text-destructive hover:text-destructive"
                onClick={() => setConfirmStop(true)}
              >
                <Trash2 className="mr-1 h-3 w-3" />
                Hentikan
              </Button>
            ) : (
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8 text-xs"
                  isLoading={destroyMut.isPending}
                  onClick={() => destroyMut.mutate()}
                >
                  Ya, Lepas Slot
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setConfirmStop(false)}>
                  Batal
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {quotaFull && quota && (
        <p className="text-[11px] text-muted-foreground">
          Semua slot VPS ILA Anda sedang terpakai ({quota.used_slots}/{quota.allowed_slots}). Hentikan slot pada akun lain jika ingin memindahkannya ke akun ini.
        </p>
      )}

      {slot && !effectiveFormOpen && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span>
            Server: <strong className="font-medium text-foreground">{slot.broker_server}</strong>
          </span>
          <span>
            Login: <strong className="font-medium text-foreground">{slot.broker_login}</strong>
          </span>
          {slot.node_name && (
            <span>
              Node: <strong className="font-medium text-foreground">{slot.node_name}</strong>
            </span>
          )}
          {slot.ram_mb > 0 && <span>RAM: {slot.ram_mb} MB</span>}
        </div>
      )}

      {slot?.last_error && (
        <Alert variant="destructive" className="py-2 text-[11.5px]">
          <AlertTriangle className="h-3.5 w-3.5" />
          <span>{slot.last_error}</span>
        </Alert>
      )}

      {errMsg && (
        <Alert variant="destructive" className="py-2 text-[11.5px]">
          {errMsg}
        </Alert>
      )}

      {effectiveFormOpen && (
        <form
          className="space-y-2.5 border-t border-border/60 pt-2.5"
          onSubmit={(e) => {
            e.preventDefault()
            provisionMut.mutate()
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`vps-server-${account.id}`} className="text-[11px]">
                Server MT5 Broker
              </Label>
              <Input
                id={`vps-server-${account.id}`}
                list={`vps-servers-list-${account.id}`}
                value={server}
                onChange={(e) => setServer(e.target.value)}
                placeholder="Contoh: Exness-MT5Real12"
                required
                className="h-8 text-xs"
              />
              <datalist id={`vps-servers-list-${account.id}`}>
                {(serversQuery.data ?? []).map((s) => (
                  <option key={s.id} value={s.server_name}>
                    {s.broker_brand}
                    {s.is_prop_firm ? ' (Prop Firm)' : ''}
                  </option>
                ))}
              </datalist>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`vps-login-${account.id}`} className="text-[11px]">
                Nomor Akun (Login MT5)
              </Label>
              <Input
                id={`vps-login-${account.id}`}
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                placeholder="Contoh: 12345678"
                required
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor={`vps-pass-${account.id}`} className="text-[11px]">
              Password Trading MT5
            </Label>
            <Input
              id={`vps-pass-${account.id}`}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password dikirim terenkripsi dan tidak disimpan di disk VPS"
              required
              className="h-8 text-xs"
            />
          </div>

          {!isUpdatingCreds && (
            <label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
              <input
                type="checkbox"
                checked={consentCustody}
                onChange={(e) => setConsentCustody(e.target.checked)}
                required
                className="mt-0.5 rounded border-border"
              />
              <span>
                Saya menyetujui ILA menjalankan sesi MT5 di container terisolasi 24 jam. Password hanya dipakai saat login awal lalu dihapus dari RAM.
              </span>
            </label>
          )}

          {!isUpdatingCreds && account.is_prop_firm && (
            <label className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
              <input
                type="checkbox"
                checked={confirmPropRisk}
                onChange={(e) => setConfirmPropRisk(e.target.checked)}
                required
                className="mt-0.5 rounded border-amber-500"
              />
              <span>
                Akun ini ditandai Prop Firm. Saya memahami penggunaan IP VPS bersama dapat berisiko terkena aturan copy-trading pada prop firm tertentu.
              </span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2">
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => setFormOpen(false)}>
              Batal
            </Button>
            <Button type="submit" size="sm" className="h-8 text-xs" isLoading={provisionMut.isPending}>
              {isUpdatingCreds ? 'Simpan & Sambungkan Ulang' : 'Aktifkan VPS 24 Jam'}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
