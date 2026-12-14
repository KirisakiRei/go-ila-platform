import { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Folder,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { Badge, Button, Card, EmptyState, Input, StatusPill } from '@/components/ui'
import { formatFeedLabel, getFeedLogo } from '@/features/signals/lib/feed-label'
import { cn } from '@/lib/utils'
import type { AdminPairCategory, AdminPairGroup, AdminPairItem } from '@/types/admin'

type StatusFilter = 'all' | 'active' | 'inactive'

type PairCatalogTreeProps = {
  categories: AdminPairCategory[]
  togglingPair?: boolean
  togglingCategory?: boolean
  togglingGroup?: boolean
  onAddCategory: () => void
  onEditCategory: (category: AdminPairCategory) => void
  onToggleCategory: (category: AdminPairCategory) => void
  onDeleteCategory: (category: AdminPairCategory) => void
  onAddGroup: (categoryId: string) => void
  onEditGroup: (categoryId: string, group: AdminPairGroup) => void
  onToggleGroup: (group: AdminPairGroup) => void
  onDeleteGroup: (category: AdminPairCategory, group: AdminPairGroup) => void
  onAddPair: (defaults?: { categoryId?: string; groupId?: string }) => void
  onEditPair: (pair: AdminPairItem) => void
  onClonePair: (pair: AdminPairItem) => void
  onTogglePair: (pair: AdminPairItem) => void
  onDeletePair: (pair: AdminPairItem) => void
}

type FilteredSubgroup = {
  id: string
  group: AdminPairGroup | null
  label: string
  pairs: AdminPairItem[]
}

type FilteredCategory = {
  category: AdminPairCategory
  subgroups: FilteredSubgroup[]
  totalPairs: number
  totalSubscribers: number
}

function matchesStatus(enabled: boolean, status: StatusFilter): boolean {
  if (status === 'active') return enabled
  if (status === 'inactive') return !enabled
  return true
}

function pairMatchesQuery(pair: AdminPairItem, q: string): boolean {
  const haystack = `${pair.symbol} ${pair.display_name || ''} ${pair.aliases || ''} ${pair.feed_source || ''}`.toLowerCase()
  return haystack.includes(q)
}

export function PairCatalogTree({
  categories,
  togglingPair,
  togglingCategory,
  togglingGroup,
  onAddCategory,
  onEditCategory,
  onToggleCategory,
  onDeleteCategory,
  onAddGroup,
  onEditGroup,
  onToggleGroup,
  onDeleteGroup,
  onAddPair,
  onEditPair,
  onClonePair,
  onTogglePair,
  onDeletePair,
}: PairCatalogTreeProps) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({})
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})

  const query = search.trim().toLowerCase()
  const isSearching = query.length > 0

  const tree = useMemo<FilteredCategory[]>(() => {
    const result: FilteredCategory[] = []

    for (const category of categories) {
      const catTextMatch =
        !isSearching ||
        `${category.label} ${category.key}`.toLowerCase().includes(query)
      const knownGroupIds = new Set(category.groups.map((g) => g.id))

      const subgroups: FilteredSubgroup[] = []

      for (const group of category.groups) {
        const groupTextMatch =
          !isSearching ||
          catTextMatch ||
          `${group.label} ${group.key}`.toLowerCase().includes(query)

        const rawPairs = category.pairs.filter((p) => p.group_id === group.id)
        const filteredPairs = rawPairs.filter(
          (p) =>
            matchesStatus(p.is_enabled && category.is_enabled, statusFilter) &&
            (groupTextMatch || pairMatchesQuery(p, query)),
        )

        const keepGroup =
          filteredPairs.length > 0 ||
          (!isSearching && statusFilter === 'all') ||
          (isSearching && `${group.label} ${group.key}`.toLowerCase().includes(query) && matchesStatus(group.is_enabled, statusFilter)) ||
          (!isSearching && statusFilter !== 'all' && matchesStatus(group.is_enabled, statusFilter) && rawPairs.length === 0)

        if (keepGroup) {
          subgroups.push({
            id: group.id,
            group,
            label: group.label,
            pairs: filteredPairs,
          })
        }
      }

      const ungroupedRaw = category.pairs.filter((p) => !p.group_id || !knownGroupIds.has(p.group_id))
      const ungroupedFiltered = ungroupedRaw.filter(
        (p) =>
          matchesStatus(p.is_enabled && category.is_enabled, statusFilter) &&
          (catTextMatch || pairMatchesQuery(p, query)),
      )
      if (ungroupedFiltered.length > 0) {
        subgroups.push({
          id: `${category.id}::ungrouped`,
          group: null,
          label: 'Tanpa sub-kategori',
          pairs: ungroupedFiltered,
        })
      }

      const totalPairs = subgroups.reduce((sum, sg) => sum + sg.pairs.length, 0)
      const totalSubscribers = category.pairs.reduce((sum, p) => sum + (p.subscribers ?? 0), 0)

      const keepCategory =
        totalPairs > 0 ||
        subgroups.length > 0 ||
        (!isSearching && matchesStatus(category.is_enabled, statusFilter)) ||
        (isSearching && catTextMatch && matchesStatus(category.is_enabled, statusFilter))

      if (keepCategory) {
        result.push({
          category,
          subgroups,
          totalPairs,
          totalSubscribers,
        })
      }
    }

    return result
  }, [categories, isSearching, query, statusFilter])

  const allExpanded = useMemo(() => {
    if (tree.length === 0) return true
    return tree.every(
      (node) =>
        !collapsedCats[node.category.id] &&
        node.subgroups.every((sg) => !collapsedGroups[sg.id]),
    )
  }, [tree, collapsedCats, collapsedGroups])

  const toggleAll = () => {
    if (allExpanded) {
      const nextCats: Record<string, boolean> = {}
      const nextGroups: Record<string, boolean> = {}
      for (const node of tree) {
        nextCats[node.category.id] = true
        for (const sg of node.subgroups) nextGroups[sg.id] = true
      }
      setCollapsedCats(nextCats)
      setCollapsedGroups(nextGroups)
    } else {
      setCollapsedCats({})
      setCollapsedGroups({})
    }
  }

  const toggleCat = (id: string) =>
    setCollapsedCats((prev) => ({ ...prev, [id]: !prev[id] }))

  const toggleGroup = (id: string) =>
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }))

  if (categories.length === 0) {
    return (
      <EmptyState
        title="Katalog pair masih kosong"
        description="Buat kategori pertama (misal Forex atau Komoditas) sebelum menambahkan sub-kategori dan pair."
        action={
          <Button size="sm" onClick={onAddCategory}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Tambah Kategori
          </Button>
        }
      />
    )
  }

  return (
    <div className="space-y-3">
      {/* Toolbar TreeView: searchbar + filter status + buka/tutup semua */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Cari katalog pair"
            placeholder="Cari simbol, alias, kategori, atau sub-kategori..."
            className="pl-8 pr-8"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button
              type="button"
              aria-label="Hapus pencarian katalog"
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Filter status katalog"
          className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5"
        >
          {(
            [
              { id: 'all', label: 'Semua' },
              { id: 'active', label: 'Aktif' },
              { id: 'inactive', label: 'Nonaktif' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={statusFilter === item.id}
              onClick={() => setStatusFilter(item.id)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                statusFilter === item.id
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={toggleAll}
          className="h-9 gap-1.5 text-xs"
        >
          {allExpanded ? (
            <>
              <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
              Tutup semua
            </>
          ) : (
            <>
              <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
              Buka semua
            </>
          )}
        </Button>
      </div>

      {tree.length === 0 ? (
        <EmptyState
          title="Tidak ada hasil yang cocok"
          description="Coba kata kunci lain atau ubah filter status di atas."
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSearch('')
                setStatusFilter('all')
              }}
            >
              Atur ulang filter
            </Button>
          }
        />
      ) : (
        <div className="space-y-2.5" role="tree" aria-label="Pohon katalog pair">
          {tree.map(({ category, subgroups, totalPairs, totalSubscribers }) => {
            const catExpanded = isSearching || !collapsedCats[category.id]
            return (
              <Card key={category.id} className="overflow-hidden" role="treeitem" aria-expanded={catExpanded}>
                {/* Level 1: Kategori */}
                <div
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-2 bg-secondary/30 px-3.5 py-2.5',
                    !category.is_enabled && 'opacity-70',
                  )}
                >
                  <button
                    type="button"
                    aria-expanded={catExpanded}
                    onClick={() => toggleCat(category.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {catExpanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    )}
                    {catExpanded ? (
                      <FolderOpen className="h-4 w-4 shrink-0 text-foreground" aria-hidden="true" />
                    ) : (
                      <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    )}
                    <span className="truncate text-sm font-semibold text-foreground">
                      {category.label}
                    </span>
                    <span className="hidden text-xs text-muted-foreground sm:inline">
                      {category.groups.length} sub-kategori · {totalPairs} pair · {totalSubscribers}{' '}
                      subscriber
                    </span>
                    <StatusPill tone={category.is_enabled ? 'outline' : 'muted'} className="text-[10px]">
                      {category.is_enabled ? 'Aktif' : 'Nonaktif'}
                    </StatusPill>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2 text-[11px]"
                      onClick={() => onAddGroup(category.id)}
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      Sub-kategori
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 px-2 text-[11px]"
                      onClick={() => onAddPair({ categoryId: category.id })}
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      Pair
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 w-7 p-0"
                      onClick={() => onEditCategory(category)}
                      aria-label={`Sunting kategori ${category.label}`}
                      title="Sunting kategori"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px]"
                      disabled={togglingCategory}
                      onClick={() => onToggleCategory(category)}
                    >
                      {category.is_enabled ? 'Nonaktifkan' : 'Aktifkan'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 w-7 p-0 text-destructive hover:bg-destructive/10"
                      onClick={() => onDeleteCategory(category)}
                      aria-label={`Hapus kategori ${category.label}`}
                      title="Hapus kategori"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                {/* Isi Kategori (Level 2: Sub-kategori & Level 3: Pair) */}
                {catExpanded && (
                  <div className="border-t border-border/70 px-3.5 py-2.5">
                    {subgroups.length === 0 ? (
                      <div className="flex items-center justify-between gap-2 py-1 pl-6 text-xs text-muted-foreground">
                        <span>Belum ada sub-kategori atau pair di kategori ini.</span>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2 text-[11px]"
                          onClick={() => onAddPair({ categoryId: category.id })}
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          Tambah Pair
                        </Button>
                      </div>
                    ) : (
                      <div className="space-y-2 border-l border-border/80 pl-3 ml-2">
                        {subgroups.map((sg) => {
                          const groupExpanded = isSearching || !collapsedGroups[sg.id]
                          const isRealGroup = sg.group !== null

                          return (
                            <div key={sg.id} className="space-y-1.5">
                              {/* Level 2: Sub-kategori */}
                              <div
                                className={cn(
                                  'flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/20 px-2.5 py-1.5',
                                  isRealGroup && !sg.group?.is_enabled && 'opacity-70',
                                )}
                              >
                                <button
                                  type="button"
                                  aria-expanded={groupExpanded}
                                  onClick={() => toggleGroup(sg.id)}
                                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                >
                                  {groupExpanded ? (
                                    <ChevronDown
                                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <ChevronRight
                                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="truncate text-xs font-semibold text-foreground">
                                    {sg.label}
                                  </span>
                                  <span className="text-[11px] text-muted-foreground">
                                    ({sg.pairs.length} pair)
                                  </span>
                                  {isRealGroup && sg.group && !sg.group.is_enabled && (
                                    <StatusPill tone="muted" className="text-[10px]">
                                      Nonaktif
                                    </StatusPill>
                                  )}
                                </button>

                                <div className="flex shrink-0 items-center gap-1">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 gap-1 px-2 text-[11px]"
                                    onClick={() =>
                                      onAddPair({
                                        categoryId: category.id,
                                        groupId: sg.group?.id ?? '',
                                      })
                                    }
                                  >
                                    <Plus className="h-3 w-3" aria-hidden="true" />
                                    Pair
                                  </Button>
                                  {isRealGroup && sg.group && (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-6 w-6 p-0"
                                        onClick={() => onEditGroup(category.id, sg.group!)}
                                        aria-label={`Sunting sub-kategori ${sg.group.label}`}
                                        title="Sunting sub-kategori"
                                      >
                                        <Pencil className="h-3 w-3" aria-hidden="true" />
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-6 px-2 text-[11px]"
                                        disabled={togglingGroup}
                                        onClick={() => onToggleGroup(sg.group!)}
                                      >
                                        {sg.group.is_enabled ? 'Nonaktifkan' : 'Aktifkan'}
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-6 w-6 p-0 text-destructive hover:bg-destructive/10"
                                        onClick={() => onDeleteGroup(category, sg.group!)}
                                        aria-label={`Hapus sub-kategori ${sg.group.label}`}
                                        title="Hapus sub-kategori"
                                      >
                                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                                      </Button>
                                    </>
                                  )}
                                </div>
                              </div>

                              {/* Level 3: Daftar Pair */}
                              {groupExpanded && (
                                <div className="ml-2.5 border-l border-border/70 pl-3">
                                  {sg.pairs.length === 0 ? (
                                    <p className="py-1 text-xs text-muted-foreground">
                                      Belum ada pair di sub-kategori ini.
                                    </p>
                                  ) : (
                                    <div className="divide-y divide-border/60 rounded-lg border border-border/70 bg-card">
                                      {sg.pairs.map((pair) => (
                                        <div
                                          key={pair.id}
                                          className={cn(
                                            'flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs',
                                            (!pair.is_enabled || !category.is_enabled) && 'opacity-70',
                                          )}
                                        >
                                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                                            <span className="font-semibold text-foreground">
                                              {pair.symbol}
                                            </span>
                                            {pair.display_name && (
                                              <span className="text-muted-foreground">
                                                {pair.display_name}
                                              </span>
                                            )}
                                            <Badge
                                              variant="outline"
                                              className="gap-1 text-[10px] uppercase"
                                            >
                                              {getFeedLogo(pair.feed_source) && (
                                                <img
                                                  src={getFeedLogo(pair.feed_source) ?? undefined}
                                                  alt=""
                                                  aria-hidden="true"
                                                  draggable={false}
                                                  className="h-3 w-3 shrink-0 rounded-full object-contain"
                                                />
                                              )}
                                              <span>
                                                {formatFeedLabel(pair.feed_source) || 'Bawaan'}
                                              </span>
                                            </Badge>
                                            {pair.aliases && (
                                              <span className="text-[11px] text-muted-foreground">
                                                Alias: {pair.aliases}
                                              </span>
                                            )}
                                          </div>

                                          <div className="flex shrink-0 items-center gap-2">
                                            <span
                                              className="inline-flex items-center gap-1 text-[11px] tabular-nums text-muted-foreground"
                                              title="Jumlah subscriber aktif"
                                            >
                                              <Users className="h-3 w-3" aria-hidden="true" />
                                              {pair.subscribers}
                                            </span>

                                            <div className="flex items-center gap-1">
                                              <StatusPill
                                                tone={pair.is_enabled ? 'outline' : 'muted'}
                                                className="text-[10px]"
                                              >
                                                {pair.is_enabled ? 'Aktif' : 'Nonaktif'}
                                              </StatusPill>
                                              {!category.is_enabled && (
                                                <StatusPill tone="muted" className="text-[10px]">
                                                  Kategori off
                                                </StatusPill>
                                              )}
                                            </div>

                                            <div className="flex items-center gap-0.5">
                                              <Button
                                                size="sm"
                                                variant="ghost"
                                                className="h-7 w-7 p-0"
                                                onClick={() => onClonePair(pair)}
                                                aria-label={`Duplikasi ${pair.symbol} ke server lain`}
                                                title="Duplikasi ke server lain"
                                              >
                                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                              </Button>
                                              <Button
                                                size="sm"
                                                variant="ghost"
                                                className="h-7 w-7 p-0"
                                                onClick={() => onEditPair(pair)}
                                                aria-label={`Sunting ${pair.symbol}`}
                                                title="Sunting pair"
                                              >
                                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                              </Button>
                                              <Button
                                                size="sm"
                                                variant="ghost"
                                                className="h-7 px-2 text-[11px]"
                                                disabled={togglingPair}
                                                onClick={() => onTogglePair(pair)}
                                              >
                                                {pair.is_enabled ? 'Nonaktifkan' : 'Aktifkan'}
                                              </Button>
                                              <Button
                                                size="sm"
                                                variant="ghost"
                                                className="h-7 w-7 p-0 text-destructive hover:bg-destructive/10"
                                                onClick={() => onDeletePair(pair)}
                                                aria-label={`Hapus ${pair.symbol}`}
                                                title="Hapus pair"
                                              >
                                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                              </Button>
                                            </div>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
