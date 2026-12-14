import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import {
  Alert,
  Button,
  Drawer,
  Input,
  Label,
  Modal,
  PageHeader,
  Select,
  Skeleton,
} from '@/components/ui'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { PairCatalogTree } from '@/features/admin/pairs/PairCatalogTree'
import { adminPairApi } from '@/lib/admin-api'
import { queryKeys } from '@/lib/queries'
import type { AdminPairCategory, AdminPairGroup, AdminPairItem } from '@/types/admin'

const mesinGalat = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** Pilihan feed yang biasa dipakai; admin tetap boleh menulis feed lain. */
const FEED_OPTIONS = [
  'FOREXCOM',
  'OANDA',
  'ICMARKETS',
  'PEPPERSTONE',
  'CAPITALCOM',
  'FPMARKETS',
  'BINANCE_FUTURES',
  'BINANCE',
]

/** adminPairKey adalah kunci tunggal katalog admin. */
const adminPairKey = ['admin', 'pairs'] as const

type PairFormState =
  | { mode: 'create'; categoryId?: string; groupId?: string }
  | { mode: 'edit'; pair: AdminPairItem }
  | { mode: 'clone'; cloneFrom: AdminPairItem }
  | null

/**
 * AdminPairsPage mengelola kamus pair dalam tampilan pohon 3 tingkat
 * (Kategori -> Sub-kategori -> Pair) agar hierarki katalog mudah dipindai.
 */
export default function AdminPairsPage() {
  const queryClient = useQueryClient()

  const [notice, setNotice] = useState<AdminNotice | null>(null)

  const [pairForm, setPairForm] = useState<PairFormState>(null)
  const [pairToDelete, setPairToDelete] = useState<AdminPairItem | null>(null)
  const [categoryForm, setCategoryForm] = useState<'baru' | AdminPairCategory | null>(null)
  const [categoryToDelete, setCategoryToDelete] = useState<AdminPairCategory | null>(null)
  const [groupForm, setGroupForm] =
    useState<{ categoryId: string } | { categoryId: string; group: AdminPairGroup } | null>(null)
  const [groupToDelete, setGroupToDelete] =
    useState<{ group: AdminPairGroup; category: AdminPairCategory } | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: adminPairKey,
    queryFn: adminPairApi.catalog,
    staleTime: 60_000,
  })

  const categories = useMemo(() => data?.categories ?? [], [data])

  const segarkan = () => {
    void queryClient.invalidateQueries({ queryKey: adminPairKey })
    // Katalog publik ikut berubah agar halaman Pair Pantauan user segera sinkron.
    void queryClient.invalidateQueries({ queryKey: queryKeys.pairCatalog })
  }

  const sukses = (pesan: string) => {
    setNotice({ kind: 'success', text: pesan })
    segarkan()
  }

  const gagal = (error_: unknown, fallback: string) => {
    setNotice({ kind: 'error', text: mesinGalat(error_, fallback) })
  }

  const togglePair = useMutation({
    mutationFn: (pair: AdminPairItem) =>
      adminPairApi.updatePair(pair.id, { is_enabled: !pair.is_enabled }),
    onSuccess: (_, pair) =>
      sukses(pair.is_enabled ? `${pair.symbol} dinonaktifkan.` : `${pair.symbol} diaktifkan.`),
    onError: (error_) => gagal(error_, 'Gagal mengubah status pair.'),
  })

  const hapusPair = useMutation({
    mutationFn: (pair: AdminPairItem) => adminPairApi.deletePair(pair.id),
    onSuccess: () => sukses('Pair dihapus dari katalog.'),
    onError: (error_) => gagal(error_, 'Gagal menghapus pair.'),
  })

  const toggleCategory = useMutation({
    mutationFn: (category: AdminPairCategory) =>
      adminPairApi.updateCategory(category.id, { is_enabled: !category.is_enabled }),
    onSuccess: () => sukses('Status kategori diperbarui.'),
    onError: (error_) => gagal(error_, 'Gagal mengubah status kategori.'),
  })

  const hapusCategory = useMutation({
    mutationFn: (category: AdminPairCategory) => adminPairApi.deleteCategory(category.id),
    onSuccess: () => sukses('Kategori dihapus.'),
    onError: (error_) => gagal(error_, 'Gagal menghapus kategori.'),
  })

  const toggleGroup = useMutation({
    mutationFn: (group: AdminPairGroup) =>
      adminPairApi.updateGroup(group.id, { is_enabled: !group.is_enabled }),
    onSuccess: () => sukses('Status sub-kategori diperbarui.'),
    onError: (error_) => gagal(error_, 'Gagal mengubah status sub-kategori.'),
  })

  const hapusGroup = useMutation({
    mutationFn: (group: AdminPairGroup) => adminPairApi.deleteGroup(group.id),
    onSuccess: () => sukses('Sub-kategori dihapus.'),
    onError: (error_) => gagal(error_, 'Gagal menghapus sub-kategori.'),
  })

  return (
    <>
      <PageHeader
        title="Katalog Pair"
        description="Atur kategori, sub-kategori, dan pair yang bisa dipilih user di Watchlist."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setCategoryForm('baru')}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Tambah Kategori
            </Button>
            <Button
              size="sm"
              onClick={() => setPairForm({ mode: 'create' })}
              disabled={categories.length === 0}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Tambah Pair
            </Button>
          </div>
        }
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </div>
      ) : (
        <PairCatalogTree
          categories={categories}
          togglingPair={togglePair.isPending}
          togglingCategory={toggleCategory.isPending}
          togglingGroup={toggleGroup.isPending}
          onAddCategory={() => setCategoryForm('baru')}
          onEditCategory={(cat) => setCategoryForm(cat)}
          onToggleCategory={(cat) => toggleCategory.mutate(cat)}
          onDeleteCategory={(cat) => setCategoryToDelete(cat)}
          onAddGroup={(categoryId) => setGroupForm({ categoryId })}
          onEditGroup={(categoryId, group) => setGroupForm({ categoryId, group })}
          onToggleGroup={(group) => toggleGroup.mutate(group)}
          onDeleteGroup={(category, group) => setGroupToDelete({ category, group })}
          onAddPair={(defaults) =>
            setPairForm({
              mode: 'create',
              categoryId: defaults?.categoryId,
              groupId: defaults?.groupId,
            })
          }
          onEditPair={(pair) => setPairForm({ mode: 'edit', pair })}
          onClonePair={(pair) => setPairForm({ mode: 'clone', cloneFrom: pair })}
          onTogglePair={(pair) => togglePair.mutate(pair)}
          onDeletePair={(pair) => setPairToDelete(pair)}
        />
      )}

      {/* --- Form pair --------------------------------------------------- */}
      {pairForm && (
        <PairFormModal
          key={
            pairForm.mode === 'create'
              ? `pair-baru-${pairForm.categoryId ?? ''}-${pairForm.groupId ?? ''}`
              : pairForm.mode === 'clone'
                ? `pair-clone-${pairForm.cloneFrom.id}`
                : pairForm.pair.id
          }
          categories={categories}
          initial={pairForm.mode === 'edit' ? pairForm.pair : null}
          cloneFrom={pairForm.mode === 'clone' ? pairForm.cloneFrom : null}
          defaultCategoryId={pairForm.mode === 'create' ? pairForm.categoryId : undefined}
          defaultGroupId={pairForm.mode === 'create' ? pairForm.groupId : undefined}
          onClose={() => setPairForm(null)}
          onSaved={(pesan) => {
            setPairForm(null)
            sukses(pesan)
          }}
          onError={(error_) => gagal(error_, 'Gagal menyimpan pair.')}
        />
      )}

      {/* --- Form kategori ---------------------------------------------- */}
      {categoryForm && (
        <CategoryFormModal
          key={categoryForm === 'baru' ? 'kategori-baru' : categoryForm.id}
          initial={categoryForm === 'baru' ? null : categoryForm}
          onClose={() => setCategoryForm(null)}
          onSaved={(pesan) => {
            setCategoryForm(null)
            sukses(pesan)
          }}
          onError={(error_) => gagal(error_, 'Gagal menyimpan kategori.')}
        />
      )}

      {/* --- Form sub-kategori ------------------------------------------ */}
      {groupForm && (
        <GroupFormModal
          key={
            'group' in groupForm
              ? `grup-${groupForm.group.id}`
              : `grup-baru-${groupForm.categoryId}`
          }
          categories={categories}
          categoryId={groupForm.categoryId}
          initial={'group' in groupForm ? groupForm.group : null}
          onClose={() => setGroupForm(null)}
          onSaved={(pesan) => {
            setGroupForm(null)
            sukses(pesan)
          }}
          onError={(error_) => gagal(error_, 'Gagal menyimpan sub-kategori.')}
        />
      )}

      {/* --- Konfirmasi hapus ------------------------------------------- */}
      <ConfirmModal
        open={Boolean(pairToDelete)}
        title={`Hapus pair ${pairToDelete?.symbol ?? ''}?`}
        description="Pair yang masih dipakai langganan aktif tidak dapat dihapus; nonaktifkan saja. Tindakan ini tidak dapat dibatalkan."
        confirmLabel="Hapus Pair"
        pending={hapusPair.isPending}
        onClose={() => setPairToDelete(null)}
        onConfirm={() => {
          if (!pairToDelete) return
          hapusPair.mutate(pairToDelete, { onSuccess: () => setPairToDelete(null) })
        }}
      />

      <ConfirmModal
        open={Boolean(categoryToDelete)}
        title={`Hapus kategori ${categoryToDelete?.label ?? ''}?`}
        description="Kategori hanya dapat dihapus bila tidak lagi menyimpan pair maupun sub-kategori."
        confirmLabel="Hapus Kategori"
        pending={hapusCategory.isPending}
        onClose={() => setCategoryToDelete(null)}
        onConfirm={() => {
          if (!categoryToDelete) return
          hapusCategory.mutate(categoryToDelete, { onSuccess: () => setCategoryToDelete(null) })
        }}
      />

      <ConfirmModal
        open={Boolean(groupToDelete)}
        title={`Hapus sub-kategori ${groupToDelete?.group.label ?? ''}?`}
        description="Pair di dalam sub-kategori ini tidak terhapus, hanya dipindahkan ke Tanpa sub-kategori."
        confirmLabel="Hapus Sub-kategori"
        pending={hapusGroup.isPending}
        onClose={() => setGroupToDelete(null)}
        onConfirm={() => {
          if (!groupToDelete) return
          hapusGroup.mutate(groupToDelete.group, { onSuccess: () => setGroupToDelete(null) })
        }}
      />
    </>
  )
}

type FormShellProps = {
  title: string
  description: string
  onClose: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  pending: boolean
  submitLabel: string
  children: ReactNode
  error: string | null
}

/** FormShell merangkum tata letak dan tombol aksi yang sama untuk tiga formulir. */
function FormShell({
  title,
  description,
  onClose,
  onSubmit,
  pending,
  submitLabel,
  children,
  error,
}: FormShellProps) {
  const formId = useId()
  return (
    <Drawer
      open
      onClose={onClose}
      title={title}
      description={description}
      size="xl"
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" type="button" onClick={onClose}>
            Batal
          </Button>
          <Button size="sm" type="submit" form={formId} isLoading={pending}>
            {submitLabel}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert variant="destructive">{error}</Alert>}
        {children}
      </form>
    </Drawer>
  )
}

function PairFormModal({
  categories,
  initial,
  cloneFrom,
  defaultCategoryId,
  defaultGroupId,
  onClose,
  onSaved,
  onError,
}: {
  categories: AdminPairCategory[]
  initial: AdminPairItem | null
  cloneFrom?: AdminPairItem | null
  defaultCategoryId?: string
  defaultGroupId?: string
  onClose: () => void
  onSaved: (pesan: string) => void
  onError: (error: unknown) => void
}) {
  const seed = initial ?? cloneFrom
  const [symbol, setSymbol] = useState(seed?.symbol ?? '')
  const [displayName, setDisplayName] = useState(seed?.display_name ?? '')
  const [description, setDescription] = useState(seed?.description ?? '')
  const [categoryId, setCategoryId] = useState(
    seed?.category_id ?? defaultCategoryId ?? categories[0]?.id ?? '',
  )
  const [groupId, setGroupId] = useState(seed?.group_id ?? defaultGroupId ?? '')
  const [aliases, setAliases] = useState(seed?.aliases ?? '')
  const [correlated, setCorrelated] = useState(seed?.correlated_symbols ?? '')
  const [feedSource, setFeedSource] = useState(initial?.feed_source ?? '')
  const [sortOrder, setSortOrder] = useState(
    String(cloneFrom ? cloneFrom.sort_order + 1 : (initial?.sort_order ?? 0)),
  )
  const [enabled, setEnabled] = useState(initial?.is_enabled ?? true)
  const [error, setError] = useState<string | null>(null)

  const category = categories.find((entry) => entry.id === categoryId)
  const groups = category?.groups ?? []

  const simpan = useMutation({
    mutationFn: async () => {
      if (!categoryId) throw new Error('Pilih kategori terlebih dahulu.')
      if (!initial && symbol.trim().length < 3) throw new Error('Simbol minimal 3 karakter.')

      const payload: Record<string, unknown> = {
        display_name: displayName.trim(),
        description: description.trim(),
        category_id: categoryId,
        group_id: groupId,
        aliases: aliases.trim(),
        correlated_symbols: correlated.trim(),
        feed_source: feedSource.trim().toUpperCase(),
        sort_order: Number(sortOrder) || 0,
        is_enabled: enabled,
      }

      if (initial) {
        await adminPairApi.updatePair(initial.id, payload)
        return `Pair ${initial.symbol} diperbarui.`
      }

      const simbolBersih = symbol.trim().toUpperCase().replace(/\s+/g, '')
      await adminPairApi.createPair({ ...payload, symbol: simbolBersih })
      return `Pair ${simbolBersih} ditambahkan ke katalog.`
    },
    onSuccess: (pesan) => onSaved(pesan),
    onError: (error_) => {
      setError(mesinGalat(error_, 'Gagal menyimpan pair.'))
      onError(error_)
    },
  })

  return (
    <FormShell
      title={
        initial
          ? `Sunting Pair ${initial.symbol}`
          : cloneFrom
            ? `Tambah Server Lain untuk ${cloneFrom.symbol}`
            : 'Tambah Pair Baru'
      }
      description={
        initial
          ? 'Simbol tidak dapat diubah setelah dibuat agar riwayat langganan tetap utuh.'
          : 'Kombinasi simbol + Data Feed Broker harus unik. Pasangan berakhiran USDT otomatis memakai BINANCE_FUTURES jika feed dikosongkan.'
      }
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        setError(null)
        simpan.mutate()
      }}
      pending={simpan.isPending}
      submitLabel={initial ? 'Simpan Perubahan' : 'Tambah Pair'}
      error={error}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-symbol">Simbol</Label>
          <Input
            id="pair-symbol"
            value={symbol}
            disabled={Boolean(initial)}
            placeholder="XAUUSD"
            onChange={(event) => {
              const next = event.target.value.toUpperCase()
              setSymbol(next)
              if (!initial && !feedSource.trim() && next.length > 4 && next.endsWith('USDT')) {
                setFeedSource('BINANCE_FUTURES')
              }
            }}
          />
          <p className="text-[11px] text-muted-foreground">
            Tanpa pemisah, contoh XAUUSD atau EURUSD.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-name">Nama Tampilan</Label>
          <Input
            id="pair-name"
            value={displayName}
            placeholder="Gold / US Dollar"
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-category">Kategori</Label>
          <Select
            id="pair-category"
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value)
              setGroupId('')
            }}
          >
            <option value="">Pilih kategori</option>
            {categories.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-group">Sub-kategori</Label>
          <Select
            id="pair-group"
            value={groupId}
            onChange={(event) => setGroupId(event.target.value)}
            disabled={groups.length === 0}
          >
            <option value="">{groups.length === 0 ? 'Kategori ini tanpa grup' : 'Tanpa grup (Umum)'}</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-aliases">Alias</Label>
          <Input
            id="pair-aliases"
            value={aliases}
            placeholder="XAU/USD, GOLD"
            onChange={(event) => setAliases(event.target.value)}
          />
          <p className="text-[11px] text-muted-foreground">Dipisah koma; ikut divalidasi server.</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-correlated">Simbol Pembanding (SMT)</Label>
          <Input
            id="pair-correlated"
            value={correlated}
            placeholder="DXY, US10Y"
            onChange={(event) => setCorrelated(event.target.value)}
          />
          <p className="text-[11px] text-muted-foreground">Opsional, dipisah koma.</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-sort">Urutan Tampil</Label>
          <Input
            id="pair-sort"
            type="number"
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
          />
          <p className="text-[11px] text-muted-foreground">Angka kecil tampil lebih dulu.</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-feed">Data Feed Broker</Label>
          <Input
            id="pair-feed"
            list="pair-feed-options"
            value={feedSource}
            placeholder="FOREXCOM"
            onChange={(event) => setFeedSource(event.target.value.toUpperCase())}
          />
          <datalist id="pair-feed-options">
            {FEED_OPTIONS.map((feed) => (
              <option key={feed} value={feed} />
            ))}
          </datalist>
          <p className="text-[11px] text-muted-foreground">
            Sumber candle yang dibaca engine dan chart. Kosongkan untuk memakai bawaan
            (BINANCE_FUTURES untuk *USDT, BINANCE untuk BTCUSD/ETHUSD, FOREXCOM untuk sisanya).
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pair-enabled">Status</Label>
          <Select
            id="pair-enabled"
            value={enabled ? 'aktif' : 'nonaktif'}
            onChange={(event) => setEnabled(event.target.value === 'aktif')}
          >
            <option value="aktif">Aktif</option>
            <option value="nonaktif">Nonaktif</option>
          </Select>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pair-description">Deskripsi Singkat</Label>
        <Input
          id="pair-description"
          value={description}
          placeholder="Emas terhadap dolar AS"
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
    </FormShell>
  )
}

function CategoryFormModal({
  initial,
  onClose,
  onSaved,
  onError,
}: {
  initial: AdminPairCategory | null
  onClose: () => void
  onSaved: (pesan: string) => void
  onError: (error: unknown) => void
}) {
  const [key, setKey] = useState(initial?.key ?? '')
  const [label, setLabel] = useState(initial?.label ?? '')
  const [sortOrder, setSortOrder] = useState(String(initial?.sort_order ?? 0))
  const [enabled, setEnabled] = useState(initial?.is_enabled ?? true)
  const [error, setError] = useState<string | null>(null)

  const simpan = useMutation({
    mutationFn: async () => {
      if (label.trim().length < 2) throw new Error('Label minimal 2 karakter.')
      if (!initial && key.trim().length < 2) throw new Error('Kunci minimal 2 karakter.')

      if (initial) {
        await adminPairApi.updateCategory(initial.id, {
          label: label.trim(),
          sort_order: Number(sortOrder) || 0,
          is_enabled: enabled,
        })
        return `Kategori ${label.trim()} diperbarui.`
      }

      await adminPairApi.createCategory({
        key: key.trim(),
        label: label.trim(),
        sort_order: Number(sortOrder) || 0,
        is_enabled: enabled,
      })
      return `Kategori ${label.trim()} dibuat.`
    },
    onSuccess: (pesan) => onSaved(pesan),
    onError: (error_) => {
      setError(mesinGalat(error_, 'Gagal menyimpan kategori.'))
      onError(error_)
    },
  })

  return (
    <FormShell
      title={initial ? `Sunting Kategori ${initial.label}` : 'Tambah Kategori'}
      description="Kunci kategori dipakai API dan frontend, jadi tidak dapat diubah setelah dibuat."
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        setError(null)
        simpan.mutate()
      }}
      pending={simpan.isPending}
      submitLabel={initial ? 'Simpan Perubahan' : 'Tambah Kategori'}
      error={error}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="category-key">Kunci</Label>
          <Input
            id="category-key"
            value={key}
            disabled={Boolean(initial)}
            placeholder="forex"
            onChange={(event) => setKey(event.target.value.toLowerCase())}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="category-label">Label</Label>
          <Input
            id="category-label"
            value={label}
            placeholder="Forex"
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="category-sort">Urutan</Label>
          <Input
            id="category-sort"
            type="number"
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="category-enabled">Status</Label>
        <Select
          id="category-enabled"
          value={enabled ? 'aktif' : 'nonaktif'}
          onChange={(event) => setEnabled(event.target.value === 'aktif')}
        >
          <option value="aktif">Aktif</option>
          <option value="nonaktif">Nonaktif</option>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          Kategori nonaktif menyembunyikan seluruh pair di dalamnya dari user.
        </p>
      </div>
    </FormShell>
  )
}

function GroupFormModal({
  categories,
  categoryId,
  initial,
  onClose,
  onSaved,
  onError,
}: {
  categories: AdminPairCategory[]
  categoryId: string
  initial: AdminPairGroup | null
  onClose: () => void
  onSaved: (pesan: string) => void
  onError: (error: unknown) => void
}) {
  const [kategoriId, setKategoriId] = useState(categoryId)
  const [key, setKey] = useState(initial?.key ?? '')
  const [label, setLabel] = useState(initial?.label ?? '')
  const [sortOrder, setSortOrder] = useState(String(initial?.sort_order ?? 0))
  const [enabled, setEnabled] = useState(initial?.is_enabled ?? true)
  const [error, setError] = useState<string | null>(null)

  const simpan = useMutation({
    mutationFn: async () => {
      if (label.trim().length < 2) throw new Error('Label minimal 2 karakter.')
      if (!initial && key.trim().length < 2) throw new Error('Kunci minimal 2 karakter.')
      if (!initial && !kategoriId) throw new Error('Pilih kategori induk.')

      if (initial) {
        await adminPairApi.updateGroup(initial.id, {
          label: label.trim(),
          sort_order: Number(sortOrder) || 0,
          is_enabled: enabled,
        })
        return `Sub-kategori ${label.trim()} diperbarui.`
      }

      await adminPairApi.createGroup({
        category_id: kategoriId,
        key: key.trim(),
        label: label.trim(),
        sort_order: Number(sortOrder) || 0,
        is_enabled: enabled,
      })
      return `Sub-kategori ${label.trim()} dibuat.`
    },
    onSuccess: (pesan) => onSaved(pesan),
    onError: (error_) => {
      setError(mesinGalat(error_, 'Gagal menyimpan sub-kategori.'))
      onError(error_)
    },
  })

  return (
    <FormShell
      title={initial ? `Sunting Sub-kategori ${initial.label}` : 'Tambah Sub-kategori'}
      description="Sub-kategori selalu berada di dalam satu kategori dan tidak dapat dipindah."
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        setError(null)
        simpan.mutate()
      }}
      pending={simpan.isPending}
      submitLabel={initial ? 'Simpan Perubahan' : 'Tambah Sub-kategori'}
      error={error}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="group-category">Kategori Induk</Label>
          <Select
            id="group-category"
            value={kategoriId}
            disabled={Boolean(initial)}
            onChange={(event) => setKategoriId(event.target.value)}
          >
            <option value="">Pilih kategori</option>
            {categories.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="group-key">Kunci</Label>
          <Input
            id="group-key"
            value={key}
            disabled={Boolean(initial)}
            placeholder="major"
            onChange={(event) => setKey(event.target.value.toLowerCase())}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="group-label">Label</Label>
          <Input
            id="group-label"
            value={label}
            placeholder="Major Pairs"
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="group-sort">Urutan</Label>
          <Input
            id="group-sort"
            type="number"
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="group-enabled">Status</Label>
        <Select
          id="group-enabled"
          value={enabled ? 'aktif' : 'nonaktif'}
          onChange={(event) => setEnabled(event.target.value === 'aktif')}
        >
          <option value="aktif">Aktif</option>
          <option value="nonaktif">Nonaktif</option>
        </Select>
      </div>
    </FormShell>
  )
}

function ConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  pending,
  onClose,
  onConfirm,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  pending: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button variant="destructive" size="sm" isLoading={pending} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <p className="text-[12px] text-muted-foreground">
        Pastikan tidak ada pelanggan aktif yang masih memakai data ini.
      </p>
    </Modal>
  )
}
