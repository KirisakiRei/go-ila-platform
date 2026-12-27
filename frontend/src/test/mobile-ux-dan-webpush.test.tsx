import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Pagination } from '@/components/ui'
import SecuritySettingsPage from '@/pages/SecuritySettingsPage'
import { PushNotificationPanel } from '@/features/notifications/PushNotificationPanel'
import { pushApi } from '@/lib/push-notifications'

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width,
  })
  window.dispatchEvent(new Event('resize'))
}

describe('Mobile UI/UX (360px) & Web Push', () => {
  afterEach(() => {
    setViewportWidth(1024)
    vi.restoreAllMocks()
  })

  it('Pagination merender mode ringkas bebas overflow di layar 360px', () => {
    setViewportWidth(360)
    const onChange = vi.fn()

    render(
      <Pagination
        page={4}
        totalPages={20}
        shown={10}
        total={200}
        unit="baris"
        onPageChange={onChange}
      />,
    )

    expect(screen.getByText('Hal 4 / 20')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Halaman berikutnya' }))
    expect(onChange).toHaveBeenCalledWith(5)
  })

  it('SecuritySettingsPage merender menu hub drill-down di layar 360px', () => {
    setViewportWidth(360)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/pengaturan/keamanan']}>
          <Routes>
            <Route path="/pengaturan/keamanan" element={<SecuritySettingsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText('Keamanan Akun')).toBeInTheDocument()
    expect(screen.getByText('Ubah Kata Sandi')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Ubah Kata Sandi'))
    expect(screen.getByText('Kembali ke Menu Keamanan')).toBeInTheDocument()
    expect(screen.getByLabelText('Sandi saat ini')).toBeInTheDocument()
  })

  it('PushNotificationPanel menampilkan perangkat terdaftar dan saklar entry/exit', async () => {
    vi.spyOn(pushApi, 'status').mockResolvedValue({
      supported: true,
      vapid_public_key: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
      subscriptions: [
        {
          id: 'sub-1',
          device_label: 'Chrome · Android',
          notify_entry: true,
          notify_exit: true,
          last_sent_at: null,
          created_at: '2026-11-18T06:00:00Z',
          updated_at: '2026-11-18T06:00:00Z',
          endpoint_host: 'fcm.googleapis.com',
        },
      ],
    })

    const updateSpy = vi.spyOn(pushApi, 'updatePreferences').mockResolvedValue({
      id: 'sub-1',
      device_label: 'Chrome · Android',
      notify_entry: false,
      notify_exit: true,
      last_sent_at: null,
      created_at: '2026-11-18T06:00:00Z',
      updated_at: '2026-11-18T06:00:00Z',
      endpoint_host: 'fcm.googleapis.com',
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={qc}>
        <PushNotificationPanel />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Chrome · Android')).toBeInTheDocument()
    const entrySwitch = screen.getByRole('switch', {
      name: /Sinyal Siap & Entry Dibuka untuk Chrome · Android/i,
    })
    const exitSwitch = screen.getByRole('switch', {
      name: /Posisi Tutup \(TP \/ SL \/ Manual\) untuk Chrome · Android/i,
    })
    expect(entrySwitch).toHaveAttribute('aria-checked', 'true')
    expect(exitSwitch).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('button', { name: /Kirim Tes Notifikasi/i })).toBeInTheDocument()

    fireEvent.click(entrySwitch)
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('sub-1', { notify_entry: false, notify_exit: undefined }),
    )
  })
})
