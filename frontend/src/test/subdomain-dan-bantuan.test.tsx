import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { AuthProvider } from '@/features/auth/AuthProvider'
import { authApi } from '@/lib/auth-api'
import {
  isAdminSubdomainHost,
  isAppSubdomainHost,
  publicSiteUrl,
  resolveAppBasename,
} from '@/lib/platform'
import type { User } from '@/types/api'

const mockUser: User = {
  id: 'u1',
  name: 'Ryan Trader',
  username: 'ryantrader',
  phone: '+628123456789',
  email: 'ryan@example.com',
  role: 'user',
  tier: 'basic',
  idle_warning: false,
  email_verified_at: '2026-01-01T00:00:00Z',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

describe('Helper subdomain & tombol Pusat Bantuan eksternal', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('membedakan host subdomain app, admin-app, dan domain utama/lokal', () => {
    expect(isAppSubdomainHost('app.ilatrading.com')).toBe(true)
    expect(isAppSubdomainHost('ilatrading.com')).toBe(false)
    expect(isAppSubdomainHost('localhost')).toBe(false)

    expect(isAdminSubdomainHost('admin-app.ilatrading.com')).toBe(true)
    expect(isAdminSubdomainHost('admin.ilatrading.com')).toBe(true)
    expect(isAdminSubdomainHost('app.ilatrading.com')).toBe(false)

    expect(resolveAppBasename('app.ilatrading.com')).toBe('/')
    expect(resolveAppBasename('ilatrading.com')).toBe('/app')
    expect(resolveAppBasename('localhost')).toBe('/app')
  })

  it('menyusun URL situs publik dari origin saat ini pada lingkungan lokal', () => {
    expect(publicSiteUrl('/bantuan')).toBe(`${window.location.origin}/bantuan`)
    expect(publicSiteUrl('legal/risk')).toBe(`${window.location.origin}/legal/risk`)
  })

  it('merender Pusat Bantuan di sidebar sebagai tautan tab baru ke /bantuan dengan ikon panah diagonal', () => {
    vi.spyOn(authApi, 'me').mockResolvedValue(mockUser)
    vi.spyOn(authApi, 'csrf').mockResolvedValue({ csrf_token: 'test' })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <AuthProvider>
            <AppShell user={mockUser}>
              <div>Konten</div>
            </AppShell>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const helpLink = screen.getByRole('link', { name: /Pusat Bantuan/i })
    expect(helpLink).toHaveAttribute('target', '_blank')
    expect(helpLink).toHaveAttribute('rel', 'noopener noreferrer')
    expect(helpLink.getAttribute('href')).toMatch(/\/bantuan$/)
    expect(helpLink.querySelector('svg.lucide-arrow-up-right')).not.toBeNull()
  })
})
