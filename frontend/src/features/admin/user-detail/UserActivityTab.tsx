import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ExternalLink, Pin } from 'lucide-react'
import { adminUserApi } from '@/lib/admin-api'
import { adminSystemApi } from '@/lib/system-api'
import { formatInvoice } from '@/features/admin/lib/format'
import { usePermissions } from '@/features/admin/hooks/use-permissions'
import type { AdminLegalItem, AdminNoteItem } from '@/types/admin'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Label,
  Pagination,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  usePaginasiLokal,
} from '@/components/ui'

export function UserActivityTab({
  userID,
  notes,
  legal,
  onDone,
}: {
  userID: string
  notes: AdminNoteItem[]
  legal: AdminLegalItem[]
  onDone: () => void
}) {
  const { can } = usePermissions()
  const [noteBody, setNoteBody] = useState('')
  const [supportBody, setSupportBody] = useState('')
  const [supportChannel, setSupportChannel] = useState('telegram')
  const [supportPinned, setSupportPinned] = useState(false)

  const supportNotes = useQuery({
    queryKey: ['admin', 'user', userID, 'support-notes'],
    queryFn: () => adminSystemApi.supportNotes(userID),
    enabled: can('user.view'),
  })

  const addNote = useMutation({
    mutationFn: () => adminUserApi.addNote(userID, noteBody.trim()),
    onSuccess: () => {
      setNoteBody('')
      onDone()
    },
  })

  const addSupport = useMutation({
    mutationFn: () =>
      adminSystemApi.addSupportNote(userID, {
        body: supportBody.trim(),
        channel: supportChannel,
        is_pinned: supportPinned,
      }),
    onSuccess: () => {
      setSupportBody('')
      setSupportPinned(false)
      void supportNotes.refetch()
    },
  })

  const legalPager = usePaginasiLokal(legal)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Catatan internal tim</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {can('user.edit') && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="admin-user-note">Tambah catatan</Label>
                <textarea
                  id="admin-user-note"
                  value={noteBody}
                  onChange={(event) => setNoteBody(event.target.value)}
                  rows={2}
                  maxLength={2000}
                  placeholder="Tulis catatan internal untuk tim"
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <div>
                  <Button
                    size="sm"
                    disabled={noteBody.trim().length < 3 || addNote.isPending}
                    onClick={() => addNote.mutate()}
                  >
                    {addNote.isPending ? 'Menyimpan...' : 'Simpan catatan'}
                  </Button>
                </div>
              </div>
            )}

            <ul className="flex flex-col gap-2">
              {notes.map((note) => (
                <li key={note.id} className="rounded-md border border-border p-2.5 text-xs">
                  <p className="text-foreground">{note.body}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {note.author_name || 'Staf'} · {formatInvoice(note.created_at.wib)}
                  </p>
                </li>
              ))}
              {notes.length === 0 && (
                <li className="text-xs text-muted-foreground">Belum ada catatan internal.</li>
              )}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Jurnal dukungan</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {can('user.edit') && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="admin-support-note">Catat percakapan</Label>
                <textarea
                  id="admin-support-note"
                  value={supportBody}
                  onChange={(event) => setSupportBody(event.target.value)}
                  rows={2}
                  maxLength={2000}
                  placeholder="Ringkasan keluhan atau solusi yang diberikan"
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    aria-label="Kanal dukungan"
                    value={supportChannel}
                    onChange={(event) => setSupportChannel(event.target.value)}
                    className="h-8 w-32 text-xs"
                  >
                    <option value="telegram">Telegram</option>
                    <option value="email">Email</option>
                    <option value="discord">Discord</option>
                    <option value="internal">Internal</option>
                  </Select>
                  <label className="inline-flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={supportPinned}
                      onChange={(event) => setSupportPinned(event.target.checked)}
                    />
                    Sematkan
                  </label>
                  <Button
                    size="sm"
                    disabled={supportBody.trim().length < 3 || addSupport.isPending}
                    onClick={() => addSupport.mutate()}
                  >
                    {addSupport.isPending ? 'Menyimpan...' : 'Simpan'}
                  </Button>
                </div>
              </div>
            )}

            <ul className="flex flex-col gap-2">
              {(supportNotes.data ?? []).map((item) => (
                <li key={item.id} className="rounded-md border border-border p-2.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="default">{item.channel}</Badge>
                    {item.is_pinned && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
                        <Pin className="h-3 w-3" aria-hidden="true" />
                        Disematkan
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-foreground">{item.body}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {formatInvoice(item.created_at)}
                  </p>
                </li>
              ))}
              {!supportNotes.isLoading && (supportNotes.data ?? []).length === 0 && (
                <li className="text-xs text-muted-foreground">Belum ada catatan dukungan.</li>
              )}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2 pb-3">
          <CardTitle className="text-sm">Persetujuan dokumen legal</CardTitle>
          {can('audit.view') && (
            <Button variant="outline" size="sm" asChild>
              <Link to={`/admin/audit?target_type=user&target_id=${encodeURIComponent(userID)}`}>
                Buka jejak audit pengguna
                <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {!can('user.legal') ? (
            <p className="text-xs text-muted-foreground">Role Anda tidak punya akses melihat dokumen legal.</p>
          ) : legal.length === 0 ? (
            <p className="text-xs text-muted-foreground">Belum ada persetujuan tercatat.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Dokumen</TableHead>
                    <TableHead>Versi</TableHead>
                    <TableHead>Disetujui (WIB)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {legalPager.baris.map((item) => (
                    <TableRow key={`${item.slug}-${item.version}`}>
                      <TableCell className="text-[13px]">{item.title}</TableCell>
                      <TableCell className="text-xs">{item.version}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatInvoice(item.accepted_at.wib)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {legalPager.totalPages > 1 && (
                <div className="border-t border-border pt-3">
                  <Pagination
                    page={legalPager.page}
                    totalPages={legalPager.totalPages}
                    shown={legalPager.baris.length}
                    total={legalPager.total}
                    unit="dokumen"
                    pageSize={legalPager.pageSize}
                    onPageChange={legalPager.setPage}
                    onPageSizeChange={legalPager.setPageSize}
                  />
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
