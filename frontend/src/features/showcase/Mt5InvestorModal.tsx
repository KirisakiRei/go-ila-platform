import { useRef, useState } from 'react'
import { Check, Copy, ShieldCheck, X } from 'lucide-react'
import type { PublicShowcaseInvestorAccess } from '@/types/showcase'
import { useDialogAccessibility } from './useDialogAccessibility'

interface Mt5InvestorModalProps {
  open: boolean
  onClose: () => void
  title: string
  brokerDisplayName: string
  access: PublicShowcaseInvestorAccess
}

type FieldKey = 'server' | 'login' | 'password'

export function Mt5InvestorModal({
  open,
  onClose,
  title,
  brokerDisplayName,
  access,
}: Mt5InvestorModalProps) {
  const [copiedKey, setCopiedKey] = useState<FieldKey | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  useDialogAccessibility(open, panelRef, onClose)

  if (!open) return null

  const copyValue = async (key: FieldKey, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedKey(key)
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev))
      }, 1800)
    } catch {
      // Abaikan bila clipboard API tidak tersedia di konteks non-HTTPS
    }
  }

  const rows: Array<{ key: FieldKey; label: string; value: string }> = [
    { key: 'server', label: 'Server Broker', value: access.server },
    { key: 'login', label: 'Login / Nomor Akun', value: access.login },
    { key: 'password', label: 'Investor Password (Read-Only)', value: access.investor_password },
  ]

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mt5-investor-modal-title"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="w-full max-w-lg rounded-xl border border-border bg-background text-foreground focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-5">
          <div>
            <h2
              id="mt5-investor-modal-title"
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              Pantau Langsung di MetaTrader 5
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {title}
              {brokerDisplayName ? ` · ${brokerDisplayName}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal akses MT5"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-3 text-xs leading-relaxed text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <span>
              Login ini memakai <strong>Investor Password (Read-Only)</strong> resmi MT5. Kamu bisa
              melihat posisi berjalan dan riwayat transaksi secara langsung, tanpa bisa membuka atau
              mengubah order.
            </span>
          </div>

          <div className="divide-y divide-border rounded-lg border border-border">
            {rows.map((row) => {
              const isCopied = copiedKey === row.key
              return (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{row.label}</p>
                    <p className="mt-0.5 truncate font-mono text-sm font-medium text-foreground select-all">
                      {row.value}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyValue(row.key, row.value)}
                    className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>
                </div>
              )
            })}
          </div>

          <div>
            <p className="text-xs font-medium text-foreground">Cara buka di aplikasi MT5</p>
            <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-muted-foreground">
              <li>1. Buka aplikasi MetaTrader 5 di HP atau Desktop.</li>
              <li>
                2. Pilih <span className="font-medium text-foreground">Login to an existing account</span>, lalu cari server{' '}
                <span className="font-mono text-foreground">{access.server}</span>.
              </li>
              <li>
                3. Masukkan Login dan Investor Password di atas, lalu cek tab{' '}
                <span className="font-medium text-foreground">Trade</span> dan{' '}
                <span className="font-medium text-foreground">History</span>.
              </li>
            </ol>
          </div>
        </div>

        <div className="flex justify-end border-t border-border px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-md bg-foreground px-5 py-2 text-xs font-medium text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  )
}
