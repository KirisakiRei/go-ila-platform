import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PageHeader,
  Skeleton,
} from '@/components/ui'
import {
  AdminNoticeBanner,
  type AdminNotice,
} from '@/features/admin/components/AdminNoticeBanner'
import { adminSystemApi } from '@/lib/system-api'
import { formatDateTime } from '@/lib/format'

type PlatformMode = 'normal' | 'read-only' | 'maintenance'

/** MODES menjelaskan akibat tiap mode tepat seperti yang ditegakkan sistem. */
const MODES: ReadonlyArray<{
  value: PlatformMode
  label: string
  effect: string
  confirmToken: string | null
}> = [
  {
    value: 'normal',
    label: 'Normal',
    effect: 'Seluruh alur berjalan: login, entry baru, dan pemantauan posisi.',
    confirmToken: null,
  },
  {
    value: 'read-only',
    label: 'Hanya baca',
    effect: 'Entry baru dilewati. Posisi berjalan tetap dipantau sampai ditutup broker.',
    confirmToken: 'READ-ONLY',
  },
  {
    value: 'maintenance',
    label: 'Pemeliharaan',
    effect: 'Pengguna melihat banner pemeliharaan. Entry baru ditahan, posisi tidak disentuh.',
    confirmToken: 'MAINTENANCE',
  },
]

/**
 * AdminMaintenancePage mengubah mode platform.
 *
 * Posisi berjalan tidak pernah ditutup oleh mode apa pun: yang diatur hanya
 * penerimaan entry baru. Sinyal saat read-only dilewati, bukan ditunda,
 * karena harga sudah berubah (plans/18 §4).
 */
export default function AdminMaintenancePage() {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<AdminNotice | null>(null)
  const [selectedMode, setSelectedMode] = useState<PlatformMode | null>(null)
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState('')
  const [expectedEnd, setExpectedEnd] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'system', 'overview'],
    queryFn: adminSystemApi.overview,
  })

  const currentMode = (data?.mode.mode as PlatformMode | undefined) ?? 'normal'
  const mode: PlatformMode = selectedMode ?? currentMode

  const change = useMutation({
    mutationFn: () =>
      adminSystemApi.changeMode({
        mode,
        reason: reason.trim(),
        confirm: confirm.trim(),
        expected_end: expectedEnd ? new Date(expectedEnd).toISOString() : undefined,
      }),
    onSuccess: () => {
      setNotice({
        kind: 'success',
        text: 'Mode platform diperbarui. Posisi berjalan tidak tersentuh.',
      })
      setConfirm('')
      setReason('')
      setSelectedMode(null)
      queryClient.setQueryData(['admin', 'system', 'overview'], undefined)
      void queryClient.invalidateQueries({ queryKey: ['admin', 'system'] })
    },
    onError: (error) =>
      setNotice({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Gagal mengubah mode.',
      }),
  })

  const selected = MODES.find((item) => item.value === mode) ?? MODES[0]!
  const modeChanged = Boolean(data && mode !== currentMode)
  const confirmOk = !selected.confirmToken || confirm.trim() === selected.confirmToken
  const valid = modeChanged && reason.trim().length >= 10 && confirmOk

  return (
    <>
      <PageHeader
        title="Mode Pemeliharaan"
        description="Mengatur apakah entry baru diterima. Posisi yang sudah berjalan selalu dibiarkan berjalan."
      />

      <AdminNoticeBanner notice={notice} onDismiss={() => setNotice(null)} />

      {isLoading && <Skeleton className="h-32 w-full" />}

      {data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Mode saat ini</CardTitle>
            <CardDescription className="text-xs">
              Diubah {formatDateTime(data.mode.changed_at)}
              {data.mode.reason ? ` · ${data.mode.reason}` : ''}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Badge variant="solid">{data.mode.label}</Badge>
            {data.mode.expected_end && (
              <p className="mt-2 text-xs text-muted-foreground">
                Perkiraan selesai {formatDateTime(data.mode.expected_end)}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Ubah mode</CardTitle>
          <CardDescription className="text-xs">
            Setiap perubahan tercatat atas nama Anda beserta alasannya.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2">
            {MODES.map((item) => {
              const isCurrent = Boolean(data && item.value === currentMode)
              return (
                <label
                  key={item.value}
                  className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-3 text-[13px] transition-colors hover:bg-muted/40"
                >
                  <input
                    type="radio"
                    name="mode"
                    value={item.value}
                    checked={mode === item.value}
                    onChange={() => {
                      setSelectedMode(item.value)
                      setConfirm('')
                    }}
                    className="mt-1"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      <span>{item.label}</span>
                      {isCurrent && <Badge variant="outline">Aktif saat ini</Badge>}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{item.effect}</span>
                  </span>
                </label>
              )
            })}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="reason">Alasan (minimal 10 karakter)</Label>
              <Input
                id="reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Contoh: gangguan sisi broker, menahan entry sementara"
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor="expected">Perkiraan selesai (opsional)</Label>
              <Input
                id="expected"
                type="datetime-local"
                value={expectedEnd}
                onChange={(event) => setExpectedEnd(event.target.value)}
                className="mt-1"
              />
            </div>
          </div>

          {selected.confirmToken && modeChanged && (
            <div>
              <Label htmlFor="confirm">
                Ketik <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{selected.confirmToken}</code> untuk konfirmasi
              </Label>
              <Input
                id="confirm"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder={selected.confirmToken}
                className="mt-1 font-mono text-xs"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={!valid || change.isPending} onClick={() => change.mutate()}>
              {change.isPending ? 'Menerapkan...' : 'Terapkan mode'}
            </Button>
            {data && !modeChanged && (
              <span className="text-xs text-muted-foreground">
                Pilih mode yang berbeda dari status saat ini untuk menerapkan perubahan.
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      <Alert variant="info">
        Saat mode hanya-baca atau pemeliharaan, sinyal baru <strong>dilewati</strong> dan tidak
        ditunda. Menjalankan sinyal lama setelah harga bergerak lebih berbahaya daripada melewatkannya.
      </Alert>
    </>
  )
}
