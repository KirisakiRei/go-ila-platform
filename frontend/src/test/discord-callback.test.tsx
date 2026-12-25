import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { discordLinkApi } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import DiscordCallbackPage from '@/pages/DiscordCallbackPage'

vi.mock('@/lib/use-invite-only', () => ({
  useAccessMode: () => ({ accessMode: 'pre_register' }),
}))

function renderCallback(initialPath = '/discord/callback?code=abc&state=xyz') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/discord/callback" element={<DiscordCallbackPage />} />
          <Route path="/lobby" element={<div>Halaman Lobby</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('DiscordCallbackPage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('tetap redirect sukses bila callback kena network error tetapi status di server baru saja tertaut', async () => {
    vi.spyOn(discordLinkApi, 'completeCallback').mockRejectedValue(
      new ApiError('Tidak dapat menghubungi server. Periksa koneksi Anda.', 0, 'NETWORK'),
    )
    const statusSpy = vi.spyOn(discordLinkApi, 'status').mockResolvedValue({
      configured: true,
      linked: true,
      discord_user_id: '643160505472647199',
      discord_username: 'imaginarytrades',
      linked_at: { utc: new Date().toISOString(), wib: '', ny: '' },
      account_age_days: 100,
      is_guild_member: true,
    })

    renderCallback()

    await waitFor(() => {
      expect(screen.getByText('Halaman Lobby')).toBeInTheDocument()
    })
    expect(statusSpy).toHaveBeenCalledTimes(1)
  })

  it('menampilkan error bila network error dan tautan di server lama atau belum tertaut', async () => {
    vi.spyOn(discordLinkApi, 'completeCallback').mockRejectedValue(
      new ApiError('Tidak dapat menghubungi server. Periksa koneksi Anda.', 0, 'NETWORK'),
    )
    vi.spyOn(discordLinkApi, 'status').mockResolvedValue({
      configured: true,
      linked: true,
      discord_user_id: 'old-id',
      discord_username: 'olduser',
      linked_at: { utc: new Date(Date.now() - 10 * 60_000).toISOString(), wib: '', ny: '' },
      account_age_days: 100,
      is_guild_member: true,
    })

    renderCallback()

    await waitFor(() => {
      expect(screen.getByText('Penautan Discord Belum Berhasil')).toBeInTheDocument()
    })
  })

  it('tidak memanggil status fallback saat backend menolak dengan error 409', async () => {
    vi.spyOn(discordLinkApi, 'completeCallback').mockRejectedValue(
      new ApiError('akun Discord ini sudah tertaut ke akun lain', 409, 'CONFLICT'),
    )
    const statusSpy = vi.spyOn(discordLinkApi, 'status')

    renderCallback()

    await waitFor(() => {
      expect(screen.getByText('akun Discord ini sudah tertaut ke akun lain')).toBeInTheDocument()
    })
    expect(statusSpy).not.toHaveBeenCalled()
  })
})
