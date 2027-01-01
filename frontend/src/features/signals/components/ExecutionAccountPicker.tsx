import { useMemo } from 'react'
import { Dropdown, type DropdownOption } from '@/components/ui'
import { ApiError } from '@/lib/api-error'
import { cn } from '@/lib/utils'
import type { ApprovalIssue, ApprovalResult, BrokerAccount } from '@/types/api'

export const ALL_REMAINING_ACCOUNTS = '__ALL__'

const BROKER_SHORT: Record<string, string> = {
  mt5: 'MT5',
  mt4: 'MT4',
  ctrader: 'cTrader',
  matchtrader: 'Match-Trader',
  binance: 'Binance',
  binance_futures: 'Binance',
  bybit: 'Bybit',
  paper: 'Paper',
}

export function isAccountOnline(acc: BrokerAccount): boolean {
  if (acc.broker_type === 'mt5' || acc.broker_type === 'mt4' || acc.execution_via === 'connector') {
    return acc.connector_health?.status === 'online' || acc.connected
  }
  return acc.connected
}

export function formatAccountOptionLabel(acc: BrokerAccount): string {
  const broker = BROKER_SHORT[acc.broker_type] ?? acc.broker_type.toUpperCase()
  const mode = acc.mode === 'auto' ? 'Auto' : 'Manual'
  const status = isAccountOnline(acc) ? 'Online' : 'Offline'
  return `${acc.label} · ${broker} · ${mode} · ${status}`
}

export function sortEligibleAccounts(accounts: BrokerAccount[]): BrokerAccount[] {
  return [...accounts].sort((a, b) => {
    const aOnline = isAccountOnline(a) ? 1 : 0
    const bOnline = isAccountOnline(b) ? 1 : 0
    if (aOnline !== bOnline) return bOnline - aOnline
    return a.label.localeCompare(b.label)
  })
}

export interface BatchExecuteOutcome {
  succeededIDs: string[]
  succeededLabels: string[]
  failures: { accountID: string; label: string; reason: string }[]
}

type IssueFn = (arg: { signalID: string; brokerAccountID?: string }) => Promise<ApprovalIssue>
type ConfirmFn = (arg: { token: string; brokerAccountID?: string }) => Promise<ApprovalResult>

/**
 * executeAccountsForSignal menjalankan alur issue -> confirm untuk satu atau beberapa
 * akun target secara berurutan agar pesan hasil tiap akun tetap jelas dan aman dari race.
 */
export async function executeAccountsForSignal(
  signalID: string,
  targets: BrokerAccount[],
  issueFn: IssueFn,
  confirmFn: ConfirmFn,
  onProgress?: (current: number, total: number) => void,
): Promise<BatchExecuteOutcome> {
  const outcome: BatchExecuteOutcome = {
    succeededIDs: [],
    succeededLabels: [],
    failures: [],
  }
  for (let i = 0; i < targets.length; i++) {
    const acc = targets[i]
    if (!acc) continue
    onProgress?.(i + 1, targets.length)
    try {
      const issued = await issueFn({ signalID, brokerAccountID: acc.id })
      if (!issued.can_confirm || !issued.token) {
        outcome.failures.push({
          accountID: acc.id,
          label: acc.label,
          reason: issued.blocked_reason || 'Akun tidak memenuhi syarat eksekusi.',
        })
        continue
      }
      const confirmed = await confirmFn({ token: issued.token, brokerAccountID: acc.id })
      if (confirmed.status === 'REJECTED') {
        outcome.failures.push({
          accountID: acc.id,
          label: acc.label,
          reason: confirmed.message || 'Order ditolak.',
        })
        continue
      }
      outcome.succeededIDs.push(acc.id)
      outcome.succeededLabels.push(acc.label)
    } catch (err) {
      const reason =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Gagal mengirim eksekusi.'
      outcome.failures.push({
        accountID: acc.id,
        label: acc.label,
        reason,
      })
    }
  }
  return outcome
}

export function formatBatchOutcomeMessage(
  outcome: BatchExecuteOutcome,
  total: number,
): { text: string; hasError: boolean } {
  const okCount = outcome.succeededLabels.length
  const failCount = outcome.failures.length
  if (total === 1) {
    if (okCount === 1) {
      return {
        text: `Order terkirim ke ${outcome.succeededLabels[0]}. Status akhir mengikuti broker.`,
        hasError: false,
      }
    }
    const f = outcome.failures[0]
    return {
      text: f ? `${f.label}: ${f.reason}` : 'Eksekusi gagal.',
      hasError: true,
    }
  }

  if (failCount === 0) {
    return {
      text: `Order terkirim ke ${okCount}/${total} akun (${outcome.succeededLabels.join(', ')}).`,
      hasError: false,
    }
  }
  const failSummary = outcome.failures.map((f) => `${f.label}: ${f.reason}`).join(' · ')
  if (okCount === 0) {
    return {
      text: `Gagal di ${failCount}/${total} akun — ${failSummary}`,
      hasError: true,
    }
  }
  return {
    text: `Terkirim ${okCount}/${total} akun (${outcome.succeededLabels.join(', ')}). Ditolak: ${failSummary}`,
    hasError: true,
  }
}

export function ExecutionAccountPicker({
  accounts,
  executedCount = 0,
  value,
  onChange,
  disabled,
  compact = false,
}: {
  accounts: BrokerAccount[]
  executedCount?: number
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  compact?: boolean
}) {
  const options = useMemo<DropdownOption<string>[]>(
    () => [
      ...accounts.map((acc) => {
        const broker = BROKER_SHORT[acc.broker_type] ?? acc.broker_type.toUpperCase()
        const mode = acc.mode === 'auto' ? 'Auto' : 'Manual'
        const online = isAccountOnline(acc)
        return {
          value: acc.id,
          label: acc.label,
          description: `${broker} · ${online ? 'Online' : 'Offline'}`,
          badge: mode,
          statusDot: online ? ('online' as const) : ('offline' as const),
        }
      }),
      {
        value: ALL_REMAINING_ACCOUNTS,
        label: `Semua akun tersisa (${accounts.length} akun)`,
        description: 'Kirim order ke seluruh akun aktif sekaligus',
      },
    ],
    [accounts],
  )

  if (accounts.length === 0) return null

  if (accounts.length === 1) {
    const only = accounts[0]
    if (!only) return null
    if (executedCount <= 0 && compact) return null
    return (
      <span
        className={cn(
          'inline-flex items-center rounded-md border border-border bg-secondary/50 px-2.5 text-muted-foreground',
          compact ? 'h-8 text-[11px]' : 'h-10 text-xs sm:h-8',
        )}
      >
        {executedCount > 0 ? 'Sisa 1 akun:' : 'Akun:'}
        <strong className="ml-1 font-medium text-foreground">{only.label}</strong>
      </span>
    )
  }

  return (
    <Dropdown
      ariaLabel="Pilih akun eksekusi"
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={options}
      size={compact ? 'sm' : 'md'}
      className={cn(
        compact
          ? 'h-8 max-w-[230px] text-[11px]'
          : 'h-10 w-full text-xs sm:h-8 sm:w-auto sm:min-w-[220px] sm:max-w-[300px]',
      )}
    />
  )
}
