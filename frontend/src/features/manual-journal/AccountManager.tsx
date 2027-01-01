import { useId, useState, type FormEvent } from 'react'
import { ArrowLeft, Plus, RotateCcw } from 'lucide-react'
import { useIsMutating, useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, Select } from '@/components/ui'
import { MobileSubpageHeader } from '@/components/ui/mobile-hub'
import { cn } from '@/lib/utils'
import { journalApi } from './api'
import { journalKey, useJournalMutation } from './hooks'
import {
  formatAmount,
  friendlyJournalError,
  normalizeDecimalInput,
  validateDecimal,
  wibDay,
} from './model'
import { AccountBalance } from './AccountBalance'
import type { AccountInput, CapitalInput, CapitalMovement, JournalAccount } from './types'
import { ConfirmButton, SegmentedControl } from './ui'

const CURRENCY_PRESETS = ['USD', 'IDR', 'EUR', 'GBP'] as const
const CAPITAL_KINDS = [
  { value: 'deposit', label: '+ Deposit', tone: 'buy' as const },
  { value: 'withdrawal', label: '− Penarikan', tone: 'sell' as const },
] as const

function blankAccount(): AccountInput {
  return {
    name: '',
    broker: '',
    currency: 'USD',
    initial_capital: '0',
    initial_date: wibDay(new Date().toISOString()),
    notes: '',
    archived: false,
    checklist: [],
  }
}

function accountToInput(account: JournalAccount): AccountInput {
  return {
    name: account.name,
    broker: account.broker,
    currency: account.currency,
    initial_capital: account.initial_capital,
    initial_date: account.initial_date,
    notes: account.notes,
    archived: account.archived,
    checklist: [...account.checklist],
  }
}

function JournalAccountForm({
  formId,
  editing,
  onSaved,
  onCancel,
  showInlineActions = true,
}: {
  formId: string
  editing: JournalAccount | null
  onSaved: (saved: JournalAccount) => void
  onCancel?: () => void
  showInlineActions?: boolean
}) {
  const busy = useIsMutating({ mutationKey: journalKey }) > 0
  const [form, setForm] = useState<AccountInput>(() =>
    editing ? accountToInput(editing) : blankAccount(),
  )
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<'name' | 'currency' | 'initial_capital' | 'initial_date', string>>
  >({})

  const save = useJournalMutation(({ input, id }: { input: AccountInput; id?: string }) =>
    journalApi.saveAccount(input, id),
  )

  async function submit(e: FormEvent) {
    e.preventDefault()
    const normalizedCapital = normalizeDecimalInput(form.initial_capital) ?? ''
    const payload: AccountInput = {
      ...form,
      name: form.name.trim(),
      currency: form.currency.trim().toUpperCase(),
      initial_capital: normalizedCapital,
    }
    const nextErrors: Partial<
      Record<'name' | 'currency' | 'initial_capital' | 'initial_date', string>
    > = {}
    if (!payload.name) nextErrors.name = 'Nama jurnal wajib diisi.'
    if (!/^[A-Z]{3}$/.test(payload.currency)) {
      nextErrors.currency = 'Gunakan 3 huruf kode mata uang (mis. USD, IDR).'
    }
    if (!payload.initial_capital || !validateDecimal(payload.initial_capital)) {
      nextErrors.initial_capital = payload.initial_capital.startsWith('-')
        ? 'Modal awal tidak boleh negatif.'
        : 'Masukkan angka yang valid (contoh: 1000).'
    }
    if (!payload.initial_date) nextErrors.initial_date = 'Pilih tanggal mulai jurnal.'

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      setError('Lengkapi kolom yang ditandai merah terlebih dahulu.')
      return
    }
    setFieldErrors({})
    setError('')
    try {
      const saved = await save.mutateAsync({ input: payload, id: editing?.id })
      onSaved(saved)
    } catch (err) {
      setError(friendlyJournalError(err, 'Gagal menyimpan jurnal.'))
    }
  }

  const errCls = (key: keyof typeof fieldErrors) =>
    fieldErrors[key] ? 'border-destructive focus-visible:ring-destructive' : ''

  return (
    <form id={formId} onSubmit={submit} noValidate className="space-y-4">
      {error && <Alert variant="destructive">{error}</Alert>}

      <fieldset disabled={busy} className="space-y-4">
        <div className="space-y-1">
          <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
            Nama jurnal
            <Input
              maxLength={100}
              autoFocus
              aria-invalid={Boolean(fieldErrors.name) || undefined}
              className={errCls('name')}
              value={form.name}
              onChange={(e) => {
                setForm({ ...form, name: e.target.value })
                setFieldErrors((p) => ({ ...p, name: undefined }))
              }}
              placeholder="Contoh: XAUUSD H1, Swing Forex, Akun Prop"
            />
          </label>
          {fieldErrors.name && (
            <span role="alert" className="block text-[11px] text-destructive">
              {fieldErrors.name}
            </span>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
              Mata uang
              <Input
                maxLength={3}
                disabled={!!editing}
                aria-invalid={Boolean(fieldErrors.currency) || undefined}
                className={errCls('currency')}
                value={form.currency}
                onChange={(e) => {
                  setForm({ ...form, currency: e.target.value.toUpperCase() })
                  setFieldErrors((p) => ({ ...p, currency: undefined }))
                }}
              />
            </label>
            {fieldErrors.currency && (
              <span role="alert" className="block text-[11px] text-destructive">
                {fieldErrors.currency}
              </span>
            )}
            {!editing && (
              <div className="flex flex-wrap gap-1">
                {CURRENCY_PRESETS.map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    onClick={() => setForm({ ...form, currency: cur })}
                    className={cn(
                      'rounded border px-2.5 py-1 text-xs font-medium transition-colors sm:px-1.5 sm:py-0.5 sm:text-[11px]',
                      form.currency === cur
                        ? 'border-foreground/40 bg-foreground text-background'
                        : 'border-border text-muted-foreground hover:bg-secondary',
                    )}
                  >
                    {cur}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
              Modal awal
              <Input
                inputMode="decimal"
                aria-invalid={Boolean(fieldErrors.initial_capital) || undefined}
                className={cn('tabular-nums', errCls('initial_capital'))}
                value={form.initial_capital}
                onChange={(e) => {
                  setForm({ ...form, initial_capital: e.target.value })
                  setFieldErrors((p) => ({ ...p, initial_capital: undefined }))
                }}
                placeholder="1000"
              />
            </label>
            {fieldErrors.initial_capital && (
              <span role="alert" className="block text-[11px] text-destructive">
                {fieldErrors.initial_capital}
              </span>
            )}
          </div>

          <div className="space-y-1">
            <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
              Tanggal mulai
              <Input
                type="date"
                aria-invalid={Boolean(fieldErrors.initial_date) || undefined}
                className={errCls('initial_date')}
                value={form.initial_date}
                onChange={(e) => {
                  setForm({ ...form, initial_date: e.target.value })
                  setFieldErrors((p) => ({ ...p, initial_date: undefined }))
                }}
              />
            </label>
            {fieldErrors.initial_date && (
              <span role="alert" className="block text-[11px] text-destructive">
                {fieldErrors.initial_date}
              </span>
            )}
          </div>
        </div>

        <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
          Broker atau keterangan (opsional)
          <Input
            maxLength={100}
            value={form.broker}
            onChange={(e) => setForm({ ...form, broker: e.target.value })}
            placeholder="Contoh: Exness, IC Markets, Akun Demo"
          />
        </label>

        <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
          Aturan risiko / catatan (opsional)
          <Input
            maxLength={1000}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="Contoh: Maksimal rugi harian 2%, berhenti setelah 2 kali SL"
          />
        </label>
      </fieldset>

      {showInlineActions && (
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          {onCancel && (
            <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
              Batal
            </Button>
          )}
          <Button type="submit" disabled={busy} isLoading={save.isPending}>
            {editing ? 'Simpan perubahan' : 'Buat jurnal'}
          </Button>
        </div>
      )}
    </form>
  )
}

/** Form 1 halaman fokus tanpa tab untuk membuat atau mengedit jurnal (Drawer di desktop, subpage di mobile). */
export function JournalAccountFormDrawer({
  open,
  editing = null,
  asPage = false,
  backLabel = 'Kembali ke Jurnal',
  onClose,
  onSaved,
}: {
  open: boolean
  editing?: JournalAccount | null
  asPage?: boolean
  backLabel?: string
  onClose: () => void
  onSaved?: (saved: JournalAccount) => void
}) {
  const formId = useId()
  const busy = useIsMutating({ mutationKey: journalKey }) > 0
  const title = editing ? `Edit jurnal · ${editing.name}` : 'Buat jurnal baru'
  const description = editing
    ? 'Perbarui detail jurnal, modal awal, atau catatan risikomu.'
    : 'Isi info dasar jurnal dalam satu langkah, lalu langsung mulai mencatat trade.'

  const handleClose = () => {
    if (!busy) onClose()
  }

  if (asPage) {
    if (!open) return null
    return (
      <div className="mx-auto w-full max-w-2xl space-y-4 pb-6">
        <MobileSubpageHeader
          backLabel={backLabel}
          onBack={handleClose}
          title={title}
          description={description}
        />
        <div className="rounded-2xl border border-border/80 bg-card p-4">
          <JournalAccountForm
            key={editing?.id ?? 'new'}
            formId={formId}
            editing={editing}
            showInlineActions
            onCancel={handleClose}
            onSaved={(saved) => {
              onSaved?.(saved)
              onClose()
            }}
          />
        </div>
      </div>
    )
  }

  return (
    <Drawer
      open={open}
      onClose={handleClose}
      title={title}
      description={description}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} size="sm" disabled={busy} isLoading={busy}>
            {editing ? 'Simpan perubahan' : 'Buat jurnal'}
          </Button>
        </div>
      }
    >
      <JournalAccountForm
        key={editing?.id ?? 'new'}
        formId={formId}
        editing={editing}
        showInlineActions={false}
        onSaved={(saved) => {
          onSaved?.(saved)
          onClose()
        }}
      />
    </Drawer>
  )
}

export function AccountsPanel({
  accounts,
  onCreateNew,
}: {
  accounts: JournalAccount[]
  onCreateNew?: () => void
}) {
  const formId = useId()
  const busy = useIsMutating({ mutationKey: journalKey }) > 0
  const [mode, setMode] = useState<'list' | 'form'>(accounts.length === 0 ? 'form' : 'list')
  const [editing, setEditing] = useState<JournalAccount | null>(null)
  const [error, setError] = useState('')

  const save = useJournalMutation(({ input, id }: { input: AccountInput; id?: string }) =>
    journalApi.saveAccount(input, id),
  )
  const archive = useJournalMutation(journalApi.archiveAccount)
  const remove = useJournalMutation(journalApi.deleteAccount)

  function openNew() {
    if (onCreateNew) {
      onCreateNew()
      return
    }
    setEditing(null)
    setError('')
    setMode('form')
  }

  function openEdit(account: JournalAccount) {
    setEditing(account)
    setError('')
    setMode('form')
  }

  function backToList() {
    setEditing(null)
    setError('')
    setMode('list')
  }

  if (mode === 'form') {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          {accounts.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={backToList}
              className="h-8 px-2"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Kembali
            </Button>
          )}
          <h3 className="text-sm font-semibold">
            {editing ? `Edit ${editing.name}` : 'Buat jurnal baru'}
          </h3>
        </div>
        <JournalAccountForm
          key={editing?.id ?? 'new'}
          formId={formId}
          editing={editing}
          onSaved={backToList}
          onCancel={accounts.length > 0 ? backToList : undefined}
        />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Pisahkan jurnal berdasarkan strategi, pair, atau akun tradingmu.
        </p>
        <Button size="sm" disabled={busy} onClick={openNew}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Jurnal baru
        </Button>
      </div>

      {error && <Alert variant="destructive">{error}</Alert>}

      <ul className="space-y-2.5">
        {accounts.map((account) => (
          <li
            key={account.id}
            className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border/80 bg-secondary/20 p-3.5"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-semibold">{account.name}</p>
                <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {account.currency}
                </span>
                {account.archived && (
                  <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    Diarsipkan
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {account.broker || 'Jurnal pribadi'} · Modal awal{' '}
                {formatAmount(account.initial_capital, account.currency)}
              </p>
              <AccountBalance account={account} />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => openEdit(account)}>
                Edit
              </Button>
              {account.archived ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setError('')
                    try {
                      await save.mutateAsync({
                        input: { ...accountToInput(account), archived: false },
                        id: account.id,
                      })
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Gagal memulihkan jurnal.')
                    }
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Pulihkan
                </Button>
              ) : (
                <ConfirmButton
                  label="Arsipkan"
                  confirmLabel="Yakin arsip?"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onConfirm={async () => {
                    setError('')
                    try {
                      await archive.mutateAsync(account.id)
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Gagal mengarsipkan jurnal.')
                    }
                  }}
                />
              )}
              <ConfirmButton
                label="Hapus"
                confirmLabel="Hapus permanen?"
                variant="ghost"
                size="sm"
                disabled={busy}
                className="text-rose-600 hover:text-rose-700 dark:text-rose-400"
                onConfirm={async () => {
                  setError('')
                  try {
                    await remove.mutateAsync(account.id)
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Gagal menghapus jurnal.')
                  }
                }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function CapitalPanel({
  accounts,
  initialAccountId,
  asPage = false,
}: {
  accounts: JournalAccount[]
  initialAccountId?: string
  asPage?: boolean
}) {
  const busy = useIsMutating({ mutationKey: journalKey }) > 0
  const [accountId, setAccountId] = useState(
    initialAccountId || accounts.find((a) => !a.archived)?.id || accounts[0]?.id || '',
  )
  const selected = accounts.find((a) => a.id === accountId) ?? accounts[0]

  if (!accounts.length) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Buat jurnal terlebih dahulu untuk mencatat deposit atau penarikan.
      </p>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="min-w-[200px] flex-1 space-y-1.5 text-xs font-medium text-muted-foreground">
          Jurnal
          <Select
            disabled={busy}
            value={selected?.id ?? ''}
            onChange={(e) => setAccountId(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.currency})
                {a.archived ? ' · arsip' : ''}
              </option>
            ))}
          </Select>
        </label>
        {selected && <AccountBalance account={selected} compact />}
      </div>
      {selected && <CapitalManager key={selected.id} account={selected} asPage={asPage} />}
    </div>
  )
}

function CapitalManager({ account, asPage = false }: { account: JournalAccount; asPage?: boolean }) {
  const busy = useIsMutating({ mutationKey: journalKey }) > 0
  const blank: CapitalInput = {
    account_id: account.id,
    kind: 'deposit',
    amount: '',
    date: wibDay(new Date().toISOString()),
    notes: '',
  }
  const [form, setForm] = useState<CapitalInput>(blank)
  const [editing, setEditing] = useState<CapitalMovement | null>(null)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'amount' | 'date', string>>>({})
  const query = useQuery({
    queryKey: [...journalKey, 'capital', account.id],
    queryFn: ({ signal }) => journalApi.capital(account.id, signal),
  })
  const save = useJournalMutation(({ input, id }: { input: CapitalInput; id?: string }) =>
    journalApi.saveCapital(input, id),
  )
  const remove = useJournalMutation(journalApi.deleteCapital)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const normalizedAmount = normalizeDecimalInput(form.amount) ?? ''
    const nextErrors: Partial<Record<'amount' | 'date', string>> = {}
    if (!normalizedAmount || !validateDecimal(normalizedAmount) || Number(normalizedAmount) <= 0) {
      nextErrors.amount = normalizedAmount.startsWith('-')
        ? 'Jumlah tidak boleh negatif.'
        : 'Masukkan nominal lebih dari 0 (contoh: 100).'
    }
    if (!form.date) {
      nextErrors.date = 'Pilih tanggal transaksi.'
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      setError('Periksa kolom yang ditandai merah.')
      return
    }
    setFieldErrors({})
    setError('')
    try {
      await save.mutateAsync({
        input: { ...form, amount: normalizedAmount, account_id: account.id },
        id: editing?.id,
      })
      setEditing(null)
      setForm(blank)
    } catch (err) {
      setError(friendlyJournalError(err, 'Gagal menyimpan transaksi modal.'))
    }
  }

  return (
    <div className="space-y-4">
      {(error || query.error) && (
        <Alert variant="destructive">{error || query.error?.message}</Alert>
      )}

      <form
        onSubmit={submit}
        noValidate
        className="space-y-3 rounded-xl border border-border/80 bg-secondary/25 p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            {editing ? 'Edit transaksi modal' : 'Catat deposit atau penarikan'}
          </span>
          {editing && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={busy}
              onClick={() => {
                setEditing(null)
                setForm(blank)
                setError('')
              }}
            >
              Batal edit
            </Button>
          )}
        </div>

        <fieldset disabled={busy || account.archived} className="space-y-3">
          <SegmentedControl
            ariaLabel="Jenis transaksi modal"
            value={form.kind}
            onChange={(kind) => setForm({ ...form, kind })}
            options={CAPITAL_KINDS}
            fullWidth
            disabled={busy || account.archived}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block space-y-1 text-xs text-muted-foreground">
                Nominal ({account.currency})
                <Input
                  inputMode="decimal"
                  aria-invalid={Boolean(fieldErrors.amount) || undefined}
                  className={cn(
                    'tabular-nums',
                    fieldErrors.amount && 'border-destructive focus-visible:ring-destructive',
                  )}
                  value={form.amount}
                  onChange={(e) => {
                    setForm({ ...form, amount: e.target.value })
                    setFieldErrors((p) => ({ ...p, amount: undefined }))
                  }}
                  placeholder="100"
                />
              </label>
              {fieldErrors.amount && (
                <span role="alert" className="block text-[11px] text-destructive">
                  {fieldErrors.amount}
                </span>
              )}
            </div>
            <div className="space-y-1">
              <label className="block space-y-1 text-xs text-muted-foreground">
                Tanggal
                <Input
                  type="date"
                  aria-invalid={Boolean(fieldErrors.date) || undefined}
                  className={fieldErrors.date ? 'border-destructive focus-visible:ring-destructive' : ''}
                  value={form.date}
                  onChange={(e) => {
                    setForm({ ...form, date: e.target.value })
                    setFieldErrors((p) => ({ ...p, date: undefined }))
                  }}
                />
              </label>
              {fieldErrors.date && (
                <span role="alert" className="block text-[11px] text-destructive">
                  {fieldErrors.date}
                </span>
              )}
            </div>
          </div>
          <label className="block space-y-1 text-xs text-muted-foreground">
            Catatan (opsional)
            <Input
              maxLength={1000}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Contoh: Top up bulanan"
            />
          </label>
          <div className="flex justify-end">
            <Button type="submit" size="sm" isLoading={save.isPending}>
              {editing ? 'Simpan perubahan' : 'Simpan transaksi'}
            </Button>
          </div>
        </fieldset>
      </form>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Riwayat modal</p>
        {query.isLoading ? (
          <p role="status" className="text-xs text-muted-foreground">
            Memuat riwayat…
          </p>
        ) : !query.data?.data.length ? (
          <p className="rounded-lg border border-dashed border-border py-5 text-center text-xs text-muted-foreground">
            Belum ada riwayat deposit atau penarikan
          </p>
        ) : (
          <ul
            className={cn(
              'divide-y divide-border rounded-lg border border-border',
              !asPage && 'max-h-52 overflow-y-auto scrollbar-thin',
            )}
          >
            {query.data.data.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'font-semibold tabular-nums',
                        item.kind === 'deposit'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400',
                      )}
                    >
                      {item.kind === 'deposit' ? '+' : '−'}
                      {formatAmount(item.amount, account.currency)}
                    </span>
                    <span className="text-muted-foreground">{item.date} WIB</span>
                  </div>
                  {item.notes && <p className="mt-0.5 truncate text-muted-foreground">{item.notes}</p>}
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 px-2.5 text-xs sm:h-7 sm:px-2"
                    disabled={busy || account.archived}
                    onClick={() => {
                      setEditing(item)
                      setForm(item)
                      setError('')
                    }}
                  >
                    Edit
                  </Button>
                  <ConfirmButton
                    label="Hapus"
                    confirmLabel="Yakin?"
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2.5 text-xs sm:h-7 sm:px-2"
                    disabled={busy || account.archived}
                    onConfirm={async () => {
                      setError('')
                      try {
                        await remove.mutateAsync(item.id)
                        if (editing?.id === item.id) {
                          setEditing(null)
                          setForm(blank)
                        }
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Gagal menghapus transaksi.')
                      }
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
