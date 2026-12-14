import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Eye, Lock, Pencil, SlidersHorizontal, Trash2, Unlock } from 'lucide-react'
import { adminUserApi } from '@/lib/admin-api'
import { formatInvoice } from '@/features/admin/lib/format'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import { ConfirmReasonModal } from '@/features/admin/components/ConfirmReasonModal'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import type {
  AdminAccountBalanceItem,
  AdminAccountItem,
  AdminUserWatchlist,
} from '@/types/admin'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  Drawer,
  EmptyState,
  Input,
  Label,
  Modal,
  StatusPill,
} from '@/components/ui'
import {
  brokerTypeLabel,
  CONNECTOR_TYPE_LABEL,
  EXECUTION_VIA_LABEL,
  formatDailyLimitSummary,
  formatMoney,
  formatPartialRule,
  formatRiskSummary,
  formatSLRule,
  formatTradeMgmtSummary,
  isCryptoBroker,
} from './formatters'

export function UserBrokersTab({
  userID,
  accounts,
  watchlist,
  selectedAccount,
  onSelectAccount,
  onOpenWatchlist,
  onDone,
}: {
  userID: string
  accounts: AdminAccountItem[]
  watchlist?: AdminUserWatchlist
  selectedAccount: AdminAccountItem | null
  onSelectAccount: (acc: AdminAccountItem | null) => void
  onOpenWatchlist: () => void
  onDone: () => void
}) {
  const { can } = usePermissions()
  const [balancesLoaded, setBalancesLoaded] = useState(false)
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [freezeTarget, setFreezeTarget] = useState<AdminAccountItem | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AdminAccountItem | null>(null)
  const [renameTarget, setRenameTarget] = useState<AdminAccountItem | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [modalError, setModalError] = useState<string | null>(null)

  const balances = useQuery({
    queryKey: ['admin', 'user', userID, 'balances'],
    queryFn: () => adminUserApi.balances(userID),
    enabled: balancesLoaded && can('account.balance'),
  })

  const balanceByAccount = useMemo(() => {
    const map = new Map<string, AdminAccountBalanceItem>()
    for (const item of balances.data ?? []) {
      map.set(item.account_id, item)
    }
    return map
  }, [balances.data])

  const freeze = useMutation({
    mutationFn: ({ id, frozen, reason }: { id: string; frozen: boolean; reason: string }) =>
      frozen ? adminUserApi.freezeAccount(id, reason) : adminUserApi.unfreezeAccount(id),
    onSuccess: (_, vars) => {
      setFreezeTarget(null)
      setModalError(null)
      setNotice({
        kind: 'success',
        text: vars.frozen ? 'Akun dibekukan.' : 'Pembekuan akun dibuka.',
      })
      onDone()
    },
    onError: (err) => {
      setModalError(err instanceof Error ? err.message : 'Gagal memperbarui status pembekuan.')
    },
  })

  const rename = useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) =>
      adminUserApi.updateAccountLabel(id, label),
    onSuccess: () => {
      setRenameTarget(null)
      setModalError(null)
      setNotice({ kind: 'success', text: 'Label akun diperbarui.' })
      onDone()
    },
    onError: (err) => {
      setModalError(err instanceof Error ? err.message : 'Gagal mengubah label akun.')
    },
  })

  const remove = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      adminUserApi.deleteAccount(id, reason),
    onSuccess: () => {
      setDeleteTarget(null)
      setModalError(null)
      if (selectedAccount && deleteTarget && selectedAccount.id === deleteTarget.id) {
        onSelectAccount(null)
      }
      setNotice({ kind: 'success', text: 'Akun broker dihapus.' })
      onDone()
    },
    onError: (err) => {
      setModalError(err instanceof Error ? err.message : 'Gagal menghapus akun broker.')
    },
  })

  const pairsForAccount = (accountID: string) => {
    if (!watchlist) return []
    const set = new Set<string>()
    for (const tf of watchlist.timeframes) {
      if (tf.broker_account_id === accountID && tf.is_watch) {
        set.add(tf.symbol)
      }
    }
    for (const st of watchlist.strategies) {
      if (st.broker_account_id === accountID && st.is_enabled) {
        set.add(st.symbol)
      }
    }
    return Array.from(set).sort()
  }

  if (!can('account.view')) {
    return (
      <EmptyState
        title="Akses terbatas"
        description="Role Anda tidak punya izin melihat akun broker."
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Setting trading bersifat baca saja untuk admin.
        </p>
        {can('account.balance') && accounts.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (balancesLoaded) {
                void balances.refetch()
              } else {
                setBalancesLoaded(true)
              }
            }}
            disabled={balances.isFetching}
          >
            <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {balances.isFetching
              ? 'Memuat saldo...'
              : balancesLoaded
                ? 'Segarkan saldo'
                : 'Muat saldo (tercatat audit)'}
          </Button>
        )}
      </div>

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
      {balances.isError && (
        <Alert variant="destructive">Gagal memuat saldo akun broker.</Alert>
      )}

      {accounts.length === 0 ? (
        <EmptyState
          title="Belum ada akun broker"
          description="Pengguna belum menghubungkan akun broker."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {accounts.map((acc) => {
            const bal = balanceByAccount.get(acc.id)
            const activePairs = pairsForAccount(acc.id)
            return (
              <Card key={acc.id}>
                <CardContent className="flex flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm font-semibold text-foreground">
                          {acc.label || 'Tanpa label'}
                        </h3>
                        <Badge variant="default">{brokerTypeLabel(acc.broker_type)}</Badge>
                        {acc.external_account_id && (
                          <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                            {acc.external_account_id}
                          </code>
                        )}
                        <Badge variant={acc.mode === 'auto' ? 'solid' : 'default'}>
                          {acc.mode === 'auto' ? 'Auto' : 'Manual'}
                        </Badge>
                        {acc.is_dry_run && <Badge variant="default">Dry-run</Badge>}
                        {acc.is_prop_firm && <Badge variant="default">Prop firm</Badge>}
                        <StatusPill
                          tone={
                            acc.is_frozen
                              ? 'solid'
                              : !acc.is_active
                                ? 'muted'
                                : 'outline'
                          }
                        >
                          {acc.is_frozen ? 'Dibekukan' : acc.is_active ? 'Aktif' : 'Nonaktif'}
                        </StatusPill>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {EXECUTION_VIA_LABEL[acc.execution_via ?? 'cloud'] ?? acc.execution_via ?? 'Cloud'}
                        {acc.connector_type ? ` (${CONNECTOR_TYPE_LABEL[acc.connector_type] ?? acc.connector_type})` : ''}
                        {acc.connector_online
                          ? ` · Online${acc.latency_ms ? ` ${acc.latency_ms} ms` : ''}${acc.connector_version ? ` · v${acc.connector_version}` : ''}`
                          : acc.connected
                            ? ' · Terhubung'
                            : ' · Offline'}
                        {acc.broker_server ? ` · ${acc.broker_server}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button variant="outline" size="sm" onClick={() => onSelectAccount(acc)}>
                        <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Detail setting
                      </Button>
                      {can('account.edit') && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setModalError(null)
                            setRenameTarget(acc)
                            setRenameValue(acc.label || '')
                          }}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          Label
                        </Button>
                      )}
                      {can('account.freeze') && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={freeze.isPending}
                          onClick={() => {
                            setModalError(null)
                            if (acc.is_frozen) {
                              freeze.mutate({ id: acc.id, frozen: false, reason: '' })
                            } else {
                              setFreezeTarget(acc)
                            }
                          }}
                        >
                          {acc.is_frozen ? (
                            <>
                              <Unlock className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              Buka beku
                            </>
                          ) : (
                            <>
                              <Lock className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              Bekukan
                            </>
                          )}
                        </Button>
                      )}
                      {can('account.delete') && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          aria-label={`Hapus akun ${acc.label || acc.external_account_id}`}
                          onClick={() => {
                            setModalError(null)
                            setDeleteTarget(acc)
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-2 border-t border-border/70 pt-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                    <InfoCell label="Risiko" value={formatRiskSummary(acc)} />
                    <InfoCell label="Batas harian" value={formatDailyLimitSummary(acc)} />
                    <InfoCell label="Trade management" value={formatTradeMgmtSummary(acc)} />
                    <InfoCell
                      label={acc.daily ? `Harian (${acc.daily.day})` : 'Harian'}
                      value={
                        acc.daily
                          ? `${acc.daily.total_trades} trade (${acc.daily.win_count}W/${acc.daily.loss_count}L)${acc.daily.locked_at ? ' · Terkunci' : ''}`
                          : activePairs.length > 0
                            ? `${activePairs.length} pair aktif`
                            : 'Belum ada trade'
                      }
                    />
                  </div>

                  {bal && (
                    <div className="grid gap-2 rounded-md border border-border bg-secondary/20 px-3 py-2 text-xs sm:grid-cols-4">
                      <InfoCell label="Balance" value={formatMoney(bal.balance, bal.currency)} />
                      <InfoCell label="Equity" value={formatMoney(bal.equity, bal.currency)} />
                      <InfoCell
                        label="Free margin"
                        value={bal.free_margin ? formatMoney(bal.free_margin, bal.currency) : '-'}
                      />
                      <InfoCell
                        label="Sinkronisasi"
                        value={bal.observed_at?.wib ? formatInvoice(bal.observed_at.wib) : '-'}
                      />
                    </div>
                  )}

                  {acc.is_frozen && acc.frozen_reason && (
                    <Alert>Alasan dibekukan: {acc.frozen_reason}</Alert>
                  )}
                  {acc.last_error && (
                    <Alert variant="destructive">Error terakhir: {acc.last_error}</Alert>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Drawer
        open={Boolean(selectedAccount)}
        onClose={() => onSelectAccount(null)}
        size="xl"
        title={selectedAccount?.label || selectedAccount?.external_account_id || 'Detail akun broker'}
        description={
          selectedAccount
            ? `${brokerTypeLabel(selectedAccount.broker_type)}${selectedAccount.external_account_id ? ` · ${selectedAccount.external_account_id}` : ''}`
            : undefined
        }
      >
        {selectedAccount && (
          <div className="flex flex-col gap-5 text-xs">
            <DrawerSection title="Koneksi & konektor">
              <DrawerRow
                label="Jalur eksekusi"
                value={EXECUTION_VIA_LABEL[selectedAccount.execution_via ?? 'cloud'] ?? selectedAccount.execution_via ?? 'Cloud'}
              />
              <DrawerRow
                label="Tipe konektor"
                value={selectedAccount.connector_type ? (CONNECTOR_TYPE_LABEL[selectedAccount.connector_type] ?? selectedAccount.connector_type) : '-'}
              />
              <DrawerRow label="Perangkat" value={selectedAccount.connector_device || '-'} />
              <DrawerRow label="Versi klien" value={selectedAccount.connector_version || '-'} />
              <DrawerRow label="Server broker" value={selectedAccount.broker_server || '-'} />
              <DrawerRow
                label="Status heartbeat"
                value={
                  selectedAccount.last_heartbeat_at
                    ? `${selectedAccount.connector_online ? 'Online' : 'Offline'} (${formatInvoice(selectedAccount.last_heartbeat_at.wib)} WIB${selectedAccount.latency_ms ? `, ${selectedAccount.latency_ms} ms` : ''})`
                    : selectedAccount.connected
                      ? 'Terhubung (Cloud)'
                      : 'Belum ada heartbeat'
                }
              />
              <DrawerRow
                label="Posisi terbuka (konektor)"
                value={String(selectedAccount.open_positions_count ?? 0)}
              />
              {selectedAccount.connector_magic ? (
                <DrawerRow label="Magic number" value={String(selectedAccount.connector_magic)} />
              ) : null}
              <DrawerRow
                label="Verifikasi terakhir"
                value={selectedAccount.last_verified_at ? `${formatInvoice(selectedAccount.last_verified_at.wib)} WIB` : '-'}
              />
              {selectedAccount.last_error && (
                <DrawerRow label="Error terakhir" value={selectedAccount.last_error} />
              )}
            </DrawerSection>

            <DrawerSection title="Risiko & batas harian">
              <DrawerRow
                label="Mode eksekusi"
                value={selectedAccount.mode === 'auto' ? 'Auto' : 'Manual'}
              />
              <DrawerRow
                label="Metode risiko"
                value={selectedAccount.risk_mode === 'lot' ? 'Lot tetap' : 'Persen ekuitas'}
              />
              <DrawerRow label="Ukuran risiko" value={formatRiskSummary(selectedAccount)} />
              <DrawerRow
                label="Maks trade per hari"
                value={
                  (selectedAccount.max_daily_trades ?? 2) < 0
                    ? 'Tanpa batas'
                    : String(selectedAccount.max_daily_trades ?? 2)
                }
              />
              <DrawerRow
                label="Berhenti setelah win"
                value={
                  (selectedAccount.max_win_stop ?? 1) > 0
                    ? `${selectedAccount.max_win_stop} win`
                    : 'Nonaktif'
                }
              />
              <DrawerRow label="Mode dry-run" value={selectedAccount.is_dry_run ? 'Aktif' : 'Nonaktif'} />
              <DrawerRow label="Prop firm" value={selectedAccount.is_prop_firm ? 'Ya' : 'Tidak'} />
              {isCryptoBroker(selectedAccount.broker_type) && (
                <>
                  <DrawerRow
                    label="Leverage bawaan"
                    value={`${selectedAccount.default_leverage ?? 5}x`}
                  />
                  <DrawerRow
                    label="Mode margin"
                    value={selectedAccount.margin_mode || 'isolated'}
                  />
                </>
              )}
              {selectedAccount.daily && (
                <DrawerRow
                  label={`Statistik (${selectedAccount.daily.day})`}
                  value={`${selectedAccount.daily.total_trades} trade (${selectedAccount.daily.win_count}W / ${selectedAccount.daily.loss_count}L)${selectedAccount.daily.locked_at ? `, terkunci (${selectedAccount.daily.lock_reason || 'limit'})` : ''}`}
                />
              )}
            </DrawerSection>

            <DrawerSection title="Trade management">
              <DrawerRow
                label="Target RR"
                value={
                  selectedAccount.target_rr && selectedAccount.target_rr > 0
                    ? `${selectedAccount.target_rr}R`
                    : 'Ikuti TP sinyal'
                }
              />
              <DrawerRow
                label="Auto move SL"
                value={
                  selectedAccount.sl_rules && selectedAccount.sl_rules.length > 0 ? (
                    <div className="flex flex-wrap justify-end gap-1">
                      {selectedAccount.sl_rules.map((rule, idx) => (
                        <Badge key={idx} variant="default">
                          {formatSLRule(rule)}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    'Nonaktif'
                  )
                }
              />
              <DrawerRow
                label="Auto partial close"
                value={
                  selectedAccount.partial_rules && selectedAccount.partial_rules.length > 0 ? (
                    <div className="flex flex-wrap justify-end gap-1">
                      {selectedAccount.partial_rules.map((rule, idx) => (
                        <Badge key={idx} variant="default">
                          {formatPartialRule(rule)}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    'Nonaktif'
                  )
                }
              />
            </DrawerSection>

            <DrawerSection title="Pair aktif di akun ini">
              {pairsForAccount(selectedAccount.id).length === 0 ? (
                <p className="text-muted-foreground">Belum ada pair dipantau pada akun ini.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {pairsForAccount(selectedAccount.id).map((sym) => (
                    <Badge key={sym} variant="default">
                      {sym}
                    </Badge>
                  ))}
                </div>
              )}
              <div className="pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onSelectAccount(null)
                    onOpenWatchlist()
                  }}
                >
                  Buka matriks pantau & auto
                </Button>
              </div>
            </DrawerSection>
          </div>
        )}
      </Drawer>

      <Modal
        open={Boolean(renameTarget)}
        onClose={() => {
          setRenameTarget(null)
          setModalError(null)
        }}
        title="Ubah label akun broker"
        description={renameTarget?.external_account_id || undefined}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setRenameTarget(null)} disabled={rename.isPending}>
              Batal
            </Button>
            <Button
              size="sm"
              disabled={rename.isPending || renameValue.trim().length < 2}
              onClick={() => {
                if (!renameTarget) return
                rename.mutate({ id: renameTarget.id, label: renameValue.trim() })
              }}
            >
              {rename.isPending ? 'Menyimpan...' : 'Simpan'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {modalError && <Alert variant="destructive">{modalError}</Alert>}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="broker-rename-input">Label akun</Label>
            <Input
              id="broker-rename-input"
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              maxLength={60}
              placeholder="Contoh: Exness Standard"
            />
          </div>
        </div>
      </Modal>

      <ConfirmReasonModal
        open={Boolean(freezeTarget)}
        onClose={() => {
          setFreezeTarget(null)
          setModalError(null)
        }}
        onConfirm={(reason) => {
          if (!freezeTarget) return
          freeze.mutate({ id: freezeTarget.id, frozen: true, reason })
        }}
        mode="reason"
        destructive
        minReasonLength={10}
        title={`Bekukan akun "${freezeTarget?.label || freezeTarget?.external_account_id || ''}"?`}
        description="Eksekusi entry baru berhenti. Posisi yang sudah terbuka tetap dikelola."
        reasonLabel="Alasan pembekuan"
        reasonPlaceholder="Contoh: permintaan pengguna atau order bermasalah"
        confirmLabel="Bekukan"
        pending={freeze.isPending}
        error={modalError}
      />

      <ConfirmReasonModal
        open={Boolean(deleteTarget)}
        onClose={() => {
          setDeleteTarget(null)
          setModalError(null)
        }}
        onConfirm={(reason) => {
          if (!deleteTarget) return
          remove.mutate({ id: deleteTarget.id, reason })
        }}
        mode="reason"
        destructive
        minReasonLength={10}
        title={`Hapus akun "${deleteTarget?.label || deleteTarget?.external_account_id || ''}"?`}
        description="Akun broker dan kredensialnya akan dihapus dari sistem."
        reasonLabel="Alasan penghapusan"
        reasonPlaceholder="Contoh: akun broker sudah ditutup pemiliknya"
        confirmLabel="Hapus akun"
        pending={remove.isPending}
        error={modalError}
      />
    </div>
  )
}

function InfoCell({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-medium tabular-nums text-foreground">{value}</p>
    </div>
  )
}

function DrawerSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h4>
      <div className="rounded-lg border border-border p-3">
        <div className="flex flex-col gap-2">{children}</div>
      </div>
    </div>
  )
}

function DrawerRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/60 pb-2 last:border-b-0 last:pb-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-foreground">{value}</span>
    </div>
  )
}
