import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdminClientVersionsPanel } from '@/features/admin/components/AdminClientVersionsPanel'
import { adminSystemApi } from '@/lib/system-api'
import type { AdminClientVersionsResponse } from '@/types/system'

const SAMPLE_REPORT: AdminClientVersionsResponse = {
  latest: { desktop_win: '1.4.17', mt5_ea: '1.30', android_apk: '1.2.5' },
  summary: [
    { client_type: 'desktop', latest_version: '1.4.17', total: 5, up_to_date: 5, outdated: 0, online: 5 },
    { client_type: 'mt5_ea', latest_version: '1.30', total: 7, up_to_date: 2, outdated: 5, online: 6 },
    { client_type: 'android', latest_version: '1.2.5', total: 2, up_to_date: 1, outdated: 1, online: 1 },
  ],
  total_clients: 14,
  total_outdated: 6,
  total_up_to_date: 8,
  total_online: 12,
  items: [
    {
      source: 'connector',
      client_type: 'mt5_ea',
      user_id: 'u-1',
      user_email: 'budi@example.com',
      user_name: 'Budi',
      account_id: 'acc-1',
      account_label: 'Exness Real',
      broker_server: 'Exness-MT5Real',
      current_version: '1.1.0',
      latest_version: '1.30',
      outdated: true,
      online: true,
      last_seen_at: '2026-12-29T15:47:00Z',
    },
    {
      source: 'mobile_session',
      client_type: 'android',
      user_id: 'u-2',
      user_email: 'citra@example.com',
      user_name: 'Citra',
      device_name: 'Android Phone',
      current_version: '1.2.4',
      latest_version: '1.2.5',
      outdated: true,
      online: false,
      last_seen_at: '2026-12-29T14:00:00Z',
    },
  ],
}

function renderPanel() {
  const spy = vi.spyOn(adminSystemApi, 'clientVersions').mockResolvedValue({
    data: SAMPLE_REPORT,
    meta: { page: 1, current_page: 1, per_page: 20, total: 2, total_items: 2, total_pages: 1 },
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminClientVersionsPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { spy }
}

describe('AdminClientVersionsPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menampilkan ringkasan rilis terbaru, daftar klien, dan memicu filter status', async () => {
    const { spy } = renderPanel()

    await waitFor(() => {
      expect(screen.getByText('Rilis v1.4.17')).toBeInTheDocument()
      expect(screen.getByText('Rilis v1.30')).toBeInTheDocument()
      expect(screen.getByText('Rilis v1.2.5')).toBeInTheDocument()
    })

    expect(screen.getByText('budi@example.com')).toBeInTheDocument()
    expect(screen.getByText('citra@example.com')).toBeInTheDocument()
    expect(screen.getByText('v1.1.0')).toBeInTheDocument()
    expect(screen.getByText('v1.2.4')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Filter status versi'), {
      target: { value: 'outdated' },
    })

    await waitFor(() => {
      expect(spy).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'outdated', page: 1 }),
      )
    })
  })
})
