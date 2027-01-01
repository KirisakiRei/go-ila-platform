import { useState } from 'react'
import { Download } from 'lucide-react'
import { useIsMutating } from '@tanstack/react-query'
import { Alert, Button, Drawer } from '@/components/ui'
import { AccountsPanel, CapitalPanel } from './AccountManager'
import { journalApi } from './api'
import { CSVImport } from './CSVImport'
import { journalKey } from './hooks'
import type { JournalAccount, JournalFilters } from './types'
import { SegmentedControl } from './ui'

export type SettingsTab = 'accounts' | 'capital' | 'csv'

const TABS = [
  { value: 'accounts', label: 'Jurnal' },
  { value: 'capital', label: 'Modal' },
  { value: 'csv', label: 'CSV' },
] as const

export function JournalSettingsModal({
  open,
  initialTab = 'accounts',
  accounts,
  activeAccountId,
  exportFilters,
  onClose,
  onCreateJournal,
  onImportDone,
  onExportSuccess,
}: {
  open: boolean
  initialTab?: SettingsTab
  accounts: JournalAccount[]
  activeAccountId: string
  exportFilters: JournalFilters
  onClose: () => void
  onCreateJournal?: () => void
  onImportDone: () => void
  onExportSuccess: () => void
}) {
  const mutating = useIsMutating({ mutationKey: journalKey }) > 0
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const busy = mutating || exporting

  return (
    <Drawer
      open={open}
      onClose={() => {
        if (!busy) onClose()
      }}
      title="Pengaturan jurnal"
      description="Kelola daftar jurnal, catatan modal, dan impor atau ekspor CSV."
      size="xl"
      headerExtra={
        <div className="overflow-x-auto pb-0.5 scrollbar-none">
          <SegmentedControl
            ariaLabel="Tab pengaturan jurnal"
            value={tab}
            onChange={setTab}
            options={TABS}
            disabled={busy}
            fullWidth
          />
        </div>
      }
    >
      <div className="space-y-5">
        {tab === 'accounts' && (
          <AccountsPanel
            accounts={accounts}
            onCreateNew={
              onCreateJournal
                ? () => {
                    onClose()
                    onCreateJournal()
                  }
                : undefined
            }
          />
        )}

        {tab === 'capital' && (
          <CapitalPanel accounts={accounts} initialAccountId={activeAccountId} />
        )}

        {tab === 'csv' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-secondary/25 p-3.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold">Ekspor ke CSV</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Unduh data sesuai filter aktif (maks. 500 baris).
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={!activeAccountId}
                isLoading={exporting}
                onClick={async () => {
                  setExporting(true)
                  setExportError('')
                  try {
                    await journalApi.export(exportFilters)
                    onExportSuccess()
                  } catch (err) {
                    setExportError(err instanceof Error ? err.message : 'Ekspor CSV gagal.')
                  } finally {
                    setExporting(false)
                  }
                }}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Unduh CSV
              </Button>
            </div>
            {exportError && <Alert variant="destructive">{exportError}</Alert>}
            <div className="border-t border-border pt-4">
              <h3 className="mb-2 text-sm font-semibold">Impor dari CSV</h3>
              <CSVImport accounts={accounts} onDone={onImportDone} />
            </div>
          </div>
        )}
      </div>
    </Drawer>
  )
}
