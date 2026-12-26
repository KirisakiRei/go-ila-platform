import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  Select,
  Skeleton,
  StatusDot,
} from '@/components/ui'
import { adminSystemApi } from '@/lib/system-api'
import { ApiError } from '@/lib/api-error'
import { formatDateTime } from '@/lib/format'
import type { VPSNodeStatus, VPSPoolType } from '@/types/api'

const NODE_PRESETS: Array<{
  label: string
  pool: VPSPoolType
  maxSlots: number
  retail: number
  prop: number
}> = [
  { label: '2 GB (3 slot · 2R/1P)', pool: 'mixed', maxSlots: 3, retail: 2, prop: 1 },
  { label: '4 GB (7 slot · 5R/2P)', pool: 'mixed', maxSlots: 7, retail: 5, prop: 2 },
  { label: '8 GB (15 slot · 12R/3P)', pool: 'mixed', maxSlots: 15, retail: 12, prop: 3 },
  { label: '16 GB Retail (30 slot)', pool: 'retail_only', maxSlots: 30, retail: 30, prop: 0 },
]

export function AdminVpsFleetPanel() {
  const qc = useQueryClient()
  const [showAddNode, setShowAddNode] = useState(false)
  const [nodeName, setNodeName] = useState('')
  const [nodeRegion, setNodeRegion] = useState('ap-singapore')
  const [nodeIP, setNodeIP] = useState('')
  const [nodePool, setNodePool] = useState<VPSPoolType>('mixed')
  const [nodeMaxSlots, setNodeMaxSlots] = useState('3')
  const [nodeRetailSlots, setNodeRetailSlots] = useState('2')
  const [nodePropSlots, setNodePropSlots] = useState('1')
  const [revealedToken, setRevealedToken] = useState<{ name: string; token: string } | null>(null)
  const [copiedTok, setCopiedTok] = useState(false)
  const [slotPage, setSlotPage] = useState(1)
  const [slotClassFilter, setSlotClassFilter] = useState('')
  const [slotSearch, setSlotSearch] = useState('')
  const [srvName, setSrvName] = useState('')
  const [srvBrand, setSrvBrand] = useState('')
  const [srvProp, setSrvProp] = useState(false)
  const [betaEmail, setBetaEmail] = useState('')
  const [betaSlots, setBetaSlots] = useState('2')
  const [notice, setNotice] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const nodesQuery = useQuery({
    queryKey: ['admin', 'vps', 'nodes'],
    queryFn: adminSystemApi.vpsNodes,
    refetchInterval: 15_000,
  })

  const slotsQuery = useQuery({
    queryKey: ['admin', 'vps', 'slots', slotPage, slotClassFilter, slotSearch],
    queryFn: () =>
      adminSystemApi.vpsSlots({
        page: slotPage,
        per_page: 20,
        slot_class: slotClassFilter || undefined,
        search: slotSearch,
      }),
    refetchInterval: 15_000,
  })

  const serversQuery = useQuery({
    queryKey: ['admin', 'vps', 'servers'],
    queryFn: () => adminSystemApi.vpsBrokerServers(),
  })

  const betaUsersQuery = useQuery({
    queryKey: ['admin', 'vps', 'beta-users'],
    queryFn: adminSystemApi.vpsBetaUsers,
  })

  const createNodeMut = useMutation({
    mutationFn: () => {
      const maxSlots = Number(nodeMaxSlots) || 3
      const retail = nodePool === 'retail_only' ? maxSlots : Number(nodeRetailSlots) || 0
      const prop = nodePool === 'retail_only' ? 0 : Number(nodePropSlots) || 0
      return adminSystemApi.createVpsNode({
        name: nodeName.trim(),
        region: nodeRegion.trim(),
        allowed_ip: nodeIP.trim(),
        max_slots: maxSlots,
        pool_type: nodePool,
        max_retail_slots: retail,
        max_prop_slots: prop,
      })
    },
    onSuccess: (res) => {
      setErrMsg(null)
      setShowAddNode(false)
      setNodeName('')
      setNodeIP('')
      setRevealedToken({ name: res.node.name, token: res.node_token })
      void qc.invalidateQueries({ queryKey: ['admin', 'vps', 'nodes'] })
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal menambah node VPS.'),
  })

  const toggleNodeStatusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: VPSNodeStatus }) =>
      adminSystemApi.updateVpsNode(id, { status }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'vps', 'nodes'] })
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal mengubah status node.'),
  })

  const rotateTokenMut = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      adminSystemApi.rotateVpsNodeToken(id).then((res) => ({ name, token: res.node_token })),
    onSuccess: (res) => {
      setRevealedToken(res)
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal merotasi token node.'),
  })

  const syncServersMut = useMutation({
    mutationFn: adminSystemApi.syncVpsServers,
    onSuccess: (res) => {
      setErrMsg(null)
      setNotice(`Perintah sinkronisasi servers.dat dikirim ke ${res.nodes_notified} node aktif.`)
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal menyinkronkan servers.dat.'),
  })

  const restartSlotMut = useMutation({
    mutationFn: (slotID: string) => adminSystemApi.restartVpsSlot(slotID),
    onSuccess: () => {
      setNotice('Perintah restart slot dikirim ke agen VPS.')
      void qc.invalidateQueries({ queryKey: ['admin', 'vps', 'slots'] })
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal me-restart slot.'),
  })

  const destroySlotMut = useMutation({
    mutationFn: (slotID: string) => adminSystemApi.destroyVpsSlot(slotID),
    onSuccess: () => {
      setNotice('Perintah hapus slot dikirim; kapasitas akan segera kosong kembali.')
      void qc.invalidateQueries({ queryKey: ['admin', 'vps'] })
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal menghapus slot.'),
  })

  const addServerMut = useMutation({
    mutationFn: () =>
      adminSystemApi.upsertVpsBrokerServer({
        server_name: srvName.trim(),
        broker_brand: srvBrand.trim(),
        is_prop_firm: srvProp,
      }),
    onSuccess: () => {
      setSrvName('')
      setSrvBrand('')
      setSrvProp(false)
      void qc.invalidateQueries({ queryKey: ['admin', 'vps', 'servers'] })
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal menyimpan server broker.'),
  })

  const deleteServerMut = useMutation({
    mutationFn: (id: string) => adminSystemApi.deleteVpsBrokerServer(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'vps', 'servers'] }),
  })

  const setBetaMut = useMutation({
    mutationFn: ({ email, slots }: { email: string; slots: number }) =>
      adminSystemApi.setVpsBetaUserSlots({ email, slots }),
    onSuccess: (res) => {
      setErrMsg(null)
      setBetaEmail('')
      setNotice(
        res.allowed_slots > 0
          ? `Akses beta Managed VPS dibuka untuk ${res.email} (${res.allowed_slots} slot).`
          : `Akses beta Managed VPS dicabut untuk ${res.email}.`,
      )
      void qc.invalidateQueries({ queryKey: ['admin', 'vps', 'beta-users'] })
    },
    onError: (e) => setErrMsg(e instanceof ApiError ? e.message : 'Gagal memperbarui akses beta pengguna.'),
  })

  const nodes = nodesQuery.data ?? []
  const slots = slotsQuery.data?.data ?? []
  const slotMeta = slotsQuery.data?.meta
  const servers = serversQuery.data ?? []
  const betaUsers = betaUsersQuery.data ?? []

  const onlineNodes = nodes.filter((n) => n.status === 'ONLINE').length
  const totalRetailMax = nodes.reduce((s, n) => s + (n.max_retail_slots ?? 0), 0)
  const totalRetailUsed = nodes.reduce((s, n) => s + (n.used_retail_slots ?? 0), 0)
  const totalPropMax = nodes.reduce((s, n) => s + (n.max_prop_slots ?? 0), 0)
  const totalPropUsed = nodes.reduce((s, n) => s + (n.used_prop_slots ?? 0), 0)

  return (
    <div className="space-y-6">
      {errMsg && <Alert variant="destructive">{errMsg}</Alert>}
      {notice && <Alert variant="default">{notice}</Alert>}

      {revealedToken && (
        <Card className="border-emerald-500/40 bg-emerald-500/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Token Agen Node: {revealedToken.name} (Sekali Tampil)</CardTitle>
            <CardDescription className="text-xs">
              Simpan di <code>/etc/ila-vps-agent.env</code> pada VPS MT5 lalu jalankan{' '}
              <code>sudo systemctl enable --now ila-vps-agent</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <pre className="overflow-x-auto rounded-md border border-border bg-background p-2.5 text-[11px]">
{`ILA_API_BASE_URL=https://api.ilatrading.com
VPS_NODE_TOKEN=${revealedToken.token}
MT5_IMAGE=ila-mt5:latest
MT5_SLOT_MEM_MB=450`}
            </pre>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(revealedToken.token)
                  setCopiedTok(true)
                  setTimeout(() => setCopiedTok(false), 1800)
                }}
              >
                {copiedTok ? <Check className="mr-1 h-3.5 w-3.5 text-emerald-500" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
                {copiedTok ? 'Tersalin' : 'Salin Token'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRevealedToken(null)}>
                Tutup
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Bagian 1: Node VPS Fleet */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Fleet Server VPS MT5</CardTitle>
            <CardDescription>
              Pantau kapasitas slot, RAM host, dan status heartbeat agen outbound setiap node VPS MT5.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              isLoading={syncServersMut.isPending}
              onClick={() => syncServersMut.mutate()}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Sync servers.dat
            </Button>
            <Button size="sm" onClick={() => setShowAddNode((v) => !v)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Tambah VPS Node
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {nodes.length > 0 && (
            <div className="grid gap-2.5 sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2 text-xs">
                <div className="text-[11px] text-muted-foreground">Node Online</div>
                <div className="mt-0.5 text-base font-semibold tabular-nums">
                  {onlineNodes} / {nodes.length}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2 text-xs">
                <div className="text-[11px] text-muted-foreground">Kapasitas Retail</div>
                <div className="mt-0.5 text-base font-semibold tabular-nums">
                  {totalRetailUsed} / {totalRetailMax} slot
                </div>
              </div>
              <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2 text-xs">
                <div className="text-[11px] text-muted-foreground">Kapasitas Prop Firm (Anti-Affinity)</div>
                <div className="mt-0.5 text-base font-semibold tabular-nums">
                  {totalPropUsed} / {totalPropMax} slot
                </div>
              </div>
            </div>
          )}

          {showAddNode && (
            <form
              className="space-y-3 rounded-lg border border-border bg-secondary/20 p-3"
              onSubmit={(e) => {
                e.preventDefault()
                createNodeMut.mutate()
              }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">Preset Cepat:</span>
                {NODE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setNodePool(p.pool)
                      setNodeMaxSlots(String(p.maxSlots))
                      setNodeRetailSlots(String(p.retail))
                      setNodePropSlots(String(p.prop))
                    }}
                    className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium hover:bg-secondary"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-xs">Nama Node</Label>
                  <Input value={nodeName} onChange={(e) => setNodeName(e.target.value)} placeholder="tencent-mt5-01" required />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Region</Label>
                  <Input value={nodeRegion} onChange={(e) => setNodeRegion(e.target.value)} placeholder="ap-singapore" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">IP Publik (Allowed IP)</Label>
                  <Input value={nodeIP} onChange={(e) => setNodeIP(e.target.value)} placeholder="43.133.124.229" required />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label className="text-xs">Pool Penjadwalan</Label>
                  <Select
                    value={nodePool}
                    onChange={(e) => {
                      const next = e.target.value as VPSPoolType
                      setNodePool(next)
                      const m = Number(nodeMaxSlots) || 3
                      if (next === 'retail_only') {
                        setNodeRetailSlots(String(m))
                        setNodePropSlots('0')
                      } else {
                        const prop = Math.max(1, Math.floor(m / 3))
                        setNodePropSlots(String(prop))
                        setNodeRetailSlots(String(Math.max(0, m - prop)))
                      }
                    }}
                  >
                    <option value="mixed">Mixed (Retail + Prop Firm)</option>
                    <option value="retail_only">Khusus Retail</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Total Maks Slot</Label>
                  <Input
                    type="number"
                    min={1}
                    max={200}
                    value={nodeMaxSlots}
                    onChange={(e) => {
                      const val = e.target.value
                      setNodeMaxSlots(val)
                      const m = Number(val) || 0
                      if (nodePool === 'retail_only') {
                        setNodeRetailSlots(String(m))
                        setNodePropSlots('0')
                      } else if (m > 0) {
                        const prop = Math.max(1, Math.floor(m / 3))
                        setNodePropSlots(String(prop))
                        setNodeRetailSlots(String(Math.max(0, m - prop)))
                      }
                    }}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Slot Retail</Label>
                  <Input
                    type="number"
                    min={0}
                    max={200}
                    disabled={nodePool === 'retail_only'}
                    value={nodeRetailSlots}
                    onChange={(e) => {
                      setNodeRetailSlots(e.target.value)
                      const m = Number(nodeMaxSlots) || 0
                      const r = Number(e.target.value) || 0
                      setNodePropSlots(String(Math.max(0, m - r)))
                    }}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Slot Prop Firm</Label>
                  <Input
                    type="number"
                    min={0}
                    max={200}
                    disabled={nodePool === 'retail_only'}
                    value={nodePropSlots}
                    onChange={(e) => {
                      setNodePropSlots(e.target.value)
                      const m = Number(nodeMaxSlots) || 0
                      const p = Number(e.target.value) || 0
                      setNodeRetailSlots(String(Math.max(0, m - p)))
                    }}
                    required
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setShowAddNode(false)}>
                  Batal
                </Button>
                <Button type="submit" size="sm" isLoading={createNodeMut.isPending}>
                  Daftarkan Node
                </Button>
              </div>
            </form>
          )}

          {nodesQuery.isLoading ? (
            <Skeleton className="h-28 w-full rounded-xl" />
          ) : nodes.length === 0 ? (
            <EmptyState
              icon={<Server className="h-5 w-5" />}
              title="Belum ada node VPS MT5"
              description="Daftarkan VPS Tencent 2 GB atau node lain untuk mulai menyediakan slot MT5 on-demand."
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {nodes.map((n) => {
                const retailPct = n.max_retail_slots > 0 ? Math.min(100, Math.round((n.used_retail_slots / n.max_retail_slots) * 100)) : 0
                const propPct = n.max_prop_slots > 0 ? Math.min(100, Math.round((n.used_prop_slots / n.max_prop_slots) * 100)) : 0
                return (
                  <div key={n.id} className="space-y-2.5 rounded-xl border border-border p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusDot
                            state={n.status === 'ONLINE' ? 'online' : n.status === 'DRAINING' ? 'pending' : 'offline'}
                            label={n.status}
                          />
                          <span className="font-semibold text-sm">{n.name}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {n.status}
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {n.pool_type === 'retail_only' ? 'Khusus Retail' : 'Mixed'}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {n.allowed_ip} {n.region ? `· ${n.region}` : ''} {n.agent_version ? `· v${n.agent_version}` : ''}
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px]"
                          onClick={() =>
                            toggleNodeStatusMut.mutate({
                              id: n.id,
                              status: n.status === 'DRAINING' ? 'ONLINE' : 'DRAINING',
                            })
                          }
                        >
                          {n.status === 'DRAINING' ? 'Buka Slot' : 'Drain'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          title="Rotasi Token Agen"
                          onClick={() => rotateTokenMut.mutate({ id: n.id, name: n.name })}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="space-y-0.5">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-muted-foreground">Slot Retail</span>
                          <span className="font-medium tabular-nums">
                            {n.used_retail_slots} / {n.max_retail_slots} ({retailPct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all"
                            style={{ width: `${retailPct}%` }}
                          />
                        </div>
                      </div>

                      {n.pool_type !== 'retail_only' && (
                        <div className="space-y-0.5">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-muted-foreground">Slot Prop Firm</span>
                            <span className="font-medium tabular-nums">
                              {n.used_prop_slots} / {n.max_prop_slots} ({propPct}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                            <div
                              className="h-full rounded-full bg-sky-500 transition-all"
                              style={{ width: `${propPct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {n.active_prop_brands && n.active_prop_brands.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
                        <span className="text-muted-foreground">Prop aktif:</span>
                        {n.active_prop_brands.map((br) => (
                          <Badge key={br} variant="outline" className="text-[10px]">
                            {br}
                          </Badge>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap justify-between gap-2 text-[11px] text-muted-foreground">
                      <span>
                        RAM: {n.ram_used_mb} / {n.ram_total_mb || '?'} MB · Total {n.used_slots}/{n.max_slots}
                      </span>
                      <span>
                        Heartbeat: {n.last_heartbeat_at ? formatDateTime(n.last_heartbeat_at) : 'Belum pernah'}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bagian 2: Akses Beta Pengguna (Whitelist) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Akses Beta Pengguna (Whitelist)</CardTitle>
          <CardDescription>
            Fitur Managed VPS tersembunyi dari semua pengguna publik. Buka akses khusus per akun di sini untuk uji coba.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              setBetaMut.mutate({ email: betaEmail.trim(), slots: Number(betaSlots) || 0 })
            }}
          >
            <div className="space-y-1">
              <Label className="text-xs">Email Pengguna</Label>
              <Input
                type="email"
                value={betaEmail}
                onChange={(e) => setBetaEmail(e.target.value)}
                placeholder="email@domain.com"
                className="h-8 w-64 text-xs"
                required
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Kuota Slot</Label>
              <Input
                type="number"
                min={0}
                max={20}
                value={betaSlots}
                onChange={(e) => setBetaSlots(e.target.value)}
                className="h-8 w-24 text-xs"
                required
              />
            </div>
            <Button type="submit" size="sm" className="h-8 text-xs" isLoading={setBetaMut.isPending}>
              Buka Akses Beta
            </Button>
          </form>

          {betaUsers.length === 0 ? (
            <p className="text-xs text-muted-foreground">Belum ada pengguna yang diberi akses beta.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {betaUsers.map((u) => (
                <div
                  key={u.user_id}
                  className="inline-flex items-center gap-2 rounded-lg border border-border bg-secondary/30 px-2.5 py-1.5 text-xs"
                >
                  <span className="font-medium">{u.email}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {u.used_slots}/{u.allowed_slots} slot
                  </Badge>
                  <button
                    type="button"
                    className="text-[11px] text-muted-foreground hover:text-destructive"
                    onClick={() => setBetaMut.mutate({ email: u.email, slots: 0 })}
                  >
                    Cabut
                  </button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bagian 3: Daftar Slot Aktif (Paginated) */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Slot Container MT5</CardTitle>
            <CardDescription>Daftar container aktif dan bermasalah lintas seluruh node VPS.</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={slotClassFilter}
              onChange={(e) => {
                setSlotClassFilter(e.target.value)
                setSlotPage(1)
              }}
              className="h-8 w-36 text-xs"
            >
              <option value="">Semua Kelas</option>
              <option value="retail">Retail</option>
              <option value="prop_firm">Prop Firm</option>
            </Select>
            <Input
              value={slotSearch}
              onChange={(e) => {
                setSlotSearch(e.target.value)
                setSlotPage(1)
              }}
              placeholder="Cari email, login, atau server..."
              className="h-8 w-64 text-xs"
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {slotsQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : slots.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Belum ada slot container aktif.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-[11px] text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3">Pengguna / Akun</th>
                    <th className="py-2 pr-3">Node</th>
                    <th className="py-2 pr-3">Broker & Login</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">RAM</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {slots.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium">{s.user_email || s.user_id}</div>
                        <div className="text-[11px] text-muted-foreground">{s.account_label || s.broker_account_id}</div>
                      </td>
                      <td className="py-2.5 pr-3">{s.vps_node_name || '-'}</td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{s.broker_server}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {s.slot_class === 'prop_firm' ? 'Prop Firm' : 'Retail'}
                          </Badge>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Login: {s.broker_login}
                          {s.broker_brand ? ` · ${s.broker_brand}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge variant="outline" className="text-[10px]">
                          {s.status}
                        </Badge>
                        {s.last_error && (
                          <div className="mt-0.5 max-w-[220px] truncate text-[10.5px] text-destructive" title={s.last_error}>
                            {s.last_error}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{s.ram_mb > 0 ? `${s.ram_mb} MB` : '-'}</td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            onClick={() => restartSlotMut.mutate(s.id)}
                          >
                            <RefreshCw className="h-3 w-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] text-destructive"
                            onClick={() => destroySlotMut.mutate(s.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {slotMeta && slotMeta.total_pages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
              <span>
                Halaman {slotMeta.current_page} dari {slotMeta.total_pages} ({slotMeta.total_items} slot)
              </span>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" disabled={slotPage <= 1} onClick={() => setSlotPage((p) => p - 1)}>
                  Sebelumnya
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={slotPage >= slotMeta.total_pages}
                  onClick={() => setSlotPage((p) => p + 1)}
                >
                  Berikutnya
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bagian 3: Katalog Server MT5 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Katalog Server Broker MT5</CardTitle>
          <CardDescription>
            Daftar nama server yang tampil di dropdown user agar bebas salah ketik (sesuai isi master <code>servers.dat</code>).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              addServerMut.mutate()
            }}
          >
            <div className="space-y-1">
              <Label className="text-xs">Nama Server MT5</Label>
              <Input value={srvName} onChange={(e) => setSrvName(e.target.value)} placeholder="Exness-MT5Real12" className="h-8 text-xs" required />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Brand Broker</Label>
              <Input value={srvBrand} onChange={(e) => setSrvBrand(e.target.value)} placeholder="Exness" className="h-8 text-xs" required />
            </div>
            <label className="flex h-8 items-center gap-1.5 px-1 text-xs text-muted-foreground">
              <input type="checkbox" checked={srvProp} onChange={(e) => setSrvProp(e.target.checked)} />
              Prop Firm
            </label>
            <Button type="submit" size="sm" className="h-8 text-xs" isLoading={addServerMut.isPending}>
              Simpan Server
            </Button>
          </form>

          {servers.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {servers.map((s) => (
                <span
                  key={s.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/30 px-2 py-1 text-[11px]"
                >
                  <span className="font-medium">{s.server_name}</span>
                  <span className="text-muted-foreground">({s.broker_brand})</span>
                  {s.is_prop_firm && <Badge variant="outline" className="px-1 py-0 text-[9px]">Prop</Badge>}
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => deleteServerMut.mutate(s.id)}
                    aria-label={`Hapus ${s.server_name}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
