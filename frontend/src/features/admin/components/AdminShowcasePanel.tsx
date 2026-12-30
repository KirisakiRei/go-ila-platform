import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  Copy,
  ExternalLink,
  Pencil,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react'
import { Select } from '@/components/ui/select'
import { adminShowcaseApi } from '@/lib/showcase-api'
import { useDialogAccessibility } from '@/features/showcase/useDialogAccessibility'
import type { AdminShowcaseItem, AdminShowcaseUpsertPayload } from '@/types/showcase'
import { cn } from '@/lib/utils'

function formatErr(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Terjadi kesalahan. Silakan coba lagi.'
}

interface FormState {
  id: string | null
  slug: string
  title: string
  subtitle: string
  broker_account_id: string
  broker_display_name: string
  account_tier_label: string
  initial_balance: string
  currency: string
  started_at: string
  is_enabled: boolean
  mt5_server: string
  mt5_login: string
  mt5_investor_password: string
  discord_enabled: boolean
  discord_webhook_url: string
  discord_webhook_configured: boolean
  public_base_url: string
}

function emptyForm(): FormState {
  const today = new Date().toISOString().slice(0, 10)
  return {
    id: null,
    slug: 'demo-1k',
    title: 'Simulasi Live Demo MT5 $1,000',
    subtitle: 'Eksekusi otomatis penuh oleh mesin ILA di akun demo MT5 terverifikasi.',
    broker_account_id: '',
    broker_display_name: '',
    account_tier_label: 'Demo · MT5',
    initial_balance: '1000',
    currency: 'USD',
    started_at: today,
    is_enabled: true,
    mt5_server: '',
    mt5_login: '',
    mt5_investor_password: '',
    discord_enabled: false,
    discord_webhook_url: '',
    discord_webhook_configured: false,
    public_base_url: 'https://app.ilatrading.com',
  }
}

function fromItem(item: AdminShowcaseItem): FormState {
  return {
    id: item.id,
    slug: item.slug,
    title: item.title,
    subtitle: item.subtitle,
    broker_account_id: item.broker_account_id,
    broker_display_name: item.broker_display_name,
    account_tier_label: item.account_tier_label,
    initial_balance: String(item.initial_balance),
    currency: item.currency || 'USD',
    started_at: item.started_at ? item.started_at.slice(0, 10) : '',
    is_enabled: item.is_enabled,
    mt5_server: item.mt5_server || '',
    mt5_login: item.mt5_login || '',
    mt5_investor_password: item.mt5_investor_password || '',
    discord_enabled: item.discord_enabled,
    discord_webhook_url: '',
    discord_webhook_configured: item.discord_webhook_configured,
    public_base_url: item.public_base_url || 'https://app.ilatrading.com',
  }
}

export function AdminShowcasePanel() {
  const qc = useQueryClient()
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const modalPanelRef = useRef<HTMLDivElement | null>(null)

  useDialogAccessibility(formOpen, modalPanelRef, () => setFormOpen(false))

  const listQuery = useQuery({
    queryKey: ['admin-showcases'],
    queryFn: () => adminShowcaseApi.list(),
  })

  const accountsQuery = useQuery({
    queryKey: ['admin-showcase-accounts'],
    queryFn: () => adminShowcaseApi.accounts(),
  })

  const saveMutation = useMutation({
    mutationFn: async (state: FormState) => {
      const initialBal = Number(state.initial_balance)
      if (!Number.isFinite(initialBal) || initialBal <= 0) {
        throw new Error('Modal awal harus angka lebih dari 0.')
      }
      const payload: AdminShowcaseUpsertPayload = {
        slug: state.slug.trim().toLowerCase(),
        title: state.title.trim(),
        subtitle: state.subtitle.trim(),
        broker_account_id: state.broker_account_id,
        broker_display_name: state.broker_display_name.trim(),
        account_tier_label: state.account_tier_label.trim(),
        initial_balance: initialBal,
        currency: state.currency.trim().toUpperCase() || 'USD',
        started_at: state.started_at.trim() || undefined,
        is_enabled: state.is_enabled,
        mt5_server: state.mt5_server.trim(),
        mt5_login: state.mt5_login.trim(),
        mt5_investor_password: state.mt5_investor_password.trim(),
        discord_enabled: state.discord_enabled,
        discord_webhook_url: state.discord_webhook_url.trim() || undefined,
        public_base_url: state.public_base_url.trim() || undefined,
      }
      if (state.id) {
        return adminShowcaseApi.update(state.id, payload)
      }
      return adminShowcaseApi.create(payload)
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ['admin-showcases'] })
      setFormOpen(false)
      setFeedback({ tone: 'ok', text: `Showcase /live/${saved.slug} berhasil disimpan.` })
    },
    onError: (err) => {
      setFeedback({ tone: 'err', text: formatErr(err) })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => adminShowcaseApi.remove(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-showcases'] })
      setFeedback({ tone: 'ok', text: 'Live Showcase berhasil dihapus.' })
    },
    onError: (err) => {
      setFeedback({ tone: 'err', text: formatErr(err) })
    },
  })

  const testDiscordMutation = useMutation({
    mutationFn: (id: string) => adminShowcaseApi.testDiscord(id),
    onSuccess: () => {
      setFeedback({ tone: 'ok', text: 'Pesan uji koneksi terkirim ke channel Discord showcase.' })
    },
    onError: (err) => {
      setFeedback({ tone: 'err', text: formatErr(err) })
    },
  })

  const items = listQuery.data ?? []
  const accounts = accountsQuery.data ?? []

  const openCreate = () => {
    setFeedback(null)
    const next = emptyForm()
    const firstAcc = accounts[0]
    if (firstAcc) {
      next.broker_account_id = firstAcc.id
    }
    setForm(next)
    setFormOpen(true)
  }

  const openEdit = (item: AdminShowcaseItem) => {
    setFeedback(null)
    setForm(fromItem(item))
    setFormOpen(true)
  }

  const copyUrl = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(id)
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev))
      }, 1600)
    } catch {
      // Abaikan jika clipboard diblokir
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Live Showcase &amp; Channel Discord Trade Real
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Tautkan akun demo/live MT5 ke halaman <span className="font-mono">/live/:slug</span> (unlisted dari navbar publik) dan channel Discord laporan eksekusi otomatis.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-foreground px-3.5 py-2 text-xs font-medium text-background transition-opacity hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Buat Showcase Baru</span>
        </button>
      </div>

      {feedback && (
        <div
          className={cn(
            'rounded-lg border px-4 py-3 text-xs',
            feedback.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900',
          )}
        >
          {feedback.text}
        </div>
      )}

      {/* Daftar Showcase */}
      {listQuery.isLoading ? (
        <div className="h-32 animate-pulse rounded-xl border border-border bg-muted/30" />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
          Belum ada Live Showcase yang dikonfigurasi. Klik <strong>Buat Showcase Baru</strong> untuk menautkan akun demo MT5 $1,000.
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-background">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{item.title}</span>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium',
                      item.is_enabled
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-border bg-muted text-muted-foreground',
                    )}
                  >
                    {item.is_enabled ? 'Aktif' : 'Draft / Nonaktif'}
                  </span>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium',
                      item.discord_enabled && item.discord_webhook_configured
                        ? 'border-sky-200 bg-sky-50 text-sky-800'
                        : 'border-border bg-muted text-muted-foreground',
                    )}
                  >
                    Discord: {item.discord_enabled && item.discord_webhook_configured ? 'Aktif' : 'Off'}
                  </span>
                  {item.mt5_investor_password && (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-800">
                      Investor MT5: Siap
                    </span>
                  )}
                </div>

                <p className="font-mono text-xs text-muted-foreground">
                  Akun: {item.broker_account_label || item.broker_account_id} ({item.broker_type || 'mt5'}) · Modal Awal{' '}
                  {item.initial_balance.toLocaleString('en-US')} {item.currency}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <a
                    href={item.public_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-xs text-foreground underline underline-offset-2 hover:opacity-80"
                  >
                    <span>{item.public_url}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyUrl(item.id, item.public_url)}
                    className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {copiedId === item.id ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Salin Link</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {item.discord_webhook_configured && (
                  <button
                    type="button"
                    disabled={testDiscordMutation.isPending}
                    onClick={() => testDiscordMutation.mutate(item.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Test Discord</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEdit(item)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  disabled={deleteMutation.isPending}
                  onClick={() => {
                    if (window.confirm(`Hapus Live Showcase "${item.title}"?`)) {
                      deleteMutation.mutate(item.id)
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Hapus</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Form Modal Create / Edit */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setFormOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-showcase-modal-title"
        >
          <div
            ref={modalPanelRef}
            tabIndex={-1}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-background text-foreground focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h3 id="admin-showcase-modal-title" className="text-base font-semibold">
                {form.id ? 'Edit Live Showcase' : 'Buat Live Showcase Baru'}
              </h3>
              <button
                type="button"
                aria-label="Tutup form Live Showcase"
                onClick={() => setFormOpen(false)}
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!form.broker_account_id) {
                  setFeedback({ tone: 'err', text: 'Pilih akun broker tertaut terlebih dahulu.' })
                  return
                }
                saveMutation.mutate(form)
              }}
              className="space-y-5 px-6 py-5 text-xs"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Slug URL (/live/:slug)</span>
                  <input
                    required
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value })}
                    placeholder="demo-1k"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Akun Broker Tertaut</span>
                  <Select
                    required
                    value={form.broker_account_id}
                    onChange={(e) => setForm({ ...form, broker_account_id: e.target.value })}
                    className="h-9 w-full rounded-lg px-3 py-2 text-xs"
                  >
                    <option value="">Pilih akun broker…</option>
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.label || acc.id} · {acc.broker_type.toUpperCase()} · {acc.user_email} ($
                        {acc.balance.toFixed(0)})
                      </option>
                    ))}
                  </Select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Judul Halaman</span>
                  <input
                    required
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="Simulasi Live Demo MT5 $1,000"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Nama Broker (Display)</span>
                  <input
                    value={form.broker_display_name}
                    onChange={(e) => setForm({ ...form, broker_display_name: e.target.value })}
                    placeholder="Exness / IC Markets"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="font-medium text-foreground">Subjudul / Deskripsi Singkat</span>
                <input
                  value={form.subtitle}
                  onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                />
              </label>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Modal Awal</span>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="1"
                    value={form.initial_balance}
                    onChange={(e) => setForm({ ...form, initial_balance: e.target.value })}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Mata Uang</span>
                  <input
                    value={form.currency}
                    onChange={(e) => setForm({ ...form, currency: e.target.value })}
                    placeholder="USD"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Label Tipe Akun</span>
                  <input
                    value={form.account_tier_label}
                    onChange={(e) => setForm({ ...form, account_tier_label: e.target.value })}
                    placeholder="Demo · MT5"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Mulai Hitung Dari</span>
                  <input
                    type="date"
                    value={form.started_at}
                    onChange={(e) => setForm({ ...form, started_at: e.target.value })}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2.5 rounded-lg border border-border px-3.5 py-2.5">
                <input
                  type="checkbox"
                  checked={form.is_enabled}
                  onChange={(e) => setForm({ ...form, is_enabled: e.target.checked })}
                  className="h-4 w-4 rounded border-border"
                />
                <span className="font-medium text-foreground">
                  Aktifkan halaman /live/{form.slug || 'slug'} (tetap unlisted dari menu navbar publik)
                </span>
              </label>

              {/* Section Investor Password MT5 */}
              <div className="space-y-3 rounded-lg border border-border p-4">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <p className="font-semibold text-foreground">
                      Akses Investor MT5 (Read-Only · Opsional)
                    </p>
                    <p className="mt-0.5 text-muted-foreground">
                      Memunculkan tombol <strong>Lihat Langsung di MT5</strong> di halaman showcase.
                      HANYA isi <strong>Investor Password</strong> (read-only), jangan pernah mengisi Master Password.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="block space-y-1">
                    <span className="text-muted-foreground">Server MT5</span>
                    <input
                      value={form.mt5_server}
                      onChange={(e) => setForm({ ...form, mt5_server: e.target.value })}
                      placeholder="Exness-MT5Trial8"
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-muted-foreground">Login MT5</span>
                    <input
                      value={form.mt5_login}
                      onChange={(e) => setForm({ ...form, mt5_login: e.target.value })}
                      placeholder="123456789"
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-muted-foreground">Investor Password</span>
                    <input
                      value={form.mt5_investor_password}
                      onChange={(e) => setForm({ ...form, mt5_investor_password: e.target.value })}
                      placeholder="ReadOnlyPass123"
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                    />
                  </label>
                </div>
              </div>

              {/* Section Discord Webhook Khusus Showcase */}
              <div className="space-y-3 rounded-lg border border-border p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-foreground">
                      Channel Discord Laporan Live Trade (Opsi 1)
                    </p>
                    <p className="mt-0.5 text-muted-foreground">
                      Kirim kartu OPEN → edit otomatis saat BE/Partial → edit kartu OPEN &amp; kirim ringkasan real $ / % / R saat CLOSE.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={form.discord_enabled}
                      onChange={(e) => setForm({ ...form, discord_enabled: e.target.checked })}
                      className="h-4 w-4 rounded border-border"
                    />
                    <span>Aktif</span>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-muted-foreground">
                    Discord Webhook URL{' '}
                    {form.discord_webhook_configured
                      ? '(Sudah tersimpan — biarkan kosong untuk mempertahankan, atau ketik CLEAR untuk menghapus)'
                      : '(Channel khusus terpisah dari #ila-signal)'}
                  </span>
                  <input
                    value={form.discord_webhook_url}
                    onChange={(e) => setForm({ ...form, discord_webhook_url: e.target.value })}
                    placeholder="https://discord.com/api/webhooks/..."
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-muted-foreground">Base URL Tautan Publik di Embed Discord</span>
                  <input
                    value={form.public_base_url}
                    onChange={(e) => setForm({ ...form, public_base_url: e.target.value })}
                    placeholder="https://app.ilatrading.com"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-lg border border-border px-4 py-2 text-xs font-medium text-foreground hover:bg-muted"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  className="rounded-lg bg-foreground px-4 py-2 text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {saveMutation.isPending ? 'Menyimpan…' : 'Simpan Showcase'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
