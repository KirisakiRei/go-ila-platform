import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ServerMonitoringPanel } from '@/features/admin/components/ServerMonitoringPanel'
import { adminSystemApi } from '@/lib/system-api'
import type { ServerMetricRange, ServerMetricsResponse } from '@/types/system'

function mockPayload(range: ServerMetricRange): ServerMetricsResponse {
  return {
    range,
    bucket_label:
      range === '1d'
        ? 'Interval 5 menit'
        : range === '7d'
          ? 'Rata-rata per 1 jam'
          : 'Rata-rata per 4 jam',
    sample_interval_sec: 300,
    retention_days: 31,
    server_time: '2026-12-24T10:00:00Z',
    nodes: [
      {
        node: 'vps1',
        label: 'VPS 1',
        role: 'Engine Analisis (ILA 2.0 & 3.0)',
        status: 'online',
        stale: false,
        latest: {
          sampled_at: '2026-12-24T09:58:00Z',
          cpu_percent: 16.4,
          ram_used_mb: 340,
          ram_total_mb: 960,
          ram_percent: 35.4,
          swap_used_mb: 12,
          swap_total_mb: 512,
          disk_used_gb: 8.2,
          disk_total_gb: 25,
          disk_percent: 32.8,
          load_1: 0.22,
          load_5: 0.18,
          load_15: 0.14,
          uptime_sec: 432000,
          cpu_cores: 1,
          goroutines: 44,
        },
        summary: {
          avg_cpu: 14.2,
          peak_cpu: 28.5,
          avg_ram: 34.1,
          peak_ram: 41.0,
          avg_disk: 32.6,
          peak_disk: 32.8,
          samples: 24,
        },
        series: [
          {
            timestamp: '2026-12-24T08:00:00Z',
            cpu_percent: 12.0,
            ram_percent: 33.0,
            ram_used_mb: 316,
            disk_percent: 32.5,
            disk_used_gb: 8.1,
            load_1: 0.19,
          },
          {
            timestamp: '2026-12-24T09:55:00Z',
            cpu_percent: 16.4,
            ram_percent: 35.4,
            ram_used_mb: 340,
            disk_percent: 32.8,
            disk_used_gb: 8.2,
            load_1: 0.22,
          },
        ],
      },
      {
        node: 'vps2',
        label: 'VPS 2',
        role: 'Platform, API, Runner & Database',
        status: 'online',
        stale: false,
        latest: {
          sampled_at: '2026-12-24T09:59:00Z',
          cpu_percent: 24.5,
          ram_used_mb: 612,
          ram_total_mb: 909,
          ram_percent: 67.3,
          swap_used_mb: 80,
          swap_total_mb: 1024,
          disk_used_gb: 11.4,
          disk_total_gb: 25,
          disk_percent: 45.6,
          load_1: 0.45,
          load_5: 0.39,
          load_15: 0.31,
          uptime_sec: 864000,
          cpu_cores: 1,
          goroutines: 68,
        },
        summary: {
          avg_cpu: 21.0,
          peak_cpu: 42.0,
          avg_ram: 65.0,
          peak_ram: 74.2,
          avg_disk: 45.1,
          peak_disk: 45.6,
          samples: 24,
        },
        series: [
          {
            timestamp: '2026-12-24T08:00:00Z',
            cpu_percent: 19.0,
            ram_percent: 64.0,
            ram_used_mb: 582,
            disk_percent: 45.2,
            disk_used_gb: 11.3,
            load_1: 0.35,
          },
          {
            timestamp: '2026-12-24T09:55:00Z',
            cpu_percent: 24.5,
            ram_percent: 67.3,
            ram_used_mb: 612,
            disk_percent: 45.6,
            disk_used_gb: 11.4,
            load_1: 0.45,
          },
        ],
      },
    ],
  }
}

describe('ServerMonitoringPanel (VPS 1 & VPS 2)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('menampilkan kartu VPS 1 dan VPS 2 serta berpindah rentang 1d -> 7d -> 30d', async () => {
    const spy = vi
      .spyOn(adminSystemApi, 'servers')
      .mockImplementation(async (range = '1d') => mockPayload(range))

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <ServerMonitoringPanel />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('340 / 960 MB (35.4%)')).toBeInTheDocument()
    expect(screen.getByText('612 / 909 MB (67.3%)')).toBeInTheDocument()
    expect(screen.getByText(/Grafik Pemakaian RAM — 1 Hari Terakhir/i)).toBeInTheDocument()

    // Ganti ke 7 Hari
    fireEvent.click(screen.getByRole('radio', { name: '7 Hari' }))
    await waitFor(() => expect(spy).toHaveBeenCalledWith('7d'))
    expect(await screen.findByText(/Grafik Pemakaian RAM — 7 Hari Terakhir/i)).toBeInTheDocument()

    // Ganti ke 30 Hari + metrik CPU
    fireEvent.click(screen.getByRole('radio', { name: '30 Hari' }))
    await waitFor(() => expect(spy).toHaveBeenCalledWith('30d'))
    fireEvent.click(screen.getByRole('radio', { name: 'CPU' }))
    expect(await screen.findByText(/Grafik Pemakaian CPU — 30 Hari Terakhir/i)).toBeInTheDocument()
  })
})
