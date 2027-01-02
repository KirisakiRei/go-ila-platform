import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import AdminBackupPage from '@/pages/admin/AdminBackupPage'
import { adminSystemApi } from '@/lib/system-api'
import type { AdminBackupSummaryResponse } from '@/types/system'

vi.mock('@/lib/system-api', () => ({
  adminSystemApi: {
    backups: vi.fn(),
    createBackup: vi.fn(),
    issueBackupExportTicket: vi.fn(),
    downloadBackupExport: vi.fn(),
    previewBackupRestoreServer: vi.fn(),
    previewBackupRestoreUpload: vi.fn(),
    executeBackupRestore: vi.fn(),
  },
}))

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminBackupPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const baseSummary: AdminBackupSummaryResponse = {
  last_snapshot: {
    filename: 'ila-20270102T000000Z.dump',
    kind: 'auto',
    size_bytes: 10_485_760,
    created_at: '2027-01-02T00:00:00Z',
    sha256: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
    sha256_short: 'abcdef01',
    verified: true,
  },
  disk_free_bytes: 150_000_000_000,
  master_key_version: 1,
  restore_ui_enabled: false,
  platform_mode: 'normal',
  two_factor_enabled: true,
  schedule_label: 'Harian 00:00 WIB',
  retention_daily: 7,
  retention_weekly: 4,
  max_upload_mb: 256,
  offsite: {
    enabled: true,
    encrypted: true,
    status: 'ok',
    last_sync_at: '2027-01-02T00:00:15Z',
    last_file: 'ila-20270102T000000Z.dump.age',
    remote_host: '13.237.200.218',
    remote_path: 'backup-ila/2027/01/02/ila-20270102T000000Z.dump.age',
    remote_disk_free_bytes: 31_961_051_136,
  },
  items: [
    {
      filename: 'ila-20270102T000000Z.dump',
      kind: 'auto',
      size_bytes: 10_485_760,
      created_at: '2027-01-02T00:00:00Z',
      sha256_short: 'abcdef01',
      verified: true,
    },
  ],
}

describe('AdminBackupPage (Plan 41)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('menampilkan ringkasan snapshot, status offsite VPS 2, dan banner kill-switch restore', async () => {
    vi.mocked(adminSystemApi.backups).mockResolvedValue({
      data: baseSummary,
      meta: {
        page: 1,
        total: 1,
        current_page: 1,
        per_page: 10,
        total_items: 1,
        total_pages: 1,
        has_more: false,
      },
    })

    renderPage()

    expect(await screen.findByText('ila-20270102T000000Z.dump')).toBeInTheDocument()
    expect(screen.getByText('Backup & Restore Database')).toBeInTheDocument()
    expect(screen.getByText('Tersinkron (age)')).toBeInTheDocument()
    expect(screen.getByText(/BACKUP_RESTORE_UI_ENABLED=false/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Buka Mode Pemeliharaan' })).toBeInTheDocument()
  })

  it('membuka drawer ekspor terenkripsi dan menahan tombol submit saat passphrase < 16 karakter', async () => {
    vi.mocked(adminSystemApi.backups).mockResolvedValue({
      data: baseSummary,
      meta: {
        page: 1,
        total: 1,
        current_page: 1,
        per_page: 10,
        total_items: 1,
        total_pages: 1,
        has_more: false,
      },
    })

    renderPage()

    const exportBtn = await screen.findByRole('button', { name: 'Ekspor terenkripsi' })
    fireEvent.click(exportBtn)

    expect(await screen.findByText('Ekspor arsip terenkripsi')).toBeInTheDocument()
    const submitBtn = screen.getByRole('button', { name: 'Enkripsi dan unduh arsip' })
    expect(submitBtn).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Passphrase enkripsi'), { target: { value: 'pendek' } })
    expect(submitBtn).toBeDisabled()
  })

  it('menjalankan dry-run verifikasi arsip tanpa membuka langkah 2 saat kill-switch masih false', async () => {
    vi.mocked(adminSystemApi.backups).mockResolvedValue({
      data: baseSummary,
      meta: {
        page: 1,
        total: 1,
        current_page: 1,
        per_page: 10,
        total_items: 1,
        total_pages: 1,
        has_more: false,
      },
    })
    vi.mocked(adminSystemApi.previewBackupRestoreServer).mockResolvedValue({
      preview_id: 'prev-1',
      source: 'server',
      filename: 'ila-20270102T000000Z.dump',
      confirm_phrase: 'RESTORE ila-20270102T000000Z.dump',
      size_bytes: 10_485_760,
      pgdmp_valid: true,
      sha256: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      sha256_match: true,
      object_count: 42,
      archive_master_key_version: 1,
      server_master_key_version: 1,
      master_key_match: true,
      warnings: [],
      can_execute: false,
      expires_at: '2027-01-02T00:10:00Z',
      expires_in_sec: 600,
    })

    renderPage()

    const verifyBtn = await screen.findByRole('button', { name: 'Verifikasi arsip' })
    fireEvent.click(verifyBtn)

    await waitFor(() => {
      expect(screen.getByText('42 objek')).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: 'Pulihkan database sekarang' })).not.toBeInTheDocument()
  })
})
