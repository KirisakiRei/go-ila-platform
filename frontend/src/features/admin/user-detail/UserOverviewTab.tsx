import { ArrowRight, ShieldCheck, ShieldOff } from 'lucide-react'
import { formatInvoice } from '@/features/admin/lib/format'
import type { AdminAccountItem, AdminNoteItem, AdminUserDetail } from '@/types/admin'
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, StatusPill } from '@/components/ui'
import { brokerTypeLabel, formatRiskSummary } from './formatters'

export function UserOverviewTab({
  user,
  accounts,
  notes,
  onInspectBroker,
  onOpenTab,
}: {
  user: AdminUserDetail
  accounts: AdminAccountItem[]
  notes: AdminNoteItem[]
  onInspectBroker: (account: AdminAccountItem) => void
  onOpenTab: (tab: string) => void
}) {
  const daily = user.daily_summary

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <div className="flex flex-col gap-4 lg:col-span-3">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Ringkasan trading terakhir</CardTitle>
          </CardHeader>
          <CardContent>
            {daily ? (
              <div className="grid gap-3 sm:grid-cols-4">
                <MetricItem label="Tanggal" value={daily.day} />
                <MetricItem label="Total trade" value={String(daily.total_trades)} />
                <MetricItem label="Win / Loss" value={`${daily.win_count}W / ${daily.loss_count}L`} />
                <MetricItem
                  label="Status kunci"
                  value={daily.locked_at ? daily.lock_reason || 'Terkunci' : 'Terbuka'}
                />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Belum ada catatan aktivitas trading.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="text-sm">Akun broker ({accounts.length})</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => onOpenTab('broker')}>
              Semua akun
              <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {accounts.length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada akun broker terhubung.</p>
            ) : (
              accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-medium text-foreground">
                        {acc.label || acc.external_account_id || 'Tanpa label'}
                      </span>
                      <Badge variant="default">{brokerTypeLabel(acc.broker_type)}</Badge>
                      <Badge variant={acc.mode === 'auto' ? 'solid' : 'default'}>
                        {acc.mode === 'auto' ? 'Auto' : 'Manual'}
                      </Badge>
                      {acc.is_frozen && <StatusPill tone="solid">Beku</StatusPill>}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatRiskSummary(acc)}
                      {acc.connector_online
                        ? ` · Konektor online${acc.latency_ms ? ` (${acc.latency_ms} ms)` : ''}`
                        : acc.connected
                          ? ' · Terhubung'
                          : ''}
                      {acc.last_error ? ` · Error: ${acc.last_error}` : ''}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => onInspectBroker(acc)}>
                    Lihat setting
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-4 lg:col-span-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Profil & keamanan</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2.5 text-xs">
            <MetaRow label="Username" value={user.username ? `@${user.username}` : '-'} />
            <MetaRow label="Telepon" value={user.phone || '-'} />
            <MetaRow
              label="Verifikasi email"
              value={user.email_verified_at ? formatInvoice(user.email_verified_at.wib) : 'Belum'}
            />
            <MetaRow
              label="2FA"
              value={
                user.two_factor_enabled ? (
                  <span className="inline-flex items-center gap-1 text-foreground">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Aktif ({user.recovery_codes_left ?? 0} kode cadangan)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Nonaktif
                  </span>
                )
              }
            />
            <MetaRow label="Sesi aktif" value={`${user.active_session_count ?? 0} perangkat`} />
            <MetaRow
              label="Telegram"
              value={
                user.telegram_linked
                  ? user.telegram_linked_at
                    ? `Terhubung (${formatInvoice(user.telegram_linked_at.wib)})`
                    : 'Terhubung'
                  : 'Belum'
              }
            />
            <MetaRow label="Notifikasi" value={user.notify_enabled ? 'Aktif' : 'Nonaktif'} />
            <MetaRow label="Onboarding" value={user.onboarding_done ? 'Selesai' : 'Belum selesai'} />
            <MetaRow
              label="Generator undangan"
              value={user.can_generate_invites ? 'Aktif' : 'Nonaktif'}
            />
            <MetaRow label="Kode undangan" value={user.invite_code_used || '-'} />
            <MetaRow
              label="Login terakhir"
              value={user.last_login_at ? `${formatInvoice(user.last_login_at.wib)} WIB` : '-'}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="text-sm">Catatan terbaru</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => onOpenTab('aktivitas')}>
              Kelola
              <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {notes.length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada catatan tim.</p>
            ) : (
              notes.slice(0, 3).map((note) => (
                <div key={note.id} className="rounded-md border border-border p-2.5 text-xs">
                  <p className="text-foreground">{note.body}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {note.author_name || 'Staf'} · {formatInvoice(note.created_at.wib)}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function MetricItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-secondary/20 px-3 py-2">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">{value}</p>
    </div>
  )
}

function MetaRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/60 pb-2 last:border-b-0 last:pb-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-foreground">{value}</span>
    </div>
  )
}
