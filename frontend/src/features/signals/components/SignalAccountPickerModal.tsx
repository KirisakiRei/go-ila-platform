import { ChevronRight, Settings2, Wallet } from 'lucide-react'
import { Badge, Button, Modal, StatusDot } from '@/components/ui'
import { BrokerLogoTile } from '@/features/accounts/components/BrokerLogo'
import { ConnectorHealthBadge, brokerDisplayName } from '@/features/accounts/components/ConnectorHealthBadge'
import type { BrokerAccount } from '@/types/api'

type SignalAccountPickerModalProps = {
  open: boolean
  onClose: () => void
  symbol: string
  accounts: BrokerAccount[]
  onSelectAccount: (accountId: string) => void
  onGoToAccounts: () => void
}

/**
 * SignalAccountPickerModal ditampilkan saat user menekan tombol Pengaturan
 * di halaman Radar/Detail Sinyal dan memiliki lebih dari 1 akun broker
 * (atau 0 akun), lalu langsung mengarahkan ke konfigurasi pair di akun terpilih.
 */
export function SignalAccountPickerModal({
  open,
  onClose,
  symbol,
  accounts,
  onSelectAccount,
  onGoToAccounts,
}: SignalAccountPickerModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={`Atur ${symbol} di Akun Broker`}
      description={
        accounts.length === 0
          ? 'Hubungkan akun broker terlebih dahulu untuk mengatur pantauan dan eksekusi otomatis.'
          : `Pilih akun broker untuk membuka pengaturan metode dan time cycle ${symbol}.`
      }
    >
      {accounts.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-secondary/20 px-4 py-7 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground">
            <Wallet className="h-5 w-5" />
          </span>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-foreground">Belum ada akun broker terhubung</p>
            <p className="max-w-xs text-[11.5px] leading-relaxed text-muted-foreground">
              Tambahkan akun cTrader, Match-Trader, atau MT5 terlebih dahulu supaya Anda bisa
              memilih pair serta mengaktifkan pantau & eksekusi otomatis.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() => {
              onClose()
              onGoToAccounts()
            }}
          >
            Buka Akun Broker
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {accounts.map((acc) => {
            const status = acc.connected ? 'online' : acc.last_error ? 'offline' : 'idle'
            const nama = acc.label?.trim() || brokerDisplayName(acc.broker_type)
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => {
                  onClose()
                  onSelectAccount(acc.id)
                }}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-3 text-left transition-colors hover:border-foreground/40 hover:bg-secondary/40 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <BrokerLogoTile brokerType={acc.broker_type} size="sm" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusDot state={status} label={acc.connected ? 'Terhubung' : 'Offline'} />
                    <span className="truncate text-xs font-bold text-foreground">{nama}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {brokerDisplayName(acc.broker_type)}
                    </Badge>
                    {!acc.is_active && (
                      <Badge variant="muted" className="text-[10px]">
                        Nonaktif
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span>{acc.mode === 'auto' ? 'Auto' : 'Manual'}</span>
                    <ConnectorHealthBadge account={acc} compact />
                  </div>
                </div>
                <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-muted-foreground">
                  <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </span>
              </button>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
